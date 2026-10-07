/**
 * ENG-848 (A8) — a Graphic's first attempt paints two candidates at once and keeps the first whose
 * words pass. Everything else is the single-paint rule it replaces: the word check still decides, a
 * refusal still fails the Graphic (never another paint's "yes" after a "no"), and when neither
 * passes the redraw runs from the kept picture's misspellings as before.
 */
import { describe, expect, it } from 'vitest'
import { GraphicModerationError } from '@/lib/ai/generate-graphic-image'
import type { GraphicWordCheck } from '@/lib/content/graphic-word-check'
import { GRAPHIC_FIRST_PASS_CANDIDATES } from '@/lib/content/render-graphic'
import { raceFirstPassingPaint } from '@/lib/content/race-first-passing-paint'

type Attempt = { id: string; check: GraphicWordCheck }

const match = (id: string): Attempt => ({ id, check: { status: 'match', cutAtEdge: [] } })
const mismatch = (id: string, misspelled: string[] = ['Teh']): Attempt => ({
  id, check: { status: 'mismatch', misspelled, missing: [], unexpectedText: [], cutAtEdge: [] },
})
const unavailable = (id: string): Attempt => ({ id, check: { status: 'unavailable', reason: 'timeout' } })

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('raceFirstPassingPaint', () => {
  it('paints two candidates at once', async () => {
    expect(GRAPHIC_FIRST_PASS_CANDIDATES).toBe(2)
    const started: number[] = []
    const gates = [deferred<Attempt | null>(), deferred<Attempt | null>()]
    const race = raceFirstPassingPaint<Attempt>({
      candidates: 2,
      paint: (candidate) => { started.push(candidate); return gates[candidate - 1].promise },
    })
    await tick()
    // Both started before either answered.
    expect(started).toEqual([1, 2])
    gates[0].resolve(match('a'))
    gates[1].resolve(match('b'))
    expect((await race).kept.id).toBe('a')
  })

  it('keeps the FIRST candidate whose words pass, without waiting for the other — and tells the other it was abandoned', async () => {
    const slow = deferred<Attempt | null>()
    let secondAbandoned: (() => boolean) | undefined
    const race = raceFirstPassingPaint<Attempt>({
      candidates: 2,
      paint: async (candidate, abandoned) => {
        if (candidate === 1) return slow.promise
        secondAbandoned = abandoned
        return match('fast')
      },
    })
    const result = await race
    expect(result.kept.id).toBe('fast')
    expect(result.settled.map((outcome) => outcome.candidate)).toEqual([2])
    // The slow one is told, so it skips its OCR and word check when its paint returns.
    expect(secondAbandoned!()).toBe(true)
    // …and settling afterwards (even rejecting) changes nothing and is not an unhandled rejection.
    slow.reject(new Error('late provider error'))
    await tick()
  })

  it('a mismatch does not win: the other candidate still can', async () => {
    const second = deferred<Attempt | null>()
    const race = raceFirstPassingPaint<Attempt>({
      candidates: 2,
      paint: async (candidate) => (candidate === 1 ? mismatch('wrong') : second.promise),
    })
    await tick()
    second.resolve(match('right'))
    const result = await race
    expect(result.kept.id).toBe('right')
    expect(result.settled.map((outcome) => outcome.status)).toEqual(['painted', 'painted'])
  })

  it('both mismatch: the FIRST mismatch is kept, so the caller redraws from its misspellings as before', async () => {
    const second = deferred<Attempt | null>()
    const race = raceFirstPassingPaint<Attempt>({
      candidates: 2,
      paint: async (candidate) => (candidate === 1 ? mismatch('first', ['Teh']) : second.promise),
    })
    await tick()
    second.resolve(mismatch('second', ['Hte']))
    const result = await race
    expect(result.kept.id).toBe('first')
    expect(result.kept.check).toMatchObject({ status: 'mismatch', misspelled: ['Teh'] })
  })

  it('an unavailable check ships without a redraw (as a single paint did) — unless the other candidate passes', async () => {
    const onlyUnavailable = await raceFirstPassingPaint<Attempt>({
      candidates: 2,
      paint: async (candidate) => (candidate === 1 ? mismatch('wrong') : unavailable('unchecked')),
    })
    expect(onlyUnavailable.kept.id).toBe('unchecked')

    const second = deferred<Attempt | null>()
    const race = raceFirstPassingPaint<Attempt>({
      candidates: 2,
      paint: async (candidate) => (candidate === 1 ? unavailable('unchecked') : second.promise),
    })
    await tick()
    second.resolve(match('checked'))
    expect((await race).kept.id).toBe('checked')
  })

  it('a moderation refusal fails the Graphic as a refusal — the sibling is never kept (no provider-shopping, PR #898)', async () => {
    const sibling = deferred<Attempt | null>()
    const refusal = new GraphicModerationError('gpt-image-2.5-flare', 'Your request was rejected by the safety system')
    const race = raceFirstPassingPaint<Attempt>({
      candidates: 2,
      paint: async (candidate) => {
        if (candidate === 1) throw refusal
        return sibling.promise
      },
    })
    await expect(race).rejects.toBe(refusal)
    // The sibling finishing with a clean pass afterwards changes nothing.
    sibling.resolve(match('after-the-no'))
    await tick()
  })

  it('a refusal after a sibling already mismatched is still a refusal', async () => {
    const second = deferred<Attempt | null>()
    const race = raceFirstPassingPaint<Attempt>({
      candidates: 2,
      paint: async (candidate) => (candidate === 1 ? mismatch('wrong') : second.promise),
    })
    await tick()
    const refusal = new GraphicModerationError('gpt-image-2.5-flare', 'content policy')
    second.reject(refusal)
    await expect(race).rejects.toBe(refusal)
  })

  it('an availability failure of one candidate leaves the other to ship', async () => {
    const result = await raceFirstPassingPaint<Attempt>({
      candidates: 2,
      paint: async (candidate) => {
        if (candidate === 1) throw new Error('Selected image model gpt-image-2 failed: 502')
        return match('survivor')
      },
    })
    expect(result.kept.id).toBe('survivor')
    expect(result.settled.map((outcome) => outcome.status)).toEqual(['failed', 'painted'])
  })

  it('every candidate failing on availability throws the first failure, as a single paint threw', async () => {
    const first = new Error('first 502')
    const second = deferred<Attempt | null>()
    const race = raceFirstPassingPaint<Attempt>({
      candidates: 2,
      paint: async (candidate) => {
        if (candidate === 1) throw first
        return second.promise
      },
    })
    await tick()
    second.reject(new Error('second 503'))
    await expect(race).rejects.toBe(first)
  })
})
