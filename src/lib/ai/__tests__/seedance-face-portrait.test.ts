import { describe, expect, it, vi } from 'vitest'
import type { Seedance2Reference } from '@/lib/ai/ai-video-providers'
import { seedanceReferenceCarriesLikeness, referenceHasRealFace, registerDetectedFacePortraits, retrySeedanceReferencesAsPortraits, uploadScannedPortraits } from '@/lib/ai/seedance-face-portrait'
import { BytePlusArkError } from '@/lib/ai/byteplus-openapi'
import { detectReferenceFaces } from '@/lib/ai/mask-reference-faces'

vi.mock('@/lib/ai/mask-reference-faces', () => ({
  detectReferenceFaces: vi.fn(),
}))

const registeredUrls = vi.hoisted(() => new Set<string>())

vi.mock('@/lib/ai/byteplus-library', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/byteplus-library')>('@/lib/ai/byteplus-library')
  return {
    ...actual,
    registerOwnedVirtualPortrait: vi.fn(async (_client: unknown, _publisherId: string, url: string) => {
      registeredUrls.add(url)
      return { id: 'row-1', status: 'processing', reused: false, rejected: false, assetId: 'Asset-1' }
    }),
    discardCreatedPortraits: vi.fn(async () => undefined),
    prepareStaffSeedanceReferences: vi.fn(async (_client: unknown, _publisherId: string, references: { url: string }[]) => ({
      references: references.map(reference => registeredUrls.has(reference.url)
        ? { ...reference, url: 'asset://Asset-1' }
        : reference),
      pending: false,
      rejected: null,
    })),
  }
})

import { discardCreatedPortraits, prepareStaffSeedanceReferences, registerOwnedVirtualPortrait } from '@/lib/ai/byteplus-library'

const USER = 'user-1'
const OWN = (name: string) =>
  `https://projectref.supabase.co/storage/v1/object/sign/ai_videos/${USER}/uploads/${name}?token=abc`

function ref(role: Seedance2Reference['role'], type: Seedance2Reference['type'], name: string): Seedance2Reference {
  return { role, type, url: OWN(name) }
}

function staffClient() {
  return {
    rpc: async () => ({ data: true, error: null }),
    storage: {
      from: () => ({
        download: async () => ({ data: new Blob([Uint8Array.from([1, 2, 3])]), error: null }),
      }),
    },
  }
}

describe('seedanceReferenceCarriesLikeness', () => {
  it('covers reference images, reference videos, and first or last frames', () => {
    expect(seedanceReferenceCarriesLikeness(ref('reference_image', 'image', 'a.jpg'))).toBe(true)
    expect(seedanceReferenceCarriesLikeness(ref('reference_video', 'video', 'a.mp4'))).toBe(true)
    expect(seedanceReferenceCarriesLikeness(ref('first_frame', 'image', 'a.jpg'))).toBe(true)
    expect(seedanceReferenceCarriesLikeness(ref('last_frame', 'image', 'a.jpg'))).toBe(true)
  })

  it('skips audio', () => {
    expect(seedanceReferenceCarriesLikeness(ref('reference_audio', 'audio', 'a.mp3'))).toBe(false)
  })
})

describe('referenceHasRealFace', () => {
  it('treats a scan that cannot tell as a face', async () => {
    vi.mocked(detectReferenceFaces).mockRejectedValueOnce(new Error('vision down'))
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00])
    await expect(referenceHasRealFace(jpeg, 'image')).resolves.toBe(true)
  })

  it('treats a clean stop with no face as clear', async () => {
    vi.mocked(detectReferenceFaces).mockResolvedValueOnce([])
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00])
    await expect(referenceHasRealFace(jpeg, 'image')).resolves.toBe(false)
  })
})

describe('registerDetectedFacePortraits', () => {
  it('does not register a text-only job', async () => {
    registeredUrls.clear()
    vi.mocked(registerOwnedVirtualPortrait).mockClear()
    const result = await registerDetectedFacePortraits(staffClient() as never, USER, [], async () => true)
    expect(result).toEqual({ rejected: null, scans: [] })
    expect(registerOwnedVirtualPortrait).not.toHaveBeenCalled()
  })

  it('fails the job when BytePlus rejects the portrait', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    registeredUrls.clear()
    vi.mocked(registerOwnedVirtualPortrait).mockClear()
    vi.mocked(registerOwnedVirtualPortrait).mockResolvedValueOnce({
      id: 'row-1',
      status: 'failed',
      reused: false,
      rejected: true,
      assetId: null,
    })
    const result = await registerDetectedFacePortraits(
      staffClient() as never,
      USER,
      [ref('reference_image', 'image', 'face.jpg')],
      async () => true,
    )
    expect(result.rejected).toMatch(/did not accept/)
    expect(result.scans).toEqual([{ url: OWN('face.jpg'), verdict: 'portrait' }])
  })

  it('registers a customer face the same way as a staff face', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    registeredUrls.clear()
    vi.mocked(registerOwnedVirtualPortrait).mockClear()
    const result = await registerDetectedFacePortraits(
      {
        storage: {
          from: () => ({
            download: async () => ({ data: new Blob([Uint8Array.from([1])]), error: null }),
          }),
        },
      } as never,
      USER,
      [ref('reference_image', 'image', 'face.jpg')],
      async () => true,
    )
    expect(result.rejected).toBeNull()
    expect(result.scans).toEqual([{ url: OWN('face.jpg'), verdict: 'portrait' }])
    expect(registerOwnedVirtualPortrait).toHaveBeenCalledTimes(1)
  })

  it('registers a reference image or video only when a face is found', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    registeredUrls.clear()
    vi.mocked(registerOwnedVirtualPortrait).mockClear()
    const references = [
      ref('reference_image', 'image', 'face.jpg'),
      ref('reference_video', 'video', 'scene.mp4'),
      ref('reference_audio', 'audio', 'voice.mp3'),
    ]
    const result = await registerDetectedFacePortraits(staffClient() as never, USER, references, async (_bytes, kind) => kind === 'image')
    expect(result.rejected).toBeNull()
    expect(registerOwnedVirtualPortrait).toHaveBeenCalledTimes(1)
    expect(vi.mocked(registerOwnedVirtualPortrait).mock.calls[0][3]).toBe('image')
  })

  it('leaves a faceless reference image as a normal URL', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    registeredUrls.clear()
    vi.mocked(registerOwnedVirtualPortrait).mockClear()
    const result = await registerDetectedFacePortraits(
      staffClient() as never,
      USER,
      [ref('reference_image', 'image', 'logo.png')],
      async () => false,
    )
    expect(result.rejected).toBeNull()
    expect(result.scans).toEqual([{ url: OWN('logo.png'), verdict: 'clear' }])
    expect(registerOwnedVirtualPortrait).not.toHaveBeenCalled()
  })

  it('records a face as a portrait and a product as clear', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    registeredUrls.clear()
    vi.mocked(registerOwnedVirtualPortrait).mockClear()
    const face = ref('reference_image', 'image', 'face.jpg')
    const product = ref('reference_image', 'image', 'bottle.jpg')
    const client = {
      rpc: async () => ({ data: true, error: null }),
      storage: {
        from: () => ({
          download: async (path: string) => ({
            data: new Blob([Uint8Array.from([path.endsWith('face.jpg') ? 1 : 0])]),
            error: null,
          }),
        }),
      },
    }
    const result = await registerDetectedFacePortraits(
      client as never,
      USER,
      [face, product, ref('reference_audio', 'audio', 'voice.mp3')],
      async bytes => bytes[0] === 1,
    )
    expect(result.scans).toEqual([
      { url: face.url, verdict: 'portrait' },
      { url: product.url, verdict: 'clear' },
    ])
    expect(registerOwnedVirtualPortrait).toHaveBeenCalledTimes(1)
    expect(vi.mocked(registerOwnedVirtualPortrait).mock.calls[0][2]).toBe(face.url)
  })
})

describe('retrySeedanceReferencesAsPortraits', () => {
  it('registers the photo BytePlus refused and swaps it to asset://', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    registeredUrls.clear()
    vi.mocked(registerOwnedVirtualPortrait).mockClear()
    const result = await retrySeedanceReferencesAsPortraits(staffClient() as never, USER, {
      references: [ref('reference_image', 'image', 'face.jpg')],
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.options.portraitRetry).toBe(true)
      expect(result.options.virtualPortraitRelease).toBe('pending')
      expect((result.options.references as { url: string }[])[0].url).toBe('asset://Asset-1')
    }
    expect(registerOwnedVirtualPortrait).toHaveBeenCalledTimes(1)
    expect(prepareStaffSeedanceReferences).toHaveBeenCalled()
  })

  it('uploads the privacy retry on the account that refused the photo', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    registeredUrls.clear()
    vi.mocked(registerOwnedVirtualPortrait).mockClear()
    await retrySeedanceReferencesAsPortraits(staffClient() as never, USER, {
      references: [ref('reference_image', 'image', 'face.jpg')],
    }, 1)
    expect(vi.mocked(registerOwnedVirtualPortrait).mock.calls[0][4]).toBe(1)
    expect(vi.mocked(prepareStaffSeedanceReferences).mock.calls.at(-1)?.[3]).toBe(1)
  })

  it('leaves a picture the scan already cleared as a normal link', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    registeredUrls.clear()
    vi.mocked(registerOwnedVirtualPortrait).mockClear()
    const shampoo = ref('reference_image', 'image', 'shampoo.jpg')
    const sheet = ref('reference_image', 'image', 'sheet.jpg')
    const voice = ref('reference_audio', 'audio', 'voice.mp3')
    const result = await retrySeedanceReferencesAsPortraits(staffClient() as never, USER, {
      references: [shampoo, sheet, voice],
      referenceFaceScans: [
        { url: shampoo.url, verdict: 'clear' },
        { url: sheet.url, verdict: 'portrait' },
      ],
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      const urls = (result.options.references as { url: string }[]).map(reference => reference.url)
      expect(urls).toEqual([shampoo.url, 'asset://Asset-1', voice.url])
    }
    expect(registerOwnedVirtualPortrait).toHaveBeenCalledTimes(1)
    expect(vi.mocked(registerOwnedVirtualPortrait).mock.calls[0][2]).toBe(sheet.url)
  })

  it('does not register products when every picture was already cleared', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    registeredUrls.clear()
    vi.mocked(registerOwnedVirtualPortrait).mockClear()
    const bottle = ref('reference_image', 'image', 'bottle.jpg')
    const result = await retrySeedanceReferencesAsPortraits(staffClient() as never, USER, {
      references: [bottle],
      referenceFaceScans: [{ url: bottle.url, verdict: 'clear' }],
    })
    expect(result).toEqual({ ok: false, giveUp: true })
    expect(registerOwnedVirtualPortrait).not.toHaveBeenCalled()
  })

  it('retries a customer face the same way', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    registeredUrls.clear()
    vi.mocked(registerOwnedVirtualPortrait).mockClear()
    const result = await retrySeedanceReferencesAsPortraits(
      { storage: { from: () => ({ download: async () => ({ data: new Blob([Uint8Array.from([1])]), error: null }) }) } } as never,
      USER,
      { references: [ref('reference_image', 'image', 'face.jpg')] },
    )
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.options.virtualPortraitRelease).toBe('pending')
    expect(registerOwnedVirtualPortrait).toHaveBeenCalledTimes(1)
  })

  it('does not retry twice', async () => {
    vi.mocked(registerOwnedVirtualPortrait).mockClear()
    const result = await retrySeedanceReferencesAsPortraits(staffClient() as never, USER, {
      portraitRetry: true,
      references: [ref('reference_image', 'image', 'face.jpg')],
    })
    expect(result.ok).toBe(false)
    expect(registerOwnedVirtualPortrait).not.toHaveBeenCalled()
  })
})

describe('BytePlus asset room full (ENG-1688)', () => {
  const quotaFull = () => new BytePlusArkError(
    'QuotaSharedPoolExceeded',
    'Asset quota exceeded: the shared pool for projects without explicit allocation is full',
  )

  it('says full and deletes the portrait this upload already made', async () => {
    vi.mocked(discardCreatedPortraits).mockClear()
    vi.mocked(registerOwnedVirtualPortrait)
      .mockResolvedValueOnce({ id: 'row-1', status: 'active', reused: false, rejected: false, assetId: 'Asset-1', updatedAt: '2026-10-25T10:00:00.000Z' })
      .mockRejectedValueOnce(quotaFull())
    const references = [ref('reference_image', 'image', 'a.png'), ref('reference_image', 'image', 'b.png')]
    const result = await uploadScannedPortraits(
      staffClient() as never,
      USER,
      references,
      references.map(reference => ({ url: reference.url, verdict: 'portrait' as const })),
      1,
    )
    expect(result).toEqual({ rejected: null, quotaFull: true, rateLimited: false })
    // The stamp this call wrote goes with it, so a parallel reuse keeps the portrait (ENG-1688).
    expect(discardCreatedPortraits).toHaveBeenCalledWith(expect.anything(), USER, [
      { id: 'row-1', assetId: 'Asset-1', updatedAt: '2026-10-25T10:00:00.000Z' },
    ], 1)
  })

  it('keeps a reused portrait when the next upload finds BytePlus full', async () => {
    vi.mocked(discardCreatedPortraits).mockClear()
    vi.mocked(registerOwnedVirtualPortrait)
      .mockResolvedValueOnce({ id: 'row-old', status: 'active', reused: true, rejected: false, assetId: 'Asset-old' })
      .mockRejectedValueOnce(quotaFull())
    const references = [ref('reference_image', 'image', 'a.png'), ref('reference_image', 'image', 'b.png')]
    const result = await uploadScannedPortraits(
      staffClient() as never,
      USER,
      references,
      references.map(reference => ({ url: reference.url, verdict: 'portrait' as const })),
      0,
    )
    expect(result.quotaFull).toBe(true)
    expect(result.rateLimited).toBe(false)
    expect(discardCreatedPortraits).toHaveBeenCalledWith(expect.anything(), USER, [], 0)
  })

  it('defers on write QPM without discarding faces already Active (ENG-2426)', async () => {
    vi.mocked(discardCreatedPortraits).mockClear()
    const rateLimited = () => new BytePlusArkError(
      'QuotaWriteQPMExceeded',
      'Create asset rate limit exceeded, please retry later.',
    )
    vi.mocked(registerOwnedVirtualPortrait)
      .mockResolvedValueOnce({ id: 'row-1', status: 'active', reused: false, rejected: false, assetId: 'Asset-1', updatedAt: '2026-11-26T21:05:00.000Z' })
      .mockRejectedValueOnce(rateLimited())
    const references = [ref('reference_image', 'image', 'a.png'), ref('reference_image', 'image', 'b.png')]
    const result = await uploadScannedPortraits(
      staffClient() as never,
      USER,
      references,
      references.map(reference => ({ url: reference.url, verdict: 'portrait' as const })),
      0,
    )
    expect(result).toEqual({ rejected: null, quotaFull: false, rateLimited: true })
    expect(discardCreatedPortraits).not.toHaveBeenCalled()
  })

  it('defers the files left once the call runs out of its shared upload time (ENG-2426)', async () => {
    vi.mocked(registerOwnedVirtualPortrait).mockClear()
    let time = 1_000
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => time)
    try {
      vi.mocked(registerOwnedVirtualPortrait).mockImplementationOnce(async () => {
        // The first face took 80 s (CreateAsset retries + Active poll).
        time += 80_000
        return { id: 'row-1', status: 'active', reused: true, rejected: false, assetId: 'Asset-1' }
      })
      const references = [ref('reference_image', 'image', 'a.png'), ref('reference_image', 'image', 'b.png')]
      const result = await uploadScannedPortraits(
        staffClient() as never,
        USER,
        references,
        references.map(reference => ({ url: reference.url, verdict: 'portrait' as const })),
        0,
      )
      expect(result).toEqual({ rejected: null, quotaFull: false, rateLimited: true })
      expect(registerOwnedVirtualPortrait).toHaveBeenCalledOnce()
      expect(registerOwnedVirtualPortrait).toHaveBeenCalledWith(
        expect.anything(), USER, references[0].url, 'image', 0, { deadline: 76_000 },
      )
    } finally {
      clock.mockRestore()
    }
  })

  it('still throws any other BytePlus error', async () => {
    vi.mocked(registerOwnedVirtualPortrait).mockRejectedValueOnce(new BytePlusArkError('InternalError', 'down'))
    const references = [ref('reference_image', 'image', 'a.png')]
    await expect(uploadScannedPortraits(
      staffClient() as never,
      USER,
      references,
      [{ url: references[0].url, verdict: 'portrait' }],
      0,
    )).rejects.toThrow('down')
  })

  it('makes the privacy retry wait instead of giving up', async () => {
    vi.mocked(registerOwnedVirtualPortrait).mockRejectedValueOnce(quotaFull())
    const result = await retrySeedanceReferencesAsPortraits(staffClient() as never, USER, {
      references: [ref('reference_image', 'image', 'face.png')],
    }, 0)
    expect(result).toEqual({ ok: false, giveUp: false, quotaFull: true })
  })
})
