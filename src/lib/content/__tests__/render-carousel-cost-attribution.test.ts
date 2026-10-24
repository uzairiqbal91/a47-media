/**
 * ENG-1609 — a carousel render runs inside its run's cost attribution, so the photo matcher, the
 * visual search, the style probes and every check below it are recorded against the piece even
 * though most are handed no attribution. The fake client records the ambient attribution at each
 * query: a query made after the run row is read sees what a vendor call made there would carry.
 */
import { describe, expect, it } from 'vitest'

import { renderHtmlCarouselForRun } from '@/lib/content/render-html-carousel'
import { currentCostAttribution, withCostAttribution } from '@/lib/ai/cost-attribution-context'
import type { CostAttribution } from '@/lib/ai/usage-meter'

const RUN_ID = '44444444-4444-4444-8444-444444444444'
const WS = '11111111-1111-4111-8111-111111111111'
const TASK = '33333333-3333-4333-8333-333333333333'

function fakeClient(seen: Array<{ table: string; attribution: CostAttribution | null }>) {
  const from = (table: string) => {
    seen.push({ table, attribution: currentCostAttribution() })
    const query: Record<string, unknown> = {}
    const result = table === 'runs'
      ? { data: { client_workspace_id: WS, metadata: { agent_task_id: TASK }, news: null }, error: null }
      // No current copy: the render stops after reading the run (a skipped render).
      : { data: null, error: null }
    Object.assign(query, {
      select: () => query,
      eq: () => query,
      in: () => query,
      is: () => query,
      or: () => query,
      order: () => query,
      limit: () => query,
      single: async () => result,
      maybeSingle: async () => result,
      then: (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null }),
    })
    return query
  }
  return { from } as never
}

describe('renderHtmlCarouselForRun', () => {
  it('records every vendor call against the run, its workspace and its agent task', async () => {
    const seen: Array<{ table: string; attribution: CostAttribution | null }> = []
    const result = await renderHtmlCarouselForRun(RUN_ID, fakeClient(seen), WS)

    expect(result).toMatchObject({ ok: false, skipped: true })
    // The run and its copy are read in the run's scope (named by the caller's workspace)…
    expect(seen.find((query) => query.table === 'runs')?.attribution).toEqual({ runId: RUN_ID, workspaceId: WS })
    // …and everything after the run row is read also names the piece's agent task.
    const later = seen.filter((query) => query.table !== 'runs' && query.table !== 'content_outputs')
    expect(later.length).toBeGreaterThan(0)
    for (const query of later) expect(query.attribution).toEqual({ runId: RUN_ID, workspaceId: WS, taskId: TASK })
    expect(currentCostAttribution()).toBeNull()
  })

  it('inside a chat task, the task\'s user is added and the piece keeps its own run', async () => {
    const seen: Array<{ table: string; attribution: CostAttribution | null }> = []
    const USER = '66666666-6666-4666-8666-666666666666'
    await withCostAttribution({ workspaceId: WS, taskId: TASK, publisherId: USER }, () =>
      renderHtmlCarouselForRun(RUN_ID, fakeClient(seen), WS))
    expect(seen.at(-1)?.attribution).toEqual({ runId: RUN_ID, workspaceId: WS, taskId: TASK, publisherId: USER })
  })
})
