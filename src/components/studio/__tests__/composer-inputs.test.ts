/**
 * ENG-831 — the composer's input tabs (Text / Start & end / References) and what survives a switch
 * of tab or model: only what the new choice can take, never a clip on a picture-only model.
 */
import { describe, expect, it } from 'vitest'
import { GROK_IMAGINE_20, GROK_VIDEO_15, KLING_30, KLING_30_MOTION, SEEDANCE_25 } from '@/lib/studio/models'
import type { StudioAssetKind, StudioAssetView } from '@/lib/studio/types'
import { chipLabel, compatibleInputs, grokTokens, hasInputTabs, inputTab, referenceWords, sendableInputs, type ComposerDraft, type DraftInput } from '../Composer'

function asset(id: string, kind: StudioAssetKind): StudioAssetView {
  return { id, kind, source: 'upload', sourceUrl: null, linkTitle: null, url: '', thumbnailUrl: null, width: null, height: null, durationSeconds: kind === 'image' ? null : 5, bytes: null, mimeType: kind === 'audio' ? 'audio/wav' : kind === 'video' ? 'video/mp4' : 'image/png' }
}
const input = (id: string, kind: StudioAssetKind, role: DraftInput['role']): DraftInput => ({ asset: asset(id, kind), role })
const draft = (inputs: DraftInput[], tab?: ComposerDraft['tab']): ComposerDraft => ({
  mode: 'video',
  tab,
  modelId: 'seedance-2.5',
  catalogue: null,
  prompt: '',
  promptOriginal: null,
  enhanced: null,
  options: {},
  inputs,
})

describe('input tabs', () => {
  it('shows tabs on the models whose frames and references are separate modes', () => {
    expect(hasInputTabs(SEEDANCE_25)).toBe(true)
    expect(hasInputTabs(KLING_30)).toBe(true)
    expect(hasInputTabs(GROK_IMAGINE_20)).toBe(false)
  })

  it('follows the inputs until a tab is chosen', () => {
    expect(inputTab(draft([]))).toBe('text')
    expect(inputTab(draft([input('s', 'image', 'start')]))).toBe('frames')
    expect(inputTab(draft([input('r', 'video', 'reference')]))).toBe('references')
    expect(inputTab(draft([], 'frames'))).toBe('frames')
    expect(inputTab(draft([input('v', 'video', 'extend')]))).toBe('extend')
  })
})

describe('compatibleInputs', () => {
  const mixed = [input('i1', 'image', 'reference'), input('v1', 'video', 'reference'), input('a1', 'audio', 'reference')]

  it('keeps pictures, video and sound references on Seedance’s References tab', () => {
    expect(compatibleInputs(mixed, SEEDANCE_25, 'references').map((i) => i.asset.id)).toEqual(['i1', 'v1', 'a1'])
  })

  it('drops clips when switching to a model that only takes pictures', () => {
    expect(compatibleInputs(mixed, GROK_IMAGINE_20, null).map((i) => i.asset.id)).toEqual(['i1'])
  })

  it('keeps one Kling video clip of 3–10 s and up to four pictures beside it (ENG-833)', () => {
    expect(compatibleInputs(mixed, KLING_30, 'references').map((i) => i.asset.id)).toEqual(['i1', 'v1'])
    const pictures = ['p1', 'p2', 'p3', 'p4', 'p5'].map((id) => input(id, 'image', 'reference'))
    expect(compatibleInputs([...pictures, input('v1', 'video', 'reference')], KLING_30, 'references').map((i) => i.asset.id)).toEqual(['p1', 'p2', 'p3', 'p4', 'v1'])
    expect(compatibleInputs(pictures, KLING_30, 'references')).toHaveLength(5)
    // A 15 s clip is more than Kling takes: it goes, and the pictures keep the usual limit.
    const long = { asset: { ...asset('long', 'video'), durationSeconds: 15 }, role: 'reference' as const }
    expect(compatibleInputs([...pictures, long], KLING_30, 'references').map((i) => i.asset.id)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5'])
    expect(compatibleInputs([long], SEEDANCE_25, 'references')).toHaveLength(1)
    const justOver = { asset: { ...asset('over', 'video'), durationSeconds: 10.4 }, role: 'reference' as const }
    expect(compatibleInputs([justOver], KLING_30, 'references')).toEqual([])
  })

  it('keeps only the chosen tab’s inputs, and never a clip as a frame', () => {
    const frames = [input('s', 'image', 'start'), input('e', 'image', 'end'), input('r', 'image', 'reference')]
    expect(compatibleInputs(frames, SEEDANCE_25, 'frames').map((i) => i.asset.id)).toEqual(['s', 'e'])
    expect(compatibleInputs(frames, SEEDANCE_25, 'text')).toEqual([])
    // Kling takes an end picture too (ENG-833).
    expect(compatibleInputs(frames, KLING_30, 'frames').map((i) => i.asset.id)).toEqual(['s', 'e'])
    expect(compatibleInputs([input('v', 'video', 'start')], SEEDANCE_25, 'frames')).toEqual([])
  })

  it('keeps the video to edit and its reference pictures on the Edit tab, and nothing else (ENG-832)', () => {
    const mixed = [input('src', 'video', 'edit'), input('pic', 'image', 'reference'), input('clip', 'video', 'reference'), input('s', 'image', 'start')]
    expect(compatibleInputs(mixed, SEEDANCE_25, 'edit').map((i) => i.asset.id)).toEqual(['src', 'pic'])
    expect(compatibleInputs(mixed, SEEDANCE_25, 'extend').map((i) => i.asset.id)).toEqual(['pic'])
    expect(compatibleInputs(mixed, KLING_30, 'references').map((i) => i.asset.id)).toEqual(['pic', 'clip'])
    expect(compatibleInputs(mixed, GROK_IMAGINE_20, null).map((i) => i.asset.id)).toEqual(['pic'])
  })

  it('sends only what the tab shows, whatever else the draft still holds', () => {
    // "Use as start frame" while an edit video was loaded once left the video in the draft.
    const held = draft([input('src', 'video', 'edit'), input('s', 'image', 'start')], 'frames')
    expect(sendableInputs(held, SEEDANCE_25).map((i) => i.asset.id)).toEqual(['s'])
    expect(sendableInputs(held, GROK_IMAGINE_20).map((i) => i.asset.id)).toEqual(['src', 's'])
  })

  it('keeps each kind within the model’s limit, in order', () => {
    const videos = ['a', 'b', 'c', 'd'].map((id) => input(id, 'video', 'reference'))
    expect(compatibleInputs(videos, SEEDANCE_25, 'references').map((i) => i.asset.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('Grok Imagine Video in the composer (ENG-834)', () => {
  it('has tabs, and keeps pictures on References, never a video or sound clip', () => {
    expect(hasInputTabs(GROK_VIDEO_15)).toBe(true)
    const mixed = [input('i1', 'image', 'reference'), input('v1', 'video', 'reference'), input('a1', 'audio', 'reference')]
    expect(compatibleInputs(mixed, GROK_VIDEO_15, 'references').map((i) => i.asset.id)).toEqual(['i1'])
  })

  it('words the add box from the kinds with room, for every model’s mix', () => {
    expect(referenceWords(['image', 'video', 'audio']).label).toBe('Picture, clip or sound')
    expect(referenceWords(['image', 'video']).label).toBe('Picture or video clip')
    expect(referenceWords(['image', 'audio'])).toEqual({ label: 'Picture or sound', upload: 'a picture or a sound clip' })
    expect(referenceWords(['audio']).label).toBe('Sound clip')
    expect(referenceWords(['image']).label).toBe('Reference picture')
  })
})

describe('Motion Control in the composer (ENG-834)', () => {
  it('keeps the person and one 3–30 s video, never a reference picture or a second video', () => {
    const long = { asset: { ...asset('long', 'video'), durationSeconds: 45 }, role: 'reference' as const }
    const held = [input('p', 'image', 'start'), input('pic', 'image', 'reference'), input('v1', 'video', 'reference'), input('v2', 'video', 'reference'), long]
    expect(hasInputTabs(KLING_30_MOTION)).toBe(false)
    expect(compatibleInputs(held, KLING_30_MOTION, null).map((i) => i.asset.id)).toEqual(['p', 'v1'])
  })
})

describe('chipLabel (ENG-838)', () => {
  const none = new Map<string, string>()
  it('says what a clip is, never just "Reference"', () => {
    expect(chipLabel(input('v', 'video', 'reference'), KLING_30, none)).toBe('Video clip')
    // Seedance names its clips by tag; before a tag is given, the chip still says what it is.
    expect(chipLabel(input('a', 'audio', 'reference'), SEEDANCE_25, none)).toBe('Sound clip')
    expect(chipLabel(input('p', 'image', 'reference'), KLING_30, none)).toBe('Reference')
    expect(chipLabel(input('s', 'image', 'start'), KLING_30, none)).toBe('Start picture')
    expect(chipLabel(input('e', 'image', 'end'), KLING_30, none)).toBe('End picture')
  })

  it('keeps Seedance’s tags, a link’s site and Motion Control’s names first', () => {
    expect(chipLabel(input('v', 'video', 'reference'), SEEDANCE_25, new Map([['v', '@Video 1']]))).toBe('@Video 1')
    const link = { asset: { ...asset('l', 'image'), sourceUrl: 'https://www.amazon.com/dp/B0H8MVP8ZD' }, role: 'reference' as const }
    expect(chipLabel(link, KLING_30, none)).toMatch(/^From /)
    expect(chipLabel(input('m', 'video', 'reference'), KLING_30_MOTION, none)).toBe('Motion video')
    expect(chipLabel(input('s', 'image', 'start'), KLING_30_MOTION, none)).toBe('Person')
  })

  it('numbers Grok’s reference pictures by the name its prompts show (Picture 1 is sent as <IMAGE_0>)', () => {
    const link = { asset: { ...asset('l', 'image'), sourceUrl: 'https://www.amazon.com/dp/B0H8MVP8ZD' }, role: 'reference' as const }
    const tokens = grokTokens([input('p', 'image', 'reference'), link])
    expect(chipLabel(input('p', 'image', 'reference'), GROK_IMAGINE_20, tokens)).toBe('Picture 1')
    expect(chipLabel(link, GROK_IMAGINE_20, tokens)).toBe('Picture 2 · amazon.com')
  })
})
