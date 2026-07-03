/**
 * Script → ReelSpec derivation (LLM).
 *
 * deriveReelSpec() sends the finished VO script + chosen reel format to the LLM
 * (Claude Sonnet 4.5 via OpenRouter), which tags each VO span with a vinRole and
 * plans a b-roll shot. This module then applies the DETERMINISTIC parts:
 *   - A/B assignment (which spans are talking-head A-roll vs b-roll cutaway),
 *   - splitting any beat longer than MAX_CLIP_SEC into sequential clips,
 *   - validating the timeline (monotonic, non-overlapping, within the VO).
 * On malformed LLM output it retries once, then throws — it never returns a
 * partial spec.
 *
 * Plan: docs/plans/2026-07-02-001-feat-ugc-reel-generator-plan.md (U3).
 */

import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import {
  SHOT_ANGLES,
  SHOT_MOVEMENTS,
  SHOT_SIZES,
  SHOT_TYPES,
  type ShotAngle,
  type ShotMovement,
  type ShotSize,
  type ShotType,
} from '@/lib/ai/shot-vocabulary'
import type {
  BrollShot,
  OverlayCard,
  OverlayKind,
  ReelFormat,
  ReelSegment,
  ReelSpec,
  SegmentKind,
  VinRole,
} from '@/lib/ai/reel/reel-models'
import { buildReelDerivationPrompt, MAX_CLIP_SEC } from '@/lib/ai/reel/prompts'

const VIN_ROLES: readonly VinRole[] = ['open_loop', 'credibility', 'escalation', 'payoff']
const OVERLAY_KINDS: readonly OverlayKind[] = ['hook', 'stat', 'task', 'cta']
const EPSILON = 1e-6
const MAX_ATTEMPTS = 2

export interface DeriveReelSpecInput {
  /** The finished voiceover script (original — never re-enhanced here). */
  script: string
  reelFormat: ReelFormat
}

// ------------------------------------------------------------
// A validated span, as parsed from the LLM plan (pre A/B, pre-split).
// ------------------------------------------------------------
interface ReelSpan {
  vinRole: VinRole
  startSec: number
  endSec: number
  captionText: string
  overlay?: OverlayCard
  brollShot: BrollShot
}

// ------------------------------------------------------------
// Type guards (no `any`).
// ------------------------------------------------------------
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0
}

function member<T extends string>(v: unknown, allowed: readonly T[]): v is T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v)
}

// ------------------------------------------------------------
// Parsers — each throws on structurally invalid input so the caller can retry.
// ------------------------------------------------------------
function parseBrollShot(raw: unknown): BrollShot {
  if (!isRecord(raw)) throw new Error('brollShot is not an object')
  if (!isNonEmptyString(raw.prompt)) throw new Error('brollShot.prompt is missing')
  if (!member<ShotSize>(raw.shotSize, SHOT_SIZES)) throw new Error(`brollShot.shotSize invalid: ${String(raw.shotSize)}`)
  if (!member<ShotAngle>(raw.angle, SHOT_ANGLES)) throw new Error(`brollShot.angle invalid: ${String(raw.angle)}`)
  if (!member<ShotType>(raw.shotType, SHOT_TYPES)) throw new Error(`brollShot.shotType invalid: ${String(raw.shotType)}`)
  if (!member<ShotMovement>(raw.movement, SHOT_MOVEMENTS)) throw new Error(`brollShot.movement invalid: ${String(raw.movement)}`)
  return {
    prompt: raw.prompt.trim(),
    shotSize: raw.shotSize,
    angle: raw.angle,
    shotType: raw.shotType,
    movement: raw.movement,
  }
}

function parseOverlay(raw: unknown): OverlayCard | undefined {
  if (raw === undefined || raw === null) return undefined
  if (!isRecord(raw)) throw new Error('overlay is not an object')
  if (!member<OverlayKind>(raw.kind, OVERLAY_KINDS)) throw new Error(`overlay.kind invalid: ${String(raw.kind)}`)
  if (!isNonEmptyString(raw.text)) throw new Error('overlay.text is missing')
  const emphasis = raw.emphasisText
  return {
    kind: raw.kind,
    text: raw.text.trim(),
    ...(isNonEmptyString(emphasis) ? { emphasisText: emphasis.trim() } : {}),
  }
}

function parseSpan(raw: unknown): ReelSpan {
  if (!isRecord(raw)) throw new Error('span is not an object')
  if (!member<VinRole>(raw.vinRole, VIN_ROLES)) throw new Error(`span.vinRole invalid: ${String(raw.vinRole)}`)
  if (!isFiniteNumber(raw.startSec) || raw.startSec < -EPSILON) throw new Error('span.startSec invalid')
  if (!isFiniteNumber(raw.endSec) || raw.endSec <= raw.startSec + EPSILON) throw new Error('span.endSec must be > startSec')
  if (!isNonEmptyString(raw.captionText)) throw new Error('span.captionText is missing')
  return {
    vinRole: raw.vinRole,
    startSec: raw.startSec,
    endSec: raw.endSec,
    captionText: raw.captionText.trim(),
    overlay: parseOverlay(raw.overlay),
    brollShot: parseBrollShot(raw.brollShot),
  }
}

// ------------------------------------------------------------
// Deterministic A/B assignment (KTD: format + vinRole → segment kind).
//   ugc_ad:   open_loop / payoff → talking-head A-roll; credibility / escalation → b-roll cutaway.
//   faceless: every span is b-roll (no presenter).
// ------------------------------------------------------------
function assignKind(reelFormat: ReelFormat, vinRole: VinRole): SegmentKind {
  if (reelFormat === 'faceless') return 'broll'
  return vinRole === 'open_loop' || vinRole === 'payoff' ? 'aroll' : 'broll'
}

/** Split a b-roll span into <= MAX_CLIP_SEC sequential segments (never one over-long clip). */
function splitBroll(span: ReelSpan): ReelSegment[] {
  const duration = span.endSec - span.startSec
  if (duration <= MAX_CLIP_SEC + EPSILON) {
    return [{
      kind: 'broll',
      vinRole: span.vinRole,
      startSec: span.startSec,
      endSec: span.endSec,
      brollShot: span.brollShot,
      captionText: span.captionText,
      ...(span.overlay ? { overlay: span.overlay } : {}),
    }]
  }

  const parts = Math.ceil(duration / MAX_CLIP_SEC)
  const partDuration = duration / parts
  return Array.from({ length: parts }, (_unused, i) => {
    const startSec = span.startSec + i * partDuration
    const endSec = i === parts - 1 ? span.endSec : span.startSec + (i + 1) * partDuration
    // The overlay card rides only the first sub-clip so it does not repeat; the
    // spoken caption stays on every sub-clip (they all voice the same beat).
    return {
      kind: 'broll' as const,
      vinRole: span.vinRole,
      startSec,
      endSec,
      brollShot: span.brollShot,
      captionText: span.captionText,
      ...(i === 0 && span.overlay ? { overlay: span.overlay } : {}),
    }
  })
}

function toArollSegment(span: ReelSpan): ReelSegment {
  // A-roll = talking head; the planned b-roll shot is dropped (presenter fills the frame).
  return {
    kind: 'aroll',
    vinRole: span.vinRole,
    startSec: span.startSec,
    endSec: span.endSec,
    captionText: span.captionText,
    ...(span.overlay ? { overlay: span.overlay } : {}),
  }
}

/** Throw if the timeline is not monotonic / non-overlapping / within the VO. */
function assertTimeline(segments: readonly ReelSegment[], voDurationSec: number): void {
  let prevEnd = 0
  for (const seg of segments) {
    if (seg.startSec < -EPSILON) throw new Error('segment starts before 0')
    if (seg.endSec <= seg.startSec + EPSILON) throw new Error('segment has non-positive duration')
    if (seg.startSec < prevEnd - EPSILON) throw new Error('segments overlap or are out of order')
    if (seg.endSec > voDurationSec + EPSILON) throw new Error('segment runs past the VO duration')
    if (seg.kind === 'broll' && seg.endSec - seg.startSec > MAX_CLIP_SEC + EPSILON) {
      throw new Error('b-roll clip exceeds the max clip length')
    }
    prevEnd = seg.endSec
  }
}

/** Build a validated ReelSpec from the raw LLM plan. Throws on any invalid shape. */
function buildSpecFromPlan(raw: unknown, reelFormat: ReelFormat): ReelSpec {
  if (!isRecord(raw)) throw new Error('reel plan is not an object')
  if (!isFiniteNumber(raw.voDurationSec) || raw.voDurationSec <= 0) throw new Error('voDurationSec invalid')
  if (!Array.isArray(raw.spans) || raw.spans.length === 0) throw new Error('spans missing or empty')

  const spans = raw.spans.map(parseSpan)

  const segments = spans.flatMap((span) => {
    const kind = assignKind(reelFormat, span.vinRole)
    return kind === 'aroll' ? [toArollSegment(span)] : splitBroll(span)
  })

  assertTimeline(segments, raw.voDurationSec)

  return { reelFormat, segments }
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
  if (!isNonEmptyString(script)) throw new Error('deriveReelSpec: script is required')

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
