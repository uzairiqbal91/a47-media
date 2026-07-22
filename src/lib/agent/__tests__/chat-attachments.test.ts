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
