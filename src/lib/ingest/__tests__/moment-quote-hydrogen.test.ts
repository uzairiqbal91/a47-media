/**
 * ENG-2476 — the one-moment pick (`pickMoment`) and the YouTube quote bank ask Gemini Hydrogen, and
 * Argon once when OpenRouter cannot serve Hydrogen. Any other failure stays a plain failure.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: vi.fn(async () => ({ recorded: true })) }))

import { DEAD_MODEL_PIN_NOTE, GEMINI_VIDEO_CUT_MODEL, GEMINI_VIDEO_MODEL } from '@/lib/ai/openrouter'
import { pickMoment, type TranscriptLine } from '@/lib/ingest/youtube-moment'
import { buildYouTubeQuoteBank, quoteBankSystem } from '@/lib/ingest/youtube-quote-bank'

const LINES: TranscriptLine[] = [
  { start: 0, end: 5, text: 'selamat datang ke podcast kami hari ini' },
  { start: 5, end: 12, text: 'kerajaan akan menaikkan gaji minimum kepada dua ribu ringgit bulan depan' },
  { start: 12, end: 18, text: 'ini langkah besar untuk pekerja di seluruh negara kita' },
  { start: 18, end: 24, text: 'menteri berkata ia akan dilaksanakan secara berperingkat' },
  { start: 24, end: 30, text: 'terima kasih kerana menonton dan jumpa lagi' },
]
const STORY = 'Kerajaan naikkan gaji minimum kepada RM2,000'
const dead = new Error(`Failed API after 1 attempts. OpenRouter API error: 403 (${DEAD_MODEL_PIN_NOTE})`)
const modelsOf = (call: ReturnType<typeof vi.fn>) => call.mock.calls.map((c) => ((c as unknown[])[2] as { model: string }).model)
const reply = (body: unknown) => ({ content: JSON.stringify(body), finishReason: 'stop', model: 'm', usage: null, requestId: 'r', costUsd: 0.001 })
const moment = { start: 5, end: 24, quote: 'kerajaan akan menaikkan gaji minimum kepada dua ribu ringgit bulan depan' }

describe('pickMoment on Hydrogen (ENG-2476)', () => {
  it('asks Hydrogen, not Argon', async () => {
    expect(GEMINI_VIDEO_CUT_MODEL).toBe('google/gemini-4-hydrogen')
    const call = vi.fn(async () => reply(moment))
    const got = await pickMoment(LINES, STORY, { timeoutMs: 60_000, call: call as never })
    expect(got?.startSeconds).toBe(5)
    expect(modelsOf(call)).toEqual([GEMINI_VIDEO_CUT_MODEL])
  })

  it('keeps the prompt that asks for the words as said, and keeps the thinking low on Hydrogen', async () => {
    const call = vi.fn(async () => reply(moment))
    const got = await pickMoment(LINES, STORY, { timeoutMs: 60_000, call: call as never })
    expect(got?.quote).toContain('menaikkan gaji minimum')
    expect(String((call.mock.calls[0] as unknown[])[0])).toContain('in its own language')
    expect(((call.mock.calls[0] as unknown[])[2] as { reasoning?: unknown }).reasoning).toEqual({ effort: 'low' })
  })

  it('Hydrogen that cannot be served: asked of Argon once', async () => {
    const call = vi.fn().mockRejectedValueOnce(dead).mockResolvedValueOnce(reply(moment))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const got = await pickMoment(LINES, STORY, { timeoutMs: 60_000, call: call as never })
    warn.mockRestore()
    expect(got?.startSeconds).toBe(5)
    expect(modelsOf(call)).toEqual([GEMINI_VIDEO_CUT_MODEL, GEMINI_VIDEO_MODEL])
  })

  it('Argon failing too is the plain failure: never a loop', async () => {
    const call = vi.fn().mockRejectedValue(dead)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await pickMoment(LINES, STORY, { timeoutMs: 60_000, call: call as never })).toBeNull()
    warn.mockRestore()
    expect(modelsOf(call)).toEqual([GEMINI_VIDEO_CUT_MODEL, GEMINI_VIDEO_MODEL])
  })

  it('any other failure (a timeout, a moderation 403) is not sent to Argon', async () => {
    const call = vi.fn().mockRejectedValue(new Error('Failed API after 1 attempts. OpenRouter API error: 403'))
    expect(await pickMoment(LINES, STORY, { timeoutMs: 60_000, call: call as never })).toBeNull()
    expect(modelsOf(call)).toEqual([GEMINI_VIDEO_CUT_MODEL])
  })

  it('no Argon ask without the time to finish it', async () => {
    const call = vi.fn().mockRejectedValue(dead)
    expect(await pickMoment(LINES, STORY, { timeoutMs: 20_000, call: call as never })).toBeNull()
    expect(modelsOf(call)).toEqual([GEMINI_VIDEO_CUT_MODEL])
  })
})

describe('YouTube quote bank on Hydrogen (ENG-2476)', () => {
  const opts = { service: {} as SupabaseClient, workspaceId: 'ws', actorUserId: 'u', waitMs: 120_000 }
  const readTranscript = vi.fn(async () => ({ ok: true as const, lines: LINES }))
  const quotes = { quotes: [{ start: 5, quote: 'Kerajaan akan menaikkan gaji minimum kepada dua ribu ringgit bulan depan.', speaker: null }] }

  it('asks Hydrogen, and the quote stays in the words said', async () => {
    const call = vi.fn(async () => reply(quotes))
    const got = await buildYouTubeQuoteBank('https://youtu.be/x', { ...opts, readTranscript: readTranscript as never, call: call as never })
    expect(modelsOf(call)).toEqual([GEMINI_VIDEO_CUT_MODEL])
    expect(got.bank[0]?.quote).toContain('menaikkan gaji minimum')
    expect(quoteBankSystem(4)).toContain('copied EXACTLY')
  })

  it('Hydrogen that cannot be served: that part is asked of Argon once', async () => {
    const call = vi.fn().mockRejectedValueOnce(dead).mockResolvedValueOnce(reply(quotes))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const got = await buildYouTubeQuoteBank('https://youtu.be/x', { ...opts, readTranscript: readTranscript as never, call: call as never })
    warn.mockRestore()
    expect(modelsOf(call)).toEqual([GEMINI_VIDEO_CUT_MODEL, GEMINI_VIDEO_MODEL])
    expect(got.bank).toHaveLength(1)
  })

  it('once one part finds Hydrogen not served, the other parts go straight to Argon', async () => {
    const long: TranscriptLine[] = Array.from({ length: 2400 }, (_, n) => ({ start: n * 6, end: n * 6 + 6, text: `baris ${n} kerajaan akan menaikkan gaji minimum kepada dua ribu ringgit` }))
    const read = vi.fn(async () => ({ ok: true as const, lines: long }))
    let first = true
    const call = vi.fn(async (_s: string, _u: string, o: { model: string }) => {
      if (o.model === GEMINI_VIDEO_CUT_MODEL && first) { first = false; throw dead }
      if (o.model === GEMINI_VIDEO_CUT_MODEL) await new Promise((r) => setTimeout(r, 5))
      return reply({ quotes: [] })
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await buildYouTubeQuoteBank('https://youtu.be/x', { ...opts, readTranscript: read as never, call: call as never })
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
    expect(modelsOf(call)).toContain(GEMINI_VIDEO_MODEL)
  })

  it('Argon failing too, or any other failure: an empty bank, never a loop', async () => {
    const both = vi.fn().mockRejectedValue(dead)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect((await buildYouTubeQuoteBank('https://youtu.be/x', { ...opts, readTranscript: readTranscript as never, call: both as never })).bank).toEqual([])
    warn.mockRestore()
    expect(modelsOf(both)).toEqual([GEMINI_VIDEO_CUT_MODEL, GEMINI_VIDEO_MODEL])
    const other = vi.fn().mockRejectedValue(new Error('timeout'))
    expect((await buildYouTubeQuoteBank('https://youtu.be/x', { ...opts, readTranscript: readTranscript as never, call: other as never })).bank).toEqual([])
    expect(modelsOf(other)).toEqual([GEMINI_VIDEO_CUT_MODEL])
  })
})
