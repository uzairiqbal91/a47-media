/**
 * Beats → PaperCutSheet derivation (U5) — the paper-explainer analog of derive-reel-spec.
 *
 * derivePaperCutSheet() sends the script + measured VO beats to the LLM (handoff §10.A generator),
 * which groups beats into cuts and decides tier / A-B style / imagePrompt / motion. This module
 * then applies the DETERMINISTIC parts: validate each cut, defensively cap seedance cuts, force a
 * gap-free EDL, and wrap in a PaperCutSheet with the verbatim style preambles + video defaults.
 * Retries once on malformed output, then throws — never returns a partial cutsheet.
 *
 * Plan: docs/plans/2026-07-03-002-feat-paper-explainer-url-to-video-plan.md (U5).
 */

import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { EPSILON, isFiniteNumber, isNonEmptyString, isRecord, member } from '@/lib/ai/reel/reel-spec-core'
import { buildCutsheetPrompt } from '@/lib/ai/reel/explainer-prompts'
import {
  PAPER_ACCENT_RULES,
  PAPER_CADENCE_FPS,
  PAPER_CANVAS,
  PAPER_MAX_SEEDANCE_CUTS,
  PAPER_TIMELINE_FPS,
  STYLE_PREAMBLES,
  type CutStyle,
  type CutTier,
  type KenBurns,
  type MeasuredBeat,
  type PaperCut,
  type PaperCutSheet,
} from '@/lib/ai/reel/paper-cutsheet'

const MAX_ATTEMPTS = 2
const TIERS: readonly CutTier[] = ['text', 'static', 'seedance']
const STYLES: readonly CutStyle[] = ['A', 'B', 'text']
const KENBURNS: readonly KenBurns[] = ['in', 'out', 'drift', 'none']

export interface DerivePaperCutSheetInput {
  script: string
  beats: MeasuredBeat[]
  totalDurationS: number
  title: string
  slug: string
  /** path/url to the rendered VO WAV the EDL is timed to. */
  voFile: string
}

/** Validate + normalize one LLM cut. Throws on any tier/style/prompt-consistency violation. */
function parseCut(raw: unknown): PaperCut {
  if (!isRecord(raw)) throw new Error('cut is not an object')
  if (!isNonEmptyString(raw.id)) throw new Error('cut.id is missing')
  if (!member<CutTier>(raw.tier, TIERS)) throw new Error(`cut.tier invalid: ${String(raw.tier)}`)
  if (!member<CutStyle>(raw.style, STYLES)) throw new Error(`cut.style invalid: ${String(raw.style)}`)
  if (!isFiniteNumber(raw.startS) || raw.startS < -EPSILON) throw new Error('cut.startS invalid')
  if (!isFiniteNumber(raw.endS) || raw.endS <= raw.startS + EPSILON) throw new Error('cut.endS must be > startS')
  if (!isNonEmptyString(raw.voText)) throw new Error('cut.voText is missing')

  // tier ↔ style consistency
  if (raw.tier === 'text' && raw.style !== 'text') throw new Error('text tier requires style "text"')
  if (raw.tier !== 'text' && raw.style === 'text') throw new Error('non-text tier cannot use style "text"')

  // imagePrompt null iff tier=text
  const imagePrompt = isNonEmptyString(raw.imagePrompt) ? raw.imagePrompt.trim() : null
  if (raw.tier === 'text' && imagePrompt !== null) throw new Error('text tier must have null imagePrompt')
  if (raw.tier !== 'text' && imagePrompt === null) throw new Error('non-text tier needs an imagePrompt')

  // motionPrompt non-null iff tier=seedance
  const motionPrompt = isNonEmptyString(raw.motionPrompt) ? raw.motionPrompt.trim() : null
  if (raw.tier === 'seedance' && motionPrompt === null) throw new Error('seedance tier needs a motionPrompt')
  if (raw.tier !== 'seedance' && motionPrompt !== null) throw new Error('non-seedance tier must have null motionPrompt')

  const beatRefs = Array.isArray(raw.beatRefs) ? raw.beatRefs.filter(isFiniteNumber) : []
  return {
    id: raw.id.trim(),
    beatRefs,
    startS: raw.startS,
    endS: raw.endS,
    voText: raw.voText.trim(),
    tier: raw.tier,
    style: raw.style,
    onScreenText: isNonEmptyString(raw.onScreenText) ? raw.onScreenText.trim() : null,
    imagePrompt,
    motionPrompt,
    kenburns: member<KenBurns>(raw.kenburns, KENBURNS) ? raw.kenburns : null,
    reuseStill: isNonEmptyString(raw.reuseStill) ? raw.reuseStill.trim() : null,
    notes: isNonEmptyString(raw.notes) ? raw.notes.trim() : null,
  }
}

/**
 * Defensively cap seedance cuts at PAPER_MAX_SEEDANCE_CUTS: excess seedance cuts (in order) are
 * downgraded to static (drop the motionPrompt, add a default Ken-Burns) rather than failing.
 */
function capSeedanceCuts(cuts: PaperCut[]): PaperCut[] {
  let seedanceSeen = 0
  return cuts.map((cut) => {
    if (cut.tier !== 'seedance') return cut
    seedanceSeen += 1
    if (seedanceSeen <= PAPER_MAX_SEEDANCE_CUTS) return cut
    return { ...cut, tier: 'static', motionPrompt: null, kenburns: cut.kenburns ?? 'in' }
  })
}

/** A standalone type card below this many seconds is an unreadable flash → absorb into a neighbour. */
const MIN_TEXT_CARD_S = 1.4

/** Interior endS from the REAL end time of the cut's last referenced beat (else null → fall back). */
function cutEndFromBeats(cut: PaperCut, beatEndByN: Map<number, number>): number | null {
  let best: number | null = null
  for (const ref of cut.beatRefs) {
    const e = beatEndByN.get(ref)
    if (e !== undefined) best = best === null ? e : Math.max(best, e)
  }
  return best
}

/** Force a gap-free EDL: cut[0] starts at 0, each cut starts where the previous ends, last ends at
 *  totalDurationS. Interior boundaries come from MEASURED beat times (via beatRefs) so the visuals
 *  track the narration — the LLM's own endS is only a fallback. Never throws on ordinary output. */
function buildEdl(cuts: PaperCut[], beats: readonly MeasuredBeat[], totalDurationS: number): PaperCut[] {
  const beatEndByN = new Map(beats.map((b) => [b.n, b.endS] as const))
  const out: PaperCut[] = []
  for (let i = 0; i < cuts.length; i++) {
    const cut = cuts[i]
    const startS = i === 0 ? 0 : out[i - 1].endS
    let endS: number
    if (i === cuts.length - 1) {
      endS = totalDurationS
    } else {
      // Prefer the measured beat boundary, but only if it's sane (advances and stays within total);
      // otherwise trust the LLM's endS; last resort, distribute the remaining time evenly. Never throw.
      const fromBeats = cutEndFromBeats(cut, beatEndByN)
      const sane = (v: number | null): v is number => v !== null && v > startS + EPSILON && v <= totalDurationS + EPSILON
      endS = sane(fromBeats) ? fromBeats : sane(cut.endS) ? cut.endS
        : Math.min(totalDurationS, startS + (totalDurationS - startS) / (cuts.length - i))
    }
    if (endS <= startS + EPSILON) throw new Error(`cut ${cut.id} has non-positive duration in the EDL`)
    out.push({ ...cut, startS, endS })
  }
  return out
}

/** Remove sub-MIN_TEXT_CARD_S standalone text cuts: extend the previous cut to cover the span and
 *  carry the punch word onto it as an overlay (or push into the next cut if it's the first). */
function absorbTinyTextCards(cuts: PaperCut[]): PaperCut[] {
  const out: PaperCut[] = []
  for (let i = 0; i < cuts.length; i++) {
    const cut = cuts[i]
    const isTinyText = cut.tier === 'text' && cut.endS - cut.startS < MIN_TEXT_CARD_S
    if (isTinyText && out.length > 0) {
      const prev = out[out.length - 1]
      prev.endS = cut.endS
      if (!prev.onScreenText && cut.onScreenText) prev.onScreenText = cut.onScreenText
      continue
    }
    if (isTinyText && i + 1 < cuts.length) {
      cuts[i + 1] = { ...cuts[i + 1], startS: cut.startS }
      if (!cuts[i + 1].onScreenText && cut.onScreenText) cuts[i + 1].onScreenText = cut.onScreenText
      continue
    }
    out.push({ ...cut })
  }
  return out
}

function buildCutSheet(rawCuts: unknown[], input: DerivePaperCutSheetInput): PaperCutSheet {
  if (rawCuts.length === 0) throw new Error('cutsheet has no cuts')
  const parsed = rawCuts.map(parseCut)
  const cuts = absorbTinyTextCards(buildEdl(capSeedanceCuts(parsed), input.beats, input.totalDurationS))
  return {
    video: {
      title: input.title,
      slug: input.slug,
      voFile: input.voFile,
      totalDurationS: input.totalDurationS,
      fps: PAPER_TIMELINE_FPS,
      cadenceFps: PAPER_CADENCE_FPS,
      canvas: PAPER_CANVAS,
      archetype: 'paper-explainer',
      accentRules: PAPER_ACCENT_RULES,
    },
    stylePreambles: STYLE_PREAMBLES, // verbatim art-direction lock (KTD5) — never from the LLM
    cuts,
  }
}

export async function derivePaperCutSheet(input: DerivePaperCutSheetInput): Promise<PaperCutSheet> {
  if (!isNonEmptyString(input.script)) throw new Error('derivePaperCutSheet: script is required')
  if (!(input.totalDurationS > 0)) throw new Error('derivePaperCutSheet: totalDurationS must be > 0')

  const { system, user } = buildCutsheetPrompt(input.script, input.beats, input.totalDurationS)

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

    const parsed = parseAIResponse<{ cuts?: unknown }>(raw)
    if (!parsed || !Array.isArray(parsed.cuts)) {
      lastError = new Error('LLM response had no cuts array')
      continue
    }

    try {
      return buildCutSheet(parsed.cuts, input)
    } catch (error) {
      lastError = error
    }
  }

  const detail = lastError instanceof Error ? lastError.message : String(lastError)
  throw new Error(`derivePaperCutSheet: failed to derive a valid cutsheet after ${MAX_ATTEMPTS} attempts: ${detail}`)
}
