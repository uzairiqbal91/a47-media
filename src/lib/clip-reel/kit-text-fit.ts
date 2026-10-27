/**
 * ENG-1664 — a styled page's words made to fit its style BEFORE it is drawn.
 *
 * Production, 25 Oct: all 8 pages of a morning video carousel warned "The headline is longer than its
 * space even at 70px; it is drawn whole", and every headline ran down over the video. The writer was
 * told a fixed 60 characters; the style's headline space held far fewer. Now each page's headline and
 * body are measured against the slot that draws them, in the face that draws them:
 *
 *  - a body that does not fit keeps its first whole sentences that do (free);
 *  - otherwise one cheap rewrite that only REMOVES words, to the space's measured size, is used when it
 *    fits and adds nothing (`onlyCutWords`: no new word, name or number);
 *  - otherwise the words are cut cleanly (`cutToFit`: between words at a clause break, a body by whole
 *    sentences), never inside a word.
 *
 * A shortened headline is the one the piece shows (`StyledMadePage.words`); a shortened body stays
 * whole in the caption. The writers are told each style's space up front (`styleSpaceFor`), and the
 * renderer keeps the same cut as its own last guard for every style page (`renderKitPage`).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { callOpenRouterWithFinishReason, parseAIResponse, type OpenRouterCompletion } from '@/lib/ai/openrouter'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { MINIMAL_REASONING, SMALL_JOB_MODEL } from '@/lib/ai/text-models'

import { onlyCutWords } from './reel-copy'
import type { ReelCostRef } from './reel-watch'
import { cutToFit, fitSlot, keepsClaimWords, kitSlotCapacity, measuredFaceRatio, pixelBox, sentencesOf, slotWords, type KitPageText } from './render-kit-page'
import { VIDEO_CANVAS, kitPageFor, reelPages, type KitPage, type VideoFormat, type VideoKit } from './video-kit'
import { kitFontFace } from './video-kit-fonts'
import { resolveVideoKit } from './video-kit-store'

export const FIT_WORDS_TAG = 'styled.fit_words'
export const FIT_WORDS_LEDGER_OPERATION = 'styled_fit_words'
/** A rewrite is only tried with at least this long left in the slot. */
const REWRITE_NEEDS_MS = 60_000

type FittedContent = 'headline' | 'body'
const FITTED: readonly FittedContent[] = ['headline', 'body']

export interface FitPageWordsParams {
  service: SupabaseClient
  workspaceId: string
  actorUserId: string
  page: KitPage
  format: VideoFormat
  text: KitPageText
  brandHeadingFont?: string
  costRefs: ReelCostRef[]
  timeLeft: () => number
  call?: typeof callOpenRouterWithFinishReason
}

/**
 * The page's words, each fitting its slot; `changed` names what was shortened (as the page now reads),
 * and `notes` say so for the person reviewing the video.
 */
export async function fitPageWords(params: FitPageWordsParams): Promise<{ text: KitPageText; changed: Partial<Record<FittedContent, string>>; notes: string[] }> {
  const { width: W, height: H } = VIDEO_CANVAS[params.format]
  let text = params.text
  const changed: Partial<Record<FittedContent, string>> = {}
  const notes: string[] = []
  for (const content of FITTED) {
    const slot = params.page.texts.find((s) => s.content === content)
    const words = text[content]?.replace(/\s+/g, ' ').trim()
    if (!slot || !words) continue
    const box = pixelBox(slot.box, W, H)
    const ratio = await measuredFaceRatio(kitFontFace(slot, params.brandHeadingFont), slot.weight >= 600 ? 700 : 400)
    const fits = (candidate: string) => fitSlot(slotWords(slot, { ...text, [content]: candidate }), slot, box, ratio).fitted
    if (fits(words)) continue
    let fitted = content === 'body' ? cutToFit(words, fits, { sentences: true }) : ''
    if (!fitted) {
      const capacity = await kitSlotCapacity(params.page, params.format, content, params.brandHeadingFont)
      const rewritten = capacity && params.timeLeft() > REWRITE_NEEDS_MS ? await shortenWords(params, content, words, capacity) : null
      fitted = rewritten && fits(rewritten) ? rewritten : cutToFit(words, fits, { sentences: content === 'body' })
    }
    // Nothing fits (or a cut would drop a "not" or a "says"): the words stay as written, and the
    // renderer leaves the slot empty and says so.
    if (!fitted || fitted === words) continue
    text = { ...text, [content]: fitted }
    changed[content] = fitted
    notes.push(`The ${content} was shortened to fit its space: "${fitted}".`)
  }
  return { text, changed, notes }
}

export type SpaceRole = 'cover' | 'inside' | 'reel'
/** How many characters a kind of page's headline and body hold in a style. */
export type StyleSpace = Partial<Record<SpaceRole, { headline?: number; body?: number }>>

/** ENG-1664 — the space each kind of page's headline and body has in this style (what a writer is told). */
export async function styleTextSpace(kit: VideoKit, format: VideoFormat): Promise<StyleSpace> {
  const space: StyleSpace = {}
  for (const role of (format === 'reel' ? ['reel'] : ['cover', 'inside']) as SpaceRole[]) {
    // ENG-1548 — a reel is written before its clip's shape decides the page: the smaller space of the two.
    const pages = role === 'reel' ? reelPages(kit) : [kitPageFor(kit, role)]
    if (!pages.length || !pages[0]) continue
    const headline = smallest(await Promise.all(pages.map((page) => kitSlotCapacity(page, format, 'headline'))))
    const body = smallest(await Promise.all(pages.map((page) => kitSlotCapacity(page, format, 'body'))))
    space[role] = { ...(headline ? { headline } : {}), ...(body ? { body } : {}) }
  }
  return space
}

/** The smallest of the spaces a page has; null when no page has the slot. PURE. */
function smallest(capacities: ReadonlyArray<number | null>): number | null {
  const known = capacities.filter((c): c is number => c != null)
  return known.length ? Math.min(...known) : null
}

/** The request's style's space, read once; {} when the style cannot be read (the writer's own limits stand). */
export async function styleSpaceFor(service: SupabaseClient, workspaceId: string, format: VideoFormat, styleRef: string | null | undefined): Promise<StyleSpace> {
  try {
    const { kit } = await resolveVideoKit(service, workspaceId, format, styleRef ?? null)
    return await styleTextSpace(kit, format)
  } catch {
    return {}
  }
}

/** A writer's limit: its own, or the style's space when that is smaller (never below a few words). PURE. */
export function limitFor(own: number, space: number | undefined): number {
  return space ? Math.max(MIN_WRITER_LIMIT, Math.min(own, space)) : own
}
const MIN_WRITER_LIMIT = 16

/** One "remove words only" rewrite to `capacity` characters; null when it fails or adds anything. */
async function shortenWords(params: FitPageWordsParams, content: FittedContent, words: string, capacity: number): Promise<string | null> {
  const call = params.call ?? callOpenRouterWithFinishReason
  let completion: OpenRouterCompletion
  try {
    completion = await call(
      [
        `Shorten this ${content === 'headline' ? 'slide headline' : 'slide text'} by REMOVING words. Do not add any new word, name, place or number.`,
        `It must be at most ${capacity} characters, ${content === 'headline' ? 'one complete line that still reads as a headline' : 'complete sentences only'}, keeping its meaning and any hedge ("says", "jokes").`,
        'Reply with JSON only: {"text": "..."}',
      ].join('\n'),
      `Text: ${words}`,
      { model: SMALL_JOB_MODEL, reasoning: MINIMAL_REASONING, temperature: 0, maxTokens: 200, responseFormat: { type: 'json_object' }, timeout: 15_000, maxRetries: 1, tag: FIT_WORDS_TAG, workspaceId: params.workspaceId },
    )
  } catch {
    params.costRefs.push({ provider: 'openrouter', externalId: null, costUsd: null, recorded: false })
    return null
  }
  const recorded = await recordOpenRouterCost(params.service, { workspaceId: params.workspaceId, actorUserId: params.actorUserId, operation: FIT_WORDS_LEDGER_OPERATION, completion }).catch(() => ({ recorded: false as const }))
  params.costRefs.push({ provider: 'openrouter', externalId: completion.requestId ?? null, costUsd: completion.costUsd ?? null, recorded: recorded.recorded })
  if (completion.finishReason !== 'stop') return null
  const parsed = parseAIResponse<{ text?: unknown }>(completion.content)
  const short = typeof parsed?.text === 'string' ? parsed.text.replace(/\s+/g, ' ').trim() : ''
  // Nothing added, and no "not", "may" or "reports say" taken away (review: `onlyCutWords` keeps no attribution).
  if (!short || short.length >= words.length || !onlyCutWords(short, words) || !keepsClaimWords(short, words)) return null
  // A body is whole sentences: a rewrite that ends mid-sentence is not used.
  if (content === 'body' && !/[.!?]["”’)]*$/.test(sentencesOf(short).at(-1) ?? '')) return null
  return short
}
