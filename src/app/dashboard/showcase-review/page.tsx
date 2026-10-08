import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { canOpenShowcaseReview } from '@/lib/dashboard/showcase-reviewers'
import { loadStaffShowcaseQueue } from '@/lib/dashboard/showcase-intake-store'
import { decideShowcasePost } from './actions'

function reviewLength(row: Awaited<ReturnType<typeof loadStaffShowcaseQueue>>[number]): string {
  const source = row.settings.duration
  const create = row.settings.prefillDuration
  if (row.runnable && typeof create === 'number') {
    return source !== null && source !== create
      ? `Create uses ${create}s (source ${source}s)`
      : `Create uses ${create}s`
  }
  return `${source ?? '—'}s`
}

export const metadata = { title: 'Showcase review | A47' }

export default async function ShowcaseReviewPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')
  const { data: isStaff } = await supabase.rpc('is_staff', { uid: user.id })
  if (!canOpenShowcaseReview({ email: user.email, isStaff: isStaff === true })) redirect('/dashboard')

  const queue = await loadStaffShowcaseQueue()
  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <h1 className="text-xl font-semibold">Showcase review</h1>
      <p className="mt-1 text-sm text-muted-foreground">Pending clips stay on this page. Approve saves our copy. Customers see it under Seedance 2.5 on Home.</p>
      {queue.length === 0 ? <p className="mt-8 text-sm">No posts waiting.</p> : (
        <ul className="mt-6 space-y-4">
          {queue.map((row) => (
            <li key={row.id} className="grid gap-4 rounded-2xl border border-border bg-card p-4 md:grid-cols-[280px_1fr]">
              <div>
                {row.review_video_url ? (
                  <video className="w-full rounded-lg bg-black" controls src={row.review_video_url} />
                ) : null}
                {row.reference_image_url ? (
                  // The reference is the source photo staff need to see. It is not copied onto Home.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="mt-2 max-h-40 w-full rounded-lg object-contain bg-black" src={row.reference_image_url} alt="" />
                ) : null}
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{row.runnable ? 'Seedance 2.5 · runnable' : `${row.job_type} · not runnable`} · {row.likes ?? 0} likes</p>
                <h2 className="mt-1 font-medium">{row.title}</h2>
                <p className="mt-2 text-sm">
                  {reviewLength(row)} · {row.settings.width ?? '—'}×{row.settings.height ?? '—'} · {row.settings.aspectRatio ?? '—'} · sound {row.settings.generateAudio ? 'on' : 'off'}
                </p>
                <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs">{row.prompt}</pre>
                <form action={decideShowcasePost} className="mt-3 flex gap-2">
                  <input type="hidden" name="id" value={row.id} />
                  <button className="rounded-full bg-foreground px-4 py-2 text-sm text-background disabled:opacity-40" name="decision" value="published" disabled={!row.runnable} type="submit">Approve</button>
                  <button className="rounded-full bg-muted px-4 py-2 text-sm" name="decision" value="rejected" type="submit">Reject</button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
