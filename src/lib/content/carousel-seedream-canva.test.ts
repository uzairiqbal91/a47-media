import { describe, expect, it } from 'vitest'
import {
  isSeedreamCopyrightRefusal,
  isSeedreamUnprocessableImage,
  publicSeedreamCanvaSlide,
  readSeedreamCanvaState,
  seedreamCanvaManifestFor,
  seedreamCanvaSlideIsActive,
  seedreamCanvaSlideIsOverdue,
  SEEDREAM_CANVA_OVERDUE_MS,
  SEEDREAM_CANVA_STALE_MS,
  withSeedreamCanvaSlide,
  type SeedreamCanvaSlide,
} from './carousel-seedream-canva'

const now = Date.parse('2026-09-16T12:00:00.000Z')
const slide = (overrides: Partial<SeedreamCanvaSlide> = {}): SeedreamCanvaSlide => ({
  position: 1,
  status: 'layering',
  runToken: 'token-1',
  updatedAt: new Date(now - 1_000).toISOString(),
  sourceImageUrl: 'https://assets.example/slide-1.png',
  ...overrides,
})

describe('seedream canva state', () => {
  it('treats an unreadable state as empty', () => {
    expect(readSeedreamCanvaState({ seedream_canva: { version: 99 } })).toEqual({ version: 1, slides: [] })
  })

  it('replaces a slide by position and keeps slides ordered', () => {
    const state = withSeedreamCanvaSlide(
      withSeedreamCanvaSlide({ version: 1, slides: [] }, slide({ position: 2 })),
      slide({ position: 1 }),
    )
    const next = withSeedreamCanvaSlide(state, slide({ position: 2, status: 'ready' }))
    expect(next.slides.map((candidate) => [candidate.position, candidate.status])).toEqual([[1, 'layering'], [2, 'ready']])
  })

  it('shows a slide stuck past the stale window as failed, so it can be retried', () => {
    const stuck = slide({ updatedAt: new Date(now - SEEDREAM_CANVA_STALE_MS - 1).toISOString() })
    expect(seedreamCanvaSlideIsActive(stuck, now)).toBe(false)
    expect(publicSeedreamCanvaSlide(stuck, now)).toMatchObject({ status: 'failed' })
    expect(seedreamCanvaSlideIsActive(slide(), now)).toBe(true)
    expect(publicSeedreamCanvaSlide(slide(), now)).not.toHaveProperty('runToken')
  })

  it('calls a slide overdue once nothing has looked at it for the overdue window', () => {
    const silent = slide({ updatedAt: new Date(now - SEEDREAM_CANVA_OVERDUE_MS - 1).toISOString() })
    expect(seedreamCanvaSlideIsOverdue(silent, now)).toBe(true)
    expect(publicSeedreamCanvaSlide(silent, now)).toMatchObject({ overdue: true })
  })

  it('does not call a slide overdue while the workflow keeps checking its slow provider job', () => {
    const waiting = slide({
      updatedAt: new Date(now - SEEDREAM_CANVA_OVERDUE_MS - 60_000).toISOString(),
      heartbeatAt: new Date(now - 20_000).toISOString(),
    })
    expect(seedreamCanvaSlideIsOverdue(waiting, now)).toBe(false)
    expect(publicSeedreamCanvaSlide(waiting, now)).not.toHaveProperty('overdue')
  })

  it('keeps a heart-beating slide out of the stale window too', () => {
    const waiting = slide({
      updatedAt: new Date(now - SEEDREAM_CANVA_STALE_MS - 1).toISOString(),
      heartbeatAt: new Date(now - 30_000).toISOString(),
    })
    expect(seedreamCanvaSlideIsActive(waiting, now)).toBe(true)
    expect(publicSeedreamCanvaSlide(waiting, now)).not.toMatchObject({ status: 'failed' })
  })

  it('still fails a slide whose heartbeat stopped, so a dead workflow does not spin forever', () => {
    const abandoned = slide({
      updatedAt: new Date(now - SEEDREAM_CANVA_STALE_MS - 60_000).toISOString(),
      heartbeatAt: new Date(now - SEEDREAM_CANVA_STALE_MS - 1).toISOString(),
    })
    expect(seedreamCanvaSlideIsActive(abandoned, now)).toBe(false)
    expect(publicSeedreamCanvaSlide(abandoned, now)).toMatchObject({ status: 'failed' })
  })

  it('returns a manifest only for a ready slide', () => {
    const manifest = {
      manifestVersion: 1, revision: 1,
      canvas: { width: 1080, height: 1350, background: '#ffffff' },
      provenance: { fixture: 'seedream_layers_v1', sourceVariantId: 'v', sourceMethod: 'ai_reference' },
      elements: [{
        id: 'bg', name: 'Background', type: 'image', src: 'https://assets.example/base.jpg',
        box: { x: 0, y: 0, width: 1, height: 1 }, zIndex: 0, locked: false, origin: 'detected',
        warnings: [], fit: 'fill', objectPosition: '50% 50%', alt: '',
      }],
    }
    const metadata = (status: string) => ({ seedream_canva: { version: 1, slides: [{ ...slide(), status, manifest }] } })
    expect(seedreamCanvaManifestFor(metadata('ready'), 1)?.elements).toHaveLength(1)
    expect(seedreamCanvaManifestFor(metadata('layering'), 1)).toBeNull()
    expect(seedreamCanvaManifestFor(metadata('ready'), 2)).toBeNull()
  })

  it('recognises Seedream copyright refusals', () => {
    expect(isSeedreamCopyrightRefusal(new Error('Seedream 400: {"code":"OutputImageSensitiveContentDetected.PolicyViolation"}'))).toBe(true)
    expect(isSeedreamCopyrightRefusal(new Error('Seedream 500: timeout'))).toBe(false)
  })

  it('recognises a picture Seedream cannot split, which is not a copyright refusal', () => {
    const error = new Error('Seedream layer decomposition error 400: {"error":{"code":"InvalidParameter","message":"The parameter `image` specified in the request are not valid: the image content could not be processed for layer decomposition. Request id: 0217895793100')
    expect(isSeedreamUnprocessableImage(error)).toBe(true)
    expect(isSeedreamCopyrightRefusal(error)).toBe(false)
    expect(isSeedreamUnprocessableImage(new Error('Seedream 500: timeout'))).toBe(false)
  })

  it('keeps the raw provider error out of the browser view', () => {
    const view = publicSeedreamCanvaSlide(slide({
      status: 'failed',
      error: 'Friendly message',
      errorKind: 'seedream_unprocessable',
      errorDetail: 'Seedream layer decomposition error 400: {"error":{"code":"InvalidParameter"}}',
    }), now)
    expect(view).toMatchObject({ error: 'Friendly message', errorKind: 'seedream_unprocessable' })
    expect(view).not.toHaveProperty('errorDetail')
  })

  it('translates a raw failure saved before failures were explained', () => {
    const view = publicSeedreamCanvaSlide(slide({
      status: 'failed',
      error: 'Seedream layer decomposition error 400: {"error":{"code":"InvalidParameter","message":"The parameter `image` specified in the request are not valid: the image content could not be processed for layer decomposition.',
    }), now)
    expect(view).toMatchObject({ errorKind: 'seedream_unprocessable' })
    expect(view.error).toMatch(/couldn't split this picture/)
  })
})
