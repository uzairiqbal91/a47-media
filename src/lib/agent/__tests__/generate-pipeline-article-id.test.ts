/**
 * ENG-334 U6 — the LOCAL `generate_full_pipeline` executor, kept in step with the durable handler.
 *
 * Live chat runs the durable path, but this executor is real, directly-tested code, and the two
 * behaving differently on which article a run uses is a defect on its own. Both go through the same
 * shared rescue helper; this file drives the local one through the real `executeAgentTool` dispatcher
 * with `prepareRun` mocked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const prepareRunMock = vi.fn(async (..._args: unknown[]) => ({ skipped: true, reason: 'test-shortcircuit' }))
vi.mock('@/lib/automation/orchestrator', () => ({
  prepareRun: (...args: unknown[]) => prepareRunMock(...args),
  routeByFormat: vi.fn(),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (orig) => ({
  ...(await orig<typeof import('@/lib/agent/tool-policy')>()),
  assertToolEnabled: vi.fn(async () => {}),
}))
const appendTaskEventMock = vi.fn<(input: unknown) => Promise<Record<string, unknown>>>(async () => ({}))
vi.mock('@/lib/agent/durable/task-event-store', () => ({
  appendTaskEvent: (input: unknown) => appendTaskEventMock(input),
}))

import {
  createTurnResearchState,
  executeAgentTool,
  type TurnResearchState,
} from '@/lib/agent/agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'
const RESEARCHED = '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21'
/** The 2026-08-17 incident: the researched id with one character changed. Still a valid UUID. */
const TYPO = '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f22'

/** `news` answers only for ids this publisher may use; everything else resolves as before. */
function makeClient(accessibleArticleIds: string[]) {
  const b: Record<string, unknown> = {}
  let table = ''
  let articleId = ''
  b.from = (nextTable: string) => { table = nextTable; return b }
  b.select = () => b
  b.eq = (_column: string, value: unknown) => {
    if (table === 'news') articleId = String(value)
    return b
  }
  b.or = () => b
  b.is = () => b
  b.order = () => b
  b.limit = () => b
  b.update = () => b
  b.single = async () => (table === 'client_workspaces'
    ? { data: { lens_id: 'lens-1', agent_config: {} }, error: null }
    : { data: null, error: null })
  b.maybeSingle = async () => {
    if (table === 'agent_tasks') return { data: { execution_profile: 'workspace' }, error: null }
    if (table === 'format_specs') return { data: { id: 'custom-text-id' }, error: null }
    if (table === 'lenses') return { data: { id: 'canonical-master' }, error: null }
    if (table === 'news') {
      return accessibleArticleIds.includes(articleId)
        ? { data: { news_id: articleId }, error: null }
        : { data: null, error: null }
    }
    return { data: null, error: null }
  }
  return b as never
}

function run(args: Record<string, unknown>, research?: TurnResearchState) {
  return executeAgentTool(
    'generate_full_pipeline',
    { modality: 'text', text_kind: 'article', format_description: 'A long-form article', ...args },
    WS,
    USER,
    makeClient([RESEARCHED]),
    null,
    { agentTaskId: '10000000-0000-4000-8000-000000000001', toolCallId: 'toolu_01', research },
  )
}

function researched(articleId: string): TurnResearchState {
  return { outcome: 'factual', articleId }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    client: makeClient([RESEARCHED]),
    actorUserId: USER,
    workspaceId: WS,
  } as never)
})

describe('local generate_full_pipeline — article id resolution (ENG-334 U6)', () => {
  it('AE1: a typo’d id with a same-turn identity prepares the researched article and discloses it', async () => {
    const result = await run({ article_id: TYPO }, researched(RESEARCHED))

    // `prepareRun` short-circuits in this harness, so the proof is the argument it received.
    const input = prepareRunMock.mock.calls[0]![0] as { articleNewsId: string }
    expect(input.articleNewsId).toBe(RESEARCHED)
    expect(result.success).toBe(false) // the stubbed prepareRun skips; resolution already happened
    expect(appendTaskEventMock).toHaveBeenCalledTimes(1)
  })

  it('AE3: an OMITTED article_id uses the recorded identity — and never reaches prepareRun as "undefined"', async () => {
    await run({}, researched(RESEARCHED))

    const input = prepareRunMock.mock.calls[0]![0] as { articleNewsId: string }
    expect(input.articleNewsId).toBe(RESEARCHED)
    // The old code was `String(args.article_id)`, which handed `prepareRun` the literal string.
    expect(input.articleNewsId).not.toBe('undefined')
  })

  it('AE4: an omitted id with no research this turn fails with guidance and prepares nothing', async () => {
    const result = await run({}, createTurnResearchState())

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/Call research_topic first/)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })

  it('AE5: a wrong id with no recorded identity returns the self-correcting error, not the bare not-found', async () => {
    const result = await run({ article_id: TYPO }, createTurnResearchState())

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/Copy article_id verbatim/)
    expect(result.error).toMatch(/Do NOT tell the operator a backend is down/)
    expect(prepareRunMock).not.toHaveBeenCalled()
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('AE2: an id that resolves is honored even when a different article was researched', async () => {
    const other = 'aaaaaaaa-a9b3-4f8a-9a06-1e0c4e5b3f21'
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true, client: makeClient([RESEARCHED, other]), actorUserId: USER, workspaceId: WS,
    } as never)

    await executeAgentTool(
      'generate_full_pipeline',
      { modality: 'text', text_kind: 'article', format_description: 'A long-form article', article_id: other },
      WS,
      USER,
      makeClient([RESEARCHED, other]),
      null,
      { research: researched(RESEARCHED) },
    )

    const input = prepareRunMock.mock.calls[0]![0] as { articleNewsId: string }
    expect(input.articleNewsId).toBe(other)
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('does not rescue across turns — a later turn carries no recorded identity', async () => {
    // KD6: the recorded identity lives and dies with the turn. Cross-turn generation keeps requiring
    // an explicit id, helped only by the error text.
    const result = await run({ article_id: TYPO }, undefined)

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/Copy article_id verbatim/)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })
})
