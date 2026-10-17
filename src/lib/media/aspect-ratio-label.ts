const COMMON_RATIOS: ReadonlyArray<readonly [string, number]> = [
  ['16:9', 16 / 9],
  ['9:16', 9 / 16],
  ['1:1', 1],
  ['4:5', 4 / 5],
  ['5:4', 5 / 4],
  ['4:3', 4 / 3],
  ['3:4', 3 / 4],
  ['21:9', 21 / 9],
]

/**
 * Names a picture or video's shape from its pixel size, e.g. 480 × 854 → "9:16".
 * Snaps to the nearest common ratio when within ~3%, otherwise the reduced pixel ratio. PURE.
 */
export function aspectRatioLabel(width: number, height: number): string | null {
  if (!(width > 0) || !(height > 0)) return null
  const ratio = width / height
  const distance = (value: number) => Math.abs(Math.log(ratio / value))
  const nearest = COMMON_RATIOS.reduce((best, entry) => (distance(entry[1]) < distance(best[1]) ? entry : best))
  if (distance(nearest[1]) < 0.03) return nearest[0]
  const w = Math.round(width)
  const h = Math.round(height)
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))
  const divisor = gcd(w, h)
  return `${w / divisor}:${h / divisor}`
}
