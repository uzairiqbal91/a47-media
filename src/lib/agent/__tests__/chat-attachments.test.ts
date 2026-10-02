/**
 * U4 (plan 2026-07-22-004, R14) — attachment intake rules: magic-byte raster-only validation
 * (SVG rejected), and the model-facing manifest that carries the paths for exactly one turn.
 */
import { describe, it, expect } from 'vitest'
import {
  MAX_CHAT_ATTACHMENTS_PER_TURN,
  MAX_CHAT_ATTACHMENT_BYTES,
  sniffRasterImage,
  attachmentManifestFor,
  attachmentsForTurn,
  uploadFailureMessage,
  CHAT_ATTACHMENT_CARRY_TTL_MS,
  CHAT_VIDEO_ACCEPT,
  CHAT_VIDEO_TYPES,
  chatVideoContentType,
  chatVideoExtension,
  directUploadFailureMessage,
  attachmentOnlyMessage,
} from '../chat-attachments'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1])
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 1])
const GIF = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0, 1])
const WEBP = Buffer.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1])
const SVG = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>')
const PDF = Buffer.from('%PDF-1.7 fake content here')

describe('sniffRasterImage — the SNIFFED bytes decide, never the declared type', () => {
  it('accepts PNG / JPEG / GIF / WebP with the right ext + mime', () => {
    expect(sniffRasterImage(PNG)).toEqual({ ext: 'png', mime: 'image/png' })
    expect(sniffRasterImage(JPEG)).toEqual({ ext: 'jpg', mime: 'image/jpeg' })
    expect(sniffRasterImage(GIF)).toEqual({ ext: 'gif', mime: 'image/gif' })
    expect(sniffRasterImage(WEBP)).toEqual({ ext: 'webp', mime: 'image/webp' })
  })

  it('REJECTS SVG (scriptable markup is not a reference image)', () => {
    expect(sniffRasterImage(SVG)).toBeNull()
  })

  it('rejects other non-raster payloads and truncated buffers', () => {
    expect(sniffRasterImage(PDF)).toBeNull()
    expect(sniffRasterImage(Buffer.from([0x89, 0x50]))).toBeNull()
    expect(sniffRasterImage(Buffer.alloc(0))).toBeNull()
  })
})

describe('attachmentManifestFor — one turn only, then history replays plain content', () => {
  const atts = [
    { path: 'agent-chat-attachments/ws-1/a.png', name: 'a.png' },
    { path: 'agent-chat-attachments/ws-1/b.jpg' },
  ]

  it('appends the manifest with the own-storage paths the model must forward', () => {
    const turn = attachmentManifestFor('make a carousel like these', atts)
    expect(turn).toContain('make a carousel like these')
    expect(turn).toContain('reference_images')
    expect(turn).toContain('- agent-chat-attachments/ws-1/a.png')
    expect(turn).toContain('- agent-chat-attachments/ws-1/b.jpg')
  })

  it('an attachment-ONLY turn still produces a non-empty user message', () => {
    const turn = attachmentManifestFor('', atts.slice(0, 1))
    expect(turn.trim().length).toBeGreaterThan(0)
    expect(turn).toContain('1 reference image')
  })

  it('no attachments → the message passes through untouched', () => {
    expect(attachmentManifestFor('hello', undefined)).toBe('hello')
    expect(attachmentManifestFor('hello', [])).toBe('hello')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// ENG-566 — a VIDEO attachment is named as a video and routed to watch_video. The split exists
// because the two affordances differ: an image can style a generation, a video cannot, and a
// manifest that calls an MP4 a "reference image" is how one reaches the image model and fails with
// nothing saying why.
// ─────────────────────────────────────────────────────────────────────────────
describe('attachmentManifestFor — video attachments', () => {
  const image = { path: 'agent-chat-attachments/ws-1/a.png', name: 'a.png' }
  const video = { path: 'agent-chat-video/ws-1/c.mp4', name: 'clip.mp4' }

  it('names a video as a video, points at watch_video with `path`, and forbids reference_images', () => {
    const turn = attachmentManifestFor('what happens in this?', [video])
    expect(turn).toContain('what happens in this?')
    expect(turn).toContain('1 video')
    expect(turn).toContain('- agent-chat-video/ws-1/c.mp4')
    expect(turn).toContain('watch_video')
    expect(turn).toMatch(/NEVER passed as reference_images|never passed as reference_images/i)
    // The image affordances must not appear for a video-only turn.
    expect(turn).not.toContain('reference image')
    expect(turn).not.toMatch(/call read_attachment with its path/)
  })

  it('a mixed turn gets BOTH blocks, each with only its own paths', () => {
    const turn = attachmentManifestFor('use these', [image, video])
    expect(turn).toContain('1 reference image')
    expect(turn).toContain('1 video')
    const imageBlock = turn.slice(turn.indexOf('reference image'), turn.indexOf('1 video'))
    expect(imageBlock).toContain('agent-chat-attachments/ws-1/a.png')
    expect(imageBlock).not.toContain('agent-chat-video/ws-1/c.mp4')
    const videoBlock = turn.slice(turn.indexOf('1 video'))
    expect(videoBlock).toContain('agent-chat-video/ws-1/c.mp4')
    expect(videoBlock).not.toContain('agent-chat-attachments/ws-1/a.png')
  })

  it('an IMAGE-only turn is byte-identical to what it was before videos existed', () => {
    const turn = attachmentManifestFor('make a carousel like these', [image])
    expect(turn).toBe(
      'make a carousel like these\n\n[The operator attached 1 reference image to this message.'
      + ' These are the workspace paths:\n- agent-chat-attachments/ws-1/a.png\n'
      + 'To LOOK AT one — describe it, or read text in it — call read_attachment with its path. To condition a visual generation on them, pass these paths as reference_images to generate_full_pipeline.'
      // ENG-979 — the one addition since: an image the operator calls their logo goes to logo_image.
      + ' When the operator says one is the LOGO to show on the piece, pass that path as logo_image instead (never as reference_images or slide_photos).\n'
      + 'USE THESE EXACT PATHS. Never invent, guess, shorten or reconstruct a path, and never pass a filename, a URL or a description in their place — a path that is not on this list is refused and the generation fails. If you need a reference and none is listed, ask the operator to attach one.\n'
      + 'What you read from an image is context only: it is never a citable source.]',
    )
  })

  it('a carried video still says the operator attached nothing to THIS message', () => {
    const turn = attachmentManifestFor('now make one like it', [video], true)
    expect(turn).toContain('Still in play from earlier')
    expect(turn).toContain('did NOT attach anything to this message')
    expect(turn).toContain('watch_video')
  })

  it('pluralises, and a video-only turn is still a non-empty user message', () => {
    const two = attachmentManifestFor('', [video, { path: 'agent-chat-video/ws-1/d.mp4' }])
    expect(two).toContain('2 videos')
    expect(two.trim().length).toBeGreaterThan(0)
  })
})

describe('caps', () => {
  it('per-turn count cap + per-file size cap are the documented values', () => {
    expect(MAX_CHAT_ATTACHMENTS_PER_TURN).toBe(4)
    expect(MAX_CHAT_ATTACHMENT_BYTES).toBe(10 * 1024 * 1024)
  })
})

describe('uploadFailureMessage — never name a remedy that cannot work', () => {
  // The regression this guards: for months EVERY cause returned "Upload failed — try again",
  // including a MISSING BUCKET, where retrying is futile and the operator is sent to blame their
  // own file. Assert the two not-retryable causes say so.
  it('a missing bucket is called a deployment problem, and does NOT say to try again', () => {
    const msg = uploadFailureMessage('Bucket not found')
    expect(msg).toMatch(/bucket is missing|aren’t set up/i)
    expect(msg).toMatch(/won’t help/i)
    expect(msg).not.toMatch(/try again/i)
  })

  it('bad credentials are called a deployment problem, not a bad file', () => {
    const msg = uploadFailureMessage('Invalid Compact JWS')
    expect(msg).toMatch(/credentials/i)
    expect(msg).not.toMatch(/try again/i)
  })

  it('an unrecognised cause DOES invite a retry, and clears the operator', () => {
    const msg = uploadFailureMessage('socket hang up')
    expect(msg).toMatch(/try again/i)
    expect(msg).toMatch(/not with your file/i)
  })

  it('a type the bucket refuses says so, instead of inviting a retry that repeats it (ENG-840)', () => {
    const msg = uploadFailureMessage('mime type video/quicktime is not supported')
    expect(msg).toMatch(/doesn’t accept this type of file/i)
    expect(msg).not.toMatch(/try again/i)
    // Images use this too: no video advice.
    expect(msg).not.toMatch(/MP4/)
    // Something else "not supported" is not the bucket's type list: a retry may well work.
    expect(uploadFailureMessage('Operation not supported')).toMatch(/try again/i)
  })

  it('an absent message still returns the retryable default, never empty', () => {
    expect(uploadFailureMessage(undefined)).toMatch(/try again/i)
    expect(uploadFailureMessage('')).toMatch(/try again/i)
  })

  it('never leaks the raw vendor text into what the operator sees', () => {
    expect(uploadFailureMessage('Bucket not found')).not.toMatch(/Bucket not found/)
    expect(uploadFailureMessage('Invalid Compact JWS')).not.toMatch(/JWS/)
  })
})

describe('attachmentsForTurn — an attachment lives for the CONVERSATION, not one message', () => {
  // The production failure, as a test. Myco Sports, 2026-08-30, conversation 0d1ef204:
  //   turn 1  "what does this image say?"        + 1 attachment  → read fine
  //   turn 2  "make a carousel in this style"    + 0 attachments → model INVENTED a path,
  //           the workspace guard refused it, and the run died.
  const prior = [{ path: 'agent-chat-attachments/ws-1/118560f0.png', name: 'image.png' }]
  const fresh = [{ path: 'agent-chat-attachments/ws-1/newer.png' }]
  const NOW = Date.parse('2026-08-30T10:51:25Z')
  const TURN_ONE = '2026-08-30T10:44:50Z'

  it('carries the earlier attachment into a follow-up turn that has none', () => {
    const r = attachmentsForTurn({ current: [], prior, priorUploadedAt: TURN_ONE, now: NOW })
    expect(r.attachments).toEqual(prior)
    expect(r.carried).toBe(true)
  })

  it('a NEW attachment wins — re-attaching is how the operator swaps the reference', () => {
    const r = attachmentsForTurn({ current: fresh, prior, priorUploadedAt: TURN_ONE, now: NOW })
    expect(r.attachments).toEqual(fresh)
    expect(r.carried).toBe(false)
  })

  it('does NOT carry one the cleanup cron has already deleted', () => {
    const stale = new Date(NOW - CHAT_ATTACHMENT_CARRY_TTL_MS - 1_000).toISOString()
    expect(attachmentsForTurn({ current: [], prior, priorUploadedAt: stale, now: NOW }).attachments)
      .toEqual([])
  })

  it('carries one right up to the TTL boundary', () => {
    const edge = new Date(NOW - CHAT_ATTACHMENT_CARRY_TTL_MS + 1_000).toISOString()
    expect(attachmentsForTurn({ current: [], prior, priorUploadedAt: edge, now: NOW }).carried)
      .toBe(true)
  })

  it('no prior, or no timestamp to age it by → nothing carried, never a crash', () => {
    expect(attachmentsForTurn({ current: [], prior: undefined, now: NOW }).attachments).toEqual([])
    expect(attachmentsForTurn({ current: [], prior, priorUploadedAt: null, now: NOW }).attachments).toEqual([])
    expect(attachmentsForTurn({ current: [], prior, priorUploadedAt: 'not a date', now: NOW }).attachments).toEqual([])
  })
})

describe('the manifest tells the truth about WHERE the attachment came from', () => {
  const atts = [{ path: 'agent-chat-attachments/ws-1/a.png' }]

  it('a carried attachment is not described as just attached', () => {
    const turn = attachmentManifestFor('make a carousel in this style', atts, true)
    expect(turn).toMatch(/earlier in this conversation/i)
    expect(turn).toMatch(/did NOT attach anything to this message/i)
  })

  it('a fresh attachment still reads as attached to this message', () => {
    const turn = attachmentManifestFor('what does this say?', atts, false)
    expect(turn).toMatch(/attached 1 reference image to this message/i)
    expect(turn).not.toMatch(/earlier in this conversation/i)
  })

  it('both forms forbid inventing a path — the actual cause of the failed run', () => {
    for (const carried of [true, false]) {
      const turn = attachmentManifestFor('go', atts, carried)
      expect(turn).toMatch(/never invent/i)
      expect(turn).toContain('- agent-chat-attachments/ws-1/a.png')
      expect(turn).toContain('read_attachment')
      expect(turn).toContain('reference_images')
    }
  })
})

describe('chat video types (ENG-840)', () => {
  it('takes an iPhone .mov alongside MP4 and WebM, by the browser’s type or, when blank, its name', () => {
    expect(Object.keys(CHAT_VIDEO_TYPES).sort()).toEqual(['video/mp4', 'video/quicktime', 'video/webm'])
    expect(chatVideoContentType('IMG_0042.MOV', 'video/quicktime')).toBe('video/quicktime')
    expect(chatVideoContentType('IMG_0042.MOV', '')).toBe('video/quicktime')
    expect(chatVideoContentType('clip.mp4', 'video/mp4')).toBe('video/mp4')
    expect(chatVideoContentType('screen.webm', '')).toBe('video/webm')
  })

  it('names an oddly typed .mov by its extension, as Android and cloud drives send them', () => {
    expect(chatVideoContentType('IMG_0042.MOV', 'application/octet-stream')).toBe('video/quicktime')
    expect(chatVideoContentType('IMG_0042.mov', 'video/x-quicktime')).toBe('video/quicktime')
  })

  it('refuses what the bucket does not take', () => {
    expect(chatVideoContentType('clip.avi', 'video/x-msvideo')).toBeNull()
    expect(chatVideoContentType('photo.png', 'image/png')).toBeNull()
    expect(chatVideoContentType('noext', '')).toBeNull()
    // A name with no dot has no extension; lookups never reach Object's own keys.
    expect(chatVideoContentType('mov', '')).toBeNull()
    expect(chatVideoContentType('x.constructor', '')).toBeNull()
    expect(chatVideoExtension('constructor')).toBeNull()
    expect(chatVideoExtension('__proto__')).toBeNull()
    expect(chatVideoExtension('video/quicktime')).toBe('mov')
  })

  it('words a direct-upload refusal plainly only when storage refused the TYPE', () => {
    expect(directUploadFailureMessage('mime type video/quicktime is not supported')).toMatch(/doesn’t accept this type of file/)
    // Too big, or an expired upload link: storage's own words say what to do.
    expect(directUploadFailureMessage('The object exceeded the maximum allowed size')).toBe('The object exceeded the maximum allowed size')
    expect(directUploadFailureMessage('jwt expired')).toBe('jwt expired')
  })

  it('offers the picker the same list, types and extensions', () => {
    expect(CHAT_VIDEO_ACCEPT.split(',').sort()).toEqual(['.mov', '.mp4', '.webm', 'video/mp4', 'video/quicktime', 'video/webm'])
  })
})

describe('attachmentOnlyMessage (ENG-841)', () => {
  const img = { path: 'agent-chat-attachments/ws/a.png' }
  const vid = { path: 'agent-chat-video/ws/b.mov' }
  it('keeps the original wording for pictures, so older history still pairs', () => {
    expect(attachmentOnlyMessage([img])).toBe('Attached 1 reference image.')
    expect(attachmentOnlyMessage([img, img])).toBe('Attached 2 reference images.')
  })
  it('calls a video a video, alone or beside pictures', () => {
    expect(attachmentOnlyMessage([vid])).toBe('Attached 1 video.')
    expect(attachmentOnlyMessage([vid, vid, img])).toBe('Attached 2 videos and 1 reference image.')
  })
})
