/**
 * ENG-1540 — the plan a variation stores, and the helpers that refuse to rewrite a version.
 * No database: the migration is applied later, by a person, to staging and production.
 */
import { describe, expect, it, vi } from 'vitest'

import { VIDEO_KIT_ORIGINS } from '@/lib/clip-reel/video-kit-store'
import type { ReferenceSetOrigin } from '@/lib/brand/reference-sets'
import { INSTAGRAM_CAROUSEL_SAFE_ZONE_VERSION } from '@/lib/content/carousel-safe-areas'
import {
  brandStyleSetFromRow,
  brandStyleSpecSchema,
  insertStyleVariation,
  listBrandStyleSets,
  StyleGenerationError,
  updateStyleVariation,
  variationInsertColumns,
  variationUpdateColumns,
  type BrandStyleSpec,
} from '@/lib/brand/style-generations'

const HEADING = '11111111-1111-4111-8111-111111111111'
const BODY = '22222222-2222-4222-8222-222222222222'
const GENERATION = '33333333-3333-4333-8333-333333333333'
const PARENT = '44444444-4444-4444-8444-444444444444'
const WORKSPACE = '55555555-5555-4555-8555-555555555555'

const box = { x: 0.08, y: 0.1, width: 0.7, height: 0.2 }

function rawSpec(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    safeZoneVersion: INSTAGRAM_CAROUSEL_SAFE_ZONE_VERSION,
    roles: [
      { role: 'cover', zones: [{ name: 'headline', box }] },
      { role: 'middle', type: 'quote', zones: [{ name: 'headline', box }] },
      { role: 'middle', type: 'list', zones: [{ name: 'body', box: { x: 0.1, y: 0.3, width: 0.7, height: 0.4 } }] },
      { role: 'end', zones: [{ name: 'cta', box: { x: 0.12, y: 0.72, width: 0.6, height: 0.12 } }] },
    ],
    palette: { background: '#111111', foreground: '#ffffff', accent: '#00b889' },
    fonts: { headingCatalogId: HEADING, bodyCatalogId: BODY },
    mood: 'calm',
    ...overrides,
  }
}

function spec(overrides: Record<string, unknown> = {}): BrandStyleSpec {
  return brandStyleSpecSchema.parse(rawSpec(overrides))
}

describe('ENG-1540 style plan', () => {
  it('stores cover, middle types, end, zones, palette, catalogue fonts, mood, and the safe-zone version', () => {
    const parsed = spec()
    expect(parsed.safeZoneVersion).toBe(1)
    expect(parsed.roles.map((role) => role.role === 'middle' ? role.type : role.role)).toEqual(['cover', 'quote', 'list', 'end'])
    expect(parsed.fonts).toEqual({ headingCatalogId: HEADING, bodyCatalogId: BODY })
    expect(parsed.roles[0].zones[0].box).toEqual(box)
  })

  it('rejects a zone that leaves the slide, a missing middle type, and a safe-zone version this code does not know', () => {
    expect(brandStyleSpecSchema.safeParse(rawSpec({
      roles: [
        { role: 'cover', zones: [{ name: 'headline', box: { x: 0.9, y: 0.1, width: 0.2, height: 0.2 } }] },
        { role: 'middle', type: 'quote', zones: [{ name: 'headline', box }] },
        { role: 'end', zones: [{ name: 'cta', box }] },
      ],
    })).success).toBe(false)
    expect(brandStyleSpecSchema.safeParse(rawSpec({
      roles: [
        { role: 'cover', zones: [{ name: 'headline', box }] },
        { role: 'middle', zones: [{ name: 'headline', box }] },
        { role: 'end', zones: [{ name: 'cta', box }] },
      ],
    })).success).toBe(false)
    expect(brandStyleSpecSchema.safeParse(rawSpec({ safeZoneVersion: 2 })).success).toBe(false)
  })

  it('writes version 1 with no parent, and a redo only onto an earlier version of the same letter', () => {
    const first = variationInsertColumns({ letter: 'A', version: 1, spec: spec(), previewPaths: [{ path: 'brand/a.png', label: 'cover' }] })
    expect(first.parent_variation_id).toBeNull()
    expect(first.preview_paths).toEqual([{ path: 'brand/a.png', label: 'cover' }])

    const redo = variationInsertColumns({
      letter: 'A',
      version: 2,
      parentVariationId: PARENT,
      parent: { letter: 'A', version: 1 },
      spec: spec(),
    })
    expect(redo.parent_variation_id).toBe(PARENT)
    expect(redo.version).toBe(2)

    expect(() => variationInsertColumns({ letter: 'F' as 'A', version: 1, spec: spec() })).toThrow(StyleGenerationError)
    expect(() => variationInsertColumns({
      letter: 'B',
      version: 2,
      parentVariationId: PARENT,
      parent: { letter: 'A', version: 1 },
      spec: spec(),
    })).toThrow(/same letter/)
    expect(() => variationInsertColumns({ letter: 'A', version: 2, spec: spec() })).toThrow(/started from/)
  })

  it('a later write can pin feedback and name the adopted set, and cannot carry a new plan or touch the charge', () => {
    const columns = variationUpdateColumns({
      pinnedFeedback: 'More space around the logo',
      adoptedReferenceSetId: PARENT,
      ...({ chargeStatus: 'held', chargeCents: 0 } as object),
    })
    expect(columns).toMatchObject({
      pinned_feedback: 'More space around the logo',
      adopted_reference_set_id: PARENT,
    })
    expect(columns).not.toHaveProperty('charge_status')
    expect(columns).not.toHaveProperty('charge_cents')
    expect(columns).not.toHaveProperty('spec')
    expect(columns).not.toHaveProperty('preview_paths')
    expect(columns).not.toHaveProperty('letter')
    expect(columns).not.toHaveProperty('version')
    expect(() => variationUpdateColumns({
      adoptedReferenceSetId: PARENT,
      adoptedReelStyleId: GENERATION,
    })).toThrow(/one set/)
  })

  it('the gallery row is the shape the screen and the matcher read', () => {
    const row = brandStyleSetFromRow({
      id: PARENT,
      client_workspace_id: WORKSPACE,
      brand_kit_id: GENERATION,
      medium: 'carousel',
      kind: 'image_carousel',
      name: 'Set A',
      origin: 'generated',
      topic_tags: ['markets'],
      generated_variation_id: PARENT,
      style_profile: { version: 17 },
      format: null,
      status: null,
      created_at: 't',
      updated_at: 't',
    })
    expect(row).toEqual({
      id: PARENT,
      workspaceId: WORKSPACE,
      brandKitId: GENERATION,
      medium: 'carousel',
      kind: 'image_carousel',
      name: 'Set A',
      origin: 'generated',
      topicTags: ['markets'],
      generatedVariationId: PARENT,
      styleProfile: { version: 17 },
      format: null,
      status: null,
      isDefault: false,
      coverPath: null,
      createdAt: 't',
      updatedAt: 't',
    })
  })

  it('origin generated is one of the origins the existing set tables accept', () => {
    const carousel: ReferenceSetOrigin = 'generated'
    expect(carousel).toBe('generated')
    expect(VIDEO_KIT_ORIGINS).toContain('generated')
  })
})

describe('ENG-1540 store writes', () => {
  /** `found`: whether the workspace-scoped read finds the round / option. */
  function client(found = true) {
    const writes: Array<{ table: string; op: string; payload: unknown; filters: Array<[string, unknown]> }> = []
    const from = vi.fn((table: string) => {
      const builder: Record<string, unknown> = {}
      let op = 'select'
      let payload: unknown
      const filters: Array<[string, unknown]> = []
      const chain = () => builder
      Object.assign(builder, {
        insert: (value: unknown) => { op = 'insert'; payload = value; return builder },
        update: (value: unknown) => { op = 'update'; payload = value; return builder },
        select: chain,
        eq: (column: string, value: unknown) => { filters.push([column, value]); return builder },
        order: chain,
        maybeSingle: async () => {
          writes.push({ table, op, payload, filters })
          return { data: found ? { id: PARENT } : null, error: null }
        },
        single: async () => {
          writes.push({ table, op, payload, filters })
          return { data: { id: PARENT }, error: null }
        },
        then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => {
          writes.push({ table, op, payload, filters })
          return Promise.resolve({ data: table === 'brand_style_sets' ? [] : null, error: null }).then(resolve, reject)
        },
      })
      return builder
    })
    return { client: { from } as never, writes }
  }

  it('inserts a version once, with the plan and the preview paths', async () => {
    const { client: db, writes } = client()
    await insertStyleVariation(db, WORKSPACE, GENERATION, {
      letter: 'C',
      version: 1,
      spec: spec(),
      previewPaths: [{ path: 'brand/c-cover.png', label: 'cover' }],
    })
    expect(writes[0]).toMatchObject({
      table: 'brand_style_generations',
      op: 'select',
      filters: [['id', GENERATION], ['client_workspace_id', WORKSPACE]],
    })
    expect(writes[1]).toMatchObject({
      table: 'brand_style_variations',
      op: 'insert',
      payload: {
        generation_id: GENERATION,
        letter: 'C',
        version: 1,
        parent_variation_id: null,
        preview_paths: [{ path: 'brand/c-cover.png', label: 'cover' }],
      },
    })
    expect((writes[1].payload as { spec: BrandStyleSpec }).spec.mood).toBe('calm')
  })

  it('updates only the mutable columns', async () => {
    const { client: db, writes } = client()
    await updateStyleVariation(db, WORKSPACE, PARENT, { pinnedFeedback: 'Keep the counter clear' })
    expect(writes[0].filters).toEqual([['id', PARENT], ['brand_style_generations.client_workspace_id', WORKSPACE]])
    expect(writes[1].table).toBe('brand_style_variations')
    expect(writes[1].op).toBe('update')
    expect(writes[1].payload).toMatchObject({ pinned_feedback: 'Keep the counter clear' })
    expect(writes[1].payload).not.toHaveProperty('spec')
  })

  it("refuses a round or an option in another workspace, and writes nothing", async () => {
    const { client: db, writes } = client(false)
    await expect(insertStyleVariation(db, WORKSPACE, GENERATION, { letter: 'A', version: 1, spec: spec() }))
      .rejects.toMatchObject({ status: 404 })
    await expect(updateStyleVariation(db, WORKSPACE, PARENT, { pinnedFeedback: 'x' }))
      .rejects.toMatchObject({ status: 404 })
    expect(writes.map((write) => write.op)).toEqual(['select', 'select'])
  })

  it('holds feedback to the limit the table enforces', () => {
    expect(() => variationUpdateColumns({ pinnedFeedback: 'x'.repeat(2001) })).toThrow(/2000/)
    expect(variationUpdateColumns({ pinnedFeedback: 'x'.repeat(2000) })).toMatchObject({ pinned_feedback: 'x'.repeat(2000) })
  })

  it('lists the brand view and returns nothing for a bad workspace id', async () => {
    const { client: db } = client()
    await expect(listBrandStyleSets(db, 'not-an-id')).resolves.toEqual([])
    await expect(listBrandStyleSets(db, WORKSPACE)).resolves.toEqual([])
  })
})
