/**
 * ENG-2009 — "Reject & fix it": a reviewer rejects a piece with a note, and the agent fixes that same
 * piece from the note instead of the story being dropped.
 *
 * The client's "Request changes" (ENG-1258, `client-feedback.ts`) already starts a staff chat on the
 * same piece. This is the team's version of it: the reviewer is the actor, the turn changes only what
 * the note asks for, and the piece comes back to "Review needed" when the turn ends, whether or not
 * the agent could do it. The reject itself (and the lesson it teaches) is unchanged: the route stores
 * it first, exactly as "Just reject" does.
 *
 * State lives on the version log (`content_log[].fixes`), so no column is added:
 * - requested: the rejected version gains a fix with the turn's task id;
 * - settled: the piece goes back to `pending_review` FIRST (only if nobody reviewed it since the fix
 *   was asked), then that fix gains `outcome` and the agent's last reply. Settling is idempotent and
 *   runs from the end of the agent turn, with the feed as a fallback for a turn that ended another way
 *   (Stop, the reconciler) or a settle that failed half way.
 *
 * Log writes are compare-and-set on `version_number` and checked after the write, because the agent's
 * own edits append versions to the same JSON column while a fix runs.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { createHash, randomUUID } from 'node:crypto'

import { TERMINAL_AGENT_TASK_STATUSES } from '@/lib/agent/durable/contracts'
import { createAgentTurn } from '@/lib/agent/durable/task-store'

import {
  parseContentLog,
  readPieceLogSnapshot,
  type ContentLogEntry,
  type ContentLogFix,
  type PieceLogSnapshot,
} from './content-log'

import { MAX_FIXES_PER_PIECE, type PieceFixCard } from './staff-fix-rules'

export { FIX_LIMIT_MESSAGE, MAX_FIXES_PER_PIECE, type PieceFixCard } from './staff-fix-rules'
export const STAFF_FIX_MARK = 'This is a fix the team asked for.'

const NOTE_LIMIT = 4_000
const REPLY_LIMIT = 280
const PIECE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** The turn's opening message. The mark and the piece id are read back when the turn ends. PURE. */
export function staffFixInstruction(pieceId: string, note: string): string {
  return [
    STAFF_FIX_MARK,
    `Piece id: ${pieceId}.`,
    'Fix this same piece. Do not make a new piece.',
    'Change only what the note below asks for. Keep every other slide, word, picture and scene exactly as it is.',
    'If part of the note cannot be done, do the rest. Then START your reply with what you could not do and why, in one or two plain sentences, before saying what you changed.',
    '',
    `The note: ${note.trim().slice(0, NOTE_LIMIT)}`,
  ].join('\n')
}

/** The piece a fix turn works on, or null when the message is not a fix request. PURE. */
export function pieceIdFromFixInstruction(message: unknown): string | null {
  if (typeof message !== 'string' || !message.startsWith(STAFF_FIX_MARK)) return null
  const match = /^Piece id: ([0-9a-f-]{36})\.$/im.exec(message)
  return match && PIECE_ID.test(match[1]) ? match[1] : null
}

/** Every fix request on the log, oldest first, with the version it was asked on. PURE. */
function allFixes(entries: readonly ContentLogEntry[]): Array<{ entry: ContentLogEntry; fix: ContentLogFix }> {
  return entries.flatMap((entry) => (entry.fixes ?? []).map((fix) => ({ entry, fix })))
}

/** How many fixes this piece has had asked for, across every version. PURE. */
export function fixCount(entries: readonly ContentLogEntry[]): number {
  return allFixes(entries).length
}

/** The newest fix request on the log, with the version it was asked on. PURE. */
export function latestFix(entries: readonly ContentLogEntry[]): { entry: ContentLogEntry; fix: ContentLogFix } | null {
  return allFixes(entries).at(-1) ?? null
}

/** A fix is still running on this piece: a second one must wait for it. PURE. */
export function fixRunning(entries: readonly ContentLogEntry[]): boolean {
  const latest = latestFix(entries)
  return Boolean(latest && !latest.fix.outcome)
}

/** Adds the fix request to the current (just rejected) version. PURE. */
export function withFixRequest(entries: readonly ContentLogEntry[], version: number, fix: ContentLogFix): ContentLogEntry[] {
  if (entries.length === 0) return [...entries]
  const index = entries.findIndex((entry) => entry.version === version)
  const at = index >= 0 ? index : entries.length - 1
  return entries.map((entry, i) => (i === at ? { ...entry, fixes: [...(entry.fixes ?? []), fix] } : { ...entry }))
}

/**
 * What the card says came of a fix. A render the turn started can land after the turn ended (a reel,
 * a queued picture): a version newer than the one the fix was asked on means it changed. PURE.
 */
export function fixCardState(entries: readonly ContentLogEntry[], asked: { entry: ContentLogEntry; fix: ContentLogFix }): PieceFixCard['state'] {
  if (!asked.fix.outcome) return 'fixing'
  if (asked.fix.outcome === 'unchanged' && entries.some((entry) => entry.version > asked.entry.version)) return 'changed'
  return asked.fix.outcome
}

/** The columns a fix can change, whatever the format. */
const PIECE_MEDIA_COLUMNS = 'version_number, content, carousel_copy, carousel_structure, generated_image_urls, hero_image, video_url, audio_file'

/** A stable hash of a piece's words and media. PURE. */
export function pieceFingerprint(row: Record<string, unknown>): string {
  const keys = PIECE_MEDIA_COLUMNS.split(', ')
  return createHash('sha256').update(JSON.stringify(keys.map((key) => row[key] ?? null))).digest('hex').slice(0, 32)
}

async function readPieceFingerprint(client: SupabaseClient, pieceId: string): Promise<string | null> {
  const { data, error } = await client.from('content_outputs').select(PIECE_MEDIA_COLUMNS).eq('id', pieceId).maybeSingle()
  if (error || !data) return null
  return pieceFingerprint(data as unknown as Record<string, unknown>)
}

/**
 * The settled log, or null when there is nothing to settle (no such fix, or already settled). PURE.
 * The agent changed the piece when a newer version followed, or the words and media differ from when
 * the fix was asked (a video edit keeps its version number).
 */
export function withFixOutcome(
  entries: readonly ContentLogEntry[],
  taskId: string,
  reply: string | null,
  fingerprintNow: string | null = null,
): { log: ContentLogEntry[]; outcome: 'changed' | 'unchanged' } | null {
  const index = entries.findIndex((entry) => entry.fixes?.some((fix) => fix.taskId === taskId))
  if (index < 0) return null
  const asked = entries[index]
  const current = asked.fixes!.find((fix) => fix.taskId === taskId)!
  if (current.outcome) return null
  const newerVersion = entries.some((entry) => entry.version > asked.version)
  const mediaMoved = Boolean(current.before && fingerprintNow && current.before !== fingerprintNow)
  const outcome = newerVersion || mediaMoved ? 'changed' : 'unchanged'
  const shortReply = shortenReply(reply)
  const settled: ContentLogFix = { ...current, outcome, ...(shortReply ? { reply: shortReply } : {}) }
  return {
    log: entries.map((entry, i) => (i === index
      ? { ...entry, fixes: entry.fixes!.map((fix) => (fix.taskId === taskId ? settled : fix)) }
      : { ...entry })),
    outcome,
  }
}

/** The fix with this task id, wherever it sits on the log. PURE. */
export function findFix(entries: readonly ContentLogEntry[], taskId: string): ContentLogFix | null {
  return allFixes(entries).find(({ fix }) => fix.taskId === taskId)?.fix ?? null
}

const LOG_WRITE_TRIES = 4

/**
 * Rewrite the piece's log with `change`, only over the log it was built from. The agent's edits append
 * versions to the same column while a fix runs, so the write is compare-and-set on `version_number`
 * and read back: a lost write is built again from the fresh log. `change` returns null when there is
 * nothing (left) to write. True once `done` holds on the stored log.
 */
async function changePieceLog(
  client: SupabaseClient,
  pieceId: string,
  change: (log: ContentLogEntry[], snapshot: PieceLogSnapshot) => ContentLogEntry[] | null,
  done: (log: ContentLogEntry[]) => boolean,
): Promise<boolean> {
  for (let attempt = 0; attempt < LOG_WRITE_TRIES; attempt += 1) {
    const snapshot = await readPieceLogSnapshot(client, pieceId)
    if (!snapshot) return false
    const log = parseContentLog(snapshot.contentLog)
    if (done(log)) return true
    const next = change(log, snapshot)
    if (!next) return false
    let write = client
      .from('content_outputs')
      .update({ content_log: next })
      .eq('id', pieceId)
      .eq('version_number', snapshot.versionNumber)
    if (snapshot.workspaceId) write = write.eq('client_workspace_id', snapshot.workspaceId)
    const { error } = await write
    if (error) {
      console.warn('[staff-fix] the log was not written:', error.message)
      return false
    }
  }
  const final = await readPieceLogSnapshot(client, pieceId)
  return Boolean(final && done(parseContentLog(final.contentLog)))
}

/** A sentence that says what the agent could not do. These are what the reviewer most needs. */
const COULD_NOT = /\b(could not|couldn['’]t|cannot|can['’]t|unable|was not able|wasn['’]t able|not able|did not|didn['’]t|no (?:photo|picture|image|source))\b/i

/**
 * The agent's reply, short enough for the card, without markdown. When it is too long, the sentences
 * saying what could NOT be done come first: they are the reason the line exists, and agents tend to
 * put them last (staging, 10 Nov: the "could not verify the photo" sentence was cut off). PURE.
 */
export function shortenReply(reply: string | null | undefined): string | null {
  if (!reply) return null
  const plain = reply
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!plain) return null
  if (plain.length <= REPLY_LIMIT) return plain
  const sentences = plain.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g)?.map((sentence) => sentence.trim()).filter(Boolean) ?? [plain]
  const ordered = [...sentences.filter((s) => COULD_NOT.test(s)), ...sentences.filter((s) => !COULD_NOT.test(s))]
  let kept = ''
  for (const sentence of ordered) {
    const next = kept ? `${kept} ${sentence}` : sentence
    if (next.length > REPLY_LIMIT) break
    kept = next
  }
  if (kept) return kept
  const cut = ordered[0].slice(0, REPLY_LIMIT)
  return `${cut.replace(/\s+\S*$/, '')}…`
}

export type StaffFixStart =
  | { started: true; conversationId: string; taskId: string }
  | { started: false; reason: 'limit' | 'busy' | 'no_log' | 'error' }

type CreateTurn = (input: {
  workspaceId: string
  actorUserId: string
  conversationId?: string
  clientRequestId: string
  instruction: string
}) => Promise<{ id: string; conversationId: string }>

/** `create_agent_turn` refused because the chat already has an open turn. PURE. */
export function isBusyChatError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /nonterminal task|23505/i.test(message)
}

async function dispatchTurn(taskId: string): Promise<void> {
  const { dispatchAgentTask } = await import('@/lib/agent/durable/dispatcher')
  await dispatchAgentTask(taskId)
}

/**
 * The chat that made the piece, when the reviewer started it, so the agent has the story's context.
 * Anyone else's chat (or an unattended run) gets a fresh chat of the reviewer's own.
 */
async function reviewersOwnMakingChat(
  client: SupabaseClient,
  runId: string | null,
  workspaceId: string,
  reviewerId: string,
): Promise<string | null> {
  if (!runId) return null
  const { data: run } = await client.from('runs').select('conversation_id').eq('id', runId).maybeSingle()
  const conversationId = (run as { conversation_id?: string | null } | null)?.conversation_id
  if (typeof conversationId !== 'string') return null
  const { data: conversation } = await client
    .from('agent_conversations')
    .select('started_by, workspace_id')
    .eq('id', conversationId)
    .maybeSingle()
  const row = conversation as { started_by?: string | null; workspace_id?: string | null } | null
  return row?.workspace_id === workspaceId && row.started_by === reviewerId ? conversationId : null
}

/**
 * Start the fix turn for a reject the route has ALREADY stored. Never throws: a fix that cannot start
 * leaves an ordinary reject, which is what the reviewer would have had before this.
 */
export async function startStaffFixTurn(
  input: { client: SupabaseClient; requesterId: string; workspaceId: string; pieceId: string; note: string },
  deps: { createTurn?: CreateTurn; dispatchTask?: (taskId: string) => Promise<unknown>; now?: () => Date } = {},
): Promise<StaffFixStart> {
  const createTurn = deps.createTurn ?? createAgentTurn
  const dispatchTask = deps.dispatchTask ?? dispatchTurn
  try {
    const snapshot = await readPieceLogSnapshot(input.client, input.pieceId)
    const log = parseContentLog(snapshot?.contentLog)
    if (!snapshot || log.length === 0) return { started: false, reason: 'no_log' }
    if (fixCount(log) >= MAX_FIXES_PER_PIECE) return { started: false, reason: 'limit' }
    if (fixRunning(log)) return { started: false, reason: 'busy' }

    const before = await readPieceFingerprint(input.client, input.pieceId)
    const instruction = staffFixInstruction(input.pieceId, input.note)
    let existing = await reviewersOwnMakingChat(input.client, snapshot.runId, input.workspaceId, input.requesterId)
    let turn: { id: string; conversationId: string }
    try {
      turn = await createTurn({
        workspaceId: input.workspaceId,
        actorUserId: input.requesterId,
        ...(existing ? { conversationId: existing } : {}),
        clientRequestId: randomUUID(),
        instruction,
      })
    } catch (error) {
      // The making chat is busy (one open turn per chat): the fix gets a chat of its own. Only for
      // that refusal — any other error may have created the turn, and a retry would start a second.
      if (!existing || !isBusyChatError(error)) throw error
      existing = null
      turn = await createTurn({ workspaceId: input.workspaceId, actorUserId: input.requesterId, clientRequestId: randomUUID(), instruction })
    }
    if (!existing) {
      const { error } = await input.client
        .from('agent_conversations')
        .update({ title: `Fix: ${input.note.trim().slice(0, 60)}` })
        .eq('id', turn.conversationId)
      if (error) console.error('[staff-fix] could not title the chat', { pieceId: input.pieceId, error: error.message })
    }

    const request: ContentLogFix = {
      taskId: turn.id,
      conversationId: turn.conversationId,
      note: input.note.trim().slice(0, NOTE_LIMIT),
      requestedAt: (deps.now?.() ?? new Date()).toISOString(),
      requestedBy: input.requesterId,
      ...(before ? { before } : {}),
    }
    const recorded = await changePieceLog(
      input.client,
      input.pieceId,
      (current) => (current.length === 0 ? null : withFixRequest(current, snapshot.versionNumber, request)),
      (current) => findFix(current, turn.id) !== null,
    )
    // Still dispatched: the turn exists, and its end puts the piece back in review without the record
    // (`settleStaffFixForTask`). The card just cannot say "Fixing…" for it.
    if (!recorded) console.error('[staff-fix] the fix request was not recorded on the piece', { pieceId: input.pieceId, taskId: turn.id })

    try {
      await dispatchTask(turn.id)
    } catch (error) {
      // The turn is saved; the dispatcher's sweep picks a queued turn up.
      console.error('[staff-fix] the turn was saved but did not start', {
        pieceId: input.pieceId,
        taskId: turn.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
    return { started: true, conversationId: turn.conversationId, taskId: turn.id }
  } catch (error) {
    console.error('[staff-fix] could not start the fix', {
      pieceId: input.pieceId,
      error: error instanceof Error ? error.message : String(error),
    })
    return { started: false, reason: 'error' }
  }
}

async function lastAgentReply(client: SupabaseClient, taskId: string): Promise<string | null> {
  const { data, error } = await client
    .from('agent_messages')
    .select('content')
    .eq('task_id', taskId)
    .eq('role', 'agent')
    .eq('message_type', 'text')
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) {
    console.warn('[staff-fix] could not read the reply', { taskId, error: error.message })
    return null
  }
  const content = (data?.[0] as { content?: string | null } | undefined)?.content
  return typeof content === 'string' ? content : null
}

/**
 * Back to "Review needed", unless someone reviewed the piece after `askedAt` (a human approve or
 * reject made while the fix ran wins). `draft` with no `reviewed_at` is what the agent's own render
 * selection leaves (`select_content_render_variant` clears both); a person's decision always stamps it.
 * `moved` when the row went back now, `kept` when a later decision (or a settle already done) stands,
 * `error` when the write failed and the settle must be tried again.
 */
async function backToReview(
  client: SupabaseClient,
  pieceId: string,
  workspaceId: string | null,
  askedAt: string,
): Promise<'moved' | 'kept' | 'error'> {
  const move = (scope: 'agent_render' | 'before_request') => {
    let back = client
      .from('content_outputs')
      .update({ review_status: 'pending_review', rejection_reason: null })
      .eq('id', pieceId)
      .in('review_status', ['rejected', 'draft'])
    back = scope === 'agent_render' ? back.is('reviewed_at', null) : back.lte('reviewed_at', askedAt)
    if (workspaceId) back = back.eq('client_workspace_id', workspaceId)
    return back.select('id')
  }
  let moved = false
  for (const scope of ['agent_render', 'before_request'] as const) {
    const { data, error } = await move(scope)
    if (error) {
      console.error('[staff-fix] the piece did not go back to review', { pieceId, error: error.message })
      return 'error'
    }
    if ((data ?? []).length > 0) moved = true
  }
  return moved ? 'moved' : 'kept'
}

/**
 * The fix turn ended: put the piece back in review, then record what happened. Idempotent; a second
 * call (the feed fallback after the workflow already settled) finds the outcome and does nothing, and a
 * call after a half-done settle finishes it. `missing` means the request was never recorded.
 */
export type StaffFixSettle =
  | { kind: 'settled'; outcome: 'changed' | 'unchanged'; movedBack: boolean }
  | { kind: 'missing' }
  | null

export async function settleStaffFix(
  client: SupabaseClient,
  input: { pieceId: string; taskId: string },
): Promise<StaffFixSettle> {
  const snapshot = await readPieceLogSnapshot(client, input.pieceId)
  if (!snapshot) return null
  const pending = findFix(parseContentLog(snapshot.contentLog), input.taskId)
  if (!pending) return { kind: 'missing' }
  if (pending.outcome) return null

  const back = await backToReview(client, input.pieceId, snapshot.workspaceId, pending.requestedAt)
  if (back === 'error') return null

  const [reply, now] = await Promise.all([lastAgentReply(client, input.taskId), readPieceFingerprint(client, input.pieceId)])
  let outcome: 'changed' | 'unchanged' | null = null
  const recorded = await changePieceLog(
    client,
    input.pieceId,
    (log) => {
      const settled = withFixOutcome(log, input.taskId, reply, now)
      outcome = settled?.outcome ?? null
      return settled?.log ?? null
    },
    (log) => Boolean(findFix(log, input.taskId)?.outcome),
  )
  return recorded && outcome ? { kind: 'settled', outcome, movedBack: back === 'moved' } : null
}

/**
 * End-of-turn hook: settles the fix when this task was a "Reject & fix it" turn, and is a cheap no-op
 * otherwise (one read by primary key). Never throws: it must not fail the turn it follows.
 */
export async function settleStaffFixForTask(client: SupabaseClient, taskId: string): Promise<void> {
  try {
    const { data, error } = await client.from('agent_tasks').select('input, status, created_at, workspace_id').eq('id', taskId).maybeSingle()
    if (error || !data) return
    const row = data as { input?: { message?: unknown } | null; status?: string | null; created_at?: string | null; workspace_id?: string | null }
    const pieceId = pieceIdFromFixInstruction(row.input?.message)
    if (!pieceId) return
    if (!(TERMINAL_AGENT_TASK_STATUSES as readonly string[]).includes(row.status ?? '')) return
    const settled = await settleStaffFix(client, { pieceId, taskId })
    // The request never reached the log: still hand the piece back, unless it was reviewed since.
    if (settled?.kind === 'missing' && row.created_at) await backToReview(client, pieceId, row.workspace_id ?? null, row.created_at)
  } catch (error) {
    console.error('[staff-fix] settling after the turn failed', {
      taskId,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * The fix state of each piece on a feed page, for pieces that ever had one. A fix whose turn has
 * already ended but was never settled (Stop, a reconciled task) is settled here, so the card never
 * says "Fixing…" for a turn that is over.
 */
export async function loadPieceFixes(
  client: SupabaseClient,
  settleClient: SupabaseClient,
  workspaceId: string,
  ids: string[],
): Promise<Map<string, PieceFixCard>> {
  const cards = new Map<string, PieceFixCard>()
  if (ids.length === 0) return cards
  const { data, error } = await client
    .from('content_outputs')
    .select('id, content_log')
    .eq('client_workspace_id', workspaceId)
    .in('id', ids)
  if (error) {
    if (!/content_log/.test(error.message ?? '')) console.warn('[staff-fix] feed fixes were not loaded:', error.message)
    return cards
  }

  const running: Array<{ pieceId: string; taskId: string }> = []
  for (const row of (data ?? []) as Array<{ id?: string; content_log?: unknown }>) {
    if (typeof row.id !== 'string') continue
    const log = parseContentLog(row.content_log)
    const latest = latestFix(log)
    if (!latest) continue
    const { fix } = latest
    cards.set(row.id, {
      state: fixCardState(log, latest),
      note: fix.note,
      reply: fix.reply ?? null,
      conversationId: fix.conversationId,
      count: fixCount(log),
    })
    if (!fix.outcome) running.push({ pieceId: row.id, taskId: fix.taskId })
  }
  if (running.length === 0) return cards

  const { data: tasks, error: taskError } = await settleClient
    .from('agent_tasks')
    .select('id, status')
    .eq('workspace_id', workspaceId)
    .in('id', running.map((r) => r.taskId))
  if (taskError) return cards
  const ended = new Set(((tasks ?? []) as Array<{ id: string; status: string }>)
    .filter((task) => (TERMINAL_AGENT_TASK_STATUSES as readonly string[]).includes(task.status))
    .map((task) => task.id))
  for (const { pieceId, taskId } of running) {
    if (!ended.has(taskId)) continue
    const settled = await settleStaffFix(settleClient, { pieceId, taskId }).catch(() => null)
    const card = cards.get(pieceId)
    // `settledNow` only when the row really went back: a human reject kept mid-fix stays rejected.
    if (settled?.kind === 'settled' && card) {
      cards.set(pieceId, { ...card, state: settled.outcome, ...(settled.movedBack ? { settledNow: true } : {}) })
    }
  }
  return cards
}
