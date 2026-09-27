/**
 * ENG-848 (A4 + A1) — the render-prep cache can only ever save time: a hit returns the stored
 * answer; a miss, an error, a stale row, a slow store or no store at all is "compute it".
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  __setRenderPrepStoreForTests,
  readRenderPrep,
  writeRenderPrep,
  type RenderPrepStore,
} from '@/lib/ai/render-prep-cache'

function memoryStore(): RenderPrepStore & { rows: Map<string, { value: unknown; createdAt: number }> } {
  const rows = new Map<string, { value: unknown; createdAt: number }>()
  return {
    rows,
    get: async (kind, key, version) => rows.get(`${kind}|${key}|${version}`),
    put: async (kind, key, version, value) => { rows.set(`${kind}|${key}|${version}`, { value, createdAt: Date.now() }) },
  }
}

afterEach(() => {
  __setRenderPrepStoreForTests(undefined)
  vi.useRealTimers()
})

describe('render-prep cache', () => {
  it('is off under Vitest unless a test installs a store — nothing reaches the network', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    expect(await readRenderPrep('face_boxes', 'k', 'v', { maxAgeMs: 1_000 })).toBeUndefined()
    writeRenderPrep('face_boxes', 'k', 'v', { faces: [] })
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })

  it('reads back what was written, under the same kind, key and version only', async () => {
    const store = memoryStore()
    __setRenderPrepStoreForTests(store)
    writeRenderPrep('style_description', 'sha', 'model#1', { palette: ['#000000'] })
    await vi.waitFor(() => expect(store.rows.size).toBe(1))
    expect(await readRenderPrep('style_description', 'sha', 'model#1', { maxAgeMs: 60_000 })).toEqual({ palette: ['#000000'] })
    expect(await readRenderPrep('style_description', 'sha', 'model#2', { maxAgeMs: 60_000 })).toBeUndefined()
    expect(await readRenderPrep('face_boxes', 'sha', 'model#1', { maxAgeMs: 60_000 })).toBeUndefined()
  })

  it('treats a row older than its max age as absent', async () => {
    const store = memoryStore()
    store.rows.set('source_photo|https://a.example/story|v', { value: { imageUrl: null }, createdAt: Date.now() - 2 * 60 * 60_000 })
    __setRenderPrepStoreForTests(store)
    expect(await readRenderPrep('source_photo', 'https://a.example/story', 'v', { maxAgeMs: 60 * 60_000 })).toBeUndefined()
  })

  it('a store that throws or rejects is a miss, never an error', async () => {
    __setRenderPrepStoreForTests({
      get: async () => { throw new Error('PGRST205 table missing') },
      put: () => { throw new Error('sync throw') },
    })
    expect(await readRenderPrep('face_boxes', 'k', 'v', { maxAgeMs: 1_000 })).toBeUndefined()
    expect(() => writeRenderPrep('face_boxes', 'k', 'v', {})).not.toThrow()
    __setRenderPrepStoreForTests({ get: async () => undefined, put: async () => { throw new Error('async') } })
    expect(() => writeRenderPrep('face_boxes', 'k', 'v', {})).not.toThrow()
  })

  it('a slow store is abandoned after 1.5 s — the render computes instead of waiting', async () => {
    vi.useFakeTimers()
    __setRenderPrepStoreForTests({ get: () => new Promise(() => {}), put: async () => {} })
    const reading = readRenderPrep('face_boxes', 'k', 'v', { maxAgeMs: 1_000 })
    await vi.advanceTimersByTimeAsync(1_500)
    expect(await reading).toBeUndefined()
  })
})
