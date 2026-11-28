import { ClientUsageBar } from '@/components/mission-control/ClientUsageBar'
import { getClientUsageDisplay } from '@/lib/usage/workspace-billing-display'
import { getRequestAuth } from '@/lib/auth/request-auth'
import { resolveWorkspaceActorForRender } from '@/lib/workspace/render-workspace-actor'
import { canReviewWorkspace } from '@/lib/workspace/mc-capabilities'
import { isClientView, isOwnBrandClientView } from '@/lib/workspace/client-view'
import { getViewerCapabilities } from '@/lib/workspace/client-view-gate'
import { loadClientShellData } from '@/lib/workspace/client-shell-data'
import { ClientWorkspaceShell } from '@/components/workspace/client-view/ClientWorkspaceShell'
import Link from 'next/link'
import { redirect, notFound } from 'next/navigation'
import { AppToaster } from '@/components/shell/AppToaster'
import { AnalyticsIdentity } from '@/components/analytics/AnalyticsIdentity'
import { MissionControlFrame } from '@/components/mission-control/MissionControlFrame'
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
import { cn } from '@/lib/utils'
import { fraunces } from '@/app/fonts'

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
  // ENG-1219 — one Auth call per request, shared with the page and the tab title.
  const { supabase, user } = await getRequestAuth()

  if (!user) {
    redirect('/auth/login')
  }

  // ENG-885: Determine if user is external (limited access) via capability model
  // Do NOT use actor.via === 'allowlist' — owner short-circuit would show ChatPanel to allowlisted owners
  // Request-cached, so the page under this layout reuses the same lookup.
  //
  // ENG-1219 — it needs only the user id, so it starts now and runs beside the access check instead
  // of after it. Nothing reads it until the actor is authorized below, and a failure still surfaces
  // only after that check, exactly as when the two ran one after the other.
  const capabilitiesRead = getViewerCapabilities(user.id)
  capabilitiesRead.catch(() => {})

  const actor = await resolveWorkspaceActorForRender(workspaceId, user.id)
  if (!actor.ok) {
    if (actor.reason === 'infra_error') throw new Error('Unable to verify workspace access')
    notFound()
  }

  const capabilities = await capabilitiesRead
  const isExternalUser = capabilities.kind === 'external'
  const canReview = canReviewWorkspace(capabilities, workspaceId)

  // ENG-1073 — invited clients get their own shell and return here, before the staff query below.
  // That query selects the whole `client_workspaces` row (agent config included) and hands it to a
  // client component, so a client must never reach it. Staff and owners continue unchanged.
  // ENG-2108: a customer on a brand they created for themselves gets the client view too, and reviews
  // its posts as its owner. Making things stays in chat.
  const ownBrand = isOwnBrandClientView(capabilities, actor.workspace, user.id)
  if (isClientView(capabilities) || ownBrand) {
    const shell = await loadClientShellData(actor.client, supabase, workspaceId, user.id)
    if (!shell) notFound()
    return (
      <>
        <ClientWorkspaceShell
          workspaceId={workspaceId}
          workspaceName={shell.workspaceName}
          viewerName={shell.viewerName}
          pendingCount={shell.pendingCount}
          waitingForLive={shell.waitingForLive}
          canReview={canReview || ownBrand}
          ownBrand={ownBrand}
        >
          {children}
        </ClientWorkspaceShell>
        <AnalyticsIdentity userId={user.id} isStaff={false} />
        <AppToaster />
      </>
    )
  }

  // ENG-1144 — staff see the client account's weekly usage under the header. ENG-1219: started with
  // the batch below rather than after it (three reads in a row). Whether it is SHOWN is still decided
  // by `is_staff` below, exactly as before; this only starts the read early for a staff viewer.
  const clientUsageRead = capabilities.kind === 'staff' ? getClientUsageDisplay(workspaceId) : null
  clientUsageRead?.catch(() => {})

  // Authorize the production workspace before credits or any workspace content is loaded.
  const [workspaceResult, sidebarRows, creditsResult, viewerResult, staffResult] = await Promise.all([
    actor.client
      .from('client_workspaces')
      .select(WORKSPACE_DETAIL_SELECT)
      .eq('id', workspaceId)
      .eq('workspace_kind', 'standard')
      .is('archived_at', null)
      .maybeSingle(),
    listStaffClientWorkspaces(user.id),
    getCreditsWithAutoInit(user.id, supabase, { emailVerified: Boolean(user.email_confirmed_at) }),
    // The viewer's own display name — labels their optimistic chat bubble (R11); matches the name the
    // conversations/messages API resolves from `publishers`. Self-read, RLS-safe; null → unlabelled.
    supabase.from('publishers').select('display_name, name').eq('id', user.id).maybeSingle(),
    // Staff may also own a workspace, so the actor's owner/staff authorization arm is not a role check.
    supabase.rpc('is_staff', { uid: user.id }),
  ])

  const viewerName = formatPublisherDisplayName(
    viewerResult.data as { display_name?: string | null; name?: string | null } | null,
  )

  const workspace = workspaceResult.data

  const isStaffViewer = staffResult.data === true

  if (!workspace) {
    notFound()
  }

  // ENG-1144 — read-only, cached for the request; never shown to the client or an external reviewer.
  const clientUsage = isStaffViewer ? await (clientUsageRead ?? getClientUsageDisplay(workspaceId)) : null

  // O6 hard gate (UI): a workspace that has not gone live has no usable full surface yet — send
  // every tab to the onboarding flow, which is where its Master Lens is generated and promoted.
  // Promotion flips it to 'onboarded' and this redirect stops firing (U9a · R15). Grandfathered
  // clients are 'onboarded' → unaffected.
  //
  // This used to compare against 'onboarding' directly, which failed OPEN — any value other than
  // that literal rendered as unlocked, while the server's own gate failed CLOSED on the same column.
  // `isWorkspaceUnlocked` is the shared predicate and it fails closed, so the two halves cannot
  // drift again. The query param lets the destination say WHY it bounced.
  const unlocked = isWorkspaceUnlocked((workspace as { onboarding_status?: string }).onboarding_status)
  const waitingForLive = isExternalUser && !unlocked
  if (!unlocked && !isExternalUser) {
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
      so it takes no space in flow, and the page column's `mobile-nav-clearance` padding is what keeps the
      last card off it. Subtracting it from the shell as well would double-count and leave a dead
      band exactly one bar tall — the opposite of the overflow this fixes. (`.mobile-shell-height`
      in globals.css DOES subtract it, for a different shape: a fixed-height studio box that cannot
      use padding to move its own bottom edge.)
    */
    // ENG-1486: same A47 wrapper as the staff shell and the client view (see `ClientWorkspaceShell`).
    <div className={cn('theme-creator theme-a47 h-dvh w-full overflow-hidden bg-background text-foreground', fraunces.variable)}>
      {/* ENG-1486: the creator app shell with Mission Control's rows (`MissionControlFrame`). The
          header, the usage banner and the client usage bar sit in the shell's banner slot; the tabs
          and the chat + page split keep their own scroll inside a full-height column (`padding="none"`).
          The page column and the phone chat column clear the tab bar, so the shell does not. */}
      <CreditBalanceErrorBoundary>
        <CreditBalanceProvider userId={user.id} initialUsage={creditBalance}>
          <MissionControlFrame
            user={user}
            publisherName={viewerName}
            isStaff={isStaffViewer}
            isExternal={isExternalUser}
            clients={sidebarWorkspaces}
            title={workspace.name}
            subtitle="Client Workspace"
            banner={clientUsage ? <ClientUsageBar usage={clientUsage} /> : null}
            mobileNavClearance={false}
          >
            <div className="flex h-full min-h-0 flex-col">
            <WorkspaceProvider
              workspace={workspace}
              stats={stats}
              viewerName={viewerName}
              isStaffViewer={isStaffViewer}
              isExternalUser={isExternalUser}
              canReview={canReview}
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
                {/* ChatPanel hidden for external users (ENG-885: view/approve/publish only) */}
                {!isExternalUser && <ChatPanelWrapper workspaceId={workspaceId} />}
                {/* Scroll owner for document tabs (Brand, Automations, Config). Feed/Library pages fit
                    with h-full and keep their own internal scroll, so they never double-scroll here.
                    ENG-507 — a plain box, not a `<main>`: the shell's own `<main>` already holds the tabs,
                    the chat and this column, and a second one inside it handed screen readers and text
                    extraction the Feed as the page's main content instead of the conversation.
                    `workspace-page-column` is what the Brand Book's print stylesheet releases. */}
                <div className="workspace-page-column flex-1 min-h-0 overflow-y-auto mobile-nav-clearance empty:hidden">
                  {waitingForLive ? (
                    <div className="mx-auto max-w-lg space-y-3 p-8">
                      <h1 className="font-heading text-lg font-semibold text-foreground">
                        A47 is still setting this client up
                      </h1>
                      <p className="text-sm text-muted-foreground">
                        You will be able to approve or reject work here once it is live. Nothing to
                        do yet.
                      </p>
                      <Link href="/mission-control" className="text-sm font-medium text-primary hover:underline">
                        Back to Mission Control
                      </Link>
                    </div>
                  ) : (
                    children
                  )}
                </div>
              </div>
            </WorkspaceProvider>
            </div>
          </MissionControlFrame>
        </CreditBalanceProvider>
      </CreditBalanceErrorBoundary>

      {/* Outside the `flex h-dvh` row, for the same reason as the dashboard and Mission Control
          shells: a non-fixed sibling of the shell's `<main>` becomes a flex item and eats a column. */}
      <MobileTabBar isStaff={isStaffViewer} isExternal={isExternalUser} />

      <AnalyticsIdentity userId={user.id} isStaff={isStaffViewer} />
      <AppToaster />
    </div>
  )
}
