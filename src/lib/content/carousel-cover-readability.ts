/**
 * ENG-1804 (production, A47 News `bb5032cc`, 31 Oct): a painted cover's navy headline read on the
 * pale sky, but half of it ("drives face", "and", "changes") sat on a dark green road sign in the
 * real photo and almost disappeared. The word check passed it: a vision model reads low-contrast
 * letters a person on a phone cannot. No check looked at contrast on a painted cover (the style-set
 * readability check, ENG-1732/1754, runs only on style-set refines).
 *
 * So the shipped cover is looked at once more, for words too close in colour to what is behind them,
 * and each word the look names is found and measured in pixels (`measureFlaggedLines`). Only a word
 * MEASURED below its bar (4.5:1, 3:1 for large letters) on its ground is flagged on the cover and
 * holds an unattended publish (`publish-headless`), so a person looks before it goes out. A word that
 * could not be found or measured (words over a busy photo have no single ground) is recorded, never
 * held on the look's word alone (review: the look alone names a readable line now and then); and a
 * finding look that fails is no verdict, like an unread look.
 *
 * Measured 3 Nov on the production cover and 11 staging painted covers, two runs each (Gemini Flash
 * look, then the measure): the production cover flagged exactly "drives face", "and", "changes" both
 * times (~15 s); 10 of the 11 staging covers clean both times; the 11th (Bursa cover, orange words on
 * cream, measured 1.9:1) flagged once of two — a real low-contrast line.
 */
import sharp from 'sharp'

import { callOpenRouterVisionWithFinishReason, GEMINI_FLASH_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { measureFlaggedLines } from '@/lib/brand/text-contrast'

/** The cover's review code: words on it a reader would struggle to read on their ground. A publish hold. */
export const COVER_WORDS_HARD_TO_READ_CODE = 'cover_words_hard_to_read'
/**
 * ENG-2036 — the same, on any other painted slide, still so after its one repaint. A publish hold.
 * Every painted slide is looked at now, not only the cover: a photo slide's painted headline went
 * near-black over the dark part of its photo (A47 News `b5c7dbd3`, 11 Nov, slide 4).
 */
export const SLIDE_WORDS_HARD_TO_READ_CODE = 'slide_words_hard_to_read'
/** The check's whole ceiling (the look, then the finding look the measure needs), and the least time worth starting it with. */
export const COVER_READABILITY_TIMEOUT_MS = 30_000
export const COVER_READABILITY_MIN_MS = 12_000
/** The least of that left for the finding look once the look has named words; less, and nothing is measured. */
export const COVER_READABILITY_MEASURE_MIN_MS = 6_000

const READABLE_COVER_SYSTEM = [
  'You check whether the words on an Instagram carousel slide can be read.',
  'List the words a reader would struggle to read on a phone because their colour is too close to the colour behind them: words over a part of the picture as dark (or as light) as the letters themselves.',
  'Ignore words that read clearly. Ignore small print in logos, signs, labels or text that is part of the photo itself.',
  'Reply as JSON: {"hardToRead":["…"]}, each item the words as they appear on the slide, at most 5 items, and an empty list when every word reads clearly.',
].join('\n')

export type CoverReadability =
  | {
      status: 'checked'
      /** The words the look named. */
      looked: string[]
      /** Of those, the words measured below their bar on their ground: what is flagged and held. */
      hardToRead: string[]
      /** The words that could not be found or measured: recorded, not held. */
      unmeasured: string[]
    }
  | { status: 'unavailable'; reason: string }

/** The look alone: the words it names, or null when it could not be read. */
export type CoverReadabilityLook = (png: Buffer, options: { timeoutMs: number; attribution?: CostAttribution }) => Promise<string[] | null>

const lookAtCover: CoverReadabilityLook = async (png, options) => {
  const jpeg = (await sharp(png).resize(768, 768, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer()).toString('base64')
  const completion = await callOpenRouterVisionWithFinishReason(
    READABLE_COVER_SYSTEM,
    [{ base64: jpeg, mimeType: 'image/jpeg', label: 'Slide' }],
    'Which words on this slide are hard to read?',
    {
      model: GEMINI_FLASH_MODEL,
      temperature: 0,
      // ENG-1732 — at 400 tokens this kind of reply came back cut short.
      maxTokens: 1500,
      timeout: options.timeoutMs,
      // One attempt: the paint stage's time is what is left.
      maxRetries: 1,
      responseFormat: { type: 'json_object' },
      tag: 'carousel.cover-readable',
      ...(options.attribution ? { attribution: options.attribution } : {}),
    },
  )
  if (completion.finishReason !== 'stop') return null
  const reply = parseAIResponse<{ hardToRead?: unknown }>(completion.content)
  if (!Array.isArray(reply?.hardToRead)) return null
  return reply.hardToRead
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.replace(/\s+/g, ' ').trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, 5)
}

/**
 * The cover's words that are hard to read on their ground, measured, within `timeoutMs` for both
 * looks together. Never throws: a look that cannot run is `unavailable` (no verdict, nothing flagged —
 * the word check still stands).
 */
export async function coverWordsHardToRead(
  png: Buffer,
  options: {
    timeoutMs: number
    attribution?: CostAttribution
    look?: CoverReadabilityLook
    measure?: typeof measureFlaggedLines
    now?: () => number
  },
): Promise<CoverReadability> {
  if (!process.env.OPENROUTER_API_KEY?.trim() && !options.look) return { status: 'unavailable', reason: 'vision not configured' }
  const now = options.now ?? Date.now
  const endsAt = now() + options.timeoutMs
  try {
    const looked = await (options.look ?? lookAtCover)(png, {
      timeoutMs: Math.max(1_000, options.timeoutMs - COVER_READABILITY_MEASURE_MIN_MS),
      attribution: options.attribution,
    })
    if (looked === null) return { status: 'unavailable', reason: 'readability look could not be read' }
    if (looked.length === 0) return { status: 'checked', looked, hardToRead: [], unmeasured: [] }
    const left = endsAt - now()
    if (left < COVER_READABILITY_MEASURE_MIN_MS) return { status: 'unavailable', reason: 'no time left to measure the words the look named' }
    const measured = await (options.measure ?? measureFlaggedLines)(png, looked, {
      attribution: options.attribution,
      timeoutMs: left,
      maxRetries: 1,
      tag: 'carousel.cover-readable-locate',
      requireFinished: true,
    })
    if (!measured) return { status: 'unavailable', reason: 'the named words could not be found to measure' }
    return {
      status: 'checked',
      looked,
      hardToRead: measured.filter((entry) => entry.contrast !== null && entry.contrast < entry.bar).map((entry) => entry.line),
      unmeasured: measured.filter((entry) => entry.contrast === null).map((entry) => entry.line),
    }
  } catch (error) {
    return { status: 'unavailable', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }
  }
}
