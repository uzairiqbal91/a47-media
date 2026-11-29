import { describe, expect, it } from 'vitest'
import { AD_VIDEO_TEMPLATES, REEL_DEFAULT_LINES, adReelLines } from '../ad-templates'
import { listAdLibrary, planAd, type AdBrief } from '../plan-ad'

function video(brief: AdBrief) {
  const result = planAd(brief)
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('expected a video plan')
  return result.plan
}

/** The timed rows of a prompt: "0-2s: camera. action. direction." */
function rows(prompt: string): string[] {
  return prompt.match(/\d+-\d+s: .*?(?= \d+-\d+s: |$)/g) ?? []
}

const SKINCARE_WORDS = /\bdrops?\b|\bsmear|\bskin\b|worked in/i

describe('ENG-2072 fix 1: texture wording by category', () => {
  const food = { template: 'texture', product: 'Country sourdough loaf', category: 'food-drink' } as const

  it('a food texture ad says no drop, smear or skin', () => {
    for (const durationSec of [8, 15, 20]) {
      expect(video({ ...food, durationSec }).prompt).not.toMatch(SKINCARE_WORDS)
    }
  })

  it('a food texture Reel says no drop, smear or skin, with H6 or H3 or no pattern', () => {
    for (const hookPattern of [undefined, 'H6', 'H3']) {
      const plan = video({ ...food, mode: 'reel', durationSec: 18, ...(hookPattern ? { hookPattern } : {}) })
      expect(plan.prompt, hookPattern ?? 'no pattern').not.toMatch(SKINCARE_WORDS)
    }
    expect(video({ ...food, mode: 'reel', hookPattern: 'H6' }).prompt).toContain('poured, cut or pulled apart')
  })

  it('with no category the wording suits any product, and skincare keeps its drop', () => {
    expect(video({ template: 'texture', product: 'Trail Bottle', hookPattern: 'H6' }).prompt).not.toMatch(SKINCARE_WORDS)
    expect(video({ template: 'texture', product: 'Trail Bottle', category: 'any' }).prompt).not.toMatch(SKINCARE_WORDS)
    const skincare = video({ template: 'texture', product: 'Glow Serum', category: 'skincare-beauty', hookPattern: 'H6' }).prompt
    expect(skincare).toContain('a drop spreads')
    expect(skincare).toContain('Close-up on skin or the surface')
  })

  it('a category only rewords templates that have wording for it', () => {
    const plain = video({ template: 'motion', product: 'Cold brew can' }).prompt
    expect(video({ template: 'motion', product: 'Cold brew can', category: 'food-drink' }).prompt).toBe(plain)
  })

  it('unboxing no longer assumes a box', () => {
    expect(video({ template: 'unboxing', product: 'Sourdough loaf' }).prompt).not.toMatch(/\bbox\b|\blid\b/i)
  })
})

describe('ENG-2072 fix 2: a Reel repeats no action', () => {
  it('every beat before the loop shows a different shot, on every video template, 15 to 18 s', () => {
    for (const template of AD_VIDEO_TEMPLATES) {
      for (const category of [undefined, 'skincare-beauty', 'food-drink'] as const) {
        for (const durationSec of [15, 16, 17, 18]) {
          const plan = video({ template: template.id, product: 'Cold brew can', mode: 'reel', durationSec, ...(category ? { category } : {}) })
          const shots = rows(plan.prompt).slice(0, -1).map((row) => row.replace(/^\d+-\d+s: /, ''))
          expect(shots, `${template.id} ${durationSec}s`).toHaveLength(7)
          expect(new Set(shots).size, `${template.id} ${category ?? 'no category'} ${durationSec}s: ${shots.join(' | ')}`).toBe(7)
        }
      }
    }
  })

  it('holds with a hook pattern too', () => {
    for (const [template, hookPattern] of [['texture', 'H6'], ['pov', 'H1'], ['motion', 'H5'], ['unboxing', 'H8']] as const) {
      const plan = video({ template, product: 'Cold brew can', mode: 'reel', durationSec: 18, hookPattern })
      const actions = rows(plan.prompt).slice(0, -1).map((row) => row.replace(/^\d+-\d+s: [^.]+\. /, ''))
      expect(new Set(actions).size, `${template} ${hookPattern}`).toBe(7)
    }
  })

  it('every video template carries two Reel-only shots, or names its six Reel shots itself', () => {
    for (const template of AD_VIDEO_TEMPLATES) {
      if (template.reelMiddle) {
        expect(template.reelMiddle, template.id).toHaveLength(6)
        continue
      }
      expect(template.reelShots?.length ?? 0, template.id).toBeGreaterThanOrEqual(2)
      for (const worded of Object.values(template.byCategory ?? {})) {
        expect(worded.reelShots?.length ?? 0, `${template.id} by category`).toBeGreaterThanOrEqual(2)
      }
    }
  })
})

describe('ENG-2072 fix 3: list_ad_templates filters by cast', () => {
  const ids = (cast: 'none' | 'hands only' | 'one person') => listAdLibrary({ cast }).templates.map((template) => template.id)

  it('returns only the templates with that cast', () => {
    expect(ids('none')).toEqual(['motion', 'reveal', 'slideshow', 'image'])
    expect(ids('hands only')).toEqual(['unboxing', 'texture', 'routine', 'tutorial'])
    expect(ids('one person')).toEqual(['talking-head', 'reaction', 'before-and-after', 'presenter', 'versus', 'problem', 'pov', 'storytime'])
    for (const cast of ['none', 'hands only', 'one person'] as const) {
      expect(listAdLibrary({ cast }).templates.every((template) => template.cast === cast)).toBe(true)
    }
  })

  it('echoes the filter, combines with the others, and changes nothing when unset', () => {
    expect(listAdLibrary({ cast: 'none' }).filter).toEqual({ cast: 'none' })
    expect(listAdLibrary({ cast: 'hands only', category: 'food-drink' }).templates.map((template) => template.id)).toEqual(['texture', 'routine', 'tutorial'])
    expect(listAdLibrary().templates).toHaveLength(16)
    expect(listAdLibrary().filter).toBeUndefined()
  })
})

describe('ENG-2072 fix 4: Reel stand-in lines per template', () => {
  it('every video template has its own three lines, none shared', () => {
    const seen = new Set<string>()
    for (const template of AD_VIDEO_TEMPLATES) {
      const lines = adReelLines(template)
      expect(template.reelLines, template.id).toBeDefined()
      for (const line of [lines.promise, lines.rehook, lines.send]) {
        expect(Object.values(REEL_DEFAULT_LINES), template.id).not.toContain(line)
        expect(line, template.id).not.toMatch(/\d|%|\$/)
      }
      const key = `${lines.promise}|${lines.rehook}|${lines.send}`
      expect(seen.has(key), template.id).toBe(false)
      seen.add(key)
      expect(lines.send, template.id).toMatch(/^Send this to /)
    }
  })

  it('a Reel with no lines in the brief uses its template’s lines and lists them as missing', () => {
    const plan = video({ template: 'texture', product: 'Country sourdough loaf', mode: 'reel', hook: 'A slow overnight ferment.' })
    expect(plan.captions.map((caption) => caption.text)).toEqual([
      'A slow overnight ferment.',
      'Stay for the last second.',
      'Look closer.',
      'Send this to someone who finds this satisfying.',
    ])
    expect(plan.missing).toEqual(['problem', 'promise', 'rehook', 'send'])
    expect(video({ template: 'pov', product: 'Cold brew can', mode: 'reel' }).captions.at(-1)?.text).toBe('Send this to the friend who does this.')
  })

  it('the brief’s own lines still win', () => {
    const plan = video({ template: 'texture', product: 'Loaf', mode: 'reel', promise: 'Watch the crumb open', rehook: 'Now the butter', send: 'Send this to your bread friend' })
    expect(plan.captions.slice(1).map((caption) => caption.text)).toEqual(['Watch the crumb open', 'Now the butter', 'Send this to your bread friend'])
  })
})
