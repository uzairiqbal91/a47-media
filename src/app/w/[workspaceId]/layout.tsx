import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect, notFound } from 'next/navigation'
import { AppToaster } from '@/components/shell/AppToaster'
import { AnalyticsIdentity } from '@/components/analytics/AnalyticsIdentity'
import { WorkspaceSidebar } from '@/components/workspace/WorkspaceSidebar'
import { MissionControlHeader } from '@/components/mission-control/MissionControlHeader'
import { WorkspaceProvider } from '@/components/workspace/WorkspaceProvider'
import { WorkspaceTabs } from '@/components/workspace/WorkspaceTabs'
import { ChatPanelWrapper } from '@/components/workspace/ChatPanelWrapper'
import { MobileTabBar } from '@/components/dashboard/MobileTabBar'
import { CreditBalanceProvider } from '@/components/credits/CreditBalanceProvider'
import { CreditBalanceErrorBoundary } from '@/components/credits/CreditBalanceErrorBoundary'
import { getCreditsWithAutoInit } from '@/lib/workspace/init-credits'
import { formatPublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { listStaffClientWorkspaces } from '@/lib/clients/staff-client-list'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { workspaceWorkbenchMetadata } from '@/lib/workspace/workbench-title'

const WORKSPACE_DETAIL_SELECT = `
  *,
  lenses!client_workspaces_lens_id_fkey (id, name),
  brand_kits!client_workspaces_brand_kit_id_fkey (id, colors, guidelines),
  workspace_content_stats (
    draft_count,
    pending_review_count,
    approved_count,
    published_count
  )
`

export async function generateMetadata({
  params,
}: {
  params: Promise<{ workspaceId: string }>
}) {
  const { workspaceId } = await params
  return workspaceWorkbenchMetadata(workspaceId)
}

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ workspaceId: string }>
}) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  // Fetch the workspace detail (owner fast-path), the cross-staff sidebar list,
  // and credits in parallel. The detail query is owner-bound by RLS; a staff
  // user opening a colleague's workspace gets 0 rows here and falls through to
  // the staff service-client lookup below (cross-staff visibility).
  const [workspaceResult, sidebarRows, creditsResult, viewerResult, staffResult] = await Promise.all([
    supabase
      .from('client_workspaces')
      .select(WORKSPACE_DETAIL_SELECT)
      .eq('id', workspaceId)
      .is('archived_at', null)
      .maybeSingle(),
    listStaffClientWorkspaces(user.id),
    getCreditsWithAutoInit(user.id, supabase),
    // The viewer's own display name — labels their optimistic chat bubble (R11); matches the name the
    // conversations/messages API resolves from `publishers`. Self-read, RLS-safe; null → unlabelled.
    supabase.from('publishers').select('display_name, name').eq('id', user.id).maybeSingle(),
    // ENG-316 (U3) — staffness for EVERY viewer, not only the cross-staff fallback below.
    //
    // That fallback answers a narrower question: "is this staff opening someone ELSE's workspace",
    // because it only runs when the owner-bound query returned nothing. Staff frequently OWN the
    // workspaces they created, and those viewers take the owner fast path — so a banner keyed on
    // the fallback's signal would be invisible to exactly the operators it is for. The fallback now
    // reuses this answer rather than asking again.
    supabase.rpc('is_staff', { uid: user.id }),
  ])

  const viewerName = formatPublisherDisplayName(
    viewerResult.data as { display_name?: string | null; name?: string | null } | null,
  )

  let workspace = workspaceResult.data

  const isStaffViewer = staffResult.data === true

  // Staff cross-access: if the owner-bound query returned nothing, allow any
  // is_staff user to open a non-archived client workspace via the verified
  // service client (RLS on client_workspaces stays single-owner — the bypass
  // lives at this boundary). Mirrors `createStaffWorkspaceSession`.
  if (!workspace) {
    if (isStaffViewer) {
      const service = await createServiceClient()
      const { data: staffWorkspace } = await service
        .from('client_workspaces')
        .select(WORKSPACE_DETAIL_SELECT)
        .eq('id', workspaceId)
        .is('archived_at', null)
        .maybeSingle()
      workspace = staffWorkspace ?? null
    }
  }

  if (!workspace) {
    notFound()
  }

  // O6 hard gate (UI): a workspace that has not gone live has no usable full surface yet — send
  // every tab to the onboarding flow, which is where its Master Lens is generated and promoted.
  // Promotion flips it to 'onboarded' and this redirect stops firing (U9a · R15). Grandfathered
  // clients are 'onboarded' → unaffected.
  //
  // This used to compare against 'onboarding' directly, which failed OPEN — any value other than
  // that literal rendered as unlocked, while the server's own gate failed CLOSED on the same column.
  // `isWorkspaceUnlocked` is the shared predicate and it fails closed, so the two halves cannot
  // drift again. The query param lets the destination say WHY it bounced.
  if (!isWorkspaceUnlocked((workspace as { onboarding_status?: string }).onboarding_status)) {
    redirect(`/mission-control/onboard/${workspaceId}?locked=master_lens`)
  }

  // ENG-421 U4 / KTD9 — the never-approved banner is GONE from the workspace chrome.
  //
  // It sat here, above every tab, and said "this client's rules never reach the writer". ENG-404
  // made that false, and U3 makes every voice edit insert a fresh unreviewed version — so this
  // banner would now be permanently lit for every actively-maintained client, on every tab. A
  // warning that is always on is a warning nobody reads.
  //
  // The state it described is still shown, as `RulesReviewNotice`, beside the rules it is about:
  // the Brand Book's Rules chapter and the onboarding build board.

  const creditBalance = creditsResult

  const sidebarWorkspaces = sidebarRows.workspaces.map((ws) => ({
    ...ws,
    status: 'idle' as const,
  }))

  const stats = Array.isArray(workspace.workspace_content_stats)
    ? workspace.workspace_content_stats[0] ?? null
    : workspace.workspace_content_stats ?? null

  return (
    /*
      ENG-439 U1 (R23) — `h-dvh`, not `h-screen`. `100vh` on mobile Safari measures the viewport
      with the URL bar COLLAPSED, i.e. taller than what is actually on screen, so the bottom of the
      feed sat under the browser chrome with no way to scroll to it. `dvh` measures what the viewer
      can see.

      The tab bar's height is deliberately NOT subtracted here. `MobileTabBar` is `position: fixed`,
      so it takes no space in flow, and `<main>`'s `mobile-nav-clearance` padding is what keeps the
      last card off it. Subtracting it from the shell as well would double-count and leave a dead
      band exactly one bar tall — the opposite of the overflow this fixes. (`.mobile-shell-height`
      in globals.css DOES subtract it, for a different shape: a fixed-height studio box that cannot
      use padding to move its own bottom edge.)
    */
    <div className="flex h-dvh w-full overflow-hidden bg-background">
      <WorkspaceSidebar workspaces={sidebarWorkspaces} />

      <div className="flex-1 flex flex-col h-dvh overflow-hidden">
        <CreditBalanceErrorBoundary>
          <CreditBalanceProvider userId={user.id} initialBalance={creditBalance}>
            <MissionControlHeader
              user={user}
              publisherName={viewerName}
              title={workspace.name}
              subtitle="Client Workspace"
            />

            <WorkspaceProvider
              workspace={workspace}
              stats={stats}
              viewerName={viewerName}
              isStaffViewer={isStaffViewer}
            >
              {/*
                INSIDE the provider (ENG-439 KTD1). The phone pill carries a live count of pieces
                awaiting review, and this component used to render as a SIBLING ABOVE the provider —
                where context is unreachable and a server-rendered prop is frozen until the next
                navigation, so the badge could never move. `WorkspaceProvider` renders no DOM of its
                own, so the flex column is unchanged by the move.
              */}
              <WorkspaceTabs workspaceId={workspaceId} />

              <div className="flex-1 flex overflow-hidden">
                {/* ChatPanel persists across tab navigation (hidden via CSS when not on chat tab) */}
                <ChatPanelWrapper workspaceId={workspaceId} />
                {/* Scroll owner for document tabs (Brand, Automations, Config). Feed/Library pages fit
                    with h-full and keep their own internal scroll, so they never double-scroll here. */}
                <main className="flex-1 min-h-0 overflow-y-auto mobile-nav-clearance empty:hidden">
                  {children}
                </main>
              </div>
            </WorkspaceProvider>
          </CreditBalanceProvider>
        </CreditBalanceErrorBoundary>
      </div>

      {/* Outside the `flex h-dvh` row, for the same reason as the dashboard and Mission Control
          shells: a non-fixed sibling of `<main>` becomes a flex item and eats a column. */}
      <MobileTabBar isStaff={isStaffViewer} />

      <AnalyticsIdentity userId={user.id} isStaff={isStaffViewer} />
      <AppToaster />
    </div>
  )
}
