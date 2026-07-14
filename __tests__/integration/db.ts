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

export type DbRole = 'anon' | 'authenticated' | 'service_role'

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
 * A superuser connection, for arranging fixtures. NOT for assertions — the superuser
 * bypasses RLS, so asserting through it proves nothing about what a user can see.
 *
 * ─── Why it resets `request.jwt.claims` first ───
 *
 * Because `asRole` poisons the connection it hands back to the pool, and the poison is silent.
 *
 * `asRole` sets the claims with `set_config(..., true)` — transaction-local — and always rolls
 * back, which looks airtight. It is not. **A custom GUC that was never set at session level does
 * NOT revert to "unset" when a SET LOCAL is rolled back. It reverts to the EMPTY STRING.**
 * Measured on PG17:
 *
 *     before any set : NULL
 *     inside txn     : '{"sub":"…","role":"authenticated"}'
 *     after ROLLBACK : ''            <-- not NULL
 *
 * That connection then goes back into the pool. The next `asAdmin` to touch anything that calls
 * `auth.uid()` — which is `nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub',
 * '')::uuid` — evaluates `''::jsonb` and dies with `invalid input syntax for type json`.
 *
 * It is not hypothetical and it is not rare: `compliance_workspace_approvers` carries the
 * `prevent_self_grant_approver` trigger, which calls `auth.uid()`, so merely SEEDING an approver
 * blows up. Five tests failed on exactly this.
 *
 * The failure is **order- and pool-dependent** — it needs an `asRole` to have run first on the
 * same physical connection — which makes it the worst kind of bug to leave in a harness whose
 * entire job is to be trustworthy: it passes locally, and it flakes in CI.
 *
 * So: reset the GUC to a VALID json value on every checkout. `'{}'` means "no JWT", which is
 * exactly what a direct superuser connection is — `auth.uid()` and `auth.role()` both resolve to
 * NULL, and the trigger's `NEW.approver_id = auth.uid()` is NULL, so it does not fire. Session
 * level (`is_local = false`) on purpose: it must survive whatever transaction `fn` opens.
 */
export async function asAdmin<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect()
  try {
    await client.query(`SELECT set_config('request.jwt.claims', '{}', false)`)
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
  opts: { isStaff?: boolean; email?: string } = {},
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO auth.users (email) VALUES ($1) RETURNING id`,
    [opts.email ?? `u${uniq()}@test.local`],
  )
  const id = rows[0].id
  await client.query(
    `INSERT INTO publishers (id, name, is_staff) VALUES ($1, $2, $3)`,
    [id, 'Test User', opts.isStaff ?? false],
  )
  return id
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
