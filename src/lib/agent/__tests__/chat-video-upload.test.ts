/**
 * ENG-566 — the two decisions the direct-to-storage upload turns on, and the video sniffer.
 *
 * `parseUploadObjectPath` is a security boundary, not a formatter: the caller supplies the path,
 * and the route's failure mode on a bad sniff is a DELETE. A missing workspace-prefix check would
 * let one client name another client's object and have us remove it.
 */
import { describe, it, expect } from 'vitest'
import { parseUploadObjectPath, totalBytesFromContentRange, HEAD_BYTES } from '@/lib/agent/chat-video-upload'
import { MAX_CHAT_VIDEO_BYTES, sniffVideo } from '@/lib/agent/chat-attachments'

const WS = '11111111-1111-1111-1111-111111111111'
const SIBLING = '22222222-2222-2222-2222-222222222222'
const OBJ = '9f3b2c1d-0000-4000-8000-abcdefabcdef'

describe('parseUploadObjectPath — the workspace prefix is the tenant boundary', () => {
  it('accepts exactly what the upload route mints', () => {
    expect(parseUploadObjectPath(`${WS}/${OBJ}.mp4`, WS)).toBe(`${WS}/${OBJ}.mp4`)
    expect(parseUploadObjectPath(`${WS}/${OBJ}.webm`, WS)).toBe(`${WS}/${OBJ}.webm`)
    // An iPhone .mov (ENG-840).
    expect(parseUploadObjectPath(`${WS}/${OBJ}.mov`, WS)).toBe(`${WS}/${OBJ}.mov`)
    expect(parseUploadObjectPath(`${WS}/${OBJ}.avi`, WS)).toBeNull()
    // The answer is the key the route minted (lowercase), never the caller's casing.
    expect(parseUploadObjectPath(`${WS.toUpperCase()}/${OBJ.toUpperCase()}.mov`, WS)).toBe(`${WS}/${OBJ}.mov`)
  })

  it('REFUSES a sibling workspace’s object — the request’s effect is a delete', () => {
    expect(parseUploadObjectPath(`${SIBLING}/${OBJ}.mp4`, WS)).toBeNull()
  })

  it.each([
    ['traversal', `${WS}/../${SIBLING}/${OBJ}.mp4`],
    ['absolute', `/${WS}/${OBJ}.mp4`],
    ['a nested path', `${WS}/sub/${OBJ}.mp4`],
    ['an image extension', `${WS}/${OBJ}.png`],
    ['no extension', `${WS}/${OBJ}`],
    ['a non-uuid object name', `${WS}/not-a-uuid.mp4`],
    ['a bucket-qualified path', `agent-chat-video/${WS}/${OBJ}.mp4`],
    ['empty', ''],
  ])('refuses %s', (_label, path) => {
    expect(parseUploadObjectPath(path, WS)).toBeNull()
  })

  it('refuses a non-string, and anything absurdly long', () => {
    expect(parseUploadObjectPath(null, WS)).toBeNull()
    expect(parseUploadObjectPath(42, WS)).toBeNull()
    expect(parseUploadObjectPath(`${WS}/${OBJ}.mp4`.padEnd(600, 'x'), WS)).toBeNull()
  })

  it('is case-insensitive about the ids, since storage keys are hex either way', () => {
    expect(parseUploadObjectPath(`${WS.toUpperCase()}/${OBJ}.mp4`, WS)).toBe(`${WS.toUpperCase()}/${OBJ}.mp4`)
  })
})

describe('totalBytesFromContentRange — the size that is not a claim', () => {
  it('reads the total after the slash', () => {
    expect(totalBytesFromContentRange('bytes 0-65535/7384384')).toBe(7_384_384)
    expect(totalBytesFromContentRange('bytes 0-11/12')).toBe(12)
  })

  it('is null when the header is absent, unknown-length, or junk', () => {
    expect(totalBytesFromContentRange(null)).toBeNull()
    expect(totalBytesFromContentRange(undefined)).toBeNull()
    expect(totalBytesFromContentRange('bytes 0-65535/*')).toBeNull()
    expect(totalBytesFromContentRange('nonsense')).toBeNull()
    expect(totalBytesFromContentRange('bytes 0-0/0')).toBeNull()
  })
})

describe('sniffVideo — the SNIFFED bytes decide, never the declared type', () => {
  const ftyp = (brand: string) =>
    Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftyp'), Buffer.from(brand), Buffer.alloc(16)])

  it('accepts ISO base media (MP4, MOV, M4V all carry ftyp) as video/mp4', () => {
    expect(sniffVideo(ftyp('isom'))).toEqual({ ext: 'mp4', mime: 'video/mp4' })
    // An older QuickTime .mov with no ftyp starts with its first atom and a real box size (ENG-840).
    for (const atom of ['moov', 'mdat', 'wide', 'free', 'skip', 'pnot']) {
      const head = Buffer.alloc(16)
      head.writeUInt32BE(atom === 'wide' ? 8 : 4096, 0)
      head.write(atom, 4, 'latin1')
      expect(sniffVideo(head)).toEqual({ ext: 'mp4', mime: 'video/mp4' })
    }
    // Text that happens to say one of those words there is not a video: its "size" is ASCII.
    expect(sniffVideo(Buffer.from('The wide angle shot of the harbour'))).toBeNull()
    expect(sniffVideo(Buffer.from('<!--mdat--> not a video at all'))).toBeNull()
    expect(sniffVideo(ftyp('qt  '))).toEqual({ ext: 'mp4', mime: 'video/mp4' })
    expect(sniffVideo(ftyp('M4V '))).toEqual({ ext: 'mp4', mime: 'video/mp4' })
  })

  it('accepts WebM/Matroska by its EBML magic', () => {
    expect(sniffVideo(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]))).toEqual({ ext: 'webm', mime: 'video/webm' })
  })

  it('REJECTS an image, an HTML page, a zip and a truncated buffer', () => {
    expect(sniffVideo(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBeNull()
    expect(sniffVideo(Buffer.from('<html><body>login</body></html>'))).toBeNull()
    expect(sniffVideo(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]))).toBeNull()
    expect(sniffVideo(Buffer.alloc(3))).toBeNull()
    expect(sniffVideo(Buffer.alloc(0))).toBeNull()
  })

  it('a renamed file cannot smuggle itself in: only the bytes are consulted', () => {
    // The name and the declared type never reach this function; the payload is a PNG.
    expect(sniffVideo(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.alloc(64)]))).toBeNull()
  })
})

describe('the caps this pass ships', () => {
  it('200 MB per video, and a head read big enough for any container header', () => {
    expect(MAX_CHAT_VIDEO_BYTES).toBe(200 * 1024 * 1024)
    expect(HEAD_BYTES).toBe(64 * 1024)
  })
})
