/**
 * ENG-720 — does a generated content picture contain a human figure?
 *
 * The named-person slide's illustration is asked for "a non-person composition". Measured on
 * 2026-09-18 (three A/B runs, 60 real Seedream renders for Berita KS and Myco Sports): the model
 * treats a faceless SILHOUETTE as compliant with "no discernible faces", and on a politics or court
 * story draws men in suits at a podium or table — which, beside the client's reference pictures of
 * Malaysian politicians, reads as the named person. The raw slide render is then told CONTENT
 * always wins and preserves the figure. Seven of the nine "copied subject" slides ENG-707 found
 * were this, already in the content picture.
 *
 * So a named-person slide's generated picture is checked for a figure before it becomes CONTENT.
 * A picture with one is not handed to the slide render; the slide takes the typographic fallback
 * and its record says why (`generated_figure_refused`). The check is a vision yes/no on the same
 * model family as the image matcher. It never throws: a check that cannot run answers
 * `unavailable`, and the caller decides — today it lets the picture through and records that the
 * check did not run, because "unknown" is not "figure" and a matcher outage must not blank every
 * named-person slide in the piece.
 */
import sharp from 'sharp'
import { z } from 'zod'

import { callOpenRouterVisionWithFinishReason, GEMINI_FLASH_MODEL, parseAIResponse } from '@/lib/ai/openrouter'

export const GENERATED_FIGURE_CHECK_MODEL = GEMINI_FLASH_MODEL
/**
 * ONE attempt. The client does not retry a 429 at all (`isNonRetryable`), so a second attempt could
 * only ever double a timeout — spending twice the slide's remaining budget on a stalled provider.
 */
export const FIGURE_CHECK_TIMEOUT_MS = 30_000
export const FIGURE_CHECK_MAX_RETRIES = 1
/** Below this Gemini cannot finish its reasoning before the JSON; the caller records "not run". */
export const FIGURE_CHECK_MIN_TIMEOUT_MS = 10_000
/**
 * Gemini 3.6 Flash spends reasoning tokens before the JSON — ~600 on one image in
 * `score-brand-asset.ts`'s probe, 900–2,300 on this family in `carousel-style-profile.ts`. The answer
 * is ~40 tokens, and a cap is a ceiling, not spend, so it is sized for the tail: a cap hit returns
 * no content, which here would read as "unavailable" and let the figure through with a review code.
 */
export const FIGURE_CHECK_MAX_TOKENS = 4096
/** The check reads a bounded JPEG, as the image matcher does — not the multi-megabyte slide PNG. */
const FIGURE_CHECK_LONG_EDGE_PX = 1024

const looseBoolean = z.preprocess((value) => {
  if (value === 'true' || value === 1) return true
  if (value === 'false' || value === 0) return false
  return value
}, z.boolean())

/**
 * The reply, declared once. Only the verdict is REQUIRED: a string "true" is a yes, and the other two
 * fields are read best-effort, so a `"confidence": "high"` or a `"what": ["man"]` cannot turn a plain
 * yes into "unavailable" and let the figure through. Anything without a readable verdict is
 * `unavailable`, never a pass.
 */
const replySchema = z.object({
  figure_present: looseBoolean,
  /**
   * ENG-889 — could a figure be read as ONE specific person? Read best-effort: anything but a plain
   * `false` (missing, unreadable, `true`) keeps the strict reading and refuses the figure.
   */
  reads_as_individual: z.unknown().optional(),
  what: z.unknown().optional(),
  confidence: z.unknown().optional(),
})

function readConfidence(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number.parseFloat(value) : Number.NaN
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0
}

function readWhat(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 120) : ''
}

/** "none", "no human figure", "nothing", "" and null all mean the model named nothing. */
function namedNothing(what: string): boolean {
  const cleaned = what.trim().toLowerCase()
  return cleaned === '' || /^(none|no\b|nothing|n\/a|null|not\b|nobody|no-one|no one)/.test(cleaned)
}

/**
 * `clear` with `incidentalFigure` (ENG-889): the picture has a figure, but none a reader could take
 * for one specific person — an icon, a crowd, a distant worker — so it is kept and the figure named.
 */
export type GeneratedFigureCheck =
  | { status: 'clear'; confidence: number; incidentalFigure?: string }
  | { status: 'figure'; what: string; confidence: number }
  | { status: 'unavailable'; reason: string }

/**
 * ENG-889 — the question is "could a figure be read as the named person?", not "is there any human
 * shape?". Prod refused "user profile icon silhouette", "stylized user avatar icons" and "pixelated
 * person sitting at desk" and sent those slides to text-only; none could pass for a named person.
 * A single foregrounded adult, a portrait, a figure at a podium still can — faceless or not — and
 * those are still refused (the ENG-720 measurement: a faceless man in a suit at a podium).
 */
const SYSTEM_PROMPT = `You inspect one generated editorial illustration for a newsroom rule: on a story about a named real person, the picture must not contain a figure a reader could take to be that person.
First: is there any human figure at all — a full body, a silhouette, an outline, a shadow-shape of a person, a crowd, a bust, a hand, an arm, a partial body, a mannequin-like form, or an icon, pictogram or avatar of a person? Faceless counts. Blurred counts. Tiny background figures count.
Then: could any figure be read as ONE SPECIFIC individual? YES when a single person is the main subject or stands in the foreground; a portrait, bust or head-and-shoulders framing; a person at a podium, lectern, desk, microphone, in a courtroom or on a stage as the focus; a figure posed or dressed as a leader, official, executive, athlete or celebrity. Faceless or silhouetted still counts as YES. NO only when every figure is a generic icon, pictogram or avatar symbol, a crowd or group where nobody is singled out, small or distant background figures, hands or arms alone, or anonymous people seen at a distance as part of a scene.
Objects, buildings, documents, vehicles, animals, empty chairs, empty podiums, microphones without a person, abstract shapes and typography are not figures.
Answer ONLY valid JSON: {"figure_present": true|false, "reads_as_individual": true|false, "what": "<one short phrase naming the figure, or 'none'>", "confidence": 0.0-1.0}`

export async function checkGeneratedFigure(
  /** The picture as the slide would receive it. It is downscaled here before it travels. */
  picture: Buffer,
  options: {
    /**
     * The caller's remaining budget for this slide, when it has one. The per-attempt timeout is
     * capped to it, and a budget below `FIGURE_CHECK_MIN_TIMEOUT_MS` means the check is not started.
     */
    timeoutMs?: number
    /** ENG-2231 — a caller close to its deadline asks for one attempt only (each retry gets the full timeout). */
    maxRetries?: number
    vision?: typeof callOpenRouterVisionWithFinishReason
  } = {},
): Promise<GeneratedFigureCheck> {
  const vision = options.vision ?? callOpenRouterVisionWithFinishReason
  const timeoutMs = Math.min(FIGURE_CHECK_TIMEOUT_MS, options.timeoutMs ?? FIGURE_CHECK_TIMEOUT_MS)
  if (timeoutMs < FIGURE_CHECK_MIN_TIMEOUT_MS) {
    return { status: 'unavailable', reason: `no time left for the check (${Math.max(0, Math.round(timeoutMs / 1000))} s)` }
  }
  try {
    const jpeg = await sharp(picture)
      .resize(FIGURE_CHECK_LONG_EDGE_PX, FIGURE_CHECK_LONG_EDGE_PX, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer()
    const completion = await vision(
      SYSTEM_PROMPT,
      [{ base64: jpeg.toString('base64'), mimeType: 'image/jpeg', label: 'Illustration' }],
      'Does this illustration contain a human figure, and could it be read as one specific person?',
      {
        model: GENERATED_FIGURE_CHECK_MODEL,
        temperature: 0,
        maxTokens: FIGURE_CHECK_MAX_TOKENS,
        timeout: timeoutMs,
        maxRetries: options.maxRetries ?? FIGURE_CHECK_MAX_RETRIES,
        responseFormat: { type: 'json_object' },
        tag: 'carousel.figure-check',
      },
    )
    // A reply cut at the token cap is not a reply: jsonrepair can turn a truncated body into a
    // plausible amputated object, and the record must say "cap", not "invalid JSON".
    if (completion.finishReason === 'length') {
      return { status: 'unavailable', reason: `figure check hit the token cap (${FIGURE_CHECK_MAX_TOKENS})` }
    }
    const parsed = replySchema.safeParse(parseAIResponse(completion.content))
    if (!parsed.success) return { status: 'unavailable', reason: 'figure check returned invalid JSON' }
    const confidence = readConfidence(parsed.data.confidence)
    const what = readWhat(parsed.data.what)
    if (!parsed.data.figure_present) {
      // "No figure" beside a named figure is a contradiction, and the safe reading of a reply that
      // contradicts itself is "we could not read it" — review, not a pass.
      if (!namedNothing(what)) return { status: 'unavailable', reason: `figure check contradicted itself: no figure, yet "${what}"` }
      return { status: 'clear', confidence }
    }
    const named = namedNothing(what) ? 'a human figure' : what
    // Only an explicit "no" lets a figure through; a missing or unreadable answer refuses it.
    const readsAsIndividual = looseBoolean.safeParse(parsed.data.reads_as_individual)
    if (readsAsIndividual.success && readsAsIndividual.data === false) {
      return { status: 'clear', confidence, incidentalFigure: named }
    }
    return { status: 'figure', what: named, confidence }
  } catch (error) {
    return { status: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
  }
}
