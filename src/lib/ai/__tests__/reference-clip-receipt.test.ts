import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { signClipReceipt, verifyClipReceipt } from '@/lib/ai/reference-clip-receipt'

const clip = { userId: 'user-1', storagePath: 'user-1/uploads/video-1-720p.mp4', durationSec: 12.064 }

describe('reference clip receipt (ENG-1334)', () => {
  beforeEach(() => vi.stubEnv('REFERENCE_CLIP_RECEIPT_SECRET', 'test-secret'))
  afterEach(() => vi.unstubAllEnvs())

  it('verifies the length it signed', () => {
    const receipt = signClipReceipt(clip)
    expect(receipt).toEqual(expect.any(String))
    expect(verifyClipReceipt({ ...clip, receipt })).toBe(true)
  })

  it('refuses a changed length, file or user', () => {
    const receipt = signClipReceipt(clip)
    expect(verifyClipReceipt({ ...clip, durationSec: 5, receipt })).toBe(false)
    expect(verifyClipReceipt({ ...clip, storagePath: 'user-1/uploads/other.mp4', receipt })).toBe(false)
    expect(verifyClipReceipt({ ...clip, userId: 'user-2', receipt })).toBe(false)
  })

  it('refuses a missing, malformed or forged receipt', () => {
    expect(verifyClipReceipt({ ...clip, receipt: undefined })).toBe(false)
    expect(verifyClipReceipt({ ...clip, receipt: 42 })).toBe(false)
    expect(verifyClipReceipt({ ...clip, receipt: 'forged' })).toBe(false)
  })

  it('signs nothing for an unusable length', () => {
    expect(signClipReceipt({ ...clip, durationSec: 0 })).toBeNull()
    expect(signClipReceipt({ ...clip, durationSec: Number.NaN })).toBeNull()
  })

  it('signs and verifies nothing without the secret, so the clip keeps the cap hold', () => {
    const receipt = signClipReceipt(clip)
    vi.stubEnv('REFERENCE_CLIP_RECEIPT_SECRET', '')
    expect(signClipReceipt(clip)).toBeNull()
    expect(verifyClipReceipt({ ...clip, receipt })).toBe(false)
  })

  it('refuses a receipt signed with another secret', () => {
    const receipt = signClipReceipt(clip)
    vi.stubEnv('REFERENCE_CLIP_RECEIPT_SECRET', 'rotated-secret')
    expect(verifyClipReceipt({ ...clip, receipt })).toBe(false)
  })
})
