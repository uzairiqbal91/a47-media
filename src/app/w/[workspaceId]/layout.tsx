import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect, notFound } from 'next/navigation'
import { Toaster } from 'sonner'
import { WorkspaceSidebar } from '@/components/workspace/WorkspaceSidebar'
import { MissionControlHeader } from '@/components/mission-control/MissionControlHeader'
import { WorkspaceProvider } from '@/components/workspace/WorkspaceProvider'
import { WorkspaceTabs } from '@/components/workspace/WorkspaceTabs'
import { ChatPanelWrapper } from '@/components/workspace/ChatPanelWrapper'
import { CreditBalanceProvider } from '@/components/credits/CreditBalanceProvider'
import { CreditBalanceErrorBoundary } from '@/components/credits/CreditBalanceErrorBoundary'
import { getCreditsWithAutoInit } from '@/lib/workspace/init-credits'
import { listStaffClientWorkspaces } from '@/lib/clients/staff-client-list'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { resolveGuidelineNeverApprovedBanner } from '@/lib/brand/guideline-approval-banner'
import { GuidelineNeverApprovedBanner } from '@/components/clients/GuidelineNeverApprovedBanner'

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

  const viewer = viewerResult.data as { display_name?: string | null; name?: string | null } | null
  const viewerName = viewer?.display_name || viewer?.name || null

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

  // ENG-316 (R2 · KD4) — staff-eyes-only. The client who owns this workspace never sees it: the
  // never-approved nag is the operator's to act on. A non-staff viewer short-circuits before any
  // read, so the client's own workspace load pays nothing for it.
  const showGuidelineNeverApprovedBanner = await resolveGuidelineNeverApprovedBanner({
    workspaceId,
    isStaff: isStaffViewer,
    serviceClient: createServiceClient,
  })

  const creditBalance = creditsResult

  const sidebarWorkspaces = sidebarRows.map((ws) => ({
    ...ws,
    status: 'idle' as const,
  }))

  const stats = Array.isArray(workspace.workspace_content_stats)
    ? workspace.workspace_content_stats[0] ?? null
    : workspace.workspace_content_stats ?? null

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background">
      <WorkspaceSidebar workspaces={sidebarWorkspaces} />

      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        <CreditBalanceErrorBoundary>
          <CreditBalanceProvider userId={user.id} initialBalance={creditBalance}>
            <MissionControlHeader
              user={user}
              title={workspace.name}
              subtitle="Client Workspace"
            />

            <WorkspaceTabs workspaceId={workspaceId} />

            {showGuidelineNeverApprovedBanner && (
              <GuidelineNeverApprovedBanner className="mx-4 mt-3" />
            )}

            <WorkspaceProvider
              workspace={workspace}
              stats={stats}
              viewerName={viewerName}
              isStaffViewer={isStaffViewer}
            >
              <div className="flex-1 flex overflow-hidden">
                {/* ChatPanel persists across tab navigation (hidden via CSS when not on chat tab) */}
                <ChatPanelWrapper workspaceId={workspaceId} />
                {/* Scroll owner for document tabs (Brand, Automations, Config). Feed/Library pages fit
                    with h-full and keep their own internal scroll, so they never double-scroll here. */}
                <main className="flex-1 min-h-0 overflow-y-auto">
                  {children}
                </main>
              </div>
            </WorkspaceProvider>
          </CreditBalanceProvider>
        </CreditBalanceErrorBoundary>
      </div>

      <Toaster position="bottom-right" richColors closeButton />
    </div>
  )
}
