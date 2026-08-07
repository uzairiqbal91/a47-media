/**
 * U2 (plan 2026-07-22-004, KTD2) — the READ half of the carriage: `loadNativeGraphicContext`
 * rebuilds the render context from the run by `runId`, so the ad-hoc reference must arrive off
 * the run row — and be re-validated against the run's OWN workspace, because runs.metadata is
 * client-writable. A forged sibling-workspace entry degrades to brand-only, never a
 * cross-workspace sign.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const loadBrandIdentityMock = vi.fn(async (..._a: unknown[]) => ({
  paletteDirective: 'BRAND LOOK',
  palette: ['#B8451E'],
  name: 'Masthead',
  referenceImageUrls: ['signed:brand'],
  guidelines: null as string | null,
}))
vi.mock('@/lib/brand/brand-identity', () => ({
  loadBrandIdentity: (...a: unknown[]) => loadBrandIdentityMock(...a),
}))

const reportBrandVoiceFailureMock = vi.fn(async (..._a: unknown[]) => undefined)
vi.mock('@/lib/ops/report-brand-voice-failure', () => ({
  reportBrandVoiceFailure: (...a: unknown[]) => reportBrandVoiceFailureMock(...a),
}))

import { loadNativeGraphicContext } from '../render-native-graphic'
import { LENS_DOCUMENT_MAX_CHARS } from '@/lib/lens/lens-assembly'

const SUPABASE = 'https://projectref.supabase.co'
const WS = '11111111-1111-1111-1111-111111111111'
const SIBLING = '22222222-2222-2222-2222-222222222222'

function makeClient(
  metadata: unknown,
  // The run's pinned lens join. Default mirrors the widened production SELECT (U13): the shared
  // assembly under `buildLensVoiceBrief` THROWS on a row that omits `lens_type`.
  lensVersions: unknown = { lens_type: 'master', json_payload: { tone_style: 'crisp' } },
) {
  const b: Record<string, unknown> = {}
  let table = ''
  b.from = (t: string) => { table = t; return b }
  b.select = () => b
  b.eq = () => b
  b.single = async () => {
    if (table === 'content_outputs') {
      return {
        data: { id: 'co-1', carousel_copy: { slides: [{ content: { headline: 'H', body: 'B' } }] } },
        error: null,
      }
    }
    // runs
    return {
      data: {
        client_workspace_id: WS,
        metadata,
        lens_versions: lensVersions,
      },
      error: null,
    }
  }
  return b as unknown as SupabaseClient
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
})
afterEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
})

describe('loadNativeGraphicContext — ad-hoc reference read-back', () => {
  it('reads metadata.ad_hoc_references and forwards them (validated) to the brand load', async () => {
    const ctx = await loadNativeGraphicContext(
      'run-1',
      makeClient({ ad_hoc_references: [`agent-chat-attachments/${WS}/att-1.png`] }),
    )
    expect(ctx).not.toBeNull()
    expect(loadBrandIdentityMock).toHaveBeenCalledTimes(1)
    const [wsArg, , opts] = loadBrandIdentityMock.mock.calls[0] as unknown as [
      string,
      unknown,
      { withImageBranding: boolean; adHocReferences: Array<{ bucket: string; path: string }> },
    ]
    expect(wsArg).toBe(WS)
    expect(opts.withImageBranding).toBe(true)
    expect(opts.adHocReferences).toEqual([
      { bucket: 'agent-chat-attachments', path: `${WS}/att-1.png` },
    ])
  })

  it('a FORGED sibling-workspace entry in metadata is dropped before signing', async () => {
    await loadNativeGraphicContext(
      'run-1',
      makeClient({ ad_hoc_references: [`agent-chat-attachments/${SIBLING}/stolen.png`] }),
    )
    const [, , opts] = loadBrandIdentityMock.mock.calls[0] as unknown as [
      unknown,
      unknown,
      { adHocReferences: unknown[] },
    ]
    expect(opts.adHocReferences).toEqual([])
  })

  it('no ad_hoc_references on the run → empty (today’s behavior)', async () => {
    await loadNativeGraphicContext('run-1', makeClient({ format_intent: { modality: 'carousel' } }))
    const [, , opts] = loadBrandIdentityMock.mock.calls[0] as unknown as [
      unknown,
      unknown,
      { adHocReferences: unknown[] },
    ]
    expect(opts.adHocReferences).toEqual([])
  })

  it('an expectedWorkspaceId that MATCHES the run proceeds and loads brand', async () => {
    const ctx = await loadNativeGraphicContext(
      'run-1',
      makeClient({ ad_hoc_references: [`agent-chat-attachments/${WS}/att-1.png`] }),
      WS,
    )
    expect(ctx).not.toBeNull()
    expect(loadBrandIdentityMock).toHaveBeenCalledTimes(1)
  })

  it('a MISMATCHED expectedWorkspaceId (tampered run.client_workspace_id) refuses the render', async () => {
    // regenerate-slide authorizes on content_outputs.client_workspace_id, but the run row carries a
    // CLIENT-WRITABLE client_workspace_id; a caller who PATCHed their run to a victim must NOT get
    // the victim's brand kit loaded or a victim object signed into their slide.
    const ctx = await loadNativeGraphicContext(
      'run-1',
      makeClient({ ad_hoc_references: [`agent-chat-attachments/${WS}/att-1.png`] }),
      SIBLING,
    )
    expect(ctx).toBeNull()
    expect(loadBrandIdentityMock).not.toHaveBeenCalled()
  })
})

describe('loadNativeGraphicContext — brand voice reads the lens through the shared assembly (U13)', () => {
  it('a lens with only R10 six-field data still yields a NON-EMPTY voice in brandContext', async () => {
    // The pre-U13 hand-rolled builder read four payload keys and nothing else; `tone_style` is
    // one of the six, and the assembled reconstruction now carries it into the brief.
    const ctx = await loadNativeGraphicContext('run-1', makeClient({}))
    expect(ctx).not.toBeNull()
    expect(ctx!.brandContext).toContain('crisp')
    // The palette directive still rides after the voice.
    expect(ctx!.brandContext).toContain('BRAND LOOK')
  })

  it('prefers the synthesiser card_summary when the pinned version carries one', async () => {
    const ctx = await loadNativeGraphicContext(
      'run-1',
      makeClient({}, {
        lens_type: 'master',
        json_payload: {
          card_summary: { tone: 'Urgent and factual', audience: 'CFOs' },
          tone_style: 'crisp',
        },
      }),
    )
    expect(ctx!.brandContext).toContain('Urgent and factual')
    expect(ctx!.brandContext).toContain('CFOs')
  })

  it('a run with NO pinned lens version (and no legacy guidelines) degrades to the palette directive alone', async () => {
    const ctx = await loadNativeGraphicContext('run-1', makeClient({}, null))
    expect(ctx).not.toBeNull()
    expect(ctx!.brandContext).toBe('BRAND LOOK')
  })

  it('threads the workspace legacy guidelines into the brief ladder — the graphic walks the SAME ladder as the storyboard (round 2)', async () => {
    // Round 1 passed nothing for the last rung, so a workspace with no lens but a filled-in
    // `brand_kits.guidelines` column got voice on the storyboard path and silence here.
    loadBrandIdentityMock.mockResolvedValueOnce({
      paletteDirective: 'BRAND LOOK',
      palette: ['#B8451E'],
      name: 'Masthead',
      referenceImageUrls: [],
      guidelines: 'Legacy house rules: cite the regulator.',
    })
    const ctx = await loadNativeGraphicContext('run-1', makeClient({}, null))
    expect(ctx!.brandContext).toContain('Legacy house rules: cite the regulator.')
    expect(ctx!.brandContext).toContain('BRAND LOOK')
  })

  it('an OVER-BUDGET pinned lens degrades to palette-only + ONE ops alert — never a thrown 500 (round 2)', async () => {
    // Pre-U13 this run rendered (the four-field builder ignored the document); post-U13 the
    // assembly's budget throw would have 500'd regenerate-slide with no catch anywhere. The
    // catch mirrors `loadBrandIdentity`'s arm for the same class: degrade + deduped alert.
    const ctx = await loadNativeGraphicContext(
      'run-1',
      makeClient({}, {
        lens_type: 'master',
        json_payload: { master_lens_md: 'x'.repeat(LENS_DOCUMENT_MAX_CHARS + 1) },
      }),
    )
    expect(ctx).not.toBeNull()
    expect(ctx!.brandContext).toBe('BRAND LOOK')
    expect(reportBrandVoiceFailureMock).toHaveBeenCalledTimes(1)
    const [, report] = reportBrandVoiceFailureMock.mock.calls[0] as unknown as [
      unknown,
      { dedupeKey: string; message: string; context: Record<string, unknown> },
    ]
    expect(report.dedupeKey).toBe(WS)
    expect(report.message).toMatch(/over budget/i)
    expect(report.context).toMatchObject({ surface: 'loadNativeGraphicContext', overBudget: true })
  })

  it('FAILS LOUD when the lens join omits lens_type — a narrowed SELECT must not silently degrade', async () => {
    // `assembleLens` throws on a row without the `lens_type` key: the full-document key is
    // `<lens_type>_lens_md`, so a read that omits the column would silently fall back to the
    // payload reconstruction — the exact defect U13 removes from this path.
    await expect(
      loadNativeGraphicContext('run-1', makeClient({}, { json_payload: { tone_style: 'crisp' } })),
    ).rejects.toThrow(/lens_type/)
  })
})
