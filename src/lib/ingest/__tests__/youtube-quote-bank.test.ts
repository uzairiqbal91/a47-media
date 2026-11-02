/**
 * ENG-1820 (2/4) — exact quotes from a pasted YouTube video. Every quote that reaches a source must be
 * in the captions word for word, near its own time; anything else never leaves this module.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: vi.fn(async () => ({ recorded: true })) }))

import {
  buildYouTubeQuoteBank,
  formatQuoteBank,
  readQuoteBank,
  stamp,
  verifyBankQuote,
  QUOTE_BANK_MAX,
} from '@/lib/ingest/youtube-quote-bank'
import type { TranscriptLine } from '@/lib/ingest/youtube-moment'

const LINES: TranscriptLine[] = [
  { start: 0, end: 4, text: 'welcome to beyond the prospectus my guest today is gary ting' },
  { start: 2700, end: 2706, text: 'the founders cannot treat the company like his atm machine' },
  { start: 2706, end: 2712, text: 'after the company is listed you answer to every shareholder' },
  { start: 3300, end: 3306, text: 'preparation for an ipo starts two years before you file' },
  { start: 3306, end: 3310, text: 'most founders underestimate that by a long way' },
]

describe('verifyBankQuote', () => {
  it('keeps a quote said word for word near its time, with punctuation and capitals added', () => {
    const q = verifyBankQuote({ start: 2700, quote: 'The founders cannot treat the company like his ATM machine after the company is listed.', speaker: 'Gary Ting' }, LINES)
    expect(q).toEqual({ startSeconds: 2700, quote: 'The founders cannot treat the company like his ATM machine after the company is listed.', speaker: 'Gary Ting' })
  })

  it('refuses a paraphrase, a fixed word, a quote far from its time, and one too short to stand alone', () => {
    expect(verifyBankQuote({ start: 2700, quote: 'Founders must not treat a listed company like their personal ATM machine.', speaker: null }, LINES)).toBeNull()
    expect(verifyBankQuote({ start: 2700, quote: 'The founders cannot treat the company like their ATM machine after the company is listed.', speaker: null }, LINES)).toBeNull()
    expect(verifyBankQuote({ start: 100, quote: 'The founders cannot treat the company like his ATM machine.', speaker: null }, LINES)).toBeNull()
    expect(verifyBankQuote({ start: 2700, quote: 'Like his ATM machine.', speaker: null }, LINES)).toBeNull()
  })

  it('drops a speaker the model was not sure of', () => {
    expect(verifyBankQuote({ start: 3300, quote: 'Preparation for an IPO starts two years before you file.', speaker: 'Unknown speaker' }, LINES)?.speaker).toBeNull()
  })

  it('a word that only STARTS another word is not a match ("ipo" is not "ipos")', () => {
    expect(verifyBankQuote({ start: 3300, quote: 'Most founders underestimate that by a long wa', speaker: null }, LINES)).toBeNull()
  })
})

describe('readQuoteBank and formatQuoteBank', () => {
  it('keeps checked quotes, one per moment, in the order said, at most the cap', () => {
    const replies = [
      { quotes: [
        { start: 3300, quote: 'Preparation for an IPO starts two years before you file.', speaker: null },
        { start: 2700, quote: 'The founders cannot treat the company like his ATM machine.', speaker: 'Gary Ting' },
        { start: 2701, quote: 'The founders cannot treat the company like his ATM machine.', speaker: 'Gary Ting' },
        { start: 9999, quote: 'words that were never said in this whole video at all', speaker: null },
      ] },
      null,
      { quotes: 'not a list' },
    ]
    const bank = readQuoteBank(replies, LINES)
    expect(bank.map((q) => q.startSeconds)).toEqual([2700, 3300])
    expect(bank.length).toBeLessThanOrEqual(QUOTE_BANK_MAX)
    expect(formatQuoteBank(bank)).toBe(
      '[45:00] Gary Ting: "The founders cannot treat the company like his ATM machine." [55:00] (speaker not named): "Preparation for an IPO starts two years before you file."',
    )
    expect(stamp(3723)).toBe('[1:02:03]')
  })
})

describe('buildYouTubeQuoteBank', () => {
  const service = {} as SupabaseClient
  const opts = { service, workspaceId: 'ws', actorUserId: 'u', waitMs: 120_000 }

  it('reads the captions, asks once per part, and returns only checked quotes', async () => {
    const readTranscript = vi.fn(async () => ({ ok: true as const, lines: LINES }))
    const call = vi.fn(async () => ({
      content: JSON.stringify({ quotes: [{ start: 2700, quote: 'The founders cannot treat the company like his ATM machine.', speaker: 'Gary Ting' }, { start: 10, quote: 'An invented line nobody said in the episode at all.', speaker: null }] }),
      finishReason: 'stop', model: 'm', usage: null, requestId: 'r', costUsd: 0.01,
    }))
    const got = await buildYouTubeQuoteBank('https://youtu.be/EqhHiUJE8d0', { ...opts, readTranscript: readTranscript as never, call: call as never })
    expect(got.bank).toHaveLength(1)
    expect(got.bank[0].speaker).toBe('Gary Ting')
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('no captions → an empty bank with the reason, never a throw', async () => {
    const readTranscript = vi.fn(async () => ({ ok: false as const, failed: { ok: false as const, code: 'unavailable' as const, reason: 'It has no transcript to find the moment in.' } }))
    const got = await buildYouTubeQuoteBank('https://youtu.be/x', { ...opts, readTranscript: readTranscript as never })
    expect(got).toEqual({ bank: [], reason: 'It has no transcript to find the moment in.' })
  })

  it('a model that throws → an empty bank, never a throw', async () => {
    const readTranscript = vi.fn(async () => ({ ok: true as const, lines: LINES }))
    const call = vi.fn(async () => { throw new Error('timeout') })
    const got = await buildYouTubeQuoteBank('https://youtu.be/x', { ...opts, readTranscript: readTranscript as never, call: call as never })
    expect(got.bank).toEqual([])
  })
})

describe('review of #2223 — what the word check alone let through', () => {
  const FIG: TranscriptLine[] = [
    { start: 100, end: 106, text: 'revenue showed growth of 50 per year for three years running' },
    { start: 200, end: 205, text: 'you know what i think about listing' },
    { start: 210, end: 215, text: 'so you know what we did was prepare for two whole years' },
  ]

  it('a sign or a percent the captions never said is refused; the same figure as said is kept', () => {
    expect(verifyBankQuote({ start: 100, quote: 'Revenue showed growth of -50% per year for three years running.', speaker: null }, FIG)).toBeNull()
    expect(verifyBankQuote({ start: 100, quote: 'Revenue showed growth of 50 per year for three years running.', speaker: null }, FIG)).not.toBeNull()
  })

  it('the timestamp is the matching line NEAREST the stated time, whole words only', () => {
    expect(verifyBankQuote({ start: 210, quote: 'So you know what we did was prepare for two whole years.', speaker: null }, FIG)?.startSeconds).toBe(210)
  })

  it('Chinese captions (no spaces between words) can hold a quote', () => {
    const zh: TranscriptLine[] = [{ start: 30, end: 36, text: '上市之后 创始人不能把公司当成自己的提款机' }]
    expect(verifyBankQuote({ start: 30, quote: '上市之后，创始人不能把公司当成自己的提款机。', speaker: null }, zh)).not.toBeNull()
    expect(verifyBankQuote({ start: 30, quote: '上市之后，创始人可以把公司当成自己的提款机。', speaker: null }, zh)).toBeNull()
  })
})
