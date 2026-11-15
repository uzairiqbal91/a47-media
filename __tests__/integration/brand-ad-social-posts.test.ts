/**
 * ENG-2116 — `claim_brand_ad_social_posts` against a real Postgres: it claims a video only when it is filed
 * under the named brand, the snapshot names that same brand, and only the service role may call it.
 */
import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { asAdmin, asRole, closePool, seedUser, seedWorkspace } from './db'

afterAll(closePool)

async function fixture(options: { status?: string } = {}) {
  return asAdmin(async (db) => {
    const owner = await seedUser(db)
    const brand = await seedWorkspace(db, owner, 'Brand')
    const otherBrand = await seedWorkspace(db, owner, 'Other')
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO ai_video_generations(publisher_id,prompt,model,status,video_url,storage_path,client_workspace_id)
       VALUES($1,'Brand ad','seedance-2-0',$2,'https://private.invalid/ad.mp4',$3,$4) RETURNING id`,
      [owner, options.status ?? 'completed', `${owner}/ad.mp4`, brand],
    )
    const { rows: personal } = await db.query<{ id: string }>(
      `INSERT INTO ai_video_generations(publisher_id,prompt,model,status,video_url,storage_path)
       VALUES($1,'Own video','seedance-2-0','completed','https://private.invalid/v.mp4',$2) RETURNING id`,
      [owner, `${owner}/v.mp4`],
    )
    return { owner, brand, otherBrand, id: rows[0].id, personalId: personal[0].id }
  })
}

const posts = (workspaceId: string) => [{ platform: 'instagram', payload: { accountId: 'brand-account', caption: 'Hi', mediaUrl: 'x', workspaceId } }]

function claim(db: PoolClient, id: string, owner: string, brand: string, value: unknown) {
  return db.query('SELECT * FROM claim_brand_ad_social_posts($1,$2,$3,$4::jsonb)', [id, owner, brand, JSON.stringify(value)])
}

describe('claim_brand_ad_social_posts (ENG-2116)', () => {
  it('claims a finished ad filed under this brand, as service role only', async () => {
    const item = await fixture()
    const rows = await asRole('service_role', null, async (db) => (await claim(db, item.id, item.owner, item.brand, posts(item.brand))).rows)
    expect(rows).toHaveLength(1)
    for (const role of ['anon', 'authenticated'] as const) {
      await expect(asRole(role, item.owner, (db) => claim(db, item.id, item.owner, item.brand, posts(item.brand)))).rejects.toMatchObject({ code: '42501' })
    }
  })

  it('refuses another brand, a personal video and an unfinished ad', async () => {
    const item = await fixture()
    await expect(asAdmin((db) => claim(db, item.id, item.owner, item.otherBrand, posts(item.otherBrand)))).rejects.toMatchObject({ code: '42501' })
    await expect(asAdmin((db) => claim(db, item.personalId, item.owner, item.brand, posts(item.brand)))).rejects.toMatchObject({ code: '42501' })
    const unfinished = await fixture({ status: 'processing' })
    await expect(asAdmin((db) => claim(db, unfinished.id, unfinished.owner, unfinished.brand, posts(unfinished.brand)))).rejects.toMatchObject({ code: '42501' })
  })

  it('refuses a snapshot that names a different brand, or none', async () => {
    const item = await fixture()
    await expect(asAdmin((db) => claim(db, item.id, item.owner, item.brand, posts(item.otherBrand)))).rejects.toMatchObject({ code: '22023' })
    await expect(asAdmin((db) => claim(db, item.id, item.owner, item.brand, [{ platform: 'instagram', payload: { accountId: 'a' } }]))).rejects.toMatchObject({ code: '22023' })
  })

  it('the person\'s own claim function still refuses a brand ad', async () => {
    const item = await fixture()
    await expect(asAdmin((db) => db.query('SELECT * FROM claim_creator_video_social_posts($1,$2,$3::jsonb)', [item.id, item.owner, JSON.stringify(posts(item.brand))])))
      .rejects.toMatchObject({ code: '42501' })
  })
})
