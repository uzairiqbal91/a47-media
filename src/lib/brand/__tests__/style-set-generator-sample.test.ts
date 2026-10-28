/**
 * ENG-1544 — the sample provider plays a round from the clock: reading, approval, five sets that
 * fill in slide by slide, E failing and refunded, a retry, an adoption.
 */
import { describe, expect, it } from 'vitest'
import { createSampleProvider, type SampleStore, type StoredSampleRound } from '../style-set-generator-sample'

function harness(startAt = 1_000_000) {
  let now = startAt
  let stored: StoredSampleRound | null = null
  const store: SampleStore = { read: () => stored, write: (round) => { stored = round } }
  const provider = createSampleProvider(store, { now: () => now })
  return { provider, advance: (seconds: number) => { now += seconds * 1000 }, store }
}

describe('sample style set provider', () => {
  it('reads first, then waits for approval, without a charge', async () => {
    const { provider, advance } = harness()
    const started = await provider.startRound({ kind: 'image_carousel', mode: 'make_it_mine', source: { instagramPostUrl: 'https://instagram.com/p/x' } })
    expect(started.stage).toBe('reading')
    expect(started.reading).toBeNull()
    expect(started.variations.every((v) => v.chargeStatus === null)).toBe(true)
    advance(3)
    const read = await provider.readRound(started.id)
    expect(read.stage).toBe('awaiting_approval')
    expect(read.reading?.keep).toHaveLength(6)
    expect(read.reading?.leaveOut).toHaveLength(6)
    expect(read.reference?.origin).toBe('instagram_post')
  })

  it('paints A to D slide by slide after approval, and E fails refunded', async () => {
    const { provider, advance } = harness()
    const { id } = await provider.startRound({ kind: 'image_carousel', mode: 'make_it_mine', source: { referenceSetId: 'set-1' } })
    advance(3)
    const approved = await provider.approveReading(id, { keep: ['k1', 'k2'], leaveOut: ['l1'] })
    expect(approved.stage).toBe('painting')
    expect(approved.reading?.keep.filter((i) => i.checked).map((i) => i.id)).toEqual(['k1', 'k2'])
    expect(approved.variations.every((v) => v.chargeStatus === 'held')).toBe(true)

    advance(6)
    const t6 = await provider.readRound(id)
    const a6 = t6.variations.find((v) => v.letter === 'A')!
    expect(a6.status).toBe('painting')
    expect(a6.progress).toEqual({ done: 2, total: 4 })
    expect(a6.slides.map((s) => s.url !== null)).toEqual([true, true, false, false])
    expect(t6.eta?.secondsLeft).toBe(14)

    advance(5)
    const t11 = await provider.readRound(id)
    expect(t11.variations.find((v) => v.letter === 'A')?.status).toBe('ready')
    const e = t11.variations.find((v) => v.letter === 'E')!
    expect(e.status).toBe('failed')
    expect(e.chargeStatus).toBe('refunded')
    expect(e.slides.every((s) => s.url === null)).toBe(true)

    advance(10)
    const t21 = await provider.readRound(id)
    expect(t21.stage).toBe('done')
    expect(t21.status).toBe('ready')
    expect(t21.variations.filter((v) => v.status === 'ready')).toHaveLength(4)
  })

  it('retries E as version 2 and adopts a set', async () => {
    const { provider, advance } = harness()
    const { id } = await provider.startRound({ kind: 'image_carousel', mode: 'make_it_mine', source: { referenceSetId: 'set-1' } })
    advance(3)
    await provider.approveReading(id, { keep: [], leaveOut: [] })
    advance(21)
    const retried = await provider.retryVariation(id, 'E')
    const e0 = retried.variations.find((v) => v.letter === 'E')!
    expect(e0.version).toBe(2)
    expect(e0.status).toBe('painting')
    expect(retried.stage).toBe('painting')
    advance(14)
    const done = await provider.readRound(id)
    expect(done.variations.find((v) => v.letter === 'E')?.status).toBe('ready')
    expect(done.stage).toBe('done')

    // A finished round stays on the Styles tile until a set from it is saved.
    expect(await provider.activeRound()).toMatchObject({ id, stage: 'done', readyCount: 5 })
    const adopted = await provider.adoptVariation(id, 'C', { name: 'Clean Arc', useNow: true })
    expect(adopted.referenceSetId).toBe('sample-set-c')
    expect(await provider.activeRound()).toBeNull()
    const after = await provider.readRound(id)
    expect(after.variations.find((v) => v.letter === 'C')?.adoptedReferenceSetId).toBe('sample-set-c')
  })

  it('summarises a running round for the Styles tile', async () => {
    const { provider, advance } = harness()
    const { id } = await provider.startRound({ kind: 'image_carousel', mode: 'make_it_mine', source: { referenceSetId: 'set-1' } })
    expect((await provider.activeRound())?.stage).toBe('reading')
    advance(3)
    await provider.approveReading(id, { keep: [], leaveOut: [] })
    advance(12)
    const summary = await provider.activeRound()
    expect(summary).toMatchObject({ id, stage: 'painting', readyCount: 1, total: 5 })
    expect(summary?.eta?.secondsLeft).toBe(8)
  })

  it('refuses a round id it does not hold', async () => {
    const { provider } = harness()
    await expect(provider.readRound('nope')).rejects.toThrow(/not here/)
  })
})

describe('sample trends round (ENG-1565)', () => {
  it('has no example and no reading: it paints from the start', async () => {
    const { provider } = harness()
    const round = await provider.startRound({ kind: 'image_carousel', mode: 'trends', source: { trendFormatIds: ['stat-card'] } })
    expect(round.mode).toBe('trends')
    expect(round.reference).toBeNull()
    expect(round.reading).toBeNull()
    expect(round.approved).toBe(true)
    expect(['painting', 'done']).toContain(round.stage)
  })

  it('lists the library with five suggestions and a reason for each', async () => {
    const { provider } = harness()
    const library = await provider.listTrends()
    expect(library.formats).toHaveLength(11)
    expect(library.formats.every((format) => format.wireframeUrls.length === format.slides.length)).toBe(true)
    expect(library.suggested.formatIds).toHaveLength(5)
    expect(library.suggested.why['breaking-banner']).toBe('Your Breaking stories and sets')
  })
})
