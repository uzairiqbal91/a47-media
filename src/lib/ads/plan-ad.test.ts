import { describe, expect, it } from 'vitest'
import { AD_AUDIENCES, AD_CATEGORIES, AD_FORMAT_IDS, AD_PRODUCT_NEEDS, AD_TEMPLATES, findAdTemplate } from '@/lib/ads/ad-templates'
import { AD_STYLES, findAdStyle } from '@/lib/ads/ad-styles'
import { AD_GOALS, AD_HOOK_PATTERN_IDS, AD_HOOK_PATTERNS, findAdHookPattern } from '@/lib/ads/ad-hooks'
import { AD_CAPTION_LOOK_RULE, AD_CAPTION_SAFE_AREA, AD_CLAIM_RULE, AD_SOUND_SPOKEN, AD_SOUND_WORDLESS, listAdLibrary, planAd } from '@/lib/ads/plan-ad'

describe('ad template library', () => {
  it('has one template per ENG-1829 format, in the same order', () => {
    expect(AD_TEMPLATES.map((template) => template.id)).toEqual([...AD_FORMAT_IDS])
  })

  it('times every template as one unbroken 15 second cut with a hook first and a cta last', () => {
    for (const template of AD_TEMPLATES) {
      expect(template.beats[0]).toMatchObject({ startSec: 0, job: 'hook' })
      expect(template.beats.at(-1)).toMatchObject({ endSec: 15, job: 'cta' })
      for (let i = 1; i < template.beats.length; i += 1) {
        expect(template.beats[i].startSec).toBe(template.beats[i - 1].endSec)
      }
      expect(template.beats.some((beat) => beat.job === 'offer' || beat.line?.includes('{offer}'))).toBe(true)
    }
  })

  // Rules from 02_Research/Ad-Formats_Research_v1_2026-11-03.md.
  it('puts the product, or the result it promises, on screen inside the first 3 seconds', () => {
    for (const template of AD_TEMPLATES) {
      const early = template.beats.filter((beat) => beat.startSec < 3)
      const showsProduct = early.some((beat) => beat.action.includes('{product}'))
      const showsResult = template.id === 'before-and-after' && /result/i.test(early[0].action)
      expect(showsProduct || showsResult, template.id).toBe(true)
    }
  })

  it('captions the hook from frame 0 and closes on the product', () => {
    for (const template of AD_TEMPLATES) {
      expect(template.beats[0].onScreen, template.id).toBeTruthy()
      expect(template.beats.at(-1)?.action, template.id).toMatch(/product/i)
    }
  })

  it('marks a cut-down of hook, a product beat and the cta in every template', () => {
    for (const template of AD_TEMPLATES) {
      const jobs = template.beats.filter((beat) => beat.cutdown).map((beat) => beat.job)
      expect(jobs[0], template.id).toBe('hook')
      expect(jobs.at(-1), template.id).toBe('cta')
      expect(jobs.length, template.id).toBeGreaterThanOrEqual(3)
    }
  })

  it('cites evidence for every template and a source for every style', () => {
    for (const template of AD_TEMPLATES) expect(template.evidence.length, template.id).toBeGreaterThan(10)
    for (const style of AD_STYLES) expect(style.source.length, style.id).toBeGreaterThan(10)
    expect(AD_STYLES.map((style) => style.source).join(' ')).not.toContain('from ENG-1828')
    // Ken's 3 Nov pull is cited by date and marked as titles only, never as a watched ad.
    for (const id of ['desk-flatlay', 'matched-cut']) {
      expect(findAdStyle(id)?.source, id).toContain('ENG-1828 pull (3 Nov 2026, titles only, not watched)')
    }
    expect(findAdStyle('green-screen')?.source).toMatch(/^House look/)
    for (const id of ['texture', 'unboxing', 'pov']) expect(findAdTemplate(id)?.evidence, id).toContain('ENG-1828 pull (3 Nov 2026')
  })

  it('only points at styles that exist', () => {
    for (const template of AD_TEMPLATES) {
      for (const styleId of template.styles) expect(findAdStyle(styleId)).not.toBeNull()
    }
  })

  it('finds templates and styles by id or name', () => {
    expect(findAdTemplate('Before and after')?.id).toBe('before-and-after')
    expect(findAdTemplate('talking_head')?.id).toBe('talking-head')
    expect(findAdStyle('Phone UGC')?.id).toBe('phone-ugc')
    expect(findAdTemplate('carousel')).toBeNull()
  })

  it('has the nine picked hook patterns, H9 marked as guidance only', () => {
    expect(AD_HOOK_PATTERNS.map((pattern) => pattern.id)).toEqual([...AD_HOOK_PATTERN_IDS])
    expect(AD_HOOK_PATTERNS.filter((pattern) => pattern.evidence === 'guidance').map((pattern) => pattern.id)).toEqual(['H9'])
    for (const pattern of AD_HOOK_PATTERNS) {
      expect(pattern.hook.action, pattern.id).toContain('{product}')
      expect(pattern.hook.onScreen, pattern.id).toBeTruthy()
      expect(pattern.emotion.length, pattern.id).toBeGreaterThan(0)
      for (const n of pattern.seeAlso) expect(n >= 1 && n <= 50, `${pattern.id} ${n}`).toBe(true)
      for (const id of pattern.pairsWith) expect(findAdTemplate(id), `${pattern.id} ${id}`).not.toBeNull()
    }
    expect(findAdHookPattern('offer first')?.id).toBe('H2')
    expect(findAdHookPattern('Product in hand, mid-sentence')?.id).toBe('H4')
  })

  it('tags every template and style from tag set A', () => {
    for (const template of AD_TEMPLATES) {
      expect(template.tags.category.length, template.id).toBeGreaterThan(0)
      expect(template.tags.audience.length, template.id).toBeGreaterThan(0)
      expect(template.tags.needs.length, template.id).toBeGreaterThan(0)
      for (const value of template.tags.category) expect(AD_CATEGORIES).toContain(value)
      for (const value of template.tags.audience) expect(AD_AUDIENCES).toContain(value)
      for (const value of template.tags.needs) expect(AD_PRODUCT_NEEDS).toContain(value)
    }
    for (const style of AD_STYLES) {
      expect(style.category.length, style.id).toBeGreaterThan(0)
      for (const value of style.category) expect(AD_CATEGORIES).toContain(value)
    }
  })

  it('filters the library by tag, with any entries always fitting a category', () => {
    const skincare = listAdLibrary({ category: 'skincare-beauty' })
    const ids = skincare.templates.map((template) => template.id)
    expect(ids).toContain('before-and-after')
    expect(ids).toContain('talking-head')
    expect(ids).not.toContain('reveal')
    expect(skincare.styles.map((style) => style.id)).not.toContain('bold-motion')
    expect(skincare.filter).toEqual({ category: 'skincare-beauty' })
    expect(listAdLibrary({ needs: 'show-texture' }).templates.map((template) => template.id)).toEqual(['texture'])
    expect(listAdLibrary({ audience: 'warm' }).templates.map((template) => template.id)).toEqual(['presenter', 'motion', 'reveal'])
    expect(listAdLibrary({ category: 'any' }).templates).toHaveLength(AD_TEMPLATES.length)
  })

  it('gives every hook pattern a goal and filters the library by goal', () => {
    for (const pattern of AD_HOOK_PATTERNS) {
      expect(pattern.goals.length, pattern.id).toBeGreaterThan(0)
      for (const goal of pattern.goals) expect(AD_GOALS).toContain(goal)
    }
    const awareness = listAdLibrary({ goal: 'awareness' })
    expect(awareness.hookPatterns.map((pattern) => pattern.id)).toEqual(['H1', 'H3', 'H6', 'H7', 'H8'])
    expect(awareness.templates.find((template) => template.id === 'talking-head')?.hookPatterns).toEqual([])
    expect(awareness.claimRule).toBe(AD_CLAIM_RULE)
    expect(awareness.captionLook).toBe(AD_CAPTION_LOOK_RULE)
  })

  it('lists every template and style', () => {
    const library = listAdLibrary()
    expect(library.templates).toHaveLength(AD_TEMPLATES.length)
    expect(library.styles).toHaveLength(AD_STYLES.length)
    expect(library.shape).toMatchObject({ ratio: '9:16', model: 'seedance-2-5' })
    expect(library.hookPatterns).toHaveLength(9)
    expect(library.templates.find((template) => template.id === 'pov')?.hookPatterns).toEqual(['H1'])
    expect(library.hookPatternEmotions).toContain('HubSpot-Viral-Marketing-Vault')
    expect(JSON.stringify(library)).not.toMatch(/seeAlso/)
  })
})

describe('planAd', () => {
  const brief = {
    template: 'talking-head',
    product: 'Dew Drop serum',
    problem: 'dry skin by noon',
    hook: 'My skin used to look like a cracker by lunch.',
    offer: '20% off this week',
    cta: 'Tap shop now.',
  }

  it('builds a 9:16 Seedance prompt with every beat and the spoken lines', () => {
    const result = planAd(brief)
    if (!result.ok) throw new Error(result.error)
    const { plan } = result
    expect(plan.template).toMatchObject({ id: 'talking-head', name: 'Talking head' })
    expect(plan.style.id).toBe('phone-ugc')
    expect(plan.startVideo).toEqual({ model: 'seedance-2-5', duration: 15, ratio: '9:16', resolution: '720p', generateAudio: true })
    expect(plan.prompt).toContain('Vertical 9:16, exactly 15 seconds. Talking head ad for Dew Drop serum.')
    expect(plan.prompt).toContain('0-3s:')
    expect(plan.prompt).toContain('They say: "My skin used to look like a cracker by lunch."')
    expect(plan.prompt).toContain('I was so done with dry skin by noon.')
    expect(plan.prompt).toContain('No subtitles or on-screen text.')
    expect(plan.prompt).not.toMatch(/\{\w+\}/)
    expect(plan.prompt.length).toBeLessThanOrEqual(5000)
    expect(plan.missing).toEqual(['person'])
  })

  it('returns the captions to burn in after, with the hook, offer and cta', () => {
    const result = planAd(brief)
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.captions.map((caption) => caption.text)).toEqual([
      'My skin used to look like a cracker by lunch.',
      '20% off this week',
      'Tap shop now.',
    ])
  })

  it('stretches the beats to a 20 second cut', () => {
    const result = planAd({ ...brief, durationSec: 20 })
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.durationSec).toBe(20)
    expect(result.plan.beats.at(-1)?.endSec).toBe(20)
    expect(result.plan.prompt).toContain('exactly 20 seconds')
  })

  it('keeps product-only templates wordless, with no person and no lines, but with natural sound', () => {
    const result = planAd({ template: 'motion', product: 'Cold brew can', offer: 'Free shipping' })
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.style.id).toBe('bold-motion')
    // ENG-1960: nothing adds sound after, so a sound-off clip ships silent.
    expect(result.plan.startVideo.generateAudio).toBe(true)
    expect(result.plan.prompt).toContain(AD_SOUND_WORDLESS)
    expect(result.plan.prompt).toContain('sound effect lands on the opening hook')
    expect(result.plan.prompt).not.toContain('Music is added after')
    expect(result.plan.prompt).toContain('No people.')
    expect(result.plan.prompt).not.toContain('They say')
    expect(result.plan.missing).toEqual(['hook', 'problem', 'cta'])
  })

  it('names the reference images in the order they are passed', () => {
    const result = planAd({ ...brief, personImage: true, productImage: true })
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.prompt).toContain('@Image 1 supplies the person’s face and clothes.')
    expect(result.plan.prompt).toContain('@Image 2 (Dew Drop serum) supplies the product.')
  })

  it('flags a missing offer, which the AI check would fail', () => {
    const result = planAd({ template: 'problem', product: 'Grip sneakers' })
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.missing).toContain('offer')
    expect(result.plan.prompt).not.toMatch(/They say: ""/)
  })

  it('joins the offer and the cta as two sentences, or drops the offer when there is none', () => {
    const joined = planAd({ ...brief, template: 'before-and-after' })
    if (!joined.ok) throw new Error(joined.error)
    expect(joined.plan.beats.at(-1)?.line).toBe('20% off this week. Tap shop now.')
    const noOffer = planAd({ ...brief, template: 'before-and-after', offer: undefined })
    if (!noOffer.ok) throw new Error(noOffer.error)
    expect(noOffer.plan.beats.at(-1)?.line).toBe('Tap shop now.')
  })

  it('starts every filled sentence with a capital and ends every spoken line', () => {
    const result = planAd({ template: 'versus', product: 'Grip Run sneakers', problem: 'heel blisters after 5k', offer: 'Try them for 30 days', cta: 'Get your pair.' })
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.prompt).toContain('They say: "This one? Heel blisters after 5k."')
    expect(result.plan.prompt).toContain('They say: "Try them for 30 days."')
  })

  it('makes a 6 second cut-down with the hook, a product beat and the offer with the cta', () => {
    const result = planAd({ ...brief, durationSec: 6 })
    if (!result.ok) throw new Error(result.error)
    const { plan } = result
    expect(plan.cutdown).toBe(true)
    expect(plan.beats.map((beat) => beat.job)).toEqual(['hook', 'demo', 'cta'])
    expect(plan.beats.at(-1)?.endSec).toBe(6)
    expect(plan.captions.at(-1)?.text).toBe('20% off this week. Tap shop now.')
    expect(plan.prompt).toContain('exactly 6 seconds')
  })

  it('puts the offer over the hook with H2, and never captions it twice', () => {
    for (const template of ['talking-head', 'before-and-after']) {
      const result = planAd({ ...brief, template, hookPattern: 'H2' })
      if (!result.ok) throw new Error(result.error)
      expect(result.plan.hookPattern).toEqual({ id: 'H2', name: 'Offer first' })
      expect(result.plan.captions[0]).toMatchObject({ startSec: 0, text: '20% off this week' })
      expect(result.plan.captions.filter((caption) => caption.text.includes('20% off'))).toHaveLength(1)
    }
  })

  it('falls back to the hook line when H2 has no offer', () => {
    const result = planAd({ ...brief, offer: undefined, hookPattern: 'H2' })
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.captions[0].text).toBe('My skin used to look like a cracker by lunch.')
    expect(result.plan.missing).toContain('offer')
  })

  it('keeps a presenter talking in a silent style', () => {
    const result = planAd({ ...brief, template: 'presenter', style: 'clean-studio' })
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.startVideo.generateAudio).toBe(true)
    expect(result.plan.prompt).toContain('They say: "One: it fixes dry skin by noon."')
  })

  it('turns sound and background music on for every template, spoken or not (ENG-1960)', () => {
    for (const template of AD_TEMPLATES) {
      const result = planAd({ ...brief, template: template.id })
      if (!result.ok) throw new Error(`${template.id}: ${result.error}`)
      expect(result.plan.startVideo.generateAudio, template.id).toBe(true)
      const spoken = result.plan.beats.some((beat) => beat.line)
      expect(result.plan.prompt, template.id).toContain(spoken ? AD_SOUND_SPOKEN : AD_SOUND_WORDLESS)
      // Andre, 9 Nov: every ad gets background music, never a "no music" instruction.
      expect(result.plan.prompt, template.id).toContain('background music')
      expect(result.plan.prompt, template.id).not.toMatch(/No background music|no music/i)
    }
  })

  it('returns the caption style and placement', () => {
    const ugc = planAd(brief)
    const studio = planAd({ ...brief, template: 'texture' })
    if (!ugc.ok || !studio.ok) throw new Error('plan failed')
    expect(ugc.plan.captionStyle).toBe('word-by-word')
    expect(studio.plan.captionStyle).toBe('headline')
    expect(ugc.plan.captionPlacement).toContain('bottom 35%')
  })

  it('does not double the pov prefix', () => {
    const result = planAd({ template: 'pov', product: 'Kettle & Co cold brew', hook: 'pov: you slept through the alarm', offer: 'Free shipping', cta: 'Order now.' })
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.captions[0].text).toBe('pov: you slept through the alarm')
  })

  it('swaps the opening for the hook pattern and keeps the template’s timing', () => {
    const result = planAd({ ...brief, hookPattern: 'h1' })
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.beats[0]).toMatchObject({ startSec: 0, endSec: 3, job: 'hook', onScreen: 'pov: My skin used to look like a cracker by lunch.' })
    expect(result.plan.beats[0].line).toBeUndefined()
    expect(result.plan.prompt).toContain('0-3s: Handheld, first person. A familiar moment: dry skin by noon. A hand reaches for Dew Drop serum before second 2.')
  })

  it('runs H4 word by word with the hook said, and only on templates with someone on camera', () => {
    const result = planAd({ ...brief, template: 'reaction', hookPattern: 'H4' })
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.hookCaptionStyle).toBe('word-by-word')
    expect(result.plan.beats[0].line).toBe('My skin used to look like a cracker by lunch.')
    expect(planAd({ ...brief, template: 'motion', hookPattern: 'H4' })).toEqual({
      ok: false,
      error: 'H4 Product in hand, mid-sentence needs someone talking to the camera. Motion has no one on camera.',
    })
  })

  it('keeps the style’s caption style for the hook when the pattern has none', () => {
    const result = planAd({ ...brief, hookPattern: 'H8' })
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.hookCaptionStyle).toBe('word-by-word')
    const headline = planAd({ ...brief, hookPattern: 'H5' })
    if (!headline.ok) throw new Error(headline.error)
    expect(headline.plan.hookCaptionStyle).toBe('headline')
    expect(headline.plan.captionStyle).toBe('word-by-word')
  })

  it('shows the product inside 3 seconds and captions frame 0 for every pattern on every template', () => {
    for (const pattern of AD_HOOK_PATTERNS) {
      for (const template of AD_TEMPLATES) {
        if (pattern.needsPerson && template.cast !== 'one person' && template.cast !== 'two people') continue
        for (const durationSec of [6, 15]) {
          const result = planAd({ ...brief, template: template.id, hookPattern: pattern.id, durationSec })
          if (!result.ok) throw new Error(`${pattern.id} ${template.id}: ${result.error}`)
          const opening = result.plan.prompt.match(/ 0-(\d+)s: (.*?)(?= \d+-\d+s:)/)
          expect(opening?.[2], `${pattern.id} ${template.id}`).toContain('Dew Drop serum')
          expect(result.plan.captions[0].startSec, `${pattern.id} ${template.id}`).toBe(0)
          expect(result.plan.prompt).not.toMatch(/\{\w+\}/)
        }
      }
    }
  })

  // The no-invented-claims rule (AD_CLAIM_RULE).
  it('states no claim, number, price, rating or review the brief did not give, in any plan', () => {
    const plain = { product: 'Dew Drop serum', problem: 'dry skin by noon', hook: 'My skin gave up by lunch.', offer: 'Free shipping', cta: 'Shop Dew Drop.' }
    const invented = /\d|%|\$|£|€|\bstars?\b|review|rated|rating|clinically|proven|guarantee|#1|\bbest\b|percent|doctor|dermatologist/i
    for (const pattern of [null, ...AD_HOOK_PATTERNS]) {
      for (const template of AD_TEMPLATES) {
        if (pattern?.needsPerson && template.cast !== 'one person' && template.cast !== 'two people') continue
        for (const goal of AD_GOALS) {
          for (const durationSec of [6, 15]) {
            const result = planAd({ ...plain, template: template.id, hookPattern: pattern?.id, goal, durationSec })
            if (!result.ok) throw new Error(result.error)
            const said = result.plan.beats.map((beat) => `${beat.line ?? ''} ${beat.onScreen ?? ''}`).join(' ')
            expect(said, `${pattern?.id ?? 'own hook'} ${template.id} ${goal}`).not.toMatch(invented)
            expect(result.plan.prompt).toMatch(/No (other )?claims, numbers, prices, ratings or reviews/)
          }
        }
      }
    }
  })

  it('tells Seedance not to add claims in a silent ad too', () => {
    const result = planAd({ template: 'motion', product: 'Cold brew can' })
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.prompt).toContain('No claims, numbers, prices, ratings or reviews anywhere in the video.')
    expect(result.plan.claimRule).toBe(AD_CLAIM_RULE)
  })

  it('captions a brief claim word for word with H5, and never makes one up without it', () => {
    const claim = 'Hydrates for 72 hours in a 2025 lab test of 30 people'
    const withClaim = planAd({ ...brief, template: 'motion', hookPattern: 'H5', claim })
    if (!withClaim.ok) throw new Error(withClaim.error)
    expect(withClaim.plan.captions[0].text).toBe(claim)
    const presenter = planAd({ ...brief, template: 'presenter', claim })
    if (!presenter.ok) throw new Error(presenter.error)
    expect(presenter.plan.prompt).toContain(`They say: "Two: ${claim}."`)
    const noClaim = planAd({ ...brief, template: 'motion', hookPattern: 'H5' })
    if (!noClaim.ok) throw new Error(noClaim.error)
    expect(noClaim.plan.captions[0].text).toBe(brief.hook)
    expect(noClaim.plan.missing).toContain('claim')
    const presenterNoClaim = planAd({ ...brief, template: 'presenter' })
    if (!presenterNoClaim.ok) throw new Error(presenterNoClaim.error)
    expect(presenterNoClaim.plan.prompt).toContain('They say: "Two: look at this."')
  })

  it('sets the default call to action from the goal, sales when there is none', () => {
    const { cta: _cta, ...noCta } = brief
    const ctas = AD_GOALS.map((goal) => {
      const result = planAd({ ...noCta, goal })
      if (!result.ok) throw new Error(result.error)
      expect(result.plan.goal).toBe(goal)
      return result.plan.captions.at(-1)?.text
    })
    expect(ctas).toEqual(['Learn more.', 'Shop now.', 'Sign up now.'])
    const fallback = planAd(noCta)
    if (!fallback.ok) throw new Error(fallback.error)
    expect(fallback.plan.goal).toBe('sales')
    expect(fallback.plan.missing).toContain('cta')
    const own = planAd({ ...brief, goal: 'leads' })
    if (!own.ok) throw new Error(own.error)
    expect(own.plan.captions.at(-1)?.text).toBe('Tap shop now.')
  })

  it('suggests hook patterns for the goal and notes one picked for another goal', () => {
    const sales = planAd({ ...brief, template: 'talking-head', goal: 'sales' })
    const awareness = planAd({ ...brief, template: 'pov', goal: 'awareness', hookPattern: 'H2' })
    if (!sales.ok || !awareness.ok) throw new Error('plan failed')
    expect(sales.plan.suggestedHookPatterns).toEqual(['H2', 'H4'])
    expect(sales.plan.notes).toEqual([])
    expect(awareness.plan.suggestedHookPatterns).toEqual(['H1'])
    expect(awareness.plan.notes).toEqual(['H2 Offer first suits sales ads; this one is for awareness.'])
  })

  it('names the brand’s reel style set as the caption look, passed through and not loaded', () => {
    const id = '3f2b6c1e-8d4a-4f7b-9c2e-1a5d7e9b0c34'
    const named = planAd({ ...brief, styleSetId: id })
    const fallback = planAd(brief)
    if (!named.ok || !fallback.ok) throw new Error('plan failed')
    expect(named.plan.captionLook).toEqual({ styleSetId: id, source: 'style set', note: `Captions take reel style set ${id}: its font, colours and layout.` })
    expect(fallback.plan.captionLook.styleSetId).toBeNull()
    expect(fallback.plan.captionLook.note).toContain('default reel look')
    expect(named.plan.prompt).toBe(fallback.plan.prompt)
  })

  it('places captions in REEL_SAFE_RECT, the reel renderer’s own box', () => {
    expect(AD_CAPTION_SAFE_AREA.top).toBeCloseTo(0.14, 2)
    expect(AD_CAPTION_SAFE_AREA.bottom).toBeCloseTo(0.35, 2)
    expect(AD_CAPTION_SAFE_AREA.side).toBeCloseTo(0.06, 2)
    const result = planAd(brief)
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.captionPlacement).toContain('REEL_SAFE_RECT')
    expect(result.plan.captionPlacement).toContain('top 14%, the bottom 35% and 6% each side')
  })

  it('refuses an unknown hook pattern', () => {
    expect(planAd({ ...brief, hookPattern: 'H10' })).toEqual({ ok: false, error: 'No hook pattern called "H10". Call list_ad_templates.' })
  })

  it('refuses an unknown template or style', () => {
    expect(planAd({ template: 'carousel', product: 'x' })).toEqual({ ok: false, error: 'No template called "carousel". Call list_ad_templates.' })
    expect(planAd({ template: 'reveal', style: 'vaporwave', product: 'x' })).toEqual({ ok: false, error: 'No style called "vaporwave". Call list_ad_templates.' })
  })

  it('plans every template in each of its styles without a placeholder left over', () => {
    for (const template of AD_TEMPLATES) {
      for (const style of template.styles) {
        const result = planAd({ ...brief, template: template.id, style })
        if (!result.ok) throw new Error(result.error)
        expect(result.plan.prompt).not.toMatch(/\{\w+\}/)
        expect(result.plan.prompt.length).toBeLessThanOrEqual(5000)
      }
    }
  })
})
