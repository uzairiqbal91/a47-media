import { describe, expect, it } from 'vitest'
import {
  POST_VALIDATION_MESSAGE,
  YOUTUBE_DAILY_LIMIT_MESSAGE,
  nextYouTubeQuotaReset,
  postingErrorForViewer,
  providerSaysAccountMissing,
  sanitizeErrorForUser,
} from '../post-helpers'

const quota = `Post for Me API error: Failed to start YouTube resumable upload session: 429 Too Many Requests. Quota exceeded for quota metric 'Video Uploads' and limit 'Video Uploads per day'. consumer project_number:823315471809. ${'shared bucket '.repeat(20)}`

describe('posting error mapping', () => {
  it('stores a Pacific reset and shows that midnight in the viewer zone', () => {
    expect(quota.length).toBeGreaterThan(300)
    const stored = sanitizeErrorForUser(quota, 'youtube')
    expect(stored).toBe(YOUTUBE_DAILY_LIMIT_MESSAGE)
    expect(stored).not.toContain('3 pm')
    expect(stored).not.toContain('823315471809')

    const winter = new Date('2026-11-02T08:55:00.000Z')
    expect(nextYouTubeQuotaReset(winter).toISOString()).toBe('2026-11-03T08:00:00.000Z')
    const kualaLumpur = postingErrorForViewer(stored, winter, 'Asia/Kuala_Lumpur')
    expect(kualaLumpur).toMatch(/4:00\s*PM/)
    expect(kualaLumpur).not.toMatch(/3:00\s*PM/)
    expect(postingErrorForViewer(stored, winter, null)).toBe(YOUTUBE_DAILY_LIMIT_MESSAGE)

    expect(nextYouTubeQuotaReset(new Date('2026-07-15T20:00:00.000Z')).toISOString()).toBe('2026-07-16T07:00:00.000Z')
    expect(nextYouTubeQuotaReset(new Date('2026-11-01T06:00:00.000Z')).toISOString()).toBe('2026-11-01T07:00:00.000Z')
    expect(nextYouTubeQuotaReset(new Date('2026-11-01T10:00:00.000Z')).toISOString()).toBe('2026-11-02T08:00:00.000Z')
    expect(nextYouTubeQuotaReset(new Date('2026-03-08T09:00:00.000Z')).toISOString()).toBe('2026-03-09T07:00:00.000Z')
  })

  it('reconnects only when the provider says the account is missing or revoked', () => {
    expect(providerSaysAccountMissing('Invalid Request', 400)).toBe(false)
    expect(providerSaysAccountMissing('Invalid Request: caption is too long', 400)).toBe(false)
    expect(providerSaysAccountMissing('Social account not found', 404)).toBe(true)
    expect(providerSaysAccountMissing('Invalid Request', 404)).toBe(true)
    expect(sanitizeErrorForUser('Post for Me API error: Social account not found', 'youtube')).toBe('This YouTube account is no longer connected. Reconnect it, then try again.')
    expect(sanitizeErrorForUser('account revoked', 'youtube')).toBe('This YouTube account is no longer connected. Reconnect it, then try again.')
    expect(sanitizeErrorForUser('token revoked', 'tiktok')).toBe('This TikTok account is no longer connected. Reconnect it, then try again.')
  })

  it('gives caption and media invalid requests a validation sentence', () => {
    expect(sanitizeErrorForUser('Post for Me API error: Invalid Request', 'youtube')).toBe(POST_VALIDATION_MESSAGE)
    expect(sanitizeErrorForUser('Invalid Request: caption exceeds the limit', 'youtube')).toBe(POST_VALIDATION_MESSAGE)
    expect(sanitizeErrorForUser('Invalid Request: media url is required', 'instagram')).toBe(POST_VALIDATION_MESSAGE)
    expect(sanitizeErrorForUser('caption is too long', 'youtube')).toBe(POST_VALIDATION_MESSAGE)
    expect(sanitizeErrorForUser('Post for Me API error: Invalid Request: Social account not found', 'youtube')).toBe('This YouTube account is no longer connected. Reconnect it, then try again.')
  })

  it('keeps a long unknown error generic', () => {
    const blob = `provider trace ${'detail '.repeat(80)}`
    expect(blob.length).toBeGreaterThan(300)
    const sentence = sanitizeErrorForUser(blob, 'youtube')
    expect(sentence).toBe('An unexpected error occurred. Please try again.')
    expect(sentence).not.toContain('provider trace')
    expect(sentence).not.toContain('Post for Me')
  })
})
