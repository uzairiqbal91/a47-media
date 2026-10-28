import { describe, expect, it } from 'vitest'
import { mp4DurationSeconds } from '@/lib/storage/mp4-duration'

function box(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length)
  new DataView(out.buffer).setUint32(0, out.length)
  out.set(new TextEncoder().encode(type), 4)
  out.set(payload, 8)
  return out
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) { out.set(part, offset); offset += part.length }
  return out
}

function mvhd(version: 0 | 1, timescale: number, duration: number): Uint8Array {
  const payload = new Uint8Array(version === 1 ? 108 : 96)
  const view = new DataView(payload.buffer)
  view.setUint8(0, version)
  if (version === 1) {
    view.setUint32(20, timescale)
    view.setBigUint64(24, BigInt(duration))
  } else {
    view.setUint32(12, timescale)
    view.setUint32(16, duration)
  }
  return box('mvhd', payload)
}

const ftyp = box('ftyp', new TextEncoder().encode('isom\0\0\0\0'))

describe('mp4DurationSeconds (ENG-1730)', () => {
  it('reads the movie header after the media data (BytePlus: 9.71 s clip)', () => {
    const file = concat(ftyp, box('mdat', new Uint8Array(64)), box('moov', mvhd(0, 1000, 9710)))
    expect(mp4DurationSeconds(file)).toBe(10)
  })

  it('reads a version 1 header and a header before the media data', () => {
    const file = concat(ftyp, box('moov', concat(box('free', new Uint8Array(4)), mvhd(1, 90000, 450000))), box('mdat', new Uint8Array(8)))
    expect(mp4DurationSeconds(file)).toBe(5)
  })

  it('reads a buffer that is a view into a larger one', () => {
    const file = concat(ftyp, box('moov', mvhd(0, 600, 3000)))
    const padded = new Uint8Array(file.length + 16)
    padded.set(file, 16)
    expect(mp4DurationSeconds(padded.subarray(16))).toBe(5)
  })

  it('gives null for a file it cannot read, never throws', () => {
    expect(mp4DurationSeconds(new Uint8Array(0))).toBeNull()
    expect(mp4DurationSeconds(new TextEncoder().encode('<html>not a video</html>'))).toBeNull()
    expect(mp4DurationSeconds(concat(ftyp, box('mdat', new Uint8Array(16))))).toBeNull()
    expect(mp4DurationSeconds(concat(ftyp, box('moov', mvhd(0, 0, 3000))))).toBeNull()
    expect(mp4DurationSeconds(concat(ftyp, box('moov', mvhd(0, 1000, 0))))).toBeNull()
    const truncated = concat(ftyp, box('moov', mvhd(0, 1000, 5000)))
    expect(mp4DurationSeconds(truncated.subarray(0, truncated.length - 40))).toBeNull()
  })
})
