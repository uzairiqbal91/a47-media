/**
 * Paper-Explainer Layer-0.5 suitability classifier (U3).
 *
 * One cheap Haiku-class call scores an article for the three signals that make an explainer work
 * (numbers / conflict / stakes) and returns a verdict. The URL front door runs this BEFORE the
 * script + stills + clips so a numbers-free PR piece is rejected for ~one classifier call and
 * nothing else. Fails OPEN — a classifier hiccup never blocks a legit article (the contact-sheet
 * review gate in U6 is the backstop before any Seedance spend).
 *
 * Plan: docs/plans/2026-07-03-002-feat-paper-explainer-url-to-video-plan.md (U3).
 */

import { callOpenRouter, parseAIResponse, HAIKU_MODEL } from '@/lib/ai/openrouter'
import { buildSuitabilityPrompt } from '@/lib/ai/reel/explainer-prompts'

/** Cap the article text fed to the cheap classifier (the lede + first section is plenty). */
const MAX_ARTICLE_CONTEXT = 5000

export interface SuitabilitySignals {
  numbers: boolean
  conflict: boolean
  stakes: boolean
}

export interface SuitabilityResult {
  ok: boolean
  /** 0..1 overall suitability (informational). */
  score: number
  reason: string
  signals: SuitabilitySignals
}

interface RawSuitability {
  ok?: unknown
  score?: unknown
  reason?: unknown
  signals?: { numbers?: unknown; conflict?: unknown; stakes?: unknown }
}

/** Fail OPEN: a classifier hiccup shouldn't block a legit article — U6's contact-sheet gate backstops. */
function failOpen(reason: string): SuitabilityResult {
  return { ok: true, score: 0.5, reason, signals: { numbers: false, conflict: false, stakes: false } }
}

export async function scoreSuitability(articleText: string): Promise<SuitabilityResult> {
  const { system, user } = buildSuitabilityPrompt(articleText.slice(0, MAX_ARTICLE_CONTEXT))

  let raw: string
  try {
    raw = await callOpenRouter(system, user, {
      model: HAIKU_MODEL,
      temperature: 0,
      maxTokens: 300,
      responseFormat: { type: 'json_object' },
    })
  } catch (err) {
    console.warn('[score-suitability] classifier failed:', err instanceof Error ? err.message : err)
    return failOpen('Suitability check skipped (classifier unavailable)')
  }

  const parsed = parseAIResponse<RawSuitability>(raw)
  if (!parsed || typeof parsed.ok !== 'boolean') {
    return failOpen('Suitability check returned an unexpected result')
  }

  const score = typeof parsed.score === 'number' && parsed.score >= 0 && parsed.score <= 1
    ? parsed.score
    : (parsed.ok ? 0.7 : 0.3)
  const reason = typeof parsed.reason === 'string' && parsed.reason.trim()
    ? parsed.reason.trim()
    : (parsed.ok ? 'Suitable for a paper explainer.' : 'Not enough story for an explainer.')

  return {
    ok: parsed.ok,
    score,
    reason,
    signals: {
      numbers: !!parsed.signals?.numbers,
      conflict: !!parsed.signals?.conflict,
      stakes: !!parsed.signals?.stakes,
    },
  }
}
