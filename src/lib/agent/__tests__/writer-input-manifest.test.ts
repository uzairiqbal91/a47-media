/**
 * ENG-404 U6 — the manifest collector and the recorder (R9, R10, R12; KTD5).
 *
 * Three properties this holds, each one a way the panel could quietly lie:
 *
 *   - An ABSENT section is recorded as absent, not omitted. "No guideline fed this piece" and "a
 *     guideline fed it and we lost the version" must never render the same.
 *   - Order is canonical, not insertion order, so two assemblies of an unchanged workspace produce
 *     identical manifests and a diff means a real change.
 *   - A failed record write never reaches the caller as a throw. Generation outranks its own
 *     telemetry; making the piece depend on the note about the piece is the wrong trade.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  WriterInputCollector,
  hashPromptBlock,
  findEntry,
  WRITER_INPUT_SECTIONS,
} from '@/lib/agent/writer-input-manifest'
import { recordWriterInputs } from '@/lib/agent/writer-input-recorder'

describe('WriterInputCollector', () => {
  it('records a section with its source row and version', () => {
    const c = new WriterInputCollector('chat_turn')
    c.record({
      section: 'house_lens',
      label: 'House Lens',
      sourceTable: 'lens_versions',
      sourceId: 'lv-1',
      version: 7,
      savedAt: '2026-08-01T00:00:00Z',
    })
    const m = c.build()
    expect(m.surface).toBe('chat_turn')
    expect(m.manifestVersion).toBe(1)
    expect(findEntry(m, 'house_lens')).toMatchObject({
      present: true,
      sourceId: 'lv-1',
      version: 7,
      savedAt: '2026-08-01T00:00:00Z',
    })
  })

  it('records an ABSENT section rather than omitting it', () => {
    // The lie this prevents: a panel showing nothing for the guideline, which an operator reads as
    // "not recorded" when it actually means "no guideline fed this piece".
    const c = new WriterInputCollector('pipeline_writer')
    c.absent('editorial_guideline', 'Editorial guideline')
    expect(findEntry(c.build(), 'editorial_guideline')).toEqual({
      section: 'editorial_guideline',
      label: 'Editorial guideline',
      present: false,
    })
  })

  it('never stores prompt text — only ids, versions and hashes', () => {
    const c = new WriterInputCollector('chat_turn')
    c.record({
      section: 'editorial_guideline',
      label: 'Editorial guideline',
      sourceTable: 'editorial_guideline_versions',
      sourceId: 'gv-1',
      contentHash: hashPromptBlock('the whole guideline body, which must not be stored'),
    })
    const serialized = JSON.stringify(c.build())
    expect(serialized).not.toContain('which must not be stored')
    expect(findEntry(c.build(), 'editorial_guideline')?.contentHash).toHaveLength(32)
  })

  it('a present record wins over a later absent call for the same section', () => {
    const c = new WriterInputCollector('chat_turn')
    c.record({ section: 'house_lens', label: 'House Lens', sourceId: 'lv-1' })
    c.absent('house_lens', 'House Lens')
    expect(findEntry(c.build(), 'house_lens')?.present).toBe(true)
  })

  it('orders by the canonical section list, so an unchanged workspace produces an identical manifest', () => {
    const a = new WriterInputCollector('chat_turn')
    a.record({ section: 'desk_habits', label: 'Habits' })
    a.record({ section: 'language', label: 'Language' })

    const b = new WriterInputCollector('chat_turn')
    b.record({ section: 'language', label: 'Language' })
    b.record({ section: 'desk_habits', label: 'Habits' })

    expect(JSON.stringify(a.build())).toBe(JSON.stringify(b.build()))
    expect(a.build().entries.map((e) => e.section)).toEqual(['language', 'desk_habits'])
  })

  it('every canonical section is orderable — no key can be recorded and then dropped', () => {
    const c = new WriterInputCollector('chat_turn')
    for (const section of WRITER_INPUT_SECTIONS) c.absent(section, section)
    expect(c.build().entries.map((e) => e.section)).toEqual([...WRITER_INPUT_SECTIONS])
  })
})

describe('hashPromptBlock', () => {
  it('is stable and differs on any change', () => {
    expect(hashPromptBlock('abc')).toBe(hashPromptBlock('abc'))
    expect(hashPromptBlock('abc')).not.toBe(hashPromptBlock('abd'))
  })
})

describe('recordWriterInputs', () => {
  const manifest = new WriterInputCollector('pipeline_writer').build()
  let upserts: Array<{ payload: Record<string, unknown>; options: unknown }>
  let failures: number

  function client() {
    return {
      from: () => ({
        upsert: async (payload: Record<string, unknown>, options: unknown) => {
          upserts.push({ payload, options })
          if (failures > 0) {
            failures -= 1
            return { error: { message: 'replica hiccup' } }
          }
          return { error: null }
        },
      }),
    } as never
  }

  beforeEach(() => {
    upserts = []
    failures = 0
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('upserts on run_id — a replayed durable step must not double a piece’s history', async () => {
    // `idempotencyKey` is not exactly-once, so the write carries its own idempotency.
    const res = await recordWriterInputs({
      client: client(),
      workspaceId: 'ws-1',
      runId: 'run-1',
      contentOutputId: 'co-1',
      manifest,
    })
    expect(res).toEqual({ recorded: true })
    expect(upserts[0].options).toEqual({ onConflict: 'run_id' })
    expect(upserts[0].payload).toMatchObject({
      workspace_id: 'ws-1',
      run_id: 'run-1',
      content_output_id: 'co-1',
      surface: 'pipeline_writer',
    })
  })

  it('retries once, then succeeds', async () => {
    failures = 1
    const res = await recordWriterInputs({
      client: client(),
      workspaceId: 'ws-1',
      runId: 'run-1',
      manifest,
    })
    expect(res).toEqual({ recorded: true })
    expect(upserts).toHaveLength(2)
  })

  it('a persistent failure is reported, never thrown — the piece is already written', async () => {
    failures = 99
    const res = await recordWriterInputs({
      client: client(),
      workspaceId: 'ws-1',
      runId: 'run-1',
      manifest,
    })
    expect(res).toEqual({ recorded: false, reason: 'replica hiccup' })
    expect(upserts).toHaveLength(2)
    expect(console.error).toHaveBeenCalled()
  })

  it('a THROWN client error is contained too', async () => {
    const throwing = {
      from: () => ({
        upsert: async () => {
          throw new Error('connection reset')
        },
      }),
    } as never
    const res = await recordWriterInputs({
      client: throwing,
      workspaceId: 'ws-1',
      runId: 'run-1',
      manifest,
    })
    expect(res).toEqual({ recorded: false, reason: 'connection reset' })
  })
})
