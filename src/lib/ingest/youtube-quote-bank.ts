/**
 * ENG-1820 (2/4) — a bank of EXACT quotes from a pasted YouTube video, for research to cite.
 *
 * Why it exists: the watch path's transcript is the video model's own, about a thousand words and
 * condensed whenever the speech runs past ~8 minutes. For a one-hour podcast that is a paraphrase,
 * and the carousel's "quotes" were paraphrase too (Aurum, 2 Nov: Amna rejected them for exactly
 * that). YouTube's own captions are the words as said, and the reel path already reads them
 * (`readYouTubeTranscript`, ~0.5¢). A cheap model picks the quotable lines; CODE then checks every
 * one is in the captions word for word, inside its own window, before it can reach a source.
 *
 * Never throws and never blocks the read: no captions, a slow vendor or a bad answer is an empty
 * bank, and research carries on with the watch transcript exactly as before.
 */
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'

import { GEMINI_VIDEO_CUT_MODEL, GEMINI_VIDEO_MODEL, callOpenRouterWithFinishReason, parseAIResponse } from '@/lib/ai/openrouter'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { isDeadModelPinError } from '@/lib/agent/watch-video'
import { transcriptParts } from '@/lib/clip-reel/youtube-storyboard'

import { readYouTubeTranscript, type TranscriptLine } from './youtube-moment'
import type { BankQuote } from './youtube-quote-bank-format'

export { formatQuoteBank, stamp, VERBATIM_QUOTES_LABEL, VIDEO_SUMMARY_LABEL, type BankQuote } from './youtube-quote-bank-format'

export const QUOTE_BANK_TAG = 'research.video-quote-bank'
const LEDGER_OPERATION = 'research_video_quote_bank'
/** Its Apify caption read, on its own line of the cost ledger (not the styled-reel bucket). */
export const QUOTE_BANK_APIFY_OPERATION = 'research_youtube_transcript'
/** The most quotes one video contributes. ~10 × 300 chars sits well inside the pinned excerpt. */
export const QUOTE_BANK_MAX = 10
/** A quote is a sentence or two: long enough to stand alone, short enough for a slide. */
export const QUOTE_WORDS = { min: 8, max: 70 } as const
/** How far from its stated start a quote may sit in the captions (the model's times drift). */
const WINDOW_BEFORE_SECONDS = 15
const WINDOW_AFTER_SECONDS = 120
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim()

const itemSchema = z.object({
  start: z.coerce.number().finite(),
  quote: z.string().min(1),
  speaker: z.string().nullish(),
})

/** Scripts written without spaces between words: counted and matched by character. */
const NO_SPACE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u
const NO_SPACE_CHARS = { min: 10, max: 160 } as const

/**
 * The figures a quote states, with what changes their meaning: a sign, a percent. The bank compares
 * words with punctuation dropped, so "growth of -50% per year" would otherwise pass captions that said
 * "growth of 50 per year" (review of #2223). PURE.
 */
function signedFigures(text: string): string[] {
  return [...text.matchAll(/(^|[^\p{L}\p{N}])([-−+]?)\s?[$€£]?(\d[\d.,]*)\s?(%|percent|per cent)?/giu)]
    .filter((m) => m[2] || m[4])
    .map((m) => `${m[2] ? (m[2] === '+' ? '+' : '-') : ''}${m[3].replace(/[.,]$/, '').replace(/,/g, '')}${m[4] ? '%' : ''}`)
}

/**
 * One quote, only when it holds: every one of its words, in order and contiguous, in the captions
 * near its stated time, and every signed or percent figure in it said that way too. PURE.
 */
export function verifyBankQuote(item: unknown, lines: readonly TranscriptLine[]): BankQuote | null {
  const parsed = itemSchema.safeParse(item)
  if (!parsed.success) return null
  const { start, quote } = parsed.data
  const near = lines.filter((l) => l.end > start - WINDOW_BEFORE_SECONDS && l.start < start + WINDOW_AFTER_SECONDS)
  if (near.length === 0) return null
  const said = near.map((l) => l.text).join(' ')
  let matchesLine: (line: string) => boolean
  if (NO_SPACE_SCRIPT.test(quote)) {
    // Chinese, Japanese, Thai: no spaces to count words by, and caption lines join with one.
    const chars = norm(quote).replace(/ /g, '')
    if (chars.length < NO_SPACE_CHARS.min || chars.length > NO_SPACE_CHARS.max) return null
    if (!norm(said).replace(/ /g, '').includes(chars)) return null
    const head = chars.slice(0, 4)
    matchesLine = (line) => norm(line).replace(/ /g, '').includes(head)
  } else {
    const words = norm(quote).split(' ').filter(Boolean)
    if (words.length < QUOTE_WORDS.min || words.length > QUOTE_WORDS.max) return null
    if (!` ${norm(said)} `.includes(` ${words.join(' ')} `)) return null
    const head = ` ${words.slice(0, 3).join(' ')} `
    matchesLine = (line) => ` ${norm(line)} `.includes(head)
  }
  const heard = new Set(signedFigures(said))
  if (signedFigures(quote).some((figure) => !heard.has(figure))) return null
  const named = (parsed.data.speaker ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
  const speaker = !named || /\b(unknown|unclear|unnamed|not sure|unidentified|n\/a)\b/i.test(named) ? null : named
  // Where the quote's first words really are — the matching line NEAREST its stated time, whole words
  // only — so its timestamp points at it rather than at an earlier line that merely contains them.
  const at = near
    .filter((l) => matchesLine(l.text))
    .sort((a, b) => Math.abs(a.start - start) - Math.abs(b.start - start))[0]?.start ?? start
  return { startSeconds: Math.max(0, Math.round(at)), quote: quote.replace(/\s+/g, ' ').trim().slice(0, 450), speaker }
}

/**
 * The model's answers as the code holds them: checked, one per moment (two quotes within 10 s are the
 * same moment), in the order said, at most {@link QUOTE_BANK_MAX}. Strongest-first order from each
 * part is respected when the cap bites. PURE.
 */
export function readQuoteBank(replies: readonly unknown[], lines: readonly TranscriptLine[]): BankQuote[] {
  const perPart = replies.map((raw) => {
    const list = z.array(z.unknown()).catch([]).parse((raw as { quotes?: unknown } | null)?.quotes)
    return list.map((item) => verifyBankQuote(item, lines)).filter((q): q is BankQuote => Boolean(q))
  })
  const kept: BankQuote[] = []
  // Round-robin across parts, so a long video's later half is not crowded out by its first.
  for (let rank = 0; kept.length < QUOTE_BANK_MAX && perPart.some((p) => rank < p.length); rank += 1) {
    for (const part of perPart) {
      const q = part[rank]
      if (!q || kept.length >= QUOTE_BANK_MAX) continue
      if (kept.some((k) => Math.abs(k.startSeconds - q.startSeconds) < 10 || norm(k.quote) === norm(q.quote))) continue
      kept.push(q)
    }
  }
  return kept.sort((a, b) => a.startSeconds - b.startSeconds)
}

export function quoteBankSystem(perPart: number): string {
  return [
    'You read part of a long video\'s caption transcript (a podcast, an interview, a talk) for a news brand that will quote it on an Instagram carousel.',
    `List up to ${perPart} of this part's most QUOTABLE lines, strongest first: a clear point, a striking claim or number, a memorable answer, a line that stands on its own without the rest of the video. Never an intro, a sponsor read, small talk or a question that has no answer in it.`,
    `Each "quote" is ${QUOTE_WORDS.min}–${QUOTE_WORDS.max} words copied EXACTLY and CONTIGUOUSLY from the transcript — the same words in the same order, nothing left out, nothing added, nothing fixed. You may add punctuation and capitals only.`,
    '"start" is the time in seconds of the line where the quote begins, as written in the transcript.',
    '"speaker" is the name of the person saying it ONLY when the transcript makes it clear (they are introduced, or named just before, or it is their own introduction). Otherwise null. Never guess.',
    'Reply with JSON only: {"quotes": [{"start": seconds, "quote": "exact words", "speaker": "Name" | null}]}',
  ].join('\n')
}

const asTranscript = (lines: readonly TranscriptLine[]) => lines.map((l) => `[${Math.round(l.start)}s] ${l.text}`).join('\n')

type Call = typeof callOpenRouterWithFinishReason
type ReadTranscript = typeof readYouTubeTranscript

/**
 * Read the captions and build the bank. Bounded by `waitMs` overall; returns `[]` with a reason on
 * any failure. Costs are attributed to the workspace (Apify through the sink, OpenRouter through the
 * ledger) and ride inside the watch's existing charge.
 */
export async function buildYouTubeQuoteBank(
  url: string,
  options: {
    service: SupabaseClient
    workspaceId: string
    actorUserId: string
    waitMs: number
    call?: Call
    readTranscript?: ReadTranscript
  },
): Promise<{ bank: BankQuote[]; reason?: string }> {
  const until = Date.now() + options.waitMs
  const left = () => until - Date.now()
  try {
    const read = await (options.readTranscript ?? readYouTubeTranscript)(url, {
      waitMs: Math.min(60_000, Math.max(10_000, left() - 30_000)),
      sink: { service: options.service, workspaceId: options.workspaceId, actorUserId: options.actorUserId },
      operation: QUOTE_BANK_APIFY_OPERATION,
    })
    if (!read.ok) return { bank: [], reason: read.failed.reason }
    if (left() < 15_000) return { bank: [], reason: 'no time left to pick quotes' }
    const parts = transcriptParts(read.lines)
    const perPart = Math.max(4, Math.ceil(QUOTE_BANK_MAX / parts.length) + 2)
    const call = options.call ?? callOpenRouterWithFinishReason
    // ENG-2476 — read on Hydrogen (as the cuts, ENG-2464/2467). Should OpenRouter stop serving it (no
    // provider, as Neon on our organisation), every ask from then on goes to Argon, and a part whose
    // ask met it is asked of Argon once, when there is time.
    let current = GEMINI_VIDEO_CUT_MODEL
    const askPart = async (part: readonly TranscriptLine[], i: number): Promise<unknown | null> => {
      const model = current
      try {
        const completion = await call(
          quoteBankSystem(perPart),
          `Part ${i + 1} of ${parts.length} of the transcript (each line starts with its time in seconds):\n${asTranscript(part)}`,
          {
            model, temperature: 0.2, maxTokens: 3_000, responseFormat: { type: 'json_object' }, reasoning: { effort: 'low' },
            timeout: Math.max(10_000, left() - 5_000), maxRetries: 1, tag: QUOTE_BANK_TAG, workspaceId: options.workspaceId,
          },
        )
        await recordOpenRouterCost(options.service, { workspaceId: options.workspaceId, actorUserId: options.actorUserId, operation: LEDGER_OPERATION, completion }).catch(() => null)
        return completion.finishReason === 'stop' ? parseAIResponse(completion.content) : null
      } catch (error) {
        if (model === GEMINI_VIDEO_MODEL || !isDeadModelPinError(error instanceof Error ? error.message : String(error))) return null
        if (current !== GEMINI_VIDEO_MODEL) console.warn(`[youtube-quote-bank] ${model} has no provider; asking ${GEMINI_VIDEO_MODEL} instead`)
        current = GEMINI_VIDEO_MODEL
        return left() < 30_000 ? null : askPart(part, i)
      }
    }
    const replies = await Promise.all(parts.map((part, i) => askPart(part, i)))
    const bank = readQuoteBank(replies, read.lines)
    return bank.length > 0 ? { bank } : { bank: [], reason: 'no quote held against the captions' }
  } catch (error) {
    return { bank: [], reason: error instanceof Error ? error.message : String(error) }
  }
}
