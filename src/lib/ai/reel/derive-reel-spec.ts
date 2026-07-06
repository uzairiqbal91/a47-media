/**
 * Script → ReelSpec derivation (LLM).
 *
 * deriveReelSpec() sends the finished VO script + chosen reel format to the LLM
 * (Claude Sonnet 4.5 via OpenRouter), which tags each VO span with a vinRole and
 * plans a b-roll shot. The DETERMINISTIC parts — A/B assignment, clip-splitting,
 * timeline validation — live in `reel-spec-core.ts` (shared with the brief path).
 * On malformed LLM output it retries once, then throws — it never returns a
 * partial spec.
 *
 * Plan: docs/plans/2026-07-02-001-feat-ugc-reel-generator-plan.md (U3).
 */

import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import type { ReelFormat, ReelSpec } from '@/lib/ai/reel/reel-models'
import { buildReelDerivationPrompt } from '@/lib/ai/reel/prompts'
import {
  assembleSegments,
  isFiniteNumber,
  isRecord,
  parseSpan,
} from '@/lib/ai/reel/reel-spec-core'

const MAX_ATTEMPTS = 2

export interface DeriveReelSpecInput {
  /** The finished voiceover script (original — never re-enhanced here). */
  script: string
  reelFormat: ReelFormat
}

/** Build a validated ReelSpec from the raw LLM plan. Throws on any invalid shape. */
function buildSpecFromPlan(raw: unknown, reelFormat: ReelFormat): ReelSpec {
  if (!isRecord(raw)) throw new Error('reel plan is not an object')
  if (!isFiniteNumber(raw.voDurationSec) || raw.voDurationSec <= 0) throw new Error('voDurationSec invalid')
  if (!Array.isArray(raw.spans) || raw.spans.length === 0) throw new Error('spans missing or empty')

  const spans = raw.spans.map(parseSpan)
  return { reelFormat, segments: assembleSegments(spans, reelFormat, raw.voDurationSec) }
}

/**
 * Derive a validated ReelSpec from a finished VO script.
 *
 * Calls the LLM to tag/segment the voiceover, then applies deterministic A/B
 * assignment + clip-splitting + timeline validation. Retries once on malformed
 * output, then throws — never returns a partial spec.
 */
export async function deriveReelSpec(input: DeriveReelSpecInput): Promise<ReelSpec> {
  const { script, reelFormat } = input
  if (typeof script !== 'string' || script.trim().length === 0) {
    throw new Error('deriveReelSpec: script is required')
  }

  const { system, user } = buildReelDerivationPrompt(script, reelFormat)

  let lastError: unknown = null
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    let raw: string
    try {
      raw = await callOpenRouter(system, user, {
        temperature: 0.7,
        maxTokens: 8192,
        timeout: 280_000,
        responseFormat: { type: 'json_object' },
      })
    } catch (error) {
      lastError = error
      continue
    }

    const parsed = parseAIResponse<unknown>(raw)
    if (parsed === null) {
      lastError = new Error('LLM response was not valid JSON')
      continue
    }

    try {
      return buildSpecFromPlan(parsed, reelFormat)
    } catch (error) {
      lastError = error
    }
  }

  const detail = lastError instanceof Error ? lastError.message : String(lastError)
  throw new Error(`deriveReelSpec: failed to derive a valid ReelSpec after ${MAX_ATTEMPTS} attempts: ${detail}`)
}
