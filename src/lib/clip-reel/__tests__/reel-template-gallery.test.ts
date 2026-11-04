// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { planReelSections } from '../kit-reel-sequence'
import { REEL_TEMPLATE_PRESET_IDS, reelTemplatePreset, reelTemplatePresets } from '../reel-template-presets'
import { previewKit, previewPath } from '../reel-template-preview'
import { brandTemplateUse, getGalleryTemplate, listGalleryTemplates, parseTemplateRef, saveReelTemplate, useTemplateForBrand } from '../reel-template-store'
import { isTemplateKit, videoKitSchema } from '../video-kit'
import { videoPreset } from '../video-kit-presets'

type Row = Record<string, unknown>
/** A tiny stand-in for the service client: one table per name, eq/is/not filters, insert, update. */
function fake(tables: Record<string, Row[]>) {
  let seq = 0
  const query = (name: string) => {
    const rows = (tables[name] ??= [])
    const filters: Array<(r: Row) => boolean> = []
    let patch: Row | null = null
    let insert: Row | null = null
    let head = false
    const run = () => {
      if (insert) { const row = { id: `00000000-0000-4000-8000-00000000000${++seq}`, is_kit_default: false, created_at: new Date().toISOString(), archived_at: null, ...insert }; rows.push(row); return [row] }
      const hit = rows.filter((r) => filters.every((f) => f(r)))
      if (patch) for (const r of hit) Object.assign(r, patch)
      return hit
    }
    const chain: Record<string, unknown> = {
      select: (_c?: string, opts?: { head?: boolean }) => { head = Boolean(opts?.head); return chain },
      insert: (r: Row) => { insert = r; return chain },
      update: (p: Row) => { patch = p; return chain },
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return chain },
      neq: (c: string, v: unknown) => { filters.push((r) => r[c] !== v); return chain },
      is: (c: string, v: unknown) => { filters.push((r) => (r[c] ?? null) === v); return chain },
      not: (c: string) => { filters.push((r) => r[c] != null); return chain },
      // The saved-style count's `or(saved, not a chat reference)`: every row here is a saved style.
      or: () => chain,
      delete: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) => { const hit = run(); return resolve(head ? { count: hit.length, data: null, error: null } : { data: hit, error: null }) },
    }
    return chain
  }
  return { from: (name: string) => query(name) }
}

describe('the six ready-made templates', () => {
  it('are valid reel kits, each with a photo page, an end card and a landscape fit', () => {
    const presets = reelTemplatePresets()
    expect(presets.map((p) => p.id)).toEqual([...REEL_TEMPLATE_PRESET_IDS])
    for (const p of presets) {
      expect(videoKitSchema.safeParse(p.kit).success).toBe(true)
      expect(p.kit.format).toBe('reel')
      expect(p.kit.pages.reel_photo).toBeDefined()
      expect(p.kit.pages.reel_end).toBeDefined()
      expect(p.kit.wideFit).toBeDefined()
      expect(p.name.length).toBeGreaterThan(3)
      expect(p.bestFor.length).toBeGreaterThan(3)
    }
  })
  it('a template with a title opens on it, then the main page and the end card', () => {
    const kit = reelTemplatePreset('full_title')!.kit
    expect(planReelSections(kit, 30, { hasSpeaker: false }).map((s) => s.page)).toEqual(['reel_title', 'reel', 'reel_end'])
    expect(planReelSections(kit, 30, { hasSpeaker: true }).map((s) => s.page)).toEqual(['reel_title', 'reel_name_card', 'reel', 'reel_end'])
  })
  it('hands out copies', () => {
    const a = reelTemplatePreset('photo_story')!
    a.kit.pages.reel!.texts = []
    expect(reelTemplatePreset('photo_story')!.kit.pages.reel!.texts.length).toBeGreaterThan(0)
  })
})

describe('template refs', () => {
  it('are a ready-made id or a gallery row id, nothing else', () => {
    expect(parseTemplateRef('template:full_title')).toEqual({ preset: 'full_title' })
    expect(parseTemplateRef('template:11111111-1111-4111-8111-111111111111')).toEqual({ id: '11111111-1111-4111-8111-111111111111' })
    expect(parseTemplateRef('template:nope')).toBeNull()
    expect(parseTemplateRef('preset:evolving_reel')).toBeNull()
    expect(parseTemplateRef(42)).toBeNull()
  })
})

describe('the gallery', () => {
  it('lists the ready-made templates first, then the team\'s own; removed ones are gone', async () => {
    const tables: Record<string, Row[]> = {}
    const svc = fake(tables) as never
    const saved = await saveReelTemplate(svc, { name: 'Aurum podcast', kit: reelTemplatePreset('podcast_crop')!.kit, description: 'From the DeIP reel', sourceUrl: 'https://www.instagram.com/p/DeIP-ISyrrw/', leftOut: ['Sponsor logos'], madeByUs: [], createdBy: 'u1', createdIn: 'ws1' })
    if (!saved.ok) throw new Error(saved.error)
    tables.reel_templates.push({ id: '22222222-2222-4222-8222-222222222222', name: 'Old', kit: reelTemplatePreset('full_title')!.kit, archived_at: new Date().toISOString(), created_at: '' })
    const list = await listGalleryTemplates(svc)
    expect(list.slice(0, 6).every((t) => t.kind === 'ready_made')).toBe(true)
    expect(list.slice(6).map((t) => [t.name, t.kind, t.leftOut])).toEqual([['Aurum podcast', 'from_reel', ['Sponsor logos']]])
    expect((await getGalleryTemplate(svc, saved.ref))?.name).toBe('Aurum podcast')
    expect(await getGalleryTemplate(svc, 'template:22222222-2222-4222-8222-222222222222')).toBeNull()
  })

  it('using a template copies it into the brand\'s video styles with its tags, and makes it the default when asked', async () => {
    const tables: Record<string, Row[]> = {}
    const svc = fake(tables) as never
    const used = await useTemplateForBrand(svc, 'ws1', { ref: 'template:framed_headline', tags: ['Business & markets', 'breaking'], makeDefault: true })
    if (!used.ok) throw new Error(used.error)
    const row = tables.brand_reel_styles.find((r) => r.id === used.styleId)!
    expect(row).toMatchObject({ client_workspace_id: 'ws1', origin: 'template', template_ref: 'template:framed_headline', status: 'confirmed', format: 'reel', name: 'Framed under a headline', topic_tags: ['Business & markets', 'Breaking'], is_kit_default: true })
    expect(await brandTemplateUse(svc, 'ws1')).toEqual({ 'template:framed_headline': [used.styleId] })
  })

  it('refuses a template that is not in the gallery, and a brand that is full', async () => {
    const svc = fake({ brand_reel_styles: Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, client_workspace_id: 'ws1', kit: {} })) }) as never
    expect(await useTemplateForBrand(svc, 'ws1', { ref: 'template:nope', tags: [], makeDefault: false })).toMatchObject({ ok: false, status: 404 })
    expect(await useTemplateForBrand(svc, 'ws1', { ref: 'template:full_title', tags: [], makeDefault: false })).toMatchObject({ ok: false, status: 409 })
  })
})

describe('gallery previews', () => {
  it('play a short title and end card, and are kept per template and look', () => {
    const kit = reelTemplatePreset('interview')!.kit
    expect(previewKit(kit).sequence).toMatchObject({ titleSeconds: 1.8, nameCardSeconds: 0, endCardSeconds: 1.5 })
    const look = { colors: { groundHex: '#ffffff', accentHex: '#c8462b', inkHex: '#111111' }, logoHash: null, brandName: 'T' }
    expect(previewPath('ws1', kit, look)).toBe(previewPath('ws1', kit, look))
    expect(previewPath('ws1', kit, look)).not.toBe(previewPath('ws1', kit, { ...look, brandName: 'U' }))
    expect(previewPath('ws1', kit, look)).toMatch(/^reel-template-previews\/ws1\/[0-9a-f]{32}\.mp4$/)
  })
})

describe('which kits are templates (ENG-1856)', () => {
  it('every ready-made template is; every older look is not', () => {
    for (const p of reelTemplatePresets()) expect(isTemplateKit(p.kit)).toBe(true)
    for (const id of ['evolving_reel', 'a47_reel', 'cream_editorial'] as const) expect(isTemplateKit(videoPreset(id))).toBe(false)
  })
})
