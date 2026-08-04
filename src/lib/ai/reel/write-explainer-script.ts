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
 * Optional, and both fields are needed together: with no client the filter does not run, so every
 * existing caller keeps working unchanged rather than silently filtering with a default ruleset a
 * client's guideline may have exempted.
 */
export interface ExplainerScriptContext {
  readonly clientWorkspaceId?: string | null
  readonly slopFilterClient?: SupabaseClient | null
  readonly slopFilterMetadata?: unknown
}

export async function writeExplainerScript(
  articleText: string,
  context: ExplainerScriptContext = {},
): Promise<string> {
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
  if (context.slopFilterClient) {
    const filtered = await filterAtSeam(script, {
      seam: 'reels-voiceover',
      surface: 'spoken',
      workspaceId: context.clientWorkspaceId ?? null,
      client: context.slopFilterClient,
      metadata: context.slopFilterMetadata ?? null,
      disclaimerTexts: [],
      outletNames: [],
      charCap: maxScriptChars('paper_explainer'),
    })
    if (filtered.changed) script = filtered.text
  }
  return script
}
