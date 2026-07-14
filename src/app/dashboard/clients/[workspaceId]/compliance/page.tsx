import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
} from '@/lib/workspace/staff-workspace-client'
import { loadComplianceConfig } from '@/lib/clients/compliance-config'
import { ComplianceConfigForm } from '@/components/clients/ComplianceConfigForm'

/**
 * `/dashboard/clients/[workspaceId]/compliance` — mark a client regulated, without SQL.
 *
 * Staff-only. The actor predicate's owner arm would let a self-serve user declare their own
 * workspace regulated and appoint their own approvers — which is the separation of duties
 * the whole gate exists to enforce.
 */
export default async function ClientCompliancePage({
  params,
}: {
  params: Promise<{ workspaceId: string }>
}) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/auth/login')

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) redirect('/dashboard/clients')

  const [config, { data: staff }] = await Promise.all([
    loadComplianceConfig(session.client, workspaceId),
    session.client
      .from('publishers')
      .select('id, name, display_name')
      .eq('is_staff', true)
      .order('name', { ascending: true }),
  ])

  return (
    <div className="max-w-2xl mx-auto p-6 md:p-8">
      <h1 className="font-display text-2xl font-semibold text-foreground mb-1">Compliance</h1>
      <p className="font-sans text-sm text-muted-foreground mb-8">
        Set a jurisdiction to make{' '}
        <span className="font-medium text-foreground">{session.workspace.name}</span> a
        regulated workspace. Content it produces then enters the approval queue automatically,
        and cannot publish until a different human approves it.
      </p>

      <ComplianceConfigForm
        workspaceId={workspaceId}
        initialConfig={config}
        staff={(staff ?? []) as Array<{ id: string; name: string | null; display_name: string | null }>}
      />
    </div>
  )
}
