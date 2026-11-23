import { describe, expect, it, vi } from 'vitest'

import { adMusicFromVoice, AD_VOICE_MUSIC, brandAdMusic, parseAdMusic } from '@/lib/ads/ad-music'
import { AD_STYLES } from '@/lib/ads/ad-styles'
import { AD_TEMPLATES } from '@/lib/ads/ad-templates'
import { AD_MUSIC_MAX_CHARS, AD_MUSIC_ORIGINAL, adSoundLineIn, cleanAdMusic, planAd, type AdBrief } from '@/lib/ads/plan-ad'
import { loadPlanAdBrandMusic } from '@/lib/mcp/plan-ad-music'

vi.mock('@/lib/mcp/make-ad', () => ({ loadAdVoiceLook: vi.fn(async () => null) }))

const OLD_LINE = 'Soft instrumental background music that fits the ad'
const KETTLE = 'upbeat lo-fi beat, crisp snare, warm Rhodes keys, a little vinyl crackle, about 90 bpm'
const EVERFLASK = 'driving folk stomp, kick drum and hand claps, bright banjo, about 110 bpm'

function videoPlan(brief: Omit<AdBrief, 'product'> & { product?: string }) {
  const result = planAd({ product: 'Cold brew can', ...brief })
  if (!result.ok || result.plan.medium !== 'video') throw new Error(result.ok ? 'image plan' : result.error)
  return result.plan
}

describe('ad music (ENG-2210)', () => {
  it('gives two brands with different music two different sound lines', () => {
    const kettle = videoPlan({ template: 'motion', brandMusic: { line: KETTLE, source: 'brand' } })
    const everflask = videoPlan({ template: 'motion', brandMusic: { line: EVERFLASK, source: 'brand' } })
    expect(adSoundLineIn(kettle.prompt)).not.toBe(adSoundLineIn(everflask.prompt))
    expect(kettle.music).toEqual({ line: KETTLE, source: 'brand' })
    expect(kettle.prompt).toContain(`Background music: ${KETTLE}. ${AD_MUSIC_ORIGINAL}`)
  })

  it('uses the brief’s music word for word, over the brand’s', () => {
    const plan = videoPlan({ template: 'talking-head', music: EVERFLASK, brandMusic: { line: KETTLE, source: 'brand' } })
    expect(plan.music).toEqual({ line: EVERFLASK, source: 'brief' })
    expect(plan.prompt).toContain(`Background music: ${EVERFLASK}.`)
    expect(plan.prompt).not.toContain(KETTLE)
  })

  it('falls back to the style’s own music, and every style sounds different', () => {
    expect(new Set(AD_STYLES.map((style) => style.music)).size).toBe(AD_STYLES.length)
    const bold = videoPlan({ template: 'motion', style: 'bold-motion' })
    const studio = videoPlan({ template: 'motion', style: 'clean-studio' })
    expect(bold.music.source).toBe('style')
    expect(adSoundLineIn(bold.prompt)).not.toBe(adSoundLineIn(studio.prompt))
  })

  it('ends every music line with the original-composition sentence and never uses the old fixed line', () => {
    for (const template of AD_TEMPLATES.filter((item) => item.medium !== 'image')) {
      for (const mode of ['ad', 'reel'] as const) {
        const plan = videoPlan({ template: template.id, ...(mode === 'reel' ? { mode } : {}) })
        expect(adSoundLineIn(plan.prompt), `${template.id} ${mode}`).toMatch(new RegExp(`${AD_MUSIC_ORIGINAL.replace(/\./g, '\\.')}$`))
        expect(plan.prompt, template.id).not.toContain(OLD_LINE)
      }
    }
  })

  it('keeps every default music line to a mood: no instruments and no tempo (ENG-2291)', () => {
    const defaults = [...AD_STYLES.map((style) => style.music), ...AD_VOICE_MUSIC.map((entry) => entry.music)]
    for (const line of defaults) {
      expect(line).toMatch(/^[a-z]+, [a-z-]+ instrumental music$/)
      expect(line).not.toMatch(/\d|\b(bpm|piano|guitar|synth|drums?|percussion|strings|marimba|banjo|bass|beat)\b/i)
    }
  })

  it('cleans a music line so it cannot break the prompt', () => {
    expect(cleanAdMusic('  "Lo-fi" beat (chill) @Image 2, 0-3s build.  ')).toBe('lo-fi beat chill Image 2, build')
    expect(cleanAdMusic('x '.repeat(300)).length).toBeLessThanOrEqual(AD_MUSIC_MAX_CHARS)
    expect(cleanAdMusic('   ')).toBe('')
    // Every double-quote style the enhancer's locks treat as speech, and invisible format characters.
    expect(cleanAdMusic('„Lo-fi‟ «chill» ‹beat› pi\u200Bano\u00AD')).toBe('lo-fi chill beat piano')
    // A blank brief music falls through to the style.
    expect(videoPlan({ template: 'motion', music: '  ' }).music.source).toBe('style')
  })
})

describe('brand music (ENG-2227)', () => {
  it('picks music that fits the brand voice’s tone', () => {
    expect(adMusicFromVoice('Playful, cheeky and a bit silly')).toBe('playful, bouncy instrumental music')
    expect(adMusicFromVoice('Warm, friendly, like a neighbour')).toBe('warm, friendly instrumental music')
    expect(adMusicFromVoice('Elegant and refined')).toBe('slow, elegant instrumental music')
    expect(adMusicFromVoice('Calm, never loud or hype')).toContain('calm')
    expect(adMusicFromVoice('Plain facts, short sentences')).toBeNull()
    expect(adMusicFromVoice(null)).toBeNull()
    expect(new Set(AD_VOICE_MUSIC.map((entry) => entry.music)).size).toBe(AD_VOICE_MUSIC.length)
  })

  it('prefers the saved line, then the brand voice', () => {
    expect(brandAdMusic(KETTLE, 'Playful')).toEqual({ line: KETTLE, source: 'brand' })
    expect(brandAdMusic(null, 'Playful')).toMatchObject({ source: 'brand voice' })
    expect(brandAdMusic('', '')).toBeUndefined()
    const plan = videoPlan({ template: 'motion', brandMusic: brandAdMusic(null, 'Playful and fun') })
    expect(plan.music.source).toBe('brand voice')
    expect(plan.prompt).toContain('Background music: playful, bouncy instrumental music.')
  })

  it('refuses a saved line that is not text or is too long', () => {
    expect(parseAdMusic('  "warm" acoustic guitar ')).toBe('warm acoustic guitar')
    expect(parseAdMusic('')).toBeNull()
    expect(parseAdMusic(null)).toBeNull()
    expect(() => parseAdMusic(5)).toThrow('ad_music must be text or null')
    expect(() => parseAdMusic('a'.repeat(AD_MUSIC_MAX_CHARS + 1))).toThrow(`${AD_MUSIC_MAX_CHARS} characters`)
    // Text that cleans to nothing is refused, never saved as a clear.
    expect(parseAdMusic('   ')).toBeNull()
    expect(() => parseAdMusic('@@ ""')).toThrow('Describe the music in words')
  })

  it('reads the brand workspace only for its owner or staff', async () => {
    const service = {} as never
    const loadSaved = vi.fn(async () => KETTLE)
    const owner = vi.fn(async () => ({ ok: true, via: 'owner' })) as never
    const stranger = vi.fn(async () => ({ ok: false })) as never
    expect(await loadPlanAdBrandMusic(service, 'pub', 'ws-1', { resolveActor: owner, loadSaved })).toEqual({ line: KETTLE, source: 'brand' })
    expect(await loadPlanAdBrandMusic(service, 'pub', 'ws-1', { resolveActor: stranger, loadSaved })).toBeUndefined()
    expect(loadSaved).toHaveBeenCalledTimes(1)
    expect(await loadPlanAdBrandMusic(service, 'pub', undefined, { resolveActor: owner, loadSaved })).toBeUndefined()
    const fromVoice = await loadPlanAdBrandMusic(service, 'pub', 'ws-2', {
      resolveActor: owner,
      loadSaved: async () => null,
      loadSound: async () => 'Rugged and outdoorsy',
    })
    expect(fromVoice).toMatchObject({ source: 'brand voice' })
    expect(fromVoice?.line).toBe('rugged, upbeat instrumental music')
  })
})
