import { NextResponse, after } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  isStaffActor,
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
  type WorkspaceActorSession,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { fetchActiveLessonRows, isMissingLessonColumnError, refreshLessonSheet } from './lessons'
import { lessonKey } from './propose-rule'
import { approveLearningRule, dismissLearningRule, revertLearningRule } from './rule-actions'

/**
 * ENG-892 — the lessons panel's routes, for the workspace owner AND staff.
 *
 * `resolveWorkspaceActor` (`created_by = actor OR is_staff(actor)`), not the staff-only session they
 * used before: a client's rejections teach their own workspace, so the client can see what was
 * learned and undo a lesson that got them wrong. Every read and write stays filtered to the
 * resolved workspace id.
 */
async function resolveActor(
  workspaceId: string,
): Promise<{ ok: true; session: WorkspaceActorSession } | { ok: false; response: Response }> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { ok: false, response: workspaceActorErrorResponse(actor) }
  return { ok: true, session: actor }
}

const LESSON_LIST_COLUMNS = `
  id, status, rule_text, origin_reason, failure_signature, content_output_id, created_by, created_at,
  resolved_by, resolved_at, targets, hit_count, last_seen_at, first_rejection_key:evidence->0->>rejection_key
`
const LEGACY_LESSON_LIST_COLUMNS = `
  id, status, rule_text, origin_reason, failure_signature, content_output_id, created_by, created_at,
  resolved_by, resolved_at
`

/** Waiting (pre-ENG-892 proposed) lessons are read in full; undone ones only the most recent. */
const WAITING_PAGE = 1000
const HISTORY_LIMIT = 100

type ListRow = Record<string, unknown>
type ListResult = { data: ListRow[]; error: { code?: string | null; message: string } | null }

async function readWaiting(client: WorkspaceActorSession['client'], workspaceId: string, columns: string): Promise<ListResult> {
  const rows: ListRow[] = []
  for (let from = 0; ; from += WAITING_PAGE) {
    const { data, error } = await client
      .from('workspace_learning_rules')
      .select(columns)
      .eq('client_workspace_id', workspaceId)
      .eq('status', 'proposed')
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, from + WAITING_PAGE - 1)
    if (error) return { data: [], error }
    const page = (data ?? []) as unknown as ListRow[]
    rows.push(...page)
    if (page.length < WAITING_PAGE) return { data: rows, error: null }
  }
}

async function readHistory(client: WorkspaceActorSession['client'], workspaceId: string, columns: string): Promise<ListResult> {
  const { data, error } = await client
    .from('workspace_learning_rules')
    .select(columns)
    .eq('client_workspace_id', workspaceId)
    .in('status', ['dismissed', 'reverted'])
    .order('resolved_at', { ascending: false })
    .limit(HISTORY_LIMIT)
  return error ? { data: [], error } : { data: (data ?? []) as unknown as ListRow[], error: null }
}

/**
 * The lessons panel: EVERY active lesson — the same set, in the same order, the prompt loader
 * applies (`fetchActiveLessonRows`), so no active lesson is hidden and impossible to undo — then every
 * waiting one, then the most recent undone ones.
 */
export async function listLearningRules(workspaceId: string): Promise<Response> {
  const actor = await resolveActor(workspaceId)
  if (!actor.ok) return actor.response
  const session = actor.session
  const readAll = async (columns: string, legacy: boolean) => {
    const [active, waiting, history] = await Promise.all([
      // Every scope (ENG-2006): an ad lesson is listed here too, so it can always be seen and undone.
      fetchActiveLessonRows(session.client, workspaceId, columns, legacy ? 'legacy' : 'full', 'any'),
      readWaiting(session.client, workspaceId, columns),
      readHistory(session.client, workspaceId, columns),
    ])
    const error = active.error ?? waiting.error ?? history.error
    return { rules: [...active.data, ...waiting.data, ...history.data], error }
  }
  let { rules, error } = await readAll(LESSON_LIST_COLUMNS, false)
  if (error && isMissingLessonColumnError(error)) ({ rules, error } = await readAll(LEGACY_LESSON_LIST_COLUMNS, true))

  if (error) {
    const message = error.message ?? ''
    console.error('[learning/rules] list error:', message)
    // 42P01 = undefined_table — the ENG-39 migration was never auto-applied (hand-run only).
    const missingTable = error.code === '42P01' || /workspace_learning_rules/i.test(message)
    return NextResponse.json(
      {
        error: missingTable
          ? 'Learning rules table is missing — apply supabase/migrations/20260726_workspace_learning_loop.sql'
          : 'Failed to load rules',
      },
      { status: 500 },
    )
  }
  // Anyone in the workspace reads each lesson as it is stored — the actionable text the writer is
  // given, and the reason that taught it. Rejection reasons are already visible to the client
  // workspace (the review panel and the feed card show them); staff write them accordingly. Rows
  // from before ENG-892 were written under a staff-only contract, so a client reads those without
  // another reviewer's note (`clientViewOfLegacyRow`).
  const legacyFromOthers = rules.some((rule) => isPreEng892Row(rule) && rule.created_by !== session.actorUserId)
  if (!legacyFromOthers || session.via === 'staff' || await isStaffActor(session.client, session.actorUserId)) {
    return NextResponse.json({ rules })
  }
  return NextResponse.json({
    rules: rules.map((rule) => (isPreEng892Row(rule) && rule.created_by !== session.actorUserId ? clientViewOfLegacyRow(rule) : rule)),
  })
}

/**
 * ENG-892's lessons began with migration 20260929_01. Rows before it (ENG-39) were written under a
 * STAFF-ONLY contract (RLS 20260726): their `origin_reason` and, when it was the reviewer's words,
 * their `rule_text` were never meant for the client — and the piece's `rejection_reason` may have
 * changed since. A row is from before when its first evidence entry was not written by the ENG-892
 * capture (no `rejection_key`: the migration backfilled one without it, and pre-ENG-892 code wrote
 * none), or when it was created before the migration's day.
 */
const ENG892_LESSONS_FROM = Date.parse('2026-09-29T00:00:00Z')
const LEGACY_STAFF_NOTE = 'A lesson from an earlier A47 review of a piece like this; the reviewer\'s note is kept for staff.'

export function isPreEng892Row(rule: ListRow): boolean {
  const keyed = typeof rule.first_rejection_key === 'string' && rule.first_rejection_key.length > 0
  const createdAt = typeof rule.created_at === 'string' ? Date.parse(rule.created_at) : Number.NaN
  return !keyed || (Number.isFinite(createdAt) && createdAt < ENG892_LESSONS_FROM)
}

/** A client's view of a pre-ENG-892 row another reviewer wrote: no note; no text that IS the note. */
function clientViewOfLegacyRow(rule: ListRow): ListRow {
  const text = typeof rule.rule_text === 'string' ? rule.rule_text : ''
  const reason = typeof rule.origin_reason === 'string' ? rule.origin_reason : ''
  const textKey = lessonKey(text)
  const reasonKey = lessonKey(reason)
  // The old capture kept the reviewer's words (cut at 200 characters) when it could not distil them.
  const verbatim = textKey.length > 0 && reasonKey.length > 0 && (reasonKey === textKey || reasonKey.startsWith(textKey) || textKey.startsWith(reasonKey))
  return { ...rule, origin_reason: null, ...(verbatim ? { rule_text: LEGACY_STAFF_NOTE } : {}) }
}

const ACTIONS = {
  approve: approveLearningRule,
  dismiss: dismissLearningRule,
  revert: revertLearningRule,
} as const

export async function runLearningRuleAction(
  workspaceId: string,
  ruleId: string,
  action: keyof typeof ACTIONS,
): Promise<Response> {
  const actor = await resolveActor(workspaceId)
  if (!actor.ok) return actor.response
  // Approving, dismissing or undoing a lesson changes how the writer works; an external
  // (review-only) user may read the lessons but not change them (ENG-925).
  const externalDenial = await forbidIfExternal(actor.session.client, actor.session.actorUserId)
  if (externalDenial) return externalDenial
  const result = await ACTIONS[action](actor.session.client, {
    ruleId,
    workspaceId,
    actorUserId: actor.session.actorUserId,
  })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 })
  // The active set changed, so the consolidated sheet is stale until rebuilt. Until then the loader
  // compacts every lesson instead; nothing is lost in the gap.
  const client = actor.session.client
  after(() => refreshLessonSheet(client, workspaceId))
  return NextResponse.json({ ok: true })
}
