/**
 * ENG-1152 — who pays for a carousel Seedream edit or layer split made in a workspace.
 *
 * Those jobs hold usage up front in their own queue RPC (`queue_seedream_image_edit`,
 * `queue_image_layer_decomposition`), not through `chargeWorkspaceUsage`. The generation row keeps
 * the acting human as its OWNER (who can see the files — unchanged); the PAYER goes to the RPC as
 * `p_billing_publisher_id` and is stored on the job's own billing row, which every settle, release
 * and reconciliation already charges or refunds. So the hold and any refund land on the same account.
 *
 * The payer follows ENG-1144 (`decideWorkspaceBilling`): the client account when the client pays;
 * otherwise (A47 pays, or nothing is picked) the owner, exactly as before this ticket.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { noteWorkspaceOutOfUsageSafely, outOfUsageMessage } from '@/lib/usage/workspace-billing'
import { resolveWorkspaceBilling, type WorkspaceBilling } from '@/lib/usage/workspace-payer'

export interface WorkspaceMediaPayer {
  /** For the queue RPC's `p_billing_publisher_id`: null = the owner pays (the RPC default). */
  billingPublisherId: string | null
  billing: WorkspaceBilling
  /** Started from a chat turn, where staff can answer "Run on A47". */
  fromChat: boolean
}

/** Pure: the payer for a job owned by `ownerId`, from the workspace's billing decision. */
export function workspaceMediaPayer(billing: WorkspaceBilling, ownerId: string, fromChat = false): WorkspaceMediaPayer {
  const client = billing.paidBy === 'client' ? billing.billingPublisherId : null
  return { billingPublisherId: client && client !== ownerId ? client : null, billing, fromChat }
}

/**
 * Read who pays for this workspace's media job. Throws on a failed read, before anything is held:
 * a job never falls back to charging the wrong account.
 */
export async function resolveWorkspaceMediaPayer(
  service: SupabaseClient,
  input: { workspaceId: string; ownerId: string; taskId?: string | null },
): Promise<WorkspaceMediaPayer> {
  const billing = await resolveWorkspaceBilling(service, {
    workspaceId: input.workspaceId,
    actorUserId: input.ownerId,
    taskId: input.taskId ?? null,
  })
  return workspaceMediaPayer(billing, input.ownerId, Boolean(input.taskId))
}

/**
 * A queue RPC refused for usage while the CLIENT pays: note it (the once-a-week email) and say so in
 * words staff can act on. The message keeps "Insufficient credits" so every caller's existing
 * out-of-usage mapping (402, the slide's insufficient-credits state) still matches.
 */
export async function clientOutOfUsageError(
  service: SupabaseClient,
  payer: WorkspaceMediaPayer | null,
  message: string,
  action: string,
): Promise<Error> {
  if (!payer?.billingPublisherId || !/Insufficient credits/i.test(message)) return new Error(message)
  await noteWorkspaceOutOfUsageSafely(service, payer.billing, action)
  const words = payer.fromChat || !payer.billing.actorIsStaff
    ? outOfUsageMessage(payer.billing)
    : "The client's weekly usage is used up, so this was not run. It comes back when their week resets or they add extra usage."
  return new Error(`Insufficient credits — ${words}`)
}
