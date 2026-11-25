/**
 * ENG-2322 / ENG-2327 — an even outline that follows a logo's own shape, never a box (Andre, 24 Nov).
 * Plain pixels and no sharp: the ad caption route draws with it too (ENG-2032).
 */
export type Picture = { width: number; height: number; rgba: Uint8Array }

/** The outline to lay under a logo (`rgba`, at its drawn size), `margin` px larger on every side. PURE. */
export function outlineShape(
  rgba: Uint8Array,
  logoWidth: number,
  logoHeight: number,
  { margin, pen, rgb, bare: isBare }: {
    margin: number
    /** The outline's width in px, under `margin`. */
    pen: number
    rgb: readonly [number, number, number]
    /** Ink (the index of its pixel in `rgba`) that would melt into the outline: left without one. */
    bare: (index: number) => boolean
  },
): Picture {
  const width = logoWidth + margin * 2
  const height = logoHeight + margin * 2
  const cover = new Float32Array(width * height)
  const bare = new Uint8Array(width * height)
  const edges: { at: number; alpha: number }[] = []
  for (let y = 0; y < logoHeight; y += 1) {
    for (let x = 0; x < logoWidth; x += 1) {
      const i = (y * logoWidth + x) * 4
      if (rgba[i + 3]! < 128) continue
      const at = (y + margin) * width + x + margin
      if (isBare(i)) bare[at] = 1
      else {
        cover[at] = 1
        edges.push({ at, alpha: rgba[i + 3]! / 255 })
      }
    }
  }
  // A round pen along the edge of the ink. The edge pixel's own alpha keeps it smooth.
  const dabs: { by: number; far: number }[] = []
  for (let y = -pen - 1; y <= pen + 1; y += 1) {
    for (let x = -pen - 1; x <= pen + 1; x += 1) {
      const far = Math.hypot(x, y)
      if (far < pen + 1) dabs.push({ by: y * width + x, far })
    }
  }
  const neighbours = [-1, 1, -width, width]
  const corners = [-width - 1, -width + 1, width - 1, width + 1]
  const inside = Uint8Array.from(cover)
  for (const { at, alpha } of edges) {
    if (neighbours.every((by) => inside[at + by])) continue
    for (const { by, far } of dabs) cover[at + by] = Math.max(cover[at + by]!, Math.min(1, pen + alpha - far))
  }
  // The outline is soft only where it meets the open ground; everything else is solid, so a hole the pen
  // nearly closed is filled and no dark speck is left in it. The outside (the first area found) is open,
  // and so are a large hole and one with bare ink in it.
  const soft = new Uint8Array(width * height)
  const seen = new Uint8Array(width * height)
  for (let start = 0; start < cover.length; start += 1) {
    if (seen[start] || cover[start]! >= 0.5) continue
    const hole = [start]
    seen[start] = 1
    for (let next = 0; next < hole.length; next += 1) {
      for (const by of neighbours) {
        const at = hole[next]! + by
        if (at < 0 || at >= cover.length || seen[at] || cover[at]! >= 0.5) continue
        seen[at] = 1
        hole.push(at)
      }
    }
    if (start > 0 && hole.length <= (pen * 4) ** 2 && !hole.some((at) => bare[at])) continue
    for (const at of hole) for (const by of [0, ...neighbours, ...corners]) soft[at + by] = 1
  }
  const outline = new Uint8Array(width * height * 4)
  cover.forEach((share, at) => {
    outline[at * 4] = rgb[0]
    outline[at * 4 + 1] = rgb[1]
    outline[at * 4 + 2] = rgb[2]
    outline[at * 4 + 3] = soft[at] ? Math.round(share * 255) : 255
  })
  return { width, height, rgba: outline }
}
