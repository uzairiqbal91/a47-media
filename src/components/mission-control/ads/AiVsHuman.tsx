import Link from 'next/link'
import { AiCheckBadge, VerdictBadge } from '@/components/mission-control/ads/AdBits'
import { pointOutcomes, reviewPoints } from '@/lib/ads/ad-review-points'
import {
  AD_REVIEW_BRAND_LABELS,
  aiHumanAgreement,
  parseAiCheck,
  type AdReviewRecord,
  type AdTestVideo,
} from '@/lib/ads/ad-review-view'
import { cn } from '@/lib/utils'

/**
 * ENG-2264 — the list page's AI-vs-human overview: for each test video, the newest AI check run's
 * result next to the latest human verdict, whether they agree, and how many of the reviewer's points
 * a check caught. Server component.
 */
export function AiVsHuman({
  videos,
  latest,
  runResults,
}: {
  videos: AdTestVideo[]
  latest: Map<string, AdReviewRecord>
  /** The newest run's result per video; null when the runs can't be read. */
  runResults: Map<string, unknown> | null
}) {
  const rows = videos.map((video) => {
    const check = parseAiCheck(runResults?.get(video.id) ?? video.aiCheck)
    const review = latest.get(video.id) ?? null
    const agreement = aiHumanAgreement(check, review?.verdict ?? null)
    const outcomes = pointOutcomes(reviewPoints(review?.comment), check)
    return { video, check, review, agreement, caught: outcomes.filter((o) => o.kind === 'caught').length, points: outcomes.length }
  })
  const compared = rows.filter((r) => r.agreement === 'agree' || r.agreement === 'disagree')
  const agree = compared.filter((r) => r.agreement === 'agree').length

  return (
    <section className="space-y-2" aria-labelledby="ai-vs-human">
      <h2 id="ai-vs-human" className="text-lg font-semibold text-foreground">
        AI vs human
      </h2>
      <p className="text-sm text-muted-foreground" data-testid="ai-vs-human-summary">
        {compared.length === 0
          ? 'No video has both an AI check and a human review yet.'
          : `The AI and the human review agree on ${agree} of ${compared.length} reviewed ${compared.length === 1 ? 'video' : 'videos'}.`}{' '}
        {runResults ? 'Uses each video’s latest check run.' : 'Uses the check saved with each video.'} A pass agrees with Keep; a
        fail agrees with Fix or Drop.
      </p>
      {rows.length > 0 ? (
        <ul role="list" aria-label="AI vs human by video" className="divide-y rounded-sm border">
          {rows.map((r) => (
            <li key={r.video.id} data-testid={`ai-vs-human-${r.video.id}`}>
              <Link
                href={`/mission-control/ads/review/${r.video.id}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="min-w-0 flex-1 basis-40 font-medium text-foreground break-words">
                  {AD_REVIEW_BRAND_LABELS[r.video.category]} · {r.video.template}
                </span>
                <AiCheckBadge check={r.check} />
                <VerdictBadge verdict={r.review?.verdict ?? null} />
                <span
                  className={cn(
                    'w-20 text-xs font-medium',
                    r.agreement === 'agree' && 'text-success',
                    r.agreement === 'disagree' && 'text-destructive',
                    (r.agreement === 'no_check' || r.agreement === 'no_review') && 'text-muted-foreground',
                  )}
                >
                  {r.agreement === 'agree' ? 'Agree' : r.agreement === 'disagree' ? 'Disagree' : 'Not compared'}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {r.points > 0 ? `${r.caught} of ${r.points} ${r.points === 1 ? 'point' : 'points'} caught` : 'No points to match'}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
