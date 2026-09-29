import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  isStaffActor: vi.fn(),
  revertLearningRule: vi.fn(),
  refreshLessonSheet: vi.fn(),
  after: vi.fn(),
}))

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: mocks.after,
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mocks.getUser } }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  isStaffActor: mocks.isStaffActor,
  workspaceActorErrorResponse: () => Response.json({ error: 'Workspace not found or access denied' }, { status: 403 }),
}))
vi.mock('./rule-actions', () => ({
  approveLearningRule: vi.fn(),
  dismissLearningRule: vi.fn(),
  revertLearningRule: mocks.revertLearningRule,
}))
vi.mock('./lessons', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lessons')>()),
  refreshLessonSheet: mocks.refreshLessonSheet,
}))

import { listLearningRules, runLearningRuleAction } from './rule-route'
import { loadWorkspaceLessons } from './lessons'
import { STAFF_NOTE_LESSON } from './propose-rule'

const WS = '11111111-1111-4111-8111-111111111111'
const OWNER = '22222222-2222-4222-8222-222222222222'

const STAFF = '99999999-9999-4999-8999-999999999999'
const LISTED = [
  { id: 'rule-1', status: 'applied', rule_text: 'Never use hashtags', created_by: STAFF, origin_reason: 'Hashtags AGAIN. Who wrote this rubbish?' },
  { id: 'rule-2', status: 'applied', rule_text: 'Keep the palette', created_by: OWNER, origin_reason: 'Colours are off-brand.' },
]

/** A PostgREST-shaped stub over `rows`: honours the workspace and status filters, pages with range. */
function listingClient(rows: Array<Record<string, unknown>> = LISTED) {
  const filters: Array<[string, unknown]> = []
  const client = {
    from: () => {
      const where: Array<(row: Record<string, unknown>) => boolean> = []
      const matching = () => rows.filter((row) => where.every((keep) => keep(row)))
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = (col: string, val: unknown) => {
        filters.push([col, val])
        if (col !== 'client_workspace_id') where.push((row) => row[col] === val)
        return chain
      }
      chain.in = (col: string, vals: unknown[]) => { where.push((row) => vals.includes(row[col])); return chain }
      chain.order = () => chain
      chain.range = async (from: number, to: number) => ({ data: matching().slice(from, to + 1), error: null })
      chain.limit = async (n: number) => ({ data: matching().slice(0, n), error: null })
      return chain
    },
  }
  return { client, filters }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getUser.mockResolvedValue({ data: { user: { id: OWNER } } })
  mocks.isStaffActor.mockResolvedValue(false)
})

describe('lessons panel routes — owner or staff (ENG-892)', () => {
  it('lets the workspace OWNER (not staff) read their lessons, scoped to their workspace', async () => {
    const { client, filters } = listingClient()
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, client, workspaceId: WS, actorUserId: OWNER, via: 'owner' })

    const response = await listLearningRules(WS)

    expect(response.status).toBe(200)
    const { rules } = await response.json() as { rules: Array<Record<string, unknown>> }
    expect(rules.map((rule) => rule.rule_text)).toEqual(['Never use hashtags', 'Keep the palette'])
    expect(mocks.resolveWorkspaceActor).toHaveBeenCalledWith(WS, OWNER)
    expect(filters.filter(([col]) => col === 'client_workspace_id').every(([, val]) => val === WS)).toBe(true)
    expect(filters.filter(([col]) => col === 'client_workspace_id')).toHaveLength(3)
  })

  it('lists EVERY active lesson — the same set the writers apply — then the undone ones (round 2, #8)', async () => {
    const active = Array.from({ length: 1250 }, (_, i) => ({
      id: `active-${i}`, status: 'applied', rule_text: `Lesson ${i} about the brand voice.`, failure_signature: 's', created_by: OWNER, origin_reason: 'r',
    }))
    const undone = [
      { id: 'gone-1', status: 'reverted', rule_text: 'Old lesson', created_by: OWNER },
      { id: 'gone-2', status: 'dismissed', rule_text: 'Wrong lesson', created_by: OWNER },
    ]
    const { client } = listingClient([...undone, ...active])
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, client, workspaceId: WS, actorUserId: OWNER, via: 'owner' })

    const { rules } = await (await listLearningRules(WS)).json() as { rules: Array<Record<string, unknown>> }
    const listedActive = rules.filter((rule) => rule.status === 'applied').map((rule) => rule.id)
    expect(listedActive).toHaveLength(1250)
    // Active first, then the undone ones, never mixed in.
    expect(rules.slice(0, 1250).every((rule) => rule.status === 'applied')).toBe(true)
    expect(rules.slice(1250).map((rule) => rule.id)).toEqual(['gone-1', 'gone-2'])

    const loaded = await loadWorkspaceLessons(client as never, WS)
    expect(loaded.ok && loaded.lessons.map((lesson) => lesson.id)).toEqual(listedActive)
  })

  it("shows a client the lesson text, a staff reviewer's raw reason to staff only (finding 16)", async () => {
    const { client } = listingClient()
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, client, workspaceId: WS, actorUserId: OWNER, via: 'owner' })
    const asOwner = await (await listLearningRules(WS)).json() as { rules: Array<Record<string, unknown>> }
    expect(asOwner.rules[0]).toMatchObject({ rule_text: 'Never use hashtags', origin_reason: null })
    // Their own rejection wording is theirs to read.
    expect(asOwner.rules[1]).toMatchObject({ origin_reason: 'Colours are off-brand.' })

    // A lesson that is a staff reviewer's words verbatim is shown to the client as a neutral note.
    const verbatim = listingClient([
      { id: 'rule-v', status: 'applied', rule_text: 'Reviewer\'s correction, in their words: "Hashtags AGAIN. Lazy."', created_by: STAFF, origin_reason: 'Hashtags AGAIN. Lazy.' },
    ])
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, client: verbatim.client, workspaceId: WS, actorUserId: OWNER, via: 'owner' })
    const redacted = await (await listLearningRules(WS)).json() as { rules: Array<Record<string, unknown>> }
    expect(redacted.rules[0]).toMatchObject({ rule_text: STAFF_NOTE_LESSON, origin_reason: null })
    expect(JSON.stringify(redacted)).not.toContain('Lazy')
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, client, workspaceId: WS, actorUserId: OWNER, via: 'owner' })

    // A staff member who happens to have created the workspace resolves as the owner — still staff.
    mocks.isStaffActor.mockResolvedValue(true)
    const asStaff = await (await listLearningRules(WS)).json() as { rules: Array<Record<string, unknown>> }
    expect(asStaff.rules[0]).toMatchObject({ origin_reason: 'Hashtags AGAIN. Who wrote this rubbish?' })
  })

  it('lets the owner undo a lesson, and rebuilds the consolidated sheet after the response', async () => {
    const { client } = listingClient()
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, client, workspaceId: WS, actorUserId: OWNER, via: 'owner' })
    mocks.revertLearningRule.mockResolvedValue({ ok: true })

    const response = await runLearningRuleAction(WS, 'rule-1', 'revert')

    expect(response.status).toBe(200)
    expect(mocks.revertLearningRule).toHaveBeenCalledWith(client, { ruleId: 'rule-1', workspaceId: WS, actorUserId: OWNER })
    expect(mocks.after).toHaveBeenCalledOnce()
    await mocks.after.mock.calls[0][0]()
    expect(mocks.refreshLessonSheet).toHaveBeenCalledWith(client, WS)
  })

  it('refuses someone who is neither the owner nor staff', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: false, reason: 'not_authorized' })

    expect((await listLearningRules(WS)).status).toBe(403)
    expect((await runLearningRuleAction(WS, 'rule-1', 'revert')).status).toBe(403)
    expect(mocks.revertLearningRule).not.toHaveBeenCalled()
  })

  it('refuses a signed-out caller', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } })
    expect((await listLearningRules(WS)).status).toBe(401)
  })
})
