/**
 * Talking to the harness database as the roles that actually matter.
 *
 * Production has three: `anon` (the key that ships to every browser and the marketing
 * site), `authenticated` (a signed-in user), and `service_role` (BYPASSRLS — what
 * `createServiceClient()` hands out). A test that only ever connects as the superuser
 * proves nothing about any of them.
 *
 * `auth.uid()` in the prelude reads the same GUC production reads — `request.jwt.claims` —
 * so impersonating a user means setting that claim, exactly as PostgREST does. A stub that
 * ignored it would make every RLS policy pass and the whole suite would be theatre.
 */
import { Pool, type PoolClient } from 'pg'

export type DbRole = 'anon' | 'authenticated' | 'service_role' | 'supabase_auth_admin'

let pool: Pool | undefined

export function getPool(): Pool {
  if (!pool) {
    const connectionString = process.env.TEST_DATABASE_URL
    if (!connectionString) {
      throw new Error('TEST_DATABASE_URL is unset — global-setup did not run.')
    }
    pool = new Pool({ connectionString, max: 8 })
  }
  return pool
}

export async function closePool(): Promise<void> {
  await pool?.end()
  pool = undefined
}

/**
 * Run `fn` on a connection acting as `role`, with `auth.uid()` resolving to `userId`.
 *
 * Everything happens inside a transaction that is ALWAYS rolled back, so tests cannot see
 * each other's writes and the schema stays pristine. `SET LOCAL` is scoped to that
 * transaction, so the role never leaks back into the pool.
 *
 * ─── Testing a BEFORE UPDATE guard trigger through this helper: pass an OWNING userId ───
 * `SET LOCAL ROLE ${role}` re-enables RLS. When asserting that a server-managed-column guard
 * (story_studio_block_client_writes / agent_video_block_client_writes shape) BLOCKS a forged
 * write, the forged UPDATE must still MATCH a row — a BEFORE UPDATE trigger never fires on a row
 * RLS filtered out, so the guard reads as "not firing" when it simply never ran (a false
 * negative). So pass a `userId` that OWNS the target row (auth.uid() = publisher_id), NOT `null`
 * or a non-owner. See docs/solutions/database-issues/
 * supabase-before-update-guard-verification-set-role-false-negative.md.
 */
export async function asRole<T>(
  role: DbRole,
  userId: string | null,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect()
  try {
    await client.query('BEGIN')
    const claims = userId
      ? JSON.stringify({ sub: userId, role })
      : JSON.stringify({ role })
    await client.query(`SELECT set_config('request.jwt.claims', $1, true)`, [claims])
    await client.query(`SET LOCAL ROLE ${role}`)
    return await fn(client)
  } finally {
    // Always roll back — including on success. These tests assert on behaviour, not on
    // durable state, and a leaked row would make the next run's assertions lie.
    await client.query('ROLLBACK').catch(() => {})
    client.release()
  }
}

/**
 * ENG-2383: a signed-in owner as they were before `20261125_05` took INSERT and UPDATE on pieces and runs.
 *
 * The grant now refuses first, with the same 42501, so a trigger test through {@link asRole} would pass with
 * the trigger gone. This gives the grants and policies back inside the transaction that is always rolled
 * back, so what refuses is the trigger. Pair it with {@link isTriggerRefusal}.
 */
export async function asOwnerWithOldGrants<T>(userId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect()
  try {
    await client.query('BEGIN')
    await client.query(`
      GRANT INSERT, UPDATE ON public.content_outputs, public.runs TO authenticated;
      CREATE POLICY old_pieces_insert ON public.content_outputs FOR INSERT TO authenticated
        WITH CHECK (run_id IN (SELECT id FROM public.runs WHERE publisher_id = auth.uid()));
      CREATE POLICY old_runs_insert ON public.runs FOR INSERT WITH CHECK (auth.uid() = publisher_id);
      CREATE POLICY old_runs_update ON public.runs FOR UPDATE USING (auth.uid() = publisher_id);
    `)
    await client.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: 'authenticated' })])
    await client.query('SET LOCAL ROLE authenticated')
    return await fn(client)
  } finally {
    await client.query('ROLLBACK').catch(() => {})
    client.release()
  }
}

/** Refused by a guard trigger, not by a missing grant or a policy (both are 42501 too). */
export function isTriggerRefusal(err: unknown): boolean {
  return pgErrorCode(err) === '42501' && /server-managed/.test((err as Error)?.message ?? '')
}

/**
 * A superuser connection, for arranging fixtures. NOT for assertions — the superuser
 * bypasses RLS, so asserting through it proves nothing about what a user can see.
 *
 * ─── Do NOT re-add a `request.jwt.claims` reset here ───
 *
 * #317 did, and it was the wrong layer. The story is worth keeping, because the instinct to
 * "just reset it in the helper" is strong and it papers over a real fidelity bug.
 *
 * The symptom: five tests died with `invalid input syntax for type json` while merely SEEDING an
 * approver. The cause is a genuine Postgres subtlety — **a custom GUC that was never set at
 * session level does not revert to "unset" when a SET LOCAL is rolled back; it reverts to the
 * EMPTY STRING.** Measured on PG17:
 *
 *     before any set : NULL
 *     inside txn     : '{"sub":"…","role":"authenticated"}'   -- set_config(..., is_local = true)
 *     after ROLLBACK : ''                                     -- not NULL
 *
 * `asRole` always rolls back, so it hands the connection back to the pool carrying
 * `request.jwt.claims = ''`. Anything that then calls `auth.uid()` casts `''::jsonb` and dies.
 * (`compliance_workspace_approvers` carries the `prevent_self_grant_approver` trigger, which
 * calls it — hence seeding blew up.)
 *
 * **But production is not affected, and never was.** Supabase's real `auth.uid()` NULLIFs the raw
 * string BEFORE the cast:
 *
 *     coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
 *              (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
 *
 * The bug was in `supabase/baseline/0000_supabase_prelude.sql` — a HAND-WRITTEN approximation of
 * the auth schema (the dump is `public`-only), which applied the nullif AFTER the cast. So the
 * harness's `auth.uid()` did not behave like production's, and a helper-level reset would have
 * hidden that divergence rather than fixed it — in a harness whose entire value is that it
 * reproduces production.
 *
 * The prelude is fixed (U10). `auth.uid()` now matches prod, `''` resolves to NULL exactly as it
 * does in production, and the reset here is unnecessary. Verified: removing it leaves 33/33 green.
 */
export async function asAdmin<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect()
  try {
    return await fn(client)
  } finally {
    client.release()
  }
}

/** Postgres error code from a thrown pg error (23514 = check_violation, 42501 = insufficient_privilege). */
export function pgErrorCode(err: unknown): string | undefined {
  return (err as { code?: string })?.code
}

/** Seed an auth.users row + its publishers row. Returns the user id. */
export async function seedUser(
  client: PoolClient,
  /** `unlimitedUsage` defaults to `isStaff`: staff were all unlimited before 20261014_02. */
  opts: { isStaff?: boolean; unlimitedUsage?: boolean; email?: string } = {},
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO auth.users (email) VALUES ($1) RETURNING id`,
    [opts.email ?? `u${uniq()}@test.local`],
  )
  const id = rows[0].id
  await client.query(
    `INSERT INTO publishers (id, name, is_staff, unlimited_usage) VALUES ($1, $2, $3, $4)`,
    [id, 'Test User', opts.isStaff ?? false, opts.unlimitedUsage ?? opts.isStaff ?? false],
  )
  return id
}

/**
 * Ends a free account's first week through the real weekly reset (ENG-2254, 20261122_03).
 *
 * A new free account's first window is FREE_FIRST_WEEK_CENTS (300); from the first reset it is
 * the normal free week (100). This backdates the account's start by just over a week and lets
 * `usage_lock_and_roll` roll it, so the account sits at the start of a normal $1 week with
 * nothing used. Use it for tests about the normal free week; leave it out for the first week.
 */
export async function endFirstFreeWeek(client: PoolClient, publisherId: string): Promise<void> {
  await client.query('SELECT ensure_usage_allowance($1)', [publisherId])
  await client.query(
    `UPDATE usage_allowances
        SET anchor_at = now() - interval '7 days 1 hour', period_start = now() - interval '7 days 1 hour'
      WHERE publisher_id = $1`,
    [publisherId],
  )
  await client.query('SELECT usage_lock_and_roll($1)', [publisherId])
}

let counter = 0
function uniq(): string {
  counter += 1
  return `${Date.now().toString(36)}${counter}`
}

/** Seed a client workspace owned by `ownerId`. */
export async function seedWorkspace(
  client: PoolClient,
  ownerId: string,
  name = 'Client',
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO client_workspaces (name, slug, created_by) VALUES ($1, $2, $3) RETURNING id`,
    [name, `${name.toLowerCase()}-${uniq()}`, ownerId],
  )
  return rows[0].id
}

/**
 * Seed a run, with the lens version and format spec its NOT NULL columns demand.
 *
 * `runs.lens_version_id` and `runs.format_spec_id` are both NOT NULL with no default, which
 * is itself worth knowing: a mock-based test never discovers that, and a route that forgets
 * one gets a 500 in production instead of a red test here.
 */
export async function seedRun(
  client: PoolClient,
  publisherId: string,
  opts: { workspaceId?: string | null; status?: string } = {},
): Promise<{ runId: string; lensId: string; lensVersionId: string }> {
  const { rows: lens } = await client.query<{ id: string }>(
    `INSERT INTO lenses (publisher_id, name) VALUES ($1, $2) RETURNING id`,
    [publisherId, `Lens ${uniq()}`],
  )
  const lensId = lens[0].id

  const { rows: version } = await client.query<{ id: string }>(
    `INSERT INTO lens_versions (lens_id, version_number, is_current, is_definitive, lens_type)
     VALUES ($1, 1, true, true, 'qa') RETURNING id`,
    [lensId],
  )
  const lensVersionId = version[0].id

  const { rows: spec } = await client.query<{ id: string }>(
    `INSERT INTO format_specs (format, spec_name) VALUES ('text', $1) RETURNING id`,
    [`Spec ${uniq()}`],
  )

  const { rows: run } = await client.query<{ id: string }>(
    `INSERT INTO runs (publisher_id, lens_version_id, format_spec_id, client_workspace_id, status)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [publisherId, lensVersionId, spec[0].id, opts.workspaceId ?? null, opts.status ?? 'completed'],
  )

  return { runId: run[0].id, lensId, lensVersionId }
}
