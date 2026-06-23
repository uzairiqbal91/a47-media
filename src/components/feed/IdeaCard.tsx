'use client'

/**
 * IdeaCard (Phase C / U8) — one surfaced ideation idea.
 *
 * Renders the relevance reasoning, the trend signal, a source-credibility badge,
 * the compliance flag (clear / amber — hard-gated ideas never reach the client),
 * and a "Draft this" action that calls onDraft(card).
 *
 * On-brand (DESIGN.md): hairline neutral borders, the single rust accent
 * (#B8451E), Fraunces for the heading, no shadows.
 */

export type FeedLane = 'trending' | 'local_angle' | 'calendar' | 'evergreen'

export interface FeedIdeaCard {
  id: string
  clusterId: string
  lane: FeedLane
  score: number | null
  relevanceReasoning: string | null
  trendSignal: string | null
  credibility: number | null
  /** Hard-gated ideas are filtered server-side, so the UI only sees clear/amber. */
  complianceFlag: 'clear' | 'amber'
  localizedAngle: string | null
}

interface IdeaCardProps {
  card: FeedIdeaCard
  onDraft: (card: FeedIdeaCard) => void
  /** Disables the Draft action while a draft is being created. */
  busy?: boolean
}

export function IdeaCard({ card, onDraft, busy = false }: IdeaCardProps) {
  const headline = card.localizedAngle || card.trendSignal || 'Untitled idea'

  return (
    <article className="rounded-md border border-neutral-200 p-4 transition-colors hover:border-neutral-400">
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 font-[Fraunces,serif] text-base leading-snug text-neutral-900">{headline}</h3>
        <ComplianceBadge flag={card.complianceFlag} />
      </div>

      {card.relevanceReasoning && (
        <p className="mt-2 text-sm leading-relaxed text-neutral-600">{card.relevanceReasoning}</p>
      )}

      {card.trendSignal && card.trendSignal !== headline && (
        <p className="mt-2 text-xs text-neutral-500">
          <span className="font-medium text-neutral-700">Trend:</span> {card.trendSignal}
        </p>
      )}

      <div className="mt-3 flex items-center justify-between gap-3">
        <CredibilityBadge credibility={card.credibility} />
        <button
          type="button"
          disabled={busy}
          onClick={() => onDraft(card)}
          className="rounded-md bg-[#B8451E] px-3 py-1.5 text-sm text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? 'Drafting…' : 'Draft this'}
        </button>
      </div>
    </article>
  )
}

function ComplianceBadge({ flag }: { flag: 'clear' | 'amber' }) {
  if (flag === 'amber') {
    return (
      <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
        review
      </span>
    )
  }
  return (
    <span className="shrink-0 rounded-full border border-green-200 bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700">
      clear
    </span>
  )
}

/** Source-credibility badge — 0..1 prior bucketed into high / medium / low. */
function CredibilityBadge({ credibility }: { credibility: number | null }) {
  if (credibility == null || !Number.isFinite(credibility)) {
    return <span className="text-xs text-neutral-400">source: unrated</span>
  }
  const pct = Math.round(Math.max(0, Math.min(1, credibility)) * 100)
  const tier = credibility >= 0.75 ? 'high' : credibility >= 0.5 ? 'medium' : 'low'
  const tone =
    tier === 'high'
      ? 'border-neutral-300 text-neutral-700'
      : tier === 'medium'
        ? 'border-neutral-200 text-neutral-500'
        : 'border-neutral-200 text-neutral-400'
  return (
    <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${tone}`} title={`Source credibility ${pct}%`}>
      source: {tier} · {pct}%
    </span>
  )
}
