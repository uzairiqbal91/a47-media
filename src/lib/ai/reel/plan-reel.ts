/**
 * Idea → ad-script planning (the review-before-generate step).
 *
 * planReelScript() adaptively decides how to turn the user's input into a script
 * that ALWAYS fits the reel cap (≤900 chars — the HeyGen avatar's hard limit),
 * reusing Story Studio's rich-input threshold (RICH_IDEA_CHARS):
 *   - input shorter than the threshold → treat it as an idea → expand it into a
 *     full UGC ad script (hook → proof → CTA) with Claude Sonnet 4.5, grounded in
 *     the optional product-link page when one is supplied.
 *   - input at/over the threshold but within the cap → treat it as a finished
 *     script → return as-is (with an optional product-coherence heads-up).
 *   - input over the cap → a long draft/script → CONDENSE it to ≤900 via the LLM.
 * The returned script is always hard-capped to 900 chars as a safety net, and is
 * reviewed/approved by the user before POST /api/reels ever spends credits, so a
 * 1-liner never silently generates a reel.
 *
 * Plan: docs/plans/2026-07-02-001-feat-ugc-reel-generator-plan.md (R1).
 */

import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { RICH_IDEA_CHARS } from '@/types/story-studio'
import { extractText } from '@/lib/rag/extractors'
import type { ReelFormat } from '@/lib/ai/reel/reel-models'
import { buildReelScriptPrompt, buildScriptProductCoherencePrompt } from '@/lib/ai/reel/prompts'

/** Cap on product-page context fed to the LLM (keep the prompt lean). */
const MAX_PRODUCT_CONTEXT_CHARS = 4000

/**
 * Hard cap on the planned reel script — the HeyGen avatar's DB limit
 * (ai_avatar_generations.script CHECK char_length BETWEEN 1 AND 900), ≈60s of
 * speech. Every returned script is sliced to this as a safety net.
 */
const MAX_SCRIPT_CHARS = 900

export interface PlanReelScriptInput {
  /** The user's raw input — a one-line idea OR a full pasted script. */
  ideaOrScript: string
  /** Optional product/landing page to ground the script in. */
  productLink?: string
  reelFormat: ReelFormat
}

export interface PlanReelScriptResult {
  /** The script to review/approve before generating. */
  script: string
  /** True when the LLM authored the script (expanded a thin idea OR condensed an over-long draft); false when a within-cap script was returned as-is. */
  isExpanded: boolean
  /** True only when a productLink was given AND its page yielded usable text (many sites block us). */
  productContextFound: boolean
  /** Soft heads-up when a pasted full script looks unrelated to the linked product. Omitted otherwise. */
  mismatchWarning?: string
  /** The product's og:image from the linked page, when one was found. Best-effort; omitted otherwise. */
  productImageUrl?: string
}

/** Product-page context pulled once from the link: readable text + the og:image (both best-effort). */
interface ProductPageContext {
  /** null when the page yielded no usable text (many sites block us) */
  text: string | null
  /** null when the page exposed no og:image / twitter:image */
  imageUrl: string | null
}

/**
 * Fetch a product page and return readable text for LLM grounding + its og:image.
 * Reuses the RAG URL extractor (SSRF-guarded, HTML→text). Returns nulls on any
 * failure so planning proceeds without product context.
 */
async function fetchProductContext(url: string): Promise<ProductPageContext> {
  try {
    const { text, metadata } = await extractText('url', url)
    const clean = text.trim()
    const rawImage = metadata['image']
    const imageUrl = typeof rawImage === 'string' && rawImage.trim() ? rawImage.trim() : null
    return { text: clean ? clean.slice(0, MAX_PRODUCT_CONTEXT_CHARS) : null, imageUrl }
  } catch (err) {
    console.warn('[plan-reel] product link fetch failed:', err instanceof Error ? err.message : err)
    return { text: null, imageUrl: null }
  }
}

/**
 * One lightweight Claude call: does a user-pasted script plausibly relate to the
 * linked product? Returns a short warning sentence on a clear mismatch, else
 * undefined. Fail-open — any error (call/parse) yields no warning.
 */
async function checkScriptProductCoherence(
  script: string,
  productContext: string,
): Promise<string | undefined> {
  try {
    const { system, user } = buildScriptProductCoherencePrompt(script, productContext)
    const raw = await callOpenRouter(system, user, {
      // Default model is Claude Sonnet 4.5 (see src/lib/ai/openrouter.ts).
      maxTokens: 200,
      temperature: 0,
      responseFormat: { type: 'json_object' },
    })
    const parsed = parseAIResponse<{ matches: boolean; note: string }>(raw)
    if (parsed && parsed.matches === false) {
      const note = typeof parsed.note === 'string' ? parsed.note.trim() : ''
      return note || 'Your script may not match the linked product.'
    }
    return undefined
  } catch (err) {
    console.warn('[plan-reel] coherence check failed:', err instanceof Error ? err.message : err)
    return undefined
  }
}

/**
 * Turn an idea (or finished script) into a script the user reviews before generating.
 */
export async function planReelScript({
  ideaOrScript,
  productLink,
  reelFormat,
}: PlanReelScriptInput): Promise<PlanReelScriptResult> {
  const trimmed = ideaOrScript.trim()

  // Fetch product-page context up front (if a link was given) — needed to both
  // report productContextFound and run the coherence check on a pasted script.
  const page = productLink ? await fetchProductContext(productLink) : { text: null, imageUrl: null }
  const productContext = page.text
  const productContextFound = productContext !== null
  // Surface the product's og:image (best-effort) so the reel can animate a real product photo.
  const productImageFields = page.imageUrl ? { productImageUrl: page.imageUrl } : {}

  // Finished script already within the reel cap → the user can use it as-is. When we
  // have product context, softly flag a script that looks unrelated to the product.
  if (trimmed.length >= RICH_IDEA_CHARS && trimmed.length <= MAX_SCRIPT_CHARS) {
    const mismatchWarning = productContext
      ? await checkScriptProductCoherence(trimmed, productContext)
      : undefined
    return {
      script: trimmed,
      isExpanded: false,
      productContextFound,
      ...productImageFields,
      ...(mismatchWarning ? { mismatchWarning } : {}),
    }
  }

  // Otherwise the LLM authors a tight ≤900-char script — EXPANDING a thin idea
  // (< RICH_IDEA_CHARS) or CONDENSING an over-long draft/script (> MAX_SCRIPT_CHARS),
  // grounded in the product page if given. Either way it's LLM-authored, so no
  // coherence check is needed.
  const { system, user } = buildReelScriptPrompt(trimmed, reelFormat, productContext)
  const raw = await callOpenRouter(system, user, {
    // Default model is Claude Sonnet 4.5 (see src/lib/ai/openrouter.ts).
    maxTokens: 1500,
    temperature: 0.8,
  })

  // Hard-cap to the reel limit as a safety net — the model is instructed to stay
  // under 900 but must never be trusted to enforce it.
  const script = raw.trim().slice(0, MAX_SCRIPT_CHARS)
  if (!script) {
    throw new Error('The script writer returned an empty response')
  }

  return { script, isExpanded: true, productContextFound, ...productImageFields }
}
