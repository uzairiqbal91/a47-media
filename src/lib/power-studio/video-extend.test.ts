import { describe, expect, it } from 'vitest'
import { calculateSeedance25ReservationCredits } from '@/lib/ai/seedance-2-5-pricing'
import { normalizeVideoSubmission } from '@/lib/ai/normalize-video-submission'
import type { ModelId } from '@/lib/ai/ai-video-models'
import { directedExtendPrompt, extendBlockedReason, extendVideoRequest, seedanceExtendCredits, seedanceExtendPrompt } from './video-extend'

describe('BytePlus Seedance extend', () => {
  it('opens the prompt the way BytePlus tells extend apart from a reference clip', () => {
    expect(seedanceExtendPrompt('What happens next')).toBe('Extend @Video 1: What happens next')
    expect(seedanceExtendPrompt('Extend @Video 1: she bows')).toBe('Extend @Video 1: she bows')
  })

  it('uses the Seedance 2.5 reservation for the clip plus the new seconds', () => {
    expect(seedanceExtendCredits(5, 12, '480p')).toBe(
      calculateSeedance25ReservationCredits(5, 'with-reference-video', 12, '480p'),
    )
    expect(seedanceExtendCredits(10, 12, '480p')).toBeGreaterThan(seedanceExtendCredits(5, 12, '480p'))
  })
})

describe('video side card Extend', () => {
  it('only offers Extend on a finished video between 4 and 30 seconds', () => {
    const done = { status: 'completed', mediaUrl: 'https://cdn/v.mp4' }
    expect(extendBlockedReason({ ...done, durationSeconds: 8 })).toBeNull()
    expect(extendBlockedReason({ ...done, durationSeconds: null })).toBeNull()
    expect(extendBlockedReason({ ...done, durationSeconds: 3 })).toMatch(/between 4 and 30/)
    expect(extendBlockedReason({ ...done, durationSeconds: 31 })).toMatch(/between 4 and 30/)
    expect(extendBlockedReason({ status: 'processing', mediaUrl: null, durationSeconds: 8 })).toMatch(/finished/)
    expect(extendBlockedReason({ status: 'failed', mediaUrl: null })).toMatch(/finished/)
  })

  it('builds a request the AI Videos submit path accepts as a Seedance extend', () => {
    const body = extendVideoRequest({
      prompt: 'She walks out of frame',
      direction: 'sequel',
      newSeconds: 10,
      clipUrl: 'https://project.supabase.co/storage/v1/object/public/ai_videos/u/uploads/extend-1.mp4',
      clipSeconds: 12,
    })
    const result = normalizeVideoSubmission({ ...body, model: body.model as ModelId }, { pricingMode: 'manual' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.duration).toBe(10)
    expect(result.value.providerOptions).toMatchObject({ ratio: 'adaptive', resolution: '720p', omni_reference_task_type: 'extend' })
  })

  it('says the direction in the prompt: a sequel keeps the production opening, a prequel goes backwards', () => {
    expect(directedExtendPrompt('she bows', 'sequel')).toBe('Extend @Video 1: she bows')
    expect(directedExtendPrompt('she walks in', 'prequel')).toBe('Extend @Video 1 backwards, ending on its first frame: she walks in')
    // The provider wraps the prompt again; an "Extend" opening is left alone.
    expect(seedanceExtendPrompt(directedExtendPrompt('she walks in', 'prequel'))).toBe(directedExtendPrompt('she walks in', 'prequel'))
  })

  it('sends a prequel through the AI Videos submit path as an extend', () => {
    const body = extendVideoRequest({
      prompt: 'She walks in',
      direction: 'prequel',
      newSeconds: 5,
      clipUrl: 'https://project.supabase.co/storage/v1/object/public/ai_videos/u/uploads/extend-1.mp4',
      clipSeconds: 12,
    })
    const result = normalizeVideoSubmission({ ...body, model: body.model as ModelId }, { pricingMode: 'manual' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.prompt).toMatch(/^Extend @Video 1 backwards/)
    expect(result.value.providerOptions).toMatchObject({ omni_reference_task_type: 'extend' })
  })
})
