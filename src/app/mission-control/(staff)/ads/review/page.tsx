import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { createServiceClient } from '@/lib/supabase/server'
import { AdThumb, AiCheckBadge, VerdictBadge } from '@/components/mission-control/ads/AdBits'
import { AiVsHuman } from '@/components/mission-control/ads/AiVsHuman'
import { AuditSummary } from '@/components/mission-control/ads/AuditSummary'
import { ReviewTabs } from '@/components/mission-control/ads/ReviewTabs'
import { latestReviewByVideo, loadAuditData, loadLatestRunResults, loadReviews, loadTestVideos, signTestVideos } from '@/lib/ads/ad-review-data'
import { fmtUsd, groupTestVideos, parseAiCheck, type AdReviewBrandGroup, type AdReviewRecord, type AdTestVideo } from '@/lib/ads/ad-review-view'
import { requireStaff } from '../require-staff'

/**
 * `/mission-control/ads/review` — ENG-1891, staff only: our test ad videos (ENG-1832), grouped by
 * test brand, with the AI check, the cost and Andre's latest verdict. A brand with fewer than 3 videos
 * shows "Not made yet" slots, so the page always shows the 9 planned videos. Above them: the ENG-2265
 * audit summary ("Was the AI right?"), for one check-list version (`?v=`) and mode (`?mode=`), and the
 * ENG-2264 comparison of each video's latest AI check run with the human review.
 */
export const dynamic = 'force-dynamic'

function VideoRow({ video, latest, thumb }: { video: AdTestVideo; latest: AdReviewRecord | null; thumb: string | null }) {
  const check = parseAiCheck(video.aiCheck)
  return (
    <li className="border-b last:border-0">
      <Link
        href={`/mission-control/ads/review/${video.id}`}
        className="flex gap-3 py-3 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
        data-testid={`review-row-${video.id}`}
      >
        <div className="aspect-[9/16] w-16 shrink-0 overflow-hidden rounded-sm bg-muted sm:w-20">
          <AdThumb url={thumb} mediaType="VIDEO" label={`${video.template} thumbnail`} />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground">{video.template}</span>
            <AiCheckBadge check={check} />
            <VerdictBadge verdict={latest?.verdict ?? null} />
          </div>
          <p className="text-sm text-foreground line-clamp-2">{video.hook}</p>
          <p className="text-xs text-muted-foreground tabular-nums">
            {video.workspaceName ?? 'Unknown brand'} · Cost {fmtUsd(video.costUsd)}
            {latest ? ` · Stop scrolling: ${latest.stopScrolling ? 'yes' : 'no'}` : ''}
          </p>
        </div>
      </Link>
    </li>
  )
}

function EmptyRow({ n }: { n: number }) {
  return (
    <li className="flex items-center gap-3 border-b py-3 last:border-0" data-testid="review-slot-empty">
      <div className="aspect-[9/16] w-16 shrink-0 rounded-sm border border-dashed sm:w-20" aria-hidden="true" />
      <div className="space-y-1">
        <p className="font-medium text-muted-foreground">Concept {n}</p>
        <p className="text-sm text-muted-foreground">Not made yet</p>
      </div>
    </li>
  )
}

function BrandSection({ group, thumbs }: { group: AdReviewBrandGroup; thumbs: Map<string, string> }) {
  const made = group.slots.filter((s) => s.kind === 'video').length
  return (
    <section className="space-y-1" aria-labelledby={`brand-${group.category}`}>
      <h2 id={`brand-${group.category}`} className="text-lg font-semibold text-foreground">
        {group.label} <span className="text-sm font-normal text-muted-foreground">· {made} made</span>
      </h2>
      <ul role="list" aria-label={`${group.label} videos`}>
        {group.slots.map((slot) =>
          slot.kind === 'video' ? (
            <VideoRow
              key={slot.video.id}
              video={slot.video}
              latest={slot.latest}
              thumb={slot.video.videoPath ? (thumbs.get(slot.video.videoPath) ?? null) : null}
            />
          ) : (
            <EmptyRow key={`empty-${slot.n}`} n={slot.n} />
          ),
        )}
      </ul>
    </section>
  )
}

export default async function MissionControlAdReviewPage({
  searchParams,
}: { searchParams?: Promise<{ v?: string; mode?: string }> } = {}) {
  await requireStaff('mission-control/ads/review')
  const params = (await searchParams) ?? {}
  const wantVersion = /^\d{1,3}$/.test(params.v ?? '') ? Number(params.v) : null
  const wantMode = params.mode === 'reel' ? 'reel' : 'ad'

  const service = await createServiceClient()
  let videos: AdTestVideo[] = []
  let latest = new Map<string, AdReviewRecord>()
  let runResults: Map<string, unknown> | null = null
  let loadError: string | null = null
  try {
    const [v, reviews, runs] = await Promise.all([loadTestVideos(service), loadReviews(service), loadLatestRunResults(service)])
    videos = v
    latest = latestReviewByVideo(reviews)
    runResults = runs
  } catch (error) {
    console.error('[mission-control/ads/review] load failed:', error)
    loadError = 'The test videos could not be read. Try again in a minute.'
  }
  const [thumbs, audit] = await Promise.all([signTestVideos(service, videos), loadAuditData(service)])
  const groups = groupTestVideos(videos, latest)
  const reviewed = videos.filter((v) => latest.has(v.id)).length

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="space-y-3">
          <Link
            href="/mission-control/ads"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            Ad library
          </Link>
          <div>
            <h1 className="type-heading-sm lg:type-heading-md text-foreground">Ad review</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Our test ads, 3 per test brand. Open one to watch it and choose keep, fix or drop. Staff only.
            </p>
          </div>
          <ReviewTabs current="videos" />
          {!loadError && (
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {videos.length} made · {reviewed} reviewed
            </p>
          )}
        </div>

        {loadError ? (
          <p className="text-sm text-destructive">{loadError}</p>
        ) : (
          <>
            <AuditSummary data={audit} version={wantVersion} mode={wantMode} />
            <AiVsHuman videos={videos} latest={latest} runResults={runResults} />
            {groups.map((g) => (
              <BrandSection key={g.category} group={g} thumbs={thumbs} />
            ))}
          </>
        )}
      </div>
    </div>
  )
}
