import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const extractVisualIdentityMock = vi.fn()

vi.mock('../visual-identity', () => ({
  extractVisualIdentity: (...args: unknown[]) => extractVisualIdentityMock(...args),
}))

import { storeVisualIdentityFromIngest } from '../store-visual-identity'

beforeEach(() => {
  vi.clearAllMocks()
  extractVisualIdentityMock.mockResolvedValue({
    palette: ['#112233'],
    typography: 'Sans serif',
    composition: 'Centred',
    mood: 'Formal',
    subjects: ['people'],
    photography_style: 'Editorial',
  })
})

describe('storeVisualIdentityFromIngest', () => {
  it('preserves an existing website signal when image-derived identity is refreshed', async () => {
    const websiteSignal = {
      url: 'https://example.com/',
      colors: ['#0e3a7b', '#e5bd30'],
      // The persisted logo rides along opaquely: a later vision run must not drop it.
      logoUrl: 'https://example.com/logo.svg',
      extracted_at: '2026-08-18T01:25:44.376Z',
    }
    let savedIdentity: Record<string, unknown> | undefined

    const service = {
      from: vi.fn((table: string) => {
        if (table === 'brand_kit_assets') {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                limit: vi.fn().mockResolvedValue({
                  data: [{ storage_path: 'workspace/brand/post.jpg', caption: 'Caption' }],
                }),
              })),
            })),
          }
        }

        if (table === 'brand_kits') {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { visual_identity: { website_signal: websiteSignal } },
                }),
              })),
            })),
            update: vi.fn((value: { visual_identity: Record<string, unknown> }) => {
              savedIdentity = value.visual_identity
              return { eq: vi.fn().mockResolvedValue({ error: null }) }
            }),
          }
        }

        throw new Error(`Unexpected table: ${table}`)
      }),
      storage: {
        from: vi.fn(() => ({
          createSignedUrls: vi.fn().mockResolvedValue({
            data: [{ signedUrl: 'https://storage.example.com/post.jpg', error: null }],
          }),
        })),
      },
    } as unknown as SupabaseClient

    await storeVisualIdentityFromIngest(service, {
      brandKitId: 'brand-kit-id',
      ingestRunId: 'ingest-run-id',
    })

    expect(savedIdentity).toMatchObject({
      palette: ['#112233'],
      website_signal: websiteSignal,
    })
  })

  it('keeps the operator style selection, including Cover/Content/Ending assignments, across a re-scrape', async () => {
    const selection = {
      style_reference_kind: 'multi_seed_set',
      style_reference_asset_ids: ['cover-asset', 'content-asset', 'closing-asset'],
      style_reference_slide_count: 3,
      style_reference_complete: true,
      style_reference_assignments: [
        { asset_id: 'cover-asset', slide_class: 'cover' },
        { asset_id: 'content-asset', slide_class: 'content' },
        { asset_id: 'closing-asset', slide_class: 'closing' },
      ],
      carousel_style_profile: { version: 17, referenceKind: 'multi_seed_set' },
    }
    let savedIdentity: Record<string, unknown> | undefined

    const service = {
      from: vi.fn((table: string) => {
        if (table === 'brand_kit_assets') {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                limit: vi.fn().mockResolvedValue({
                  data: [{ storage_path: 'workspace/brand/post.jpg', caption: 'Caption' }],
                }),
              })),
            })),
          }
        }
        if (table === 'brand_kits') {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { visual_identity: { palette: ['#000000'], ...selection } },
                }),
              })),
            })),
            update: vi.fn((value: { visual_identity: Record<string, unknown> }) => {
              savedIdentity = value.visual_identity
              return { eq: vi.fn().mockResolvedValue({ error: null }) }
            }),
          }
        }
        throw new Error(`Unexpected table: ${table}`)
      }),
      storage: {
        from: vi.fn(() => ({
          createSignedUrls: vi.fn().mockResolvedValue({
            data: [{ signedUrl: 'https://storage.example.com/post.jpg', error: null }],
          }),
        })),
      },
    } as unknown as SupabaseClient

    await storeVisualIdentityFromIngest(service, {
      brandKitId: 'brand-kit-id',
      ingestRunId: 'ingest-run-id',
    })

    // The scrape refreshes the description (palette) but must not touch the selection.
    expect(savedIdentity).toMatchObject({ palette: ['#112233'], ...selection })
  })
})
