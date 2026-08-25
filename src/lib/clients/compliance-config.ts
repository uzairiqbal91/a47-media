import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Configuring a client workspace as REGULATED.
 *
 * `compliance_workspace_config` and `compliance_workspace_approvers` had zero writers in
 * `src/`. The tables, the RLS, the gate, the approval queue and the publish chokepoint were
 * all built around them — and the only way to mark a workspace regulated was to open the SQL
 * editor. For client #1 that is honest (you learn the shape by setting it once). For client
 * #2 it is a bottleneck with a person in it.
 *
 * ─── Two things the database will do to you here ───
 *
 * **1. A trigger forbids setting a jurisdiction while exempt pieces exist.**
 * `enforce_jurisdiction_set_no_exempt_pieces` raises if the workspace holds any
 * `compliance_pieces` in `not_regulated` or `legacy_exempt`. Configure compliance BEFORE
 * producing content in a workspace, or resolve what is already there. The error is a plain
 * `RAISE EXCEPTION`, so it arrives as a message, not a code — it is surfaced verbatim rather
 * than swallowed into "failed to save".
 *
 * **2. The approver uniqueness index is PARTIAL** — `UNIQUE (client_workspace_id,
 * approver_id) WHERE revoked_at IS NULL` — so `ON CONFLICT` cannot infer it and an upsert
 * dies with 42P10. (Third time in this codebase; the same mistake in `social_connections` has
 * been breaking every social account connection in production.) Approvers are therefore
 * reconciled by hand: revoke what is no longer wanted, insert what is newly wanted, leave the
 * rest alone.
 *
 * Approvers are SOFT-revoked. `is_workspace_approver` filters `revoked_at IS NULL`, the FK is
 * `ON DELETE RESTRICT`, and an approval already hash-chained into the audit log must keep
 * pointing at a real row.
 */

export const APPROVER_ROLES = ['compliance_officer', 'mlro'] as const
export type ApproverRole = (typeof APPROVER_ROLES)[number]

export interface ComplianceApprover {
  approverId: string
  role: ApproverRole
}

export interface ComplianceConfig {
  /**
   * ENG-404 U4 (KTD3) — the rulebook LOOKUP KEY (e.g. "AE-DFSA"), chosen from a dropdown of
   * approved baselines. Never free text: the gate resolves rules by exact match on this string, and
   * a hand-typed value that matches no rulebook is unresolvable forever.
   */
  jurisdiction: string | null
  /** The regulator's display name. Derived from the chosen pair, not typed. */
  regulator: string | null
  dataResidencyRegion: string | null
  brandPackReady: boolean
  approvers: ComplianceApprover[]
  /**
   * ENG-404 U4 — the human-readable pair behind `jurisdiction`, stored in the config row's
   * `settings` jsonb so every surface can render "United Arab Emirates · DFSA" without re-querying
   * the rulebook table (KTD3). Display only: nothing resolves rules from it.
   */
  jurisdictionDisplay?: { countryName: string; regulatorName: string } | null
}

/** Raised when the database refuses the config for a reason the operator must read. */
export class ComplianceConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ComplianceConfigError'
  }
}

/** Read the stored display pair, tolerating a legacy row that has none. */
function readJurisdictionDisplay(
  settings: Record<string, unknown> | null | undefined,
): { countryName: string; regulatorName: string } | null {
  const raw = settings?.jurisdiction_display
  if (!raw || typeof raw !== 'object') return null
  const { countryName, regulatorName } = raw as Record<string, unknown>
  if (typeof countryName !== 'string' || typeof regulatorName !== 'string') return null
  return { countryName, regulatorName }
}

export async function loadComplianceConfig(
  client: SupabaseClient,
  workspaceId: string,
): Promise<ComplianceConfig> {
  const [{ data: config }, { data: approvers }] = await Promise.all([
    client
      .from('compliance_workspace_config')
      .select('jurisdiction, regulator, data_residency_region, brand_pack_ready, settings')
      .eq('client_workspace_id', workspaceId)
      .maybeSingle(),
    client
      .from('compliance_workspace_approvers')
      .select('approver_id, role')
      .eq('client_workspace_id', workspaceId)
      .is('revoked_at', null),
  ])

  const row = config as {
    jurisdiction?: string | null
    regulator?: string | null
    data_residency_region?: string | null
    brand_pack_ready?: boolean
    settings?: Record<string, unknown> | null
  } | null

  return {
    jurisdiction: row?.jurisdiction ?? null,
    regulator: row?.regulator ?? null,
    dataResidencyRegion: row?.data_residency_region ?? null,
    brandPackReady: row?.brand_pack_ready ?? false,
    jurisdictionDisplay: readJurisdictionDisplay(row?.settings),
    approvers: ((approvers ?? []) as Array<{ approver_id: string; role: ApproverRole }>).map(
      (a) => ({ approverId: a.approver_id, role: a.role }),
    ),
  }
}

/**
 * Write the config and reconcile the approver set.
 *
 * @param grantedBy the staff member making the change — recorded on each new grant.
 */
export async function saveComplianceConfig(
  client: SupabaseClient,
  workspaceId: string,
  input: ComplianceConfig,
  grantedBy: string,
): Promise<ComplianceConfig> {
  // ENG-404 U4 — the display pair travels WITH the key it describes, in the same write, so the two
  // cannot drift into showing one regime's name over another's rules. Clearing the jurisdiction
  // clears the names.
  //
  // READ-MERGE-WRITE, not overwrite. `settings` is a general-purpose `jsonb NOT NULL DEFAULT '{}'`
  // bag, not a jurisdiction-display column: writing a fresh object here would delete every other
  // key the moment any feature (or an ops script) stores one, and the old code additionally reset
  // the whole bag to `{}` on every un-regulate save. Only `jurisdiction_display` is this function's
  // to set or remove.
  const settingsPatch = await mergeJurisdictionDisplay(client, workspaceId, input)

  // The config row is keyed by workspace, so a plain (non-partial) primary key backs it and
  // an upsert is safe here.
  const { error: configError } = await client.from('compliance_workspace_config').upsert(
    {
      client_workspace_id: workspaceId,
      jurisdiction: input.jurisdiction || null,
      regulator: input.regulator || null,
      data_residency_region: input.dataResidencyRegion || null,
      brand_pack_ready: input.brandPackReady,
      ...settingsPatch,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'client_workspace_id' },
  )

  if (configError) {
    // The exempt-pieces trigger raises a message, not a code. Surface it — "resolve the
    // not_regulated pieces first" is actionable; "failed to save" is not.
    throw new ComplianceConfigError(configError.message)
  }

  await reconcileApprovers(client, workspaceId, input.approvers, grantedBy)

  return loadComplianceConfig(client, workspaceId)
}

/**
 * The `settings` value to write, or `{}` to leave the column untouched.
 *
 * Three cases, and only the middle one is a decision this function is allowed to make:
 *   - the caller did not mention the display pair AND a jurisdiction is set → write nothing, so a
 *     save that only touched approvers cannot disturb the stored names;
 *   - a jurisdiction and a display pair → set `jurisdiction_display`, leaving every other key;
 *   - the jurisdiction is being cleared, or the pair is explicitly null → REMOVE
 *     `jurisdiction_display`, again leaving every other key.
 */
async function mergeJurisdictionDisplay(
  client: SupabaseClient,
  workspaceId: string,
  input: ComplianceConfig,
): Promise<{ settings?: Record<string, unknown> }> {
  const touchesDisplay = input.jurisdictionDisplay !== undefined || !input.jurisdiction
  if (!touchesDisplay) return {}

  const { data } = await client
    .from('compliance_workspace_config')
    .select('settings')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()

  const existing = (data as { settings?: Record<string, unknown> | null } | null)?.settings
  const next: Record<string, unknown> = existing && typeof existing === 'object' ? { ...existing } : {}

  if (input.jurisdiction && input.jurisdictionDisplay) {
    next.jurisdiction_display = input.jurisdictionDisplay
  } else {
    delete next.jurisdiction_display
  }
  return { settings: next }
}

/**
 * Bring the active approver set in line with `desired`, without an upsert.
 *
 * Revoke first, then insert. If a staff member's role changed, the revoke of their old grant
 * must land before the insert of the new one, or the partial unique index rejects the insert
 * — the old row is still active at that moment.
 */
async function reconcileApprovers(
  client: SupabaseClient,
  workspaceId: string,
  desired: ComplianceApprover[],
  grantedBy: string,
): Promise<void> {
  const { data: existing } = await client
    .from('compliance_workspace_approvers')
    .select('id, approver_id, role')
    .eq('client_workspace_id', workspaceId)
    .is('revoked_at', null)

  const active = (existing ?? []) as Array<{ id: string; approver_id: string; role: ApproverRole }>
  const desiredById = new Map(desired.map((a) => [a.approverId, a.role]))

  // Revoke: no longer wanted, or wanted with a different role.
  const toRevoke = active.filter((a) => desiredById.get(a.approver_id) !== a.role)
  if (toRevoke.length > 0) {
    const { error } = await client
      .from('compliance_workspace_approvers')
      .update({ revoked_at: new Date().toISOString() })
      .in(
        'id',
        toRevoke.map((a) => a.id),
      )
    if (error) throw new ComplianceConfigError(`Failed to revoke approvers: ${error.message}`)
  }

  // Insert: wanted, and not already active with that exact role.
  const stillActive = new Set(
    active.filter((a) => desiredById.get(a.approver_id) === a.role).map((a) => a.approver_id),
  )
  const toInsert = desired.filter((a) => !stillActive.has(a.approverId))

  // NO SELF-GRANTING — enforced HERE, on the rows actually being inserted, so the rule holds for
  // every caller instead of only the one route that remembers to check (ENG-288).
  //
  // The database's `trg_prevent_self_grant_approver` EXEMPTS `service_role`, which is what every
  // caller of this function writes as, so the trigger cannot enforce it. It used to be enforced in
  // `/api/clients/[workspaceId]/compliance-config` alone — and on 2026-08-09 a one-off script wrote
  // through the service client and granted its own operator, bypassing both. A rule enforced above
  // the function is not enforced; that grant is still live and recorded on ENG-286.
  //
  // Scoped to `toInsert` deliberately. Checking the whole DESIRED set would refuse an operator who is
  // already an approver from ever saving this config again — `onboarding-basics` passes
  // `approvers: existing.approvers` straight through, so their own pre-existing row would be read as
  // a fresh self-grant and the onboarding step would break for that workspace.
  const selfGrant = toInsert.find((a) => a.approverId === grantedBy)
  if (selfGrant) {
    throw new ComplianceConfigError(
      'An approver cannot be granted by themselves. Ask another operator to grant this role — that separation is the point of the approver record.',
    )
  }

  if (toInsert.length > 0) {
    const { error } = await client.from('compliance_workspace_approvers').insert(
      toInsert.map((a) => ({
        client_workspace_id: workspaceId,
        approver_id: a.approverId,
        role: a.role,
        granted_by: grantedBy,
      })),
    )
    if (error) throw new ComplianceConfigError(`Failed to grant approvers: ${error.message}`)
  }
}
