/**
 * ENG-848 (A4) — a brand reference's style description and face boxes are computed once and reused
 * by later renders, keyed by the bytes' SHA-256 and the model+prompt version. A hit skips the
 * vision call and gives the same answer; a miss computes as before and stores only a SUCCESS.
 */
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const visionMock = vi.fn()
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return { ...actual, callOpenRouterVisionWithFinishReason: (...a: unknown[]) => visionMock(...a) }
})

import { __setRenderPrepStoreForTests, type RenderPrepStore } from '@/lib/ai/render-prep-cache'
import { describeStyleReference, __resetStyleDescriptionCache } from '@/lib/ai/describe-style-reference'
import { detectReferenceFaces, maskReferenceFaces, __resetReferenceFaceCache } from '@/lib/ai/mask-reference-faces'

const STYLE = {
  palette: ['#E8452C', '#F5A524'],
  typography: 'heavy condensed sans, all caps',
  composition: 'a full-height mass at centre',
  treatment: 'cutout collage with halftone',
  excluded_subjects: ['Petronas Towers'],
}

function memoryStore() {
  const rows = new Map<string, { value: unknown; createdAt: number }>()
  const puts: Array<{ kind: string; key: string; version: string; value: unknown }> = []
  const store: RenderPrepStore = {
    get: async (kind, key, version) => rows.get(`${kind}|${key}|${version}`),
    put: async (kind, key, version, value) => {
      puts.push({ kind, key, version, value })
      rows.set(`${kind}|${key}|${version}`, { value, createdAt: Date.now() })
    },
  }
  return { store, rows, puts }
}

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

async function image(): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 64, channels: 3, background: '#336699' } }).png().toBuffer()
}

beforeEach(() => {
  visionMock.mockReset()
  __resetStyleDescriptionCache()
  __resetReferenceFaceCache()
})
afterEach(() => __setRenderPrepStoreForTests(undefined))

describe('style description — stored once, reused by later renders', () => {
  it('a miss describes and stores the accepted answer under the bytes\' hash; the next render (a new process) reads it back without a vision call', async () => {
    const { store, puts } = memoryStore()
    __setRenderPrepStoreForTests(store)
    const bytes = Buffer.from('style reference bytes')
    visionMock.mockResolvedValue({ content: JSON.stringify(STYLE), finishReason: 'stop' })

    const first = await describeStyleReference(bytes, 'image/png')
    await vi.waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toMatchObject({ kind: 'style_description', key: sha(bytes) })
    expect(puts[0].version).toMatch(/#[0-9a-f]{16}$/)

    // A new process: the in-memory cache is empty, the stored row is not.
    __resetStyleDescriptionCache()
    visionMock.mockClear()
    const second = await describeStyleReference(bytes, 'image/png')
    expect(visionMock).not.toHaveBeenCalled()
    expect(second).toEqual(first)
    expect(second.summary).toContain('STYLE, DESCRIBED')
  })

  it('different bytes are a miss', async () => {
    const { store } = memoryStore()
    __setRenderPrepStoreForTests(store)
    visionMock.mockResolvedValue({ content: JSON.stringify(STYLE), finishReason: 'stop' })
    await describeStyleReference(Buffer.from('one'), 'image/png')
    __resetStyleDescriptionCache()
    await describeStyleReference(Buffer.from('two'), 'image/png')
    expect(visionMock).toHaveBeenCalledTimes(2)
  })

  it('a failed description is never stored — the next render asks again, as today', async () => {
    const { store, puts } = memoryStore()
    __setRenderPrepStoreForTests(store)
    visionMock.mockResolvedValue({ content: '{"palette":[]', finishReason: 'length' })
    const failed = await describeStyleReference(Buffer.from('x'), 'image/png')
    expect(failed.descriptionFailed).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(puts).toHaveLength(0)
  })

  it('a stored row the checks would refuse is ignored and described afresh', async () => {
    const { store, rows } = memoryStore()
    __setRenderPrepStoreForTests(store)
    const bytes = Buffer.from('poisoned')
    visionMock.mockResolvedValue({ content: JSON.stringify(STYLE), finishReason: 'stop' })
    // Seed under the real version by letting one successful call write, then corrupt it into the
    // truncated shape a fresh answer is refused for: palette only, nothing excluded.
    await describeStyleReference(bytes, 'image/png')
    await vi.waitFor(() => expect(rows.size).toBe(1))
    const [key] = [...rows.keys()]
    rows.set(key, { value: { palette: ['#000000'] }, createdAt: Date.now() })
    __resetStyleDescriptionCache()
    visionMock.mockClear()
    const again = await describeStyleReference(bytes, 'image/png')
    expect(visionMock).toHaveBeenCalledTimes(1)
    expect(again.excludedSubjects).toEqual(['Petronas Towers'])
  })

  it('with no store (the migration not applied yet) it describes exactly as before', async () => {
    __setRenderPrepStoreForTests(null)
    visionMock.mockResolvedValue({ content: JSON.stringify(STYLE), finishReason: 'stop' })
    const described = await describeStyleReference(Buffer.from('y'), 'image/png')
    expect(visionMock).toHaveBeenCalledTimes(1)
    expect(described.palette).toEqual(STYLE.palette)
  })
})

describe('face boxes — stored once, reused by later renders; the mosaic is still drawn from the bytes', () => {
  it('a miss scans and stores the boxes; the next render reuses them and masks identically', async () => {
    const { store, puts } = memoryStore()
    __setRenderPrepStoreForTests(store)
    const bytes = await image()
    const faces = [{ x: 0.25, y: 0.25, width: 0.5, height: 0.5 }]
    visionMock.mockResolvedValue({ content: JSON.stringify({ faces }), finishReason: 'stop' })

    const first = await maskReferenceFaces(bytes, 'image/png')
    await vi.waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toMatchObject({ kind: 'face_boxes', key: sha(bytes), value: { faces } })

    __resetReferenceFaceCache()
    visionMock.mockClear()
    const second = await maskReferenceFaces(bytes, 'image/png')
    expect(visionMock).not.toHaveBeenCalled()
    expect(second.facesMasked).toBe(1)
    expect(second.bytes.equals(first.bytes)).toBe(true)
  })

  it('a stored "no faces" is a real answer: nothing masked, no vision call', async () => {
    const { store } = memoryStore()
    __setRenderPrepStoreForTests(store)
    const bytes = await image()
    visionMock.mockResolvedValue({ content: JSON.stringify({ faces: [] }), finishReason: 'stop' })
    await detectReferenceFaces(bytes, 'image/png')
    __resetReferenceFaceCache()
    visionMock.mockClear()
    const masked = await maskReferenceFaces(bytes, 'image/png')
    expect(visionMock).not.toHaveBeenCalled()
    expect(masked).toMatchObject({ facesDetected: 0, facesMasked: 0 })
    expect(masked.detectionFailed).toBeUndefined()
  })

  it('an unfinished scan is never stored — the next render scans again (fail open stays per-render)', async () => {
    const { store, puts } = memoryStore()
    __setRenderPrepStoreForTests(store)
    const bytes = await image()
    visionMock.mockResolvedValue({ content: '{"faces":[', finishReason: 'length' })
    const masked = await maskReferenceFaces(bytes, 'image/png')
    expect(masked.detectionFailed).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(puts).toHaveLength(0)
  })
})
