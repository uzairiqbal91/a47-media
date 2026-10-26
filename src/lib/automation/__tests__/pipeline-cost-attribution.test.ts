/**
 * ENG-1609 — a piece's stage runs inside its run's cost attribution: every vendor call it makes (the
 * writer's, and any judge or check deeper down that is handed no attribution) is recorded against the
 * run, its workspace and its agent task. The fake client records the ambient attribution at each
 * query, so the test sees what a call made at that point would be recorded against.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { generateAnglesForRun } from '@/lib/automation/pipeline'
import { currentCostAttribution, withCostAttribution } from '@/lib/ai/cost-attribution-context'
import { onAiUsage, type AiUsageEvent, type CostAttribution } from '@/lib/ai/usage-meter'
import { WRITER_CONSTRAINT_COLUMNS } from '@/lib/clients/lens-writer-constraints'

const RUN_ID = '44444444-4444-4444-8444-444444444444'
const WS = '11111111-1111-4111-8111-111111111111'
const TASK = '33333333-3333-4333-8333-333333333333'
const CHAT_TASK = '55555555-5555-4555-8555-555555555555'
const USER = '66666666-6666-4666-8666-666666666666'

function fakeRun() {
  return {
    id: RUN_ID,
    client_workspace_id: WS,
    selected_angle_index: 0,
    metadata: { agent_task_id: TASK },
    brand_context_cache: '',
    news: {
      news_id: 'news-1',
      title: 'Central bank holds rates',
      search_keyword: 'rates',
      deep_research_article: 'The central bank held its policy rate at 3%.',
      sources: [{ url: 'https://example.com/story', title: 'Example story', source_name: 'Example' }],
      date: '2026-09-26T00:00:00Z',
    },
    lens_versions: {
      id: 'lv-1',
      version_number: 1,
      json_payload: {},
      lens_type: 'house',
      ...Object.fromEntries(WRITER_CONSTRAINT_COLUMNS.map((column) => [column, null])),
      lenses: { id: 'lens-1', name: 'House' },
    },
    format_specs: { id: 'fs-1', spec_details: {}, spec_name: 'Carousel 5', format: 'Carousel' },
  }
}

function fakeClient(seen: Array<{ table: string; attribution: CostAttribution | null }>) {
  const from = (table: string) => {
    seen.push({ table, attribution: currentCostAttribution() })
    const query: Record<string, unknown> = {}
    Object.assign(query, {
      select: () => query,
      eq: () => query,
      order: () => query,
      limit: () => query,
      single: async () =>
        table === 'runs'
          ? { data: fakeRun(), error: null }
          : { data: { content: { angle_menu: [{ title: 'The hold' }] } }, error: null },
      insert: async () => ({ error: null }),
      update: () => ({ eq: async () => ({ error: null }) }),
    })
    return query
  }
  return { from, rpc: async () => ({ error: null }) } as never
}

let events: AiUsageEvent[]
let unsubscribe: () => void

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = 'test-key'
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({
      id: 'gen-1',
      model: 'test-model',
      choices: [{ message: { content: JSON.stringify({ angle_menu: [{ title: 'The hold' }] }) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: 0.001 },
    }),
  }))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  events = []
  unsubscribe = onAiUsage((event) => { events.push(event) })
})
afterEach(() => {
  unsubscribe()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a piece stage (generateAnglesForRun)', () => {
  it('opens its run scope first, then adds the workspace and agent task once the run row is read', async () => {
    const seen: Array<{ table: string; attribution: CostAttribution | null }> = []
    await generateAnglesForRun(RUN_ID, fakeClient(seen))

    expect(seen[0]).toEqual({ table: 'runs', attribution: { runId: RUN_ID } })
    const afterRead = seen.slice(1)
    expect(afterRead.length).toBeGreaterThan(0)
    for (const query of afterRead) {
      expect(query.attribution).toMatchObject({ runId: RUN_ID, workspaceId: WS, taskId: TASK })
    }
    expect(events.find((event) => event.tag === 'writer.angles')).toMatchObject({ runId: RUN_ID, workspaceId: WS, taskId: TASK })
    expect(currentCostAttribution()).toBeNull()
  })

  it('inside a chat task\'s scope, the run comes from the piece and the user from the task', async () => {
    const seen: Array<{ table: string; attribution: CostAttribution | null }> = []
    await withCostAttribution({ workspaceId: WS, taskId: CHAT_TASK, publisherId: USER }, () =>
      generateAnglesForRun(RUN_ID, fakeClient(seen)))

    expect(seen[0].attribution).toEqual({ runId: RUN_ID, workspaceId: WS, taskId: CHAT_TASK, publisherId: USER })
    // The piece's own agent task (stamped on the run) is the explicit one on the writer's call.
    expect(events.find((event) => event.tag === 'writer.angles')).toMatchObject({ runId: RUN_ID, workspaceId: WS, taskId: TASK, publisherId: USER })
  })
})
