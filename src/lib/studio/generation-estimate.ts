/**
 * ENG-1307 · How long a generation usually takes, and what the generating bar and its time line say.
 * A static table first; measured per-model estimates from the server come later.
 */

/** After this long the line stops counting and says the result will land in the Library. */
export const STILL_GOING_SECONDS = 10 * 60

/** p = max(0.03, min(elapsed / estimate, 0.95)): the bar never sits empty and never claims to be done. */
export function generationProgress(elapsedSeconds: number, estimateSeconds: number): number {
  if (!(estimateSeconds > 0)) return 0.03
  return Math.max(0.03, Math.min(elapsedSeconds / estimateSeconds, 0.95))
}

/** "about 20 s" · "about 2 min" */
export function formatEstimate(seconds: number): string {
  if (seconds < 90) return `about ${Math.max(5, Math.round(seconds / 5) * 5)} s`
  return `about ${Math.round(seconds / 60)} min`
}

/** The tile's time line, also the bar's aria-valuetext. */
export function generationTimeCopy(elapsedSeconds: number, estimateSeconds: number): string {
  if (elapsedSeconds >= STILL_GOING_SECONDS) return 'Still going. It’ll be in Library when it’s done.'
  if (elapsedSeconds > estimateSeconds) return 'Taking longer than usual'
  return formatEstimate(estimateSeconds)
}

/**
 * Usual wall-clock time, seeded from `fallbackEtaSeconds` in `src/lib/studio/models.ts`: images 20 s (GPT Image 2
 * about 2 min), videos 60 s + 12 s per clip second (Seedance 2.5 at 5 s is about 2 min), audio 30 s (TBC).
 */
export function estimateGenerationSeconds({ kind, model, clipSeconds }: { kind: 'image' | 'video' | 'audio'; model?: string | null; clipSeconds?: number | null }): number {
  if (kind === 'audio') return 30
  if (kind === 'image') return model?.startsWith('gpt-image-2') ? 120 : 20
  const seconds = typeof clipSeconds === 'number' && clipSeconds > 0 ? clipSeconds : 5
  return Math.round(60 + seconds * 12)
}

/** A video row's clip length: the requested `options.duration`, else the measured `duration_sec`. */
export function videoClipSeconds(options: Record<string, unknown> | null | undefined, measured?: number | null): number | null {
  const requested = Number(options?.duration)
  if (Number.isFinite(requested) && requested > 0) return requested
  return typeof measured === 'number' && measured > 0 ? measured : null
}

/** Live status checks (Video Studio, Library): every 10 s, 30 s after 10 min, none after 30 min. */
export const LIVE_STATUS_STOP_MS = 30 * 60_000
export function liveStatusDelayMs(elapsedMs: number): number {
  return elapsedMs >= STILL_GOING_SECONDS * 1000 ? 30_000 : 10_000
}

export type LivePollPhase = 'unknown' | 'checking' | 'rendering'

export interface LivePollClock {
  phase: LivePollPhase
  elapsedMs: number
}

/**
 * ENG-1335 — confirming an unanswered submit and rendering a known job each get 30 minutes.
 * Time spent confirming does not count as render time, so the page does not paint a local
 * failure on a video the provider has only just confirmed. Confirmation itself stops at 30
 * minutes without that local failure. The check does not continue past either cap.
 */
export function observeLivePoll(clock: LivePollClock, checking: boolean): LivePollClock {
  const next: LivePollPhase = checking ? 'checking' : 'rendering'
  if (clock.phase === 'unknown' || (clock.phase === 'checking' && next === 'rendering')) {
    return { phase: next, elapsedMs: 0 }
  }
  return { phase: next, elapsedMs: clock.elapsedMs }
}

export function livePollTimedOut(clock: LivePollClock): boolean {
  return clock.elapsedMs >= LIVE_STATUS_STOP_MS
}

/** A local "failed" is only for a render whose own 30 minutes ran out. Confirming stays unfinished. */
export function livePollMarkFailed(clock: LivePollClock): boolean {
  return livePollTimedOut(clock) && clock.phase !== 'checking'
}
