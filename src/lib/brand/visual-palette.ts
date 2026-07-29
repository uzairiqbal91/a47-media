import sharp from 'sharp'
import type { VisualEvidence } from './resolved-visual-system'

const SAMPLE_EDGE = 64
const CHANNEL_STEP = 32
const MIN_DOMINANT_SHARE = 0.05
const MIN_ACCENT_SHARE = 0.002

export interface PaletteImageInput {
  assetId: string
  buffer: Buffer
}

export interface ExtractedPaletteCandidate {
  hex: string
  pixelShare: number
  roleHint: 'dominant' | 'accent'
  evidence: VisualEvidence[]
}

interface Bucket {
  red: number
  green: number
  blue: number
  count: number
  assetIds: Set<string>
}

/**
 * Deterministic pixel analysis for ENG-194.
 *
 * The dominant pass finds the colours occupying most of the sampled images.
 * The separate accent pass promotes small, saturated colours that would
 * otherwise disappear behind a neutral or photographic background.
 */
export async function extractVisualPalette(
  images: readonly PaletteImageInput[],
): Promise<ExtractedPaletteCandidate[]> {
  const buckets = new Map<string, Bucket>()
  let totalPixels = 0

  for (const image of images) {
    const { data, info } = await sharp(image.buffer)
      .rotate()
      .resize(SAMPLE_EDGE, SAMPLE_EDGE, { fit: 'inside', withoutEnlargement: true })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })

    for (let offset = 0; offset < data.length; offset += info.channels) {
      const red = quantise(data[offset])
      const green = quantise(data[offset + 1])
      const blue = quantise(data[offset + 2])
      const key = `${red}:${green}:${blue}`
      const bucket = buckets.get(key) ?? {
        red,
        green,
        blue,
        count: 0,
        assetIds: new Set<string>(),
      }
      bucket.count += 1
      bucket.assetIds.add(image.assetId)
      buckets.set(key, bucket)
      totalPixels += 1
    }
  }

  if (totalPixels === 0) return []

  const ranked = [...buckets.values()].sort(
    (a, b) => b.count - a.count || bucketHex(a).localeCompare(bucketHex(b)),
  )
  const dominant = ranked
    .filter((bucket) => bucket.count / totalPixels >= MIN_DOMINANT_SHARE)
    .slice(0, 4)
  const dominantHex = new Set(dominant.map(bucketHex))

  const accents = ranked
    .filter((bucket) => {
      const share = bucket.count / totalPixels
      return (
        share >= MIN_ACCENT_SHARE &&
        saturation(bucket) >= 0.35 &&
        !dominantHex.has(bucketHex(bucket))
      )
    })
    .sort(
      (a, b) =>
        saturation(b) - saturation(a) ||
        b.count - a.count ||
        bucketHex(a).localeCompare(bucketHex(b)),
    )
    .slice(0, 2)

  return [
    ...dominant.map((bucket) => candidate(bucket, totalPixels, 'dominant')),
    ...accents.map((bucket) => candidate(bucket, totalPixels, 'accent')),
  ]
}

function candidate(
  bucket: Bucket,
  totalPixels: number,
  roleHint: ExtractedPaletteCandidate['roleHint'],
): ExtractedPaletteCandidate {
  return {
    hex: bucketHex(bucket),
    pixelShare: bucket.count / totalPixels,
    roleHint,
    evidence: [...bucket.assetIds]
      .sort()
      .map((sourceId) => ({
        kind: 'image_pixels' as const,
        sourceId,
        confidence: roleHint === 'dominant' ? ('high' as const) : ('medium' as const),
      })),
  }
}

function quantise(channel: number): number {
  return Math.min(255, Math.round(channel / CHANNEL_STEP) * CHANNEL_STEP)
}

function bucketHex(bucket: Bucket): string {
  return `#${[bucket.red, bucket.green, bucket.blue]
    .map((channel) => channel.toString(16).padStart(2, '0'))
    .join('')}`
}

function saturation(bucket: Bucket): number {
  const channels = [bucket.red, bucket.green, bucket.blue].map((channel) => channel / 255)
  const max = Math.max(...channels)
  const min = Math.min(...channels)
  return max === 0 ? 0 : (max - min) / max
}
