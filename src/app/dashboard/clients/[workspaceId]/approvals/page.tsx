import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { ApprovalQueue } from '@/components/compliance/ApprovalQueue'

/**
 * The compliance approval queue for a client.
 *
 * `ApprovalQueue` was already built, already took exactly one prop, and its API
 * (`/api/compliance/queue/[workspaceId]`) already authorized staff-or-approver and enforced
 * separation of duties in the RPC. It had simply never been mounted — so a regulated piece
 * could enter the gate and nobody had a screen to approve it on.
 */
export default async function ClientApprovalsPage({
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

  // Same predicate as every other workspace surface. The queue's own API re-checks — this
  // is here so the page does not render a shell around a 403.
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) redirect('/dashboard/clients')

  return (
    <div className="flex-1 p-6 md:p-8 max-w-4xl">
      <h1 className="font-display text-2xl font-semibold text-foreground mb-1">Approvals</h1>
      <p className="font-sans text-sm text-muted-foreground mb-8">
        Pieces awaiting a binding human approval for{' '}
        <span className="font-medium text-foreground">{actor.workspace.name}</span>. An
        approver cannot approve their own work — separation of duties is enforced in the
        database, not just here.
      </p>

      <ApprovalQueue workspaceId={workspaceId} />
    </div>
  )
}
