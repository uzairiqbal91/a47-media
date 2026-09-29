/**
 * ENG-893 review round 3, finding 3 — the INLINE `generate_full_pipeline` producer, when the own-copy
 * check cannot read the operator's words: fail SOFT onto an article the rescue resolves (ENG-890's
 * path); retry only when there is none (own copy the only way); a turn with no task row is never
 * retried. The durable twin is tested in `effects/handlers/__tests__/content-own-copy.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AURUM_DRAFT, AURUM_N26_MESSAGE } from '@/lib/content/__tests__/fixtures/eng890-operator-requests'

const prepareRunMock = vi.fn(async (..._a: unknown[]) => ({ skipped: true, reason: 'test-shortcircuit' }))
vi.mock('@/lib/automation/orchestrator', () => ({
  prepareRun: (...a: unknown[]) => prepareRunMock(...a),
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
const operator = vi.hoisted(() => ({ readFailed: false, missing: false }))
vi.mock('@/lib/content/operator-brief', async (orig) => ({
  ...(await orig<typeof import('@/lib/content/operator-brief')>()),
  loadOperatorWords: vi.fn(async () => (operator.missing
    ? null
    : {
      brief: AURUM_N26_MESSAGE,
      context: null,
      plannedHeadline: null,
      message: AURUM_N26_MESSAGE,
      requestMessages: [],
      earlierMessages: [],
      requestAnswers: [],
      conversationAnswers: [],
      readFailed: operator.readFailed,
    })),
}))

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = 'ws-1'
const USER = 'user-1'

/** format_specs → an id; lenses → the Master Lens; `news-1` → an ordinary (research) article. */
function makeClient() {
  const b: Record<string, unknown> = {}
  let table = ''
  b.from = (t: string) => { table = t; return b }
  b.select = () => b
  b.eq = () => b
  b.is = () => b
  b.not = () => b
  b.order = () => b
  b.limit = () => b
  b.or = () => b
  b.single = async () => (table === 'client_workspaces' ? { data: { lens_id: 'stale-pointer', agent_config: {} }, error: null } : { data: null, error: null })
  b.maybeSingle = async () => (
    table === 'format_specs'
      ? { data: { id: 'custom-text-id' }, error: null }
      : table === 'lenses'
        ? { data: { id: 'canonical-master' }, error: null }
        : table === 'news'
          ? { data: { news_id: 'news-1', source_type: 'user_topic' }, error: null }
          : table === 'agent_tasks'
            ? { data: { execution_profile: 'workspace' }, error: null }
            : { data: null, error: null }
  )
  return b as never
}

const STORY = { modality: 'carousel', format_description: 'A storytelling carousel for Stephanie', operator_copy: AURUM_DRAFT }

function run(args: Record<string, unknown>) {
  return executeAgentTool('generate_full_pipeline', args, WS, USER, makeClient(), null, { agentTaskId: 'task-1' })
}

beforeEach(() => {
  vi.clearAllMocks()
  operator.readFailed = false
  operator.missing = false
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: makeClient(), actorUserId: USER, workspaceId: WS } as never)
})

describe('the inline producer when the own-copy check cannot read', () => {
  it('an article resolves: fail SOFT onto it (ENG-890\'s path), nothing retried', async () => {
    operator.readFailed = true
    await run({ ...STORY, article_id: 'news-1' })
    expect(prepareRunMock).toHaveBeenCalledTimes(1)
    expect(prepareRunMock.mock.calls[0][0]).toMatchObject({ articleNewsId: 'news-1', formatIntent: { operatorCopy: AURUM_DRAFT } })
  })

  it('no article resolves: own copy is the only way, so the retryable read error is returned', async () => {
    operator.readFailed = true
    const result = await run(STORY)
    expect(result).toMatchObject({ success: false })
    expect(result.error).toMatch(/could not be read to check their copy; retry the run/)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })

  it('a turn with no task row is never retried: a clear refusal, not a read error', async () => {
    operator.missing = true
    const result = await run(STORY)
    expect(result).toMatchObject({ success: false })
    expect(result.error).not.toMatch(/retry the run/)
    expect(result.error).toMatch(/Call research_topic first/)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })
})
