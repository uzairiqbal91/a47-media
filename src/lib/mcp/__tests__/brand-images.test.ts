/**
 * @vitest-environment node
 *
 * ENG-2202: chat pictures for a brand — start_image's brand choice (the video chooser's rules), saving
 * the brand on the picture after the start, my_brand fileImages, and the photo card carrying the brand.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { chooseImageBrand, fileImagesUnderBrand, saveImagesUnderBrand } from '@/lib/mcp/brand-images'
import { videoBrandLockedText, type BrandVideoDeps } from '@/lib/mcp/brand-videos'
import { startImageForBrand } from '@/lib/mcp/start-brand-image'
import { continueDroppedPhoto } from '@/lib/mcp/chat-photo-continue'
import { generateArgs } from '@/lib/mcp/gallery/upload/picker-plan'
import { runMyBrand } from '@/lib/mcp/my-brand'
import { runWorkspaceBrand, type WorkspaceBrandDeps } from '@/lib/mcp/workspace-brand'
import { AD_WORKSPACE_REFUSAL, type AdBrandWorkspace } from '@/lib/mcp/ad-brand-workspace'
import type { BrandPick } from '@/lib/mcp/pick-brand'

vi.mock('@/lib/mcp/start-media', () => ({ startImage: vi.fn() }))

const USER = '11111111-1111-4111-8111-111111111111'
const BRAND = '22222222-2222-4222-8222-222222222222'
const OTHER = '33333333-3333-4333-8333-333333333333'
const IMAGE = '44444444-4444-4444-8444-444444444444'
const IMAGE_2 = '55555555-5555-4555-8555-555555555555'
const service = {} as SupabaseClient

function deps(over: { choose?: AdBrandWorkspace; pick?: BrandPick } = {}) {
  const choose = vi.fn(async () => over.choose ?? { ok: true as const, workspaceId: BRAND, name: 'Everflask' })
  const pick = vi.fn(async () => over.pick ?? { kind: 'own' as const })
  return { choose, pick } as unknown as Required<Pick<BrandVideoDeps, 'choose' | 'pick'>> & {
    choose: ReturnType<typeof vi.fn>
    pick: ReturnType<typeof vi.fn>
  }
}

describe('chooseImageBrand', () => {
  it('uses a named brand the caller may use, by the video rules', async () => {
    const d = deps()
    expect(await chooseImageBrand(service, USER, { workspaceId: BRAND }, d)).toEqual({ ok: true, workspaceId: BRAND, name: 'Everflask' })
    expect(d.choose).toHaveBeenCalledWith(service, USER, BRAND)
  })

  it('refuses a named workspace the caller may not use', async () => {
    const d = deps({ choose: { ok: false, text: AD_WORKSPACE_REFUSAL, isError: false, reason: 'refused' } })
    expect(await chooseImageBrand(service, USER, { workspaceId: OTHER }, d)).toEqual({ ok: false, text: AD_WORKSPACE_REFUSAL, isError: false })
  })

  it('refuses a locked brand in picture words', async () => {
    const d = deps({ choose: { ok: false, text: 'x', isError: false, reason: 'locked', name: 'Everflask' } })
    expect(await chooseImageBrand(service, USER, { workspaceId: BRAND }, d))
      .toEqual({ ok: false, text: videoBrandLockedText('Everflask', 'pictures'), isError: false })
  })

  it('with none named: the only brand is used, several ask with the library option for a picture', async () => {
    expect(await chooseImageBrand(service, USER, {}, deps({ pick: { kind: 'brand', workspaceId: BRAND, name: 'Everflask' } })))
      .toEqual({ ok: true, workspaceId: BRAND, name: 'Everflask' })
    const asked = await chooseImageBrand(service, USER, {}, deps({ pick: { kind: 'ask', text: 'Which brand is this for?', several: true } }))
    expect(asked).toMatchObject({ ok: false, isError: false })
    expect(asked.ok ? '' : asked.text).toContain('For a picture that is not for a brand, call again with library: true.')
  })

  it('an only brand that is not set up keeps the picture in the library and says so', async () => {
    const d = deps({
      pick: { kind: 'brand', workspaceId: BRAND, name: 'Everflask' },
      choose: { ok: false, text: 'x', isError: false, reason: 'locked', name: 'Everflask' },
    })
    expect(await chooseImageBrand(service, USER, {}, d)).toEqual({
      ok: true, workspaceId: null, name: null, note: 'Everflask is not set up yet, so this picture stays in your library.',
    })
  })
})

describe('startImageForBrand', () => {
  const started = {
    text: 'Started. This used $0.04.',
    item: { id: IMAGE, type: 'image' as const, status: 'completed', title: 'p' },
    startedIds: [IMAGE],
  }

  it('asks which brand before any start, so nothing is charged', async () => {
    const start = vi.fn()
    const save = vi.fn()
    const result = await startImageForBrand(service, USER, { prompt: 'A bottle' }, {
      ...deps({ pick: { kind: 'ask', text: 'Which brand is this for?', several: true } }), start, save,
    })
    expect(start).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    expect(result.error).toBeUndefined()
    expect(result.text).toContain('Which brand')
  })

  it('a refused or locked brand starts nothing', async () => {
    for (const choose of [
      { ok: false, text: AD_WORKSPACE_REFUSAL, isError: false, reason: 'refused' },
      { ok: false, text: 'x', isError: false, reason: 'locked', name: 'Everflask' },
    ] as AdBrandWorkspace[]) {
      const start = vi.fn()
      await startImageForBrand(service, USER, { prompt: 'A bottle', workspaceId: OTHER }, { ...deps({ choose }), start })
      expect(start).not.toHaveBeenCalled()
    }
  })

  it('starts without the brand fields, saves every picture under the brand and names it', async () => {
    const start = vi.fn(async () => ({ ...started, startedIds: [IMAGE, IMAGE_2] }))
    const save = vi.fn(async () => [IMAGE, IMAGE_2])
    const openPieces = vi.fn(async () => undefined)
    const result = await startImageForBrand(service, USER, { prompt: 'A bottle', count: 2, workspaceId: BRAND }, { ...deps(), start, save, openPieces })
    expect(start).toHaveBeenCalledWith(USER, { prompt: 'A bottle', count: 2 })
    expect(save).toHaveBeenCalledWith(service, { publisherId: USER, workspaceId: BRAND, ids: [IMAGE, IMAGE_2] })
    // Each saved picture's post is opened, so it can be posted from the Ads page and with post_it.
    expect(openPieces).toHaveBeenCalledWith(service, BRAND, [IMAGE, IMAGE_2])
    expect(result.text).toMatch(/^Brand: Everflask\. They show on Everflask's Ads page, where they can be posted\.\nStarted\./)
    expect(result.item).toEqual(started.item)
  })

  it('the only brand is used when none is named', async () => {
    const save = vi.fn(async () => [IMAGE])
    const result = await startImageForBrand(service, USER, { prompt: 'A bottle' }, {
      ...deps({ pick: { kind: 'brand', workspaceId: BRAND, name: 'Everflask' } }), start: vi.fn(async () => started), save, openPieces: vi.fn(async () => undefined),
    })
    expect(save).toHaveBeenCalledWith(service, { publisherId: USER, workspaceId: BRAND, ids: [IMAGE] })
    expect(result.text).toMatch(/^Brand: Everflask\. It shows/)
  })

  it('a picture for the library is made exactly as before', async () => {
    const save = vi.fn()
    const start = vi.fn(async () => started)
    expect(await startImageForBrand(service, USER, { prompt: 'A bottle', library: true }, { ...deps(), start, save })).toEqual(started)
    expect(save).not.toHaveBeenCalled()
  })

  it('a failed start or a failed picture files nothing', async () => {
    const save = vi.fn()
    await startImageForBrand(service, USER, { prompt: 'A bottle', workspaceId: BRAND }, { ...deps(), start: vi.fn(async () => ({ text: 'No usage left.', error: true })), save })
    await startImageForBrand(service, USER, { prompt: 'A bottle', workspaceId: BRAND }, {
      ...deps(), start: vi.fn(async () => ({ ...started, item: { ...started.item, status: 'failed' } })), save,
    })
    expect(save).not.toHaveBeenCalled()
  })

  it('a replayed picture already in another brand stays there; a save that failed is reported, not an error', async () => {
    const openPieces = vi.fn()
    const elsewhere = await startImageForBrand(service, USER, { prompt: 'A bottle', workspaceId: BRAND }, { ...deps(), start: vi.fn(async () => started), save: vi.fn(async () => []), openPieces })
    expect(openPieces).not.toHaveBeenCalled()
    expect(elsewhere.text).toMatch(/^This picture is already filed under another brand/)
    const failed = await startImageForBrand(service, USER, { prompt: 'A bottle', workspaceId: BRAND }, {
      ...deps(), start: vi.fn(async () => started), save: vi.fn(async () => { throw new Error('boom') }),
    })
    expect(failed.error).toBeUndefined()
    expect(failed.text).toContain('could not be filed under it just now')
  })
})

describe('saveImagesUnderBrand', () => {
  it('writes only the caller\'s own pictures that are in no other brand', async () => {
    const calls: Array<[string, unknown[]]> = []
    const query: Record<string, unknown> = {}
    for (const name of ['update', 'eq', 'in', 'or']) query[name] = (...args: unknown[]) => { calls.push([name, args]); return query }
    query.select = async () => ({ data: [{ id: IMAGE }], error: null })
    const client = { from: vi.fn(() => query) } as unknown as SupabaseClient
    expect(await saveImagesUnderBrand(client, { publisherId: USER, workspaceId: BRAND, ids: [IMAGE] })).toEqual([IMAGE])
    expect(client.from).toHaveBeenCalledWith('ai_image_generations')
    expect(calls).toEqual([
      ['update', [{ client_workspace_id: BRAND }]],
      ['eq', ['publisher_id', USER]],
      ['in', ['id', [IMAGE]]],
      ['or', [`client_workspace_id.is.null,client_workspace_id.eq.${BRAND}`]],
    ])
  })

  it('refuses a workspace id that is not a uuid before writing', async () => {
    const client = { from: vi.fn() } as unknown as SupabaseClient
    await expect(saveImagesUnderBrand(client, { publisherId: USER, workspaceId: 'x,client_workspace_id.neq.null', ids: [IMAGE] })).rejects.toThrow()
    expect(client.from).not.toHaveBeenCalled()
  })
})

function imageService(rows: unknown[], error: unknown = null) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    in: vi.fn(async () => ({ data: rows, error })),
  }
  return { client: { from: vi.fn(() => query) } as unknown as SupabaseClient, query }
}

describe('fileImagesUnderBrand', () => {
  const workspace = { id: BRAND, name: 'Everflask', onboarding_status: 'onboarded' }

  it('moves only the caller\'s own pictures and reports the others', async () => {
    const mine = { id: IMAGE, status: 'completed', deleted_at: null, client_workspace_id: null }
    const elsewhere = { id: OTHER, status: 'completed', deleted_at: null, client_workspace_id: '66666666-6666-4666-8666-666666666666' }
    const deleted = { id: IMAGE_2, status: 'completed', deleted_at: '2026-11-20T00:00:00Z', client_workspace_id: null }
    const { client, query } = imageService([mine, elsewhere, deleted])
    const save = vi.fn(async () => [IMAGE])
    const openPieces = vi.fn(async () => undefined)
    const missing = '77777777-7777-4777-8777-777777777777'
    const result = await fileImagesUnderBrand(client, { userId: USER, workspace, ids: [IMAGE, OTHER, IMAGE_2, missing] }, { save, openPieces })
    expect(query.eq).toHaveBeenCalledWith('publisher_id', USER)
    expect(save).toHaveBeenCalledWith(client, { publisherId: USER, workspaceId: BRAND, ids: [IMAGE] })
    expect(openPieces).toHaveBeenCalledWith(client, BRAND, [IMAGE])
    expect(result.ok).toBe(true)
    expect(result.text).toContain('Moved 1 picture into Everflask. It shows on its Ads page, where it can be posted.')
    expect(result.text).toContain(`${OTHER} is already filed under another brand`)
    expect(result.text).toContain(`${IMAGE_2} is not a picture in your library.`)
    expect(result.text).toContain(`${missing} is not a picture in your library.`)
  })

  it('a picture filed elsewhere between the read and the write stays there', async () => {
    const { client } = imageService([{ id: IMAGE, status: 'completed', deleted_at: null, client_workspace_id: null }])
    const result = await fileImagesUnderBrand(client, { userId: USER, workspace, ids: [IMAGE] }, { save: vi.fn(async () => []), openPieces: vi.fn(async () => undefined) })
    expect(result.ok).toBe(false)
    expect(result.text).toContain('already filed under another brand')
    expect(result.text).toMatch(/Nothing was changed\.$/)
  })

  it('refuses a personal workspace and a brand that is not set up, before reading', async () => {
    const { client } = imageService([])
    const save = vi.fn()
    const personal = await fileImagesUnderBrand(client, { userId: USER, workspace: { ...workspace, is_personal: true }, ids: [IMAGE] }, { save })
    expect(personal.text).toContain('personal workspace, not a brand')
    const locked = await fileImagesUnderBrand(client, { userId: USER, workspace: { ...workspace, onboarding_status: 'onboarding' }, ids: [IMAGE] }, { save })
    expect(locked.text).toContain('not set up yet')
    expect(client.from).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })
})

describe('my_brand fileImages', () => {
  const WORKSPACE = { id: BRAND, name: 'Everflask', onboarding_status: 'onboarded', brand_kit_id: 'kit-1' }
  const brandDeps = (over: Partial<WorkspaceBrandDeps> = {}, via: 'owner' | 'staff' | 'allowlist' = 'owner'): WorkspaceBrandDeps => ({
    resolveActor: vi.fn(async () => ({ ok: true, via, workspace: WORKSPACE })) as never,
    forbidExternal: vi.fn(async () => null),
    ...over,
  })

  it('moves pictures on their own call, as the owner', async () => {
    const fileImages = vi.fn(async () => ({ ok: true, text: 'Moved 1 picture into Everflask.' }))
    const outcome = await runWorkspaceBrand(service, USER, { workspaceId: BRAND, fileImages: [IMAGE] }, brandDeps({ fileImages }))
    expect(outcome.text).toBe('Moved 1 picture into Everflask.')
    expect(fileImages).toHaveBeenCalledWith(service, { userId: USER, workspace: WORKSPACE, ids: [IMAGE] })
  })

  it('refuses a brand the caller cannot open, a review-only account, and mixing with other changes', async () => {
    const fileImages = vi.fn()
    const notYours = await runWorkspaceBrand(service, USER, { workspaceId: OTHER, fileImages: [IMAGE] }, brandDeps({
      fileImages, resolveActor: vi.fn(async () => ({ ok: false, reason: 'not_authorized' })) as never,
    }))
    expect(notYours).toMatchObject({ ok: false, text: 'That is not a brand you can open. Nothing was changed.' })
    const reviewer = await runWorkspaceBrand(service, USER, { workspaceId: BRAND, fileImages: [IMAGE] }, brandDeps({ fileImages }, 'allowlist'))
    expect(reviewer.ok).toBe(false)
    const external = await runWorkspaceBrand(service, USER, { workspaceId: BRAND, fileImages: [IMAGE] }, brandDeps({
      fileImages, forbidExternal: vi.fn(async () => ({ status: 403 })) as never,
    }))
    expect(external.ok).toBe(false)
    const mixed = await runWorkspaceBrand(service, USER, { workspaceId: BRAND, fileImages: [IMAGE], fileVideos: [IMAGE_2] }, brandDeps({ fileImages }))
    expect(mixed.text).toMatch(/^Move pictures in their own call/)
    expect(fileImages).not.toHaveBeenCalled()
  })

  it('needs a workspaceId', async () => {
    expect(await runMyBrand(service, USER, { fileImages: [IMAGE] })).toEqual({
      ok: false,
      text: "Pictures are moved into one brand at a time. Call my_brand with the brand's workspaceId and fileImages. Nothing was changed.",
    })
  })
})

describe('photo card', () => {
  it('a picture start carries the brand, from the library or a drop', () => {
    const base = { prompt: 'p', cents: null, imageId: 'img', photoToken: 'tok', dropped: false, brand: { workspaceId: BRAND } }
    expect(generateArgs({ ...base, kind: 'image' })).toEqual({ workspaceId: BRAND, prompt: 'p', references: [{ id: 'img' }] })
    expect(generateArgs({ ...base, kind: 'image', dropped: true, brand: { library: true } })).toEqual({ library: true, prompt: 'p', photoToken: 'tok' })
  })

  it('a dropped photo starts the picture with the brand chosen when the card opened', async () => {
    const call = vi.fn(async () => ({ text: 'Started.', item: { id: IMAGE, type: 'image', status: 'completed' } }))
    await continueDroppedPhoto({ kind: 'image', prompt: 'p', token: 'tok', brand: { workspaceId: BRAND } }, call)
    expect(call).toHaveBeenCalledWith('start_image', { workspaceId: BRAND, prompt: 'p', photoToken: 'tok' })
  })
})
