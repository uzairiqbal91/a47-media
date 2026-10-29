import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { canOpenShowcaseReview } from '@/lib/dashboard/showcase-reviewers'
import { loadStaffShowcaseQueue, type StaffShowcaseRow } from '@/lib/dashboard/showcase-intake-store'
import { showcaseCardResolution, showcaseCreateDuration, showcaseReferenceUrls } from '@/lib/dashboard/showcase-intake'
import { heldSubmitWaitMinutes, showcaseHoldVendor } from '@/lib/dashboard/showcase-recreation'
import { loadStaffCompletedGenerations } from '@/lib/dashboard/showcase-manual-promote'
import { ShowcaseReviewTabsContainer } from '@/components/dashboard/ShowcaseReviewTabsContainer'
import { ShowcaseDecisionButtons } from '@/components/dashboard/ShowcaseDecisionButtons'
import { ShowcaseRunAgainDialog } from '@/components/dashboard/ShowcaseRunAgainDialog'
import { ShowcaseStableVideo } from '@/components/dashboard/ShowcaseStableVideo'
import { openShowcaseCanvas, refundHeldShowcaseAction } from './actions'

function reviewLength(row: StaffShowcaseRow): string {
  const source = row.settings.duration
  if (row.runnable && typeof row.settings.prefillDuration === 'number') {
    const create = showcaseCreateDuration(row.settings, row.model_key)
    return source !== null && source !== create
      ? `Create uses ${create}s (source ${source}s)`
      : `Create uses ${create}s`
  }
  return `${source ?? '—'}s`
}

function statusLine(status: string): string {
  if (status === 'generating') return ' · making our version'
  if (status === 'preview') return ' · preview ready'
  if (status === 'finalizing') return ' · generating 1080p HD render'
  if (status === 'held') return ' · 1080p ready for review'
  if (status === 'failed') return ' · our version failed'
  if (status === 'rejected') return ' · taken down / rejected'
  return ''
}

export const metadata = { title: 'Showcase review | A47' }

/** The logo burn runs in the showcase-logo route. This action waits for that 1080p pass. */
export const maxDuration = 300

export default async function ShowcaseReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ pages?: string }>
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')
  const { data: isStaff } = await supabase.rpc('is_staff', { uid: user.id })
  if (!canOpenShowcaseReview({ email: user.email, isStaff: isStaff === true })) redirect('/dashboard')

  // ENG-1522: ?pages=N loads N pages of new/rejected posts. Decision posts always load in full.
  const backlogPages = Math.max(1, Math.floor(Number((await searchParams).pages)) || 1)
  const [
    { rows: queue, waitingCount, backlogTotal, backlogFrom, backlogShown, hasMoreBacklog },
    staffGenerations,
  ] = await Promise.all([
    loadStaffShowcaseQueue(backlogPages),
    loadStaffCompletedGenerations(user.id),
  ])

  const hasActiveWork = queue.some((r) => r.status === 'generating' || r.status === 'finalizing')

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Showcase Management</h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Promote your finished creations or review 1080p master renders before publishing to Home.
          </p>
        </div>
        <Link className="text-sm underline text-muted-foreground hover:text-foreground" href="/dashboard/showcase-review/approved">
          View Approved Showcase
        </Link>
      </div>

      <ShowcaseReviewTabsContainer
        generations={staffGenerations}
        queueCount={waitingCount}
        hasActiveWork={hasActiveWork}
        childrenQueue={
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
              <div>
                <h2 className="text-base font-semibold">Review &amp; Recreation Queue</h2>
                <p className="text-xs text-muted-foreground">
                  Inspect preview drafts, render 1080p HD files, and burn logos to publish.
                </p>
              </div>
              <span className="text-xs text-muted-foreground">{waitingCount} waiting</span>
            </div>

            {queue.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                No showcase posts currently waiting in queue. Use the &quot;Send to Review&quot; tab to queue a generation.
              </div>
            ) : (
              <ul className="mt-6 space-y-4">
                {queue.map((row) => {
                  const sources = showcaseReferenceUrls(row.reference_image_url, row.settings ?? {})
                  const sheetReady = row.owned_poster_path.startsWith('https://')
                  // ENG-1247: rejected posts stay closed. No sheet and no reference stills opens an empty image slot.
                  const showStudio = row.status !== 'rejected' && (sheetReady || sources.length === 0)
                  const isHeld = row.status === 'held'
                  const isFinalizing = row.status === 'finalizing'
                  // ENG-1454: an active post only carries an error once ops was alerted that it is stuck.
                  const isStuck = (row.status === 'generating' || isFinalizing) && Boolean(row.generation_error)
                  const hold = row.settings?.submitUnknown
                  const waitMinutes = heldSubmitWaitMinutes(hold)
                  const holdVendor = showcaseHoldVendor(hold)

                  return (
                    <li key={row.id} className="grid gap-4 rounded-2xl border border-border bg-card p-4 md:grid-cols-[280px_1fr]">
                      <div>
                        {row.review_video_url ? (
                          <div>
                            <p className="mb-1 text-xs text-muted-foreground">Original source video</p>
                            <ShowcaseStableVideo className="w-full rounded-lg bg-black" src={row.review_video_url} />
                          </div>
                        ) : null}
                        {sources.length > 0 ? (
                          <div className="mt-2">
                            <p className="mb-1 text-xs text-muted-foreground">
                              {sources.length > 1 ? 'Character reference images' : 'Character reference image'}
                            </p>
                            <div className="flex gap-2 overflow-x-auto">
                              {sources.map((url) => (
                                // Staff need the uploaded stills. They are not copied onto Home.
                                // eslint-disable-next-line @next/next/no-img-element
                                <img key={url} className="h-24 w-24 shrink-0 rounded-lg object-contain bg-black" src={url} alt="" />
                              ))}
                            </div>
                          </div>
                        ) : null}
                        {sheetReady ? (
                          <div className="mt-2">
                            <p className="mb-1 text-xs text-muted-foreground">
                              {sources.length > 0 || row.owned_poster_path.includes('-poster.')
                                ? 'Cover poster (Home thumbnail)'
                                : 'Our character sheet'}
                            </p>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img className="max-h-40 w-full rounded-lg object-contain bg-black" src={row.owned_poster_path} alt="" />
                          </div>
                        ) : null}
                        {row.preview_video_url?.startsWith('https://') ? (
                          <div className="mt-2">
                            <p className="mb-1 text-xs font-semibold text-muted-foreground">
                              {isHeld ? 'Original Draft' : 'Preview Draft'}
                            </p>
                            <ShowcaseStableVideo className="w-full rounded-lg bg-black" src={row.preview_video_url} />
                          </div>
                        ) : null}
                        {isFinalizing ? (
                          <div className="mt-2 flex h-28 w-full flex-col items-center justify-center rounded-lg border border-dashed border-border bg-muted/30 p-3 text-center">
                            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground mb-1.5" />
                            <p className="text-xs font-medium text-foreground">Rendering 1080p HD Video</p>
                            <p className="text-[11px] text-muted-foreground">Master video will appear here</p>
                          </div>
                        ) : null}
                        {row.final_video_url?.startsWith('https://') ? (
                          <div className="mt-2">
                            <div className="mb-1 flex items-center justify-between">
                              <p className="text-xs font-medium text-foreground">1080p HD Video (Clean / Unburned)</p>
                              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">1080p HD</span>
                            </div>
                            <ShowcaseStableVideo className="w-full rounded-lg bg-black" src={row.final_video_url} />
                          </div>
                        ) : null}
                      </div>

                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-muted px-2 py-0.5 text-xs font-mono font-medium text-foreground">
                            {row.model_key?.includes('genjutsu')
                              ? 'Genjutsu Motion Transfer'
                              : row.model_key?.includes('seedance')
                                ? 'Seedance 2.5'
                                : row.model_key || (row.runnable ? 'Seedance 2.5' : row.job_type)}
                          </span>
                          <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                            {showcaseCardResolution(row)}
                          </span>
                          <p className="text-sm text-muted-foreground">
                            {row.likes ?? 0} likes{statusLine(row.status)}
                          </p>
                          {row.status === 'rejected' ? (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                              Taken Down
                            </span>
                          ) : null}
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <label htmlFor={`title-${row.id}`} className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                            Title
                          </label>
                          <input
                            id={`title-${row.id}`}
                            name="title"
                            defaultValue={row.title}
                            form={`decision-form-${row.id}`}
                            className="min-w-[220px] rounded-lg border border-border bg-background px-3 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            placeholder="e.g. Sushi Bistro"
                          />
                        </div>

                        <p className="mt-2 text-sm text-muted-foreground">
                          {reviewLength(row)} · {row.settings.width ?? '—'}×{row.settings.height ?? '—'} · {row.settings.aspectRatio ?? '—'} · sound {row.settings.generateAudio ? 'on' : 'off'}
                        </p>

                        <div className="mt-3">
                          <label htmlFor={`prompt-${row.id}`} className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                            Prompt
                          </label>
                          <textarea
                            id={`prompt-${row.id}`}
                            name="prompt"
                            defaultValue={row.owned_prompt?.trim() || row.prompt}
                            form={`decision-form-${row.id}`}
                            rows={3}
                            className="mt-1 w-full rounded-lg border border-border bg-background p-2.5 text-xs font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          />
                        </div>

                        {(row.status === 'failed' || row.status === 'held' || isStuck) && row.generation_error ? (
                          <p className="mt-3 text-sm text-destructive">{row.generation_error}</p>
                        ) : null}

                        {row.status === 'generating' && !isStuck && waitMinutes === 0 ? (
                          <p className="mt-3 text-sm text-muted-foreground">
                            Making our still, then the preview draft. This card is not on Home yet.
                          </p>
                        ) : null}

                        {row.status === 'preview' ? (
                          <p className="mt-3 text-sm text-muted-foreground">
                            Preview ready. Click &quot;Generate 1080p HD&quot; to render the high-definition master.
                          </p>
                        ) : null}

                        {waitMinutes > 0 ? (
                          <p className="mt-3 text-sm text-muted-foreground">
                            Still checking whether {holdVendor} made this video. Try Run Again in {waitMinutes} min.
                          </p>
                        ) : null}

                        {row.status === 'finalizing' && !isStuck && waitMinutes === 0 ? (
                          <p className="mt-3 text-sm text-muted-foreground flex items-center gap-1.5">
                            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                            Rendering 1080p HD video. Once complete, you will review the unburned video here before publishing.
                          </p>
                        ) : null}

                        {row.status === 'held' ? (
                          <p className="mt-3 text-sm text-foreground">
                            1080p HD video is ready for review. Watch the clean video on the left, then click &quot;Burn Logo &amp; Publish to Home&quot; when approved.
                          </p>
                        ) : null}

                        {row.status === 'rejected' ? (
                          <p className="mt-3 text-sm text-muted-foreground">
                            This post is taken down or rejected. Click &quot;Run Again&quot; to inspect assets, adjust the prompt or resolution, and re-run.
                          </p>
                        ) : null}

                        <div className="mt-4 flex flex-wrap items-center gap-2">
                          <form id={`decision-form-${row.id}`} className="inline-flex">
                            <input type="hidden" name="id" value={row.id} />
                            <ShowcaseDecisionButtons
                              id={row.id}
                              status={row.status}
                              runnable={row.runnable}
                            />
                          </form>

                          <ShowcaseRunAgainDialog
                            id={row.id}
                            title={row.title}
                            prompt={row.owned_prompt?.trim() || row.prompt}
                            modelKey={row.model_key}
                            referenceImageUrl={row.reference_image_url || sources[0] || (sheetReady ? row.owned_poster_path : null)}
                            sourceVideoUrl={row.settings?.sourceVideoUrl || row.settings?.attachedVideoUrl || row.settings?.videoUrl || row.review_video_url}
                            currentResolution={(row.settings?.resolution as string) || (row.settings?.height ? `${row.settings.height}p` : null)}
                            currentDuration={showcaseCreateDuration(row.settings, row.model_key)}
                            currentAspectRatio={row.settings?.aspectRatio ?? null}
                            buttonClassName={
                              row.status === 'rejected'
                                ? 'rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background hover:bg-foreground/90 transition-colors cursor-pointer'
                                : 'rounded-full bg-muted px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer'
                            }
                          />

                          {hold?.alertedAt && holdVendor === 'BytePlus' && (row.status === 'generating' || row.status === 'finalizing') ? (
                            <form action={refundHeldShowcaseAction} className="inline-flex">
                              <input type="hidden" name="id" value={row.id} />
                              <input type="hidden" name="heldAt" value={hold.at} />
                              <button className="rounded-full bg-muted px-4 py-2 text-sm text-muted-foreground hover:text-foreground transition-colors cursor-pointer" type="submit">
                                BytePlus made nothing — refund
                              </button>
                            </form>
                          ) : null}

                          {showStudio ? (
                            <form action={openShowcaseCanvas} className="inline-flex">
                              <input type="hidden" name="id" value={row.id} />
                              <button className="rounded-full bg-muted px-4 py-2 text-sm text-muted-foreground hover:text-foreground transition-colors cursor-pointer" type="submit">
                                {sheetReady ? 'Open in Power Studio' : 'Open in Power Studio — add your own image'}
                              </button>
                            </form>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}

            {backlogTotal > 0 ? (
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-xs text-muted-foreground">
                <span>
                  Showing new and taken-down posts {backlogShown > 0 ? backlogFrom + 1 : 0}–{backlogFrom + backlogShown} of {backlogTotal}
                </span>
                {backlogFrom > 0 ? (
                  <Link className="underline hover:text-foreground" href="/dashboard/showcase-review">
                    Back to newest
                  </Link>
                ) : null}
                {hasMoreBacklog ? (
                  <Link
                    className="rounded-full bg-muted px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
                    href={`/dashboard/showcase-review?pages=${backlogPages + 1}`}
                    scroll={false}
                  >
                    Load more
                  </Link>
                ) : null}
              </div>
            ) : null}
          </div>
        }
      />
    </main>
  )
}
