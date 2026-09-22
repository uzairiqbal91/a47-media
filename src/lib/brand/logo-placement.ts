/**
 * ENG-803 — the brand's own answer to "where does the logo go, and how big".
 *
 * Stored on `brand_kits.logo_placement` (NULL = not set). When set it WINS over the style
 * reference's logo slot on every carousel slide and Graphic; when not set, every renderer keeps
 * what it did before (the reference's slot, else `DEFAULT_CAROUSEL_LOGO_BOX`).
 */

export const LOGO_POSITIONS = [
  'top-left',
  'top-center',
  'top-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
] as const
export type LogoPosition = typeof LOGO_POSITIONS[number]

export const LOGO_SIZES = ['small', 'medium', 'large'] as const
export type LogoSize = typeof LOGO_SIZES[number]

export interface LogoPlacement {
  position: LogoPosition
  size: LogoSize
}

export const LOGO_POSITION_LABELS: Record<LogoPosition, string> = {
  'top-left': 'Top left',
  'top-center': 'Top centre',
  'top-right': 'Top right',
  'bottom-left': 'Bottom left',
  'bottom-center': 'Bottom centre',
  'bottom-right': 'Bottom right',
}

export const LOGO_SIZE_LABELS: Record<LogoSize, string> = {
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
}

/**
 * Box size per step, as a share of the 1080x1350 canvas. `medium` is the old corner default
 * (`DEFAULT_CAROUSEL_LOGO_BOX`), so choosing "medium" changes where the logo sits, not its size.
 */
const SIZE_BOX: Record<LogoSize, { width: number; height: number }> = {
  small: { width: 0.1, height: 0.08 },
  medium: { width: 0.14, height: 0.12 },
  large: { width: 0.2, height: 0.16 },
}

/** Distance from the canvas edge, the same 4% the default box keeps from the top. */
const EDGE_INSET = 0.04

/**
 * Parse a stored or requested placement. `null`/`undefined` → null (not set). Anything else must
 * be exactly `{position, size}` with known values; a malformed value throws, so the API refuses
 * it rather than storing something every renderer would then have to second-guess.
 */
export function parseLogoPlacement(input: unknown): LogoPlacement | null {
  if (input == null) return null
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('logo_placement must be { position, size } or null')
  }
  const record = input as Record<string, unknown>
  const unknownKey = Object.keys(record).find((key) => key !== 'position' && key !== 'size')
  if (unknownKey) throw new Error(`logo_placement has an unknown field: ${unknownKey}`)
  if (!LOGO_POSITIONS.includes(record.position as LogoPosition)) {
    throw new Error(`logo_placement.position must be one of: ${LOGO_POSITIONS.join(', ')}`)
  }
  if (!LOGO_SIZES.includes(record.size as LogoSize)) {
    throw new Error(`logo_placement.size must be one of: ${LOGO_SIZES.join(', ')}`)
  }
  return { position: record.position as LogoPosition, size: record.size as LogoSize }
}

/** For readers (renderers): a malformed stored value is treated as "not set", never a crash. */
export function safeLogoPlacement(input: unknown): LogoPlacement | null {
  try {
    return parseLogoPlacement(input)
  } catch {
    return null
  }
}

export interface PlacedLogoBox {
  /** Normalized 0–1 box on the canvas. */
  box: { x: number; y: number; width: number; height: number }
  /** Where the logo sits INSIDE the box once it is fitted at its own aspect ratio. */
  alignX: 'left' | 'center' | 'right'
  alignY: 'top' | 'bottom'
}

/**
 * The box a placement puts the logo in, and which edge it hugs — so a wide logo set "bottom left"
 * starts at the left inset instead of floating in the middle of its box.
 */
export function logoPlacementBox(placement: LogoPlacement): PlacedLogoBox {
  const { width, height } = SIZE_BOX[placement.size]
  const [vertical, horizontal] = placement.position.split('-') as ['top' | 'bottom', 'left' | 'center' | 'right']
  const x = horizontal === 'left'
    ? EDGE_INSET
    : horizontal === 'right'
      ? 1 - EDGE_INSET - width
      : 0.5 - width / 2
  const y = vertical === 'top' ? EDGE_INSET : 1 - EDGE_INSET - height
  return { box: { x, y, width, height }, alignX: horizontal, alignY: vertical }
}

/** CSS `object-position` for an editable logo layer: the logo hugs the same edge it was stamped on. */
export function logoObjectPosition(placed: PlacedLogoBox): string {
  const x = placed.alignX === 'left' ? '0%' : placed.alignX === 'right' ? '100%' : '50%'
  return `${x} ${placed.alignY === 'top' ? '0%' : '100%'}`
}

/** Plain-English for a prompt or a note: "bottom-left corner". */
export function describeLogoPlacement(placement: LogoPlacement): string {
  const [vertical, horizontal] = placement.position.split('-')
  return horizontal === 'center' ? `${vertical} centre` : `${vertical}-${horizontal} corner`
}
