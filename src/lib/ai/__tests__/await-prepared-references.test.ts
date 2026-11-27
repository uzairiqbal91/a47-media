/**
 * ENG-2244 (27 Nov) — a slide waits, up to its allowance, for the render's shared preparation of its
 * STYLE / LAYOUT examples before its paint clock starts (Andre: wait longer rather than paint without).
 */
import { describe, expect, it, vi } from 'vitest'
import { awaitPreparedReferences } from '@/lib/ai/await-prepared-references'
import type { PreparedReference, ReferencePrewarm } from '@/lib/ai/generate-graphic-image'

const clean: PreparedReference = { image: { base64: 'eA==', mimeType: 'image/png' }, trace: { index: 0, label: 'style', status: 'loaded' } }
const undescribed: PreparedReference = { image: clean.image, trace: { index: 0, label: 'style', status: 'loaded', styleDescriptionFailed: true } }
const later = <T>(value: T, ms: number) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms))

/** A prewarm whose entries are handed out in order: each `warm` starts the next one. */
function fakePrewarm(entries: Array<Promise<PreparedReference> | undefined>, servesOnly?: (url: string) => boolean): ReferencePrewarm & { warm: ReturnType<typeof vi.fn>; take: ReturnType<typeof vi.fn> } {
  let current = entries.shift()
  let settled: PreparedReference | undefined
  const track = () => { void current?.then((prepared) => { settled = prepared }) }
  track()
  const take = vi.fn(() => {
    if (current && settled && settled.trace.styleDescriptionFailed) { current = undefined; settled = undefined }
    return current
  })
  const warm = vi.fn(() => { if (!current) { current = entries.shift(); settled = undefined; track() } })
  return { warm, take, snapshot: () => ({ references: 0, startedAt: null, finishedAt: null }), ...(servesOnly ? { servesOnly } : {}) }
}

describe('ENG-2244 — awaitPreparedReferences', () => {
  it('waits for a style example still being prepared, then the paint can start', async () => {
    const prewarm = fakePrewarm([later(clean, 40)])
    const result = await awaitPreparedReferences(prewarm, [{ url: 'https://x.test/style.png', label: 'style' }], { describeStyle: true, allowanceMs: 1_000 })
    expect(result.ready).toBe(true)
    expect(result.waitedMs).toBeGreaterThanOrEqual(35)
    expect(prewarm.take).toHaveBeenCalledWith('https://x.test/style.png', 'style', true)
  })

  it('returns at once when the examples are ready, so a normal slide is not slower', async () => {
    const prewarm = fakePrewarm([Promise.resolve(clean)])
    await Promise.resolve()
    const result = await awaitPreparedReferences(prewarm, [{ url: 'https://x.test/style.png', label: 'style' }, { url: 'https://x.test/story.jpg', label: 'content' }], { describeStyle: true, allowanceMs: 60_000 })
    expect(result).toEqual({ waitedMs: expect.any(Number), ready: true })
    expect(result.waitedMs).toBeLessThan(20)
  })

  it('never waits past its allowance; the ladder takes over what is still preparing', async () => {
    const prewarm = fakePrewarm([new Promise<PreparedReference>(() => {})])
    const result = await awaitPreparedReferences(prewarm, [{ url: 'https://x.test/anchor.png', label: 'style' }], { describeStyle: true, allowanceMs: 30 })
    expect(result.ready).toBe(false)
    expect(result.waitedMs).toBeGreaterThanOrEqual(25)
    expect(result.waitedMs).toBeLessThan(500)
  })

  it('starts the shared preparation once more after one that ended unclean, inside the allowance', async () => {
    const prewarm = fakePrewarm([Promise.resolve(undescribed), later(clean, 20)])
    const result = await awaitPreparedReferences(prewarm, [{ url: 'https://x.test/anchor.png', label: 'style' }], { describeStyle: true, allowanceMs: 1_000 })
    expect(result.ready).toBe(true)
    expect(prewarm.warm).toHaveBeenCalledTimes(1)
    expect(prewarm.warm).toHaveBeenCalledWith(['https://x.test/anchor.png'], 'style', { describeStyle: true })
  })

  it('starts that preparation once per render, whichever slide asks first, with the run\'s attribution', async () => {
    const prewarm = fakePrewarm([Promise.resolve(undescribed), Promise.resolve(undescribed), Promise.resolve(undescribed)])
    const attribution = { runId: 'run-1', workspaceId: 'ws-1' }
    const slide = () => awaitPreparedReferences(prewarm, [{ url: 'https://x.test/anchor.png', label: 'style' }], { describeStyle: true, allowanceMs: 1_000, attribution })
    expect((await Promise.all([slide(), slide(), slide()])).every((result) => !result.ready)).toBe(true)
    expect(await slide()).toMatchObject({ ready: false })
    expect(prewarm.warm).toHaveBeenCalledTimes(1)
    expect(prewarm.warm).toHaveBeenCalledWith(['https://x.test/anchor.png'], 'style', { describeStyle: true, attribution })
  })

  it('stops after one more try: a second unclean preparation is the ladder\'s to handle', async () => {
    const prewarm = fakePrewarm([Promise.resolve(undescribed), Promise.resolve(undescribed), Promise.resolve(clean)])
    const result = await awaitPreparedReferences(prewarm, [{ url: 'https://x.test/anchor.png', label: 'layout' }], { describeStyle: false, allowanceMs: 1_000 })
    expect(result.ready).toBe(false)
    expect(prewarm.warm).toHaveBeenCalledTimes(1)
    expect(prewarm.warm).toHaveBeenCalledWith(['https://x.test/anchor.png'], 'layout', { describeStyle: false })
  })

  it('never fetches a reference only the prewarm serves (a pre-keyed photo window)', async () => {
    const prewarm = fakePrewarm([], (url) => url.startsWith('https://photo-window.invalid/'))
    const result = await awaitPreparedReferences(prewarm, [{ url: 'https://photo-window.invalid/1', label: 'style' }], { describeStyle: true, allowanceMs: 1_000 })
    expect(result.ready).toBe(false)
    expect(prewarm.warm).not.toHaveBeenCalled()
  })

  it('does nothing without an allowance, a prewarm or a style example', async () => {
    const prewarm = fakePrewarm([new Promise<PreparedReference>(() => {})])
    expect(await awaitPreparedReferences(prewarm, [{ url: 'https://x.test/s.png', label: 'style' }], { describeStyle: true, allowanceMs: 0 })).toEqual({ waitedMs: 0, ready: false })
    expect(await awaitPreparedReferences(undefined, [{ url: 'https://x.test/s.png', label: 'style' }], { describeStyle: true, allowanceMs: 1_000 })).toEqual({ waitedMs: 0, ready: false })
    expect(await awaitPreparedReferences(prewarm, [{ url: 'https://x.test/logo.png', label: 'logo' }], { describeStyle: true, allowanceMs: 1_000 })).toEqual({ waitedMs: 0, ready: true })
    expect(prewarm.take).not.toHaveBeenCalled()
  })
})
