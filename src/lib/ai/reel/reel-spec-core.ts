/**
 * Shared ReelSpec invariants — the validators + deterministic assembly used by BOTH
 * spec producers: `derive-reel-spec.ts` (script → LLM plan → spec) and `parse-brief.ts`
 * (structured brief → spec, R7). Extracted so both paths share ONE set of rules —
 * span validation, A/B assignment, clip-splitting, timeline validation — and the
 * downstream pipeline (U5/U7) never learns which producer built the spec.
 *
 * Behavior is identical to the original inline logic in `derive-reel-spec.ts`.
 */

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
import { MAX_CLIP_SEC } from '@/lib/ai/reel/prompts'

export const VIN_ROLES: readonly VinRole[] = ['open_loop', 'credibility', 'escalation', 'payoff']
export const OVERLAY_KINDS: readonly OverlayKind[] = ['hook', 'stat', 'task', 'cta']
export const EPSILON = 1e-6

/** A validated span (pre A/B, pre-split) — the common shape both producers emit. */
export interface ReelSpan {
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
export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

export function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0
}

export function member<T extends string>(v: unknown, allowed: readonly T[]): v is T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v)
}

// ------------------------------------------------------------
// Parsers — each throws on structurally invalid input so the caller can retry.
// ------------------------------------------------------------
export function parseBrollShot(raw: unknown): BrollShot {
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

export function parseOverlay(raw: unknown): OverlayCard | undefined {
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

export function parseSpan(raw: unknown): ReelSpan {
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
export function assignKind(reelFormat: ReelFormat, vinRole: VinRole): SegmentKind {
  if (reelFormat === 'faceless') return 'broll'
  return vinRole === 'open_loop' || vinRole === 'payoff' ? 'aroll' : 'broll'
}

/** Split a b-roll span into <= MAX_CLIP_SEC sequential segments (never one over-long clip). */
export function splitBroll(span: ReelSpan): ReelSegment[] {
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

export function toArollSegment(span: ReelSpan): ReelSegment {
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
export function assertTimeline(segments: readonly ReelSegment[], voDurationSec: number): void {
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

/**
 * Deterministic spans → validated segments: A/B assignment + b-roll clip-splitting +
 * timeline validation. Shared by every ReelSpec producer. Throws on an invalid timeline.
 */
export function assembleSegments(
  spans: readonly ReelSpan[],
  reelFormat: ReelFormat,
  voDurationSec: number,
): ReelSegment[] {
  const segments = spans.flatMap((span) => {
    const kind = assignKind(reelFormat, span.vinRole)
    return kind === 'aroll' ? [toArollSegment(span)] : splitBroll(span)
  })
  assertTimeline(segments, voDurationSec)
  return segments
}

/**
 * Build a validated ReelSpec from a raw `{ voDurationSec, spans[] }` plan object —
 * the shape every ReelSpec producer emits (the LLM derivation AND the brief parse).
 * Throws on any invalid shape so the caller can retry.
 */
export function buildSpecFromRawPlan(raw: unknown, reelFormat: ReelFormat): ReelSpec {
  if (!isRecord(raw)) throw new Error('reel plan is not an object')
  if (!isFiniteNumber(raw.voDurationSec) || raw.voDurationSec <= 0) throw new Error('voDurationSec invalid')
  if (!Array.isArray(raw.spans) || raw.spans.length === 0) throw new Error('spans missing or empty')

  const spans = raw.spans.map(parseSpan)
  return { reelFormat, segments: assembleSegments(spans, reelFormat, raw.voDurationSec) }
}

/** Validate + normalize a single ASSEMBLED segment (post A/B, post-split). Throws on invalid. */
export function parseSegment(raw: unknown): ReelSegment {
  if (!isRecord(raw)) throw new Error('segment is not an object')
  if (raw.kind !== 'aroll' && raw.kind !== 'broll') throw new Error(`segment.kind invalid: ${String(raw.kind)}`)
  if (!member<VinRole>(raw.vinRole, VIN_ROLES)) throw new Error(`segment.vinRole invalid: ${String(raw.vinRole)}`)
  if (!isFiniteNumber(raw.startSec) || raw.startSec < -EPSILON) throw new Error('segment.startSec invalid')
  if (!isFiniteNumber(raw.endSec) || raw.endSec <= raw.startSec + EPSILON) throw new Error('segment.endSec must be > startSec')
  if (!isNonEmptyString(raw.captionText)) throw new Error('segment.captionText is missing')
  const overlay = parseOverlay(raw.overlay)
  const seg: ReelSegment = {
    kind: raw.kind,
    vinRole: raw.vinRole,
    startSec: raw.startSec,
    endSec: raw.endSec,
    captionText: raw.captionText.trim(),
    ...(overlay ? { overlay } : {}),
  }
  // A b-roll segment must carry its cutaway shot; an A-roll segment's shot (if any) is dropped.
  if (raw.kind === 'broll') seg.brollShot = parseBrollShot(raw.brollShot)
  return seg
}

/**
 * Validate + normalize a client-supplied ReelSpec (the reviewed brief plan) — NEVER trust
 * the client's spec blindly. Re-checks every segment shape and re-runs the timeline invariant,
 * returning a clean spec (extra fields stripped). Throws on anything invalid.
 */
export function assertValidReelSpec(raw: unknown, reelFormat: ReelFormat): ReelSpec {
  if (!isRecord(raw)) throw new Error('reel spec is not an object')
  if (raw.reelFormat !== reelFormat) throw new Error('reel spec format does not match the request')
  if (!Array.isArray(raw.segments) || raw.segments.length === 0) throw new Error('reel spec has no segments')
  const segments = raw.segments.map(parseSegment)
  assertTimeline(segments, segments[segments.length - 1].endSec)
  return { reelFormat, segments }
}
