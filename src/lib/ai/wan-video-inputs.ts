export type WanI2vMedia =
  | { type: 'first_frame'; url: string; name: string }
  | { type: 'last_frame'; url: string; name: string }
  | { type: 'driving_audio'; url: string; name: string; durationSec?: number }
  | { type: 'first_clip'; url: string; name: string; durationSec: number }

export type WanR2vMedia =
  | { type: 'first_frame'; url: string; name: string }
  | { type: 'reference_image'; url: string; name: string; reference_voice?: string; referenceVoiceDurationSec?: number }
  | { type: 'reference_video'; url: string; name: string; durationSec: number; reference_voice?: string; referenceVoiceDurationSec?: number }

export type WanI2vMode = 'first_frame' | 'first_last_frame' | 'first_clip' | 'first_clip_last_frame'

type Wan27MediaParseResult =
  | { ok: true; mode: WanI2vMode; media: WanI2vMedia[] }
  | { ok: true; media: WanR2vMedia[] }
  | { ok: false; error: string }

type MediaRecord = Record<string, unknown>

const isRecord = (value: unknown): value is MediaRecord => typeof value === 'object' && value !== null && !Array.isArray(value)

const hasAssetFields = (entry: MediaRecord) =>
  typeof entry.url === 'string' && entry.url.length > 0 && typeof entry.name === 'string' && entry.name.length > 0

const hasDurationBetween = (entry: MediaRecord, field: string, min: number, max: number) =>
  typeof entry[field] === 'number' && Number.isFinite(entry[field]) && entry[field] >= min && entry[field] <= max

const isOptionalVoiceValid = (entry: MediaRecord) => {
  if (entry.reference_voice !== undefined && (typeof entry.reference_voice !== 'string' || entry.reference_voice.length === 0)) return false
  if (entry.referenceVoiceDurationSec === undefined) return true
  return typeof entry.reference_voice === 'string' && hasDurationBetween(entry, 'referenceVoiceDurationSec', 1, 10)
}

const one = (entries: MediaRecord[], type: string) => entries.filter(entry => entry.type === type)

function parseWanI2vMedia(entries: MediaRecord[]): Wan27MediaParseResult {
  if (entries.some(entry => !hasAssetFields(entry))) return { ok: false, error: 'Each Wan I2V media entry requires a URL and name' }
  if (entries.some(entry => !['first_frame', 'last_frame', 'driving_audio', 'first_clip'].includes(entry.type as string))) {
    return { ok: false, error: 'Unsupported Wan I2V media type' }
  }

  const firstFrames = one(entries, 'first_frame')
  const lastFrames = one(entries, 'last_frame')
  const drivingAudio = one(entries, 'driving_audio')
  const firstClips = one(entries, 'first_clip')

  if ([firstFrames, lastFrames, drivingAudio, firstClips].some(group => group.length > 1)) {
    return { ok: false, error: 'Wan I2V media roles may only be supplied once' }
  }
  if (firstClips.length === 1 && !hasDurationBetween(firstClips[0], 'durationSec', 2, 10)) {
    return { ok: false, error: 'Video continuation clips must be between 2 and 10 seconds' }
  }
  if (firstClips.length === 1 && drivingAudio.length === 1) {
    return { ok: false, error: 'Driving audio is not supported when continuing a video' }
  }
  if (firstClips.length === 1 && firstFrames.length === 0) {
    return {
      ok: true,
      mode: lastFrames.length === 1 ? 'first_clip_last_frame' : 'first_clip',
      media: entries as WanI2vMedia[],
    }
  }
  if (firstFrames.length === 1 && firstClips.length === 0 && lastFrames.length <= 1) {
    return {
      ok: true,
      mode: lastFrames.length === 1 ? 'first_last_frame' : 'first_frame',
      media: entries as WanI2vMedia[],
    }
  }
  return { ok: false, error: 'Wan I2V requires a start image or continuation video with only supported companion media' }
}

function parseWanR2vMedia(entries: MediaRecord[]): Wan27MediaParseResult {
  if (entries.some(entry => !hasAssetFields(entry))) return { ok: false, error: 'Each Wan R2V media entry requires a URL and name' }
  if (entries.some(entry => !['first_frame', 'reference_image', 'reference_video'].includes(entry.type as string))) {
    return { ok: false, error: 'Unsupported Wan R2V media type' }
  }

  const openingFrames = one(entries, 'first_frame')
  const references = entries.filter(entry => entry.type === 'reference_image' || entry.type === 'reference_video')
  if (openingFrames.length > 1) return { ok: false, error: 'Wan R2V allows at most one opening frame' }
  if (references.length < 1 || references.length > 5) return { ok: false, error: 'Wan R2V requires one to five visual references' }
  if (openingFrames.some(entry => entry.reference_voice !== undefined || entry.referenceVoiceDurationSec !== undefined)) {
    return { ok: false, error: 'An opening frame cannot include a reference voice' }
  }
  if (references.some(entry => !isOptionalVoiceValid(entry))) {
    return { ok: false, error: 'Reference voice metadata must include a voice and be between 1 and 10 seconds' }
  }
  if (references.some(entry => entry.type === 'reference_video' && !hasDurationBetween(entry, 'durationSec', 1, 30))) {
    return { ok: false, error: 'Reference videos must be between 1 and 30 seconds' }
  }
  return { ok: true, media: entries as WanR2vMedia[] }
}

export function parseWan27Media(kind: 'i2v' | 'r2v', media: unknown): Wan27MediaParseResult {
  if (!Array.isArray(media) || !media.every(isRecord)) return { ok: false, error: 'Wan media must be an array of media entries' }
  return kind === 'i2v' ? parseWanI2vMedia(media) : parseWanR2vMedia(media)
}

export function getWanR2vDurationBounds(_media: readonly WanR2vMedia[]): { min: 2; max: 10 } {
  return { min: 2, max: 10 }
}
