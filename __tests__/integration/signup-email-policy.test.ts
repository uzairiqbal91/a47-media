import { afterAll, describe, expect, it } from 'vitest'
import { asAdmin, asRole, closePool, getPool } from './db'

afterAll(closePool)

async function check(email: unknown, metadata: Record<string, unknown> = {}) {
  return asAdmin(async (db) => {
    await db.query('BEGIN')
    try {
      await db.query(`INSERT INTO public.signup_email_rules(kind, value, decision, source) VALUES
        ('domain', 'trash.test', 'block', 'test'),
        ('domain', 'good.trash.test', 'allow', 'operator'),
        ('email', 'blocked@good.trash.test', 'block', 'operator')`)
      await db.query('SET LOCAL ROLE supabase_auth_admin')
      const result = await db.query('SELECT public.before_user_created_signup_policy($1::jsonb) AS result', [JSON.stringify({ user: { email, user_metadata: metadata } })])
      return result.rows[0].result
    } finally { await db.query('ROLLBACK') }
  })
}

describe('signup email policy at the auth boundary', () => {
  it.each(['person@trash.test', 'person@sub.trash.test', 'Person@TRASH.TEST'])('rejects disposable address %s', async (email) => {
    expect(await check(email)).toMatchObject({ error: { http_code: 403, message: 'Please use a permanent email address to create an account.' } })
  })
  it.each(['person@gmail.com', 'person@outlook.com', 'person@company.test', 'person@nottrash.test', 'person@privaterelay.appleid.com', 'first.last@gmail.com'])('accepts permanent address %s', async (email) => {
    expect(await check(email)).toEqual({})
  })
  it.each(['person+2@company.test', 'person+tag@gmail.com', 'person+tag@good.trash.test'])('rejects plus aliases regardless of domain exceptions: %s', async (email) => {
    expect(await check(email)).toMatchObject({ error: { http_code: 400, message: 'Please use your main email address without a + suffix.' } })
  })
  it('allows an exact-domain exception but an explicit email block still wins', async () => {
    expect(await check('person@good.trash.test')).toEqual({})
    expect(await check('blocked@good.trash.test')).toHaveProperty('error.http_code', 403)
    expect(await check('person@sub.good.trash.test')).toHaveProperty('error.http_code', 403)
  })
  it('ignores user-supplied allow/staff/verified claims', async () => {
    expect(await check('person@trash.test', { is_staff: true, email_verified: true, allow_signup: true })).toHaveProperty('error.http_code', 403)
  })
  it.each([null, '', 'not-an-email', 'a@b@trash.test', 'a@trash.test\n', { domain: 'company.test' }])('refuses malformed email %j', async (email) => {
    expect(await check(email)).toHaveProperty('error.http_code', 400)
  })
  for (const role of ['anon', 'authenticated'] as const) {
    it(`${role} cannot read/write rules or call the hook directly`, async () => {
      await expect(asRole(role, null, (db) => db.query('SELECT * FROM public.signup_email_rules'))).rejects.toMatchObject({ code: '42501' })
      await expect(asRole(role, null, (db) => db.query("INSERT INTO public.signup_email_rules VALUES ('domain','test.example','allow','attacker',now())"))).rejects.toMatchObject({ code: '42501' })
      await expect(asRole(role, null, (db) => db.query("SELECT public.before_user_created_signup_policy('{}')"))).rejects.toMatchObject({ code: '42501' })
    })
  }
  it('auth admin can read rules and execute but cannot change rules', async () => {
    await asRole('supabase_auth_admin', null, (db) => db.query('SELECT * FROM public.signup_email_rules'))
    await expect(asRole('supabase_auth_admin', null, (db) => db.query('DELETE FROM public.signup_email_rules'))).rejects.toMatchObject({ code: '42501' })
  })
  it('atomically replaces upstream rules while preserving operator exceptions', async () => {
    await asAdmin(async (db) => {
      await db.query('BEGIN')
      try {
        await db.query("INSERT INTO public.signup_email_rules(kind,value,decision,source) VALUES ('domain','allowed.test','allow','operator'),('email','blocked@example.test','block','operator')")
        await db.query('SET LOCAL ROLE service_role')
        await db.query('SELECT public.import_signup_disposable_domains($1)', [['trash.test', 'allowed.test']])
        await db.query('SELECT public.import_signup_disposable_domains($1)', [['trash.test', 'allowed.test']])
        expect((await db.query('SELECT value,decision FROM public.signup_email_rules ORDER BY value')).rows).toEqual([
          { value: 'allowed.test', decision: 'allow' }, { value: 'blocked@example.test', decision: 'block' }, { value: 'trash.test', decision: 'block' },
        ])
        await db.query('SELECT public.import_signup_disposable_domains($1)', [['new-trash.test']])
        expect((await db.query("SELECT value FROM public.signup_email_rules WHERE source='upstream:disposable-email-domains'")).rows).toEqual([{ value: 'new-trash.test' }])
      } finally { await db.query('ROLLBACK') }
    })
  })
  it('rejects an empty or malformed import and denies import to browser/auth roles', async () => {
    for (const domains of [[], ['bad_domain.test'], [null]]) {
      await expect(asRole('service_role', null, (db) => db.query('SELECT public.import_signup_disposable_domains($1)', [domains]))).rejects.toThrow('Invalid disposable domain snapshot')
    }
    for (const role of ['anon', 'authenticated', 'supabase_auth_admin'] as const) {
      await expect(asRole(role, null, (db) => db.query('SELECT public.import_signup_disposable_domains($1)', [['trash.test']]))).rejects.toMatchObject({ code: '42501' })
    }
  })
})

describe('mailbox uniqueness in the database', () => {
  it('treats Gmail dots, case and googlemail as the same mailbox, but preserves company dots', async () => {
    await asAdmin(async (db) => {
      await db.query('BEGIN')
      try {
        const { rows } = await db.query(`SELECT
          signup_private.mailbox_key('First.Last+old@GOOGLEMAIL.COM') AS gmail,
          signup_private.mailbox_key('first.last@company.test') AS company`)
        expect(rows[0]).toEqual({ gmail: 'firstlast@gmail.com', company: 'first.last@company.test' })
        await db.query("INSERT INTO auth.users(email) VALUES ('first.last@company.test'), ('firstlast@company.test'), ('first.last@gmail.com')")
        await db.query('SAVEPOINT duplicate')
        await expect(db.query("INSERT INTO auth.users(email) VALUES ('FirstLast@googlemail.com')")).rejects.toMatchObject({ code: '23505' })
        await db.query('ROLLBACK TO SAVEPOINT duplicate')
        expect((await db.query("SELECT count(*)::int AS n FROM auth.users WHERE email IN ('first.last@gmail.com', 'FirstLast@googlemail.com')")).rows[0].n).toBe(1)
      } finally { await db.query('ROLLBACK') }
    })
  })

  it('uses a neutral hook response for an occupied Gmail mailbox', async () => {
    await asAdmin(async (db) => {
      await db.query('BEGIN')
      try {
        await db.query("INSERT INTO auth.users(email) VALUES ('first.last@gmail.com')")
        await db.query('SET LOCAL ROLE supabase_auth_admin')
        const { rows } = await db.query(`SELECT public.before_user_created_signup_policy($1::jsonb) AS result`, [JSON.stringify({ user: { email: 'firstlast@googlemail.com', app_metadata: { provider: 'google' } } })])
        expect(rows[0].result).toEqual({ error: { http_code: 422, message: 'If this email is eligible, you will receive a verification link. Already have an account? Sign in or reset your password.' } })
      } finally { await db.query('ROLLBACK') }
    })
  })

  it('lets the Auth database role create an account without giving it registry write access', async () => {
    await asAdmin(async (db) => {
      await db.query('BEGIN')
      try {
        await db.query('GRANT USAGE ON SCHEMA auth TO supabase_auth_admin')
        await db.query('GRANT INSERT, SELECT ON auth.users TO supabase_auth_admin')
        await db.query('SET LOCAL ROLE supabase_auth_admin')
        await db.query("INSERT INTO auth.users(email) VALUES ('auth.role@gmail.com')")
        expect((await db.query("SELECT cardinality(user_ids) AS n FROM signup_private.mailboxes WHERE mailbox = 'authrole@gmail.com'")).rows[0].n).toBe(1)
        await db.query('SAVEPOINT denied')
        await expect(db.query('DELETE FROM signup_private.mailboxes')).rejects.toMatchObject({ code: '42501' })
        await db.query('ROLLBACK TO SAVEPOINT denied')
      } finally { await db.query('ROLLBACK') }
    })
  })

  it('preserves existing duplicate members until their last account leaves the mailbox', async () => {
    await asAdmin(async (db) => {
      await db.query('BEGIN')
      try {
        // Arrange the legacy state that the migration backfills; no accounts are merged.
        await db.query('ALTER TABLE auth.users DISABLE TRIGGER guard_signup_mailbox')
        const { rows: users } = await db.query("INSERT INTO auth.users(email) VALUES ('legacy.test@gmail.com'), ('legacytest+2@googlemail.com') RETURNING id")
        await db.query('ALTER TABLE auth.users ENABLE TRIGGER guard_signup_mailbox')
        await db.query("INSERT INTO signup_private.mailboxes(mailbox, user_ids) VALUES ('legacytest@gmail.com', $1::uuid[])", [users.map(({ id }) => id)])
        await db.query('UPDATE auth.users SET email = email WHERE id = $1', [users[1].id])
        await db.query('DELETE FROM auth.users WHERE id = $1', [users[0].id])
        expect((await db.query("SELECT user_ids FROM signup_private.mailboxes WHERE mailbox = 'legacytest@gmail.com'")).rows[0].user_ids).toEqual([users[1].id])
        await db.query('SAVEPOINT occupied')
        await expect(db.query("INSERT INTO auth.users(email) VALUES ('legacytest@gmail.com')")).rejects.toMatchObject({ code: '23505' })
        await db.query('ROLLBACK TO SAVEPOINT occupied')
        await db.query('DELETE FROM auth.users WHERE id = $1', [users[1].id])
        await db.query("INSERT INTO auth.users(email) VALUES ('legacytest@gmail.com')")
      } finally { await db.query('ROLLBACK') }
    })
  })

  it('guards direct inserts and email changes, and releases a mailbox after its last account is removed', async () => {
    await asAdmin(async (db) => {
      await db.query('BEGIN')
      try {
        const { rows: [first] } = await db.query("INSERT INTO auth.users(email) VALUES ('owner@gmail.com') RETURNING id")
        const { rows: [second] } = await db.query("INSERT INTO auth.users(email) VALUES ('another@gmail.com') RETURNING id")
        for (const [sql, params] of [
          ["INSERT INTO auth.users(email) VALUES ('owner+2@company.test')", []],
          ["UPDATE auth.users SET email = 'o.wner@gmail.com' WHERE id = $1", [second.id]],
          ["UPDATE auth.users SET email = 'another+2@company.test' WHERE id = $1", [second.id]],
        ] as const) {
          await db.query('SAVEPOINT refused')
          await expect(db.query(sql, [...params])).rejects.toThrow()
          await db.query('ROLLBACK TO SAVEPOINT refused')
        }
        await db.query("UPDATE auth.users SET email = 'o.wner@gmail.com' WHERE id = $1", [first.id])
        await db.query("UPDATE auth.users SET email = 'moved@gmail.com' WHERE id = $1", [first.id])
        await db.query("INSERT INTO auth.users(email) VALUES ('owner@gmail.com')")
        await db.query('DELETE FROM auth.users WHERE id = $1', [first.id])
        await db.query("INSERT INTO auth.users(email) VALUES ('m.oved@gmail.com')")
      } finally { await db.query('ROLLBACK') }
    })
  })

  for (const role of ['anon', 'authenticated', 'service_role'] as const) {
    it(`keeps the mailbox registry and privileged functions inaccessible to ${role}`, async () => {
      await expect(asRole(role, null, (db) => db.query('SELECT * FROM signup_private.mailboxes'))).rejects.toMatchObject({ code: '42501' })
      await expect(asRole(role, null, (db) => db.query("SELECT signup_private.mailbox_key('person@gmail.com')"))).rejects.toMatchObject({ code: '42501' })
    })
  }

  it('admits only one of two concurrent Gmail variants', async () => {
    const one = await getPool().connect()
    const two = await getPool().connect()
    const email = `race${crypto.randomUUID().replaceAll('-', '')}`
    try {
      await one.query('BEGIN')
      await two.query('BEGIN')
      await two.query("SET LOCAL statement_timeout = '5s'")
      const { rows: [{ pid }] } = await two.query('SELECT pg_backend_pid() AS pid')
      await one.query('INSERT INTO auth.users(email) VALUES ($1)', [`${email}@gmail.com`])
      const result = two.query('INSERT INTO auth.users(email) VALUES ($1)', [`r.${email.slice(1)}@googlemail.com`]).then(() => null, (err: unknown) => err)
      let blocked = false
      const deadline = Date.now() + 2000
      while (!blocked && Date.now() < deadline) {
        blocked = (await one.query('SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked', [pid])).rows[0].blocked
        if (!blocked) await new Promise((resolve) => setTimeout(resolve, 5))
      }
      expect(blocked).toBe(true)
      await one.query('COMMIT')
      expect(await result).toMatchObject({ code: '23505' })
    } finally {
      await one.query('ROLLBACK')
      await two.query('ROLLBACK')
      await one.query('DELETE FROM auth.users WHERE email = $1', [`${email}@gmail.com`])
      one.release()
      two.release()
    }
  })
})
