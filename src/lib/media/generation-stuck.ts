/**
 * When a generation has gone on too long.
 *
 * Stuck means cancel may stop the job. It does not refund. The failure
 * reaper still refunds a stuck job it marks failed. A cancelled job is not
 * in that sweep, so a person who already cancelled it is not refunded again.
 *
 * Video: the longer of 10 minutes and 3 times the clip length. A 3 second
 * clip is stuck at 10 minutes. A 5 minute clip is stuck at 15 minutes.
 * Picture: 5 minutes. A picture normally comes back in the same request,
 * and the reaper only closes one at 15 minutes.
 * Reading: the longer of 3 minutes and 3 times the speech. Speech is counted
 * at about 15 characters a second. The reaper still closes a reading at 15 minutes.
 * Sound scene: the longer of 5 minutes and 3 times the requested length.
 */

export const STUCK_AFTER = {
  video: { floorMs: 10 * 60 * 1000, measure: 'clip' },
  image: { floorMs: 5 * 60 * 1000, measure: 'flat' },
  voice: { floorMs: 3 * 60 * 1000, measure: 'speech' },
  sound: { floorMs: 5 * 60 * 1000, measure: 'clip' },
} as const

export const VIDEO_STUCK_FLOOR_MS = STUCK_AFTER.video.floorMs
export const IMAGE_STUCK_MS = STUCK_AFTER.image.floorMs
export const VOICE_STUCK_FLOOR_MS = STUCK_AFTER.voice.floorMs
export const SOUND_STUCK_FLOOR_MS = STUCK_AFTER.sound.floorMs
export const STUCK_MULTIPLIER = 3
const VOICE_CHARS_PER_SECOND = 15

const SETTLED = new Set(['completed', 'failed', 'cancelled', 'ready'])

export type StuckKind = keyof typeof STUCK_AFTER

export function stuckAfterMs(input: {
  kind: StuckKind
  clipSeconds?: number
  charCount?: number
}): number {
  const floor = STUCK_AFTER[input.kind].floorMs
  switch (input.kind) {
    case 'image':
      return floor
    case 'video':
    case 'sound': {
      const seconds = input.clipSeconds ?? 0
      return Math.max(floor, seconds > 0 ? seconds * 1000 * STUCK_MULTIPLIER : 0)
    }
    case 'voice': {
      const chars = input.charCount ?? 0
      const seconds = chars > 0 ? chars / VOICE_CHARS_PER_SECOND : 0
      return Math.max(floor, seconds > 0 ? seconds * 1000 * STUCK_MULTIPLIER : 0)
    }
    default: {
      const neverKind: never = input.kind
      return neverKind
    }
  }
}

export function isGenerationStuck(input: {
  kind: StuckKind
  status: string
  createdAt: string | null | undefined
  clipSeconds?: number
  charCount?: number
  now?: number
}): boolean {
  if (SETTLED.has(input.status)) return false
  if (!input.createdAt) return false
  const at = Date.parse(input.createdAt)
  if (!Number.isFinite(at)) return false
  const now = input.now ?? Date.now()
  return now - at >= stuckAfterMs(input)
}

export function clipSecondsFromOptions(options: unknown): number {
  if (!options || typeof options !== 'object' || Array.isArray(options)) return 0
  const duration = (options as { duration?: unknown }).duration
  return typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? duration : 0
}
