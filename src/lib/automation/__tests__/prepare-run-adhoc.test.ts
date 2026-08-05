/**
 * U2 (plan 2026-07-22-004, KTD2) — the ad-hoc reference is stamped ON THE RUN as
 * `metadata.ad_hoc_references`, alongside (never instead of) the #369 format_intent, and absent
 * entirely when no reference was supplied (the automation path's metadata stays at its default).
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { prepareRun } from '../orchestrator'

/**
 * U3 changed the lens read: `prepareRun` no longer joins `lens_versions` off the `lenses` row with
 * an `is_current AND is_definitive` filter (which matched zero rows in the window after a
 * re-generate). It reads the lens row for its name and archived_at, then resolves the version
 * through `resolveApprovedLensVersion` — a `.maybeSingle()` on the promoted row, falling back to a
 * thenable read of the current ones. This stub models both queries; the version is a promoted
 * master row so these ad-hoc-reference assertions reach the insert they are about.
 */
function makeClient(inserted: Array<Record<string, unknown>>) {
  const b: Record<string, unknown> = {}
  let table = ''
  b.from = (t: string) => { table = t; return b }
  b.select = () => b
  b.eq = () => b
  b.is = () => b
  b.maybeSingle = async () => {
    if (table === 'lens_versions') {
      return {
        data: { id: 'lv-1', version_number: 3, is_definitive: true, lens_type: 'master', json_payload: null },
        error: null,
      }
    }
    return { data: null, error: null }
  }
  b.single = async () => {
    if (table === 'lenses') {
      return { data: { id: 'lens-1', name: 'Lens' }, error: null }
    }
    if (table === 'news') return { data: { news_id: 'news-1', title: 'T', summary: 'S' }, error: null }
    return { data: null, error: null }
  }
  b.insert = (row: Record<string, unknown>) => {
    inserted.push(row)
    return {
      select: () => ({ single: async () => ({ data: { id: 'run-1', ...row }, error: null }) }),
    }
  }
  return b as unknown as SupabaseClient
}

const BASE_INPUT = {
  publisherId: 'user-1',
  lensId: 'lens-1',
  formatSpecId: 'spec-1',
  articleNewsId: 'news-1',
  clientWorkspaceId: 'ws-1',
}

describe('prepareRun — ad_hoc_references carriage', () => {
  it('stamps ad_hoc_references + format_intent together on runs.metadata', async () => {
    const inserted: Array<Record<string, unknown>> = []
    const result = await prepareRun(
      {
        ...BASE_INPUT,
        formatIntent: { modality: 'carousel', description: 'a deck', slides: 5 },
        adHocReferences: ['agent-chat-attachments/ws-1/att-1.png'],
      },
      makeClient(inserted),
    )
    expect(result.skipped).toBe(false)
    expect(inserted).toHaveLength(1)
    expect(inserted[0].metadata).toEqual({
      format_intent: { modality: 'carousel', description: 'a deck', slides: 5 },
      ad_hoc_references: ['agent-chat-attachments/ws-1/att-1.png'],
    })
  })

  it('no reference, no intent → metadata is NOT set (automation path unchanged)', async () => {
    const inserted: Array<Record<string, unknown>> = []
    await prepareRun(BASE_INPUT, makeClient(inserted))
    expect(inserted[0].metadata).toBeUndefined()
  })

  it('references WITHOUT an intent still stamp (carousel/image carry no format_intent for preset runs)', async () => {
    const inserted: Array<Record<string, unknown>> = []
    await prepareRun(
      { ...BASE_INPUT, adHocReferences: ['agent-chat-attachments/ws-1/att-1.png'] },
      makeClient(inserted),
    )
    expect(inserted[0].metadata).toEqual({
      ad_hoc_references: ['agent-chat-attachments/ws-1/att-1.png'],
    })
  })
})
