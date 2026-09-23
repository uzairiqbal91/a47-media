import { describe, expect, it, vi } from 'vitest'
import type { Seedance2Reference } from '@/lib/ai/ai-video-providers'
import { seedanceReferenceCarriesLikeness, registerDetectedFacePortraits, retrySeedanceReferencesAsPortraits } from '@/lib/ai/seedance-face-portrait'

vi.mock('@/lib/ai/byteplus-library', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/byteplus-library')>('@/lib/ai/byteplus-library')
  return {
    ...actual,
    registerOwnedVirtualPortrait: vi.fn(async () => ({ id: 'row-1', status: 'processing', reused: false, rejected: false })),
    prepareStaffSeedanceReferences: vi.fn(async (_client: unknown, _publisherId: string, references: { url: string }[]) => ({
      references: references.map(reference => ({ ...reference, url: 'asset://Asset-1' })),
      pending: false,
      rejected: null,
    })),
  }
})

import { prepareStaffSeedanceReferences, registerOwnedVirtualPortrait } from '@/lib/ai/byteplus-library'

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

describe('registerDetectedFacePortraits', () => {
  it('does not register a file when the caller is not staff', async () => {
    vi.mocked(registerOwnedVirtualPortrait).mockClear()
    const result = await registerDetectedFacePortraits(
      { rpc: async () => ({ data: false, error: null }) } as never,
      USER,
      [ref('reference_image', 'image', 'face.jpg')],
      async () => true,
    )
    expect(result.rejected).toBeNull()
    expect(registerOwnedVirtualPortrait).not.toHaveBeenCalled()
  })

  it('registers a reference image or video only when a face is found', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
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
    vi.mocked(registerOwnedVirtualPortrait).mockClear()
    const result = await registerDetectedFacePortraits(
      staffClient() as never,
      USER,
      [ref('reference_image', 'image', 'logo.png')],
      async () => false,
    )
    expect(result.rejected).toBeNull()
    expect(registerOwnedVirtualPortrait).not.toHaveBeenCalled()
  })
})

describe('retrySeedanceReferencesAsPortraits', () => {
  it('registers the photo BytePlus refused and swaps it to asset://', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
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
