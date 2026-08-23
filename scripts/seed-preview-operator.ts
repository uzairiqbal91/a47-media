/**
 * The synthetic operator a preview smoke test logs in as.
 *
 * ── Why synthetic and not a copy of a real account ──
 * The whole point of pointing Preview at the staging branch is that a pre-merge test cannot touch
 * client data. Copying a real workspace in through the back door would put that data in a second
 * database with a second set of credentials and a second blast radius, to save an hour of setup.
 * One made-up operator, one made-up workspace, one made-up brand kit is enough to exercise chat,
 * research, article generation and the media pipelines end to end.
 *
 * ── Idempotent on a fixed identity ──
 * Keyed on a constant email in the reserved `.test` TLD (RFC 2606 — it resolves nowhere, so this
 * address can never receive mail or collide with a real signup) and a constant workspace slug.
 * Running it twice converges rather than duplicating: a second operator would silently split the
 * workspace list and make "which one am I looking at?" a question the test has to answer.
 *
 * ── Refuses production twice ──
 * Once on the flag (staging unless `--target=main`, the repo's existing convention) and once on the
 * resolved project ref, because the flag protects against a typo in the command and the ref check
 * protects against a wrong value in `.env.local` — which is the failure that actually happens.
 *
 * Usage:
 *   npx tsx scripts/seed-preview-operator.ts             # staging (SUPABASE_STAGING_*)
 *   npx tsx scripts/seed-preview-operator.ts --target=main   # refuses; see PRODUCTION_REF below
 *
 * Requires in .env.local:
 *   SUPABASE_STAGING_URL
 *   SUPABASE_STAGING_SERVICE_ROLE_KEY
 * Optional:
 *   PREVIEW_SMOKE_PASSWORD   overrides the default login password
 *
 * Plan: docs/plans/2026-08-20-0634-feat-preview-smoke-test-enablement-plan.md (U4)
 */

import { config } from 'dotenv'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

config({ path: '.env.local' })

/**
 * The production project. Named here so the guard is a comparison against a constant rather than
 * against whatever `.env.local` happens to say production is — a check that reads both sides from
 * the same file cannot catch that file being wrong.
 */
const PRODUCTION_REF = 'cfsktcwxalknmohpuocg'

const OPERATOR_EMAIL = 'preview-smoke@a47media.test'
const OPERATOR_NAME = 'Preview Smoke Operator'
const WORKSPACE_SLUG = 'preview-smoke'
const WORKSPACE_NAME = 'Preview Smoke Test'
/** Enough for a full video run; staging credits are not money. */
const CREDIT_BALANCE = 100_000

const TARGET_MAIN = process.argv.includes('--target=main')

function refOf(url: string): string {
  return new URL(url).hostname.split('.')[0]
}

async function findUserIdByEmail(admin: SupabaseClient, email: string): Promise<string | null> {
  // `listUsers` is the only admin lookup that takes an email, and it pages. 1000 covers a test
  // database many times over; if it ever does not, the loop below still terminates on a short page.
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw new Error(`list users: ${error.message}`)
    const match = data.users.find((user) => user.email?.toLowerCase() === email.toLowerCase())
    if (match) return match.id
    if (data.users.length < 1000) return null
  }
  return null
}

async function ensureOperator(admin: SupabaseClient, password: string): Promise<string> {
  const existing = await findUserIdByEmail(admin, OPERATOR_EMAIL)
  if (existing) {
    // Password reset is OPT-IN, and that is a correction.
    //
    // The first version reset it on every run so the runbook credentials always worked. But a
    // password change revokes the operator's open sessions, and re-running the seed is exactly what
    // you do MID-TEST when you discover something is missing — so every fix logged the tester out
    // and cost a round trip, twice in one sitting. Converging the data must not disturb the session
    // using it; use --reset-password on the rare occasion the password is genuinely lost.
    if (!process.argv.includes('--reset-password')) return existing
    const { error } = await admin.auth.admin.updateUserById(existing, { password })
    if (error) throw new Error(`reset operator password: ${error.message}`)
    return existing
  }
  const { data, error } = await admin.auth.admin.createUser({
    email: OPERATOR_EMAIL,
    password,
    email_confirm: true,
    user_metadata: { display_name: OPERATOR_NAME },
  })
  if (error || !data.user) throw new Error(`create operator: ${error?.message ?? 'no user returned'}`)
  return data.user.id
}

/**
 * The operator is STAFF, and that is not a convenience.
 *
 * The `client_workspaces` RLS policy is
 * `created_by = auth.uid() AND is_staff(auth.uid()) AND archived_at IS NULL` — owning a client
 * workspace is not enough to see it. The first seeded operator was a plain user, so the workspace
 * layout's owner-bound query returned zero rows and the page rendered a 404 that looked like a
 * broken URL rather than a permission result.
 *
 * `full_platform_access` is the second half: `DashboardRouteGuard` bounces users without it back to
 * /dashboard for any route outside its gated allow-list, so a smoke test could reach the dashboard
 * and nothing else.
 *
 * Both columns are protected by triggers that only `service_role` may bypass — which is exactly the
 * key this script runs on, and exactly why it refuses to run against production.
 */
async function ensurePublisher(service: SupabaseClient, userId: string): Promise<void> {
  // The `handle_new_user` trigger on auth.users normally writes this row. Upserting anyway costs one
  // round trip and covers both the branch where that trigger is absent and the operator created by
  // hand before this script existed.
  const { error } = await service
    .from('publishers')
    .upsert(
      {
        id: userId,
        display_name: OPERATOR_NAME,
        name: OPERATOR_NAME,
        is_staff: true,
        full_platform_access: true,
      },
      { onConflict: 'id' },
    )
  if (error) throw new Error(`upsert publisher: ${error.message}`)
}

async function ensureCredits(service: SupabaseClient, userId: string): Promise<void> {
  const { data: existing, error: readError } = await service
    .from('credits')
    .select('id, balance')
    .eq('publisher_id', userId)
    .maybeSingle()
  if (readError) throw new Error(`read credits: ${readError.message}`)

  if (!existing) {
    const { error } = await service.from('credits').insert({
      publisher_id: userId,
      balance: CREDIT_BALANCE,
      user_email: OPERATOR_EMAIL,
      user_name: OPERATOR_NAME,
    })
    if (error) throw new Error(`insert credits: ${error.message}`)
    return
  }
  // Top up rather than overwrite downward: a re-run mid-test must not take away a balance the test
  // is relying on, and must not silently mask a leak by resetting it either.
  if ((existing.balance ?? 0) >= CREDIT_BALANCE) return
  const { error } = await service
    .from('credits')
    .update({ balance: CREDIT_BALANCE })
    .eq('id', existing.id)
  if (error) throw new Error(`top up credits: ${error.message}`)
}

async function ensureWorkspace(service: SupabaseClient, userId: string): Promise<string> {
  const { data: existing, error: readError } = await service
    .from('client_workspaces')
    .select('id, onboarding_status, brand_kit_id')
    .eq('slug', WORKSPACE_SLUG)
    .maybeSingle()
  if (readError) throw new Error(`read workspace: ${readError.message}`)

  let workspaceId = existing?.id as string | undefined
  if (!workspaceId) {
    const { data, error } = await service
      .from('client_workspaces')
      .insert({
        name: WORKSPACE_NAME,
        slug: WORKSPACE_SLUG,
        created_by: userId,
        // Unlocked from the start. `isWorkspaceUnlocked` is `status === 'onboarded'` and it fails
        // CLOSED, so a workspace left at the default 'onboarding' can chat but cannot publish —
        // which would make half of "everything the agent can do" untestable for a reason that has
        // nothing to do with the change under test.
        onboarding_status: 'onboarded',
        onboarded_at: new Date().toISOString(),
        onboarded_by: userId,
        primary_beats: ['technology', 'business'],
        // Required, not decorative: `promote_master_to_definitive` refuses with status 'no_am' when
        // the workspace has no account manager — "the CRM cannot ship a content-generation lens for
        // a client without naming who owns it". Without this the House Lens never becomes
        // Definitive and every generation attempt fails.
        am_user_id: userId,
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(`insert workspace: ${error?.message ?? 'no row returned'}`)
    workspaceId = data.id as string
  } else {
    // Converge an existing workspace on both invariants. Unconditional rather than guarded on
    // status: the workspace seeded before this script knew about `am_user_id` is exactly the one
    // that needs it, and it already reads as 'onboarded'.
    const { error } = await service
      .from('client_workspaces')
      .update({
        onboarding_status: 'onboarded',
        onboarded_at: new Date().toISOString(),
        onboarded_by: userId,
        am_user_id: userId,
      })
      .eq('id', workspaceId)
    if (error) throw new Error(`converge workspace: ${error.message}`)
  }

  return workspaceId
}

async function ensureBrandKit(service: SupabaseClient, workspaceId: string): Promise<string> {
  // Anchored on `client_workspace_id`, matching the live lazy-create at
  // `src/app/api/w/[workspaceId]/brand-kit/fonts/route.ts`. This is NOT the personal-brand-kit path
  // that `resolvePersonalBrandKit` / `getOrCreatePersonalBrandKitId` own — those resolve a user's
  // personal workspace kit with a legacy `publisher_id` fallback, and a client workspace has neither.
  const { data: existing, error: readError } = await service
    .from('brand_kits')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (readError) throw new Error(`read brand kit: ${readError.message}`)

  let brandKitId = existing?.id as string | undefined
  if (!brandKitId) {
    const { data, error } = await service
      .from('brand_kits')
      .insert({ client_workspace_id: workspaceId })
      .select('id')
      .single()
    if (error || !data) throw new Error(`insert brand kit: ${error?.message ?? 'no row returned'}`)
    brandKitId = data.id as string
  }

  const { error: linkError } = await service
    .from('client_workspaces')
    .update({ brand_kit_id: brandKitId })
    .eq('id', workspaceId)
  if (linkError) throw new Error(`link brand kit: ${linkError.message}`)

  return brandKitId
}

/**
 * The synthetic masthead the writer works in.
 *
 * Same key set a real master lens carries — `master_lens_md` is the one `assembleLens` reads (the
 * document key is `<lens_type>_lens_md`). The content is deliberately made up and says so, because
 * anything written under this lens must never be mistaken for a client's voice.
 */
function MASTER_LENS_PAYLOAD(): Record<string, unknown> {
  return {
    extraction_method: 'preview-smoke-seed',
    extracted_at: new Date().toISOString(),
    card_summary: 'Synthetic masthead used only for preview smoke tests.',
    brand_voice: 'Plain, direct, unhurried. Short sentences. No hype, no adjective stacking.',
    tone_style: 'Explanatory newsroom prose. Concrete nouns over abstractions.',
    target_audience: 'Engineers and operators checking that a build works.',
    editorial_perspective: 'Say what happened and what it means. Never overstate certainty.',
    content_goals: ['Prove the generation path runs end to end on a preview deployment.'],
    topics_covered: ['technology', 'business'],
    master_lens_md: [
      `# ${WORKSPACE_NAME} — House Lens`,
      '',
      'SYNTHETIC. This masthead exists only so a preview deployment can exercise the writer.',
      'It is not a client, and nothing written under it should ever be published.',
      '',
      '## Voice',
      'Plain and direct. Short sentences. Concrete nouns. No hype and no adjective stacking.',
      '',
      '## Structure',
      'Open with what happened. Then why it matters. Then what is still unknown.',
      '',
      '## Never',
      'Never overstate certainty. Never invent a source. Never pad to reach a length.',
    ].join('\n'),
  }
}

/**
 * A workspace cannot write a word without an approved House Lens.
 *
 * `prepareRun` reads `client_workspaces.lens_id`, requires a non-archived `lenses` row, and then
 * requires `resolveApprovedLensVersion` to find a PROMOTED version. Miss any of the three and
 * generation throws `House Lens not found or archived` before a `runs` row is ever inserted — which
 * reaches the operator as the agent saying it hit "a failure from the generation system" with an
 * unknown cause. That is what the first live preview smoke test produced: research succeeded,
 * `generate_full_pipeline` failed three times, and nothing in the database said why.
 *
 * The version is promoted through `promote_master_to_definitive`, not by writing `is_definitive`
 * directly. Setting the flag by hand would seed a state the real promotion path never produces, and
 * a test environment whose invariants differ from production is worth less than no test environment.
 */
async function ensureLens(
  service: SupabaseClient,
  userId: string,
  workspaceId: string,
): Promise<string> {
  const { data: existingLens, error: lensReadError } = await service
    .from('lenses')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .eq('lens_type', 'master')
    .is('archived_at', null)
    .maybeSingle()
  if (lensReadError) throw new Error(`read lens: ${lensReadError.message}`)

  let lensId = existingLens?.id as string | undefined
  if (!lensId) {
    const { data, error } = await service
      .from('lenses')
      .insert({
        publisher_id: userId,
        client_workspace_id: workspaceId,
        lens_type: 'master',
        name: `${WORKSPACE_NAME} House Lens`,
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(`insert lens: ${error?.message ?? 'no row returned'}`)
    lensId = data.id as string
  }

  const { data: promoted, error: promotedError } = await service
    .from('lens_versions')
    .select('id')
    .eq('lens_id', lensId)
    .eq('is_definitive', true)
    .maybeSingle()
  if (promotedError) throw new Error(`read lens version: ${promotedError.message}`)

  if (!promoted) {
    // Promote what is already there before creating anything.
    //
    // A previous run can leave a CURRENT-but-not-definitive version behind — that is exactly what
    // happened when `promote_master_to_definitive` refused with 'no_am'. Keying idempotency solely
    // on "is there a definitive version?" then tried to insert version_number 1 a second time and
    // died on `lens_versions_lens_id_version_number_key`. A seed must converge from every state it
    // can itself produce, including its own half-finished ones.
    const { data: current, error: currentError } = await service
      .from('lens_versions')
      .select('id, version_number')
      .eq('lens_id', lensId)
      .eq('lens_type', 'master')
      .eq('is_current', true)
      .maybeSingle()
    if (currentError) throw new Error(`read current lens version: ${currentError.message}`)

    let versionId = current?.id as string | undefined

    if (!versionId) {
      const { data: highest, error: highestError } = await service
        .from('lens_versions')
        .select('version_number')
        .eq('lens_id', lensId)
        .order('version_number', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (highestError) throw new Error(`read lens version numbers: ${highestError.message}`)
      const nextVersion = Number(highest?.version_number ?? 0) + 1

      const { data: version, error: versionError } = await service
        .from('lens_versions')
        .insert({
          lens_id: lensId,
          lens_type: 'master',
          version_number: nextVersion,
          is_current: true,
          is_definitive: false,
          created_by: userId,
          json_payload: MASTER_LENS_PAYLOAD(),
        })
        .select('id')
        .single()
      if (versionError || !version) {
        throw new Error(`insert lens version: ${versionError?.message ?? 'no row returned'}`)
      }
      versionId = version.id as string
    }

    const { data: promotion, error: promoteError } = await service.rpc(
      'promote_master_to_definitive',
      { p_lens_id: lensId, p_version_id: versionId, p_user_id: userId },
    )
    if (promoteError) throw new Error(`promote lens version: ${promoteError.message}`)

    // CHECK THE RETURNED STATUS, not just `error`.
    //
    // This function reports refusal in its RESULT SET — 'not_found', 'stale', 'no_am' — and returns
    // no error at all. The first version of this script checked `error` only, so a workspace with no
    // account manager got back 'no_am', the script printed "(master, promoted)", and the next
    // generation attempt failed with "House Lens has no Definitive version yet". The script lied
    // about what it had done, which is worse than failing.
    const status = Array.isArray(promotion)
      ? (promotion[0] as { status?: string } | undefined)?.status
      : (promotion as { status?: string } | null)?.status
    if (status !== 'ok' && status !== 'already_definitive') {
      throw new Error(
        `promote lens version returned "${status ?? 'unknown'}" — the version was NOT promoted. ` +
          "'no_am' means the workspace has no am_user_id; 'stale' means the version is not current.",
      )
    }
  }

  const { error: linkError } = await service
    .from('client_workspaces')
    .update({ lens_id: lensId })
    .eq('id', workspaceId)
  if (linkError) throw new Error(`link lens: ${linkError.message}`)

  return lensId
}

async function main(): Promise<void> {
  const url = TARGET_MAIN ? process.env.NEXT_PUBLIC_SUPABASE_URL : process.env.SUPABASE_STAGING_URL
  const key = TARGET_MAIN
    ? process.env.SUPABASE_SERVICE_ROLE_KEY
    : process.env.SUPABASE_STAGING_SERVICE_ROLE_KEY
  const password = process.env.PREVIEW_SMOKE_PASSWORD ?? 'preview-smoke-a47'

  if (!url || !key) {
    console.error(
      TARGET_MAIN
        ? 'Missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local'
        : 'Missing SUPABASE_STAGING_URL / SUPABASE_STAGING_SERVICE_ROLE_KEY in .env.local.\n' +
            'Both are on the Supabase dashboard under the `staging` branch -> Project Settings -> API.',
    )
    process.exit(2)
  }

  const ref = refOf(url)
  if (ref === PRODUCTION_REF) {
    console.error(
      `Refusing to seed a synthetic operator into PRODUCTION (${PRODUCTION_REF}).\n` +
        'This account is for a disposable test database. If a production test account is genuinely ' +
        'wanted, create it deliberately by hand rather than by running a seed script at it.',
    )
    process.exit(2)
  }

  const client = createClient(url, key, { auth: { persistSession: false } })

  const userId = await ensureOperator(client, password)
  await ensurePublisher(client, userId)
  await ensureCredits(client, userId)
  const workspaceId = await ensureWorkspace(client, userId)
  const brandKitId = await ensureBrandKit(client, workspaceId)
  const lensId = await ensureLens(client, userId, workspaceId)

  console.log(`Seeded into ${ref}:`)
  console.log(`  email        ${OPERATOR_EMAIL}`)
  console.log(`  password     ${password}`)
  console.log(`  user id      ${userId}`)
  console.log(`  workspace    ${workspaceId} (${WORKSPACE_SLUG}, onboarded)`)
  console.log(`  brand kit    ${brandKitId}`)
  console.log(`  house lens   ${lensId} (master, promoted)`)
  console.log(`  credits      ${CREDIT_BALANCE}`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
