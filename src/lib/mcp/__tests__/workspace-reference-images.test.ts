/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { RehostError } from '@/lib/agent/read-image-url'
import { MY_BRAND_DESCRIPTION, myBrandEdits, runMyBrand } from '../my-brand'
import { ReferenceImageSaveError } from '@/lib/brand/workspace-look'
import { readOwnedLibraryPicture } from '../library-picture'
import { referenceSavedText, runWorkspaceBrand, type WorkspaceBrandDeps } from '../workspace-brand'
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
const LOOK = { name: 'Kettle & Co', hasSavedLook: true, colors: { background: '#ffffff', foreground: '#111111', accent: '#0b6e4f', surface: null }, fonts: { heading: null, body: null }, lookName: 'Warm kitchen', lookSetId: '99999999-9999-4999-8999-999999999999', tone: null }
const REFERENCES = {
  note: 'n',
  brandPhotos: [{ assetId: 'a1', title: 'Brand photo, added 2026-11-17', previewUrl: 'https://signed', usable: true }],
  brandPhotoCount: 1,
  fromWebsiteOrSocial: 30,
  chosenStyleSet: null,
  styleSets: [{ id: '99999999-9999-4999-8999-999999999999', name: 'Warm kitchen', slides: 6, chosen: false }],
}
const NEW_PHOTO = { id: 'asset-9', reused: false, placement: { kind: 'brand_photo' as const }, brandKitId: 'kit-1', usable: true, textDensity: 0.02 }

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
    saveReference: vi.fn(async () => NEW_PHOTO),
    saveColors: vi.fn(async (_s, _k, colors) => colors),
    findFont: vi.fn(async () => ({ id: 'font-1', family: 'Inter' })),
    saveFont: vi.fn(async () => ({ ok: true as const })),
    ...over,
  }
}

const add = (addReferenceImage: Record<string, unknown>) => ({ workspaceId: WS, addReferenceImage })

describe('my_brand reference photos (ENG-2173)', () => {
  it('a read lists the brand photos, the read pictures\' count and the style sets, after access is checked', async () => {
    const d = deps({}, 'allowlist')
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: WS }, d)
    expect(outcome.ok).toBe(true)
    const read = JSON.parse(outcome.text).referenceImages
    // The chosen style comes from the look read, which runs beside this one.
    expect(read).toEqual({ ...REFERENCES, chosenStyleSet: 'Warm kitchen', styleSets: [{ ...REFERENCES.styleSets[0], chosen: true }] })
    expect(d.readReferences).toHaveBeenCalledWith(service, WS)
    expect(vi.mocked(d.resolveActor!).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(d.readReferences!).mock.invocationCallOrder[0]!)
    // Started together with the look and logo reads, not after them.
    const started = [d.readLook, d.readLogo, d.readReferences].map((fn) => vi.mocked(fn!).mock.invocationCallOrder[0]!)
    expect(Math.max(...started) - Math.min(...started)).toBeLessThanOrEqual(2)
    // No bare numbers that could be mistaken for a pick_reference choice.
    expect(read.brandPhotos[0]).not.toHaveProperty('number')
    expect(read.brandPhotos[0].assetId).toBe('a1')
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

  it('a picture already in the brand says where it is, and never claims it was added', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ kind: 'brand_photo' }, 'already in Kettle & Co\'s brand photos'],
      [{ kind: 'read', source: 'website' }, 'already in Kettle & Co\'s brand as a picture read from its website'],
      [{ kind: 'read', source: 'instagram' }, 'read from its instagram page'],
      [{ kind: 'set', setName: 'Red Signal' }, 'already a slide in Kettle & Co\'s style set "Red Signal"'],
      [{ kind: 'logo' }, 'already Kettle & Co\'s logo, so it was not added as a brand photo'],
    ]
    for (const [placement, text] of cases) {
      const d = deps({ saveReference: vi.fn(async () => ({ ...NEW_PHOTO, reused: true, placement: placement as never })) })
      const reply = (await runWorkspaceBrand(service, USER, add({ referenceChoice: 1 }), d)).text
      expect(reply).toContain(text)
      expect(reply).not.toContain('Added a brand photo')
    }
  })

  it('writes a brand name ending in s as Runners\' (never Runners\'s)', () => {
    const reply = referenceSavedText('Calm Runners', { reused: true, placement: { kind: 'brand_photo' } as never, usable: true, textDensity: null })
    expect(reply).toContain("already in Calm Runners' brand photos")
    expect(reply).not.toContain("Runners's")
  })

  it('says when the photo was saved but switched off for too much text', async () => {
    const graded = deps({ saveReference: vi.fn(async () => ({ ...NEW_PHOTO, usable: false, textDensity: 0.42 })) })
    expect((await runWorkspaceBrand(service, USER, add({ referenceChoice: 1 }), graded)).text)
      .toContain('Saved the photo to Kettle & Co, but switched off: too much text (about 42% of the picture)')
  })
})

describe('ordering (ENG-2173 review)', () => {
  it('the photo is saved before the logo, colours and fonts; when it fails nothing else is written', async () => {
    const d = deps({ saveReference: vi.fn(async () => { throw new ReferenceImageSaveError('persist', 'db down') }), readPicture: vi.fn(async () => ({ buffer: PNG, mime: 'image/png', ext: 'png' })), storePicture: vi.fn(), saveLogo: vi.fn() })
    const outcome = await runWorkspaceBrand(service, USER, { ...add({ referenceChoice: 1 }), colors: { primary: '#000000' }, fonts: { heading: 'Inter' }, logoUrl: 'https://x.example/l.png' }, d)
    expect(outcome).toMatchObject({ ok: false, isError: true })
    expect(outcome.text).toContain('Nothing was changed')
    expect(d.saveColors).not.toHaveBeenCalled()
    expect(d.saveFont).not.toHaveBeenCalled()
    expect(d.storePicture).not.toHaveBeenCalled()
    expect(d.saveLogo).not.toHaveBeenCalled()
  })

  it('on success the photo is saved first, then the colours', async () => {
    const d = deps()
    await runWorkspaceBrand(service, USER, { ...add({ referenceChoice: 1 }), colors: { primary: '#000000' } }, d)
    expect(vi.mocked(d.saveReference!).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(d.saveColors!).mock.invocationCallOrder[0]!)
  })
})

describe('the my_brand description (ENG-2173 review)', () => {
  it('says referenceChoice is only a pick_reference number, never a brand photo', () => {
    expect(MY_BRAND_DESCRIPTION).toContain('referenceChoice is ONLY a number from the pick_reference list')
    expect(MY_BRAND_DESCRIPTION).toContain('never a brand photo from this tool')
    expect(MY_BRAND_DESCRIPTION).not.toMatch(/brand photos \(numbered/)
  })
})

describe('readOwnedLibraryPicture (ENG-2173)', () => {
  function library(row: unknown, file: Buffer | null = PNG) {
    const downloads: string[] = []
    const q: Record<string, unknown> = {}
    // The shared owned-image read: `.in('id', ids).eq('publisher_id', caller)`, answered as the database would.
    let publisher: unknown = null
    q.select = () => q
    q.in = () => q
    q.eq = (column: string, value: unknown) => { if (column === 'publisher_id') publisher = value; return q }
    q.then = (resolve: (v: unknown) => void) => resolve({ data: row && (row as { publisher_id?: unknown }).publisher_id === publisher ? [row] : [], error: null })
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

  it('another person\'s picture, or a deleted one, is not in this library; it is never read', async () => {
    for (const row of [
      { id: PHOTO, publisher_id: 'someone-else', status: 'completed', storage_path: 'someone-else/a.png', deleted_at: null },
      { id: PHOTO, publisher_id: USER, status: 'completed', storage_path: `${USER}/a.png`, deleted_at: '2026-11-01' },
      null,
    ]) {
      const { client, downloads } = library(row)
      await expect(readOwnedLibraryPicture(client, USER, PHOTO, 10_000)).resolves.toEqual({ ok: false, message: 'That file is not in this library.' })
      expect(downloads).toEqual([])
    }
  })

  it('an owned picture that is not finished, has no file, or sits outside the caller\'s folder is not ready', async () => {
    for (const row of [
      { id: PHOTO, publisher_id: USER, status: 'pending', storage_path: `${USER}/a.png`, deleted_at: null },
      { id: PHOTO, publisher_id: USER, status: 'completed', storage_path: null, deleted_at: null },
      { id: PHOTO, publisher_id: USER, status: 'completed', storage_path: 'someone-else/a.png', deleted_at: null },
    ]) {
      const { client, downloads } = library(row)
      await expect(readOwnedLibraryPicture(client, USER, PHOTO, 10_000)).resolves.toEqual({ ok: false, message: 'That file is not ready to use as a reference.' })
      expect(downloads).toEqual([])
    }
  })

  it('a picture over the cap is refused, with the cap in the words', async () => {
    const { client } = library({ id: PHOTO, publisher_id: USER, status: 'completed', storage_path: `${USER}/a.png`, deleted_at: null })
    await expect(readOwnedLibraryPicture(client, USER, PHOTO, 10)).resolves.toMatchObject({ ok: false, tooLarge: true })
    const big = library({ id: PHOTO, publisher_id: USER, status: 'completed', storage_path: `${USER}/a.png`, deleted_at: null }, Buffer.alloc(3 * 1024 * 1024))
    await expect(readOwnedLibraryPicture(big.client, USER, PHOTO, 2 * 1024 * 1024)).resolves.toMatchObject({ message: 'That picture is over 2 MB.' })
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
    const read = await readWorkspaceReferenceImages(client, WS)
    expect(read).toMatchObject({
      brandPhotos: [{ assetId: 'a1', title: 'Brand photo, added 2026-11-17', previewUrl: 'https://signed/ws/kit/a1.png', usable: false }],
      brandPhotoCount: 3,
      fromWebsiteOrSocial: 30,
      chosenStyleSet: null,
      styleSets: [],
    })
    expect(signed).toEqual([['brand-kit-assets', ['ws/kit/a1.png'], 3600]])
    expect(calls).toContainEqual(['brand_kit_assets', 'is', 'ingest_run_id', null])
    expect(calls).toContainEqual(['brand_kit_assets', 'is', 'brand_kit_reference_set_items', null])
    expect(calls).toContainEqual(['brand_kit_assets', 'order', 'created_at', { ascending: false }])
  })

  it('ENG-2177: lists each style set with its id (the caller marks the chosen one)', async () => {
    const CHOSEN = '77777777-7777-4777-8777-777777777777'
    const OTHER = '88888888-8888-4888-8888-888888888888'
    const set = (id: string, name: string) => ({ id, name, origin: 'manual', source_post_url: null, ingest_run_id: null, created_at: '2026-11-17T10:00:00Z', updated_at: '2026-11-17T10:00:00Z' })
    const item = (setId: string, position: number) => ({ set_id: setId, asset_id: `${setId}-${position}`, position, role: null, enabled: true, restored_from_grader: false })
    const from = (table: string) => {
      const ops: string[] = []
      const q: Record<string, unknown> = {}
      for (const name of ['select', 'eq', 'is', 'not', 'order', 'limit', 'neq', 'in']) {
        q[name] = () => { ops.push(name); return q }
      }
      q.then = (resolve: (v: unknown) => void) => {
        if (table === 'brand_kit_reference_sets') return resolve({ data: [set(CHOSEN, 'Scent portrait'), set(OTHER, 'Warm kitchen')], error: null })
        if (table === 'brand_kit_reference_set_items') return resolve({ data: [item(CHOSEN, 0), item(CHOSEN, 1), item(OTHER, 0)], error: null })
        resolve(ops.includes('not') ? { count: 0, error: null } : { data: [], count: 0, error: null })
      }
      return q
    }
    const client = { from, storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }) } } as unknown as SupabaseClient
    const read = await readWorkspaceReferenceImages(client, WS)
    expect(read.styleSets).toEqual([
      { id: CHOSEN, name: 'Scent portrait', slides: 2, chosen: false },
      { id: OTHER, name: 'Warm kitchen', slides: 1, chosen: false },
    ])
  })
})
