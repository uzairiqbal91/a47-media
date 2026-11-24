import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { createServiceClient } from '@/lib/supabase/server'
import { AiCheckBadge, VerdictBadge } from '@/components/mission-control/ads/AdBits'
import { AdCheckTrace, AiHumanLine, CheckItem, ReviewerPoints } from '@/components/mission-control/ads/AdCheckTrace'
import { AdReviewForm } from '@/components/mission-control/ads/AdReviewForm'
import { FixLoop } from '@/components/mission-control/ads/FixLoop'
import { HowItWasMade } from '@/components/mission-control/ads/HowItWasMade'
import { loadCheckMarks, loadCheckRuns, loadFixLoop, loadHowItWasMade, loadReviews, loadTestVideo, signTestVideos } from '@/lib/ads/ad-review-data'
import { AD_REVIEW_BRAND_LABELS, fmtUsd, parseAiCheck } from '@/lib/ads/ad-review-view'
import { requireStaff } from '../../require-staff'
import { saveAdReview, saveCheckVerdict } from './actions'

/**
 * `/mission-control/ads/review/[videoId]` — ENG-1891, staff only: one test ad video. It plays through
 * a signed link on the private `ai_videos` bucket that expires within an hour, made here on the
 * server. Shows the six ENG-1832 checks with their reasons, the cost, the competitor ad it copied,
 * how it was made (ENG-1959: prompt, settings, references, shots and captions), every AI check run
 * with its evidence, input, version and full answer (ENG-2015), the reviewer's points against that
 * run (ENG-2264), Right or Wrong on each check (ENG-2265), how the AI verdict compares with the
 * human review, Andre's form, and every saved review, newest first.
 */
export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' })

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  )
}

export default async function MissionControlAdReviewVideoPage({ params }: { params: Promise<{ videoId: string }> }) {
  await requireStaff('mission-control/ads/review/detail')

  const { videoId } = await params
  if (!UUID_RE.test(videoId)) notFound()

  const service = await createServiceClient()
  const [video, reviews] = await Promise.all([loadTestVideo(service, videoId), loadReviews(service, videoId)])
  if (!video) notFound()

  const [urls, made, runs, loop] = await Promise.all([
    signTestVideos(service, [video]),
    loadHowItWasMade(service, video),
    loadCheckRuns(service, video.id),
    loadFixLoop(service, video.videoGenerationId),
  ])
  const marks = runs.available ? await loadCheckMarks(service, runs.runs.map((r) => r.id)) : null
  const url = video.videoPath ? (urls.get(video.videoPath) ?? null) : null
  const check = parseAiCheck(video.aiCheck)
  const latestRun = runs.runs[0] ? parseAiCheck(runs.runs[0].result) : null
  const verdict = reviews[0]?.verdict ?? null
  const comment = reviews[0]?.comment || null
  const reviewer = reviews[0]?.reviewerName ?? null

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <Link
          href="/mission-control/ads/review"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          Ad review
        </Link>

        <div className="space-y-2">
          <h1 className="type-heading-sm lg:type-heading-md text-foreground break-words">{video.template}</h1>
          <p className="text-sm text-muted-foreground">
            {AD_REVIEW_BRAND_LABELS[video.category]} · {video.workspaceName ?? 'Unknown brand'}
            {video.durationSec != null ? ` · ${video.durationSec} s` : ''}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <AiCheckBadge check={check} />
            <VerdictBadge verdict={verdict} />
          </div>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <div className="space-y-3">
            {url ? (
              <video
                src={url}
                controls
                playsInline
                preload="metadata"
                className="mx-auto w-full max-h-[75vh] max-w-sm rounded-sm bg-muted"
                aria-label={`${video.template} video`}
              />
            ) : (
              <p className="text-sm text-destructive">This video couldn&apos;t be loaded.</p>
            )}
            <p className="text-xs text-muted-foreground">
              The link to the video expires within an hour. Reload the page for a new one.
            </p>
          </div>

          <div className="space-y-6">
            <Section title="Hook">
              <p className="text-sm text-foreground break-words">{video.hook}</p>
            </Section>

            <Section title="AI check">
              <AiHumanLine check={latestRun ?? check} verdict={verdict} />
              <ReviewerPoints check={latestRun ?? check} comment={comment} reviewer={reviewer} />
              {latestRun ? (
                <p className="text-xs text-muted-foreground">
                  Compared using the latest check run. The result saved with the video is below.
                </p>
              ) : null}
              {check ? (
                <ul className="space-y-2 text-sm">
                  {check.checks.map((c) => (
                    <CheckItem key={c.id} c={c} />
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">The AI check hasn&apos;t run on this video yet.</p>
              )}
            </Section>

            <Section title="Cost">
              <p className="text-sm text-foreground tabular-nums">{fmtUsd(video.costUsd)}</p>
            </Section>

            <Section title="Copied from">
              {video.sourceAdId ? (
                <Link
                  href={`/mission-control/ads/${video.sourceAdId}`}
                  className="text-sm text-primary underline-offset-4 hover:underline"
                >
                  {video.sourceAdvertiser ?? 'Competitor ad'} in the Ad library
                </Link>
              ) : (
                <p className="text-sm text-muted-foreground">No source ad recorded.</p>
              )}
            </Section>
          </div>
        </div>

        <Section title="How it was made">
          <HowItWasMade made={made} />
        </Section>

        <Section title="AI check runs">
          <AdCheckTrace
            runs={runs}
            verdict={verdict}
            comment={comment}
            reviewer={reviewer}
            marks={marks}
            verdictAction={saveCheckVerdict}
          />
        </Section>

        <Section title="Fails and fixes">
          <FixLoop loop={loop} />
        </Section>

        <Section title="Your review">
          <AdReviewForm videoId={video.id} action={saveAdReview} />
        </Section>

        <Section title="Saved reviews">
          {reviews.length === 0 ? (
            <p className="text-sm text-muted-foreground">No reviews yet.</p>
          ) : (
            <ul role="list" aria-label="Saved reviews" className="space-y-3">
              {reviews.map((r) => (
                <li key={r.id} className="space-y-1 rounded-sm border p-3 text-sm" data-testid={`saved-review-${r.id}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <VerdictBadge verdict={r.verdict} />
                    <span className="text-muted-foreground">Stop scrolling: {r.stopScrolling ? 'yes' : 'no'}</span>
                    <span className="text-muted-foreground">
                      · {r.reviewerName ?? 'Staff'} · {dateFmt.format(new Date(r.createdAt))}
                    </span>
                  </div>
                  {r.comment && <p className="whitespace-pre-wrap break-words text-foreground">{r.comment}</p>}
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </div>
  )
}
