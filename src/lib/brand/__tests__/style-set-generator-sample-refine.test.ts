/**
 * ENG-1562 — refine in the sample provider: a version from notes repaints only the pinned slides,
 * becomes the one in use when it lands, can be restored away from, fails on a "fail" note, and
 * refuses what the engine refuses, in the engine's words.
 */
import { describe, expect, it } from 'vitest'
import { createSampleProvider, type SampleStore, type StoredSampleRound } from '../style-set-generator-sample'

function harness(startAt = 1_000_000) {
  let now = startAt
  let stored: StoredSampleRound | null = null
  const store: SampleStore = { read: () => stored, write: (round) => { stored = round } }
  const provider = createSampleProvider(store, { now: () => now })
  return { provider, advance: (seconds: number) => { now += seconds * 1000 } }
}

async function paintedRound() {
  const h = harness()
  const { id } = await h.provider.startRound({ kind: 'image_carousel', mode: 'make_it_mine', source: { referenceSetId: 'set-1' } })
  h.advance(3)
  await h.provider.approveReading(id, { keep: [], leaveOut: [] })
  h.advance(25)
  return { ...h, id }
}

const logoNote = { slide: 1, zone: 'logo' as const, point: { x: 0.14, y: 0.07 }, text: 'The logo is cut off at the top. Bring it down.' }
const photoNote = { slide: 2, zone: 'photo' as const, point: { x: 0.5, y: 0.6 }, text: 'Use a rainy highway.' }

describe('sample refine', () => {
  it('refuses notes while the round is still painting', async () => {
    const h = harness()
    const { id } = await h.provider.startRound({ kind: 'image_carousel', mode: 'make_it_mine', source: { referenceSetId: 'set-1' } })
    h.advance(3)
    await h.provider.approveReading(id, { keep: [], leaveOut: [] })
    h.advance(16)
    await expect(h.provider.refineVariation(id, 'C', { fromVersion: 1, notes: [logoNote] })).rejects.toThrow('Wait for the round to finish painting, then pin your notes.')
  })

  it('paints V2 behind V1, only on the pinned slides, then puts V2 in use with what changed', async () => {
    const { provider, advance, id } = await paintedRound()
    const started = await provider.refineVariation(id, 'C', { fromVersion: 1, notes: [logoNote, photoNote] })
    expect(started.status).toBe('running')
    const c = started.variations.find((v) => v.letter === 'C')!
    expect(c.currentVersion).toBe(1)
    expect(c.versions?.map((v) => [v.version, v.status, v.isCurrent, v.isLatest])).toEqual([[1, 'ready', true, false], [2, 'painting', false, true]])

    const painting = await provider.readVariationVersion(id, 'C', 2)
    expect(painting.slides.map((s) => s.url !== null)).toEqual([false, false, true, true])

    advance(8)
    const done = await provider.readRound(id)
    expect(done.status).toBe('ready')
    const c2 = done.variations.find((v) => v.letter === 'C')!
    expect(c2.currentVersion).toBe(2)
    expect(c2.version).toBe(2)
    expect(c2.slides[0].url).toBe('/style-sets/sample/c2-cover.jpg')
    expect(c2.slides[2].url).toBe('/style-sets/sample/c-text.jpg')
    const v2 = c2.versions![1]
    expect(v2.notes).toHaveLength(2)
    expect(v2.whatChanged).toBe('Repainted slides 1 and 2 to follow your 2 notes.')
    expect(v2.unaskedChanges).toEqual(['a photo of palm trees was added on slide 2'])
  })

  it('restores V1 for free and shows it again', async () => {
    const { provider, advance, id } = await paintedRound()
    await provider.refineVariation(id, 'C', { fromVersion: 1, notes: [logoNote] })
    await expect(provider.restoreVariation(id, 'C', 1)).rejects.toThrow('Wait for the new version to finish painting.')
    advance(5)
    advance(1)
    const restored = await provider.restoreVariation(id, 'C', 1)
    const c = restored.variations.find((v) => v.letter === 'C')!
    expect(c.currentVersion).toBe(1)
    expect(c.slides[0].url).toBe('/style-sets/sample/c-cover.jpg')
    expect(c.versions?.find((v) => v.version === 2)?.isLatest).toBe(true)
  })

  it('fails a version whose note says fail, and the failure does not count toward the cap', async () => {
    const { provider, advance, id } = await paintedRound()
    await provider.refineVariation(id, 'A', { fromVersion: 1, notes: [{ ...logoNote, text: 'fail please' }] })
    advance(6)
    const failed = (await provider.readRound(id)).variations.find((v) => v.letter === 'A')!
    expect(failed.currentVersion).toBe(1)
    expect(failed.versions?.[1]).toMatchObject({ version: 2, status: 'failed', error: 'The notes could not be turned into changes. Nothing was charged; try again.' })

    for (let i = 0; i < 3; i++) {
      await provider.refineVariation(id, 'A', { fromVersion: 1, notes: [logoNote] })
      advance(5)
    }
    await expect(provider.refineVariation(id, 'A', { fromVersion: 1, notes: [logoNote] })).rejects.toThrow('This set already has 3 versions from notes. Start a new round for more.')
  })

  it('refuses a note on a slide the version does not have', async () => {
    const { provider, id } = await paintedRound()
    await expect(provider.refineVariation(id, 'B', { fromVersion: 1, notes: [{ ...logoNote, slide: 9 }] })).rejects.toThrow('A note points at a slide this version does not have.')
  })
})
