import { NextResponse, after } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  isStaffActor,
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
  type WorkspaceActorSession,
} from '@/lib/workspace/resolve-workspace-actor'
import { fetchActiveLessonRows, isMissingLessonColumnError, refreshLessonSheet, unwrapVerbatimLesson } from './lessons'
import { STAFF_NOTE_LESSON } from './propose-rule'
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
  resolved_by, resolved_at, targets, hit_count, last_seen_at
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
      fetchActiveLessonRows(session.client, workspaceId, columns, legacy ? 'legacy' : 'full'),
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
  // A client sees every lesson, but a STAFF reviewer's raw rejection wording stays with staff: the
  // owner reads the reason only on the lessons their own rejections taught, and a lesson that is a
  // staff reviewer's words verbatim is shown to them as a neutral note. `via` alone cannot say
  // whether someone is staff (a staff member who created the workspace resolves as the owner).
  const staff = session.via === 'staff' || await isStaffActor(session.client, session.actorUserId)
  const visible = rules.map((rule) => {
    if (staff || rule.created_by === session.actorUserId) return rule
    const verbatim = typeof rule.rule_text === 'string' && unwrapVerbatimLesson(rule.rule_text) !== rule.rule_text
    return { ...rule, origin_reason: null, ...(verbatim ? { rule_text: STAFF_NOTE_LESSON } : {}) }
  })
  return NextResponse.json({ rules: visible })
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
