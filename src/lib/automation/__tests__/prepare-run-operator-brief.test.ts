/**
 * ENG-890 (RC2) — `prepareRun` stamps the operator's own words onto the run ONCE, for both
 * producers (the durable handler and the legacy executor both pass `agentTaskId`), and only for a
 * carousel. A failed read costs the brief, never the run.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { prepareRun } from '../orchestrator'
import { WRITER_CONSTRAINT_COLUMNS } from '@/lib/clients/lens-writer-constraints'
import { AURUM_N26_MESSAGE, AURUM_N27_MESSAGE, MYCO_N10_MESSAGE } from '@/lib/content/__tests__/fixtures/eng890-operator-requests'

function makeClient(
  inserted: Array<Record<string, unknown>>,
  opts: { taskMessage?: string; earlier?: string[]; taskReadFails?: boolean } = {},
) {
  const from = (table: string) => {
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.eq = () => b
    b.or = () => b
    b.is = () => b
    b.lt = () => b
    b.in = () => b
    b.like = () => b
    b.order = () => b
    b.limit = () => b
    b.maybeSingle = async () => {
      if (table === 'agent_tasks') {
        if (opts.taskReadFails) return { data: null, error: { message: 'down' } }
        // The loader selects `message:input->>message`: PostgREST returns the message alone.
        return { data: { message: opts.taskMessage ?? '', created_at: '2026-09-28T07:53:00Z' }, error: null }
      }
      if (table === 'lens_versions') {
        return {
          data: {
            id: 'lv-1', version_number: 3, is_definitive: true, lens_type: 'master', json_payload: null,
            ...Object.fromEntries(WRITER_CONSTRAINT_COLUMNS.map((column) => [column, null])),
          },
          error: null,
        }
      }
      return { data: null, error: null }
    }
    b.single = async () => {
      if (table === 'lenses') return { data: { id: 'lens-1', name: 'Lens' }, error: null }
      if (table === 'news') return { data: { news_id: 'news-1', title: 'T', summary: 'S', search_keyword: 'topic', research_posture: null }, error: null }
      return { data: null, error: null }
    }
    // The earlier turns were sent before the last piece this conversation made (n=27: the first
    // carousel was generated from the pasted draft), so they are context, not the request.
    b.then = (resolve: (value: unknown) => unknown) => resolve({
      data: table === 'agent_tasks'
        ? (opts.earlier ?? []).map((message, index) => ({ id: `earlier-${index}`, message, created_at: '2026-09-28T07:40:00Z' }))
        : table === 'runs'
          ? [{ created_at: '2026-09-28T07:41:00Z' }]
          : [],
      error: null,
    })
    b.insert = (row: Record<string, unknown>) => {
      if (table === 'runs') inserted.push(row)
      return {
        select: () => ({ single: async () => ({ data: { id: 'run-1', ...row }, error: null }) }),
        then: (resolve: (value: unknown) => unknown) => resolve({ error: null }),
      }
    }
    return b
  }
  return { from } as unknown as SupabaseClient
}

const BASE = {
  publisherId: 'user-1',
  lensId: 'lens-1',
  formatSpecId: 'spec-1',
  articleNewsId: 'news-1',
  clientWorkspaceId: 'ws-1',
  conversationId: 'conv-1',
  agentTaskId: 'task-1',
}
const context = (row: Record<string, unknown>) => (row.metadata as { generation_context: Record<string, unknown> }).generation_context

describe('prepareRun — the operator brief', () => {
  it('n=27: a carousel run carries "Retry the carousel", and the draft from the message before it as context', async () => {
    const inserted: Array<Record<string, unknown>> = []
    await prepareRun(
      { ...BASE, formatIntent: { modality: 'carousel', description: 'a storytelling carousel', slides: 5 } },
      makeClient(inserted, { taskMessage: AURUM_N27_MESSAGE, earlier: [AURUM_N26_MESSAGE] }),
    )
    const generation = context(inserted[0])
    expect(generation.operatorBrief).toContain('Retry the carousel')
    // Finding 9 — the earlier turn is context, stored apart; it never governs.
    expect(generation.operatorBrief).not.toContain('The logistics hub moving your parcels.')
    expect(generation.operatorContext).toContain('The logistics hub moving your parcels.')
    expect(generation).not.toHaveProperty('plannedHeadline')
  })

  it('the morning run: its instruction is the brief, and the plan headline is pinned', async () => {
    const inserted: Array<Record<string, unknown>> = []
    await prepareRun(
      { ...BASE, formatIntent: { modality: 'carousel', description: 'single card', slides: 2, endCard: true } },
      makeClient(inserted, { taskMessage: MYCO_N10_MESSAGE }),
    )
    const generation = context(inserted[0])
    expect(generation.plannedHeadline).toBe('Bavuma and Miller centuries seal ODI series for South Africa')
    expect(String(generation.operatorBrief)).not.toContain('[Automated')
  })

  it('not a carousel, or no agent turn: nothing is read or stamped', async () => {
    const inserted: Array<Record<string, unknown>> = []
    await prepareRun({ ...BASE, formatIntent: { modality: 'text', description: 'an article', textKind: 'article' } }, makeClient(inserted, { taskMessage: 'x' }))
    await prepareRun({ ...BASE, agentTaskId: undefined, formatIntent: { modality: 'carousel', description: 'a deck' } }, makeClient(inserted, { taskMessage: 'x' }))
    for (const row of inserted) expect(context(row)).not.toHaveProperty('operatorBrief')
  })

  it('a failed read costs the brief, never the run', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const inserted: Array<Record<string, unknown>> = []
    const result = await prepareRun(
      { ...BASE, formatIntent: { modality: 'carousel', description: 'a deck' } },
      makeClient(inserted, { taskReadFails: true }),
    )
    expect(result).toMatchObject({ runId: 'run-1', skipped: false })
    expect(context(inserted[0])).not.toHaveProperty('operatorBrief')
  })
})
