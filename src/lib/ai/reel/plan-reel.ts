/**
 * Idea → ad-script planning (the review-before-generate step).
 *
 * planReelScript() adaptively decides whether the user gave a thin IDEA or a
 * finished SCRIPT, reusing Story Studio's rich-input threshold (RICH_IDEA_CHARS):
 *   - input shorter than the threshold → treat it as an idea → expand it into a
 *     full UGC ad script (hook → proof → CTA) with Claude Sonnet 4.5, grounded in
 *     the optional product-link page when one is supplied.
 *   - input at/over the threshold → treat it as a finished script → return as-is.
 * The script it returns is reviewed/approved by the user before POST /api/reels
 * ever spends credits, so a 1-liner never silently generates a reel.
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
  /** True when a thin idea was expanded by the LLM; false when the input was returned as-is. */
  isExpanded: boolean
  /** True only when a productLink was given AND its page yielded usable text (many sites block us). */
  productContextFound: boolean
  /** Soft heads-up when a pasted full script looks unrelated to the linked product. Omitted otherwise. */
  mismatchWarning?: string
}

/**
 * Fetch a product page and return readable text for LLM grounding.
 * Reuses the RAG URL extractor (SSRF-guarded, HTML→text). Returns null on any
 * failure so planning proceeds without product context.
 */
async function fetchProductContext(url: string): Promise<string | null> {
  try {
    const { text } = await extractText('url', url)
    const clean = text.trim()
    return clean ? clean.slice(0, MAX_PRODUCT_CONTEXT_CHARS) : null
  } catch (err) {
    console.warn('[plan-reel] product link fetch failed:', err instanceof Error ? err.message : err)
    return null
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
  const productContext = productLink ? await fetchProductContext(productLink) : null
  const productContextFound = productContext !== null

  // Long input → the user already wrote a script. Return it untouched, but when we
  // have product context, softly flag a script that looks unrelated to the product.
  if (trimmed.length >= RICH_IDEA_CHARS) {
    const mismatchWarning = productContext
      ? await checkScriptProductCoherence(trimmed, productContext)
      : undefined
    return {
      script: trimmed,
      isExpanded: false,
      productContextFound,
      ...(mismatchWarning ? { mismatchWarning } : {}),
    }
  }

  // Thin input → expand it into a full ad script, grounded in the product page if given.
  // The script is LLM-authored from the product context, so no coherence check is needed.
  const { system, user } = buildReelScriptPrompt(trimmed, reelFormat, productContext)
  const raw = await callOpenRouter(system, user, {
    // Default model is Claude Sonnet 4.5 (see src/lib/ai/openrouter.ts).
    maxTokens: 1500,
    temperature: 0.8,
  })

  const script = raw.trim()
  if (!script) {
    throw new Error('The script writer returned an empty response')
  }

  return { script, isExpanded: true, productContextFound }
}
