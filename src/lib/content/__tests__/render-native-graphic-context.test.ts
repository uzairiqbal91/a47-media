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
}))
vi.mock('@/lib/brand/brand-identity', () => ({
  loadBrandIdentity: (...a: unknown[]) => loadBrandIdentityMock(...a),
}))

import { loadNativeGraphicContext } from '../render-native-graphic'

const SUPABASE = 'https://projectref.supabase.co'
const WS = '11111111-1111-1111-1111-111111111111'
const SIBLING = '22222222-2222-2222-2222-222222222222'

function makeClient(metadata: unknown) {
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
        lens_versions: { json_payload: { tone_style: 'crisp' } },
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
