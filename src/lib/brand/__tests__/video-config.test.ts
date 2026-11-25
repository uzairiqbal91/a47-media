import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  resolveVideoConfig,
  serializeVideoConfig,
  defaultVideoConfig,
  type VideoConfig,
} from '../video-config'
import { DEFAULT_ASPECT_RATIO } from '@/types/story-studio'

describe('resolveVideoConfig', () => {
  it('happy path: a fully-set config resolves every field verbatim', () => {
    const raw = {
      voiceSlug: 'ali',
      voiceSource: 'voice_samples',
      visualStyle: 'anime',
      aspectRatio: '16:9',
      preferredModel: 'seedance-2-0',
      qualityTier: '1080p',
      carouselEnding: 'last_point',
      carouselEndingLine: 'Baked fresh every morning',
    }
    expect(resolveVideoConfig(raw)).toEqual<VideoConfig>({
      voiceSource: 'voice_samples',
      voiceSlug: 'ali',
      visualStyle: 'anime',
      aspectRatio: '16:9',
      preferredModel: 'seedance-2-0',
      qualityTier: '1080p',
      carouselEnding: 'last_point',
      carouselEndingLine: 'Baked fresh every morning',
    })
  })

  it('ENG-2330 — the carousel ending survives every read-then-write of these settings; the follow card is never stored here', () => {
    expect(serializeVideoConfig(resolveVideoConfig({ carouselEnding: 'product', carouselEndingLine: 'Baked today' }))).toEqual({ carouselEnding: 'product', carouselEndingLine: 'Baked today' })
    expect(resolveVideoConfig({ carouselEnding: 'follow', carouselEndingLine: 'https://x.example' })).toEqual(defaultVideoConfig())
    expect(serializeVideoConfig(defaultVideoConfig())).toEqual({})
  })

  it('edge: empty object → native defaults, aspect 9:16, no style', () => {
    const r = resolveVideoConfig({})
    expect(r).toEqual(defaultVideoConfig())
    expect(r.aspectRatio).toBe(DEFAULT_ASPECT_RATIO)
    expect(r.visualStyle).toBeNull()
    expect(r.voiceSlug).toBeNull()
  })

  it('edge: null / undefined column → native defaults, never throws', () => {
    expect(resolveVideoConfig(null)).toEqual(defaultVideoConfig())
    expect(resolveVideoConfig(undefined)).toEqual(defaultVideoConfig())
  })

  it('edge: non-object (array / string / number) → native defaults', () => {
    expect(resolveVideoConfig([])).toEqual(defaultVideoConfig())
    expect(resolveVideoConfig('nope')).toEqual(defaultVideoConfig())
    expect(resolveVideoConfig(42)).toEqual(defaultVideoConfig())
  })

  it('edge: partially-set (only voice) → other fields fall back to defaults', () => {
    const r = resolveVideoConfig({ voiceSlug: 'aisha', voiceSource: 'voice_samples' })
    expect(r.voiceSlug).toBe('aisha')
    expect(r.aspectRatio).toBe(DEFAULT_ASPECT_RATIO)
    expect(r.visualStyle).toBeNull()
    expect(r.preferredModel).toBeNull()
    expect(r.qualityTier).toBeNull()
  })

  describe('malformed fields drop to default (log, do not throw)', () => {
    let warn: ReturnType<typeof vi.spyOn>
    beforeEach(() => {
      warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    })
    afterEach(() => warn.mockRestore())

    it('bad enum (visualStyle) → default null, logged', () => {
      const r = resolveVideoConfig({ visualStyle: 'vaporwave' })
      expect(r.visualStyle).toBeNull()
      expect(warn).toHaveBeenCalled()
    })

    it('bad aspectRatio → default 9:16, logged', () => {
      const r = resolveVideoConfig({ aspectRatio: '4:3' })
      expect(r.aspectRatio).toBe(DEFAULT_ASPECT_RATIO)
      expect(warn).toHaveBeenCalled()
    })

    it('bad voiceSlug (empty) → null; good sibling fields survive', () => {
      const r = resolveVideoConfig({
        voiceSlug: '',
        visualStyle: 'comic',
      })
      expect(r.voiceSlug).toBeNull()
      expect(r.visualStyle).toBe('comic')
    })

    it('bad qualityTier → null, logged', () => {
      const r = resolveVideoConfig({ qualityTier: '4k' })
      expect(r.qualityTier).toBeNull()
      expect(warn).toHaveBeenCalled()
    })

  })
})

describe('serializeVideoConfig', () => {
  it('omits null / native-default fields (minimal stored object)', () => {
    expect(serializeVideoConfig(defaultVideoConfig())).toEqual({})
  })

  it('stores only diverging fields; the vertical default aspect is omitted', () => {
    const out = serializeVideoConfig({
      voiceSlug: 'ali',
      visualStyle: 'anime',
      aspectRatio: DEFAULT_ASPECT_RATIO,
      preferredModel: null,
      qualityTier: '720p',
    })
    expect(out).toEqual({
      voiceSlug: 'ali',
      voiceSource: 'voice_samples',
      visualStyle: 'anime',
      qualityTier: '720p',
    })
    expect(out).not.toHaveProperty('aspectRatio')
    expect(out).not.toHaveProperty('preferredModel')
  })

  it('stores a non-default aspect ratio', () => {
    expect(serializeVideoConfig({ aspectRatio: '16:9' })).toEqual({ aspectRatio: '16:9' })
  })

  it('round-trips through resolve → serialize back to the same minimal shape', () => {
    const raw = { aspectRatio: '1:1', visualStyle: 'watercolor' }
    const resolved = resolveVideoConfig(raw)
    expect(serializeVideoConfig(resolved)).toEqual(raw)
  })
})

/**
 * ENG-481 PR 2 — the brand voice must survive a save made by a section that does not show it.
 *
 * `VideoConfigSection` no longer renders the narration voice (the brand-voice section owns it),
 * but the brand-kit write REPLACES `video_config` wholesale. So the section still has to carry
 * `voiceSlug` through load → state → save, or changing an aspect ratio would silently clear the
 * client's voice — the same trap that took `preferredModel` and `qualityTier` in PR 1.
 *
 * Asserted on the round trip rather than by driving the screen: the section's three controls are
 * Radix selects, which do not open under this test environment.
 */
describe('a field nothing on screen edits still survives the round trip', () => {
  it('keeps voiceSlug across resolve → serialize, alongside an edited sibling', () => {
    const loaded = resolveVideoConfig({ voiceSlug: 'ali', voiceSource: 'voice_samples', aspectRatio: '9:16', visualStyle: 'cinematic' })
    const afterAnEditElsewhere = { ...loaded, aspectRatio: '16:9' as const }

    const stored = serializeVideoConfig(afterAnEditElsewhere)

    expect(stored).toMatchObject({ voiceSlug: 'ali', voiceSource: 'voice_samples', aspectRatio: '16:9', visualStyle: 'cinematic' })
  })
})


/**
 * ENG-481 PR 2 round 2 — the voice picker offers `voice_samples` (53 previewable voices), while
 * every voice stored before it named `video_voices`. The stored slug alone cannot say which, and
 * the two catalogues are maintained by different code, so a future collision would silently move a
 * client onto a different voice.
 */
describe('which catalogue the stored voice came from', () => {
  it('drops an unlabelled retired catalogue voice without dropping its sibling settings', () => {
    expect(resolveVideoConfig({ voiceSlug: 'liam', visualStyle: 'anime' })).toMatchObject({
      voiceSlug: null,
      visualStyle: 'anime',
    })
  })

  it('reads back a voice chosen from the studio catalogue', () => {
    expect(resolveVideoConfig({ voiceSlug: 'aiden', voiceSource: 'voice_samples' })).toMatchObject({
      voiceSlug: 'aiden',
      voiceSource: 'voice_samples',
    })
  })

  it('drops a voice whose catalogue source is not active', () => {
    const config = resolveVideoConfig({ voiceSlug: 'liam', voiceSource: 'nonsense' })
    expect(config.voiceSlug).toBeNull()
  })

  it('ignores a source with no voice beside it, so a round trip is stable', () => {
    // serializeVideoConfig omits the source when there is no slug; if resolve kept it, the pair
    // would not round-trip and every caller comparing configs would see a phantom change.
    const resolved = resolveVideoConfig({ voiceSource: 'voice_samples' })
    expect(resolved.voiceSlug).toBeNull()
    expect(resolveVideoConfig(serializeVideoConfig(resolved))).toEqual(resolved)
  })

  it('stores only the active studio catalogue', () => {
    expect(serializeVideoConfig({ voiceSlug: 'aiden', voiceSource: 'voice_samples' }))
      .toEqual({ voiceSlug: 'aiden', voiceSource: 'voice_samples' })
    expect(serializeVideoConfig({ voiceSlug: 'liam', voiceSource: 'video_voices' as never }))
      .toEqual({ voiceSlug: 'liam', voiceSource: 'voice_samples' })
  })

  it('round-trips a studio voice through save and reload', () => {
    const chosen = resolveVideoConfig({ voiceSlug: 'cherry', voiceSource: 'voice_samples', aspectRatio: '16:9' })
    expect(resolveVideoConfig(serializeVideoConfig(chosen))).toEqual(chosen)
  })
})


/**
 * The trap this pair exists to avoid: the video settings screen holds the WHOLE config and its
 * save REPLACES `video_config` wholesale. Any field it fails to carry is silently cleared by
 * someone changing an unrelated setting — which is how `preferredModel` was lost once already.
 * `VideoConfigSection` never names `voiceSource`; it survives only because resolve→serialize
 * carries it. Asserted here, on that pair, because the picker it would break lives elsewhere.
 */
describe('an unrelated save must not clear the brand voice', () => {
  it('carries the voice and its catalogue through a change to the aspect ratio', () => {
    const loaded = resolveVideoConfig({ voiceSlug: 'cherry', voiceSource: 'voice_samples', visualStyle: 'anime' })

    // Exactly what the video screen does: change one field on the held object, send the whole thing.
    const saved = serializeVideoConfig({ ...loaded, aspectRatio: '16:9' })

    expect(saved).toMatchObject({ voiceSlug: 'cherry', voiceSource: 'voice_samples', aspectRatio: '16:9' })
    expect(resolveVideoConfig(saved).voiceSource).toBe('voice_samples')
  })
})
