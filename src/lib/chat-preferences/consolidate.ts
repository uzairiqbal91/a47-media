import type { SupabaseClient } from '@supabase/supabase-js'

import { generateEmbeddings } from '@/lib/ai/embeddings'
import { readPreferenceRunDiff, type RunDiffDrop, type RunDiffHabit, type RunDiffMerge } from './review'
import { applyUnansweredHabitReview, preferenceSchemaGap } from './store'
import type { ChatPreferenceSource, HabitReviewStatus } from './types'

/**
 * Shared limits for the nightly tidy-up and the one-time cleanup script.
 * `targetLines` matches `PROMPT_LIMIT`. Who that ceiling prunes is only
 * `habitsTheCapMayPrune`.
 */
export const DESK_HABIT_CONSOLIDATION = {
  /** Same ceiling as `PROMPT_LIMIT` in store.ts. */
  targetLines: 8,
  /** Soft-delete updates per request. */
  removeBatchSize: 100,
  /** Desks the cleanup script finishes before it starts the next batch. */
  deskBatchSize: 10,
} as const

/** Same ceiling as `PROMPT_LIMIT` in store.ts. */
export const DESK_HABIT_CAP = DESK_HABIT_CONSOLIDATION.targetLines

/**
 * Review rows the line cap must not prune.
 * Pending stays until Keep, Remove, or the 24h sort. Kept stays: a person
 * chose it, or that sort already did. Duplicates are merged before this.
 */
const CAP_PROTECTED_REVIEW: ReadonlySet<HabitReviewStatus> = new Set(['pending', 'kept'])

/** Cosine bar copied from research-cache reuse. High on purpose. */
export const SEMANTIC_MIN_SIMILARITY = 0.95

/** Share of content words two lines must have in common before a semantic merge. */
export const SEMANTIC_MIN_JACCARD = 0.5

/** The shorter line must be close in length to the longer one, so a short line cannot swallow a stricter one. */
export const SEMANTIC_MIN_SIZE_RATIO = 0.8

/** Embedding calls stay on the lines that can still make the prompt, plus anything this run just wrote. */
export const SEMANTIC_COMPARE_CAP = 32

const PAGE = 1000

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'to',
  'and',
  'or',
  'of',
  'for',
  'in',
  'on',
  'with',
  'by',
  'from',
  'at',
  'into',
  'onto',
])

export const PREFERENCE_LEARNING_KINDS = ['explicit', 'passive', 'dream', 'scan'] as const
export type PreferenceLearningKind = (typeof PREFERENCE_LEARNING_KINDS)[number]

export type ConsolidationMergeReason = 'exact' | 'normalized' | 'semantic'
export type ConsolidationDropReason = 'one_off' | 'cap'

export interface ConsolidationHabit {
  id: string
  rule_text: string
  signature: string
  source: ChatPreferenceSource
  created_at: string
  reinforced_count: number
  last_reinforced_at: string | null
  /** Absent on rows loaded before the review columns existed. Those are already decided. */
  review_status?: HabitReviewStatus
}

export interface ConsolidationChange {
  id: string
  rule_text: string
  signature: string
}

export interface ConsolidationKeeper extends ConsolidationChange {
  source: ChatPreferenceSource
  reinforced_count: number
}

export interface ConsolidationMerge {
  reason: ConsolidationMergeReason
  kept: ConsolidationChange
  dropped: ConsolidationChange
}

export interface ConsolidationDrop extends ConsolidationChange {
  reason: ConsolidationDropReason
}

export interface ConsolidationPlan {
  kept: ConsolidationKeeper[]
  added: ConsolidationChange[]
  merged: ConsolidationMerge[]
  dropped: ConsolidationDrop[]
}

export type ConsolidationSemantic = 'off' | 'applied' | 'skipped'

export interface ConsolidationReport extends ConsolidationPlan {
  workspaceId: string
  dryRun: boolean
  active: number
  semantic: ConsolidationSemantic
  applied: boolean
  runRecorded: boolean
}

export interface PreferenceLearningRunRecord {
  id: string
  kind: PreferenceLearningKind
  created_at: string
  added_count: number
  merged_count: number
  dropped_count: number
  added: RunDiffHabit[]
  merged: RunDiffMerge[]
  dropped: RunDiffDrop[]
  review_prompt_answered_at: string | null
  review_prompt_dismissed_at: string | null
}

interface HabitGroup {
  id: string
  ids: string[]
  keeperId: string
  reinforced_count: number
  last_reinforced_at: string
}

function stemToken(token: string): string {
  if (token.length > 5 && token.endsWith('es') && !token.endsWith('ses') && !token.endsWith('ss')) {
    return token.slice(0, -2)
  }
  if (token.length > 4 && token.endsWith('s') && !token.endsWith('ss')) {
    return token.slice(0, -1)
  }
  return token
}

export function contentTokens(ruleText: string): string[] {
  return ruleText
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(stemToken)
    .filter((token) => (token.length > 1 || /\d/.test(token)) && !STOP_WORDS.has(token))
}

/** Word-for-word, ignoring case, extra spaces, and trailing punctuation. */
export function exactHabitKey(ruleText: string): string {
  return ruleText
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[.!?,;:]+$/g, '')
    .toLowerCase()
}

/**
 * Same content words in any order. "Use a LinkedIn carousel for launches"
 * matches "Use LinkedIn carousel for launch".
 */
export function normalizedHabitKey(ruleText: string): string {
  return [...new Set(contentTokens(ruleText))].sort().join('_')
}

export function habitCosine(left: number[], right: number[]): number {
  if (left.length === 0 || left.length !== right.length) return 0
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index]
    leftNorm += left[index] * left[index]
    rightNorm += right[index] * right[index]
  }
  if (leftNorm === 0 || rightNorm === 0) return 0
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm))
}

function sourceRank(source: ChatPreferenceSource): number {
  switch (source) {
    case 'explicit':
      return 0
    case 'elicited':
      return 1
    case 'passive':
      return 2
    case 'dreamed':
      return 3
    default: {
      const _exhaustive: never = source
      return _exhaustive
    }
  }
}

function recencyOf(habit: Pick<ConsolidationHabit, 'created_at' | 'last_reinforced_at'>): string {
  if (habit.last_reinforced_at && habit.last_reinforced_at > habit.created_at) {
    return habit.last_reinforced_at
  }
  return habit.created_at
}

/** Lower is the habit we keep. Explicit, then reinforced, then recent, then id. */
export function compareHabitRank(left: ConsolidationHabit, right: ConsolidationHabit): number {
  const source = sourceRank(left.source) - sourceRank(right.source)
  if (source !== 0) return source
  if (left.reinforced_count !== right.reinforced_count) {
    return right.reinforced_count - left.reinforced_count
  }
  const time = recencyOf(right).localeCompare(recencyOf(left))
  if (time !== 0) return time
  return left.id.localeCompare(right.id)
}

function laterStamp(left: string, right: string): string {
  return left >= right ? left : right
}

function toChange(habit: Pick<ConsolidationHabit, 'id' | 'rule_text' | 'signature'>): ConsolidationChange {
  return { id: habit.id, rule_text: habit.rule_text, signature: habit.signature }
}

function textsPassSemantic(left: string, right: string): boolean {
  const leftTokens = contentTokens(left)
  const rightTokens = contentTokens(right)
  const leftSet = new Set(leftTokens)
  const rightSet = new Set(rightTokens)
  if (leftSet.size === 0 || rightSet.size === 0) return false
  let intersection = 0
  for (const token of leftSet) {
    if (rightSet.has(token)) intersection += 1
  }
  const union = leftSet.size + rightSet.size - intersection
  const jaccard = union === 0 ? 0 : intersection / union
  const sizeRatio = Math.min(leftSet.size, rightSet.size) / Math.max(leftSet.size, rightSet.size)
  return jaccard >= SEMANTIC_MIN_JACCARD && sizeRatio >= SEMANTIC_MIN_SIZE_RATIO
}

function pairKey(left: string, right: string): string {
  return left < right ? `${left}\0${right}` : `${right}\0${left}`
}

interface ClusterResult {
  survivors: ConsolidationHabit[]
  merged: ConsolidationMerge[]
}

function clusterHabits(
  habits: ConsolidationHabit[],
  embeddings?: ReadonlyMap<string, number[]>,
): ClusterResult {
  const rows: ConsolidationHabit[] = []
  const seen = new Set<string>()
  for (const habit of [...habits].sort((left, right) => left.id.localeCompare(right.id))) {
    if (seen.has(habit.id)) continue
    seen.add(habit.id)
    const count =
      Number.isFinite(habit.reinforced_count) && habit.reinforced_count > 0
        ? Math.floor(habit.reinforced_count)
        : 1
    rows.push({ ...habit, reinforced_count: count })
  }
  const byId = new Map(rows.map((habit) => [habit.id, habit]))
  const groupOf = new Map<string, string>()
  const groups = new Map<string, HabitGroup>()
  const absorbedReason = new Map<string, ConsolidationMergeReason>()

  const ensure = (habit: ConsolidationHabit) => {
    if (groupOf.has(habit.id)) return
    groupOf.set(habit.id, habit.id)
    groups.set(habit.id, {
      id: habit.id,
      ids: [habit.id],
      keeperId: habit.id,
      reinforced_count: habit.reinforced_count,
      last_reinforced_at: recencyOf(habit),
    })
  }

  const groupHasSemantic = (groupId: string) => {
    const group = groups.get(groupId)
    if (!group) return false
    return group.ids.some((id) => absorbedReason.get(id) === 'semantic')
  }

  const viewOf = (group: HabitGroup): ConsolidationHabit => {
    const habit = byId.get(group.keeperId)
    if (!habit) {
      throw new Error('Desk habit consolidation lost a keeper')
    }
    return {
      ...habit,
      reinforced_count: group.reinforced_count,
      last_reinforced_at: group.last_reinforced_at,
    }
  }

  const mergeGroups = (leftId: string, rightId: string, reason: ConsolidationMergeReason) => {
    const leftGroupId = groupOf.get(leftId)
    const rightGroupId = groupOf.get(rightId)
    if (!leftGroupId || !rightGroupId || leftGroupId === rightGroupId) return
    if (reason === 'semantic' && (groupHasSemantic(leftGroupId) || groupHasSemantic(rightGroupId))) {
      return
    }
    const leftGroup = groups.get(leftGroupId)
    const rightGroup = groups.get(rightGroupId)
    if (!leftGroup || !rightGroup) return
    const keepLeft = compareHabitRank(viewOf(leftGroup), viewOf(rightGroup)) <= 0
    const into = keepLeft ? leftGroup : rightGroup
    const from = keepLeft ? rightGroup : leftGroup
    const intoId = keepLeft ? leftGroupId : rightGroupId
    const fromId = keepLeft ? rightGroupId : leftGroupId
    if (!absorbedReason.has(from.keeperId)) absorbedReason.set(from.keeperId, reason)
    for (const id of from.ids) {
      groupOf.set(id, intoId)
      if (!absorbedReason.has(id)) absorbedReason.set(id, reason)
    }
    into.ids.push(...from.ids)
    into.reinforced_count += from.reinforced_count
    into.last_reinforced_at = laterStamp(into.last_reinforced_at, from.last_reinforced_at)
    groups.delete(fromId)
  }

  const unionBy = (keyOf: (habit: ConsolidationHabit) => string, reason: ConsolidationMergeReason) => {
    const firstOfKey = new Map<string, string>()
    for (const habit of rows) {
      ensure(habit)
      const key = keyOf(habit)
      if (!key) continue
      const previous = firstOfKey.get(key)
      if (!previous) firstOfKey.set(key, habit.id)
      else mergeGroups(previous, habit.id, reason)
    }
  }

  unionBy((habit) => exactHabitKey(habit.rule_text), 'exact')
  unionBy((habit) => normalizedHabitKey(habit.rule_text), 'normalized')

  if (embeddings && embeddings.size > 0) {
    const candidates = rows.filter((habit) => embeddings.has(habit.id))
    const pairs: Array<{ left: string; right: string; score: number }> = []
    for (let index = 0; index < candidates.length; index += 1) {
      for (let other = index + 1; other < candidates.length; other += 1) {
        const left = candidates[index]
        const right = candidates[other]
        if (groupOf.get(left.id) === groupOf.get(right.id)) continue
        const score = habitCosine(embeddings.get(left.id) ?? [], embeddings.get(right.id) ?? [])
        if (score < SEMANTIC_MIN_SIMILARITY) continue
        if (!textsPassSemantic(left.rule_text, right.rule_text)) continue
        pairs.push({ left: left.id, right: right.id, score })
      }
    }
    pairs.sort((left, right) => {
      if (left.score !== right.score) return right.score - left.score
      return pairKey(left.left, left.right).localeCompare(pairKey(right.left, right.right))
    })
    for (const pair of pairs) mergeGroups(pair.left, pair.right, 'semantic')
  }

  const survivors: ConsolidationHabit[] = []
  const merged: ConsolidationMerge[] = []
  for (const group of groups.values()) {
    const keeper = byId.get(group.keeperId)
    if (!keeper) continue
    const survivor: ConsolidationHabit = {
      ...keeper,
      reinforced_count: group.reinforced_count,
      last_reinforced_at: group.ids.length > 1 ? group.last_reinforced_at : keeper.last_reinforced_at,
    }
    survivors.push(survivor)
    for (const id of group.ids) {
      if (id === group.keeperId) continue
      const dropped = byId.get(id)
      if (!dropped) continue
      merged.push({
        reason: absorbedReason.get(id) ?? 'exact',
        kept: toChange(survivor),
        dropped: toChange(dropped),
      })
    }
  }
  merged.sort((left, right) => left.dropped.id.localeCompare(right.dropped.id))
  survivors.sort(compareHabitRank)
  return { survivors, merged }
}

/**
 * The only cap rule.
 * Explicit habits always stay, and each one uses a slot in `DESK_HABIT_CAP`,
 * so a desk full of them has no room left for a learned habit that has no review yet.
 * Pending and kept reviews stay and do not use a slot, so a new learn is not
 * dropped in the same run, and a habit already kept is not dropped to make room.
 * Anything else fills the slots that explicit habits left. The rest are pruned.
 */
export function habitsTheCapMayPrune(survivors: ConsolidationHabit[]): {
  keep: ConsolidationHabit[]
  prune: ConsolidationHabit[]
} {
  const explicit: ConsolidationHabit[] = []
  const protectedReview: ConsolidationHabit[] = []
  const capped: ConsolidationHabit[] = []
  for (const habit of survivors) {
    if (habit.source === 'explicit') explicit.push(habit)
    else if (habit.review_status && CAP_PROTECTED_REVIEW.has(habit.review_status)) protectedReview.push(habit)
    else capped.push(habit)
  }
  const slots = Math.max(0, DESK_HABIT_CAP - explicit.length)
  return {
    keep: [...explicit, ...protectedReview, ...capped.slice(0, slots)].sort(compareHabitRank),
    prune: capped.slice(slots),
  }
}

export function planDeskHabitConsolidation(
  habits: ConsolidationHabit[],
  options?: {
    embeddings?: ReadonlyMap<string, number[]>
    added?: ReadonlyArray<{ rule_text: string; signature: string }>
  },
): ConsolidationPlan {
  const { survivors, merged } = clusterHabits(habits, options?.embeddings)
  const { keep: kept, prune: pruned } = habitsTheCapMayPrune(survivors)
  const keptIds = new Set(kept.map((habit) => habit.id))
  const dropped: ConsolidationDrop[] = pruned.map((habit) => ({
    reason: habit.reinforced_count <= 1 ? 'one_off' : 'cap',
    ...toChange(habit),
  }))
  dropped.sort((left, right) => left.id.localeCompare(right.id))

  const added: ConsolidationChange[] = []
  const addedSeen = new Set<string>()
  for (const item of options?.added ?? []) {
    const row = habits.find((habit) => habit.signature === item.signature && keptIds.has(habit.id))
    if (!row || addedSeen.has(row.id)) continue
    addedSeen.add(row.id)
    added.push(toChange(row))
  }
  added.sort((left, right) => left.id.localeCompare(right.id))

  return {
    kept: kept.map((habit) => ({
      ...toChange(habit),
      source: habit.source,
      reinforced_count: habit.reinforced_count,
    })),
    added,
    merged,
    dropped,
  }
}

/** Text-cluster keepers worth an embedding. Incoming lines are always included. */
export function semanticCandidateIds(
  habits: ConsolidationHabit[],
  incomingSignatures: readonly string[],
  cap = SEMANTIC_COMPARE_CAP,
): string[] {
  const { survivors } = clusterHabits(habits)
  const incoming = new Set(incomingSignatures)
  const must = survivors.filter((habit) => incoming.has(habit.signature))
  const rest = survivors
    .filter((habit) => !incoming.has(habit.signature))
    .sort(compareHabitRank)
  const limit = Math.max(cap, must.length)
  const picked = [...must]
  for (const habit of rest) {
    if (picked.length >= limit) break
    picked.push(habit)
  }
  return picked.map((habit) => habit.id)
}

function parseLoadedReviewStatus(value: unknown): HabitReviewStatus | null {
  switch (value) {
    case 'pending':
    case 'kept':
    case 'removed':
      return value
    default:
      return null
  }
}

function parseSource(value: unknown): ChatPreferenceSource {
  switch (value) {
    case 'explicit':
    case 'dreamed':
    case 'elicited':
    case 'passive':
      return value
    default:
      return 'explicit'
  }
}

function parseKind(value: unknown): PreferenceLearningKind | null {
  switch (value) {
    case 'explicit':
    case 'passive':
    case 'dream':
    case 'scan':
      return value
    default:
      return null
  }
}

async function loadActiveHabits(
  client: SupabaseClient,
  workspaceId: string,
): Promise<{ habits: ConsolidationHabit[]; reinforced: boolean }> {
  const load = async (columns: string, hideRemoved: boolean) => {
    const habits: ConsolidationHabit[] = []
    let offset = 0
    while (habits.length < 20_000) {
      let query = client
        .from('workspace_chat_preferences')
        .select(columns)
        .eq('client_workspace_id', workspaceId)
      if (hideRemoved) query = query.is('removed_at', null)
      const page = (await query.order('id', { ascending: true }).range(offset, offset + PAGE - 1)) as {
        data: Array<Record<string, unknown>> | null
        error: { code?: string; message: string } | null
      }
      if (page.error) return { habits, error: page.error }
      const rows = page.data ?? []
      for (const row of rows) {
        const ruleText = typeof row.rule_text === 'string' ? row.rule_text.trim() : ''
        if (!ruleText || !row.id) continue
        const reviewStatus = parseLoadedReviewStatus(row.review_status)
        habits.push({
          id: String(row.id),
          rule_text: ruleText,
          signature: String(row.signature ?? ''),
          source: parseSource(row.source),
          created_at: String(row.created_at ?? ''),
          reinforced_count:
            typeof row.reinforced_count === 'number' ? row.reinforced_count : 1,
          last_reinforced_at:
            typeof row.last_reinforced_at === 'string' ? row.last_reinforced_at : null,
          ...(reviewStatus ? { review_status: reviewStatus } : {}),
        })
      }
      if (rows.length < PAGE) break
      offset += PAGE
    }
    return { habits, error: null }
  }

  const fullColumns =
    'id, rule_text, signature, source, created_at, reinforced_count, last_reinforced_at, review_status'
  const basicColumns = 'id, rule_text, signature, source, created_at'
  const attempts: Array<{ columns: string; hideRemoved: boolean; reinforced: boolean }> = [
    { columns: fullColumns, hideRemoved: true, reinforced: true },
    { columns: basicColumns, hideRemoved: true, reinforced: false },
    { columns: fullColumns, hideRemoved: false, reinforced: true },
    { columns: basicColumns, hideRemoved: false, reinforced: false },
  ]
  let lastError: { code?: string; message: string } | null = null
  for (const attempt of attempts) {
    const result = await load(attempt.columns, attempt.hideRemoved)
    if (!result.error) return { habits: result.habits, reinforced: attempt.reinforced }
    lastError = result.error
    const missingPiece =
      preferenceSchemaGap(result.error, 'reinforced_count') ||
      preferenceSchemaGap(result.error, 'last_reinforced_at') ||
      preferenceSchemaGap(result.error, 'removed_at') ||
      preferenceSchemaGap(result.error, 'review_status')
    if (!missingPiece) throw result.error
  }
  throw lastError ?? new Error('Could not load desk habits')
}

async function loadSemanticVectors(
  habits: ConsolidationHabit[],
): Promise<{ status: ConsolidationSemantic; vectors?: Map<string, number[]> }> {
  if (!process.env.OPENROUTER_API_KEY || habits.length < 2) return { status: 'skipped' }
  try {
    const vectors = await generateEmbeddings(
      habits.map((habit) => habit.rule_text),
      'chat.preference-consolidate',
    )
    if (vectors.length !== habits.length) return { status: 'skipped' }
    const mapped = new Map<string, number[]>()
    habits.forEach((habit, index) => {
      const vector = vectors[index]
      if (vector && vector.length > 0) mapped.set(habit.id, vector)
    })
    if (mapped.size < 2) return { status: 'skipped' }
    return { status: 'applied', vectors: mapped }
  } catch (err) {
    console.error(
      '[chat-preferences] consolidate embeddings skipped:',
      err instanceof Error ? err.message : err,
    )
    return { status: 'skipped' }
  }
}

async function applyConsolidation(
  client: SupabaseClient,
  workspaceId: string,
  habits: ConsolidationHabit[],
  plan: ConsolidationPlan,
  reinforced: boolean,
): Promise<void> {
  const explicitIds = new Set(habits.filter((habit) => habit.source === 'explicit').map((habit) => habit.id))
  const mergedLoserIds = new Set(plan.merged.map((merge) => merge.dropped.id))
  const keeperIds = new Set(plan.kept.map((habit) => habit.id))
  const removeIds = [
    ...new Set([
      ...plan.merged.map((merge) => merge.dropped.id),
      ...plan.dropped.map((drop) => drop.id),
    ]),
  ].filter((id) => !keeperIds.has(id))
  for (const id of removeIds) {
    if (explicitIds.has(id) && !mergedLoserIds.has(id)) {
      throw new Error('Refusing to drop an explicit desk habit')
    }
  }

  const original = new Map(habits.map((habit) => [habit.id, habit]))
  if (reinforced) {
    for (const keeper of plan.kept) {
      const previous = original.get(keeper.id)
      if (!previous || previous.reinforced_count === keeper.reinforced_count) continue
      const write = await client
        .from('workspace_chat_preferences')
        .update({
          reinforced_count: keeper.reinforced_count,
          last_reinforced_at: new Date().toISOString(),
        })
        .eq('id', keeper.id)
        .eq('client_workspace_id', workspaceId)
      if (write.error && preferenceSchemaGap(write.error, 'reinforced_count')) break
      if (write.error) throw write.error
    }
  }

  const removedAt = new Date().toISOString()
  const removeBatchSize = DESK_HABIT_CONSOLIDATION.removeBatchSize
  let reviewColumn = true
  for (let index = 0; index < removeIds.length; index += removeBatchSize) {
    const chunk = removeIds.slice(index, index + removeBatchSize)
    const write = (withReview: boolean) =>
      client
        .from('workspace_chat_preferences')
        .update(withReview
          ? { removed_at: removedAt, review_status: 'removed', decided_at: removedAt, decided_by: null }
          : { removed_at: removedAt })
        .in('id', chunk)
        .eq('client_workspace_id', workspaceId)
        .is('removed_at', null)
    let result = await write(reviewColumn)
    if (result.error && preferenceSchemaGap(result.error, 'review_status')) {
      reviewColumn = false
      result = await write(false)
    }
    if (result.error) throw result.error
  }
}

async function recordLearningRun(
  client: SupabaseClient,
  workspaceId: string,
  kind: PreferenceLearningKind,
  plan: ConsolidationPlan,
): Promise<boolean> {
  const changed = plan.added.length + plan.merged.length + plan.dropped.length > 0
  if (!changed) return false
  const write = await client.from('workspace_chat_preference_runs').insert({
    client_workspace_id: workspaceId,
    kind,
    added: plan.added,
    merged: plan.merged,
    dropped: plan.dropped,
    added_count: plan.added.length,
    merged_count: plan.merged.length,
    dropped_count: plan.dropped.length,
  })
  if (write.error && preferenceSchemaGap(write.error, 'workspace_chat_preference_runs')) return false
  if (write.error) throw write.error
  return true
}

export async function consolidateDeskHabits(
  client: SupabaseClient,
  params: {
    workspaceId: string
    kind: PreferenceLearningKind
    added?: ReadonlyArray<{ rule_text: string; signature: string }>
    dryRun: boolean
    semantic?: boolean
  },
): Promise<ConsolidationReport> {
  const loaded = await loadActiveHabits(client, params.workspaceId)
  const added = params.added ?? []
  let semantic: ConsolidationSemantic = 'off'
  let embeddings: Map<string, number[]> | undefined
  if (params.semantic) {
    const ids = new Set(
      semanticCandidateIds(
        loaded.habits,
        added.map((item) => item.signature),
      ),
    )
    const candidates = loaded.habits.filter((habit) => ids.has(habit.id))
    const embedded = await loadSemanticVectors(candidates)
    semantic = embedded.status
    embeddings = embedded.vectors
  }
  const plan = planDeskHabitConsolidation(loaded.habits, { embeddings, added })
  const report: ConsolidationReport = {
    ...plan,
    workspaceId: params.workspaceId,
    dryRun: params.dryRun,
    active: loaded.habits.length,
    semantic,
    applied: false,
    runRecorded: false,
  }
  if (params.dryRun) return report
  try {
    await applyUnansweredHabitReview(client, params.workspaceId)
  } catch (err) {
    console.error(
      '[chat-preferences] unanswered review default:',
      err instanceof Error ? err.message : err,
    )
  }
  await applyConsolidation(client, params.workspaceId, loaded.habits, plan, loaded.reinforced)
  report.applied = true
  report.runRecorded = await recordLearningRun(client, params.workspaceId, params.kind, plan)
  return report
}

/** Learning must keep the habit it just wrote even if tidy-up fails. */
export async function consolidateAfterLearning(
  client: SupabaseClient,
  params: {
    workspaceId: string
    kind: PreferenceLearningKind
    added: ReadonlyArray<{ rule_text: string; signature: string }>
  },
): Promise<void> {
  try {
    await consolidateDeskHabits(client, { ...params, dryRun: false, semantic: true })
  } catch (err) {
    console.error(
      '[chat-preferences] consolidate failed:',
      err instanceof Error ? err.message : err,
    )
  }
}

function countField(value: unknown, fallback: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  return Array.isArray(fallback) ? fallback.length : 0
}

const RUN_COLUMNS =
  'id, kind, added, merged, dropped, added_count, merged_count, dropped_count, created_at, review_prompt_answered_at, review_prompt_dismissed_at'
const RUN_COLUMNS_WITHOUT_PROMPT =
  'id, kind, added, merged, dropped, added_count, merged_count, dropped_count, created_at'

export async function loadLatestPreferenceLearningRun(
  client: SupabaseClient,
  workspaceId: string,
  options?: { addedOnly?: boolean },
): Promise<PreferenceLearningRunRecord | null> {
  const readRun = async (columns: string) => {
    let query = client
      .from('workspace_chat_preference_runs')
      .select(columns)
      .eq('client_workspace_id', workspaceId)
    if (options?.addedOnly) query = query.gt('added_count', 0)
    return await query.order('created_at', { ascending: false }).limit(1).maybeSingle()
  }

  let read = await readRun(RUN_COLUMNS)
  if (
    read.error &&
    (preferenceSchemaGap(read.error, 'review_prompt_answered_at') ||
      preferenceSchemaGap(read.error, 'review_prompt_dismissed_at'))
  ) {
    read = await readRun(RUN_COLUMNS_WITHOUT_PROMPT)
  }
  if (read.error) {
    if (preferenceSchemaGap(read.error, 'workspace_chat_preference_runs')) return null
    throw read.error
  }
  // The column list is chosen at runtime (the prompt timestamps are optional until
  // the migration), so the client types the row as a parser error instead of a record.
  const row = runRow(read.data)
  if (!row?.id) return null
  const kind = parseKind(row.kind)
  if (!kind) return null
  const diff = readPreferenceRunDiff(row)
  return {
    id: row.id,
    kind,
    created_at: typeof row.created_at === 'string' ? row.created_at : '',
    added_count: countField(row.added_count, row.added),
    merged_count: countField(row.merged_count, row.merged),
    dropped_count: countField(row.dropped_count, row.dropped),
    added: diff.added,
    merged: diff.merged,
    dropped: diff.dropped,
    review_prompt_answered_at:
      typeof row.review_prompt_answered_at === 'string' ? row.review_prompt_answered_at : null,
    review_prompt_dismissed_at:
      typeof row.review_prompt_dismissed_at === 'string' ? row.review_prompt_dismissed_at : null,
  }
}

function runRow(value: unknown): {
  id: string
  kind: unknown
  added: unknown
  merged: unknown
  dropped: unknown
  added_count: unknown
  merged_count: unknown
  dropped_count: unknown
  created_at: unknown
  review_prompt_answered_at: unknown
  review_prompt_dismissed_at: unknown
} | null {
  if (!value || typeof value !== 'object') return null
  const row = value as { id?: unknown }
  if (typeof row.id !== 'string' || !row.id) return null
  return row as {
    id: string
    kind: unknown
    added: unknown
    merged: unknown
    dropped: unknown
    added_count: unknown
    merged_count: unknown
    dropped_count: unknown
    created_at: unknown
    review_prompt_answered_at: unknown
    review_prompt_dismissed_at: unknown
  }
}

export async function markHabitReviewPrompt(
  client: SupabaseClient,
  params: { workspaceId: string; runId: string; action: 'answer' | 'dismiss' },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const now = new Date().toISOString()
  const patch = params.action === 'answer'
    ? { review_prompt_answered_at: now }
    : { review_prompt_dismissed_at: now }
  const write = await client
    .from('workspace_chat_preference_runs')
    .update(patch)
    .eq('id', params.runId)
    .eq('client_workspace_id', params.workspaceId)
    .select('id')
    .maybeSingle()
  if (write.error && preferenceSchemaGap(write.error, 'review_prompt')) {
    return {
      ok: false,
      error: 'Desk habit review needs supabase/migrations/20261028_01_chat_preference_review.sql',
    }
  }
  if (write.error) return { ok: false, error: write.error.message }
  if (!write.data) return { ok: false, error: 'Learning run not found' }
  return { ok: true }
}
