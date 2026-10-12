import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { asAdmin, asRole, closePool, getPool, seedUser, seedWorkspace } from './db'

afterAll(closePool)
async function fixture(options: { workspace?: boolean; status?: string; preview?: boolean } = {}) {
  return asAdmin(async db => {
    const owner = await seedUser(db)
    const other = await seedUser(db)
    const workspace = options.workspace ? await seedWorkspace(db, owner) : null
    const { rows } = await db.query<{ id: string }>(`INSERT INTO ai_video_generations(publisher_id,prompt,model,status,video_url,storage_path,client_workspace_id,seedance_draft_role)
      VALUES($1,'Test video','seedance-2-0',$2,'https://private.invalid/video.mp4',$3,$4,$5) RETURNING id`,
    [owner, options.status ?? 'completed', `${owner}/video.mp4`, workspace, options.preview ? 'preview' : null])
    return { owner, other, id: rows[0].id }
  })
}
const posts = (caption = 'Original caption') => [{ platform: 'instagram', payload: { accountId: 'account', caption, mediaUrl: 'private-pointer' } }, { platform: 'youtube', payload: { accountId: 'youtube-account', caption, mediaUrl: 'private-pointer' } }]
async function claim(db: PoolClient, id: string, owner: string, value = posts()) {
  return (await db.query<{ platform: string; attempt_id: string; payload: { caption: string }; status: string }>('SELECT * FROM claim_creator_video_social_posts($1,$2,$3::jsonb)', [id, owner, JSON.stringify(value)])).rows
}
describe('creator video publishing persistence', () => {
  it('allows only service claims and denies browser mutations/private snapshot reads', async () => {
    const item = await fixture()
    await asRole('service_role', null, async db => { expect(await claim(db, item.id, item.owner)).toHaveLength(2) })
    for (const role of ['anon', 'authenticated'] as const) {
      await expect(asRole(role, item.owner, db => claim(db, item.id, item.owner))).rejects.toMatchObject({ code: '42501' })
      await expect(asRole(role, item.owner, db => db.query(`INSERT INTO creator_video_social_drafts(generation_id,publisher_id) VALUES($1,$2)`, [item.id, item.owner]))).rejects.toMatchObject({ code: '42501' })
    }
    await expect(asRole('authenticated', item.owner, db => db.query('SELECT payload,provider_post_id FROM creator_video_social_posts'))).rejects.toMatchObject({ code: '42501' })
    await expect(asRole('authenticated', item.owner, db => db.query(`UPDATE creator_video_social_posts SET status='completed' WHERE generation_id=$1`, [item.id]))).rejects.toMatchObject({ code: '42501' })
  })
  it('uses owner-only reads and excludes client workspace content', async () => {
    const item = await fixture()
    await asAdmin(async db => {
      await claim(db, item.id, item.owner)
      await db.query('INSERT INTO creator_video_social_drafts(generation_id,publisher_id,caption) VALUES($1,$2,$3)', [item.id, item.owner, 'Saved draft'])
    })
    await asRole('authenticated', item.owner, async db => {
      expect((await db.query('SELECT platform,status FROM creator_video_social_posts WHERE generation_id=$1', [item.id])).rows).toHaveLength(2)
      expect((await db.query('SELECT caption FROM creator_video_social_drafts WHERE generation_id=$1', [item.id])).rows).toEqual([{ caption: 'Saved draft' }])
    })
    await asRole('authenticated', item.other, async db => {
      expect((await db.query('SELECT platform FROM creator_video_social_posts WHERE generation_id=$1', [item.id])).rows).toHaveLength(0)
      expect((await db.query('SELECT caption FROM creator_video_social_drafts WHERE generation_id=$1', [item.id])).rows).toHaveLength(0)
    })
    const client = await fixture({ workspace: true })
    await expect(asAdmin(db => claim(db, client.id, client.owner))).rejects.toMatchObject({ code: '42501' })
  })
  it('refuses other owners, unfinished videos and previews at the database claim boundary', async () => {
    const item = await fixture()
    await expect(asAdmin(db => claim(db, item.id, item.other))).rejects.toMatchObject({ code: '42501' })
    for (const options of [{ status: 'processing' }, { preview: true }]) {
      const unavailable = await fixture(options)
      await expect(asAdmin(db => claim(db, unavailable.id, unavailable.owner))).rejects.toMatchObject({ code: '42501' })
    }
  })
  it('rejects duplicate or invalid destination batches atomically', async () => {
    const item = await fixture()
    for (const value of [[], [posts()[0], posts()[0]], [posts()[0], { ...posts()[1], platform: 'unsupported' }]]) {
      await expect(asAdmin(db => claim(db, item.id, item.owner, value))).rejects.toMatchObject({ code: '22023' })
    }
    await asAdmin(async db => {
      expect((await db.query('SELECT 1 FROM creator_video_social_posts WHERE generation_id=$1', [item.id])).rows).toHaveLength(0)
    })
  })
  it('captures immutable snapshots and retries only failed channels with fresh attempt IDs', async () => {
    const item = await fixture()
    await asAdmin(async db => {
      const initial = await claim(db, item.id, item.owner)
      expect(await claim(db, item.id, item.owner, posts('Changed caption'))).toHaveLength(0)
      await db.query(`UPDATE creator_video_social_posts SET status=CASE platform WHEN 'instagram' THEN 'failed' ELSE 'completed' END WHERE generation_id=$1`, [item.id])
      const retry = await claim(db, item.id, item.owner, posts('Retry caption'))
      expect(retry).toHaveLength(1); expect(retry[0].platform).toBe('instagram')
      expect(retry[0].attempt_id).not.toBe(initial.find(row => row.platform === 'instagram')!.attempt_id)
      expect(retry[0].payload.caption).toBe('Retry caption')
      const youtube = (await db.query('SELECT payload FROM creator_video_social_posts WHERE generation_id=$1 AND platform=$2', [item.id, 'youtube'])).rows[0]
      expect(youtube.payload.caption).toBe('Original caption')
    })
  })
  it('blocks source deletion while uploading and permits cleanup after a definitive terminal result', async () => {
    const item = await fixture()
    await asAdmin(db => claim(db, item.id, item.owner))
    await expect(asRole('service_role', null, db => db.query('DELETE FROM ai_video_generations WHERE id=$1', [item.id]))).rejects.toMatchObject({ code: '55000' })
    await asAdmin(async db => {
      await db.query(`UPDATE creator_video_social_posts SET status='completed' WHERE generation_id=$1`, [item.id])
      await db.query('DELETE FROM ai_video_generations WHERE id=$1', [item.id])
      expect((await db.query('SELECT 1 FROM creator_video_social_posts WHERE generation_id=$1', [item.id])).rows).toHaveLength(0)
    })
  })
  it('serializes two racing multi-destination claims so only one can submit', async () => {
    const item = await fixture()
    const first = await getPool().connect()
    const second = await getPool().connect()
    let racing: Promise<Awaited<ReturnType<typeof claim>>> | undefined
    try {
      await first.query('BEGIN'); await first.query('SET LOCAL ROLE service_role')
      const winners = await claim(first, item.id, item.owner)
      await second.query('BEGIN'); await second.query('SET LOCAL ROLE service_role')
      const pid = (await second.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid
      racing = claim(second, item.id, item.owner)
      let blocked = false
      for (let i = 0; i < 100; i += 1) {
        blocked = await asAdmin(async db => (await db.query<{ blocked: boolean }>(`SELECT wait_event_type='Lock' AS blocked FROM pg_stat_activity WHERE pid=$1`, [pid])).rows[0]?.blocked === true)
        if (blocked) break
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      expect(blocked).toBe(true)
      await first.query('COMMIT')
      expect(winners).toHaveLength(2); expect(await racing).toHaveLength(0)
      await second.query('COMMIT')
    } finally {
      await first.query('ROLLBACK').catch(() => {}); await second.query('ROLLBACK').catch(() => {})
      await racing?.catch(() => {}); first.release(); second.release()
    }
  })
})
