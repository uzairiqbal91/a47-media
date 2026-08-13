/**
 * storeVisualIdentityFromIngest — reads a brand's visual identity from the mirrored images and
 * stores it on the brand kit.
 *
 * The load-bearing behaviours:
 *   - it signs the private-bucket paths and passes SIGNED urls (never raw paths) to the vision call;
 *   - it writes the returned identity to brand_kits;
 *   - it is NON-THROWING — a failure anywhere must never propagate, because it runs inside a live
 *     ingest whose images are already mirrored and must still complete.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/ingest/visual-identity', () => ({
  extractVisualIdentity: vi.fn(),
}))

import { extractVisualIdentity } from '@/lib/ingest/visual-identity'
import { storeVisualIdentityFromIngest } from '@/lib/ingest/store-visual-identity'

const createSignedUrls = vi.fn()
const updateCalls: Array<{ table: string; payload: unknown }> = []

function serviceDouble(assetRows: unknown[] | Error) {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.maybeSingle = () => Promise.resolve({ data: { visual_identity: null }, error: null })
      b.limit = () => {
        if (assetRows instanceof Error) return Promise.reject(assetRows)
        return Promise.resolve({ data: assetRows, error: null })
      }
      b.update = (payload: unknown) => {
        updateCalls.push({ table, payload })
        return { eq: () => Promise.resolve({ error: null }) }
      }
      return b
    },
    storage: { from: () => ({ createSignedUrls }) },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  updateCalls.length = 0
  vi.mocked(extractVisualIdentity).mockResolvedValue({
    palette: ['#112233'],
    typography: 't',
    composition: 'c',
    mood: 'm',
    subjects: ['s'],
    photography_style: 'p',
  } as never)
})

describe('storeVisualIdentityFromIngest', () => {
  it('signs the paths, passes SIGNED urls to the vision call, and stores the result', async () => {
    createSignedUrls.mockResolvedValue({
      data: [
        { path: 'p1', signedUrl: 'https://signed/1', error: null },
        { path: 'p2', signedUrl: 'https://signed/2', error: null },
      ],
      error: null,
    })

    await storeVisualIdentityFromIngest(
      serviceDouble([
        { storage_path: 'p1', caption: 'a caption' },
        { storage_path: 'p2', caption: null },
      ]) as never,
      { brandKitId: 'kit-1', ingestRunId: 'run-1' },
    )

    // Vision call got SIGNED urls + the caption text, never raw paths.
    const arg = vi.mocked(extractVisualIdentity).mock.calls[0][0]
    expect(arg.imageUrls).toEqual(['https://signed/1', 'https://signed/2'])
    expect(arg.scrapedText).toContain('a caption')
    expect(arg.imageUrls.join(',')).not.toContain('p1')

    // Stored on the brand kit.
    const write = updateCalls.find((c) => c.table === 'brand_kits')
    expect(write).toBeTruthy()
    expect((write!.payload as { visual_identity: unknown }).visual_identity).toMatchObject({
      mood: 'm',
    })
  })

  it('does nothing when no images were mirrored', async () => {
    await storeVisualIdentityFromIngest(serviceDouble([]) as never, {
      brandKitId: 'kit-1',
      ingestRunId: 'run-1',
    })
    expect(extractVisualIdentity).not.toHaveBeenCalled()
    expect(updateCalls.length).toBe(0)
  })

  it('does nothing when no path could be signed — never sends a raw path to the model', async () => {
    createSignedUrls.mockResolvedValue({
      data: [{ path: 'p1', signedUrl: null, error: { message: 'nope' } }],
      error: null,
    })
    await storeVisualIdentityFromIngest(
      serviceDouble([{ storage_path: 'p1', caption: null }]) as never,
      { brandKitId: 'kit-1', ingestRunId: 'run-1' },
    )
    expect(extractVisualIdentity).not.toHaveBeenCalled()
    expect(updateCalls.length).toBe(0)
  })

  it('NEVER throws — a DB failure is swallowed so the ingest still completes', async () => {
    // The asset query rejects. The helper must not propagate — the ingest that called it has
    // already mirrored the images and must reach `completed`.
    await expect(
      storeVisualIdentityFromIngest(serviceDouble(new Error('db down')) as never, {
        brandKitId: 'kit-1',
        ingestRunId: 'run-1',
      }),
    ).resolves.toBeUndefined()
    expect(updateCalls.length).toBe(0)
  })
})
