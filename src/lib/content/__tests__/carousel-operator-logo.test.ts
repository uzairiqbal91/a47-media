import { describe, expect, it, vi } from 'vitest'

import { croppedLogoBox } from '@/lib/content/render-ai-reference-carousel'
import { loadCarouselLogo } from '@/lib/content/render-html-carousel'

const WS = '11111111-1111-4111-8111-111111111111'

/** A service client whose brand kit holds one logo, and whose storage signs whatever it is asked. */
function client(options: { signFails?: boolean } = {}) {
  const createSignedUrl = vi.fn(async (path: string) => options.signFails
    ? { data: null, error: { message: 'Object not found' } }
    : { data: { signedUrl: `https://project.supabase.co/signed/${path}` }, error: null })
  const from = vi.fn(() => ({ createSignedUrl }))
  const kitQuery = {
    select: () => kitQuery,
    eq: () => kitQuery,
    or: () => kitQuery,
    order: () => kitQuery,
    limit: () => kitQuery,
    maybeSingle: async () => ({ data: { storage_path: `${WS}/kit/brand-logo.png` }, error: null }),
  }
  return { client: { from: vi.fn(() => kitQuery), storage: { from } } as never, storageFrom: from, createSignedUrl }
}

describe('ENG-979 — the logo a carousel render shows', () => {
  it('no attached logo: the brand kit\'s mark, with its durable export path', async () => {
    const { client: service } = client()
    await expect(loadCarouselLogo(undefined, WS, service)).resolves.toEqual({
      signedUrl: `https://project.supabase.co/signed/${WS}/kit/brand-logo.png`,
      storagePath: `${WS}/kit/brand-logo.png`,
    })
  })

  it('an attached chat logo replaces it, signed from the chat-upload bucket, with no brand-kit export path', async () => {
    const { client: service, storageFrom } = client()
    await expect(loadCarouselLogo(`agent-chat-attachments/${WS}/logo.png`, WS, service)).resolves.toEqual({
      signedUrl: `https://project.supabase.co/signed/${WS}/logo.png`,
      operatorLogo: true,
    })
    expect(storageFrom).toHaveBeenCalledWith('agent-chat-attachments')
    // A brand-kit file the operator named keeps its durable path.
    await expect(loadCarouselLogo(`brand-kit-assets/${WS}/kit/other.png`, WS, service)).resolves
      .toMatchObject({ storagePath: `${WS}/kit/other.png`, operatorLogo: true })
  })

  it('an attached logo that is gone, or names another workspace, shows NO logo — never the brand kit\'s in its place', async () => {
    const gone = client({ signFails: true })
    await expect(loadCarouselLogo(`agent-chat-attachments/${WS}/logo.png`, WS, gone.client)).resolves.toBeUndefined()
    const { client: service, createSignedUrl } = client()
    await expect(loadCarouselLogo('agent-chat-attachments/22222222-2222-4222-8222-222222222222/logo.png', WS, service)).resolves.toBeUndefined()
    expect(createSignedUrl).not.toHaveBeenCalled()
  })

  it('review round 1 — the stamp follows the painter\'s cleared area to where the chosen crop put it', () => {
    const box = { x: 0.34, y: 0.645, width: 0.07, height: 0.055 }
    // Centred crop (45 of 90 trimmed rows above): where the prompt said.
    expect(croppedLogoBox(box, { cropPx: 45, offsetPx: 45 }, 1350)).toEqual(box)
    expect(croppedLogoBox(box, undefined, 1350)).toEqual(box)
    // The kept window starts at row 0: everything painted sits 45 rows lower on the slide.
    expect(croppedLogoBox(box, { cropPx: 45, offsetPx: 0 }, 1350).y).toBeCloseTo(0.645 + 45 / 1350, 4)
    // Starts at row 90: 45 rows higher. Never off the slide.
    expect(croppedLogoBox(box, { cropPx: 45, offsetPx: 90 }, 1350).y).toBeCloseTo(0.645 - 45 / 1350, 4)
    expect(croppedLogoBox({ ...box, y: 0.01 }, { cropPx: 45, offsetPx: 90 }, 1350).y).toBe(0)
    expect(croppedLogoBox({ ...box, y: 0.94 }, { cropPx: 45, offsetPx: 0 }, 1350).y).toBeCloseTo(1 - 0.055, 4)
  })
})
