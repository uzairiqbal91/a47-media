/**
 * ENG-1930 — a YouTube watch's caption hint: formatted with times, and never allowed to fail or hold
 * up the watch (no captions, a broken read and a slow read are all "no hint").
 */
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { captionHintText, readYouTubeCaptionHint } from '@/lib/agent/watch-video-run'

const SINK = { service: {} as SupabaseClient, workspaceId: 'ws', actorUserId: 'u' }
const URL = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'

describe('captionHintText', () => {
  it('stamps each line, hours only when there are hours, and drops blank lines', () => {
    expect(captionHintText([
      { start: 0, end: 2, text: '  Reid   Wiseman ' },
      { start: 75.6, end: 77, text: '' },
      { start: 3725, end: 3727, text: '$4.2 billion' },
    ])).toBe('[0:00] Reid Wiseman\n[1:02:05] $4.2 billion')
  })
})

describe('readYouTubeCaptionHint', () => {
  const LINES = [{ start: 1, end: 2, text: 'Hello' }]

  it('returns the captions as text when the track is in the language spoken', async () => {
    const read = vi.fn(async () => ({ ok: true as const, lines: LINES, language: 'en', spoken: 'en' }))
    await expect(readYouTubeCaptionHint(URL, SINK, { read })).resolves.toBe('[0:01] Hello')
  })

  it('ENG-1930: another language\'s track, or an unknown spoken language, is no hint', async () => {
    // Steve Jobs at Stanford, 5 Nov: the Arabic track came back for an English speech.
    const arabic = vi.fn(async () => ({ ok: true as const, lines: [{ start: 1, end: 2, text: 'مرحبا' }], language: 'ar', spoken: 'en' }))
    await expect(readYouTubeCaptionHint(URL, SINK, { read: arabic })).resolves.toBeNull()
    const foreignOnly = vi.fn(async () => ({ ok: true as const, lines: LINES, language: 'ar', spoken: null }))
    await expect(readYouTubeCaptionHint(URL, SINK, { read: foreignOnly })).resolves.toBeNull()
    const unnamed = vi.fn(async () => ({ ok: true as const, lines: LINES }))
    await expect(readYouTubeCaptionHint(URL, SINK, { read: unnamed })).resolves.toBeNull()
  })

  it('no captions, or a read that throws, is null', async () => {
    const none = vi.fn(async () => ({ ok: false as const, failed: { ok: false as const, code: 'unavailable' as const, reason: 'none' } }))
    await expect(readYouTubeCaptionHint(URL, SINK, { read: none })).resolves.toBeNull()
    const broken = vi.fn(async () => { throw new Error('boom') })
    await expect(readYouTubeCaptionHint(URL, SINK, { read: broken })).resolves.toBeNull()
  })

  it('a slow read is given up on at the wait, so the watch goes ahead without it', async () => {
    const slow = vi.fn(() => new Promise<never>(() => undefined))
    const started = Date.now()
    await expect(readYouTubeCaptionHint(URL, SINK, { read: slow, waitMs: 50 })).resolves.toBeNull()
    expect(Date.now() - started).toBeLessThan(1_000)
  })
})
