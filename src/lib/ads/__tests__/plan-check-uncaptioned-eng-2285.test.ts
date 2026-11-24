import { describe, expect, it } from 'vitest'

import { AD_VIDEO_TEMPLATES } from '../ad-templates'
import { checkAdPlan, PLAN_CHECK_UNCAPTIONED_BEATS, type PlanCheckIssue } from '../plan-check'
import { planAd, type AdBrief, type AdPlan } from '../plan-ad'

const FULL = {
  hook: 'Your mornings, sorted',
  problem: 'breakfast takes too long',
  offer: '20% off this week',
  cta: 'Shop now',
  person: 'A woman in her 30s',
}

function plan(brief: Partial<AdBrief>): AdPlan {
  const result = planAd({ template: 'storytime', product: 'Proof & Crumb sourdough loaf', goal: 'sales', durationSec: 15, ...brief })
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('image plan')
  return result.plan
}

const captionIssues = (result: AdPlan): PlanCheckIssue[] => (result.planCheck?.issues ?? []).filter((issue) => issue.check === 'captions' && !issue.fixed)

describe('plan check: beats with no caption (ENG-2285)', () => {
  it('warns on 2 or more uncaptioned beats in an ad that is mostly captioned, before any render', () => {
    expect(PLAN_CHECK_UNCAPTIONED_BEATS).toBe(2)
    const pov = plan({ template: 'pov', ...FULL })
    expect(captionIssues(pov)).toEqual([
      {
        check: 'captions',
        severity: 'warn',
        at: '0:02–0:09',
        problem: '2 beats show no caption (demo 0:02–0:05, proof 0:05–0:09), so check_ad may warn that parts of the ad do not work with the sound off.',
        fix: 'Pass shots with on-screen text, or pick a template with more on-screen text. Nobody speaks in this ad, so its captions carry it.',
      },
    ])
    expect(pov.notes.join(' ')).toContain('Plan check warn, captions (0:02–0:09): 2 beats show no caption')
    // A warning, not a fail: the plan still passes.
    expect(pov.planCheck?.pass).toBe(true)
  })

  it('stays quiet with 0 or 1 uncaptioned beat', () => {
    expect(captionIssues(plan({ ...FULL, claim: 'Baked fresh at 5am' }))).toEqual([])
    expect(captionIssues(plan({ template: 'texture', ...FULL }))).toEqual([])
  })

  it('names the beats and the missing brief fields when most of the ad has no caption', () => {
    const [issue] = captionIssues(plan({ template: 'motion' }))
    expect(issue.severity).toBe('fail')
    expect(issue.problem).toBe(
      'Captions show for 5 of 15 s. check_ad wants them for most of the video. No caption on: demo 0:03–0:07, proof 0:07–0:11, offer 0:11–0:13.',
    )
    expect(issue.fix).toBe('Give a problem and an offer in the brief: each one is a caption here. Nobody speaks in this ad, so its captions carry it.')
  })

  it('leaves Reels to their own caption rule', () => {
    for (const template of AD_VIDEO_TEMPLATES.filter((t) => t.id !== 'slideshow')) {
      const reel = plan({ mode: 'reel', template: template.id, durationSec: 16 })
      expect(captionIssues(reel).some((issue) => issue.problem.includes('beats show no caption')), template.id).toBe(false)
    }
  })

  it('counts beats after the spoken-line fix, so a spoken beat it captions is not counted', () => {
    const talking = plan({ template: 'talking-head' })
    expect(talking.planCheck?.issues.some((issue) => issue.fixed)).toBe(true)
    expect(captionIssues(talking)).toEqual([])
  })

  it('reads any plan, not only plan_ad’s', () => {
    const draft = plan({ template: 'pov', ...FULL })
    const blank = { ...draft, beats: draft.beats.map((beat, index) => (index === 0 ? beat : { ...beat, onScreen: undefined })) }
    const { planCheck } = checkAdPlan(blank)
    expect(planCheck.pass).toBe(false)
    expect(planCheck.issues.find((issue) => issue.check === 'captions')?.problem).toContain('No caption on: demo 0:02–0:05, proof 0:05–0:09, offer 0:09–0:13, cta 0:13–0:15.')
  })
})

describe('storytime with a bare brief (ENG-2223, merged into ENG-2285)', () => {
  it('asks for the missing fields before anything is quoted', () => {
    const bare = plan({})
    expect(bare.planCheck?.pass).toBe(false)
    const [issue] = captionIssues(bare)
    expect(issue.severity).toBe('fail')
    expect(issue.problem).toContain('No caption on: demo 0:03–0:06, problem 0:06–0:10, proof 0:10–0:13.')
    expect(issue.fix).toBe('Give a problem and a claim in the brief: each one is a caption here. Nobody speaks in this ad, so its captions carry it.')
    expect(bare.notes.join(' ')).toContain('Fix: Give a problem and a claim in the brief')
  })

  it('asks only for the claim once the rest of the brief is given', () => {
    const [issue] = captionIssues(plan(FULL))
    expect(issue.severity).toBe('warn')
    expect(issue.fix).toBe('Give a claim in the brief: it is a caption here. Nobody speaks in this ad, so its captions carry it.')
  })

  it('passes with no caption warning once the claim is given too', () => {
    const done = plan({ ...FULL, claim: 'Baked fresh at 5am' })
    expect(captionIssues(done)).toEqual([])
    expect(done.beats.filter((beat) => !beat.onScreen)).toHaveLength(1)
  })
})
