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

  describe('ENG-785 — a reference SET selection is derived from the set\'s rows (migration 20260922_01)', () => {
    async function seedSet(db: PoolClient): Promise<{ kit: string; set: string; ids: string[] }> {
      const actor = await seedUser(db, { isStaff: true })
      const workspace = await seedWorkspace(db, actor)
      const { rows: kitRows } = await db.query<{ id: string }>(
        `INSERT INTO brand_kits (client_workspace_id, visual_identity) VALUES ($1, '{"palette":["#000"]}'::jsonb) RETURNING id`,
        [workspace],
      )
      const kit = kitRows[0].id
      const ids: string[] = []
      for (let n = 1; n <= 6; n += 1) {
        const { rows } = await db.query<{ id: string }>(
          `INSERT INTO brand_kit_assets (brand_kit_id, client_workspace_id, sha1, storage_path, kind)
           VALUES ($1, $2, $3, $4, 'image') RETURNING id`,
          [kit, workspace, `sha-${n}-${kit}`, `${workspace}/${n}.jpg`],
        )
        ids.push(rows[0].id)
      }
      const { rows: setRows } = await db.query<{ id: string }>(
        `INSERT INTO brand_kit_reference_sets (brand_kit_id, client_workspace_id, name, origin) VALUES ($1, $2, 'Upload 22 Sep', 'upload') RETURNING id`,
        [kit, workspace],
      )
      const set = setRows[0].id
      // Slide 1 = Cover, slide 6 = Ending, slide 3 switched off.
      for (const [index, id] of ids.entries()) {
        await db.query(
          `INSERT INTO brand_kit_reference_set_items (set_id, asset_id, position, role, enabled) VALUES ($1, $2, $3, $4, $5)`,
          [set, id, index, index === 0 ? 'cover' : index === 5 ? 'closing' : null, index !== 2],
        )
      }
      // The writer names only the kind and the set; the database fills in the rest.
      await db.query(
        `UPDATE brand_kits SET visual_identity = visual_identity || jsonb_build_object('style_reference_kind', 'reference_set', 'style_reference_set_id', $2::text, 'carousel_style_profile', '{"stale":true}'::jsonb) WHERE id = $1`,
        [kit, set],
      )
      return { kit, set, ids }
    }

    it('selecting a set stores its enabled slides in order, roles cover + content + closing, count 5, complete, no stale profile', async () => {
      await asAdmin(async (db) => {
        const { kit, set, ids } = await seedSet(db)
        const identity = await readIdentity(db, kit)
        const [a, b, , d, e, f] = ids
        expect(identity.style_reference_asset_ids).toEqual([a, b, d, e, f])
        expect(identity.style_reference_assignments).toEqual([
          { asset_id: a, slide_class: 'cover' },
          { asset_id: b, slide_class: 'content' },
          { asset_id: d, slide_class: 'content' },
          { asset_id: e, slide_class: 'content' },
          { asset_id: f, slide_class: 'closing' },
        ])
        expect(identity.style_reference_slide_count).toBe(5)
        expect(identity.style_reference_complete).toBe(true)
        expect(identity.style_reference_set_id).toBe(set)
        expect(identity.style_reference_set_name).toBe('Upload 22 Sep')
        expect('carousel_style_profile' in identity).toBe(false)
      })
    })

    it('a rename refreshes the name and KEEPS the cached analysis; a reorder re-derives and drops it', async () => {
      await asAdmin(async (db) => {
        const { kit, set, ids } = await seedSet(db)
        await db.query(`UPDATE brand_kits SET visual_identity = visual_identity || '{"carousel_style_profile":{"fresh":true}}'::jsonb WHERE id = $1`, [kit])
        await db.query(`UPDATE brand_kit_reference_sets SET name = 'Renamed' WHERE id = $1`, [set])
        let identity = await readIdentity(db, kit)
        expect(identity.style_reference_set_name).toBe('Renamed')
        expect(identity.carousel_style_profile).toEqual({ fresh: true })

        await db.query(`SELECT brand_kit_reference_set_reorder($1, $2::uuid[])`, [set, [...ids].reverse()])
        identity = await readIdentity(db, kit)
        const [a, b, , d, e, f] = ids
        expect(identity.style_reference_asset_ids).toEqual([f, e, d, b, a])
        expect('carousel_style_profile' in identity).toBe(false)
      })
    })

    it('the reorder function refuses an id list that is not exactly the set', async () => {
      await asAdmin(async (db) => {
        const { set, ids } = await seedSet(db)
        await expect(db.query(`SELECT brand_kit_reference_set_reorder($1, $2::uuid[])`, [set, ids.slice(0, 2)])).rejects.toThrow(/exactly the set/)
      })
    })

    it('a slide switched off in the set, a picture switched off for AI, and a picture deleted all leave the selection', async () => {
      await asAdmin(async (db) => {
        const { kit, set, ids } = await seedSet(db)
        const [a, b, , d, e, f] = ids
        await db.query(`UPDATE brand_kit_reference_set_items SET enabled = false WHERE set_id = $1 AND asset_id = $2`, [set, b])
        expect((await readIdentity(db, kit)).style_reference_asset_ids).toEqual([a, d, e, f])
        await db.query(`UPDATE brand_kit_assets SET is_usable = false WHERE id = $1`, [d])
        expect((await readIdentity(db, kit)).style_reference_asset_ids).toEqual([a, e, f])
        await db.query(`DELETE FROM brand_kit_assets WHERE id = $1`, [e])
        const identity = await readIdentity(db, kit)
        expect(identity.style_reference_asset_ids).toEqual([a, f])
        // Still the same set, still "complete": a missing middle is not an incompleteness.
        expect(identity.style_reference_kind).toBe('reference_set')
        expect(identity.style_reference_complete).toBe(true)
        expect(identity.style_reference_slide_count).toBe(2)
      })
    })

    it('every slide off, or the set deleted, is no selection at all — set keys included', async () => {
      await asAdmin(async (db) => {
        const { kit, set } = await seedSet(db)
        await db.query(`UPDATE brand_kit_reference_set_items SET enabled = false WHERE set_id = $1`, [set])
        let identity = await readIdentity(db, kit)
        for (const key of ['style_reference_asset_ids', 'style_reference_assignments', 'style_reference_kind', 'style_reference_slide_count', 'style_reference_complete', 'style_reference_set_id', 'style_reference_set_name']) {
          expect(key in identity, key).toBe(false)
        }
        expect(identity.palette).toEqual(['#000'])

        const again = await seedSet(db)
        await db.query(`DELETE FROM brand_kit_reference_sets WHERE id = $1`, [again.set])
        identity = await readIdentity(db, again.kit)
        expect('style_reference_asset_ids' in identity).toBe(false)
        expect('style_reference_set_id' in identity).toBe(false)
      })
    })

    it('a set cannot hold two Covers, and the reorder function is not reachable from anon or authenticated', async () => {
      await asAdmin(async (db) => {
        const { set, ids } = await seedSet(db)
        await expect(db.query(`UPDATE brand_kit_reference_set_items SET role = 'cover' WHERE set_id = $1 AND asset_id = $2`, [set, ids[1]])).rejects.toThrow(/brand_kit_reference_set_items_role_uidx/)
      })
      for (const role of ['anon', 'authenticated'] as const) {
        await asRole(role, null, async (db) => {
          for (const fn of [
            'public.brand_kit_reference_set_reorder(uuid, uuid[])',
            'public.brand_kit_reference_set_items_touch_kits()',
            'public.brand_kit_reference_sets_touch_kit()',
          ]) {
            const { rows } = await db.query<{ ok: boolean }>(`SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok`, [role, fn])
            expect(rows[0].ok, `${role} on ${fn}`).toBe(false)
          }
        })
      }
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
