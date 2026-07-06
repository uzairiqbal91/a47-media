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

import { callOpenRouter } from '@/lib/ai/openrouter'
import { maxScriptChars } from '@/lib/ai/reel/reel-models'
import { buildExplainerScriptPrompt } from '@/lib/ai/reel/explainer-prompts'

/** Cap the article text fed to the writer (lede + body is plenty; keeps the prompt lean). */
const MAX_ARTICLE_CONTEXT = 8000

export async function writeExplainerScript(articleText: string): Promise<string> {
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
  const script = raw.trim().slice(0, maxScriptChars('paper_explainer'))
  if (!script) throw new Error('The explainer scriptwriter returned an empty response')
  return script
}
