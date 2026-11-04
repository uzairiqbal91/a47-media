/**
 * ENG-1820 — the PURE half of the quote bank: its shape and how it is written into a source.
 * Kept apart from `youtube-quote-bank.ts` so the URL reader imports no vendor code with it.
 */
/** The label the writer and the claim judge read. Changed together with `sources.ts`'s video note. */
export const VERBATIM_QUOTES_LABEL = '[Verbatim quotes, exact words from the video\'s captions]'
export const VIDEO_SUMMARY_LABEL = '[Summary of the whole video, from watching it, not word for word]'

export interface BankQuote {
  /** Seconds from the start of the video. */
  startSeconds: number
  /** The words as said (the model's punctuation over the captions' words; the words are checked). */
  quote: string
  /** Who says it, when the transcript makes that clear; null otherwise. */
  speaker: string | null
}

/** `[45:21]` / `[1:02:03]`. PURE. */
export function stamp(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h > 0 ? `[${h}:${String(m).padStart(2, '0')}:${sec}]` : `[${m}:${sec}]`
}

/** One line, for a single-line excerpt: `[45:21] Gary Ting: "…" [47:02] (speaker not named): "…"`. PURE. */
export function formatQuoteBank(bank: readonly BankQuote[]): string {
  return bank
    .map((q) => `${stamp(q.startSeconds)} ${q.speaker ?? '(speaker not named)'}: "${q.quote.replace(/"/g, '\'')}"`)
    .join(' ')
}


/** The writing system most of a text's letters are in. PURE. */
export function dominantScript(text: string): 'latin' | 'cjk' | 'arabic' | 'other' | null {
  const counts = { latin: 0, cjk: 0, arabic: 0, other: 0 }
  for (const ch of text) {
    if (/\p{Script=Latin}/u.test(ch)) counts.latin++
    else if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(ch)) counts.cjk++
    else if (/\p{Script=Arabic}/u.test(ch)) counts.arabic++
    else if (/\p{L}/u.test(ch)) counts.other++
  }
  const [best, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0] as [keyof typeof counts, number]
  return n === 0 ? null : best
}

/**
 * ENG-1820 — keep only the quotes in the language the video is SPOKEN in. Staging, 3 Nov: Apple's
 * WWDC keynote carries dubbed caption tracks, the captions actor read the Chinese one, and an English
 * carousel was handed Chinese "exact quotes". The watch transcript is the model's reading of the
 * audio, so its writing system is the spoken one. Unknown either way keeps the bank. PURE.
 */
export function quotesInSpokenLanguage(bank: readonly BankQuote[], spokenTranscript: string): BankQuote[] {
  const spoken = dominantScript(spokenTranscript)
  if (!spoken) return [...bank]
  return bank.filter((q) => {
    const script = dominantScript(q.quote)
    return !script || script === spoken
  })
}
