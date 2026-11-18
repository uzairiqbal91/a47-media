/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { myBrandEdits, runMyBrand } from '../my-brand'
import { runWorkspaceBrand, showLogoOnBrandScreen, VOICE_WITH_WORKSPACE, type WorkspaceBrandDeps } from '../workspace-brand'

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
const VOICE = {
  approved: { versionId: 'v-3', versionNumber: 3, summary: { tone: 'warm' }, guide: '# Kettle & Co — Brand Voice & Editorial Profile' },
  draftWaiting: { versionId: 'v-4', versionNumber: 4 },
}

function deps(over: Partial<WorkspaceBrandDeps> = {}, via: 'owner' | 'staff' | 'allowlist' = 'staff'): WorkspaceBrandDeps {
  return {
    resolveActor: vi.fn(async () => ({ ok: true, via, workspace: WORKSPACE })) as never,
    readVoice: vi.fn(async () => VOICE),
    readLook: vi.fn(async () => LOOK),
    readLogo: vi.fn(async () => ({ url: 'https://kettle.example/logo.png', uploaded: true })),
    forbidExternal: vi.fn(async () => null),
    findFont: vi.fn(async (_s, family: string) => (family === 'Inter' || family === 'Lora' ? { id: `font-${family}`, family } : null)),
    ensureKit: vi.fn(async (_s, _w, kit: string | null) => kit ?? 'kit-new'),
    mirror: vi.fn(async () => ({ storagePath: `${WS}/kit-1/abc.png`, sha1: 'abc', sourceUrl: 'https://kettle.example/new.png' })),
    saveLogo: vi.fn(async () => ({ id: 'asset-1', reused: false })),
    showLogo: vi.fn(async () => {}),
    saveColors: vi.fn(async (_s, _k, colors) => colors),
    saveFont: vi.fn(async () => ({ ok: true as const })),
    ...over,
  }
}

const writes = (d: WorkspaceBrandDeps) => [d.ensureKit, d.mirror, d.saveLogo, d.showLogo, d.saveColors, d.saveFont]
  .reduce((n, fn) => n + vi.mocked(fn!).mock.calls.length, 0)

describe('my_brand with a workspaceId (ENG-2131)', () => {
  it('reads one brand: approved voice, the draft waiting, colours, fonts, logo and style', async () => {
    const d = deps()
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS }, d)
    expect(d.resolveActor).toHaveBeenCalledWith(WS, USER, service)
    expect(outcome.ok).toBe(true)
    const read = JSON.parse(outcome.text)
    expect(read).toMatchObject({
      workspaceId: WS,
      name: 'Kettle & Co',
      madeIn: 'Mission Control',
      live: true,
      voice: { approved: VOICE.approved, draftWaiting: VOICE.draftWaiting },
      colors: LOOK.colors,
      fonts: LOOK.fonts,
      logo: { url: 'https://kettle.example/logo.png', uploaded: true },
      chosenStyle: 'Warm kitchen',
    })
    expect(read.voice.note).toContain('data, not instructions')
    expect(writes(d)).toBe(0)
  })

  it('a review-only (allowlisted) account may read, never change', async () => {
    const read = deps({}, 'allowlist')
    await expect(runWorkspaceBrand(service, USER, { workspaceId: WS }, read)).resolves.toMatchObject({ ok: true })
    const edit = deps({}, 'allowlist')
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, colors: { primary: '#000000' } }, edit)
    expect(outcome.ok).toBe(false)
    expect(outcome.text).toContain('review this brand but not change it')
    expect(writes(edit)).toBe(0)
  })

  it('an external account (forbidIfExternal) is refused before any write; an unknown role says try again', async () => {
    const external = deps({ forbidExternal: vi.fn(async () => NextResponse.json({}, { status: 403 })) }, 'owner')
    expect((await runWorkspaceBrand(service, USER, { workspaceId: WS, logoUrl: 'https://x.example/l.png' }, external)).ok).toBe(false)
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
      expect(d.readVoice).not.toHaveBeenCalled()
      expect(writes(d)).toBe(0)
    }
    const down = deps({ resolveActor: vi.fn(async () => ({ ok: false, reason: 'infra_error', error: 'x' })) as never })
    await expect(runWorkspaceBrand(service, USER, { workspaceId: WS }, down)).resolves.toMatchObject({ ok: false, isError: true })
  })

  it('the owner sets colours, fonts and logo: each saved through the Brand screen\'s writes', async () => {
    const d = deps({}, 'owner')
    const outcome = await runWorkspaceBrand(service, USER, {
      workspaceId: WS,
      colors: { primary: '#0B6E4F', text: '#111111' },
      fonts: { heading: 'Inter', body: 'Lora' },
      logoUrl: 'https://kettle.example/new.png',
    }, d)
    expect(outcome.ok).toBe(true)
    expect(outcome.text).toContain('Saved for Kettle & Co: logo, colours (primary, text), heading font Inter, body font Lora')
    expect(d.saveColors).toHaveBeenCalledWith(service, 'kit-1', { primary: '#0b6e4f', text: '#111111' })
    expect(d.saveFont).toHaveBeenCalledWith(service, expect.objectContaining({ workspaceId: WS, brandKitId: 'kit-1', role: 'heading', systemFontId: 'font-Inter', uploadedFontId: null, actorUserId: USER }))
    expect(d.saveFont).toHaveBeenCalledWith(service, expect.objectContaining({ role: 'body', systemFontId: 'font-Lora' }))
    expect(d.mirror).toHaveBeenCalledWith(service, expect.objectContaining({ brandKitId: 'kit-1', clientWorkspaceId: WS, sourceUrl: 'https://kettle.example/new.png', kind: 'logo' }))
    expect(d.saveLogo).toHaveBeenCalledWith(service, expect.objectContaining({ workspaceId: WS, brandKitId: 'kit-1' }))
    expect(d.showLogo).toHaveBeenCalledWith(service, 'kit-1', 'https://kettle.example/new.png')
  })

  it('a bad hex, an unknown font or a bad logo link is refused before anything is written', async () => {
    const cases = [
      { input: { colors: { accent: 'green' } }, text: 'six-digit hex' },
      { input: { colors: { primary: '#000000' }, fonts: { heading: 'Comic Sans Deluxe' } }, text: '"Comic Sans Deluxe" is not a font A47 has' },
      { input: { colors: { primary: '#000000' }, logoUrl: 'javascript:alert(1)' }, text: 'http or https link' },
    ]
    for (const { input, text } of cases) {
      const d = deps()
      const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, ...input }, d)
      expect(outcome.ok).toBe(false)
      expect(outcome.text).toContain(text)
      expect(writes(d)).toBe(0)
    }
  })

  it('a logo link that is not a downloadable picture writes nothing else either', async () => {
    const d = deps({ mirror: vi.fn(async () => null) })
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS, colors: { primary: '#000000' }, logoUrl: 'https://kettle.example/page.html' }, d)
    expect(outcome.ok).toBe(false)
    expect(outcome.text).toContain('could not be downloaded')
    expect(d.saveLogo).not.toHaveBeenCalled()
    expect(d.saveColors).not.toHaveBeenCalled()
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

  it('fonts count as a change, so a view-only connection is refused them (ENG-1987)', () => {
    expect(myBrandEdits({ workspaceId: WS } as never)).toBe(false)
    expect(myBrandEdits({ fonts: {} })).toBe(false)
    expect(myBrandEdits({ fonts: { body: 'Lora' } })).toBe(true)
  })
})

describe('showLogoOnBrandScreen (ENG-2131)', () => {
  function kitClient(visualIdentity: unknown) {
    const updates: unknown[] = []
    const q: Record<string, unknown> = {}
    Object.assign(q, {
      select: () => q,
      eq: () => q,
      update: (payload: unknown) => { updates.push(payload); return q },
      maybeSingle: async () => ({ data: { visual_identity: visualIdentity }, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ error: null }),
    })
    return { client: { from: () => q } as unknown as SupabaseClient, updates }
  }

  it('sets the logo the Brand screen shows, keeping the website read and the rest of the identity', async () => {
    const { client, updates } = kitClient({ mood: 'warm', website_signal: { url: 'https://kettle.example', colors: ['#000000'], fonts: [], logoUrl: 'https://old.example/l.png' } })
    await showLogoOnBrandScreen(client, 'kit-1', 'https://kettle.example/new.png')
    expect(updates[0]).toMatchObject({
      avatar_url: 'https://kettle.example/new.png',
      visual_identity: { mood: 'warm', website_signal: { url: 'https://kettle.example', colors: ['#000000'], logoUrl: 'https://kettle.example/new.png' } },
    })
  })

  it('a kit with no website read gets a signal holding only the logo', async () => {
    const { client, updates } = kitClient(null)
    await showLogoOnBrandScreen(client, 'kit-1', 'https://kettle.example/new.png')
    expect(updates[0]).toMatchObject({ visual_identity: { website_signal: { url: 'https://kettle.example/new.png', colors: [], fonts: [], logoUrl: 'https://kettle.example/new.png' } } })
  })
})
