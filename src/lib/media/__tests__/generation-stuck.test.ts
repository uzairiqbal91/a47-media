import { describe, expect, it } from 'vitest'
import {
  IMAGE_STUCK_MS,
  SOUND_STUCK_FLOOR_MS,
  VIDEO_STUCK_FLOOR_MS,
  VOICE_STUCK_FLOOR_MS,
  isGenerationStuck,
  stuckAfterMs,
} from '@/lib/media/generation-stuck'

const NOW = Date.parse('2026-10-23T12:00:00.000Z')

function ago(ms: number): string {
  return new Date(NOW - ms).toISOString()
}

describe('stuck thresholds', () => {
  it('uses a 10 minute floor for a short video and 3 times the clip for a long one', () => {
    expect(stuckAfterMs({ kind: 'video', clipSeconds: 3 })).toBe(VIDEO_STUCK_FLOOR_MS)
    expect(stuckAfterMs({ kind: 'video', clipSeconds: 300 })).toBe(15 * 60 * 1000)
    expect(isGenerationStuck({
      kind: 'video',
      status: 'processing',
      createdAt: ago(VIDEO_STUCK_FLOOR_MS - 1),
      clipSeconds: 3,
      now: NOW,
    })).toBe(false)
    expect(isGenerationStuck({
      kind: 'video',
      status: 'processing',
      createdAt: ago(VIDEO_STUCK_FLOOR_MS),
      clipSeconds: 3,
      now: NOW,
    })).toBe(true)
    expect(isGenerationStuck({
      kind: 'video',
      status: 'completed',
      createdAt: ago(60 * 60 * 1000),
      now: NOW,
    })).toBe(false)
  })

  it('uses flat and speech floors for the other kinds', () => {
    expect(stuckAfterMs({ kind: 'image' })).toBe(IMAGE_STUCK_MS)
    expect(IMAGE_STUCK_MS).toBe(5 * 60 * 1000)
    expect(stuckAfterMs({ kind: 'voice', charCount: 15 })).toBe(VOICE_STUCK_FLOOR_MS)
    expect(VOICE_STUCK_FLOOR_MS).toBe(3 * 60 * 1000)
    expect(stuckAfterMs({ kind: 'voice', charCount: 15 * 120 })).toBe(6 * 60 * 1000)
    expect(stuckAfterMs({ kind: 'sound', clipSeconds: 5 })).toBe(SOUND_STUCK_FLOOR_MS)
    expect(SOUND_STUCK_FLOOR_MS).toBe(5 * 60 * 1000)
    expect(stuckAfterMs({ kind: 'sound', clipSeconds: 120 })).toBe(6 * 60 * 1000)
  })
})
