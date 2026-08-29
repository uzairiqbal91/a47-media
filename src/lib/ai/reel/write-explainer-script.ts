/**
 * Paper-Explainer news → 7-beat script (U4).
 *
 * writeExplainerScript() turns extracted article text into a tight 60–120s spoken voiceover in
 * A47's paper-explainer voice (handoff §10.C formula, via buildExplainerScriptPrompt). Plain
 * narration only — the cutsheet derivation (U5) measures it and plans the visuals. Runs after the
 * suitability gate, so it only fires on articles worth the (cheap, script-only) LLM call.
 *
 * Plan: docs/plans/2026-07-03-002-feat-paper-explainer-url-to-video-plan.md (U4).
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { callOpenRouter } from '@/lib/ai/openrouter'
import { maxScriptChars } from '@/lib/ai/reel/reel-models'
import { buildExplainerScriptPrompt } from '@/lib/ai/reel/explainer-prompts'
import { filterAtSeam } from '@/lib/content/slop/seam'

/** Cap the article text fed to the writer (lede + body is plenty; keeps the prompt lean). */
const MAX_ARTICLE_CONTEXT = 8000

/**
 * ENG-126 U8 — server-owned context for the voiceover filter.
 *
 * REQUIRED, not optional-with-silent-skip. Shipped optional with a `= {}` default, the only
 * production caller passed nothing and this seam never ran — no scan, no record, no log, and no way
 * to tell "the filter found nothing" from "the filter was never invoked". `null` is an available
 * answer, but a caller has to write it down.
 */
export interface ExplainerScriptContext {
  readonly clientWorkspaceId: string | null
  readonly slopFilterClient: SupabaseClient | null
  readonly slopFilterMetadata?: unknown
}

export interface ExplainerScriptResult {
  readonly script: string
  /** The seam's marker + record, returned so the caller can persist it onto the reel row. */
  readonly slopFilterMetadata: unknown
}

export async function writeExplainerScript(
  articleText: string,
  context: ExplainerScriptContext,
): Promise<ExplainerScriptResult> {
  if (typeof articleText !== 'string' || articleText.trim().length === 0) {
    throw new Error('writeExplainerScript: articleText is required')
  }

  const { system, user } = buildExplainerScriptPrompt(articleText.slice(0, MAX_ARTICLE_CONTEXT))
  const raw = await callOpenRouter(system, user, {
    // Default model = Claude Sonnet 4.5 (script quality matters here, not a cheap classifier).
    temperature: 0.7,
    maxTokens: 1200,
  })

  // Safety net: hard-cap to the paper_explainer script limit (the model is told to stay tight).
  let script = raw.trim().slice(0, maxScriptChars('paper_explainer'))
  if (!script) throw new Error('The explainer scriptwriter returned an empty response')

  // ENG-126 U8 — the SPOKEN rule set: this is a voiceover, so no reader-only rule is present to
  // fire. The character cap is passed in as a hard ceiling so a rewrite that would exceed the
  // paper_explainer limit is refused rather than lengthened into the truncation above.
  if (!context.slopFilterClient) return { script, slopFilterMetadata: null }

  const filtered = await filterAtSeam(script, {
    seam: 'reels-voiceover',
    surface: 'spoken',
    workspaceId: context.clientWorkspaceId,
    // ENG-447 (R14, KTD8) — REQUIRED. Reels are a RETIRED surface (CLAUDE.md, 2026-08-20): no new
    // work, safety invariants preserved until removal. `null` means record, do not edit, which
    // keeps this path exactly as inert under the live config as it is today.
    language: null,
    client: context.slopFilterClient,
    metadata: context.slopFilterMetadata ?? null,
    disclaimerTexts: [],
    outletNames: [],
    charCap: maxScriptChars('paper_explainer'),
  })
  if (filtered.changed) script = filtered.text
  // Returned rather than discarded: the caller owns persistence, and without the metadata the R17
  // marker has nothing to ride.
  return { script, slopFilterMetadata: filtered.metadata }
}
