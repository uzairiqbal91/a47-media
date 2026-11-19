/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { closestCatalogFamily } from '@/lib/brand/workspace-look'
import { SYSTEM_FONT_SEED_FAMILIES } from '@/lib/brand/system-font-manifest'
import { readAccentFont, runWorkspaceBrand, type WorkspaceBrandDeps } from '../workspace-brand'

/**
 * ENG-2147: an accent font from chat, the brand book's fonts in A47's list, and a font A47 does not
 * have answered with the closest one it has.
 */
const USER = '11111111-1111-4111-8111-111111111111'
const WS = '22222222-2222-4222-8222-222222222222'
const service = {} as SupabaseClient
const WORKSPACE = { id: WS, name: 'Low Light', onboarding_status: 'onboarded', brand_kit_id: 'kit-1', origin: 'chat' }
const LOOK = { name: 'Low Light', hasSavedLook: true, colors: {}, fonts: { heading: 'Baskervville', body: 'Work Sans' }, lookName: null, lookSetId: null, savedColors: {}, tone: null }

function deps(over: Partial<WorkspaceBrandDeps> = {}): WorkspaceBrandDeps {
  return {
    resolveActor: vi.fn(async () => ({ ok: true, via: 'owner', workspace: WORKSPACE })) as never,
    forbidExternal: vi.fn(async () => null),
    readLook: vi.fn(async () => LOOK) as never,
    readLogo: vi.fn(async () => ({ uploaded: false, websiteLogoUrl: null })),
    readAccent: vi.fn(async () => 'Work Sans'),
    ensureKit: vi.fn(async () => 'kit-1'),
    findFont: vi.fn(async (_s, family: string) => (['Baskervville', 'Work Sans'].includes(family) ? { id: `font-${family}`, family } : null)),
    saveFont: vi.fn(async () => ({ ok: true as const })),
    closestFont: vi.fn(async () => ({ closest: 'Libre Baskerville', families: ['Inter', 'Libre Baskerville'] })),
    ...over,
  }
}

describe('my_brand fonts (ENG-2147)', () => {
  it('sets an accent font like the other two, at its own weight', async () => {
    const d = deps()
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, fonts: { accent: 'Work Sans' } }, d)
    expect(outcome.ok).toBe(true)
    expect(outcome.text).toContain('accent font Work Sans')
    expect(d.findFont).toHaveBeenCalledWith(service, 'Work Sans', 700)
    expect(d.saveFont).toHaveBeenCalledWith(service, expect.objectContaining({ role: 'accent', systemFontId: 'font-Work Sans' }))
  })

  it('shows the accent font in the brand read and after a change', async () => {
    const read = JSON.parse((await runWorkspaceBrand(service, USER, { workspaceId: WS }, deps({ voiceVersions: vi.fn(async () => null) }))).text)
    expect(read.fonts).toEqual({ heading: 'Baskervville', body: 'Work Sans', accent: 'Work Sans' })
  })

  it('reports every unknown font in one reply', async () => {
    const d = deps({ closestFont: vi.fn(async (_s, family: string) => ({ closest: family === 'Baskerville Display PT' ? 'Libre Baskerville' : null, families: ['Inter', 'Libre Baskerville'] })) })
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, fonts: { heading: 'Baskerville Display PT', accent: 'Brandon Grotesque' } }, d)
    expect(outcome.text).toBe('"Baskerville Display PT" is not a font A47 has. The closest it has is Libre Baskerville: name it to use it, or upload it on the brand\'s Brand screen. "Brandon Grotesque" is not a font A47 has. A47 has: Inter, Libre Baskerville. Nothing was changed.')
    expect(d.saveFont).not.toHaveBeenCalled()
  })

  it('names the closest font A47 has, or lists them, and changes nothing', async () => {
    const d = deps()
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, fonts: { heading: 'Baskerville Display PT' } }, d)
    expect(outcome).toEqual({ ok: false, text: expect.stringMatching(/^"Baskerville Display PT" is not a font A47 has\. The closest it has is Libre Baskerville: name it to use it, or upload it on the brand's Brand screen\. Nothing was changed\.$/) })
    expect(d.saveFont).not.toHaveBeenCalled()
    const none = deps({ closestFont: vi.fn(async () => ({ closest: null, families: ['Inter', 'Oswald'] })) })
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, fonts: { body: 'Zzz' } }, none)).text).toBe('"Zzz" is not a font A47 has. A47 has: Inter, Oswald. Nothing was changed.')
  })
})

describe('closestCatalogFamily (ENG-2147)', () => {
  const CATEGORY: Record<string, string> = { Inter: 'sans', 'Libre Baskerville': 'serif', 'Open Sans': 'sans', Oswald: 'condensed_sans', Roboto: 'sans', 'Source Serif 4': 'serif' }
  const catalog = (names: string[]) => ({
    from: () => ({ select: () => ({ eq: () => ({ limit: async () => ({ data: names.map((family_name) => ({ family_name, category: CATEGORY[family_name] })), error: null }) }) }) }),
  }) as unknown as SupabaseClient

  it('finds a near name and skips a far one', async () => {
    const families = ['Inter', 'Libre Baskerville', 'Open Sans', 'Oswald', 'Inter']
    expect(await closestCatalogFamily(catalog(families), 'Baskervville')).toEqual({ closest: 'Libre Baskerville', families: ['Inter', 'Libre Baskerville', 'Open Sans', 'Oswald'] })
    expect((await closestCatalogFamily(catalog(families), 'Comic Neue')).closest).toBeNull()
  })

  it('never crosses types on a shared word (review)', async () => {
    const families = ['Roboto', 'Source Serif 4', 'Open Sans']
    expect((await closestCatalogFamily(catalog(families), 'Source Sans Pro')).closest).not.toBe('Source Serif 4')
    expect((await closestCatalogFamily(catalog(families), 'Roboto Slab')).closest).not.toBe('Roboto')
  })
})

describe('readAccentFont (ENG-2147)', () => {
  function db(selection: unknown, font: unknown) {
    const reads: Array<{ table: string; filters: Array<[string, unknown]> }> = []
    const client = {
      from: (table: string) => {
        const filters: Array<[string, unknown]> = []
        reads.push({ table, filters })
        const chain: Record<string, unknown> = {}
        chain.select = () => chain
        chain.eq = (col: string, val: unknown) => { filters.push([col, val]); return chain }
        chain.maybeSingle = async () => ({ data: table === 'brand_kit_font_selections' ? selection : font, error: null })
        return chain
      },
    } as unknown as SupabaseClient
    return { client, reads }
  }

  it("reads this kit's accent, only an active catalogue face or an active upload of this brand", async () => {
    const catalogued = db({ system_font_id: 'cat-1', uploaded_font_id: null }, { family_name: 'Work Sans' })
    expect(await readAccentFont(catalogued.client, WS, 'kit-1')).toBe('Work Sans')
    expect(catalogued.reads).toEqual([
      { table: 'brand_kit_font_selections', filters: [['client_workspace_id', WS], ['brand_kit_id', 'kit-1'], ['role', 'accent']] },
      { table: 'system_font_catalog', filters: [['id', 'cat-1'], ['status', 'active']] },
    ])
    const uploaded = db({ system_font_id: null, uploaded_font_id: 'up-1' }, { family_name: 'Brand Grotesk' })
    expect(await readAccentFont(uploaded.client, WS, 'kit-1')).toBe('Brand Grotesk')
    expect(uploaded.reads[1]).toEqual({ table: 'brand_kit_fonts', filters: [['id', 'up-1'], ['client_workspace_id', WS], ['status', 'active']] })
    expect(await readAccentFont(db({ system_font_id: 'cat-1' }, null).client, WS, 'kit-1')).toBeNull()
    expect(await readAccentFont(db(null, null).client, WS, null)).toBeNull()
  })
})

describe('the font list (ENG-2147)', () => {
  it("includes the brand book's Baskervville and Work Sans", () => {
    const families = SYSTEM_FONT_SEED_FAMILIES.map((font) => font.family)
    expect(families).toEqual(expect.arrayContaining(['Baskervville', 'Work Sans']))
  })
})

describe('my_brand fileVideos (ENG-2136)', () => {
  const VIDEO = '44444444-4444-4444-8444-444444444444'

  it('moves videos on their own call, as the owner', async () => {
    const fileVideos = vi.fn(async () => ({ ok: true, text: 'Moved 1 video into Low Light.' }))
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, fileVideos: [VIDEO] }, deps({ fileVideos }))
    expect(outcome.text).toBe('Moved 1 video into Low Light.')
    expect(fileVideos).toHaveBeenCalledWith(service, { userId: USER, workspace: WORKSPACE, ids: [VIDEO] })
  })

  it('refuses moving videos with another change, or from a review-only account', async () => {
    const fileVideos = vi.fn()
    const mixed = await runWorkspaceBrand(service, USER, { workspaceId: WS, fileVideos: [VIDEO], fonts: { body: 'Work Sans' } }, deps({ fileVideos }))
    expect(mixed.text).toMatch(/^Move videos in their own call/)
    const reviewer = deps({ fileVideos, resolveActor: vi.fn(async () => ({ ok: true, via: 'allowlist', workspace: WORKSPACE })) as never })
    const refused = await runWorkspaceBrand(service, USER, { workspaceId: WS, fileVideos: [VIDEO] }, reviewer)
    expect(refused.ok).toBe(false)
    expect(fileVideos).not.toHaveBeenCalled()
  })
})

describe('ENG-2203 — Fish\'s brand kit fonts, and a refused font alone', () => {
  it('the font list has all six kit fonts', () => {
    const families = SYSTEM_FONT_SEED_FAMILIES.map((font) => font.family)
    expect(families).toEqual(expect.arrayContaining(['Bodoni Moda', 'Libre Franklin', 'Bitter', 'Overpass', 'Outfit', 'Nunito']))
  })

  it('saves the rest of the call and names the refused font', async () => {
    const saveColors = vi.fn(async () => undefined)
    const d = deps({ saveColors: saveColors as never, voiceVersions: vi.fn(async () => null) })
    const outcome = await runWorkspaceBrand(service, USER, {
      workspaceId: WS,
      fonts: { heading: 'Baskerville Display PT', body: 'Work Sans' },
      colors: { accent: '#C8553D' },
    }, d)
    expect(outcome.ok).toBe(true)
    expect(saveColors).toHaveBeenCalledTimes(1)
    expect(d.saveFont).toHaveBeenCalledWith(service, expect.objectContaining({ role: 'body', systemFontId: 'font-Work Sans' }))
    expect(d.saveFont).toHaveBeenCalledTimes(1)
    expect(outcome.text).toContain('Saved for Low Light: colours (accent), body font Work Sans.')
    expect(outcome.text).toContain('Not saved: "Baskerville Display PT" is not a font A47 has. The closest it has is Libre Baskerville')
    expect(outcome.text).not.toContain('Nothing was changed')
  })

  it('a call with only unknown fonts still changes nothing', async () => {
    const d = deps()
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, fonts: { heading: 'Brandon Grotesque' } }, d)
    expect(outcome.ok).toBe(false)
    expect(outcome.text).toMatch(/Nothing was changed\.$/)
    expect(d.saveFont).not.toHaveBeenCalled()
  })
})

describe('ENG-2203 review', () => {
  it('a later refusal still names the font A47 does not have', async () => {
    const d = deps()
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, fonts: { heading: 'Brandon Grotesque' }, logoUrl: 'javascript:alert(1)' }, d)
    expect(outcome.ok).toBe(false)
    expect(outcome.text).toContain('http or https link')
    expect(outcome.text).toContain('Not saved: "Brandon Grotesque" is not a font A47 has.')
  })

  it('a variable family\'s upright face wins over its italic at the same weight', async () => {
    const { chooseExactFontRow } = await import('@/lib/brand/workspace-font')
    const row = (style: string) => ({ family_name: 'Bodoni Moda', family_key: 'bodonimoda', storage_path: `${style}.ttf`, mime_type: 'font/ttf', font_weight: 400, font_style: style })
    expect(chooseExactFontRow([row('italic'), row('normal')], 'Bodoni Moda', 700)?.font_style).toBe('normal')
    expect(chooseExactFontRow([row('normal'), row('italic')], 'Bodoni Moda', 400)?.font_style).toBe('normal')
  })
})
