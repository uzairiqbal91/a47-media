/**
 * ENG-2465: `share_links` is the service role's alone, a link's owner is always its item's owner,
 * one creation has one live link, off-then-on makes a new code, and nobody passes 200 live links.
 */
import { randomBytes, randomUUID } from 'node:crypto'

import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, asRole, closePool, pgErrorCode, seedUser } from './db'

afterAll(closePool)

const code = () => randomBytes(16).toString('base64url')

async function seedVideo(owner: string): Promise<string> {
  const id = randomUUID()
  await asAdmin((db) => db.query(
    `INSERT INTO ai_video_generations (id, publisher_id, prompt, model, status) VALUES ($1, $2, 'p', 'seedance-2-0', 'completed')`,
    [id, owner],
  ))
  return id
}

async function seedImage(owner: string): Promise<string> {
  const id = randomUUID()
  await asAdmin((db) => db.query(`INSERT INTO ai_image_generations (id, publisher_id, prompt, status) VALUES ($1, $2, 'p', 'completed')`, [id, owner]))
  return id
}

async function turnOn(owner: string, item: { video?: string; image?: string }, c = code()) {
  // Committed, as the service role: the server's own call.
  return asAdmin(async (db: PoolClient) => {
    await db.query('SET ROLE service_role')
    try {
      const { rows } = await db.query<{ outcome: string; link_id: string | null; link_code: string | null }>(
        'SELECT * FROM share_link_turn_on($1, $2, $3, $4)',
        [owner, item.video ?? null, item.image ?? null, c],
      )
      return rows[0]
    } finally {
      await db.query('RESET ROLE')
    }
  })
}

async function attempt(role: 'anon' | 'authenticated', userId: string | null, sql: string, params: unknown[] = []) {
  return asRole(role, userId, (db) => db.query(sql, params).then(() => null, (e) => pgErrorCode(e)))
}

describe('share_links', () => {
  it('signed-out and signed-in roles can neither read, write nor call the function', async () => {
    const owner = await asAdmin((db) => seedUser(db))
    const video = await seedVideo(owner)
    await turnOn(owner, { video })
    for (const role of ['anon', 'authenticated'] as const) {
      expect(await attempt(role, owner, 'SELECT * FROM share_links')).toBe('42501')
      expect(await attempt(role, owner, `INSERT INTO share_links (owner_id, video_id, code) VALUES ($1, $2, $3)`, [owner, video, code()])).toBe('42501')
      expect(await attempt(role, owner, 'UPDATE share_links SET disabled_at = NULL')).toBe('42501')
      expect(await attempt(role, owner, 'SELECT * FROM share_link_turn_on($1, $2, NULL, $3)', [owner, video, code()])).toBe('42501')
    }
    const { rows } = await asAdmin((db) => db.query<{ rls: boolean }>(`SELECT relrowsecurity AS rls FROM pg_class WHERE oid = 'public.share_links'::regclass`))
    expect(rows[0].rls).toBe(true)
  })

  it('refuses a link whose owner is not the video\'s owner (link A can never point at video B)', async () => {
    const alice = await asAdmin((db) => seedUser(db))
    const bob = await asAdmin((db) => seedUser(db))
    const bobsVideo = await seedVideo(bob)
    expect(await turnOn(alice, { video: bobsVideo })).toMatchObject({ outcome: 'not_found', link_id: null })
    const direct = await asRole('service_role', null, (db) => db.query(
      'INSERT INTO share_links (owner_id, video_id, code) VALUES ($1, $2, $3)', [alice, bobsVideo, code()],
    ).then(() => null, (e) => `${pgErrorCode(e)} ${(e as Error).message}`))
    expect(direct).toBe('42501 share link owner is not the video\'s owner')

    const alicesVideo = await seedVideo(alice)
    const on = await turnOn(alice, { video: alicesVideo })
    const moved = await asRole('service_role', null, (db) => db.query(
      'UPDATE share_links SET video_id = $2 WHERE id = $1', [on.link_id, bobsVideo],
    ).then(() => null, (e) => `${pgErrorCode(e)} ${(e as Error).message}`))
    expect(moved).toBe('42501 share link owner is not the video\'s owner')
  })

  it('one live link per creation; off then on gives a new code and the old row stays off', async () => {
    const owner = await asAdmin((db) => seedUser(db))
    const video = await seedVideo(owner)
    const first = await turnOn(owner, { video })
    expect(first.outcome).toBe('created')
    expect(await turnOn(owner, { video })).toMatchObject({ outcome: 'existing', link_id: first.link_id, link_code: first.link_code })

    await asAdmin((db) => db.query(`UPDATE share_links SET disabled_at = now(), disabled_reason = 'owner' WHERE id = $1`, [first.link_id]))
    const second = await turnOn(owner, { video })
    expect(second.outcome).toBe('created')
    expect(second.link_code).not.toBe(first.link_code)
    const { rows } = await asAdmin((db) => db.query<{ code: string; live: boolean }>(
      'SELECT code, disabled_at IS NULL AS live FROM share_links WHERE video_id = $1 ORDER BY created_at', [video],
    ))
    expect(rows).toEqual([{ code: first.link_code, live: false }, { code: second.link_code, live: true }])

    const duplicate = await asRole('service_role', null, (db) => db.query(
      'INSERT INTO share_links (owner_id, video_id, code) VALUES ($1, $2, $3)', [owner, video, code()],
    ).then(() => null, (e) => pgErrorCode(e)))
    expect(duplicate).toBe('23505')
  })

  it('a link staff took down cannot be turned back on by the owner', async () => {
    const owner = await asAdmin((db) => seedUser(db))
    const video = await seedVideo(owner)
    const on = await turnOn(owner, { video })
    await asAdmin((db) => db.query(`UPDATE share_links SET disabled_at = now(), disabled_reason = 'staff' WHERE id = $1`, [on.link_id]))
    expect(await turnOn(owner, { video })).toMatchObject({ outcome: 'blocked', link_id: null })
  })

  it('a deleted picture cannot be shared', async () => {
    const owner = await asAdmin((db) => seedUser(db))
    const image = await seedImage(owner)
    await asAdmin((db) => db.query('UPDATE ai_image_generations SET deleted_at = now() WHERE id = $1', [image]))
    expect((await turnOn(owner, { image })).outcome).toBe('not_found')
  })

  it('refuses the 201st live link, counts only live ones, and a turned-off link frees a place', async () => {
    const owner = await asAdmin((db) => seedUser(db))
    await asAdmin(async (db) => {
      await db.query(
        `INSERT INTO ai_video_generations (publisher_id, prompt, model, status)
         SELECT $1, 'p', 'seedance-2-0', 'completed' FROM generate_series(1, 201)`,
        [owner],
      )
      await db.query(
        `INSERT INTO share_links (owner_id, video_id, code)
         SELECT $1, v.id, substr(md5(random()::text || v.id::text), 1, 22)
           FROM ai_video_generations v WHERE v.publisher_id = $1 ORDER BY v.id LIMIT 200`,
        [owner],
      )
    })
    const last = await asAdmin((db) => db.query<{ id: string }>(
      `SELECT v.id FROM ai_video_generations v WHERE v.publisher_id = $1 AND NOT EXISTS (SELECT 1 FROM share_links s WHERE s.video_id = v.id)`,
      [owner],
    ))
    const video201 = last.rows[0].id
    expect(await turnOn(owner, { video: video201 })).toMatchObject({ outcome: 'limit', link_id: null })

    await asAdmin((db) => db.query(
      `UPDATE share_links SET disabled_at = now(), disabled_reason = 'owner' WHERE id = (SELECT id FROM share_links WHERE owner_id = $1 LIMIT 1)`,
      [owner],
    ))
    expect((await turnOn(owner, { video: video201 })).outcome).toBe('created')
  })

  it('deleting the video removes its links', async () => {
    const owner = await asAdmin((db) => seedUser(db))
    const video = await seedVideo(owner)
    await turnOn(owner, { video })
    await asAdmin((db) => db.query('DELETE FROM ai_video_generations WHERE id = $1', [video]))
    const { rows } = await asAdmin((db) => db.query('SELECT 1 FROM share_links WHERE video_id = $1', [video]))
    expect(rows).toHaveLength(0)
  })
})
