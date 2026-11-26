import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { loadApprovedShowcasePosts } from '@/lib/dashboard/showcase-intake-store'
import { canOpenShowcaseReview, SHOWCASE_REVIEW_HREF } from '@/lib/dashboard/showcase-reviewers'
import { showcaseCreateDuration } from '@/lib/dashboard/showcase-intake'
import { openShowcaseCanvas, takeDownShowcasePost, unpublishToQueueAction } from '../actions'
import { ShowcaseRunAgainDialog } from '@/components/dashboard/ShowcaseRunAgainDialog'
import { ShowcaseTitleEditor } from '@/components/dashboard/ShowcaseTitleEditor'
import { ShowcaseUseCaseEditor } from '@/components/dashboard/ShowcaseUseCaseSelect'

import { cn } from '@/lib/utils'

export const metadata = { title: 'Approved showcase | A47' }

export default async function ApprovedShowcasePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')
  const { data: isStaff } = await supabase.rpc('is_staff', { uid: user.id })
  if (!canOpenShowcaseReview({ email: user.email, isStaff: isStaff === true })) redirect('/dashboard')

  const posts = await loadApprovedShowcasePosts()
  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <p className="text-sm">
        <Link className="text-muted-foreground underline" href={SHOWCASE_REVIEW_HREF}>Showcase review</Link>
      </p>
      <h1 className="mt-2 text-xl font-semibold">Approved</h1>
      <p className="mt-1 text-sm text-muted-foreground">These videos have the A47 logo and are on Home. Staff and the named review accounts can open this page.</p>
      {posts.length === 0 ? <p className="mt-8 text-sm">No approved videos yet.</p> : (
        <ul className="mt-6 space-y-6">
          {posts.map((post) => {
            const isVertical = post.aspectRatio === '9:16'
            return (
              <li key={post.id} className="rounded-2xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <ShowcaseTitleEditor id={post.id} title={post.title} />
                      <span className="rounded bg-muted px-2 py-0.5 text-xs font-mono font-medium text-foreground">
                        {post.modelKey?.includes('genjutsu') ? 'Genjutsu Motion Transfer' : post.modelKey || 'Seedance 2.5'}
                      </span>
                      <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                        {post.resolution ?? `${post.height ?? 480}p`}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {post.likes ?? 0} likes · {post.width ?? '—'}×{post.height ?? '—'} · {post.aspectRatio ?? '—'} · {post.duration ? `${post.duration}s` : '—'} · sound {post.generateAudio ? 'on' : 'off'}
                    </p>
                    {post.prompt ? (
                      <p className="mt-1.5 text-xs font-mono text-muted-foreground line-clamp-2 max-w-xl">
                        &quot;{post.prompt}&quot;
                      </p>
                    ) : null}
                    <ShowcaseUseCaseEditor className="mt-3" postId={post.id} useCase={post.useCase} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <ShowcaseRunAgainDialog
                      id={post.id}
                      title={post.title}
                      prompt={post.prompt}
                      modelKey={post.modelKey}
                      referenceImageUrl={post.referenceImageUrl}
                      sourceVideoUrl={post.sourceVideoUrl || post.reviewVideoUrl}
                      currentResolution={post.resolution}
                      currentDuration={showcaseCreateDuration({ duration: post.duration }, post.modelKey)}
                      currentAspectRatio={post.aspectRatio}
                      buttonText="Run Again"
                    />
                    <form action={unpublishToQueueAction}>
                      <input type="hidden" name="id" value={post.id} />
                      <button className="rounded-full bg-muted px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer" type="submit" title="Remove from Home and move back to review queue">
                        Unpublish to Queue
                      </button>
                    </form>
                    <form action={takeDownShowcasePost}>
                      <input type="hidden" name="id" value={post.id} />
                      <button className="rounded-full bg-muted px-4 py-2 text-sm font-medium text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer" type="submit">
                        Take Down
                      </button>
                    </form>
                    <form action={openShowcaseCanvas}>
                      <input type="hidden" name="id" value={post.id} />
                      <button className="rounded-full bg-muted px-4 py-2 text-sm font-medium hover:bg-muted/80 transition-colors cursor-pointer" type="submit">
                        Open in Power Studio
                      </button>
                    </form>
                  </div>
                </div>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  {post.reviewVideoUrl ? (
                    <div className="flex flex-col">
                      <p className="mb-1 text-xs text-muted-foreground">Original source video</p>
                      <div className="flex flex-1 items-center justify-center rounded-lg bg-black p-2">
                        <video
                          className={cn('rounded-md object-contain max-h-[500px]', isVertical ? 'max-w-[280px] w-auto' : 'w-full aspect-video')}
                          controls
                          src={post.reviewVideoUrl}
                        />
                      </div>
                    </div>
                  ) : null}
                  <div className="flex flex-col">
                    <p className="mb-1 text-xs text-muted-foreground">Our version (with A47 logo)</p>
                    <div className="flex flex-1 items-center justify-center rounded-lg bg-black p-2">
                      <video
                        className={cn('rounded-md object-contain max-h-[500px]', isVertical ? 'max-w-[280px] w-auto' : 'w-full aspect-video')}
                        controls
                        src={post.playbackUrl}
                      />
                    </div>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </main>
  )
}
