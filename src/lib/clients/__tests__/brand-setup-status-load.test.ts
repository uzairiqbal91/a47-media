/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const m = vi.hoisted(() => ({ version: vi.fn(), rules: vi.fn(), identity: vi.fn(), styles: vi.fn() }))
vi.mock('@/lib/clients/lens-persistence', async (orig) => ({
  ...(await orig<typeof import('@/lib/clients/lens-persistence')>()),
  getCurrentLensVersion: m.version,
}))
vi.mock('@/lib/lens/approved-lens', () => ({
  findWorkspaceMasterLensId: async () => ({ ok: true, lensId: 'lens-1' }),
  resolveApprovedLensVersion: async () => ({ outcome: 'definitive', version: { id: 'v-1', version_number: 1 } }),
}))
vi.mock('@/lib/clients/rules-review-state', () => ({ resolveRulesReviewState: m.rules }))
vi.mock('@/lib/brand/brand-identity', () => ({ loadBrandIdentity: m.identity }))
vi.mock('@/lib/clients/brand-setup-summary', async (orig) => ({
  ...(await orig<typeof import('@/lib/clients/brand-setup-summary')>()),
  loadVideoStyleNames: m.styles,
}))

import { loadBrandSetupStatus } from '../brand-book'

/** Reads the loader makes itself: the workspace row and the logo row. No storage signing. */
function service(logo: boolean) {
  const storage = vi.fn()
  const client = {
    storage: { from: storage },
    from: (table: string) => {
      const q: Record<string, unknown> = {}
      Object.assign(q, {
        select: () => q, eq: () => q, or: () => q, order: () => q, limit: () => q,
        maybeSingle: async () => table === 'brand_kit_assets'
          ? { data: logo ? { id: 'a', storage_path: 'p.png' } : null, error: null }
          : { data: { website_url: null }, error: null },
      })
      return q
    },
  } as unknown as SupabaseClient
  return { client, storage }
}

describe('loadBrandSetupStatus (ENG-2187)', () => {
  it('matches the Brand screen: all four parts, with the logo counted and never signed', async () => {
    m.version.mockResolvedValueOnce({ lensId: 'lens-1', versionId: 'v-1', versionNumber: 1, jsonPayload: { master_lens_md: '# Guide' } })
    m.rules.mockResolvedValueOnce({ guideline: { kind: 'never_reviewed' }, writingRules: { kind: 'unknown' } })
    m.identity.mockResolvedValueOnce({ visualIdentity: null, colorOverrides: null })
    m.styles.mockResolvedValueOnce({ reel: 'Evolving AI reel', videoCarousel: 'Cream editorial' })
    const { client, storage } = service(true)
    const status = await loadBrandSetupStatus(client, { workspaceId: 'ws', live: true })
    expect(status.sections.map((s) => s.state)).toEqual(['set', 'attention', 'set', 'set'])
    expect(storage).not.toHaveBeenCalled()
  })

  it('a version with no guide text is no voice guide, as the Brand Book says', async () => {
    m.version.mockResolvedValueOnce({ lensId: 'lens-1', versionId: 'v-1', versionNumber: 1, jsonPayload: {} })
    m.rules.mockResolvedValueOnce({ guideline: { kind: 'absent' }, writingRules: { kind: 'unknown' } })
    m.identity.mockResolvedValueOnce(null)
    m.styles.mockResolvedValueOnce(null)
    const status = await loadBrandSetupStatus(service(false).client, { workspaceId: 'ws', live: false })
    expect(status.sections.map((s) => s.state)).toEqual(['unset', 'unset', 'unset', 'unknown'])
  })
})
