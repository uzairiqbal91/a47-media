/**
 * ENG-705 — the style-selection rule held by the database, against real Postgres.
 *
 * Migration `20260917_03`: a picture switched off for AI, or deleted, leaves the brand kit's style
 * selection and loses its role — whichever writer touched what. Shown here in the four shapes that
 * matter: the eye going off, the row going, a writer trying to write an off picture in, and the
 * grants (the functions are not reachable through the Data API).
 */
import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, asRole, closePool, seedUser, seedWorkspace } from './db'

type Identity = Record<string, unknown> & {
  style_reference_asset_ids?: string[]
  style_reference_assignments?: Array<{ asset_id: string; slide_class: string }>
}

async function seedKit(db: PoolClient, kind: 'multi_seed_set' | 'complete_carousel'): Promise<{ kit: string; a: string; b: string; c: string }> {
  const actor = await seedUser(db, { isStaff: true })
  const workspace = await seedWorkspace(db, actor)
  const { rows: kitRows } = await db.query<{ id: string }>(
    `INSERT INTO brand_kits (client_workspace_id, visual_identity) VALUES ($1, '{}'::jsonb) RETURNING id`,
    [workspace],
  )
  const kit = kitRows[0].id
  const ids: string[] = []
  for (const n of ['a', 'b', 'c']) {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO brand_kit_assets (brand_kit_id, client_workspace_id, sha1, storage_path, kind)
       VALUES ($1, $2, $3, $4, 'image') RETURNING id`,
      [kit, workspace, `sha-${n}-${kit}`, `${workspace}/${n}.jpg`],
    )
    ids.push(rows[0].id)
  }
  const [a, b, c] = ids
  const identity: Identity = {
    palette: ['#000'],
    carousel_style_profile: { anything: true },
    style_reference_asset_ids: [a, b, c],
    style_reference_slide_count: 3,
    style_reference_complete: true,
    style_reference_kind: kind,
    ...(kind === 'multi_seed_set'
      ? { style_reference_assignments: [
          { asset_id: a, slide_class: 'cover' },
          { asset_id: b, slide_class: 'content' },
          { asset_id: c, slide_class: 'closing' },
        ] }
      : {}),
  }
  await db.query(`UPDATE brand_kits SET visual_identity = $2 WHERE id = $1`, [kit, JSON.stringify(identity)])
  return { kit, a, b, c }
}

async function readIdentity(db: PoolClient, kit: string): Promise<Identity> {
  const { rows } = await db.query<{ visual_identity: Identity }>(`SELECT visual_identity FROM brand_kits WHERE id = $1`, [kit])
  return rows[0].visual_identity
}

afterAll(closePool)

describe('the style selection drops a switched-off or deleted picture — in the database (ENG-705)', () => {
  it('a selection of pictures that are on or unscored is written untouched', async () => {
    await asAdmin(async (db) => {
      const { kit, a, b, c } = await seedKit(db, 'multi_seed_set')
      const identity = await readIdentity(db, kit)
      expect(identity.style_reference_asset_ids).toEqual([a, b, c])
      expect(identity.style_reference_complete).toBe(true)
      expect(identity.carousel_style_profile).toEqual({ anything: true })
    })
  })

  it('the eye going off takes the picture out of the selection and its role away — kind kept, marked incomplete, profile gone', async () => {
    await asAdmin(async (db) => {
      const { kit, a, b, c } = await seedKit(db, 'multi_seed_set')

      await db.query(`UPDATE brand_kit_assets SET is_usable = false WHERE id = $1`, [a])

      const identity = await readIdentity(db, kit)
      expect(identity.style_reference_asset_ids).toEqual([b, c])
      expect(identity.style_reference_assignments).toEqual([
        { asset_id: b, slide_class: 'content' },
        { asset_id: c, slide_class: 'closing' },
      ])
      expect(identity.style_reference_kind).toBe('multi_seed_set')
      expect(identity.style_reference_slide_count).toBe(3)
      expect(identity.style_reference_complete).toBe(false)
      expect('carousel_style_profile' in identity).toBe(false)
      expect(identity.palette).toEqual(['#000'])
    })
  })

  it('the picture being deleted does the same, and a complete carousel keeps its kind and count', async () => {
    await asAdmin(async (db) => {
      const { kit, a, b, c } = await seedKit(db, 'complete_carousel')

      await db.query(`DELETE FROM brand_kit_assets WHERE id = $1`, [b])

      const identity = await readIdentity(db, kit)
      expect(identity.style_reference_asset_ids).toEqual([a, c])
      expect(identity.style_reference_kind).toBe('complete_carousel')
      expect(identity.style_reference_slide_count).toBe(3)
      expect(identity.style_reference_complete).toBe(false)
    })
  })

  it('one statement deleting several pictures strips them all, in one touch of the kit', async () => {
    await asAdmin(async (db) => {
      const { kit, a, b, c } = await seedKit(db, 'complete_carousel')
      const before = (await db.query<{ updated_at: string }>(`SELECT updated_at FROM brand_kits WHERE id = $1`, [kit])).rows[0].updated_at

      await db.query(`DELETE FROM brand_kit_assets WHERE id = ANY($1::uuid[])`, [[a, c]])

      const identity = await readIdentity(db, kit)
      expect(identity.style_reference_asset_ids).toEqual([b])
      expect(identity.style_reference_complete).toBe(false)
      const after = (await db.query<{ updated_at: string }>(`SELECT updated_at FROM brand_kits WHERE id = $1`, [kit])).rows[0].updated_at
      expect(after).not.toEqual(before)
    })
  })

  it('an id that is not a uuid at all is treated as a missing picture, not an error', async () => {
    await asAdmin(async (db) => {
      const { kit, a } = await seedKit(db, 'multi_seed_set')
      await db.query(
        `UPDATE brand_kits SET visual_identity = $2 WHERE id = $1`,
        [kit, JSON.stringify({ style_reference_asset_ids: [a, 'not-a-uuid'], style_reference_kind: 'complete_carousel', style_reference_slide_count: 2 })],
      )
      const identity = await readIdentity(db, kit)
      expect(identity.style_reference_asset_ids).toEqual([a])
      expect(identity.style_reference_complete).toBe(false)
    })
  })

  it('a writer cannot put an off picture back: whatever it writes, the selection comes out without it', async () => {
    await asAdmin(async (db) => {
      const { kit, a, b, c } = await seedKit(db, 'multi_seed_set')
      await db.query(`UPDATE brand_kit_assets SET is_usable = false WHERE id = $1`, [a])

      // A stale carry-forward (the scrape, an undo, a hand-run UPDATE) writes the old selection back.
      const stale: Identity = {
        style_reference_asset_ids: [a, b, c],
        style_reference_kind: 'multi_seed_set',
        style_reference_slide_count: 3,
        style_reference_complete: true,
        style_reference_assignments: [{ asset_id: a, slide_class: 'cover' }, { asset_id: b, slide_class: 'content' }],
        carousel_style_profile: { stale: true },
      }
      await db.query(`UPDATE brand_kits SET visual_identity = $2 WHERE id = $1`, [kit, JSON.stringify(stale)])

      const identity = await readIdentity(db, kit)
      expect(identity.style_reference_asset_ids).toEqual([b, c])
      expect(identity.style_reference_assignments).toEqual([{ asset_id: b, slide_class: 'content' }])
      expect(identity.style_reference_complete).toBe(false)
      expect('carousel_style_profile' in identity).toBe(false)
    })
  })

  it('every picture off, or a selection that never declared a kind, becomes no selection at all', async () => {
    await asAdmin(async (db) => {
      const { kit, a, b, c } = await seedKit(db, 'multi_seed_set')
      await db.query(`UPDATE brand_kit_assets SET is_usable = false WHERE id = ANY($1::uuid[])`, [[a, b, c]])
      const identity = await readIdentity(db, kit)
      for (const key of ['style_reference_asset_ids', 'style_reference_assignments', 'style_reference_kind', 'style_reference_slide_count', 'style_reference_complete']) {
        expect(key in identity).toBe(false)
      }
      expect(identity.palette).toEqual(['#000'])

      const kindless = await seedKit(db, 'multi_seed_set')
      await db.query(
        `UPDATE brand_kits SET visual_identity = $2 WHERE id = $1`,
        [kindless.kit, JSON.stringify({ style_reference_asset_ids: [kindless.a, kindless.b] })],
      )
      await db.query(`UPDATE brand_kit_assets SET is_usable = false WHERE id = $1`, [kindless.a])
      expect('style_reference_asset_ids' in await readIdentity(db, kindless.kit)).toBe(false)
    })
  })

  it('a picture switched back ON is not restored — the rule is one-way; a person chooses again', async () => {
    await asAdmin(async (db) => {
      const { kit, a, b, c } = await seedKit(db, 'multi_seed_set')
      await db.query(`UPDATE brand_kit_assets SET is_usable = false WHERE id = $1`, [a])
      await db.query(`UPDATE brand_kit_assets SET is_usable = true WHERE id = $1`, [a])
      expect((await readIdentity(db, kit)).style_reference_asset_ids).toEqual([b, c])
    })
  })

  it('none of the three functions is reachable from anon or authenticated', async () => {
    for (const role of ['anon', 'authenticated'] as const) {
      await asRole(role, null, async (db) => {
        for (const fn of [
          'public.strip_unusable_style_references(jsonb)',
          'public.brand_kits_strip_unusable_style_references()',
          'public.brand_kit_assets_prune_style_references()',
          'public.brand_kit_assets_prune_style_references_after_delete()',
        ]) {
          const { rows } = await db.query<{ ok: boolean }>(`SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok`, [role, fn])
          expect(rows[0].ok, `${role} on ${fn}`).toBe(false)
        }
      })
    }
  })
})
