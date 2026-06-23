/**
 * Tests for the AI Avatar Studio money/safety helpers (PR #263).
 *
 * These are the pure, deterministic functions that decide how much a render costs and
 * whether a refund fires — exactly the paths that ship with zero coverage and silently
 * over/under-charge users on a regression:
 *   - calculateAvatarCreditCost: ceil(seconds) * rate, min 1 second
 *   - wavDurationSeconds: whole-seconds billing unit derived from the PCM WAV byte length
 *   - refundAvatarCredits: the idempotency guard (no RPC at <=0, -1 sentinel, throw-safe)
 *   - preset allowlist + scene-control validators (closed-set inputs)
 */
import { describe, it, expect, vi } from 'vitest'
import {
  calculateAvatarCreditCost,
  getPresetById,
  isValidFraming,
  isValidLighting,
  filterValidProps,
  AVATAR_CREDITS_PER_SECOND,
  PRESET_AVATARS,
} from '@/lib/ai/ai-avatar-models'
import { wavDurationSeconds, WAV_HEADER_BYTES } from '@/lib/ai/elevenlabs-tts'
import { refundAvatarCredits } from '@/lib/credits/refund-avatar-credits'
import type { SupabaseClient } from '@supabase/supabase-js'

const BYTES_PER_SECOND = 24_000 * 2 // 24kHz, 16-bit, mono

describe('calculateAvatarCreditCost', () => {
  it('charges the minimum 1 second for sub-second audio', () => {
    expect(calculateAvatarCreditCost(0.1)).toBe(1 * AVATAR_CREDITS_PER_SECOND)
  })

  it('rounds fractional seconds up', () => {
    expect(calculateAvatarCreditCost(1.1)).toBe(2 * AVATAR_CREDITS_PER_SECOND)
    expect(calculateAvatarCreditCost(2.0)).toBe(2 * AVATAR_CREDITS_PER_SECOND)
  })

  it('scales linearly with whole seconds', () => {
    expect(calculateAvatarCreditCost(30)).toBe(30 * AVATAR_CREDITS_PER_SECOND)
  })

  it('never returns below the 1-second floor for zero/negative input', () => {
    expect(calculateAvatarCreditCost(0)).toBe(1 * AVATAR_CREDITS_PER_SECOND)
    expect(calculateAvatarCreditCost(-5)).toBe(1 * AVATAR_CREDITS_PER_SECOND)
  })
})

describe('wavDurationSeconds', () => {
  const wavOf = (dataBytes: number) => new ArrayBuffer(WAV_HEADER_BYTES + dataBytes)

  it('returns 1 for a header-only or zero-length buffer (never bills 0)', () => {
    expect(wavDurationSeconds(wavOf(0))).toBe(1)
    expect(wavDurationSeconds(new ArrayBuffer(0))).toBe(1)
  })

  it('returns 1 at exactly one second of PCM data', () => {
    expect(wavDurationSeconds(wavOf(BYTES_PER_SECOND))).toBe(1)
  })

  it('rounds a fraction over one second up to 2', () => {
    expect(wavDurationSeconds(wavOf(BYTES_PER_SECOND + 1))).toBe(2)
  })

  it('computes whole seconds for a multi-second buffer', () => {
    expect(wavDurationSeconds(wavOf(BYTES_PER_SECOND * 5))).toBe(5)
  })
})

describe('preset allowlist + scene validators', () => {
  it('resolves a known preset id and rejects an unknown one', () => {
    const known = PRESET_AVATARS[0]
    expect(getPresetById(known.id)?.avatarId).toBe(known.avatarId)
    expect(getPresetById('not-a-real-preset')).toBeUndefined()
    expect(getPresetById('')).toBeUndefined()
  })

  it('validates framing/lighting against the closed option sets', () => {
    expect(isValidFraming('front')).toBe(true)
    expect(isValidFraming('hacker-value')).toBe(false)
    expect(isValidFraming(undefined)).toBe(false)
    expect(isValidLighting('soft')).toBe(true)
    expect(isValidLighting('rgb-disco')).toBe(false)
  })

  it('filters props down to allowlisted ids only', () => {
    expect(filterValidProps(['mic', 'headphones', 'evil'])).toEqual(['mic', 'headphones'])
    expect(filterValidProps([])).toEqual([])
    expect(filterValidProps(undefined)).toEqual([])
  })
})

describe('refundAvatarCredits idempotency guard', () => {
  const makeClient = (rpc: ReturnType<typeof vi.fn>) =>
    ({ rpc } as unknown as SupabaseClient)

  it('does not call the RPC when creditsCharged <= 0', async () => {
    const rpc = vi.fn()
    const ok = await refundAvatarCredits(makeClient(rpc), 'gen-1', 'user-1', 0, 'noop')
    expect(ok).toBe(false)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('returns false on the -1 already-refunded sentinel', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: -1, error: null })
    const ok = await refundAvatarCredits(makeClient(rpc), 'gen-1', 'user-1', 20, 'dup')
    expect(ok).toBe(false)
    expect(rpc).toHaveBeenCalledOnce()
  })

  it('returns true when the refund applied (new balance returned)', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: 80, error: null })
    const ok = await refundAvatarCredits(makeClient(rpc), 'gen-1', 'user-1', 20, 'failed')
    expect(ok).toBe(true)
  })

  it('swallows an RPC throw and returns false (never crashes a failure path)', async () => {
    const rpc = vi.fn().mockRejectedValue(new Error('network down'))
    const ok = await refundAvatarCredits(makeClient(rpc), 'gen-1', 'user-1', 20, 'boom')
    expect(ok).toBe(false)
  })
})
