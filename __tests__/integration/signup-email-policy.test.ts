import { afterAll, describe, expect, it } from 'vitest'
import { asAdmin, asRole, closePool } from './db'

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
  it.each(['person@gmail.com', 'person@outlook.com', 'person@company.test', 'person@nottrash.test', 'person@privaterelay.appleid.com', 'person+alias@company.test'])('accepts permanent address %s', async (email) => {
    expect(await check(email)).toEqual({})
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
