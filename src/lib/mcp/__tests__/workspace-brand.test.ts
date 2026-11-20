/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { RehostError } from '@/lib/agent/read-image-url'
import { ReferenceSetError } from '@/lib/brand/reference-sets'
import { myBrandEdits, runMyBrand } from '../my-brand'
import { NOTHING_TO_CHANGE, runWorkspaceBrand, VOICE_WITH_WORKSPACE, type WorkspaceBrandDeps } from '../workspace-brand'

const USER = '11111111-1111-4111-8111-111111111111'
const WS = '22222222-2222-4222-8222-222222222222'
const service = {} as SupabaseClient

const WORKSPACE = { id: WS, name: 'Kettle & Co', onboarding_status: 'onboarded', brand_kit_id: 'kit-1', origin: 'mission_control' }
const LOOK = {
  name: 'Kettle & Co',
  hasSavedLook: true,
  colors: { background: '#ffffff', foreground: '#111111', accent: '#0b6e4f', surface: null },
  fonts: { heading: 'Inter', body: null },
  lookName: 'Warm kitchen',
  lookSetId: '66666666-6666-4666-8666-666666666666',
  savedColors: { primary: '#2b2118', accent: '#c9a66b', text: '#2b2118' },
  tone: null,
}
const GUIDE = '# Kettle & Co — Brand Voice & Editorial Profile\n' + 'A long guide. '.repeat(200)
const VERSIONS = {
  lensId: 'lens-1',
  approved: { versionId: 'v-3', versionNumber: 3, jsonPayload: { card_summary: { tone: 'warm' }, master_lens_md: GUIDE } },
  current: { versionId: 'v-4', versionNumber: 4, jsonPayload: {} },
}
const CLONE = '33333333-3333-4333-8333-333333333333'
const SAVED_REEL = '44444444-4444-4444-8444-444444444444'
const NARRATOR = {
  current: { kind: 'house' as const },
  stock: [
    { slug: 'cherry', name: 'Cherry', gender: 'female', audioOnly: false },
    { slug: 'ilmu-aina', name: 'Aina', gender: 'female', audioOnly: true },
  ],
  clones: [{ id: CLONE, name: 'Founder voice' }],
}
const REEL = {
  current: { id: 'evolving_reel', name: 'Evolving AI reel', house: true },
  choices: [
    { id: 'evolving_reel', name: 'Evolving AI reel', kind: 'ready-made' as const },
    { id: 'a47_reel', name: 'A47 News reel', kind: 'ready-made' as const },
    { id: SAVED_REEL, name: 'Kitchen reel', kind: 'saved' as const },
  ],
}
const SCENT = '55555555-5555-4555-8555-555555555555'
const KITCHEN = '66666666-6666-4666-8666-666666666666'
const slide = (assetId: string, role: 'cover' | 'closing' | null = null) => ({ assetId, role, enabled: true })
const SETS = [
  { id: SCENT, name: 'Scent portrait', origin: 'manual', items: [slide('a1', 'cover'), slide('a2'), slide('a3', 'closing')] },
  { id: KITCHEN, name: 'Warm kitchen', origin: 'manual', items: [slide('b1'), slide('b2')] },
]
const SIGNED = 'https://proj.supabase.co/storage/v1/object/sign/A47/Graphic/run-1/logo.png?token=a.b.c'

function deps(over: Partial<WorkspaceBrandDeps> = {}, via: 'owner' | 'staff' | 'allowlist' = 'staff'): WorkspaceBrandDeps {
  return {
    resolveActor: vi.fn(async () => ({ ok: true, via, workspace: WORKSPACE })) as never,
    voiceVersions: vi.fn(async () => VERSIONS),
    readLook: vi.fn(async () => LOOK),
    readLogo: vi.fn(async () => ({ uploaded: true, websiteLogoUrl: 'https://kettle.example/logo.png' })),
    forbidExternal: vi.fn(async () => null),
    findFont: vi.fn(async (_s, family: string) => (family === 'Inter' || family === 'Lora' ? { id: `font-${family}`, family } : null)),
    readPicture: vi.fn(async () => ({ buffer: Buffer.from('png'), mime: 'image/png', ext: 'png' })),
    ensureKit: vi.fn(async (_s, _w, kit: string | null) => kit ?? 'kit-new'),
    storePicture: vi.fn(async () => ({ storagePath: `${WS}/kit-1/abc.png`, sha1: 'abc', sourceUrl: 'https://kettle.example/new.png' })),
    saveLogo: vi.fn(async () => ({ id: 'asset-1', reused: false })),
    saveColors: vi.fn(async (_s, _k, colors) => colors),
    saveFont: vi.fn(async () => ({ ok: true as const })),
    readNarrator: vi.fn(async () => NARRATOR),
    saveNarrator: vi.fn(async () => {}),
    readReel: vi.fn(async () => REEL),
    setReelDefault: vi.fn(async () => ({ ok: true as const })),
    clearReelDefault: vi.fn(async () => ({ ok: true as const })),
    listStyleSets: vi.fn(async () => SETS) as never,
    loadStyleSet: vi.fn(async (_s, _w, id: string) => SETS.find((set) => set.id === id) ?? null) as never,
    readUsable: vi.fn(async (_s, _w, ids: string[]) => new Map(ids.map((id) => [id, true]))) as never,
    chooseStyle: vi.fn(async () => ({ selection: { missingRoles: [] }, switchedOffNow: [] }) as never),
    analyseStyle: vi.fn(),
    readAdMusic: vi.fn(async () => null),
    saveAdMusic: vi.fn(async () => {}),
    ...over,
  }
}

const writes = (d: WorkspaceBrandDeps) => [d.ensureKit, d.storePicture, d.saveLogo, d.saveColors, d.saveFont, d.saveNarrator, d.setReelDefault, d.clearReelDefault, d.chooseStyle, d.saveAdMusic]
  .reduce((n, fn) => n + vi.mocked(fn!).mock.calls.length, 0)

describe('my_brand with a workspaceId (ENG-2131)', () => {
  it('reads one brand: voice summary and versions (no whole guide), colours, fonts, logo and style', async () => {
    const d = deps()
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS }, d)
    expect(d.resolveActor).toHaveBeenCalledWith(WS, USER, service)
    expect(d.voiceVersions).toHaveBeenCalledTimes(1)
    expect(outcome.ok).toBe(true)
    const read = JSON.parse(outcome.text)
    expect(read).toMatchObject({
      workspaceId: WS,
      madeIn: 'Mission Control',
      live: true,
      voice: { approved: { versionId: 'v-3', versionNumber: 3, summary: { tone: 'warm' } }, draftWaiting: { versionId: 'v-4', versionNumber: 4, summary: null } },
      colors: LOOK.colors,
      fonts: LOOK.fonts,
      logo: { uploaded: true, websiteLogoUrl: 'https://kettle.example/logo.png' },
      chosenStyle: 'Warm kitchen',
    })
    expect(read.voice.approved.guide).toBeUndefined()
    expect(outcome.text).not.toContain('A long guide.')
    expect(writes(d)).toBe(0)
  })

  it('the whole voice guide only when asked', async () => {
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, includeVoiceGuide: true }, deps())
    expect(JSON.parse(outcome.text).voice.approved.guide).toBe(GUIDE)
  })

  it('a review-only (allowlisted) account may read, never change', async () => {
    await expect(runWorkspaceBrand(service, USER, { workspaceId: WS }, deps({}, 'allowlist'))).resolves.toMatchObject({ ok: true })
    const edit = deps({}, 'allowlist')
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, colors: { primary: '#000000' } }, edit)
    expect(outcome.ok).toBe(false)
    expect(outcome.text).toContain('review this brand but not change it')
    expect(writes(edit)).toBe(0)
  })

  it('an external account (forbidIfExternal) is refused before any read or write; an unknown role says try again', async () => {
    const external = deps({ forbidExternal: vi.fn(async () => NextResponse.json({}, { status: 403 })) }, 'owner')
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, logoUrl: 'https://x.example/l.png' }, external)).ok).toBe(false)
    expect(external.readPicture).not.toHaveBeenCalled()
    expect(writes(external)).toBe(0)
    const unknown = deps({ forbidExternal: vi.fn(async () => NextResponse.json({}, { status: 503 })) }, 'owner')
    await expect(runWorkspaceBrand(service, USER, { workspaceId: WS, logoUrl: 'https://x.example/l.png' }, unknown)).resolves.toMatchObject({ ok: false, isError: true })
    expect(writes(unknown)).toBe(0)
  })

  it('a workspace the caller cannot reach is refused, read or write; a failed check says try again', async () => {
    for (const input of [{ workspaceId: WS }, { workspaceId: WS, colors: { accent: '#123456' } }]) {
      const d = deps({ resolveActor: vi.fn(async () => ({ ok: false, reason: 'not_authorized' })) as never })
      const outcome = await runWorkspaceBrand(service, USER, input, d)
      expect(outcome).toMatchObject({ ok: false })
      expect(outcome.text).toContain('not a brand you can open')
      expect(d.voiceVersions).not.toHaveBeenCalled()
      expect(writes(d)).toBe(0)
    }
    const down = deps({ resolveActor: vi.fn(async () => ({ ok: false, reason: 'infra_error', error: 'x' })) as never })
    await expect(runWorkspaceBrand(service, USER, { workspaceId: WS }, down)).resolves.toMatchObject({ ok: false, isError: true })
  })

  it('the owner sets colours, fonts and logo; the reply is what changed and the look, never the guide', async () => {
    const d = deps({}, 'owner')
    const outcome = await runWorkspaceBrand(service, USER, {
      workspaceId: WS,
      colors: { primary: ' #0B6E4F ', text: '#111111' },
      fonts: { heading: 'Inter', body: 'Lora' },
      logoUrl: 'https://kettle.example/new.png',
    }, d)
    expect(outcome.ok).toBe(true)
    expect(outcome.text).toContain('Saved for Kettle & Co: logo, colours (primary, text), heading font Inter, body font Lora')
    expect(outcome.text).not.toContain('A long guide.')
    expect(d.voiceVersions).not.toHaveBeenCalled()
    expect(d.saveColors).toHaveBeenCalledWith(service, 'kit-1', { primary: '#0b6e4f', text: '#111111' })
    expect(d.saveFont).toHaveBeenCalledWith(service, expect.objectContaining({ workspaceId: WS, brandKitId: 'kit-1', role: 'heading', systemFontId: 'font-Inter', uploadedFontId: null, actorUserId: USER }))
    expect(d.saveFont).toHaveBeenCalledWith(service, expect.objectContaining({ role: 'body', systemFontId: 'font-Lora' }))
    expect(d.readPicture).toHaveBeenCalledWith(service, 'https://kettle.example/new.png', USER)
    expect(d.storePicture).toHaveBeenCalledWith(service, expect.objectContaining({ workspaceId: WS, brandKitId: 'kit-1', mime: 'image/png', ext: 'png', sourceUrl: 'https://kettle.example/new.png' }))
    expect(d.saveLogo).toHaveBeenCalledWith(service, expect.objectContaining({ workspaceId: WS, brandKitId: 'kit-1' }))
  })

  it('a signed link of ours is read as given (for that person), and only its lasting form is stored', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
    const d = deps({}, 'owner')
    await runWorkspaceBrand(service, USER, { workspaceId: WS, logoUrl: SIGNED }, d)
    expect(d.readPicture).toHaveBeenCalledWith(service, SIGNED, USER)
    const stored = vi.mocked(d.storePicture!).mock.calls[0]![1]
    expect(stored.sourceUrl).toBe('https://proj.supabase.co/storage/v1/object/public/A47/Graphic/run-1/logo.png')
    vi.unstubAllEnvs()
  })

  // ENG-2203: an unknown font no longer stops the rest of a call (workspace-brand-fonts.test.ts); a call
  // with only an unknown font still changes nothing.
  it('a bad hex, a call with only an unknown font, or a bad logo link is refused before anything is read or written', async () => {
    const cases = [
      { input: { colors: { accent: 'green' }, logoUrl: 'https://kettle.example/new.png' }, text: 'six-digit hex' },
      { input: { fonts: { heading: 'Comic Sans Deluxe' } }, text: '"Comic Sans Deluxe" is not a font A47 has' },
      { input: { colors: { primary: '#000000' }, logoUrl: 'javascript:alert(1)' }, text: 'http or https link' },
    ]
    for (const { input, text } of cases) {
      const d = deps()
      const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, ...input }, d)
      expect(outcome.ok).toBe(false)
      expect(outcome.text).toContain(text)
      expect(d.readPicture).not.toHaveBeenCalled()
      expect(writes(d)).toBe(0)
    }
  })

  it('an SVG, a web page or a picture the person may not see is refused, and nothing is written (no kit either)', async () => {
    for (const [code, text] of [['not_an_image', 'SVG and web pages are not accepted'], ['not_allowed', 'cannot open'], ['fetch_failed', 'could not be downloaded']] as const) {
      const d = deps({ readPicture: vi.fn(async () => { throw new RehostError(code, 'x') }) })
      const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, colors: { primary: '#000000' }, logoUrl: 'https://kettle.example/logo.svg' }, d)
      expect(outcome.ok).toBe(false)
      expect(outcome.text).toContain(text)
      expect(writes(d)).toBe(0)
    }
  })

  it('blank colours and fonts change nothing: no kit made, nothing written, said plainly', async () => {
    const d = deps({ resolveActor: vi.fn(async () => ({ ok: true, via: 'owner', workspace: { ...WORKSPACE, brand_kit_id: null } })) as never }, 'owner')
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, colors: { primary: '  ', accent: '' }, fonts: { heading: ' ' } }, d)
    expect(outcome).toEqual({ ok: true, text: NOTHING_TO_CHANGE })
    expect(writes(d)).toBe(0)
    expect(d.forbidExternal).not.toHaveBeenCalled()
  })

  it('a later write failing after the logo is saved surfaces as an error (not "nothing changed")', async () => {
    const d = deps({ saveColors: vi.fn(async () => { throw new Error('db down') }) }, 'owner')
    await expect(runWorkspaceBrand(service, USER, { workspaceId: WS, colors: { primary: '#000000' }, logoUrl: 'https://kettle.example/new.png' }, d)).rejects.toThrow('db down')
  })

  it('voice with a workspaceId is refused with a pointer to set_up_brand_voice', async () => {
    const d = deps()
    await expect(runWorkspaceBrand(service, USER, { workspaceId: WS, voice: 'Calm.' }, d)).resolves.toEqual({ ok: false, text: VOICE_WITH_WORKSPACE })
    expect(d.resolveActor).not.toHaveBeenCalled()
  })

  it('runMyBrand routes a workspaceId here; fonts without one are refused', async () => {
    const d = deps()
    await expect(runMyBrand(service, USER, { workspaceId: WS }, { workspaceBrand: d })).resolves.toMatchObject({ ok: true })
    expect(d.resolveActor).toHaveBeenCalled()
    const noWorkspace = await runMyBrand(service, USER, { fonts: { heading: 'Inter' } })
    expect(noWorkspace.ok).toBe(false)
    expect(noWorkspace.text).toContain('Fonts are set per brand')
  })

  it('fonts count as a change, blank values do not (view-only connections, ENG-1987)', () => {
    expect(myBrandEdits({ workspaceId: WS } as never)).toBe(false)
    expect(myBrandEdits({ fonts: {} })).toBe(false)
    expect(myBrandEdits({ fonts: { body: '  ' }, colors: { primary: '' } })).toBe(false)
    expect(myBrandEdits({ fonts: { body: 'Lora' } })).toBe(true)
  })
})

describe('ad music (ENG-2227)', () => {
  it('a read shows the saved line, or none, with how it is used', async () => {
    const saved = JSON.parse((await runWorkspaceBrand(service, USER, { workspaceId: WS }, deps({ readAdMusic: vi.fn(async () => 'warm acoustic guitar') }))).text)
    expect(saved.adMusic).toMatchObject({ current: 'warm acoustic guitar' })
    const none = JSON.parse((await runWorkspaceBrand(service, USER, { workspaceId: WS }, deps())).text)
    expect(none.adMusic.current).toBeNull()
    expect(none.adMusic.note).toContain('brand voice')
    expect(none.howToChange).toContain('adMusic')
  })

  it('the owner saves a line on the brand kit, cleaned; "none" clears it', async () => {
    const owner = deps({}, 'owner')
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, adMusic: '"Bouncy" pizzicato strings and marimba.' }, owner)
    expect(outcome).toMatchObject({ ok: true })
    expect(outcome.text).toContain('ad music (bouncy pizzicato strings and marimba)')
    expect(owner.saveAdMusic).toHaveBeenCalledWith(service, 'kit-1', 'bouncy pizzicato strings and marimba')
    const clear = deps({}, 'owner')
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, adMusic: 'None' }, clear)).text).toContain('ad music cleared')
    expect(clear.saveAdMusic).toHaveBeenCalledWith(service, 'kit-1', null)
  })

  it('a line that is too long, a review-only account, or a blank line writes nothing', async () => {
    const long = deps()
    const refused = await runWorkspaceBrand(service, USER, { workspaceId: WS, adMusic: 'a'.repeat(201) }, long)
    expect(refused).toMatchObject({ ok: false })
    expect(refused.text).toContain('Nothing was changed')
    expect(writes(long)).toBe(0)
    // Only quotes and @ (nothing left once cleaned) is refused, not saved as a clear.
    const empty = deps({}, 'owner')
    const emptied = await runWorkspaceBrand(service, USER, { workspaceId: WS, adMusic: '@@ ""' }, empty)
    expect(emptied).toMatchObject({ ok: false })
    expect(emptied.text).toContain('Nothing was changed')
    expect(empty.saveAdMusic).not.toHaveBeenCalled()
    const review = deps({}, 'allowlist')
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, adMusic: 'calm pad' }, review)).ok).toBe(false)
    expect(writes(review)).toBe(0)
    const blank = deps()
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, adMusic: '  ' }, blank)).text).toBe(NOTHING_TO_CHANGE)
    expect(writes(blank)).toBe(0)
  })

  it('counts as a change (view-only connections), and needs a workspaceId', async () => {
    expect(myBrandEdits({ adMusic: 'calm pad' })).toBe(true)
    const outcome = await runMyBrand(service, USER, { adMusic: 'calm pad' })
    expect(outcome).toMatchObject({ ok: false })
    expect(outcome.text).toContain('workspaceId and adMusic')
  })
})

describe('narrator and reel look (ENG-2187)', () => {
  it('a read shows the narrator and the reel look, each with its choices', async () => {
    const read = JSON.parse((await runWorkspaceBrand(service, USER, { workspaceId: WS }, deps())).text)
    expect(read.narrator).toMatchObject({ current: { kind: 'house' }, choices: { stock: NARRATOR.stock, clones: NARRATOR.clones } })
    expect(read.reelLook).toEqual(REEL)
    expect(read.howToChange).toContain('reelLook')
  })

  it('a failed narrator or reel read leaves it out, not the brand', async () => {
    const d = deps({ readNarrator: vi.fn(async () => { throw new Error('down') }), readReel: vi.fn(async () => { throw new Error('down') }) })
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS }, d)
    expect(outcome.ok).toBe(true)
    const read = JSON.parse(outcome.text)
    expect(read.narrator).toBeUndefined()
    expect(read.reelLook).toBeUndefined()
  })

  it('sets a stock narrator, a cloned voice, or back to the house narrator', async () => {
    const stock = deps()
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, narrator: 'cherry' }, stock)).text).toContain('narrator Cherry')
    expect(stock.saveNarrator).toHaveBeenCalledWith(service, { brandKitId: 'kit-1', choice: { kind: 'stock', slug: 'cherry' } })

    const clone = deps()
    await runWorkspaceBrand(service, USER, { workspaceId: WS, narrator: CLONE }, clone)
    expect(clone.saveNarrator).toHaveBeenCalledWith(service, { brandKitId: 'kit-1', choice: { kind: 'clone', id: CLONE } })

    const house = deps()
    await runWorkspaceBrand(service, USER, { workspaceId: WS, narrator: 'House' }, house)
    expect(house.saveNarrator).toHaveBeenCalledWith(service, { brandKitId: 'kit-1', choice: { kind: 'house' } })
  })

  it('an audio-only voice says videos keep the house narrator', async () => {
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, narrator: 'ilmu-aina' }, deps())
    expect(outcome.text).toContain('audio pieces only')
  })

  it('a narrator that is not one of the choices writes nothing', async () => {
    for (const narrator of ['someone-else', '55555555-5555-4555-8555-555555555555']) {
      const d = deps()
      const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, narrator }, d)
      expect(outcome).toMatchObject({ ok: false })
      expect(outcome.text).toContain('Nothing was changed')
      expect(writes(d)).toBe(0)
    }
  })

  it('a failed read of the choices says try again (not "not a choice"), and writes nothing', async () => {
    const down = deps({ readNarrator: vi.fn(async () => { throw new Error('timeout') }) })
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, narrator: CLONE }, down)
    expect(outcome).toMatchObject({ ok: false, isError: true })
    expect(outcome.text).toContain('Try again')
    expect(writes(down)).toBe(0)
  })

  it('sets a ready-made or saved reel look through the Styles screen\'s default, or back to the house look', async () => {
    const preset = deps()
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, reelLook: 'a47_reel' }, preset)).text).toContain('reel look A47 News reel')
    expect(preset.setReelDefault).toHaveBeenCalledWith(service, WS, { presetId: 'a47_reel' })

    const saved = deps()
    await runWorkspaceBrand(service, USER, { workspaceId: WS, reelLook: SAVED_REEL }, saved)
    expect(saved.setReelDefault).toHaveBeenCalledWith(service, WS, { styleId: SAVED_REEL })

    const house = deps()
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, reelLook: 'house' }, house)).text).toContain('house look')
    expect(house.clearReelDefault).toHaveBeenCalledWith(service, WS, 'reel')
  })

  it('a reel look that is not a choice (a carousel look, another brand\'s) is refused before any write', async () => {
    const d = deps()
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, reelLook: 'cream_editorial' }, d)
    expect(outcome.ok).toBe(false)
    expect(writes(d)).toBe(0)
  })

  it('a failed default change says what was saved before it', async () => {
    const d = deps({ setReelDefault: vi.fn(async () => ({ ok: false as const, status: 503, error: 'The default could not be changed. Try again.' })) })
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, narrator: 'cherry', reelLook: 'a47_reel' }, d)
    expect(outcome).toMatchObject({ ok: false, isError: true })
    expect(outcome.text).toContain('Saved before that: narrator Cherry')
  })

  it('a review-only account cannot change them; blank values change nothing', async () => {
    const review = deps({}, 'allowlist')
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, narrator: 'cherry' }, review)).ok).toBe(false)
    expect(writes(review)).toBe(0)
    const blank = deps()
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, narrator: ' ', reelLook: '' }, blank)).text).toBe(NOTHING_TO_CHANGE)
    expect(writes(blank)).toBe(0)
  })

  it('count as changes (view-only connections), and need a workspaceId', async () => {
    expect(myBrandEdits({ narrator: 'cherry' })).toBe(true)
    expect(myBrandEdits({ reelLook: 'house' })).toBe(true)
    const outcome = await runMyBrand(service, USER, { narrator: 'cherry' })
    expect(outcome).toMatchObject({ ok: false })
    expect(outcome.text).toContain('set per brand')
  })
})

describe('a waiting voice draft can be read (ENG-2189)', () => {
  it('shows the waiting draft\'s summary, and its whole guide with includeVoiceGuide', async () => {
    const draft = { versionId: 'v-4', versionNumber: 4, jsonPayload: { card_summary: { tone: 'quiet' }, master_lens_md: '## Voice\nQuiet.' } }
    const d = deps({ voiceVersions: vi.fn(async () => ({ ...VERSIONS, current: draft })) })
    const plain = JSON.parse((await runWorkspaceBrand(service, USER, { workspaceId: WS }, d)).text)
    expect(plain.voice.draftWaiting).toEqual({ versionId: 'v-4', versionNumber: 4, summary: { tone: 'quiet' } })
    const full = JSON.parse((await runWorkspaceBrand(service, USER, { workspaceId: WS, includeVoiceGuide: true }, d)).text)
    expect(full.voice.draftWaiting.guide).toContain('Quiet.')
  })
})

describe('carousel style (ENG-2177)', () => {
  it('the owner or staff choose a style set by id (any case) or name; its layout read starts after the reply', async () => {
    for (const via of ['owner', 'staff'] as const) {
      const d = deps({}, via)
      const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, carouselStyle: SCENT.toUpperCase() }, d)
      expect(outcome.ok).toBe(true)
      expect(outcome.text).toContain('Saved for Kettle & Co: carousel style Scent portrait. New pieces use it.')
      expect(d.chooseStyle).toHaveBeenCalledWith(service, WS, SCENT)
      expect(d.analyseStyle).toHaveBeenCalledWith(service, WS)
    }
    const byName = deps()
    await runWorkspaceBrand(service, USER, { workspaceId: WS, carouselStyle: ' scent PORTRAIT ' }, byName)
    expect(byName.chooseStyle).toHaveBeenCalledWith(service, WS, SCENT)
  })

  it('a review-only account cannot choose one', async () => {
    const review = deps({}, 'allowlist')
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, carouselStyle: SCENT }, review)).ok).toBe(false)
    expect(writes(review)).toBe(0)
  })

  it('an unknown set (or a video look), a one-off look and a shared name are refused before any write', async () => {
    const unknown = deps()
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, carouselStyle: SAVED_REEL }, unknown)).text).toContain('reelLook')
    expect(writes(unknown)).toBe(0)
    const oneOff = deps({ loadStyleSet: vi.fn(async () => ({ ...SETS[0], origin: 'chat_reference' })) as never })
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, carouselStyle: SCENT }, oneOff)).text).toContain('not one of this brand')
    expect(writes(oneOff)).toBe(0)
    const twins = deps({ listStyleSets: vi.fn(async () => [...SETS, { ...SETS[0], id: CLONE, name: 'Scent Portrait' }]) as never })
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, carouselStyle: 'Scent portrait' }, twins)).text).toContain('Pass the id')
    expect(writes(twins)).toBe(0)
  })

  it('a set with every slide switched off is refused before any write, even the photo and colours in the same call', async () => {
    const d = deps({ readUsable: vi.fn(async (_s, _w, ids: string[]) => new Map(ids.map((id) => [id, false]))) as never })
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, carouselStyle: SCENT, colors: { accent: '#000000' } }, d)
    expect(outcome).toMatchObject({ ok: false })
    expect(outcome.text).toContain('Every slide in that style set is switched off')
    expect(outcome.text).toContain('Nothing was changed.')
    expect(outcome.text).not.toContain('..')
    expect(writes(d)).toBe(0)
  })

  it('a refusal at the write (the set changed in between) says why in the chat\'s words, and writes nothing after it', async () => {
    const d = deps({ chooseStyle: vi.fn(async () => { throw new ReferenceSetError('This set has no slide that can be a style — switch at least one on', 400) }) })
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, carouselStyle: SCENT, colors: { accent: '#000000' } }, d)
    expect(outcome.text).toContain('Every slide in that style set is switched off')
    expect(d.saveColors).not.toHaveBeenCalled()
    expect(d.analyseStyle).not.toHaveBeenCalled()
    const down = deps({ chooseStyle: vi.fn(async () => { throw new Error('db down') }) })
    expect(await runWorkspaceBrand(service, USER, { workspaceId: WS, carouselStyle: SCENT }, down)).toMatchObject({ ok: false, isError: true })
  })

  it('passes on the Brand screen\'s warnings: no Cover or Ending slide, and a slide switched off as it was chosen', async () => {
    const d = deps({ chooseStyle: vi.fn(async () => ({ selection: { missingRoles: ['cover', 'closing'] }, switchedOffNow: ['a2'] }) as never) })
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, carouselStyle: KITCHEN }, d)
    expect(outcome.text).toContain('That set has no Cover or Ending slide')
    expect(outcome.text).toContain('One slide was switched off just as it was chosen')
  })

  it('a read marks the chosen set from the same read as its name', async () => {
    const d = deps({ readReferences: vi.fn(async () => ({
      note: '', brandPhotos: [], brandPhotoCount: 0, fromWebsiteOrSocial: 0, chosenStyleSet: null,
      styleSets: [{ id: SCENT, name: 'Scent portrait', slides: 3, chosen: false }, { id: KITCHEN, name: 'Warm kitchen', slides: 2, chosen: false }],
    })) })
    const read = JSON.parse((await runWorkspaceBrand(service, USER, { workspaceId: WS }, d)).text)
    expect(read.referenceImages.chosenStyleSet).toBe('Warm kitchen')
    expect(read.referenceImages.styleSets.map((set: { chosen: boolean }) => set.chosen)).toEqual([false, true])
  })

  it('blank changes nothing, and it needs a workspaceId', async () => {
    const blank = deps()
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, carouselStyle: '  ' }, blank)).text).toBe(NOTHING_TO_CHANGE)
    expect(writes(blank)).toBe(0)
    expect(myBrandEdits({ carouselStyle: SCENT })).toBe(true)
    const outcome = await runMyBrand(service, USER, { carouselStyle: SCENT })
    expect(outcome).toMatchObject({ ok: false })
    expect(outcome.text).toContain('chosen per brand')
  })
})

describe('saved colour roles (ENG-2192)', () => {
  it('a read shows all five saved roles (null when not saved) beside the painted colours, with how they map', async () => {
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS }, deps())
    const read = JSON.parse(outcome.text)
    expect(read.savedColors).toEqual({ primary: '#2b2118', secondary: null, accent: '#c9a66b', background: null, text: '#2b2118' })
    expect(read.colors).toEqual(LOOK.colors)
    expect(read.colorNote).toContain('Primary is used as the accent only when no accent is saved')
    expect(read.colorNote).toContain('no slot for a sixth colour')
  })

  it('a save reply lists every role given and shows the saved roles, so nothing reads as merged', async () => {
    const d = deps({}, 'owner')
    const outcome = await runWorkspaceBrand(service, USER, {
      workspaceId: WS,
      colors: { primary: '#2B2118', accent: '#C9A66B', background: '#F5EFE6', text: '#2B2118' },
    }, d)
    expect(outcome.text).toContain('colours (primary, accent, background, text)')
    const look = JSON.parse(outcome.text.split('\n').at(-1)!)
    expect(look.savedColors.primary).toBe('#2b2118')
    expect(look.savedColors.text).toBe('#2b2118')
  })

  it('a brand with no saved roles shows every role as not saved', async () => {
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS }, deps({ readLook: vi.fn(async () => ({ ...LOOK, savedColors: null })) }))
    expect(JSON.parse(outcome.text).savedColors).toEqual({ primary: null, secondary: null, accent: null, background: null, text: null })
  })
})
