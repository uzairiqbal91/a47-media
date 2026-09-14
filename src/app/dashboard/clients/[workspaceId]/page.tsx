import { redirect } from 'next/navigation'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'

/**
 * `/dashboard/clients/[workspaceId]` — RETIRED (O6). The per-client detail moved into Mission
 * Control: a client mid-onboarding lives in the onboarding flow, a live client in its workspace.
 * This is a smart redirect for bookmarked URLs. The lens/guideline ENGINE (`api/clients/**`) and
 * the deep-link print/compliance subroutes are intentionally untouched — only this page moved.
 */

type Params = { params: Promise<{ workspaceId: string }> }

export default async function ClientDetailRedirectPage({ params }: Params) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')

  const { data: isStaff } = await supabase.rpc('is_staff', { uid: user.id })
  if (isStaff !== true) redirect('/dashboard')

  const service = await createServiceClient()
  const { data: ws } = await service
    .from('client_workspaces')
    .select('id, onboarding_status')
    .eq('id', workspaceId)
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .maybeSingle()

  if (!ws) redirect('/mission-control')
  // Fails CLOSED via the shared predicate (U9a) — this used to test `=== 'onboarding'`, so anything
  // else routed straight into the live workspace.
  const status = (ws as { onboarding_status?: string }).onboarding_status
  redirect(
    isWorkspaceUnlocked(status)
      ? `/w/${workspaceId}`
      : `/mission-control/onboard/${workspaceId}?locked=master_lens`
  )
}
