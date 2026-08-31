/**
 * ENG-340 — `news` contains private research history as well as the shared editorial feed.
 *
 * Application filters are useful for product scope, but they cannot be the authorization
 * boundary: a signed-in caller can query PostgREST directly and omit them. These assertions run
 * the equivalent unfiltered SELECT as the real `authenticated` database role so a permissive RLS
 * policy cannot hide behind a mocked Supabase chain.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { asAdmin, asRole, closePool, seedUser } from './db'

afterAll(closePool)

describe('news RLS — shared editorial feed, private research history (ENG-340)', () => {
  it('returns editorial and own research while hiding another publisher’s searches', async () => {
    const { ownerId, intruderId } = await asAdmin(async (db) => {
      const ownerId = await seedUser(db)
      const intruderId = await seedUser(db)

      await db.query(
        `INSERT INTO news (title, source_type, publisher_id, search_keyword)
         VALUES
           ('Shared newsroom article', 'editorial', NULL, NULL),
           ('Owner private research', 'user_search', $1, 'owner confidential acquisition'),
           ('Intruder private research', 'user_topic', $2, 'intruder confidential launch')`,
        [ownerId, intruderId],
      )

      return { ownerId, intruderId }
    })

    // Deliberately no application-level `.or(...)` equivalent: this is the direct REST exploit.
    const asOwner = await asRole('authenticated', ownerId, (db) =>
      db.query<{ title: string; search_keyword: string | null }>(
        `SELECT title, search_keyword
           FROM news
          WHERE title IN (
            'Shared newsroom article',
            'Owner private research',
            'Intruder private research'
          )
          ORDER BY title`,
      ),
    )

    expect(asOwner.rows).toEqual([
      { title: 'Owner private research', search_keyword: 'owner confidential acquisition' },
      { title: 'Shared newsroom article', search_keyword: null },
    ])

    const asIntruder = await asRole('authenticated', intruderId, (db) =>
      db.query<{ title: string }>(
        `SELECT title
           FROM news
          WHERE title IN (
            'Shared newsroom article',
            'Owner private research',
            'Intruder private research'
          )
          ORDER BY title`,
      ),
    )

    expect(asIntruder.rows).toEqual([
      { title: 'Intruder private research' },
      { title: 'Shared newsroom article' },
    ])
  })
})
