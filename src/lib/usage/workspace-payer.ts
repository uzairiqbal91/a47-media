/**
 * ENG-1144 — WHO pays for a Mission Control workspace's work. Split from `workspace-billing.ts` so
 * tests can stand in for the database reads while the charging code stays real.
 *
 * See `workspace-billing.ts` for the rules. Plain Supabase reads; no Node built-ins.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export type WorkspaceUsageKind =
  | 'chat_turn'
  | 'automation_run'
  | 'piece'
  | 'research'
  | 'trend_scan'
  | 'read_social_account'
  | 'read_social_post'
  | 'watch_video'
  | 'read_image'
  | 'morning_run'
  | 'reel'
  | 'brand_research'
  | 'agent_video'
  | 'media'

export type A47PaysReason =
  | 'no_billing_account'
  | 'test_workspace'
  | 'staff_account'
  | 'preview_workspace'
  | 'staff_confirmed'
  | 'first_brand_setup'
  | 'client_out_of_usage'

export interface WorkspaceBilling {
  workspaceId: string
  paidBy: 'client' | 'a47'
  /** Null when the client pays. */
  a47Reason: A47PaysReason | null
  /** The client account that pays for this workspace (picked, or a personal workspace's owner). */
  billingPublisherId: string | null
  /**
   * Who `deduct_credits` is called against: the client; or, when A47 pays, the person who started
   * the work if they have unlimited usage (never decremented — the cost stays on their ledger); or
   * null (nothing to charge). A47-paid work never touches a limited person's usage.
   */
  chargeTo: string | null
  /** The acting human, when there is one. */
  actorUserId: string | null
  actorIsStaff: boolean
  /** The acting human has `publishers.unlimited_usage` (separate from staff since 14 Oct 2026). */
  actorHasUnlimitedUsage: boolean
  /**
   * ENG-2107: a brand a customer (non-staff) created for themselves. Its creator always pays, and A47
   * never steps in ("run on A47" does not apply). Absent means false.
   */
  selfServe?: boolean
}

export class WorkspaceBillingLookupError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkspaceBillingLookupError'
  }
}

export interface WorkspaceBillingRow {
  id: string
  created_by: string
  is_test: boolean | null
  is_personal: boolean | null
  workspace_kind: string | null
  billing_publisher_id: string | null
  /** ENG-2109: 'chat' for a brand made with add_brand. */
  origin?: string | null
}

/**
 * The dedupe key of a staff "run anyway on A47" confirmation for one chat turn. Written by the chat
 * route BEFORE the turn is dispatched, so every charge inside the turn sees it.
 */
export function staffConfirmedTurnKey(taskId: string): string {
  return `a47-confirm:turn:${taskId}`
}

/**
 * Pure: who pays, from the workspace row and who among the people involved is staff (admin) and
 * who has unlimited usage. Leaving `unlimitedIds` out means nobody does: A47-paid work charges no one.
 */
export function decideWorkspaceBilling(
  row: WorkspaceBillingRow,
  staffIds: ReadonlySet<string>,
  actorUserId: string | null,
  /**
   * A staff "run on A47" row exists for this turn. Only staff-checked routes write it (chat, Run now,
   * Today run-now), so its existence is trusted even when the turn's actor is not staff (an
   * automation runs as its owner).
   */
  staffConfirmedRun = false,
  unlimitedIds: ReadonlySet<string> = new Set(),
): WorkspaceBilling {
  const actorIsStaff = actorUserId ? staffIds.has(actorUserId) : false
  const actorHasUnlimitedUsage = actorUserId ? unlimitedIds.has(actorUserId) : false
  const ownerIsStaff = staffIds.has(row.created_by)
  const base = { workspaceId: row.id, actorUserId, actorIsStaff, actorHasUnlimitedUsage }

  const a47 = (reason: A47PaysReason, billingPublisherId: string | null): WorkspaceBilling => ({
    ...base,
    paidBy: 'a47',
    a47Reason: reason,
    billingPublisherId,
    chargeTo: actorHasUnlimitedUsage ? actorUserId : null,
  })
  const client = (publisherId: string): WorkspaceBilling => ({
    ...base,
    paidBy: 'client',
    a47Reason: null,
    billingPublisherId: publisherId,
    chargeTo: publisherId,
  })

  if ((row.workspace_kind ?? 'standard') !== 'standard') return a47('preview_workspace', null)

  const picked = row.billing_publisher_id

  // ENG-2107 (Andre, 15 Nov): a brand a customer created for themselves in chat (made with add_brand,
  // not staff-owned, no payer picked) is always paid by its creator. ENG-2109: keyed on the 'chat' marker,
  // so an agency workspace whose creator is not (or no longer) staff keeps the usual rules. Before this it fell through to
  // `no_billing_account`, so customer brands would have been free. A staff "run on A47" never applies,
  // and an owner-set `is_test` means nothing here. A picked payer is a staff decision (customers cannot
  // write `billing_publisher_id`: `client_workspaces_block_client_writes`), so it keeps the rules below.
  if (row.origin === 'chat' && !ownerIsStaff && row.is_personal !== true && !picked) {
    return { ...client(row.created_by), selfServe: true }
  }

  if (picked) {
    // `is_test` is owner-writable, so it only means "test client" on a staff-run workspace.
    if (row.is_test === true && ownerIsStaff) return a47('test_workspace', picked)
    if (staffIds.has(picked)) return a47('staff_account', picked)
    if (staffConfirmedRun) return a47('staff_confirmed', picked)
    return client(picked)
  }

  if (row.is_personal === true && !ownerIsStaff) {
    if (staffConfirmedRun) return a47('staff_confirmed', row.created_by)
    return client(row.created_by)
  }
  if (row.is_test === true && ownerIsStaff) return a47('test_workspace', null)
  return a47('no_billing_account', null)
}

/**
 * ENG-2107: whether this actor may be offered "Run on A47" when the client is out of usage. Staff only,
 * and never in a brand a customer created for themselves (A47 does not cover a customer's own brand).
 */
export function staffMayRunOnA47(billing: WorkspaceBilling): boolean {
  return billing.actorIsStaff && billing.selfServe !== true
}

/**
 * The same workspace, with A47 paying for this one action (the free first brand setup, or staff
 * choosing "run anyway on A47"). The client is not charged; an unlimited actor's ledger keeps the cost.
 */
export function asA47Paid(billing: WorkspaceBilling, reason: A47PaysReason): WorkspaceBilling {
  if (billing.paidBy === 'a47') return billing
  // ENG-2107: A47 never pays for a customer's own brand on staff request. Free brand setup still is.
  if (billing.selfServe === true && reason !== 'first_brand_setup') return billing
  return {
    ...billing,
    paidBy: 'a47',
    a47Reason: reason,
    chargeTo: billing.actorHasUnlimitedUsage ? billing.actorUserId : null,
  }
}

export async function loadWorkspaceBillingRow(
  service: SupabaseClient,
  workspaceId: string,
): Promise<WorkspaceBillingRow> {
  const { data, error } = await service
    .from('client_workspaces')
    .select('id, created_by, is_test, is_personal, workspace_kind, billing_publisher_id, origin')
    .eq('id', workspaceId)
    .maybeSingle()
  if (error) throw new WorkspaceBillingLookupError(`Workspace billing lookup failed: ${error.message}`)
  if (!data) throw new WorkspaceBillingLookupError('Workspace not found for billing')
  return data as WorkspaceBillingRow
}

export async function loadStaffIds(
  service: SupabaseClient,
  ids: ReadonlyArray<string | null | undefined>,
): Promise<Set<string>> {
  const unique = [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0))]
  if (unique.length === 0) return new Set()
  const { data, error } = await service.from('publishers').select('id, is_staff').in('id', unique)
  if (error) throw new WorkspaceBillingLookupError(`Staff lookup failed: ${error.message}`)
  return new Set(((data ?? []) as Array<{ id: string; is_staff: boolean | null }>).filter((r) => r.is_staff === true).map((r) => r.id))
}

/** Staff (admin) and unlimited-usage people among `ids`, in one read. */
export async function loadStaffAndUnlimitedIds(
  service: SupabaseClient,
  ids: ReadonlyArray<string | null | undefined>,
): Promise<{ staff: Set<string>; unlimited: Set<string> }> {
  const unique = [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0))]
  if (unique.length === 0) return { staff: new Set(), unlimited: new Set() }
  const { data, error } = await service.from('publishers').select('id, is_staff, unlimited_usage').in('id', unique)
  if (error) throw new WorkspaceBillingLookupError(`Staff lookup failed: ${error.message}`)
  const rows = (data ?? []) as Array<{ id: string; is_staff: boolean | null; unlimited_usage: boolean | null }>
  return {
    staff: new Set(rows.filter((r) => r.is_staff === true).map((r) => r.id)),
    unlimited: new Set(rows.filter((r) => r.unlimited_usage === true).map((r) => r.id)),
  }
}

async function hasStaffConfirmation(service: SupabaseClient, workspaceId: string, taskId: string): Promise<boolean> {
  const { data, error } = await service
    .from('workspace_usage_events')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('dedupe_key', staffConfirmedTurnKey(taskId))
    .maybeSingle()
  if (error) throw new WorkspaceBillingLookupError(`Confirmation lookup failed: ${error.message}`)
  return Boolean(data)
}

/** Who pays for work in this workspace. Throws {@link WorkspaceBillingLookupError} on a failed read. */
export async function resolveWorkspaceBilling(
  service: SupabaseClient,
  input: { workspaceId: string; actorUserId?: string | null; taskId?: string | null },
): Promise<WorkspaceBilling> {
  const row = await loadWorkspaceBillingRow(service, input.workspaceId)
  const actor = input.actorUserId ?? null
  const people = await loadStaffAndUnlimitedIds(service, [row.created_by, row.billing_publisher_id, actor])
  const confirmed = input.taskId ? await hasStaffConfirmation(service, row.id, input.taskId) : false
  return decideWorkspaceBilling(row, people.staff, actor, confirmed, people.unlimited)
}
