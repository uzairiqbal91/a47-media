/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { RehostError } from '@/lib/agent/read-image-url'
import { myBrandEdits, runMyBrand } from '../my-brand'
import { readOwnedLibraryPicture } from '../library-picture'
import { runWorkspaceBrand, type WorkspaceBrandDeps } from '../workspace-brand'
import {
  ONE_REFERENCE_SOURCE,
  readWorkspaceReferenceImages,
  type ReferencePictureDeps,
} from '../workspace-reference-images'

const USER = '11111111-1111-4111-8111-111111111111'
const WS = '22222222-2222-4222-8222-222222222222'
const PHOTO = '33333333-3333-4333-8333-333333333333'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.alloc(32)])
const service = {} as SupabaseClient
const WORKSPACE = { id: WS, name: 'Kettle & Co', onboarding_status: 'onboarded', brand_kit_id: 'kit-1', origin: 'mission_control' }
const LOOK = { name: 'Kettle & Co', hasSavedLook: true, colors: { background: '#ffffff', foreground: '#111111', accent: '#0b6e4f', surface: null }, fonts: { heading: null, body: null }, lookName: 'Warm kitchen', tone: null }
const REFERENCES = {
  note: 'n',
  brandPhotos: [{ number: 1, title: 'Brand photo 1, added 2026-11-17', previewUrl: 'https://signed', usable: true }],
  brandPhotoCount: 1,
  fromWebsiteOrSocial: 30,
  chosenStyleSet: 'Warm kitchen',
  styleSets: [{ name: 'Warm kitchen', slides: 6 }],
}

function pictureDeps(over: Partial<ReferencePictureDeps> = {}): ReferencePictureDeps {
  return {
    readPicture: vi.fn(async () => ({ buffer: PNG, mime: 'image/png', ext: 'png' })),
    pickLibrary: vi.fn(async () => ({ ok: true as const, id: PHOTO })),
    chatPhoto: vi.fn(async () => ({ ok: true as const, id: PHOTO })),
    readLibrary: vi.fn(async () => ({ ok: true as const, bytes: PNG })),
    ...over,
  }
}

function deps(over: Partial<WorkspaceBrandDeps> = {}, via: 'owner' | 'staff' | 'allowlist' = 'owner'): WorkspaceBrandDeps {
  return {
    resolveActor: vi.fn(async () => ({ ok: true, via, workspace: WORKSPACE })) as never,
    voiceVersions: vi.fn(async () => null),
    readLook: vi.fn(async () => LOOK),
    readLogo: vi.fn(async () => ({ uploaded: false, websiteLogoUrl: null })),
    readReferences: vi.fn(async () => REFERENCES),
    forbidExternal: vi.fn(async () => null),
    ensureKit: vi.fn(async (_s, _w, kit: string | null) => kit ?? 'kit-new'),
    referencePicture: pictureDeps(),
    saveReference: vi.fn(async () => ({ id: 'asset-9', reused: false, brandKitId: 'kit-1', usable: true, textDensity: 0.02 })),
    ...over,
  }
}

const add = (addReferenceImage: Record<string, unknown>) => ({ workspaceId: WS, addReferenceImage })

describe('my_brand reference photos (ENG-2173)', () => {
  it('a read lists the brand photos, the read pictures\' count and the style sets, after access is checked', async () => {
    const d = deps({}, 'allowlist')
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS }, d)
    expect(outcome.ok).toBe(true)
    expect(JSON.parse(outcome.text).referenceImages).toEqual(REFERENCES)
    expect(d.readReferences).toHaveBeenCalledWith(service, WS, 'Warm kitchen')
    expect(vi.mocked(d.resolveActor!).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(d.readReferences!).mock.invocationCallOrder[0]!)
    const denied = deps({ resolveActor: vi.fn(async () => ({ ok: false, reason: 'not_authorized' })) as never })
    await runWorkspaceBrand(service, USER, { workspaceId: WS }, denied)
    expect(denied.readReferences).not.toHaveBeenCalled()
  })

  it('adds from a link, a library number or a dropped photo, naming the brand', async () => {
    for (const source of [{ url: 'https://kettle.example/kitchen.png' }, { referenceChoice: 2 }, { photoToken: 'tok' }]) {
      const d = deps()
      const outcome = await runWorkspaceBrand(service, USER, add(source), d)
      expect(outcome).toMatchObject({ ok: true })
      expect(outcome.text).toContain('Added a brand photo to Kettle & Co')
      expect(d.saveReference).toHaveBeenCalledWith(service, expect.objectContaining({ workspaceId: WS, brandKitId: 'kit-1', bytes: PNG, mime: 'image/png', ext: 'png' }))
    }
    const choice = deps()
    await runWorkspaceBrand(service, USER, add({ referenceChoice: 2 }), choice)
    expect(choice.referencePicture!.pickLibrary).toHaveBeenCalledWith(USER, 2)
    expect(choice.referencePicture!.readLibrary).toHaveBeenCalledWith(service, USER, PHOTO, 10 * 1024 * 1024)
    const token = deps()
    await runWorkspaceBrand(service, USER, add({ photoToken: 'tok' }), token)
    expect(token.referencePicture!.chatPhoto).toHaveBeenCalledWith(USER, 'tok')
  })

  it('a link keeps only its lasting form as provenance', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
    const d = deps()
    await runWorkspaceBrand(service, USER, add({ url: 'https://proj.supabase.co/storage/v1/object/sign/A47/Graphic/r/p.png?token=a.b.c' }), d)
    expect(vi.mocked(d.saveReference!).mock.calls[0]![1].sourceUrl).toBe('https://proj.supabase.co/storage/v1/object/public/A47/Graphic/r/p.png')
    vi.unstubAllEnvs()
  })

  it('more than one source is refused before anything; none given is ignored (a read)', async () => {
    const many = deps()
    await expect(runWorkspaceBrand(service, USER, add({ url: 'https://x.example/a.png', referenceChoice: 1 }), many)).resolves.toEqual({ ok: false, text: ONE_REFERENCE_SOURCE })
    expect(many.saveReference).not.toHaveBeenCalled()
    const none = deps()
    const outcome = await runWorkspaceBrand(service, USER, add({ url: '  ' }), none)
    expect(outcome.ok).toBe(true)
    expect(none.saveReference).not.toHaveBeenCalled()
    expect(none.ensureKit).not.toHaveBeenCalled()
  })

  it('an allowlisted or external account is refused before the picture is read', async () => {
    const allowlist = deps({}, 'allowlist')
    expect((await runWorkspaceBrand(service, USER, add({ url: 'https://x.example/a.png' }), allowlist)).ok).toBe(false)
    const external = deps({ forbidExternal: vi.fn(async () => NextResponse.json({}, { status: 403 })) })
    expect((await runWorkspaceBrand(service, USER, add({ referenceChoice: 1 }), external)).ok).toBe(false)
    for (const d of [allowlist, external]) {
      expect(d.referencePicture!.readPicture).not.toHaveBeenCalled()
      expect(d.referencePicture!.pickLibrary).not.toHaveBeenCalled()
      expect(d.saveReference).not.toHaveBeenCalled()
    }
  })

  it('counts as a change, so a view-only connection gets READ_ONLY_BRAND_EDIT; without workspaceId it is refused', async () => {
    expect(myBrandEdits({ addReferenceImage: { referenceChoice: 1 } })).toBe(true)
    expect(myBrandEdits({ addReferenceImage: { url: ' ' } })).toBe(false)
    const outcome = await runMyBrand(service, USER, { addReferenceImage: { url: 'https://x.example/a.png' } })
    expect(outcome.ok).toBe(false)
    expect(outcome.text).toContain('Brand photos are added per brand')
  })

  it('a bad picture writes nothing: SVG or page, not a raster from the library, or too large', async () => {
    const cases: Array<[Partial<ReferencePictureDeps>, Record<string, unknown>, string]> = [
      [{ readPicture: vi.fn(async () => { throw new RehostError('not_an_image', 'x') }) }, { url: 'https://x.example/logo.svg' }, 'SVG and web pages are not accepted'],
      [{ readLibrary: vi.fn(async () => ({ ok: true as const, bytes: Buffer.from('<svg></svg>'.padEnd(40)) })) }, { referenceChoice: 1 }, 'not a PNG, JPEG, WebP or GIF'],
      [{ readLibrary: vi.fn(async () => ({ ok: false as const, message: 'That picture is over 10 MB.', tooLarge: true })) }, { photoToken: 'tok' }, 'over 10 MB'],
    ]
    for (const [pictures, source, text] of cases) {
      const d = deps({ referencePicture: pictureDeps(pictures) })
      const outcome = await runWorkspaceBrand(service, USER, { ...add(source), colors: { primary: '#000000' } }, d)
      expect(outcome.ok).toBe(false)
      expect(outcome.text).toContain(text)
      expect(d.ensureKit).not.toHaveBeenCalled()
      expect(d.saveReference).not.toHaveBeenCalled()
    }
  })

  it('says when the photo is already in the brand, or saved but switched off for too much text', async () => {
    const dupe = deps({ saveReference: vi.fn(async () => ({ id: 'a', reused: true, brandKitId: 'kit-1', usable: true, textDensity: 0 })) })
    expect((await runWorkspaceBrand(service, USER, add({ referenceChoice: 1 }), dupe)).text).toContain('already in Kettle & Co\'s brand photos')
    const graded = deps({ saveReference: vi.fn(async () => ({ id: 'a', reused: false, brandKitId: 'kit-1', usable: false, textDensity: 0.42 })) })
    expect((await runWorkspaceBrand(service, USER, add({ referenceChoice: 1 }), graded)).text)
      .toContain('Saved the photo to Kettle & Co, but switched off: too much text (about 42% of the picture)')
  })
})

describe('readOwnedLibraryPicture (ENG-2173)', () => {
  function library(row: unknown, file: Buffer | null = PNG) {
    const downloads: string[] = []
    const q: Record<string, unknown> = {}
    for (const name of ['select', 'eq']) q[name] = () => q
    q.maybeSingle = async () => ({ data: row, error: null })
    return {
      client: {
        from: () => q,
        storage: { from: (bucket: string) => ({ download: async (path: string) => { downloads.push(`${bucket}/${path}`); return file ? { data: new Blob([new Uint8Array(file)]), error: null } : { data: null, error: { message: 'x' } } } }) },
      } as unknown as SupabaseClient,
      downloads,
    }
  }

  it('reads the caller\'s own finished picture from their folder, server-side', async () => {
    const { client, downloads } = library({ id: PHOTO, publisher_id: USER, status: 'completed', storage_path: `${USER}/a.png`, deleted_at: null })
    await expect(readOwnedLibraryPicture(client, USER, PHOTO, 10_000)).resolves.toMatchObject({ ok: true })
    expect(downloads).toEqual([`ai-generated-images/${USER}/a.png`])
  })

  it('another person\'s picture, a file outside the caller\'s folder, or a deleted one is refused unread', async () => {
    for (const row of [
      { id: PHOTO, publisher_id: 'someone-else', status: 'completed', storage_path: 'someone-else/a.png', deleted_at: null },
      { id: PHOTO, publisher_id: USER, status: 'completed', storage_path: 'someone-else/a.png', deleted_at: null },
      { id: PHOTO, publisher_id: USER, status: 'completed', storage_path: `${USER}/a.png`, deleted_at: '2026-11-01' },
      null,
    ]) {
      const { client, downloads } = library(row)
      await expect(readOwnedLibraryPicture(client, USER, PHOTO, 10_000)).resolves.toMatchObject({ ok: false })
      expect(downloads).toEqual([])
    }
  })

  it('a picture over the cap is refused', async () => {
    const { client } = library({ id: PHOTO, publisher_id: USER, status: 'completed', storage_path: `${USER}/a.png`, deleted_at: null })
    await expect(readOwnedLibraryPicture(client, USER, PHOTO, 10)).resolves.toMatchObject({ ok: false, tooLarge: true })
  })
})

describe('readWorkspaceReferenceImages (ENG-2173)', () => {
  beforeEach(() => vi.restoreAllMocks())

  it('lists single brand photos newest first with an hour\'s preview, and counts the rest', async () => {
    const calls: unknown[][] = []
    const answers: Record<string, unknown> = {
      uploads: { data: [{ id: 'a1', storage_path: 'ws/kit/a1.png', is_usable: false, created_at: '2026-11-17T10:00:00Z' }], count: 3, error: null },
      scraped: { count: 30, error: null },
      sets: { data: [], error: null },
    }
    const from = (table: string) => {
      const ops: unknown[][] = []
      const q: Record<string, unknown> = {}
      for (const name of ['select', 'eq', 'is', 'not', 'order', 'limit', 'neq', 'in']) {
        q[name] = (...args: unknown[]) => { ops.push([name, ...args]); calls.push([table, name, ...args]); return q }
      }
      q.then = (resolve: (v: unknown) => void) => {
        if (table === 'brand_kit_reference_sets') return resolve(answers.sets)
        resolve(ops.some(([n]) => n === 'not') ? answers.scraped : answers.uploads)
      }
      return q
    }
    const signed: Array<[string, unknown, unknown]> = []
    const client = {
      from,
      storage: { from: (bucket: string) => ({ createSignedUrls: async (paths: string[], seconds: number) => { signed.push([bucket, paths, seconds]); return { data: paths.map((path) => ({ path, signedUrl: `https://signed/${path}` })), error: null } } }) },
    } as unknown as SupabaseClient
    const read = await readWorkspaceReferenceImages(client, WS, 'Warm kitchen')
    expect(read).toMatchObject({
      brandPhotos: [{ number: 1, title: 'Brand photo 1, added 2026-11-17', previewUrl: 'https://signed/ws/kit/a1.png', usable: false }],
      brandPhotoCount: 3,
      fromWebsiteOrSocial: 30,
      chosenStyleSet: 'Warm kitchen',
      styleSets: [],
    })
    expect(signed).toEqual([['brand-kit-assets', ['ws/kit/a1.png'], 3600]])
    expect(calls).toContainEqual(['brand_kit_assets', 'is', 'ingest_run_id', null])
    expect(calls).toContainEqual(['brand_kit_assets', 'is', 'brand_kit_reference_set_items', null])
    expect(calls).toContainEqual(['brand_kit_assets', 'order', 'created_at', { ascending: false }])
  })
})
