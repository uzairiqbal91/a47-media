/**
 * Structured-brief → ReelSpec parsing (R7).
 *
 * A user can paste a full production brief (quoted VO + timecodes + on-screen text +
 * direction + music + a social caption) instead of a bare script. Pasting one used to
 * hit the plan-reel "condense" branch and get mangled into one ≤900-char blob. Instead:
 *   - isStructuredBrief() cheaply detects a brief (no LLM),
 *   - parseBriefToSpec() runs ONE LLM pass that extracts the brief into the same
 *     `{ voDurationSec, spans[] }` shape the derivation emits — HONORING the brief's
 *     timecodes / on-screen text — then validates it through the shared reel-spec-core,
 *     so downstream (U5/U7) is identical whether the spec came from a script or a brief.
 *
 * Plan: docs/plans/2026-07-06-001-feat-reel-brief-ingestion-plan.md (R7).
 */

import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import type { ReelFormat, ReelSpec } from '@/lib/ai/reel/reel-models'
import { buildBriefParsePrompt } from '@/lib/ai/reel/prompts'
import { buildSpecFromRawPlan } from '@/lib/ai/reel/reel-spec-core'

const MAX_ATTEMPTS = 2

// isStructuredBrief lives in reel-models (client-safe, no server deps) so the UI can import it
// too; re-exported here for the callers/tests that reach for it alongside parseBriefToSpec.
export { isStructuredBrief } from '@/lib/ai/reel/reel-models'

export interface ParseBriefInput {
  brief: string
  reelFormat: ReelFormat
}

/**
 * Parse a structured brief into a validated ReelSpec. One LLM pass extracts the brief
 * into `{ voDurationSec, spans[] }` (honoring its timecodes/overlays; inferring only
 * what the brief omits), validated through the shared core. Retries once on malformed
 * output, then throws — never returns a partial spec.
 */
export async function parseBriefToSpec(input: ParseBriefInput): Promise<ReelSpec> {
  const { brief, reelFormat } = input
  if (typeof brief !== 'string' || brief.trim().length === 0) {
    throw new Error('parseBriefToSpec: brief is required')
  }

  const { system, user } = buildBriefParsePrompt(brief, reelFormat)

  let lastError: unknown = null
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    let raw: string
    try {
      raw = await callOpenRouter(system, user, {
        temperature: 0.4,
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
      return buildSpecFromRawPlan(parsed, reelFormat)
    } catch (error) {
      lastError = error
    }
  }

  const detail = lastError instanceof Error ? lastError.message : String(lastError)
  throw new Error(`parseBriefToSpec: failed to parse a valid ReelSpec after ${MAX_ATTEMPTS} attempts: ${detail}`)
}
