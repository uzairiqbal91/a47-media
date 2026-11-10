/**
 * ENG-1256 — the version log on a piece.
 *
 * One timeline for the client piece screen and the staff piece screen. A version is who made it,
 * when, and (when the client asked for changes) the issue and the feedback already stored as
 * `rejection_reason`. A later generation appends the next version. It does not replace that record.
 *
 * The log is a column on the current `content_outputs` row (`content_log`). Older rows that only
 * have `version_number` / `rejection_reason` still read as a log. The column is hand-applied; a
 * database that does not have it yet still shows the row's own version.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { CLIENT_CHANGE_REASONS } from '@/components/workspace/client-view/request-changes'
import { REJECT_REASONS } from '@/components/workspace/reject-reasons'

export type ContentLogCreatorKind = 'staff' | 'agent' | 'person'

export interface ContentLogRejection {
  /** The labelled issue ("Too long"), when the stored reason has one. */
  issue: string | null
  /** The client's own feedback. The whole reason, when it has no labelled issue. */
  feedback: string
}

export interface ContentLogEntry {
  version: number
  generatedAt: string | null
  /** "The agent", "Staff", or a person's name. */
  createdBy: string
  createdByKind: ContentLogCreatorKind
  rejection: ContentLogRejection | null
  /** What this version changed from the one before it. Null on the first version. */
  changed: string | null
  /** The version this one replaced. Absent on the first version. */
  previousVersion?: number
  /** The version that replaced this one. Absent on the current version. */
  nextVersion?: number
  /** The saved render this version shows. Absent when that render was not recorded. */
  variantId?: string
  /** Stops a replay of the same generation from appending a second copy. Not shown. */
  key?: string
  /**
   * The staff chat this version's client feedback started (ENG-1258).
   * Json on the log. Later parses keep it.
   */
  feedbackConversationId?: string
  /**
   * ENG-2009 — "Reject & fix it" requests made on this version, oldest first. Each runs in a staff
   * chat; its `outcome` is written once that turn has ended. A fix that changed nothing leaves the
   * version as it was, so one version can carry several. Json on the log. Later parses keep it.
   */
  fixes?: ContentLogFix[]
}

export interface ContentLogFix {
  taskId: string
  conversationId: string
  note: string
  requestedAt: string
  requestedBy: string
  /** A hash of the piece's words and media when the fix was asked for. */
  before?: string
  /** `changed` when the piece differs from `before` or a newer version followed, otherwise `unchanged`. Absent while it runs. */
  outcome?: 'changed' | 'unchanged'
  /** The agent's last reply in that turn, shortened. What it did, or why it could not. */
  reply?: string
}

export interface ContentLogSource {
  version: number
  generatedAt: string | null
  createdBy: string
  createdByKind: ContentLogCreatorKind
  reviewStatus: string | null
  rejectionReason: string | null
  changed: string | null
  key?: string
}

const AGENT = 'The agent'
const STAFF = 'Staff'

interface IssueMatcher {
  issue: string
  prefixes: string[]
}

/** Longer prefixes first, so "This is too long:" wins over a bare "Too long" inside it. */
const ISSUE_MATCHERS: IssueMatcher[] = [
  { issue: 'Wrong photo', prefixes: ['The photo is wrong:', 'Wrong photo'] },
  { issue: 'Too long', prefixes: ['This is too long:', 'Too long'] },
  { issue: 'Off-brand voice', prefixes: ['This doesn’t sound like us:', "This doesn't sound like us:", 'Off-brand voice'] },
  { issue: 'Facts look wrong', prefixes: ['Something here looks wrong:', 'Facts look wrong'] },
  { issue: 'Wrong angle', prefixes: ['Wrong angle'] },
  { issue: 'Weak sources', prefixes: ['Weak sources'] },
]

function knownIssueMatchers(): IssueMatcher[] {
  const fromClient = CLIENT_CHANGE_REASONS
    .filter((reason) => reason.storedLabel)
    .map((reason) => ({ issue: reason.storedLabel, prefixes: [reason.storedLabel, reason.starter].filter(Boolean) }))
  const fromStaff = REJECT_REASONS
    .filter((reason) => !reason.requiresDetail)
    .map((reason) => ({ issue: reason.label, prefixes: [reason.label] }))
  const merged = new Map<string, IssueMatcher>()
  for (const matcher of [...ISSUE_MATCHERS, ...fromClient, ...fromStaff]) {
    const existing = merged.get(matcher.issue)
    const prefixes = Array.from(new Set([...(existing?.prefixes ?? []), ...matcher.prefixes.map((prefix) => prefix.trim())]))
      .filter(Boolean)
    merged.set(matcher.issue, { issue: matcher.issue, prefixes })
  }
  return Array.from(merged.values())
}

/** The stored `rejection_reason` split into the issue and the client's feedback. */
export function splitRejectionReason(reason: string | null | undefined): ContentLogRejection | null {
  const text = reason?.trim() ?? ''
  if (!text) return null
  const matchers = knownIssueMatchers().flatMap((matcher) =>
    matcher.prefixes.map((prefix) => ({ issue: matcher.issue, prefix })),
  ).sort((a, b) => b.prefix.length - a.prefix.length)
  const lower = text.toLowerCase()
  for (const matcher of matchers) {
    const prefix = matcher.prefix
    const lead = prefix.toLowerCase()
    if (lower === lead) return { issue: matcher.issue, feedback: '' }
    if (!lower.startsWith(lead)) continue
    const rest = text.slice(prefix.length).trim()
    const feedback = rest.replace(/^[:—-]\s*/, '').trim()
    return { issue: matcher.issue, feedback }
  }
  return { issue: null, feedback: text }
}

export function creatorLabel(input: {
  name?: string | null
  isStaff?: boolean
  /** Morning run, automation, or any generation no person made. */
  unattended?: boolean
}): { createdBy: string; createdByKind: ContentLogCreatorKind } {
  if (input.unattended) return { createdBy: AGENT, createdByKind: 'agent' }
  const name = input.name?.trim() || null
  if (input.isStaff) return { createdBy: name || STAFF, createdByKind: 'staff' }
  if (name) return { createdBy: name, createdByKind: 'person' }
  return { createdBy: AGENT, createdByKind: 'agent' }
}

function rejectionFor(status: string | null, reason: string | null): ContentLogRejection | null {
  const parsed = splitRejectionReason(reason)
  if (parsed) return parsed
  if (status === 'rejected') return { issue: null, feedback: '' }
  return null
}

/** Oldest first. A later version keeps the earlier one's rejection. */
export function buildContentLog(sources: ContentLogSource[]): ContentLogEntry[] {
  const ordered = [...sources].sort((a, b) => a.version - b.version || (a.generatedAt ?? '').localeCompare(b.generatedAt ?? ''))
  const seen = new Set<number>()
  const entries: ContentLogEntry[] = []
  for (const source of ordered) {
    if (!Number.isFinite(source.version) || source.version < 1 || seen.has(source.version)) continue
    seen.add(source.version)
    const changed = source.changed?.trim() || null
    entries.push({
      version: source.version,
      generatedAt: source.generatedAt,
      createdBy: source.createdBy.trim() || AGENT,
      createdByKind: source.createdByKind,
      rejection: rejectionFor(source.reviewStatus, source.rejectionReason),
      changed: entries.length === 0 ? null : (changed || 'A new version was generated.'),
      ...(source.key ? { key: source.key } : {}),
    })
  }
  return entries
}

export function versionsInWorkspace<T extends { client_workspace_id?: string | null; run_id?: string | null }>(
  rows: T[],
  workspaceId: string,
  runId: string,
): T[] {
  return rows.filter((row) => row.client_workspace_id === workspaceId && row.run_id === runId)
}

function isKind(value: unknown): value is ContentLogCreatorKind {
  return value === 'staff' || value === 'agent' || value === 'person'
}

const FEEDBACK_CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function readFeedbackConversationId(value: unknown): string | undefined {
  return typeof value === 'string' && FEEDBACK_CONVERSATION_ID.test(value) ? value : undefined
}

/** A stored fix request. Anything missing an id, a note or a time is dropped, never repaired. */
function readFix(value: unknown): ContentLogFix | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const row = value as Record<string, unknown>
  const taskId = readFeedbackConversationId(row.taskId)
  const conversationId = readFeedbackConversationId(row.conversationId)
  const note = typeof row.note === 'string' ? row.note.trim() : ''
  const requestedAt = typeof row.requestedAt === 'string' ? row.requestedAt : ''
  const requestedBy = readFeedbackConversationId(row.requestedBy)
  if (!taskId || !conversationId || !note || !requestedAt || !requestedBy) return undefined
  const outcome = row.outcome === 'changed' || row.outcome === 'unchanged' ? row.outcome : undefined
  const reply = typeof row.reply === 'string' && row.reply.trim() ? row.reply.trim() : undefined
  const before = typeof row.before === 'string' && row.before ? row.before : undefined
  return {
    taskId, conversationId, note, requestedAt, requestedBy,
    ...(before ? { before } : {}),
    ...(outcome ? { outcome } : {}),
    ...(reply ? { reply } : {}),
  }
}

/** The feedback chat already stored for this piece, newest version first. */
export function storedFeedbackConversationId(entries: ContentLogEntry[]): string | null {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const id = entries[i].feedbackConversationId
    if (id) return id
  }
  return null
}

/** Puts the staff chat id on the current version. Leaves every other field as it was. */
export function withFeedbackConversation(
  entries: ContentLogEntry[],
  conversationId: string,
): ContentLogEntry[] {
  const id = readFeedbackConversationId(conversationId)
  if (!id || entries.length === 0) return entries
  const last = entries.length - 1
  if (entries[last].feedbackConversationId === id) return entries
  return entries.map((entry, index) => (index === last ? { ...entry, feedbackConversationId: id } : { ...entry }))
}

function versionLink(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : undefined
}

/** The render id stored on a version, either as its own field or as `variant:<id>`. */
export function variantIdFromLogKey(key: string | undefined): string | null {
  if (!key?.startsWith('variant:')) return null
  const id = key.slice('variant:'.length).trim()
  return id || null
}

/**
 * Which saved render each version shows. A version whose render is the only one left over
 * (the first version, recorded before its render id was stored) takes that render.
 * Several leftovers are left unlinked rather than guessed.
 */
export function versionVariantIds(
  entries: ContentLogEntry[],
  variants: Array<{ id: string }>,
): Record<number, string> {
  const known = new Set(variants.map((variant) => variant.id))
  const links: Record<number, string> = {}
  const used = new Set<string>()
  const ordered = [...entries].sort((a, b) => a.version - b.version)
  for (const entry of ordered) {
    const id = entry.variantId ?? variantIdFromLogKey(entry.key)
    if (!id || !known.has(id) || used.has(id)) continue
    links[entry.version] = id
    used.add(id)
  }
  const missing = ordered.filter((entry) => links[entry.version] == null)
  const leftover = variants.filter((variant) => !used.has(variant.id))
  if (missing.length === 1 && leftover.length === 1) links[missing[0].version] = leftover[0].id
  return links
}

/** Page address for each version that has a saved render. */
export function versionPageLinks(
  entries: ContentLogEntry[],
  variants: Array<{ id?: string }>,
  hrefFor: (variantId: string) => string,
): Record<number, string> {
  const withId = variants.filter((variant): variant is { id: string } => typeof variant.id === 'string' && variant.id.length > 0)
  const ids = versionVariantIds(entries, withId)
  return Object.fromEntries(Object.entries(ids).map(([version, id]) => [Number(version), hrefFor(id)]))
}

/** A stored `content_log` array. Junk entries are dropped, never invented. */
export function parseContentLog(raw: unknown): ContentLogEntry[] {
  if (!Array.isArray(raw)) return []
  const entries: ContentLogEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const version = typeof row.version === 'number' ? row.version : Number.NaN
    if (!Number.isInteger(version) || version < 1) continue
    const createdBy = typeof row.createdBy === 'string' && row.createdBy.trim() ? row.createdBy.trim() : AGENT
    const createdByKind = isKind(row.createdByKind) ? row.createdByKind : 'agent'
    const rejection = row.rejection && typeof row.rejection === 'object'
      ? {
          issue: typeof (row.rejection as { issue?: unknown }).issue === 'string'
            ? (row.rejection as { issue: string }).issue
            : null,
          feedback: typeof (row.rejection as { feedback?: unknown }).feedback === 'string'
            ? (row.rejection as { feedback: string }).feedback
            : '',
        }
      : null
    const previousVersion = versionLink(row.previousVersion)
    const nextVersion = versionLink(row.nextVersion)
    const variantId = typeof row.variantId === 'string' && row.variantId.trim()
      ? row.variantId.trim()
      : variantIdFromLogKey(typeof row.key === 'string' ? row.key : undefined)
    const feedbackConversationId = readFeedbackConversationId(row.feedbackConversationId)
    const fixes = Array.isArray(row.fixes) ? row.fixes.flatMap((item) => readFix(item) ?? []) : []
    entries.push({
      version,
      generatedAt: typeof row.generatedAt === 'string' ? row.generatedAt : null,
      createdBy,
      createdByKind,
      rejection,
      changed: typeof row.changed === 'string' && row.changed.trim() ? row.changed.trim() : null,
      ...(previousVersion != null ? { previousVersion } : {}),
      ...(nextVersion != null ? { nextVersion } : {}),
      ...(variantId ? { variantId } : {}),
      ...(typeof row.key === 'string' && row.key ? { key: row.key } : {}),
      ...(feedbackConversationId ? { feedbackConversationId } : {}),
      ...(fixes.length > 0 ? { fixes } : {}),
    })
  }
  return entries.sort((a, b) => a.version - b.version)
}

export interface PieceLogSnapshot {
  id: string
  runId: string | null
  workspaceId: string | null
  versionNumber: number
  generatedAt: string | null
  reviewStatus: string | null
  rejectionReason: string | null
  regenerationFeedback: string | null
  contentLog: unknown
}

function seedSource(snapshot: PieceLogSnapshot, creator: { createdBy: string; createdByKind: ContentLogCreatorKind }): ContentLogSource {
  return {
    version: snapshot.versionNumber,
    generatedAt: snapshot.generatedAt,
    createdBy: creator.createdBy,
    createdByKind: creator.createdByKind,
    reviewStatus: snapshot.reviewStatus,
    rejectionReason: snapshot.rejectionReason,
    changed: snapshot.regenerationFeedback,
  }
}

/**
 * The next version, appended. The previous version's rejection stays on that version.
 * The same `key` is a replay and changes nothing.
 */
export function withNextVersion(
  existing: ContentLogEntry[],
  previous: PieceLogSnapshot,
  creator: { createdBy: string; createdByKind: ContentLogCreatorKind },
  next: {
    createdBy: string
    createdByKind: ContentLogCreatorKind
    changed: string
    generatedAt: string
    key: string
    /** The render this new version shows. Falls back to the id in `key`. */
    variantId?: string
    /** The render the previous version was showing, when that version has none stored. */
    previousVariantId?: string
  },
): ContentLogEntry[] {
  if (next.key && existing.some((entry) => entry.key === next.key)) return existing
  const base = existing.length > 0
    ? existing.map((entry) => ({ ...entry }))
    : buildContentLog([seedSource(previous, creator)])
  const version = Math.max(previous.versionNumber, ...base.map((entry) => entry.version), 0) + 1
  const prior = base[base.length - 1]
  const variantId = next.variantId?.trim() || variantIdFromLogKey(next.key)
  if (prior) {
    prior.nextVersion = version
    if (!prior.variantId && next.previousVariantId?.trim()) prior.variantId = next.previousVariantId.trim()
  }
  return [
    ...base,
    {
      version,
      generatedAt: next.generatedAt,
      createdBy: next.createdBy,
      createdByKind: next.createdByKind,
      rejection: null,
      changed: next.changed.trim() || 'A new version was generated.',
      ...(prior ? { previousVersion: prior.version } : {}),
      ...(variantId ? { variantId } : {}),
      key: next.key,
    },
  ]
}

/** Puts this reject on the current version. Does not open a new version. */
export function withRejection(
  existing: ContentLogEntry[],
  previous: PieceLogSnapshot,
  creator: { createdBy: string; createdByKind: ContentLogCreatorKind },
  reason: string,
): ContentLogEntry[] {
  const text = reason.trim()
  if (!text) return existing
  const rejection = splitRejectionReason(text) ?? { issue: null, feedback: text }
  const base = existing.length > 0 ? existing.map((entry) => ({ ...entry })) : buildContentLog([seedSource({ ...previous, rejectionReason: text, reviewStatus: 'rejected' }, creator)])
  if (base.length === 0) {
    return [{
      version: previous.versionNumber,
      generatedAt: previous.generatedAt,
      createdBy: creator.createdBy,
      createdByKind: creator.createdByKind,
      rejection,
      changed: null,
    }]
  }
  const index = base.findIndex((entry) => entry.version === previous.versionNumber)
  const at = index >= 0 ? index : base.length - 1
  base[at] = { ...base[at], rejection }
  return base
}

function isMissingContentLogColumn(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false
  const message = error.message ?? ''
  const missing = error.code === '42703' || error.code === 'PGRST204' || /does not exist|schema cache/i.test(message)
  return missing && /\bcontent_log\b/.test(message)
}

const LOG_COLUMNS = 'id, run_id, client_workspace_id, version_number, created_at, review_status, rejection_reason, regeneration_feedback, content_log'
const LOG_COLUMNS_WITHOUT = 'id, run_id, client_workspace_id, version_number, created_at, review_status, rejection_reason, regeneration_feedback'

interface LogRow {
  id?: string
  run_id?: string | null
  client_workspace_id?: string | null
  version_number?: number | null
  created_at?: string | null
  review_status?: string | null
  rejection_reason?: string | null
  regeneration_feedback?: string | null
  content_log?: unknown
}

function snapshotFromRow(row: LogRow, fallbackId: string): PieceLogSnapshot {
  const version = typeof row.version_number === 'number' && row.version_number > 0 ? row.version_number : 1
  return {
    id: typeof row.id === 'string' ? row.id : fallbackId,
    runId: row.run_id ?? null,
    workspaceId: row.client_workspace_id ?? null,
    versionNumber: version,
    generatedAt: row.created_at ?? null,
    reviewStatus: row.review_status ?? null,
    rejectionReason: row.rejection_reason ?? null,
    regenerationFeedback: row.regeneration_feedback ?? null,
    contentLog: row.content_log,
  }
}

async function selectVersionRows(
  client: SupabaseClient,
  runId: string,
  workspaceId: string,
): Promise<LogRow[]> {
  const run = async (columns: string) => {
    const { data, error } = await client
      .from('content_outputs')
      .select(columns)
      .eq('run_id', runId)
      .eq('client_workspace_id', workspaceId)
    return { data: (data ?? null) as LogRow[] | null, error }
  }
  const first = await run(LOG_COLUMNS)
  if (!first.error) return versionsInWorkspace(first.data ?? [], workspaceId, runId)
  if (!isMissingContentLogColumn(first.error)) {
    console.warn('[content-log] could not read versions:', first.error.message)
    return []
  }
  const second = await run(LOG_COLUMNS_WITHOUT)
  if (second.error) {
    console.warn('[content-log] could not read versions:', second.error.message)
    return []
  }
  return versionsInWorkspace(second.data ?? [], workspaceId, runId)
}

async function selectPieceRow(client: SupabaseClient, contentOutputId: string): Promise<LogRow | null> {
  const run = async (columns: string) => {
    const { data, error } = await client.from('content_outputs').select(columns).eq('id', contentOutputId).maybeSingle()
    return { data: (data ?? null) as LogRow | null, error }
  }
  const first = await run(LOG_COLUMNS)
  if (!first.error) return first.data
  if (!isMissingContentLogColumn(first.error)) {
    console.warn('[content-log] could not read the piece:', first.error.message)
    return null
  }
  const second = await run(LOG_COLUMNS_WITHOUT)
  if (second.error) {
    console.warn('[content-log] could not read the piece:', second.error.message)
    return null
  }
  return second.data
}

async function publisherIdentity(
  client: SupabaseClient,
  userId: string | null,
): Promise<{ name: string | null; isStaff: boolean }> {
  if (!userId) return { name: null, isStaff: false }
  const { data } = await client
    .from('publishers')
    .select('display_name, name, is_staff')
    .eq('id', userId)
    .maybeSingle()
  const row = data as { display_name?: string | null; name?: string | null; is_staff?: boolean | null } | null
  return {
    name: row?.display_name?.trim() || row?.name?.trim() || null,
    isStaff: row?.is_staff === true,
  }
}

/** Who made a version: the agent for an unattended run, otherwise the person when we know them. */
export async function resolveCreator(
  client: SupabaseClient,
  userId: string | null,
  unattended = false,
): Promise<{ createdBy: string; createdByKind: ContentLogCreatorKind }> {
  if (unattended) return creatorLabel({ unattended: true })
  const publisher = await publisherIdentity(client, userId)
  return creatorLabel(publisher)
}

async function creatorForRun(
  client: SupabaseClient,
  run: { publisherId: string | null; agentTaskId: string | null },
): Promise<{ createdBy: string; createdByKind: ContentLogCreatorKind }> {
  if (run.agentTaskId) {
    const { data } = await client
      .from('agent_tasks')
      .select('trigger_type, triggered_by')
      .eq('id', run.agentTaskId)
      .maybeSingle()
    const task = data as { trigger_type?: string | null; triggered_by?: string | null } | null
    if (task?.trigger_type === 'automation' || task?.trigger_type === 'cron') {
      return creatorLabel({ unattended: true })
    }
    if (typeof task?.triggered_by === 'string') return resolveCreator(client, task.triggered_by)
  }
  return resolveCreator(client, run.publisherId)
}

export async function readPieceLogSnapshot(
  client: SupabaseClient,
  contentOutputId: string,
): Promise<PieceLogSnapshot | null> {
  const row = await selectPieceRow(client, contentOutputId)
  if (!row) return null
  return snapshotFromRow(row, contentOutputId)
}

async function writeLog(
  client: SupabaseClient,
  snapshot: PieceLogSnapshot,
  contentLog: ContentLogEntry[],
  options: { versionNumber?: number; clearRejection?: boolean },
): Promise<void> {
  const patch: Record<string, unknown> = { content_log: contentLog }
  if (options.versionNumber !== undefined) patch.version_number = options.versionNumber
  if (options.clearRejection) patch.rejection_reason = null
  const scoped = client.from('content_outputs').update(patch).eq('id', snapshot.id)
  const { error } = snapshot.workspaceId
    ? await scoped.eq('client_workspace_id', snapshot.workspaceId)
    : await scoped
  if (!error) return
  if (isMissingContentLogColumn(error)) {
    console.warn('[content-log] content_log is missing — the version was not appended (apply supabase/migrations/20261013_04_content_output_content_log.sql)')
    return
  }
  console.warn('[content-log] could not write the version log:', error.message)
}

/**
 * Append the next version of this piece. The previous version, including a stored reject, stays
 * in the log. The current row's `rejection_reason` is cleared because it describes only the
 * version on screen now.
 */
export async function appendPieceVersion(
  client: SupabaseClient,
  snapshot: PieceLogSnapshot | null,
  next: {
    createdBy: string
    createdByKind: ContentLogCreatorKind
    changed: string
    key: string
    generatedAt?: string
    variantId?: string
    previousVariantId?: string
  },
): Promise<void> {
  if (!snapshot) return
  try {
    const runCreator = await runCreatorForSnapshot(client, snapshot)
    const existing = parseContentLog(snapshot.contentLog)
    // A replay of the same generation must not write the log again: the client may already
    // have rejected the new version, and a second write would put the old snapshot back.
    if (next.key && existing.some((entry) => entry.key === next.key)) return
    const log = withNextVersion(existing, snapshot, runCreator, {
      ...next,
      generatedAt: next.generatedAt ?? new Date().toISOString(),
    })
    const versionNumber = log[log.length - 1]?.version
    await writeLog(client, snapshot, log, { versionNumber, clearRejection: true })
  } catch (error) {
    console.warn('[content-log] append failed:', error instanceof Error ? error.message : error)
  }
}

async function runCreatorForSnapshot(
  client: SupabaseClient,
  snapshot: PieceLogSnapshot,
): Promise<{ createdBy: string; createdByKind: ContentLogCreatorKind }> {
  if (!snapshot.runId) return creatorLabel({})
  const { data } = await client
    .from('runs')
    .select('publisher_id, metadata')
    .eq('id', snapshot.runId)
    .maybeSingle()
  const run = data as { publisher_id?: string | null; metadata?: { agent_task_id?: unknown } | null } | null
  const taskId = run?.metadata?.agent_task_id
  return creatorForRun(client, {
    publisherId: typeof run?.publisher_id === 'string' ? run.publisher_id : null,
    agentTaskId: typeof taskId === 'string' ? taskId : null,
  })
}

/** Remember which staff chat is working on this piece's client feedback. */
export async function recordFeedbackConversation(
  client: SupabaseClient,
  contentOutputId: string,
  conversationId: string,
): Promise<void> {
  if (!readFeedbackConversationId(conversationId)) return
  try {
    const snapshot = await readPieceLogSnapshot(client, contentOutputId)
    if (!snapshot) return
    const existing = parseContentLog(snapshot.contentLog)
    if (existing.length === 0) {
      console.warn('[content-log] feedback conversation was not stored: the version log is empty')
      return
    }
    const log = withFeedbackConversation(existing, conversationId)
    if (log === existing) return
    await writeLog(client, snapshot, log, {})
  } catch (error) {
    console.warn('[content-log] feedback conversation was not stored:', error instanceof Error ? error.message : error)
  }
}

/** Store a reject on the current version. The review route still writes `rejection_reason`. */
export async function recordVersionRejection(
  client: SupabaseClient,
  contentOutputId: string,
  reason: string,
): Promise<void> {
  const text = reason.trim()
  if (!text) return
  try {
    const snapshot = await readPieceLogSnapshot(client, contentOutputId)
    if (!snapshot) return
    const creator = await runCreatorForSnapshot(client, snapshot)
    const log = withRejection(parseContentLog(snapshot.contentLog), { ...snapshot, rejectionReason: text, reviewStatus: 'rejected' }, creator, text)
    await writeLog(client, snapshot, log, {})
  } catch (error) {
    console.warn('[content-log] rejection was stored on the piece but not on the log:', error instanceof Error ? error.message : error)
  }
}

export interface LoadedPieceLog {
  id: string
  runId: string | null
  workspaceId: string | null
  versionNumber: number
  generatedAt: string | null
  reviewStatus: string | null
  rejectionReason: string | null
  regenerationFeedback: string | null
  publisherId: string | null
  agentTaskId: string | null
}

/**
 * Version lists for pieces the caller has already authorized, for a page of the feed.
 * A piece with only its current version is left off: the card already is that version.
 * A missing `content_log` column leaves the feed unchanged.
 */
export async function loadContentLogsById(
  client: SupabaseClient,
  workspaceId: string,
  ids: string[],
): Promise<Map<string, ContentLogEntry[]>> {
  const logs = new Map<string, ContentLogEntry[]>()
  if (ids.length === 0) return logs
  const { data, error } = await client
    .from('content_outputs')
    .select('id, content_log')
    .eq('client_workspace_id', workspaceId)
    .in('id', ids)
  if (error) {
    if (!isMissingContentLogColumn(error)) {
      console.warn('[content-log] feed version list was not loaded:', error.message)
    }
    return logs
  }
  for (const row of (data ?? []) as Array<{ id?: string; content_log?: unknown }>) {
    if (typeof row.id !== 'string') continue
    const entries = parseContentLog(row.content_log)
    if (entries.length > 1) logs.set(row.id, entries)
  }
  return logs
}

/** Each version plus the slides that version actually generated. */
export function withVersionImages(
  entries: ContentLogEntry[],
  variants: Array<{ id: string; imageUrls?: string[] }>,
): Array<ContentLogEntry & { imageUrls: string[] }> {
  const links = versionVariantIds(entries, variants.map((variant) => ({ id: variant.id })))
  const images = new Map(variants.map((variant) => [
    variant.id,
    (variant.imageUrls ?? []).filter((url) => url.trim().length > 0),
  ]))
  return [...entries]
    .sort((a, b) => a.version - b.version)
    .map((entry) => {
      const variantId = links[entry.version]
      return {
        ...entry,
        ...(variantId ? { variantId } : {}),
        imageUrls: variantId ? images.get(variantId) ?? [] : [],
      }
    })
}

/** Adds each version's slides to a feed page. A missing variants table leaves the names in place. */
export async function withFeedVersionPictures(
  client: SupabaseClient,
  workspaceId: string,
  logs: Map<string, ContentLogEntry[]>,
): Promise<Map<string, Array<ContentLogEntry & { imageUrls: string[] }>>> {
  const pictured = new Map<string, Array<ContentLogEntry & { imageUrls: string[] }>>()
  const ids = [...logs.keys()]
  if (ids.length === 0) return pictured
  const { data, error } = await client
    .from('content_render_variants')
    .select('id, content_output_id, image_urls')
    .eq('client_workspace_id', workspaceId)
    .in('content_output_id', ids)
  const variantsByPiece = new Map<string, Array<{ id: string; imageUrls: string[] }>>()
  if (error) {
    if (!/content_render_variants|schema cache|does not exist/i.test(error.message ?? '')) {
      console.warn('[content-log] version pictures were not loaded:', error.message)
    }
  } else {
    for (const row of (data ?? []) as Array<{ id?: string; content_output_id?: string; image_urls?: unknown }>) {
      if (typeof row.id !== 'string' || typeof row.content_output_id !== 'string') continue
      const imageUrls = Array.isArray(row.image_urls)
        ? row.image_urls.filter((url): url is string => typeof url === 'string' && url.trim().length > 0)
        : []
      const list = variantsByPiece.get(row.content_output_id) ?? []
      list.push({ id: row.id, imageUrls })
      variantsByPiece.set(row.content_output_id, list)
    }
  }
  for (const [id, entries] of logs) {
    pictured.set(id, withVersionImages(entries, variantsByPiece.get(id) ?? []))
  }
  return pictured
}

/** The log for a piece the caller has already authorized. Other workspaces' rows are dropped. */
export async function loadPieceContentLog(
  client: SupabaseClient,
  piece: LoadedPieceLog,
): Promise<ContentLogEntry[]> {
  const creator = await creatorForRun(client, {
    publisherId: piece.publisherId,
    agentTaskId: piece.agentTaskId,
  }).catch(() => creatorLabel({}))
  const fallback: ContentLogSource = {
    version: piece.versionNumber > 0 ? piece.versionNumber : 1,
    generatedAt: piece.generatedAt,
    createdBy: creator.createdBy,
    createdByKind: creator.createdByKind,
    reviewStatus: piece.reviewStatus,
    rejectionReason: piece.rejectionReason,
    changed: piece.regenerationFeedback,
  }
  if (!piece.runId || !piece.workspaceId) return buildContentLog([fallback])
  try {
    const mine = await selectVersionRows(client, piece.runId, piece.workspaceId)
    const current = mine.find((row) => row.id === piece.id) ?? null
    const stored = parseContentLog(current?.content_log)
    if (stored.length > 0) {
      const liveReason = piece.rejectionReason?.trim() ?? ''
      if (!liveReason) return stored
      return withRejection(stored, {
        id: piece.id,
        runId: piece.runId,
        workspaceId: piece.workspaceId,
        versionNumber: piece.versionNumber > 0 ? piece.versionNumber : stored[stored.length - 1].version,
        generatedAt: piece.generatedAt,
        reviewStatus: piece.reviewStatus,
        rejectionReason: liveReason,
        regenerationFeedback: piece.regenerationFeedback,
        contentLog: stored,
      }, creator, liveReason)
    }
    const sources: ContentLogSource[] = (mine.length > 0 ? mine : [fallbackRow(piece)]).map((row) => ({
      version: typeof row.version_number === 'number' && row.version_number > 0 ? row.version_number : 1,
      generatedAt: row.created_at ?? null,
      createdBy: creator.createdBy,
      createdByKind: creator.createdByKind,
      reviewStatus: row.review_status ?? null,
      rejectionReason: row.rejection_reason ?? null,
      changed: row.regeneration_feedback ?? null,
    }))
    const built = buildContentLog(sources)
    return built.length > 0 ? built : buildContentLog([fallback])
  } catch (error) {
    console.warn('[content-log] load failed:', error instanceof Error ? error.message : error)
    return buildContentLog([fallback])
  }
}

function fallbackRow(piece: LoadedPieceLog): LogRow {
  return {
    id: piece.id,
    run_id: piece.runId,
    client_workspace_id: piece.workspaceId,
    version_number: piece.versionNumber,
    created_at: piece.generatedAt,
    review_status: piece.reviewStatus,
    rejection_reason: piece.rejectionReason,
    regeneration_feedback: piece.regenerationFeedback,
  }
}
