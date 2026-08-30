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
    expect(msg).toMatch(/not with your image/i)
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
