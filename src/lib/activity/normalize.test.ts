import { describe, expect, it } from 'vitest'
import { groupActivityByDay, normalizeCreditActivity, normalizeGenerationActivity, normalizeNotificationActivity } from './normalize'

describe('activity normalization', () => {
  it('normalizes completed image, video, and voice generations into targeted ready activity', () => {
    for (const type of ['image', 'video', 'voice'] as const) {
      const item = normalizeGenerationActivity(type, { id: `${type}-1`, created_at: '2026-08-30T08:00:00.000Z', status: 'completed', image_url: type === 'image' ? 'https://media.example/image.png' : null, video_url: type === 'video' ? 'https://media.example/video.mp4' : null, input_text: type === 'voice' ? 'A morning briefing' : null })
      expect(item).toMatchObject({ key: `${type}:${type}-1`, title: `Your ${type} is ready`, actionLabel: 'Open creation', href: '/dashboard/library' })
    }
  })

  it('keeps failed and refunded generation truth clear without inventing a credit amount', () => {
    const item = normalizeGenerationActivity('video', { id: 'video-1', created_at: '2026-08-30T08:00:00.000Z', status: 'failed', credits_refunded: true })
    expect(item).toMatchObject({ title: 'Video generation failed', message: 'Credits refunded', tone: 'destructive' })
    expect(item.message).not.toMatch(/\d+ credits/i)
  })

  it('normalizes credit purchases and refunds from recorded transaction facts', () => {
    expect(normalizeCreditActivity({ id: 'credit-1', created_at: '2026-08-30T08:00:00.000Z', amount: 500, type: 'purchase', description: 'Credit purchase' })).toMatchObject({ title: '500 credits added', tone: 'primary', actionLabel: 'View usage', href: '/dashboard/settings?tab=usage' })
    expect(normalizeCreditActivity({ id: 'credit-2', created_at: '2026-08-30T08:00:00.000Z', amount: 10, type: 'refund', description: 'Video refund' })).toMatchObject({ title: '10 credits refunded', tone: 'primary' })
  })

  it('preserves unread state only for notification rows and groups today separately', () => {
    const notification = normalizeNotificationActivity({ id: 'notice-1', created_at: '2026-08-30T08:00:00.000Z', title: 'Welcome to A47', message: 'Start creating.', type: 'system', is_read: false })
    const generation = normalizeGenerationActivity('image', { id: 'image-1', created_at: '2026-08-29T08:00:00.000Z', status: 'completed' })
    expect(notification).toMatchObject({ unread: true, notificationId: 'notice-1' })
    expect(generation.unread).toBeUndefined()
    expect(groupActivityByDay([notification, generation], new Date('2026-08-30T10:00:00.000Z'))).toEqual([
      { label: 'Today', items: [notification] }, { label: 'Earlier', items: [generation] },
    ])
  })
})
