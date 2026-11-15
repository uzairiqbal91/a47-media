import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/brand/brand-identity', () => ({ loadBrandIdentity: vi.fn() }))
vi.mock('@/lib/brand/style-set-gallery', () => ({ brandChosenSetId: vi.fn(async () => null) }))
vi.mock('@/lib/brand/workspace-font', () => ({ loadWorkspaceFont: vi.fn(async () => null) }))
vi.mock('@/lib/content/carousel-theme', () => ({ resolveCarouselTheme: vi.fn(() => null) }))

import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { loadAdReviewBrand } from '../ad-review-brand'

const WORKSPACE = '11111111-1111-4111-8111-111111111111'
const service = {} as SupabaseClient

function identity(overrides: Record<string, unknown>) {
  return {
    name: 'Kettle & Co',
    hasBrandKit: false,
    lensVoiceBrief: null,
    editorialGuideline: null,
    masterLensResult: { outcome: 'none' },
    ...overrides,
  } as unknown as Awaited<ReturnType<typeof loadBrandIdentity>>
}

describe('loadAdReviewBrand (ENG-2104)', () => {
  beforeEach(() => vi.mocked(loadBrandIdentity).mockReset())

  it("reads the workspace's own House Lens, not the lens_id pointer", async () => {
    vi.mocked(loadBrandIdentity).mockResolvedValue(identity({ lensVoiceBrief: 'Warm and plain.', masterLensResult: { outcome: 'resolved' } }))
    const brand = await loadAdReviewBrand(service, WORKSPACE)
    expect(loadBrandIdentity).toHaveBeenCalledWith(WORKSPACE, service, {
      suppressGuidelineApprovalAlert: true,
      canonicalMasterLens: true,
    })
    expect(brand.tone).toBe('Warm and plain.')
  })

  it('uses the saved voice when the workspace has no House Lens of its own', async () => {
    // loadBrandIdentity puts the saved my_brand voice (kit guidelines) in lensVoiceBrief when there is no lens.
    vi.mocked(loadBrandIdentity).mockResolvedValue(identity({ lensVoiceBrief: 'Our saved voice.', masterLensResult: { outcome: 'none' } }))
    await expect(loadAdReviewBrand(service, WORKSPACE)).resolves.toMatchObject({ tone: 'Our saved voice.' })
  })

  it('throws when the House Lens could not be read, so the check is unknown, not lens-less', async () => {
    vi.mocked(loadBrandIdentity).mockResolvedValue(identity({ masterLensResult: { outcome: 'error' } }))
    await expect(loadAdReviewBrand(service, WORKSPACE)).rejects.toThrow('House Lens could not be read')
  })
})
