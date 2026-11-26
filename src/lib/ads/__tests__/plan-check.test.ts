/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'

import { checkAdLength } from '@/lib/ads/ad-review'
import { AD_VIDEO_TEMPLATES } from '@/lib/ads/ad-templates'
import { planAd, type AdBrief, type AdPlan } from '@/lib/ads/plan-ad'
import { captionPieces, checkAdPlan, planCheckNotes } from '@/lib/ads/plan-check'
import { stripEmoji, stripExclamations } from '@/lib/learning/lesson-check'
import { makeAd, type MakeAdDeps } from '@/lib/mcp/make-ad'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'

/** The 12 Nov production case: a talking head, spoken problem and demo, captions only on the hook and the end. */
const TALKING_HEAD: AdBrief = {
  template: 'talking-head',
  product: 'Cedar soap',
  problem: 'dry hands after washing',
  hook: 'Look at this bar.',
  offer: 'A free tin this week.',
  claim: 'Nothing but cedar and oil.',
  person: 'A person in a grey sweater',
}

function video(brief: AdBrief): AdPlan {
  const result = planAd(brief)
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('image plan')
  return result.plan
}

function coveredBy(captions: readonly { startSec: number; endSec: number }[], from: number, to: number): boolean {
  let at = from
  for (const caption of [...captions].sort((a, b) => a.startSec - b.startSec)) {
    if (caption.startSec > at) break
    at = Math.max(at, caption.endSec)
  }
  return at >= to
}

describe('the free plan check (ENG-2015 part 4)', () => {
  it('captions every spoken beat of a talking head: the production bug, fixed in the plan', () => {
    const plan = video(TALKING_HEAD)
    expect(plan.beats.filter((beat) => beat.line && !beat.onScreen)).toEqual([])
    expect(coveredBy(plan.captions, 0, 15)).toBe(true)
    expect(plan.captions.map((caption) => caption.text)).toEqual([
      'Nothing but cedar and oil.',
      'The problem is dry hands after washing.',
      'This is Cedar soap, and here’s how you use it.',
      'A free tin this week.',
      'Shop now.',
    ])
    expect(plan.planCheck).toEqual({
      pass: true,
      issues: [
        expect.objectContaining({ check: 'captions', severity: 'fail', at: '0:03–0:06', beat: 1, fixed: true }),
        expect.objectContaining({ check: 'captions', severity: 'fail', at: '0:06–0:10', beat: 2, fixed: true }),
        // ENG-2381: the claim captions the hook while the hook line is said. A warn, by design.
        expect.objectContaining({ check: 'caption_match', severity: 'warn', at: '0:00–0:03', beat: 0 }),
      ],
    })
    expect(plan.notes).toContain(
      'Plan check fixed, captions (0:03–0:06): The problem beat is spoken but shows no caption, so it does not work with the sound off. Its spoken line is now its caption.',
    )
  })

  it('leaves no spoken beat without a caption on any video template, length or brief', () => {
    for (const template of AD_VIDEO_TEMPLATES) {
      for (const durationSec of [6, 15, 20, 30]) {
        for (const brief of [TALKING_HEAD, { template: 'x', product: 'Cedar soap' }]) {
          const plan = video({ ...brief, template: template.id, durationSec })
          expect(plan.beats.filter((beat) => beat.line && !beat.onScreen), `${template.id} ${durationSec}`).toEqual([])
        }
      }
    }
  })

  it('changes only the beats, captions and notes: the prompt and the video arguments stay the same', () => {
    const { plan: before } = { plan: { ...video(TALKING_HEAD) } }
    const again = checkAdPlan(before, { offer: TALKING_HEAD.offer, claim: TALKING_HEAD.claim })
    expect(again.plan.prompt).toBe(before.prompt)
    expect(again.plan.startVideo).toEqual(before.startVideo)
    // Running it twice finds nothing left to fix.
    expect(again.planCheck).toEqual({ pass: true, issues: [expect.objectContaining({ check: 'caption_match', severity: 'warn', at: '0:00–0:03', beat: 0 })] })
  })

  it('splits a long spoken line into caption pieces of at most two lines, each up while it is said', () => {
    expect(captionPieces('I’ve used it every day since. This is the one I keep coming back to.')).toEqual([
      'I’ve used it every day since.',
      'This is the one I keep coming back to.',
    ])
    const long = 'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen'
    for (const piece of captionPieces(long)) expect(piece.length).toBeLessThanOrEqual(64)
    const plan = video({ ...TALKING_HEAD, durationSec: 30 })
    const proof = plan.beats.filter((beat) => beat.job === 'proof')
    expect(proof.map((beat) => beat.onScreen).join(' ')).not.toMatch(/I['’]ve used it|coming back/)
    expect(proof[0].startSec).toBe(17)
    expect(proof[proof.length - 1].endSec).toBe(22)
    for (let i = 1; i < plan.beats.length; i += 1) expect(plan.beats[i].startSec).toBe(plan.beats[i - 1].endSec)
  })

  it('passes a clean ad with no issues', () => {
    const plan = video({ template: 'reveal', product: 'Cedar soap', problem: 'dry hands', hook: 'Look at this bar.', offer: 'A free tin this week.', cta: 'Shop now' })
    expect(plan.planCheck).toEqual({ pass: true, issues: [] })
    expect(plan.notes.filter((note) => note.startsWith('Plan check'))).toEqual([])
  })

  it('reports, and does not change, captions on less than half the video', () => {
    const plan = video({ template: 'reveal', product: 'Cedar soap', hook: 'Look at this bar.', offer: 'A free tin this week.', cta: 'Shop now', claim: 'Nothing but cedar and oil.' })
    expect(plan.planCheck?.pass).toBe(false)
    expect(plan.planCheck?.issues).toEqual([
      expect.objectContaining({ check: 'captions', severity: 'fail', at: '0:03–0:11' }),
    ])
    expect(plan.planCheck?.issues[0].fixed).toBeUndefined()
  })

  it('fails no offer, and warns on a stand-in hook, an offer the brief did not give and passes the length of a 6 s cut-down (ENG-2289)', () => {
    const bare = video({ template: 'talking-head', product: 'Cedar soap' })
    const checks = bare.planCheck?.issues.filter((issue) => !issue.fixed).map((issue) => [issue.check, issue.severity])
    expect(checks).toContainEqual(['offer', 'fail'])
    expect(checks).toContainEqual(['hook', 'warn'])
    expect(bare.planCheck?.pass).toBe(false)

    // ENG-2381: with no offer the presenter no longer says "Three: .", so no beat says an offer at all.
    const presenter = video({ template: 'presenter', product: 'Cedar soap', hook: 'Look.' })
    expect(presenter.planCheck?.issues).toContainEqual(expect.objectContaining({ check: 'offer', severity: 'fail' }))
    expect(presenter.beats.map((beat) => beat.line).join(' ')).not.toMatch(/\b(?:One|Two|Three):\s*[.!?]*(?:\s|$)/)

    const cutdown = video({ ...TALKING_HEAD, durationSec: 6 })
    expect(cutdown.planCheck?.issues.find((issue) => issue.check === 'length')).toBeUndefined()
    for (const platform of ['tiktok', 'reels', 'shorts', 'meta_feed'] as const) expect(checkAdLength(6, platform).pass).toBe(true)
    expect(cutdown.planCheck?.issues.find((issue) => issue.check === 'offer')).toBeUndefined()
  })

  it('fails a plan with no hook, no call to action or a length out of range', () => {
    const plan = video(TALKING_HEAD)
    const broken: AdPlan = {
      ...plan,
      durationSec: 40,
      beats: plan.beats.map((beat) => (beat.job === 'hook' || beat.job === 'cta' ? { startSec: beat.startSec, endSec: beat.endSec, job: beat.job } : beat)),
    }
    const { planCheck } = checkAdPlan(broken, { offer: TALKING_HEAD.offer })
    expect(planCheck.pass).toBe(false)
    // Taking the hook and cta captions away also drops the captions under half the video.
    expect(planCheck.issues.filter((issue) => issue.severity === 'fail').map((issue) => issue.check)).toEqual(['captions', 'hook', 'length', 'cta'])
  })

  it('checks a Reel: hook text by 2 s, a promise by 5 s, a send line, a loop ending, nothing over 5 s', () => {
    const reel = video({ mode: 'reel', template: 'texture', product: 'Kettle & Co cold brew', hook: 'Cold brew, the slow way' })
    expect(reel.planCheck).toEqual({ pass: true, issues: [] })

    const broken: AdPlan = {
      ...reel,
      beats: [
        { startSec: 0, endSec: 2, job: 'hook' },
        { startSec: 2, endSec: 9, job: 'demo', onScreen: 'Look at it' },
        { startSec: 9, endSec: 15, job: 'payoff', onScreen: 'There it is' },
      ],
    }
    const { planCheck } = checkAdPlan(broken)
    // Only the hook fails. Promise, send, loop and pacing warn until a Reel test set proves them.
    expect(planCheck.pass).toBe(false)
    expect(planCheck.issues.map((issue) => [issue.check, issue.severity])).toEqual([
      ['hook', 'fail'],
      ['promise', 'warn'],
      ['send', 'warn'],
      ['loop', 'warn'],
      ['pacing', 'warn'],
      ['pacing', 'warn'],
    ])
    expect(checkAdPlan({ ...broken, beats: [{ ...broken.beats[0], onScreen: 'Wait for it' }, ...broken.beats.slice(1)] }).planCheck.pass).toBe(true)
    expect(planCheckNotes(planCheck)[0]).toBe('Plan check fail, hook (0:00–0:02): No on-screen text in the first 2 seconds. Fix: Give a hook line or a claim from the brief, or pick a hook pattern (H1–H9).')
  })

  it('with caption bans, never calls a spoken line fixed when the bans leave nothing of it', () => {
    const plan = video(TALKING_HEAD)
    const draft: AdPlan = {
      ...plan,
      beats: [
        { startSec: 0, endSec: 3, job: 'hook', line: 'Look at this bar.', onScreen: 'Nothing but cedar and oil.' },
        { startSec: 3, endSec: 10, job: 'demo', line: '😍🔥' },
        { startSec: 10, endSec: 13, job: 'offer', line: 'A free tin this week.', onScreen: 'A free tin this week.' },
        { startSec: 13, endSec: 15, job: 'cta', line: 'Shop now! 🔥' },
      ],
    }
    const clean = (text: string) => stripExclamations(stripEmoji(text).text).text.trim()
    const { plan: checked, planCheck } = checkAdPlan(draft, { offer: TALKING_HEAD.offer, claim: TALKING_HEAD.claim, cleanCaption: clean })
    expect(checked.captions.map((caption) => caption.text)).toEqual(['Nothing but cedar and oil.', 'A free tin this week.', 'Shop now.'])
    expect(checked.captions.every((caption) => caption.text.trim() !== '')).toBe(true)
    expect(planCheck.pass).toBe(false)
    expect(planCheck.issues).toEqual([
      expect.objectContaining({ check: 'captions', severity: 'fail', at: '0:03–0:10', beat: 1, fix: 'Give this beat a spoken line with words, or on-screen text in the brief.' }),
      expect.objectContaining({ check: 'captions', severity: 'fail', at: '0:13–0:15', beat: 3, fixed: true }),
      expect.objectContaining({ check: 'caption_match', severity: 'warn', at: '0:00–0:03', beat: 0 }),
    ])
    expect(planCheck.issues[0].fixed).toBeUndefined()
    // Without the bans the same line is captioned as it is (no lessons, no change).
    expect(checkAdPlan(draft, { offer: TALKING_HEAD.offer }).plan.captions.map((caption) => caption.text)).toContain('😍🔥')
  })

  it('planAd applies caption bans before the check, so the captions it checks are the ones the brand gets', () => {
    const brief: AdBrief = { ...TALKING_HEAD, claim: 'Nothing but cedar and oil! 🔥', offer: 'A free tin this week!' }
    const clean = (text: string) => stripExclamations(stripEmoji(text).text).text.trim()
    const result = planAd(brief, { cleanCaption: clean })
    if (!result.ok || result.plan.medium !== 'video') throw new Error('expected a video plan')
    expect(result.plan.captions.every((caption) => !/[!🔥]/u.test(caption.text))).toBe(true)
    expect(result.plan.beats.every((beat) => !beat.onScreen || !/[!🔥]/u.test(beat.onScreen))).toBe(true)
    // The prompt is the same with or without the bans.
    expect(result.plan.prompt).toBe(video(brief).prompt)
    expect(result.plan.planCheck?.pass).toBe(true)
  })

  it('H2 without a claim: the offer is shown over the hook, so its spoken beat is reported, not captioned twice', () => {
    const plan = video({ ...TALKING_HEAD, claim: undefined, hookPattern: 'H2' })
    expect(plan.captions.filter((caption) => caption.text.includes('A free tin this week.'))).toHaveLength(1)
    expect(plan.planCheck?.issues).toContainEqual(expect.objectContaining({ check: 'captions', severity: 'warn', at: '0:10–0:13' }))
    expect(plan.planCheck?.pass).toBe(true)
    // With a claim the hook shows the claim, so the offer is captioned where it is said.
    const claimed = video({ ...TALKING_HEAD, hookPattern: 'H2' })
    expect(claimed.captions.find((caption) => /free tin/i.test(caption.text))).toMatchObject({ startSec: 10, endSec: 13 })
  })

  it('skips image and slideshow plans', () => {
    const image = planAd({ template: 'image', product: 'Cedar soap' })
    const slideshow = planAd({ template: 'slideshow', product: 'Cedar soap' })
    if (!image.ok || !slideshow.ok) throw new Error('plan failed')
    expect(image.plan).not.toHaveProperty('planCheck')
    expect(slideshow.plan).not.toHaveProperty('planCheck')
  })
})

describe('make_ad gets the plan check’s fix', () => {
  it('burns a caption over every spoken second of its default talking head (H2, with the brand claim)', async () => {
    const startOne = vi.fn(async (_publisherId: string, input: McpVideoStartInput) => ({
      text: 'started',
      item: { id: 'gen-1', status: 'processing', model: input.model, duration: input.duration },
    }))
    const saveCaptions = vi.fn(async (_publisherId: string, _id: string, _beats: { role: string; startSec: number; endSec: number; text: string }[]) => {})
    const deps: MakeAdDeps = {
      readFacts: vi.fn(async () => ({
        ok: true as const,
        facts: { product: 'Cedar soap', imageUrl: 'https://www.allbirds.com/cedar.jpg', problem: 'dry hands after washing', hook: 'Look at this bar.', offer: 'A free tin this week.', person: 'A person in a grey sweater' },
      })),
      chooseBrand: async () => ({ ok: true as const, workspaceId: null, name: null }),
      loadBrand: vi.fn(async () => ({ styleSetId: null, colours: [], claim: TALKING_HEAD.claim })),
      startOne,
      saveCaptions,
      saveProductImage: vi.fn(async () => ({ ok: true as const, id: '22222222-2222-4222-8222-222222222222' })),
      // No written opening line, so the brand claim stays the hook (ENG-2287). Without this, a shell with
      // OPENROUTER_API_KEY makes a real model call, its line replaces the claim, and H2 shows the offer over the hook.
      writeHooks: vi.fn(async (request: { slots: unknown[] }) => ({ hooks: request.slots.map(() => null), benefits: request.slots.map(() => []) })),
    } as unknown as MakeAdDeps
    const quoted = await makeAd('publisher', { productUrl: 'https://shop.example/cedar-soap' }, deps)
    const cents = Number(/confirmedUsageCents: (\d+)/.exec(quoted.text ?? '')?.[1])
    const started = await makeAd('publisher', { productUrl: 'https://shop.example/cedar-soap', confirmedUsageCents: cents }, deps)
    expect(started.error).toBeUndefined()
    const beats = saveCaptions.mock.calls[0]?.[2] ?? []
    expect(beats.map((beat) => beat.role)).toEqual(['hook', 'problem', 'demo', 'offer', 'cta'])
    expect(coveredBy(beats, 0, 15)).toBe(true)
    // Before the plan check only the hook, offer and cta beats had captions (the 12 Nov production fail).
    expect(beats.find((beat) => beat.role === 'problem')).toMatchObject({ startSec: 3, endSec: 6, text: 'The problem is dry hands after washing.' })
  })
})
