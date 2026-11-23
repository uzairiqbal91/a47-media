/**
 * D1 (Phase 1.5) — the personal-workspace provisioner.
 *
 * Signup provisions no workspace, and `POST /api/workspaces` is staff-gated (post-#357, non-staff
 * cannot INSERT client_workspaces via RLS at all). So ad-hoc, publisher-scoped creation has no home
 * in the workspace model. This service-role provisioner gives every user exactly one PERSONAL
 * workspace: the home for their ad-hoc work (staff → the `/w/` agentic chat, D2) and the vessel that
 * receives their migrated per-user brand kit (self-serve → C2 #344).
 *
 * ─── Why service-role + why no #357 re-open ───
 *
 * The insert bypasses RLS (only the service role may write `is_personal` + `onboarding_status`, both
 * server-managed by `client_workspaces_block_client_writes`). Downstream access runs through
 * `resolveWorkspaceActor`'s OWNER arm (`created_by === actor`), which authorizes a NON-staff user for
 * their OWN workspace without the `/w/` user-JWT RLS path — so nothing here widens the #357 gate.
 *
 * Idempotent: one active personal workspace per creator (a partial unique index + a 23505-return-winner
 * race guard). Never throws — returns a discriminated result the caller can branch on.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/server'
import { generateSlug } from './workspace-types'
import { BRAND_NEEDED, mayCreatePersonalWorkspace } from './brand-launch'
import { readStaffActor } from './resolve-workspace-actor'

/** How many times to re-probe a fresh slug when a DIFFERENT user's identical slug base races us. */
const SLUG_RETRY_ATTEMPTS = 5

/**
 * True when a 23505 came from the one-personal-per-creator index (`client_workspaces_one_personal_per_creator`,
 * on `created_by`) — i.e. THIS user already has a personal workspace — as opposed to the slug UNIQUE
 * (`client_workspaces_slug_key`, on `slug`). Postgres surfaces the constraint name in `message` and the
 * offending column in `details` (`Key (created_by)=(…)` vs `Key (slug)=(…)`); match either signal so a
 * format change in one still resolves correctly. On the personal index we return the winner; on a slug
 * collision we retry with a fresh slug.
 */
function isPersonalUniqueViolation(error: { message?: string; details?: string }): boolean {
  const haystack = `${error.details ?? ''} ${error.message ?? ''}`
  return haystack.includes('one_personal_per_creator') || /\(created_by\)/.test(haystack)
}

export interface ProvisionPersonalWorkspaceResult {
  ok: true
  workspaceId: string
  /** True when this call created the row; false when an existing personal workspace was returned. */
  created: boolean
  /** Whether an anchor lens was set — false means generation (resolveRunAnchors) won't work yet, but
   *  the workspace exists and its brand kit resolves (the kit read needs no lens). */
  hasLens: boolean
}

export interface ProvisionPersonalWorkspaceError {
  ok: false
  reason: string
}

/**
 * ENG-2206 — the staff check could not run: nothing is created, and the caller can try again. Before, a failed
 * check read as "not staff", so a database hiccup could give a staff member the personal workspace staff no
 * longer get (ENG-2111).
 */
export const STAFF_CHECK_UNAVAILABLE = 'staff_check_unavailable'

export async function provisionPersonalWorkspace(
  userId: string,
  injectedClient?: SupabaseClient,
  deps: { isStaff?: typeof readStaffActor } = {},
): Promise<ProvisionPersonalWorkspaceResult | ProvisionPersonalWorkspaceError> {
  const client = injectedClient ?? (await createServiceClient())
  try {
    // 1. Idempotent — return the existing personal workspace if one is already provisioned.
    const existing = await findPersonalWorkspace(client, userId)
    if (existing) {
      return { ok: true, workspaceId: existing.id, created: false, hasLens: existing.lens_id != null }
    }

    // ENG-2111: personal workspaces are retired. Staff create a brand instead; customers still get one
    // until the brand tools open to them (`brand-launch.ts`). ENG-2206: a staff check that could not run
    // creates nothing (it used to count as a customer).
    const staff = await (deps.isStaff ?? readStaffActor)(client, userId)
    if (staff === null) return { ok: false, reason: STAFF_CHECK_UNAVAILABLE }
    if (!mayCreatePersonalWorkspace(staff)) {
      return { ok: false, reason: BRAND_NEEDED }
    }

    // 2. Anchor lens — definitive preferred, else any lens with a CURRENT version (resolveRunAnchors
    //    only needs is_current). Null-tolerant: a lens-less user still gets a workspace (its brand
    //    kit resolves; generation is separately gated).
    const lensId = await resolveUserAnchorLens(client, userId)

    // 3. Friendly label → slug base. Two DISTINCT users with no display_name/name both derive the
    //    same base ("Personal" → `personal-personal`), so under concurrency their slug probes can both
    //    see it free and collide on the `client_workspaces_slug_key` UNIQUE — a DIFFERENT constraint
    //    from the one-personal-per-creator index. That collision must be retried with a fresh slug,
    //    NOT mistaken for the same-user race (whose winner is a different user, so findPersonalWorkspace
    //    would find nothing and provisioning would silently fail). D2 provisions on dashboard render,
    //    so this concurrency is real, not theoretical.
    const label = await resolveUserLabel(client, userId)
    const base = generateSlug(`${label} personal`) || `personal-${userId.slice(0, 8)}`

    // 4. Insert, retrying only a SLUG collision. Service-role, so onboarding_status='onboarded' +
    //    is_personal=true are accepted (both blocked for non-service-role by the block-writes trigger).
    //    onboarded-by-default mirrors workspace-migration.ts — the O6 gate checks only the status column.
    for (let attempt = 0; attempt < SLUG_RETRY_ATTEMPTS; attempt++) {
      const slug = await uniqueSlug(client, base)
      const { data: ws, error } = await client
        .from('client_workspaces')
        .insert({
          name: `${label} — Personal`,
          slug,
          lens_id: lensId,
          created_by: userId,
          agent_config: {},
          onboarding_status: 'onboarded',
          is_personal: true,
        })
        .select('id, lens_id')
        .single()

      if (!error && ws) {
        return { ok: true, workspaceId: (ws as { id: string }).id, created: true, hasLens: (ws as { lens_id: string | null }).lens_id != null }
      }

      if (error && (error as { code?: string }).code === '23505') {
        // The one-personal-per-creator index fired → THIS user already has a personal workspace
        // (a concurrent provision of the SAME user won). Return the winner, don't retry.
        if (isPersonalUniqueViolation(error)) {
          const winner = await findPersonalWorkspace(client, userId)
          if (winner) return { ok: true, workspaceId: winner.id, created: false, hasLens: winner.lens_id != null }
          return { ok: false, reason: error.message }
        }
        // Otherwise it's a slug collision with a different user's identical base — re-probe + retry.
        continue
      }

      return { ok: false, reason: error?.message ?? 'insert returned no row' }
    }
    return { ok: false, reason: 'could not allocate a unique personal-workspace slug after retries' }
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) }
  }
}

export interface BatchProvisionReport {
  requested: number
  created: number
  existing: number
  failed: Array<{ userId: string; reason: string }>
}

/**
 * Batch-provision personal workspaces for a set of users (dedup'd), SEQUENTIALLY — the slug-uniqueness
 * probe + the partial-unique index both prefer serial writes. Used by the C2 #344 migration to give
 * every self-serve + staff user a personal workspace to receive their migrated brand kit. Never throws;
 * per-user failures are collected, not fatal.
 */
export async function provisionPersonalWorkspacesFor(
  userIds: string[],
  injectedClient?: SupabaseClient,
): Promise<BatchProvisionReport> {
  const client = injectedClient ?? (await createServiceClient())
  const unique = Array.from(new Set(userIds))
  const report: BatchProvisionReport = { requested: unique.length, created: 0, existing: 0, failed: [] }
  for (const userId of unique) {
    const res = await provisionPersonalWorkspace(userId, client)
    if (!res.ok) report.failed.push({ userId, reason: res.reason })
    else if (res.created) report.created += 1
    else report.existing += 1
  }
  return report
}

async function findPersonalWorkspace(
  client: SupabaseClient,
  userId: string,
): Promise<{ id: string; lens_id: string | null } | null> {
  const { data } = await client
    .from('client_workspaces')
    .select('id, lens_id')
    .eq('created_by', userId)
    .eq('workspace_kind', 'standard')
    .eq('is_personal', true)
    .is('archived_at', null)
    .maybeSingle()
  return (data as { id: string; lens_id: string | null } | null) ?? null
}

/**
 * Look up a user's existing personal workspace id WITHOUT provisioning (read paths must not create).
 * The `created_by = userId AND is_personal` filter IS the resolveWorkspaceActor OWNER-ARM authorization,
 * inlined: the caller (service-role) can only ever reach the user's OWN personal workspace — no #357
 * user-JWT RLS path is touched. Returns null when none is provisioned yet (C2 readers then fall back
 * to the legacy publisher kit).
 */
export async function findPersonalWorkspaceId(
  client: SupabaseClient,
  userId: string,
): Promise<string | null> {
  const ws = await findPersonalWorkspace(client, userId)
  return ws?.id ?? null
}

/** The user's best anchor lens: a lens with a CURRENT version, preferring one that ALSO has a
 *  DEFINITIVE version. Null when the user has none (the provisioner then creates a lens-less
 *  personal workspace).
 *
 *  `is_current` and `is_definitive` are INDEPENDENT (a lens can have v3 current/non-definitive and v2
 *  definitive/non-current). The old query filtered `lens_versions.is_current = true` via `!inner`, so
 *  each lens's embedded versions held ONLY its current version — a lens whose definitive version was
 *  not also the current one was never detected as definitive, and "definitive preferred" degraded to
 *  the oldest lens. Fetch ALL versions instead and split the two conditions in JS: usability still
 *  needs a current version (resolveRunAnchors), but the definitive preference sees every version. */
async function resolveUserAnchorLens(client: SupabaseClient, userId: string): Promise<string | null> {
  const { data } = await client
    .from('lenses')
    .select('id, created_at, lens_versions(is_current, is_definitive)')
    .eq('publisher_id', userId)
    .is('archived_at', null)
    .order('created_at', { ascending: true })
    .limit(50)
  const lenses = (data ?? []) as Array<{
    id: string
    lens_versions: Array<{ is_current: boolean | null; is_definitive: boolean | null }>
  }>
  // Only a lens with a CURRENT version is a usable anchor.
  const usable = lenses.filter((l) => (l.lens_versions ?? []).some((v) => v.is_current === true))
  if (usable.length === 0) return null
  // Among usable lenses, prefer one that has a definitive version (on ANY version, not just current).
  const definitive = usable.find((l) => (l.lens_versions ?? []).some((v) => v.is_definitive === true))
  return (definitive ?? usable[0]).id
}

/** A friendly display label for the workspace name. Cosmetic — `is_personal` is the real marker. */
async function resolveUserLabel(client: SupabaseClient, userId: string): Promise<string> {
  try {
    const { data } = await client
      .from('publishers')
      .select('display_name, name')
      .eq('id', userId)
      .maybeSingle()
    const p = data as { display_name?: string | null; name?: string | null } | null
    const raw = p?.display_name?.trim() || p?.name?.trim() || 'Personal'
    return raw.slice(0, 40)
  } catch {
    return 'Personal'
  }
}

/** Bounded slug-uniqueness probe (mirrors workspace-migration): base, else base-<rand>, else timestamped. */
async function uniqueSlug(client: SupabaseClient, base: string): Promise<string> {
  const stem = (base || 'personal').slice(0, 50)
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = attempt === 0 ? stem : `${stem}-${Math.random().toString(36).slice(2, 6)}`
    const { data } = await client
      .from('client_workspaces')
      .select('id')
      .eq('slug', candidate)
      .limit(1)
      .maybeSingle()
    if (!data) return candidate
  }
  return `${stem}-${Date.now().toString(36)}`
}
