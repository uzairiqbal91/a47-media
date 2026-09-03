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
      visualStyle: 'anime',
      aspectRatio: '16:9',
      preferredModel: 'seedance-2-0',
      qualityTier: '1080p',
    }
    expect(resolveVideoConfig(raw)).toEqual<VideoConfig>({
      voiceSlug: 'ali',
      visualStyle: 'anime',
      aspectRatio: '16:9',
      preferredModel: 'seedance-2-0',
      qualityTier: '1080p',
    })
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
    const r = resolveVideoConfig({ voiceSlug: 'aisha' })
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
    const loaded = resolveVideoConfig({ voiceSlug: 'ali', aspectRatio: '9:16', visualStyle: 'cinematic' })
    const afterAnEditElsewhere = { ...loaded, aspectRatio: '16:9' as const }

    const stored = serializeVideoConfig(afterAnEditElsewhere)

    expect(stored).toMatchObject({ voiceSlug: 'ali', aspectRatio: '16:9', visualStyle: 'cinematic' })
  })
})
