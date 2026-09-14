import { notFound, redirect } from 'next/navigation'

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { TodayCard } from '@/components/workspace/today/TodayCard'
import {
  readReviewWeek,
  readTodayDate,
  TODAY_DATE_PARAM,
  TODAY_REVIEW_PARAM,
} from '@/components/workspace/today/today-date-param'

/**
 * ENG-533 (ENG-529 U3) — the morning card. `/w/[workspaceId]/today`, and `?date=YYYY-MM-DD`.
 *
 * ─── Why this server component holds almost nothing ───
 *
 * The card polls: every fact on it is moved by a cron the browser knows nothing about, so a
 * server-rendered snapshot would be stale before it painted and the client component would have to
 * re-fetch immediately anyway. Rendering the shell here and letting `useTodayPlan` own the read
 * means there is ONE data path — the API — and the component tests exercise the production one
 * rather than a second server-side assembly that only the first paint ever uses.
 *
 * What this page does own is the gate and the param. `readTodayDate` is the READER the param module
 * exists for: the history strip in `TodayCard` emits `?date=`, this reads it, and
 * `__tests__/today-date-param-has-a-reader.test.ts` asserts the two live in different files —
 * the check that `?prompt=first-piece` never had.
 *
 * ─── The gate ───
 *
 * `brand/page.tsx`'s shape: the workspace layout already refuses a locked workspace and bounces it
 * to onboarding, so a request reaching here is for a workspace the caller may open — but the
 * creator-or-staff predicate is applied again rather than assumed, because a page is a URL anyone
 * can type. Both arms 404 rather than 403, so workspace ids stay un-enumerable.
 */

export const dynamic = 'force-dynamic'

type Props = {
  params: Promise<{ workspaceId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function WorkspaceTodayPage({ params, searchParams }: Props) {
  const [{ workspaceId }, query] = await Promise.all([params, searchParams])
  const date = readTodayDate(query[TODAY_DATE_PARAM])
  // ENG-539 — `?review=` is the OTHER reader this page owns. The `weekly_review_ready` notification
  // links here with a week on it, and a param nothing reads is a link that has never worked.
  const reviewWeek = readReviewWeek(query[TODAY_REVIEW_PARAM])

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')

  const service = await createServiceClient()
  const { data: workspaceRow } = await service
    .from('client_workspaces')
    .select('id, created_by')
    .eq('id', workspaceId)
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .maybeSingle()

  const workspace = workspaceRow as { id: string; created_by: string | null } | null
  if (!workspace) notFound()

  const { data: publisher } = await supabase
    .from('publishers')
    .select('is_staff')
    .eq('id', user.id)
    .maybeSingle()
  const isStaff = (publisher as { is_staff?: boolean } | null)?.is_staff === true

  // ONE predicate, the one this codebase uses everywhere: the creator, or staff.
  if (!isStaff && workspace.created_by !== user.id) notFound()

  return <TodayCard workspaceId={workspaceId} date={date} reviewWeek={reviewWeek} />
}
