import sharp from 'sharp'

export type PaletteTokenSource =
  | 'graphic_region'
  | 'foreground_fallback'
  | 'deterministic_fallback'

export interface SemanticPaletteToken {
  value: string
  confidence: number
  source: PaletteTokenSource
  coverage: number
}

export interface CarouselSemanticPalette {
  version: 1
  graphic: {
    background: SemanticPaletteToken
    foreground: SemanticPaletteToken
    accent: SemanticPaletteToken
  }
  photo: Array<{ value: string; coverage: number }>
  rejectedPhotoColors: Array<{ value: string; coverage: number; reason: 'photo_region_only' }>
  contrast: {
    foregroundOnBackground: number
    accentOnBackground: number
  }
}

interface Cluster {
  count: number
  r: number
  g: number
  b: number
}

interface RankedColor {
  value: string
  coverage: number
  r: number
  g: number
  b: number
  chroma: number
  luminance: number
}

const FALLBACK_BACKGROUND = '#050505'
const FALLBACK_FOREGROUND = '#ffffff'

function clusterKey(r: number, g: number, b: number): string {
  return `${Math.floor(r / 16)}:${Math.floor(g / 16)}:${Math.floor(b / 16)}`
}

function addPixel(clusters: Map<string, Cluster>, r: number, g: number, b: number): void {
  const key = clusterKey(r, g, b)
  const cluster = clusters.get(key) ?? { count: 0, r: 0, g: 0, b: 0 }
  cluster.count++
  cluster.r += r
  cluster.g += g
  cluster.b += b
  clusters.set(key, cluster)
}

function toHex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')
}

function rankClusters(clusters: Map<string, Cluster>, total: number): RankedColor[] {
  return [...clusters.values()]
    .map((cluster) => {
      const r = cluster.r / cluster.count
      const g = cluster.g / cluster.count
      const b = cluster.b / cluster.count
      const max = Math.max(r, g, b)
      const min = Math.min(r, g, b)
      return {
        value: `#${toHex(r)}${toHex(g)}${toHex(b)}`,
        coverage: cluster.count / Math.max(1, total),
        r,
        g,
        b,
        chroma: max - min,
        luminance: r * 0.2126 + g * 0.7152 + b * 0.0722,
      }
    })
    .sort((a, b) => b.coverage - a.coverage)
}

function srgb(value: number): number {
  const channel = value / 255
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

function relativeLuminance(color: Pick<RankedColor, 'r' | 'g' | 'b'>): number {
  return 0.2126 * srgb(color.r) + 0.7152 * srgb(color.g) + 0.0722 * srgb(color.b)
}

function contrastRatio(
  a: Pick<RankedColor, 'r' | 'g' | 'b'>,
  b: Pick<RankedColor, 'r' | 'g' | 'b'>,
): number {
  const light = Math.max(relativeLuminance(a), relativeLuminance(b))
  const dark = Math.min(relativeLuminance(a), relativeLuminance(b))
  return (light + 0.05) / (dark + 0.05)
}

function token(
  color: RankedColor,
  source: PaletteTokenSource,
  confidence: number,
): SemanticPaletteToken {
  return {
    value: color.value,
    coverage: Number(color.coverage.toFixed(4)),
    confidence: Number(Math.max(0, Math.min(1, confidence)).toFixed(3)),
    source,
  }
}

function fallbackColor(value: string): RankedColor {
  const r = Number.parseInt(value.slice(1, 3), 16)
  const g = Number.parseInt(value.slice(3, 5), 16)
  const b = Number.parseInt(value.slice(5, 7), 16)
  return { value, coverage: 0, r, g, b, chroma: Math.max(r, g, b) - Math.min(r, g, b), luminance: r * 0.2126 + g * 0.7152 + b * 0.0722 }
}

export async function extractCarouselSemanticPalette(
  buffer: Buffer,
  options: { graphicRegionStart: number },
): Promise<CarouselSemanticPalette> {
  const width = 270
  const height = 338
  const { data, info } = await sharp(buffer)
    .resize(width, height, { fit: 'fill', kernel: 'nearest' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  const graphicStart = Math.max(0, Math.min(height - 1, Math.round(options.graphicRegionStart * height)))
  const graphicClusters = new Map<string, Cluster>()
  const photoClusters = new Map<string, Cluster>()
  let graphicPixels = 0
  let photoPixels = 0

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * info.channels
      const r = data[index]
      const g = data[index + 1]
      const b = data[index + 2]
      if (y >= graphicStart) {
        addPixel(graphicClusters, r, g, b)
        graphicPixels++
      } else {
        addPixel(photoClusters, r, g, b)
        photoPixels++
      }
    }
  }

  const graphic = rankClusters(graphicClusters, graphicPixels)
  const photo = rankClusters(photoClusters, photoPixels)
  const background = graphic[0] ?? fallbackColor(FALLBACK_BACKGROUND)
  const foreground =
    graphic
      .filter((candidate) => candidate.coverage >= 0.0015)
      .filter((candidate) => contrastRatio(candidate, background) >= 4.5)
      .sort((a, b) =>
        contrastRatio(b, background) * b.coverage - contrastRatio(a, background) * a.coverage,
      )[0] ??
    fallbackColor(FALLBACK_FOREGROUND)

  const accent =
    graphic
      .filter((candidate) => candidate.coverage >= 0.003)
      .filter((candidate) => candidate.chroma >= 42)
      .filter((candidate) => contrastRatio(candidate, background) >= 3)
      .sort((a, b) => b.coverage * b.chroma - a.coverage * a.chroma)[0] ??
    foreground
  const hasGraphicAccent = accent !== foreground

  const graphicKeys = new Set(graphic.map((candidate) => clusterKey(candidate.r, candidate.g, candidate.b)))
  const rejectedPhotoColors = photo
    .filter((candidate) => candidate.coverage >= 0.01 && candidate.chroma >= 30)
    .filter((candidate) => !graphicKeys.has(clusterKey(candidate.r, candidate.g, candidate.b)))
    .slice(0, 6)
    .map((candidate) => ({
      value: candidate.value,
      coverage: Number(candidate.coverage.toFixed(4)),
      reason: 'photo_region_only' as const,
    }))

  return {
    version: 1,
    graphic: {
      background: token(background, 'graphic_region', Math.min(1, 0.6 + background.coverage)),
      foreground: token(
        foreground,
        foreground.coverage > 0 ? 'graphic_region' : 'deterministic_fallback',
        foreground.coverage > 0 ? Math.min(1, 0.65 + foreground.coverage) : 0.35,
      ),
      accent: token(
        accent,
        hasGraphicAccent ? 'graphic_region' : 'foreground_fallback',
        hasGraphicAccent ? Math.min(1, 0.65 + accent.coverage * 3) : 0.6,
      ),
    },
    photo: photo.slice(0, 6).map((candidate) => ({
      value: candidate.value,
      coverage: Number(candidate.coverage.toFixed(4)),
    })),
    rejectedPhotoColors,
    contrast: {
      foregroundOnBackground: Number(contrastRatio(foreground, background).toFixed(2)),
      accentOnBackground: Number(contrastRatio(accent, background).toFixed(2)),
    },
  }
}
