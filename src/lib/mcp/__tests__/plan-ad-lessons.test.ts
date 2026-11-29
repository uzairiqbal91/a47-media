// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { planAd, type AdImagePlan, type AdPlan } from '@/lib/ads/plan-ad'
import type { WorkspaceLesson } from '@/lib/learning/types'
import type { AdGoodExample } from '@/lib/ads/ad-good-examples'
import {
  applyAdExamplesToPlan,
  applyAdLessonsToPlan,
  PLAN_AD_EXAMPLES_NOTE,
  PLAN_AD_LESSONS_NOTE,
  planWithAdLessons,
  withNoteBeforeLessons,
} from '../plan-ad-lessons'

const service = {} as SupabaseClient

function videoPlan(): AdPlan {
  const result = planAd({ template: 'motion', product: 'Cold brew can', offer: 'Free shipping!', cta: 'Grab yours now! 🔥', hook: 'Cold brew that hits different! ☕' })
  if (!result.ok || result.plan.medium !== 'video') throw new Error('expected a video plan')
  return result.plan
}

const lesson = (id: string, text: string, targets: WorkspaceLesson['targets'], bans: WorkspaceLesson['bans'] = []): WorkspaceLesson => ({
  id, text, targets, bans, realPhotosOnly: false, failureSignature: 'x', hitCount: 1,
})

const adLessons = [
  lesson('l-hook', 'Open on the product, not a face.', ['format']),
  lesson('l-emoji', 'No emoji and no exclamation marks in the captions.', ['caption'], [
    { field: 'caption', pattern: 'emoji' },
    { field: 'caption', pattern: 'exclamation_marks' },
  ]),
]

const owner = vi.fn(async () => ({ ok: true, via: 'owner' }) as never)
const loadOk = vi.fn(async () => ({ ok: true as const, lessons: adLessons }))

describe('applyAdLessonsToPlan', () => {
  it('lists the lessons in notes, removes banned emoji and exclamation marks from the captions, and returns the ids', () => {
    const plan = videoPlan()
    expect(plan.captions.some((c) => /[!🔥☕]/u.test(c.text))).toBe(true)
    const out = applyAdLessonsToPlan(plan, {
      texts: ['Open on the product, not a face.', 'No emoji and no exclamation marks in the captions.'],
      ids: ['l-hook', 'l-emoji'],
      bans: adLessons[1].bans,
    })
    expect(out.lessonIds).toEqual(['l-hook', 'l-emoji'])
    expect(out.notes).toContain(PLAN_AD_LESSONS_NOTE)
    expect(out.notes).toContain('- Open on the product, not a face.')
    expect(out.captions.every((c) => !/[!🔥☕]/u.test(c.text))).toBe(true)
    expect(out.beats.every((b) => !b.onScreen || !/[!🔥☕]/u.test(b.onScreen))).toBe(true)
    // The prompt is untouched: Enhance's quote still matches the plan.
    expect(out.prompt).toBe(plan.prompt)
  })

  it('re-plans with the bans applied before the plan check, so planCheck matches the captions it returns', () => {
    const plan = videoPlan()
    expect(plan.planCheck).toBeDefined()
    const replan = vi.fn((cleanCaption: (text: string) => string) => {
      const again = planAd({ template: 'motion', product: 'Cold brew can', offer: 'Free shipping!', cta: 'Grab yours now! 🔥', hook: 'Cold brew that hits different! ☕' }, { cleanCaption })
      return again.ok && again.plan.medium === 'video' ? again.plan : null
    })
    const out = applyAdLessonsToPlan(plan, { texts: [], ids: ['l-emoji'], bans: adLessons[1].bans }, replan)
    expect(replan).toHaveBeenCalledTimes(1)
    expect(replan.mock.calls[0][0]('Go! 🔥')).toBe('Go.')
    expect(out.captions.every((c) => c.text.trim() !== '' && !/[!🔥☕]/u.test(c.text))).toBe(true)
    expect(out.planCheck).toEqual(replan.mock.results[0].value?.planCheck)
    expect(out.notes).toContain('Removed from the captions, as this brand’s lessons ask: emoji, exclamation marks.')
    expect(out.prompt).toBe(plan.prompt)
  })

  it('falls back to cleaning the finished plan when it cannot be made again', () => {
    const plan = videoPlan()
    const out = applyAdLessonsToPlan(plan, { texts: [], ids: ['l-emoji'], bans: adLessons[1].bans }, () => null)
    expect(out.captions.every((c) => !/[!🔥☕]/u.test(c.text))).toBe(true)
    expect(out.lessonIds).toEqual(['l-emoji'])
  })

  it('passes replan through from planWithAdLessons', async () => {
    const plan = videoPlan()
    const replan = vi.fn(() => null)
    await planWithAdLessons(service, 'user-1', plan, 'ws-brand', { resolveActor: owner, loadLessons: loadOk, replan })
    expect(replan).toHaveBeenCalledTimes(1)
  })

  it('leaves a plan unchanged when there are no lessons', () => {
    const plan = videoPlan()
    expect(applyAdLessonsToPlan(plan, { texts: [], ids: [], bans: [] })).toBe(plan)
  })
})

describe('planWithAdLessons', () => {
  it('reads the brand’s AD lessons for an allowed workspace', async () => {
    const plan = videoPlan()
    const out = await planWithAdLessons(service, 'user-1', plan, 'ws-brand', { resolveActor: owner, loadLessons: loadOk })
    expect(owner).toHaveBeenCalledWith('ws-brand', 'user-1', service)
    expect(loadOk).toHaveBeenCalledWith(service, 'ws-brand')
    expect('lessonIds' in out && out.lessonIds).toEqual(['l-hook', 'l-emoji'])
  })

  it('reads the video-ad lessons (universal and ad-scope, loadAdLessons) by default', async () => {
    vi.resetModules()
    const loadAdLessons = vi.fn(async () => ({ ok: true as const, lessons: [] }))
    vi.doMock('@/lib/learning/lessons', async (orig) => ({ ...(await orig<object>()), loadAdLessons }))
    const { planWithAdLessons: fresh } = await import('../plan-ad-lessons')
    await fresh(service, 'user-1', videoPlan(), 'ws-brand', { resolveActor: owner, loadExamples: async () => [] })
    expect(loadAdLessons).toHaveBeenCalledWith(service, 'ws-brand')
    vi.doUnmock('@/lib/learning/lessons')
  })

  it('reads no brand lessons without a workspaceId or for a workspace the caller may not use; is unchanged when the read fails', async () => {
    const plan = videoPlan()
    // ENG-2100 — no brand: only the universal lessons (loadAdLessons(null) returns their bans only).
    const load = vi.fn(async (_client: SupabaseClient, _workspaceId: string | null) => ({ ok: true as const, lessons: [] }))
    expect(await planWithAdLessons(service, 'user-1', plan, undefined, { resolveActor: owner, loadLessons: load })).toBe(plan)
    const refused = vi.fn(async () => ({ ok: false, reason: 'not_found' }) as never)
    expect(await planWithAdLessons(service, 'user-1', plan, 'ws-other', { resolveActor: refused, loadLessons: load })).toBe(plan)
    const member = vi.fn(async () => ({ ok: true, via: 'member' }) as never)
    expect(await planWithAdLessons(service, 'user-1', plan, 'ws-other', { resolveActor: member, loadLessons: load })).toBe(plan)
    expect(load.mock.calls.map(([, id]) => id)).toEqual([null, null, null])
    const failed = vi.fn(async () => ({ ok: false as const, error: 'boom' }))
    expect(await planWithAdLessons(service, 'user-1', plan, 'ws-brand', { resolveActor: owner, loadLessons: failed })).toBe(plan)
    const thrown = vi.fn(async () => { throw new Error('network') })
    expect(await planWithAdLessons(service, 'user-1', plan, 'ws-brand', { resolveActor: owner, loadLessons: thrown })).toBe(plan)
  })

  it('reads nothing for an image or slideshow plan', async () => {
    const load = vi.fn(async () => ({ ok: true as const, lessons: adLessons }))
    const image = planAd({ template: 'image', product: 'Cold brew can', offer: 'Free shipping!' })
    const slideshow = planAd({ template: 'slideshow', product: 'Cold brew can', offer: 'Free shipping!' })
    if (!image.ok || !slideshow.ok) throw new Error('expected plans')
    expect((image.plan as AdImagePlan).medium).toBe('image')
    expect(await planWithAdLessons(service, 'user-1', image.plan, 'ws-brand', { resolveActor: owner, loadLessons: load })).toBe(image.plan)
    expect(await planWithAdLessons(service, 'user-1', slideshow.plan, 'ws-brand', { resolveActor: owner, loadLessons: load })).toBe(slideshow.plan)
    expect(load).not.toHaveBeenCalled()
  })
})

describe('good examples (ENG-2099)', () => {
  const example = (id: string, hook: string): AdGoodExample => ({
    id, videoId: `v-${id}`, template: 'motion', hook, comment: 'The pour sells it', reviewedAt: '2026-11-28T00:00:00.000Z',
  })
  const byBrand: Record<string, AdGoodExample[]> = {
    'ws-brand': [example('r-a', 'Your morning, poured cold')],
    'ws-other': [example('r-b', 'Sneakers that grip wet stone')],
  }
  const loadExamples = vi.fn(async (_client: SupabaseClient, workspaceId: string) => byBrand[workspaceId] ?? [])

  const staff = vi.fn(async () => ({ ok: true, via: 'staff' }) as never)

  it('lists the brand’s examples after its lessons, and returns their ids', async () => {
    const out = await planWithAdLessons(service, 'user-1', videoPlan(), 'ws-brand', { resolveActor: staff, loadLessons: loadOk, loadExamples })
    expect(loadExamples).toHaveBeenCalledWith(service, 'ws-brand')
    const notes = out.notes
    expect(notes.indexOf(PLAN_AD_LESSONS_NOTE)).toBeGreaterThan(-1)
    expect(notes.indexOf(PLAN_AD_EXAMPLES_NOTE)).toBeGreaterThan(notes.indexOf(PLAN_AD_LESSONS_NOTE))
    expect(notes.indexOf(PLAN_AD_EXAMPLES_NOTE)).toBeGreaterThan(notes.indexOf('- Open on the product, not a face.'))
    expect(notes).toContain('- motion template, hook: Your morning, poured cold. Reviewer: The pour sells it.')
    expect('exampleIds' in out && out.exampleIds).toEqual(['r-a'])
    expect('lessonIds' in out && out.lessonIds).toEqual(['l-hook', 'l-emoji'])
  })

  it('a brand owner who is not staff sees the examples without the staff reviewer’s words', async () => {
    const out = await planWithAdLessons(service, 'user-1', videoPlan(), 'ws-brand', { resolveActor: owner, loadLessons: loadOk, loadExamples })
    expect(out.notes).toContain('- motion template, hook: Your morning, poured cold.')
    expect(out.notes.join('\n')).not.toMatch(/Reviewer:|pour sells it/)
  })

  it('the brand’s caption bans apply to the example’s words', async () => {
    const loud = vi.fn(async () => [example('r-loud', 'Cold brew that hits different! ☕')])
    const out = await planWithAdLessons(service, 'user-1', videoPlan(), 'ws-brand', { resolveActor: staff, loadLessons: loadOk, loadExamples: loud })
    const line = out.notes.find((note) => note.startsWith('- motion template'))
    expect(line).toBe('- motion template, hook: Cold brew that hits different. Reviewer: The pour sells it.')
  })

  it('a note added afterwards goes before the lessons and examples', () => {
    const plan = applyAdExamplesToPlan(applyAdLessonsToPlan(videoPlan(), { texts: ['Open on the product.'], ids: ['l'], bans: [] }), [example('r-a', 'Hi')])
    const out = withNoteBeforeLessons(plan, 'PHOTO NOTE')
    expect(out.notes.indexOf('PHOTO NOTE')).toBe(out.notes.indexOf(PLAN_AD_LESSONS_NOTE) - 1)
    const bare = withNoteBeforeLessons(videoPlan(), 'PHOTO NOTE')
    expect(bare.notes.at(-1)).toBe('PHOTO NOTE')
  })

  it('no brand sees another brand’s examples', async () => {
    const a = await planWithAdLessons(service, 'user-1', videoPlan(), 'ws-brand', { resolveActor: owner, loadLessons: loadOk, loadExamples })
    const b = await planWithAdLessons(service, 'user-1', videoPlan(), 'ws-other', { resolveActor: owner, loadLessons: loadOk, loadExamples })
    expect(a.notes.join('\n')).not.toMatch(/Sneakers that grip/)
    expect(b.notes.join('\n')).not.toMatch(/morning, poured cold/)
    expect('exampleIds' in b && b.exampleIds).toEqual(['r-b'])
  })

  it('a brand with examples and no lessons still gets the examples; one with neither is unchanged', async () => {
    const plan = videoPlan()
    const none = vi.fn(async () => ({ ok: true as const, lessons: [] }))
    const out = await planWithAdLessons(service, 'user-1', plan, 'ws-brand', { resolveActor: owner, loadLessons: none, loadExamples })
    expect(out.notes).toContain(PLAN_AD_EXAMPLES_NOTE)
    expect(out.notes).not.toContain(PLAN_AD_LESSONS_NOTE)
    expect('lessonIds' in out).toBe(false)
    // An example never changes the captions.
    expect(out.captions).toEqual(plan.captions)
    expect(await planWithAdLessons(service, 'user-1', plan, 'ws-empty', { resolveActor: owner, loadLessons: none, loadExamples })).toBe(plan)
  })

  it('a failed lesson read keeps the examples, and a failed example read keeps the lessons', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failed = vi.fn(async () => ({ ok: false as const, error: 'boom' }))
    const out = await planWithAdLessons(service, 'user-1', videoPlan(), 'ws-brand', { resolveActor: owner, loadLessons: failed, loadExamples })
    expect('exampleIds' in out && out.exampleIds).toEqual(['r-a'])
    const thrown = vi.fn(async () => { throw new Error('network') })
    const kept = await planWithAdLessons(service, 'user-1', videoPlan(), 'ws-brand', { resolveActor: owner, loadLessons: loadOk, loadExamples: thrown })
    expect('lessonIds' in kept && kept.lessonIds).toEqual(['l-hook', 'l-emoji'])
    expect('exampleIds' in kept).toBe(false)
    log.mockRestore()
  })

  it('reads no examples without a workspace, for a workspace the caller may not use, or for an image plan', async () => {
    const load = vi.fn(async () => [example('r-x', 'x')])
    const none = vi.fn(async () => ({ ok: true as const, lessons: [] }))
    const plan = videoPlan()
    expect(await planWithAdLessons(service, 'user-1', plan, undefined, { resolveActor: owner, loadLessons: none, loadExamples: load })).toBe(plan)
    const member = vi.fn(async () => ({ ok: true, via: 'member' }) as never)
    expect(await planWithAdLessons(service, 'user-1', plan, 'ws-other', { resolveActor: member, loadLessons: none, loadExamples: load })).toBe(plan)
    const image = planAd({ template: 'image', product: 'Cold brew can', offer: 'Free shipping!' })
    if (!image.ok) throw new Error('expected a plan')
    expect(await planWithAdLessons(service, 'user-1', image.plan, 'ws-brand', { resolveActor: owner, loadLessons: loadOk, loadExamples: load })).toBe(image.plan)
    expect(load).not.toHaveBeenCalled()
  })
})
