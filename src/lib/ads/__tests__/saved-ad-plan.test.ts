import { describe, expect, it, vi } from 'vitest'
import { adPlanIdOf, captionsFromSavedPlan, loadAdPlan, type SavedAdPlan } from '@/lib/ads/saved-ad-plan'

const ID = '55555555-5555-4555-8555-555555555555'

function saved(over: Partial<SavedAdPlan> = {}): SavedAdPlan {
  return {
    id: ID,
    workspaceId: null,
    brief: { product: ' Cedar soap ', offer: 'A free tin this week.' },
    plan: {
      medium: 'video',
      prompt: 'p',
      beats: [
        { startSec: 0, endSec: 3, job: 'hook', onScreen: 'Look at this bar' },
        { startSec: 3, endSec: 6, job: 'demo', line: 'Spoken only.' },
        { startSec: 12, endSec: 15, job: 'cta', onScreen: 'Shop now' },
      ],
      captionStyle: 'headline',
      hookCaptionStyle: 'headline',
      captionAnchor: 'lower',
    } as never,
    prompts: { plan: 'p', enhanced: null },
    stills: null,
    ...over,
  }
}

describe('saved ad plans (ENG-2007 part 2)', () => {
  it('turns the kept plan into on-screen captions, styles and the end card text', () => {
    const out = captionsFromSavedPlan(saved())
    expect(out.beats.map((beat) => beat.text)).toEqual(['Look at this bar', 'Shop now'])
    expect(out.meta).toEqual({ captionStyle: 'headline', hookCaptionStyle: 'headline', placement: 'lower' })
    expect(out.endCard).toEqual({ product: 'Cedar soap', offer: 'A free tin this week.' })
  })

  it('a Reel has no end card text', () => {
    const reel = saved()
    reel.plan = { ...reel.plan, mode: 'reel' }
    expect(captionsFromSavedPlan(reel).endCard).toBeUndefined()
    // ...and no held end card at all, even with a brand logo.
    expect(captionsFromSavedPlan(reel).noEndCard).toBe(true)
    expect(captionsFromSavedPlan(saved()).noEndCard).toBeUndefined()
  })

  it('reads only this person\'s plan, and only a video plan', async () => {
    const eq = vi.fn()
    const row = { id: ID, client_workspace_id: null, plan: { brief: {}, plan: { prompt: 'p', beats: [] }, prompts: { plan: 'p' } } }
    const chain = {
      select: () => chain,
      eq: (col: string, value: string) => {
        eq(col, value)
        return chain
      },
      maybeSingle: async () => ({ data: row, error: null }),
    }
    const service = { from: () => chain } as never
    await expect(loadAdPlan(service, 'user-1', ID)).resolves.toMatchObject({ id: ID, prompts: { plan: 'p', enhanced: null } })
    expect(eq).toHaveBeenCalledWith('publisher_id', 'user-1')
    await expect(loadAdPlan(service, 'user-1', 'not-a-uuid')).resolves.toBeNull()
    row.plan = { brief: {}, plan: { prompt: 'p' } as never, prompts: { plan: 'p' } }
    await expect(loadAdPlan(service, 'user-1', ID)).resolves.toBeNull()
  })

  it('reads the plan id off a generation', () => {
    expect(adPlanIdOf({ adPlanId: ID })).toBe(ID)
    expect(adPlanIdOf({ adPlanId: 'x' })).toBeNull()
    expect(adPlanIdOf(null)).toBeNull()
  })
})
