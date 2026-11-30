/**
 * ENG-1142 (b): the "week used up" email is claimed at most ONCE per person per weekly window, and
 * only for a week that has STAYED used up for 10 minutes (a temporary hold that settles down, or a
 * failed job that is refunded, must not burn the week's only email).
 *
 * claim_usage_limit_emails re-checks the limit and stamps limit_email_sent_for_period =
 * period_start in the statement that selects the row, so it can never claim twice.
 *
 * Free weeks: a new account's first window is 300 cents (ENG-2254), every later one 100. On Free the
 * week counts as used up once less than the smallest video is left (FREE_WALL_CENTS = 37, ENG-2275),
 * not only at 100%. `seedFree` starts a normal $1 week unless `firstWeek` is set.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { asAdmin, asRole, closePool, endFirstFreeWeek, pgErrorCode, seedUser } from './db'

afterAll(closePool)

async function seedFree(opts: { extra?: number; isStaff?: boolean; firstWeek?: boolean } = {}): Promise<string> {
  return asAdmin(async (db) => {
    const id = await seedUser(db, { isStaff: opts.isStaff })
    await db.query('UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1', [id])
    await db.query('INSERT INTO credits (publisher_id, balance) VALUES ($1, $2)', [id, opts.extra ?? 0])
    await db.query('SELECT ensure_usage_allowance($1)', [id])
    if (!opts.firstWeek) await endFirstFreeWeek(db, id)
    return id
  })
}

async function take(id: string, cents: number, ref: string | null = null): Promise<number> {
  return asAdmin(async (db) => (await db.query<{ v: number }>('SELECT usage_take($1, $2, $3) AS v', [id, cents, ref])).rows[0].v)
}

/** A give-back returns to the buckets its charge (same ref) came from. */
async function giveBack(id: string, cents: number, ref: string): Promise<void> {
  await asAdmin((db) => db.query('SELECT usage_give_back($1, $2, $3)', [id, cents, ref]))
}

/** Pretend the week has been used up for 11 minutes (the trigger only stamps it, never ages it). */
async function age(id: string): Promise<void> {
  await asAdmin((db) => db.query(
    `UPDATE usage_allowances SET limit_reached_at = limit_reached_at - interval '11 minutes' WHERE publisher_id = $1`,
    [id],
  ))
}

async function reachedAt(id: string): Promise<string | null> {
  return asAdmin(async (db) =>
    (await db.query<{ t: string | null }>('SELECT limit_reached_at AS t FROM usage_allowances WHERE publisher_id = $1', [id])).rows[0].t)
}

async function claim(id: string | null): Promise<Array<{ publisher_id: string; extra_cents: number; period_start: string }>> {
  // `period_start::text`, as the app receives it (PostgREST's full-precision string): node-pg would
  // parse it into a JS Date, which drops the microseconds `now()` stored, and handing that back to
  // release_usage_limit_email then matches nothing (ENG-1864, found when this suite ran again).
  return asAdmin(async (db) => (await db.query(
    'SELECT publisher_id, period_start::text AS period_start, resets_at, extra_cents FROM claim_usage_limit_emails($1, 500)',
    [id],
  )).rows)
}

describe('limit_reached_at', () => {
  it('is set when a take reaches the limit and cleared when usage drops back under it', async () => {
    const id = await seedFree({ extra: 300 })
    await take(id, 60)
    expect(await reachedAt(id)).toBeNull()
    await take(id, 60, 'hold-1')
    expect(await reachedAt(id)).not.toBeNull()
    // A hold settling down, partially: 'hold-1' took 40 from the week and 20 from extra, and a
    // give-back returns extra first. Giving back 57 of its 60 returns 20 to extra and 37 to the
    // week: 63 used, exactly 37 left. That is no longer below the 37-cent free wall (ENG-2275),
    // so the flag clears. 57 is the smallest give-back that does.
    await giveBack(id, 57, 'hold-1')
    expect(await reachedAt(id)).toBeNull()
  })

  it('on Free, is set once less than the smallest video (37 cents) is left, not only at 100%', async () => {
    const id = await seedFree()
    await take(id, 63) // 37 left: one smallest video still fits
    expect(await reachedAt(id)).toBeNull()
    await take(id, 1) // 36 left: nothing free fits any more
    expect(await reachedAt(id)).not.toBeNull()
  })

  it('in the $3 first week, the wall is 37 cents below 300, not 37 cents below 100', async () => {
    const id = await seedFree({ firstWeek: true })
    await take(id, 100)
    expect(await reachedAt(id)).toBeNull()
    await take(id, 163) // 37 left
    expect(await reachedAt(id)).toBeNull()
    await take(id, 1) // 36 left
    expect(await reachedAt(id)).not.toBeNull()
  })

  it('keeps exactly 100% on a paid plan', async () => {
    const id = await asAdmin(async (db) => {
      const pid = await seedUser(db)
      await db.query('INSERT INTO credits (publisher_id, balance) VALUES ($1, 0)', [pid])
      await db.query(
        `INSERT INTO usage_allowances (publisher_id, plan, weekly_limit_cents) VALUES ($1, 'creator', usage_plan_limit_cents('creator'))`,
        [pid],
      )
      return pid
    })
    const limit = await asAdmin(async (db) =>
      (await db.query<{ v: number }>('SELECT weekly_limit_cents AS v FROM usage_allowances WHERE publisher_id = $1', [id])).rows[0].v)
    await take(id, limit - 1)
    expect(await reachedAt(id)).toBeNull()
    await take(id, 1)
    expect(await reachedAt(id)).not.toBeNull()
  })
})

describe('claim_usage_limit_emails', () => {
  it('claims nothing under the limit or within 10 minutes, then exactly once', async () => {
    const id = await seedFree({ extra: 300 })
    await take(id, 60)
    expect(await claim(id)).toEqual([])

    await take(id, 60) // 100 from the week (now used up) + 20 from extra usage
    expect(await claim(id)).toEqual([]) // used up just now: could still be a hold that settles
    await age(id)
    const first = await claim(id)
    expect(first).toHaveLength(1)
    expect(first[0]).toMatchObject({ publisher_id: id, extra_cents: 280 })

    expect(await claim(id)).toEqual([])
    expect((await claim(null)).some((row) => row.publisher_id === id)).toBe(false)
  })

  it('a hold that touched the limit and settled down never emails', async () => {
    const id = await seedFree()
    await take(id, 100, 'hold-2')
    await giveBack(id, 40, 'hold-2')
    await age(id)
    expect(await claim(id)).toEqual([])
  })

  it('emails a free week that stopped just short of 100%, below the smallest video', async () => {
    const id = await seedFree()
    await take(id, 70) // 30 left: used up on Free (ENG-2275)
    await age(id)
    expect(await claim(id)).toHaveLength(1)
  })

  it('emails the $3 first week only once it is used up, not at $1', async () => {
    const id = await seedFree({ firstWeek: true })
    await take(id, 100)
    await age(id)
    expect(await claim(id)).toEqual([])
    await take(id, 200)
    await age(id)
    expect(await claim(id)).toHaveLength(1)
  })

  it('does not email twice in one window after a give-back and a second crossing', async () => {
    const id = await seedFree({ extra: 500 })
    await take(id, 100, 'job-3')
    await age(id)
    expect(await claim(id)).toHaveLength(1)
    await giveBack(id, 50, 'job-3')
    await take(id, 50)
    await age(id)
    expect(await claim(id)).toEqual([])
  })

  it('emails again in the next window, never for an expired one', async () => {
    const id = await seedFree()
    await take(id, 100)
    await age(id)
    expect(await claim(id)).toHaveLength(1)
    // Move everything (the window AND the email stamp) back a week; the next charge rolls it.
    await asAdmin((db) => db.query(
      `UPDATE usage_allowances
          SET anchor_at = anchor_at - interval '7 days',
              period_start = period_start - interval '7 days',
              limit_email_sent_for_period = limit_email_sent_for_period - interval '7 days'
        WHERE publisher_id = $1`,
      [id],
    ))
    await age(id)
    expect(await claim(id)).toEqual([]) // the stale window has expired: no email for it
    await take(id, 100)
    await age(id)
    expect(await claim(id)).toHaveLength(1)
  })

  it('a released claim (failed send) can be claimed again', async () => {
    const id = await seedFree()
    await take(id, 100)
    await age(id)
    const [row] = await claim(id)
    const released = await asAdmin(async (db) =>
      (await db.query<{ v: boolean }>('SELECT release_usage_limit_email($1, $2) AS v', [id, row.period_start])).rows[0].v)
    expect(released).toBe(true)
    expect(await claim(id)).toHaveLength(1)
  })

  it('never claims staff or a person without a weekly limit', async () => {
    const staff = await seedFree({ isStaff: true })
    await take(staff, 1000)
    expect(await claim(staff)).toEqual([])

    const unverified = await asAdmin(async (db) => {
      const id = await seedUser(db)
      await db.query('INSERT INTO credits (publisher_id, balance) VALUES ($1, 100)', [id])
      await db.query('SELECT ensure_usage_allowance($1)', [id])
      return id
    })
    await take(unverified, 50)
    expect(await claim(unverified)).toEqual([])
  })

  it('is service-role only', async () => {
    const id = await seedFree()
    const err = await asRole('authenticated', id, (db) => db.query('SELECT * FROM claim_usage_limit_emails($1, 1)', [id]))
      .then(() => null, (e: unknown) => e)
    expect(pgErrorCode(err)).toBe('42501')
  })
})
