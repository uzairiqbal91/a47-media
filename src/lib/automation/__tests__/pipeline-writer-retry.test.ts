/**
 * ENG-848 (A3) — a refused writer answer is asked ONCE more inside the step, never a whole-pipeline
 * re-run; and the Sources gate is not weakened by it.
 *
 * Behavioural, through the real `generateStoryboardForRun` / `generateAnglesForRun`: only the model
 * call and the Supabase client are faked, so the gate (`hasUntrustedSourcesMarker`) and the
 * persistence order are the production ones.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const callOpenRouterMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai')>()),
  callOpenRouter: callOpenRouterMock,
}))

import { generateAnglesForRun, generateStoryboardForRun } from '@/lib/automation/pipeline'
import { WRITER_CONSTRAINT_COLUMNS } from '@/lib/clients/lens-writer-constraints'
import {
  WRITER_RETRY_FEEDBACK,
  withOneWriterRetry,
  withWriterRetryFeedback,
  writerRetryTag,
} from '@/lib/automation/writer-retry'

const RUN_ID = 'run-848'
const STORED_SOURCES = [{ url: 'https://example.com/story', title: 'Example story', source_name: 'Example' }]

function fakeRun() {
  return {
    id: RUN_ID,
    client_workspace_id: null,
    selected_angle_index: 0,
    metadata: {},
    brand_context_cache: '',
    news: {
      news_id: 'news-1',
      title: 'Central bank holds rates',
      search_keyword: 'rates',
      deep_research_article: 'The central bank held its policy rate at 3%.',
      sources: STORED_SOURCES,
      date: '2026-09-26T00:00:00Z',
    },
    lens_versions: {
      id: 'lv-1',
      version_number: 1,
      json_payload: {},
      lens_type: 'house',
      // Every constraint column present and unset: the house defaults, loaded the way the select does.
      ...Object.fromEntries(WRITER_CONSTRAINT_COLUMNS.map((column) => [column, null])),
      lenses: { id: 'lens-1', name: 'House' },
    },
    format_specs: { id: 'fs-1', spec_name: 'Carousel 5', format: 'Carousel', spec_details: {} },
  }
}

function fakeClient() {
  const inserts: Array<{ table: string; row: Record<string, unknown> }> = []
  const updates: Array<{ table: string; row: Record<string, unknown> }> = []
  const from = (table: string) => {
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
      insert: async (row: Record<string, unknown>) => {
        inserts.push({ table, row })
        return { error: null }
      },
      update: (row: Record<string, unknown>) => {
        updates.push({ table, row })
        return { eq: async () => ({ error: null }) }
      },
    })
    return query
  }
  return { client: { from, rpc: async () => ({ error: null }) } as never, inserts, updates }
}

const CLEAN_STORYBOARD = JSON.stringify({ narrative_framework: 'Hook, then the hold, then why.' })
const SOURCES_STORYBOARD = JSON.stringify({
  narrative_framework: 'Hook, then the hold.',
  quality_checks: 'Every figure cited.\nSources: Reuters, Bloomberg',
})

beforeEach(() => {
  callOpenRouterMock.mockReset()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('storyboard — a model-written Sources block is retried once, never let through', () => {
  it('retries once with the refusal stated, and saves only the clean second answer', async () => {
    callOpenRouterMock.mockResolvedValueOnce(SOURCES_STORYBOARD).mockResolvedValueOnce(CLEAN_STORYBOARD)
    const { client, inserts } = fakeClient()

    const result = await generateStoryboardForRun(RUN_ID, client)

    expect(callOpenRouterMock).toHaveBeenCalledTimes(2)
    const [firstCall, secondCall] = callOpenRouterMock.mock.calls
    // Same system prompt, same user prompt plus the refusal — no new source, no search.
    expect(secondCall[0]).toBe(firstCall[0])
    expect(secondCall[1]).toBe(withWriterRetryFeedback(firstCall[1], 'unverified_sources_block'))
    expect(secondCall[1]).toContain(JSON.stringify(STORED_SOURCES))
    expect(firstCall[2].tag).toBe('writer.storyboard')
    expect(secondCall[2].tag).toBe('writer.storyboard.retry-sources')

    expect(inserts).toHaveLength(1)
    expect(inserts[0].row).toMatchObject({ artifact_type: 'storyboard', content: JSON.parse(CLEAN_STORYBOARD) })
    expect(result.data).toEqual(JSON.parse(CLEAN_STORYBOARD))
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('[writer-retry] step=storyboard run=run-848 reason=unverified_sources_block outcome=recovered'))
  })

  it('fails with the original error and saves nothing when the retry also writes a Sources block', async () => {
    callOpenRouterMock.mockResolvedValue(SOURCES_STORYBOARD)
    const { client, inserts, updates } = fakeClient()

    await expect(generateStoryboardForRun(RUN_ID, client)).rejects.toThrow(
      'Storyboard contained an unverified Sources block; no artifact was saved.',
    )
    // Exactly one retry — never a third call.
    expect(callOpenRouterMock).toHaveBeenCalledTimes(2)
    expect(inserts).toHaveLength(0)
    expect(updates).toHaveLength(0)
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('outcome=failed_again second_reason=unverified_sources_block'))
  })

  it('retries an unparseable storyboard once, with the JSON refusal stated', async () => {
    callOpenRouterMock.mockResolvedValueOnce('{{{ nope').mockResolvedValueOnce(CLEAN_STORYBOARD)
    const { client, inserts } = fakeClient()

    await generateStoryboardForRun(RUN_ID, client)

    expect(callOpenRouterMock).toHaveBeenCalledTimes(2)
    expect(callOpenRouterMock.mock.calls[1][1]).toContain(WRITER_RETRY_FEEDBACK.invalid_json)
    expect(callOpenRouterMock.mock.calls[1][2].tag).toBe('writer.storyboard.retry-json')
    expect(inserts).toHaveLength(1)
  })

  it('a clean first answer makes exactly one call', async () => {
    callOpenRouterMock.mockResolvedValueOnce(CLEAN_STORYBOARD)
    const { client, inserts } = fakeClient()
    await generateStoryboardForRun(RUN_ID, client)
    expect(callOpenRouterMock).toHaveBeenCalledTimes(1)
    expect(inserts).toHaveLength(1)
  })
})

describe('angles — one JSON retry', () => {
  it('retries an unparseable reply once and saves one angles artifact', async () => {
    callOpenRouterMock
      .mockResolvedValueOnce('{{{ nope')
      .mockResolvedValueOnce(JSON.stringify({ angle_menu: [{ title: 'The hold' }] }))
    const { client, inserts } = fakeClient()

    const result = await generateAnglesForRun(RUN_ID, client)

    expect(callOpenRouterMock).toHaveBeenCalledTimes(2)
    expect(callOpenRouterMock.mock.calls[1][2].tag).toBe('writer.angles.retry-json')
    expect(inserts).toHaveLength(1)
    expect(result.data).toEqual({ angle_menu: [{ title: 'The hold' }] })
  })

  it('fails with the original message after a second unparseable reply', async () => {
    callOpenRouterMock.mockResolvedValue('{{{ nope')
    const { client, inserts } = fakeClient()
    await expect(generateAnglesForRun(RUN_ID, client)).rejects.toThrow('Failed to parse angles: AI returned invalid JSON')
    expect(callOpenRouterMock).toHaveBeenCalledTimes(2)
    expect(inserts).toHaveLength(0)
  })
})

describe('withOneWriterRetry', () => {
  it('does not retry a thrown (transport) failure', async () => {
    const attempt = vi.fn().mockRejectedValue(new Error('timeout'))
    await expect(withOneWriterRetry({ step: 'x', runId: 'r', attempt })).rejects.toThrow('timeout')
    expect(attempt).toHaveBeenCalledTimes(1)
  })

  it('passes the first refusal reason to the second attempt', async () => {
    const attempt = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, reason: 'invalid_json', error: new Error('bad') })
      .mockResolvedValueOnce({ ok: true, value: 42 })
    await expect(withOneWriterRetry({ step: 'x', runId: 'r', attempt })).resolves.toBe(42)
    expect(attempt.mock.calls).toEqual([[null], ['invalid_json']])
  })

  it('names retry tags by reason', () => {
    expect(writerRetryTag('writer.carousel', 'invalid_json')).toBe('writer.carousel.retry-json')
    expect(writerRetryTag('writer.picture-brief', 'unverified_sources_block')).toBe('writer.picture-brief.retry-sources')
  })
})

describe('the carousel copy writer uses the same one-shot JSON retry', () => {
  it('is wired in generateContentForRun, with the truncation guard still inside the attempt', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const source = readFileSync(resolve(__dirname, '../pipeline.ts'), 'utf8')
    const at = source.indexOf("step: 'carousel-copy'")
    expect(at).toBeGreaterThan(-1)
    const region = source.slice(at, at + 1600)
    expect(region).toContain('await acceptFinalWriterCompletion(copyCompletion, attemptPrompt)')
    expect(region).toContain("writerRetryTag('writer.carousel', retry)")
    expect(region).toContain("new Error('Failed to parse carousel copy: AI returned invalid JSON')")
  })
})
