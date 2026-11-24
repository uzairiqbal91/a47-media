/**
 * ENG-2264 — which of the reviewer's points an AI check run caught. Pure: no database or network.
 *
 * A "point" is one critical sentence of the human review comment (it says something is missing, weak,
 * wrong or should change). Each point is matched to the checks that judge that topic by keywords, so
 * the result is a guide for staff, not a verdict: the page says it is matched by keywords.
 */
import { AD_CHECK_LABELS, type AnyCheckId } from './ad-review-checks'
import type { ParsedAiCheck } from './ad-review-view'

/** Words that make a sentence a criticism or a request for a change, not praise. */
const CRITICAL =
  /\b(not|no|lack|lacks|lacking|bad|weak|should|need|needs|missing|nothing|weird|boring|isn't|doesn't|don't|didn't|wasn't|never|too|improve|improved|important|instead|wrong|off)\b/i

/** The checks that judge each topic. A sentence can touch more than one. */
const TOPICS: Array<{ checks: AnyCheckId[]; words: RegExp }> = [
  { checks: ['audio'], words: /\b(sound|sounds|music|narration|narrator|voice|voiceover|voice-over|audio|sfx|silent|loud|louder|quiet)\b/i },
  {
    checks: ['payoff'],
    words:
      /\b(payoff|pay off|pay-off|rest of the video|nothing interesting|not really that interesting|nothing good|nothing special|nothing stands out|boring|keep watching|look forward to|reward)/i,
  },
  { checks: ['hook'], words: /\b(hook|hooks|first second)\b/i },
  { checks: ['visual'], words: /\b(hand|hands|finger|fingers|face|warp|warped|glitch|glitches|melting|morphs?|the ai|artifacts?)\b/i },
  { checks: ['captions', 'caption_match'], words: /\b(caption|captions|subtitle|subtitles|on-screen text)\b/i },
  { checks: ['offer'], words: /(\b(offer|discount|deal|price|percent off)\b|% off)/i },
  { checks: ['cta'], words: /\b(call to action|cta|order now|buy now|shop now)\b/i },
  { checks: ['brand'], words: /\b(brand|logo|colour|color|colours|colors)\b/i },
  { checks: ['length'], words: /\b(too long|too short|length)\b/i },
  { checks: ['pacing'], words: /\b(pacing|pace|too slow|slow)\b/i },
]

export interface ReviewPoint {
  text: string
  /** The checks that judge this point's topic. Empty: no check covers it. */
  checks: AnyCheckId[]
}

/** The critical sentences of a review comment, each with the checks that judge its topic. */
export function reviewPoints(comment: string | null | undefined): ReviewPoint[] {
  if (!comment) return []
  return comment
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && CRITICAL.test(s))
    .map((text) => ({
      text,
      checks: [...new Set(TOPICS.filter((t) => t.words.test(text)).flatMap((t) => t.checks))],
    }))
}

export type PointOutcome =
  /** A check on this topic failed or warned in this run. */
  | { point: ReviewPoint; kind: 'caught'; by: Array<{ id: AnyCheckId; label: string; status: 'fail' | 'warn' }> }
  /** The run has a check on this topic, and it passed or was skipped. */
  | { point: ReviewPoint; kind: 'missed'; checks: Array<{ id: AnyCheckId; label: string }> }
  /** No check in this run judges this topic. */
  | { point: ReviewPoint; kind: 'uncovered' }

/** Whether this run's checks caught each of the reviewer's points. */
export function pointOutcomes(points: ReviewPoint[], check: ParsedAiCheck | null): PointOutcome[] {
  const inRun = new Map((check?.checks ?? []).map((c) => [c.id, c]))
  return points.map((point): PointOutcome => {
    const present = point.checks.flatMap((id) => (inRun.has(id) ? [inRun.get(id)!] : []))
    if (present.length === 0) return { point, kind: 'uncovered' }
    const by = present.flatMap((c) => (c.status === 'fail' || c.status === 'warn' ? [{ id: c.id, label: c.label, status: c.status }] : []))
    if (by.length > 0) return { point, kind: 'caught', by }
    return { point, kind: 'missed', checks: present.map((c) => ({ id: c.id, label: AD_CHECK_LABELS[c.id] })) }
  })
}

/** The reviewer's points that no check in this run caught (missed or not covered). */
export function uncaughtCount(outcomes: PointOutcome[]): number {
  return outcomes.filter((o) => o.kind !== 'caught').length
}
