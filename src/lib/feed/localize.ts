/**
 * Local-angle derivation + demote-not-force-fit gating (Phase C / U8, R12/R13).
 *
 * Pure, deterministic, LLM-free for v1.0. A high-velocity GLOBAL story is worth
 * surfacing to a UAE/DFSA workspace ONLY if there is a defensible local nexus
 * (a real connection to the jurisdiction: a local regulator, exchange, sector,
 * or named entity). When the nexus is weak we DEMOTE the story — push it down /
 * out of the local-angle lane — rather than force-fit a fabricated "what this
 * means for the UAE" angle (R13: never invent a local hook that isn't there).
 *
 * The nexus signal is supplied by the caller (`localNexusScore`, 0..1) — derived
 * upstream from cluster jurisdiction tags / entity overlap — so this module stays
 * a pure decision function with no network calls.
 */

/** Lane assignment a localization decision can produce. */
export type FeedLane = 'trending' | 'local_angle' | 'calendar' | 'evergreen'

/**
 * A global story is "high-velocity" at/above this cluster-growth signal — the
 * threshold above which it's worth attempting a local angle at all (R12).
 */
export const HIGH_VELOCITY_THRESHOLD = 0.6

/**
 * Minimum defensible local nexus to KEEP a story in the local-angle lane. Below
 * this we demote (R13) rather than force-fit.
 */
export const MIN_LOCAL_NEXUS = 0.35

export interface LocalAngleInput {
  /** Jurisdiction of the workspace, e.g. 'UAE' / 'AE-DFSA'. */
  jurisdiction: string
  /** Cluster-growth / trend signal (0..1) — how globally hot the story is. */
  velocity: number
  /** Defensible local-connection signal (0..1). 0 ⇒ no nexus. */
  localNexusScore: number
  /** Short human label for the story (cluster label / lead title). */
  storyLabel: string
}

export interface LocalAngleDecision {
  /** Lane the story should land in. */
  lane: FeedLane
  /** True when a defensible local angle was derived (kept in local_angle). */
  hasLocalAngle: boolean
  /**
   * Whether the story was actively demoted out of local_angle for want of a
   * nexus (R13) — surfaced so the UI/telemetry can explain the move.
   */
  demoted: boolean
  /**
   * The derived local angle line when hasLocalAngle, else null. Deterministic
   * template (no LLM in v1.0) — a real local hook, never a fabricated one.
   */
  localizedAngle: string | null
  /** One-line machine reason for the decision (audit / UI tooltip). */
  reason: string
}

/** Clamp a possibly-dirty 0..1 signal (NaN → 0). */
function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0
  if (n < 0) return 0
  if (n > 1) return 1
  return n
}

/** Normalize a jurisdiction tag to a short display token (e.g. 'AE-DFSA' → 'UAE'). */
function jurisdictionLabel(jurisdiction: string): string {
  const j = (jurisdiction || '').trim().toUpperCase()
  if (!j) return 'the local market'
  if (j === 'UAE' || j.startsWith('AE')) return 'the UAE'
  return j
}

/**
 * Decide a high-velocity global story's local treatment for a workspace.
 *
 *   - velocity below HIGH_VELOCITY_THRESHOLD     → not a local-angle candidate;
 *                                                  leave it in the trending lane.
 *   - high velocity AND nexus ≥ MIN_LOCAL_NEXUS  → derive a local angle, keep it
 *                                                  in the local_angle lane (R12).
 *   - high velocity BUT nexus < MIN_LOCAL_NEXUS  → DEMOTE to trending, no angle
 *                                                  (R13: do not force-fit).
 *
 * Pure: same input ⇒ same decision.
 */
export function deriveLocalAngle(input: LocalAngleInput): LocalAngleDecision {
  const velocity = clamp01(input.velocity)
  const nexus = clamp01(input.localNexusScore)
  const place = jurisdictionLabel(input.jurisdiction)
  const label = (input.storyLabel || '').trim() || 'this story'

  if (velocity < HIGH_VELOCITY_THRESHOLD) {
    return {
      lane: 'trending',
      hasLocalAngle: false,
      demoted: false,
      localizedAngle: null,
      reason: `velocity ${velocity.toFixed(2)} below high-velocity threshold ${HIGH_VELOCITY_THRESHOLD} — not a local-angle candidate`,
    }
  }

  if (nexus >= MIN_LOCAL_NEXUS) {
    return {
      lane: 'local_angle',
      hasLocalAngle: true,
      demoted: false,
      localizedAngle: `What "${label}" means for ${place}`,
      reason: `high velocity (${velocity.toFixed(2)}) with defensible local nexus (${nexus.toFixed(2)} ≥ ${MIN_LOCAL_NEXUS})`,
    }
  }

  return shouldDemoteForNoNexus(input)
}

/**
 * The demote (NOT force-fit) decision for a story with no defensible local nexus
 * (R13). Exposed separately so callers can gate any story — not just a high-
 * velocity one — and so the demotion path is independently testable.
 *
 * Returns the trending lane with demoted=true and no fabricated angle.
 */
export function shouldDemoteForNoNexus(input: LocalAngleInput): LocalAngleDecision {
  const velocity = clamp01(input.velocity)
  const nexus = clamp01(input.localNexusScore)
  return {
    lane: 'trending',
    hasLocalAngle: false,
    demoted: true,
    localizedAngle: null,
    reason: `local nexus ${nexus.toFixed(2)} below ${MIN_LOCAL_NEXUS} — demoted from local-angle (no defensible hook), not force-fit (R13); velocity ${velocity.toFixed(2)}`,
  }
}
