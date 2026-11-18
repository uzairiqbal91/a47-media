/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { RehostError } from '@/lib/agent/read-image-url'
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
  tone: null,
}
const GUIDE = '# Kettle & Co — Brand Voice & Editorial Profile\n' + 'A long guide. '.repeat(200)
const VERSIONS = {
  lensId: 'lens-1',
  approved: { versionId: 'v-3', versionNumber: 3, jsonPayload: { card_summary: { tone: 'warm' }, master_lens_md: GUIDE } },
  current: { versionId: 'v-4', versionNumber: 4, jsonPayload: {} },
}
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
    ...over,
  }
}

const writes = (d: WorkspaceBrandDeps) => [d.ensureKit, d.storePicture, d.saveLogo, d.saveColors, d.saveFont]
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
      voice: { approved: { versionId: 'v-3', versionNumber: 3, summary: { tone: 'warm' } }, draftWaiting: { versionId: 'v-4', versionNumber: 4 } },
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

  it('a bad hex, an unknown font or a bad logo link is refused before anything is read or written', async () => {
    const cases = [
      { input: { colors: { accent: 'green' }, logoUrl: 'https://kettle.example/new.png' }, text: 'six-digit hex' },
      { input: { logoUrl: 'https://kettle.example/new.png', fonts: { heading: 'Comic Sans Deluxe' } }, text: '"Comic Sans Deluxe" is not a font A47 has' },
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
