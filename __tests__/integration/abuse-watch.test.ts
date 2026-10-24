/**
 * ENG-1412: Abuse watch reads (20261019_01_abuse_watch.sql).
 *
 * The page's numbers come from two SECURITY DEFINER functions and an append-only tag table.
 * These pin that browsers can reach none of them, that staff are left out, that a farm-shaped
 * account is counted and flagged, and that a tag changes nothing about the account.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { sortForReview, type AbuseWatchAccount } from '@/lib/abuse-watch/flags'
import { asAdmin, asRole, closePool, seedUser } from './db'

afterAll(closePool)

const run = Date.now().toString(36)
const SINCE = "now() - interval '2 days'"

type Gen = { minutesAfterSignup: number; error?: string; status?: string; kind?: 'video' | 'image' }

async function seedAccount(opts: {
  email: string
  provider?: string
  signedUpHoursAgo: number
  isStaff?: boolean
  gens: Gen[]
}): Promise<string> {
  return asAdmin(async (db) => {
    const id = await seedUser(db, { email: opts.email, isStaff: opts.isStaff })
    await db.query(
      `UPDATE auth.users
          SET email_confirmed_at = now(),
              -- One minute past the hour, so a burst stays inside one clock hour.
              created_at = date_trunc('hour', now() - make_interval(hours => $2)) + interval '1 minute',
              raw_app_meta_data = jsonb_build_object('provider', $3::text)
        WHERE id = $1`,
      [id, opts.signedUpHoursAgo, opts.provider ?? 'email'],
    )
    for (const g of opts.gens) {
      const at = `(SELECT created_at FROM auth.users WHERE id = $1) + make_interval(mins => $2)`
      if (g.kind === 'image') {
        await db.query(
          `INSERT INTO ai_image_generations (publisher_id, prompt, status, error_message, created_at)
           VALUES ($1, 'a test image', $3, $4, ${at})`,
          [id, g.minutesAfterSignup, g.status ?? 'completed', g.error ?? null],
        )
      } else {
        await db.query(
          `INSERT INTO ai_video_generations (publisher_id, prompt, model, status, error_message, created_at)
           VALUES ($1, 'a test video', 'seedance-2-5', $3, $4, ${at})`,
          [id, g.minutesAfterSignup, g.status ?? 'completed', g.error ?? null],
        )
      }
    }
    return id
  })
}

async function accountsAsService(): Promise<AbuseWatchAccount[]> {
  return asRole('service_role', null, async (db) =>
    (await db.query<AbuseWatchAccount>(`SELECT * FROM abuse_watch_accounts(${SINCE})`)).rows,
  ).then((rows) => rows.map((r) => ({
    ...r,
    account_created_at: new Date(r.account_created_at).toISOString(),
    first_generation_ever_at: r.first_generation_ever_at && new Date(r.first_generation_ever_at).toISOString(),
    last_generation_at: new Date(r.last_generation_at).toISOString(),
  })))
}

// Built once: a farm-shaped burner, an ordinary Google user and a staff member.
const seeded = (async () => {
  const farm = await seedAccount({
    email: `x${run}@burner-${run}.xyz`,
    signedUpHoursAgo: 20,
    gens: [
      { minutesAfterSignup: 4 },
      { minutesAfterSignup: 9 },
      { minutesAfterSignup: 14 },
      { minutesAfterSignup: 19, status: 'failed', error: 'Content policy violation: sexual content' },
      { minutesAfterSignup: 24 },
      { minutesAfterSignup: 29 },
      { minutesAfterSignup: 34, kind: 'image' },
    ],
  })
  const ordinary = await seedAccount({
    email: `o${run}@gmail.com`,
    provider: 'google',
    signedUpHoursAgo: 24 * 30,
    gens: [{ minutesAfterSignup: 30 * 24 * 60 - 120 }],
  })
  const staff = await seedAccount({
    email: `s${run}@a47.ae`,
    isStaff: true,
    signedUpHoursAgo: 1,
    gens: [{ minutesAfterSignup: 1 }, { minutesAfterSignup: 2 }],
  })
  return { farm, ordinary, staff }
})()

describe('abuse_watch_accounts (ENG-1412)', () => {
  it('counts the farm-shaped account and leaves staff out', async () => {
    const { farm, ordinary, staff } = await seeded
    const rows = await accountsAsService()
    const ids = rows.map((r) => r.publisher_id)
    expect(ids).toContain(farm)
    expect(ids).toContain(ordinary)
    expect(ids).not.toContain(staff)

    expect(rows.find((r) => r.publisher_id === farm)).toMatchObject({
      email: `x${run}@burner-${run}.xyz`,
      sign_in_provider: 'email',
      email_confirmed: true,
      domain_allowlisted: false,
      free_plan_eligible: false,
      banned: false,
      videos: 6,
      images: 1,
      failed: 1,
      blocked: 1,
      max_per_hour: 7,
      tag_status: null,
    })
  })

  it('puts the farm on top with every signal flagged, ahead of the ordinary user', async () => {
    const { farm, ordinary } = await seeded
    const mine = (await accountsAsService()).filter((r) => r.publisher_id === farm || r.publisher_id === ordinary)
    const sorted = sortForReview(mine)
    expect(sorted.map((r) => r.publisher_id)).toEqual([farm, ordinary])
    expect(sorted[0].flags).toEqual(['new_unknown_domain', 'fast_first_generation', 'bursty', 'blocked_prompts'])
    expect(sorted[1].flags).toEqual([])
  })

  it('reports per-hour totals with the new-account share, staff excluded', async () => {
    const { farm } = await seeded
    const hours = await asRole('service_role', null, async (db) =>
      (await db.query<{ hour: Date; generations: number; from_new_accounts: number }>(
        `SELECT * FROM abuse_watch_hourly(${SINCE})`,
      )).rows,
    )
    const farmHour = await asAdmin(async (db) =>
      (await db.query<{ h: Date }>(`SELECT date_trunc('hour', created_at) AS h FROM auth.users WHERE id = $1`, [farm])).rows[0].h,
    )
    const row = hours.find((h) => h.hour.getTime() === farmHour.getTime())
    expect(row?.from_new_accounts).toBeGreaterThanOrEqual(1)
    expect(row!.generations).toBeGreaterThanOrEqual(row!.from_new_accounts)
  })
})

describe('Abuse watch access (ENG-1412)', () => {
  it('keeps the tag table and both functions away from browsers', async () => {
    const { farm } = await seeded
    for (const role of ['anon', 'authenticated'] as const) {
      for (const sql of [
        'SELECT * FROM abuse_watch_tags',
        `INSERT INTO abuse_watch_tags (publisher_id, status, tagged_by) VALUES ('${farm}', 'cleared', '${farm}')`,
        `SELECT * FROM abuse_watch_accounts(${SINCE})`,
        `SELECT * FROM abuse_watch_hourly(${SINCE})`,
      ]) {
        const error = await asRole(role, farm, (db) => db.query(sql).then(() => null, (e: Error) => e))
        expect(error?.message, `${role}: ${sql}`).toMatch(/permission denied/)
      }
    }
  })
})

describe('Abuse watch tags (ENG-1412)', () => {
  it('shows the latest tag, keeps history, and changes nothing about the account', async () => {
    const { farm, ordinary } = await seeded
    const snapshot = (db: Parameters<Parameters<typeof asAdmin>[0]>[0]) =>
      db.query(
        `SELECT p.is_staff, p.unlimited_usage, u.banned_until, u.email_confirmed_at, a.plan, a.weekly_limit_cents, a.used_cents
           FROM publishers p JOIN auth.users u ON u.id = p.id
           LEFT JOIN usage_allowances a ON a.publisher_id = p.id
          WHERE p.id = $1`,
        [farm],
      ).then((r) => r.rows[0])

    const before = await asAdmin(snapshot)
    const result = await asRole('service_role', null, async (db) => {
      await db.query(`INSERT INTO abuse_watch_tags (publisher_id, status, note, tagged_by, created_at)
                      VALUES ($1, 'cleared', 'first look', $2, now() - interval '1 minute')`, [farm, ordinary])
      await db.query(`INSERT INTO abuse_watch_tags (publisher_id, status, note, tagged_by)
                      VALUES ($1, 'suspected', 'burner farm', $2)`, [farm, ordinary])
      const row = (await db.query<AbuseWatchAccount>(
        `SELECT * FROM abuse_watch_accounts(${SINCE}) WHERE publisher_id = $1`, [farm],
      )).rows[0]
      const history = (await db.query('SELECT status FROM abuse_watch_tags WHERE publisher_id = $1 ORDER BY created_at', [farm])).rows
      return { row, history }
    })

    expect(result.row).toMatchObject({ tag_status: 'suspected', tag_note: 'burner farm', tagged_by_name: 'Test User' })
    expect(result.history.map((h) => h.status)).toEqual(['cleared', 'suspected'])
    expect(await asAdmin(snapshot)).toEqual(before)
  })

  it('has no triggers, so a tag cannot set anything else in motion', async () => {
    const { rows } = await asAdmin((db) =>
      db.query(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.abuse_watch_tags'::regclass AND NOT tgisinternal`),
    )
    expect(rows).toEqual([])
  })

  it('accepts only suspected or cleared', async () => {
    const { farm } = await seeded
    const error = await asRole('service_role', null, (db) =>
      db.query(`INSERT INTO abuse_watch_tags (publisher_id, status, tagged_by) VALUES ($1, 'banned', $1)`, [farm])
        .then(() => null, (e: Error) => e),
    )
    expect(error?.message).toMatch(/check constraint/)
  })
})
