/**
 * Length in whole seconds read from an MP4/MOV file's `moov/mvhd` header, or null when the
 * buffer has no readable header (ENG-1730). Never throws: a bad file just has no length.
 */
export function mp4DurationSeconds(buffer: Uint8Array): number | null {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  const moov = findBox(view, 0, view.byteLength, 'moov')
  if (!moov) return null
  const mvhd = findBox(view, moov.start, moov.end, 'mvhd')
  if (!mvhd || mvhd.end - mvhd.start < 32) return null

  const version = view.getUint8(mvhd.start)
  let timescale: number
  let duration: number
  if (version === 1) {
    timescale = view.getUint32(mvhd.start + 20)
    duration = Number(view.getBigUint64(mvhd.start + 24))
  } else {
    timescale = view.getUint32(mvhd.start + 12)
    duration = view.getUint32(mvhd.start + 16)
  }
  if (!timescale || !duration || duration === 0xffffffff) return null
  const seconds = Math.round(duration / timescale)
  return seconds > 0 && Number.isFinite(seconds) ? seconds : null
}

/** The payload range of the first `type` box between `from` and `to`. */
function findBox(view: DataView, from: number, to: number, type: string): { start: number; end: number } | null {
  let offset = from
  while (offset + 8 <= to) {
    let size = view.getUint32(offset)
    let header = 8
    if (size === 1) {
      if (offset + 16 > to) return null
      size = Number(view.getBigUint64(offset + 8))
      header = 16
    } else if (size === 0) {
      size = to - offset
    }
    if (size < header || offset + size > to) return null
    const name = String.fromCharCode(
      view.getUint8(offset + 4), view.getUint8(offset + 5), view.getUint8(offset + 6), view.getUint8(offset + 7),
    )
    if (name === type) return { start: offset + header, end: offset + size }
    offset += size
  }
  return null
}
