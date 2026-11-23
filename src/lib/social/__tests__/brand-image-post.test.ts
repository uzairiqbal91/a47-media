/**
 * @vitest-environment node
 *
 * ENG-2202 — a brand picture's piece (one per picture per brand, the maker's run, the Graphic format,
 * the picture as its one image) and posting it through the Mission Control publisher: the caption is
 * kept, pressing Post is the approval, each platform is prepared by `preparePublish`, a platform already
 * posted is refused by its claim, and an approval nothing used is taken back.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeDb, type Row } from './brand-image-fake-db'

vi.mock('@/lib/agent/media-bridge', () => ({ resolveLensPin: vi.fn(async () => ({ lensVersionId: 'lens-v1' })) }))
vi.mock('@/lib/social/publish-headless', () => ({ preparePublish: vi.fn() }))
vi.mock('@/lib/compliance/gate', () => ({ onContentEdited: vi.fn(async () => undefined) }))

import { BrandImagePostError, ensureBrandImagePiece, loadFiledBrandImage, openBrandImagePieces } from '@/lib/social/brand-image-piece'
import { brandImagePostState, prepareBrandImagePost, readBrandImagePostRequest } from '@/lib/social/brand-image-post'

const OWNER = '11111111-1111-4111-8111-111111111111'
const BRAND = '22222222-2222-4222-8222-222222222222'
const OTHER = '33333333-3333-4333-8333-333333333333'
const IMAGE = '44444444-4444-4444-8444-444444444444'

const image = (over: Row = {}): Row => ({
  id: IMAGE, publisher_id: OWNER, prompt: 'A bottle on a desk', storage_path: `${OWNER}/img-1.png`,
  status: 'completed', deleted_at: null, client_workspace_id: BRAND, ...over,
})
const graphicSpec = { id: 'spec-graphic', format: 'graphic', spec_name: 'Graphic', is_active: true }
const unique = (table: string, row: Row, rows: Row[]) => table === 'content_outputs'
  && rows.some((other) => other.client_workspace_id === row.client_workspace_id
    && (other.content as Row | undefined)?.source_generation_id === (row.content as Row | undefined)?.source_generation_id)

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
})

describe('loadFiledBrandImage', () => {
  it('reads only a finished picture filed under this brand', async () => {
    const db = fakeDb({ ai_image_generations: [image()] })
    expect((await loadFiledBrandImage(db.client, IMAGE, BRAND)).id).toBe(IMAGE)
    await expect(loadFiledBrandImage(db.client, IMAGE, OTHER)).rejects.toMatchObject({ status: 404 })
    await expect(loadFiledBrandImage(db.client, 'not-a-uuid', BRAND)).rejects.toMatchObject({ status: 404 })
  })

  it('a deleted picture is not found; one still saving waits', async () => {
    await expect(loadFiledBrandImage(fakeDb({ ai_image_generations: [image({ deleted_at: '2026-11-20' })] }).client, IMAGE, BRAND)).rejects.toMatchObject({ status: 404 })
    await expect(loadFiledBrandImage(fakeDb({ ai_image_generations: [image({ status: 'processing' })] }).client, IMAGE, BRAND)).rejects.toMatchObject({ status: 409 })
    await expect(loadFiledBrandImage(fakeDb({ ai_image_generations: [image({ storage_path: 'someone-else/x.png' })] }).client, IMAGE, BRAND)).rejects.toMatchObject({ status: 409 })
  })
})

describe('ensureBrandImagePiece', () => {
  it('makes one piece: the maker\'s run on the Graphic format, the picture as its one image, waiting for approval', async () => {
    const db = fakeDb({ format_specs: [graphicSpec], runs: [], content_outputs: [] })
    const piece = await ensureBrandImagePiece(db.client, image() as never, BRAND)
    const [run] = db.tables.runs!
    expect(run).toMatchObject({ publisher_id: OWNER, format_spec_id: 'spec-graphic', client_workspace_id: BRAND, lens_version_id: 'lens-v1', status: 'completed' })
    expect(db.tables.content_outputs).toEqual([expect.objectContaining({
      id: piece.id,
      run_id: run!.id,
      client_workspace_id: BRAND,
      generated_image_urls: [`https://proj.supabase.co/storage/v1/object/public/ai-generated-images/${OWNER}/img-1.png`],
      content: { kind: 'agent_media', modality: 'image', source_generation_id: IMAGE, source_table: 'ai_image_generations', title: 'A bottle on a desk' },
      content_class: 'creative',
      review_status: 'draft',
    })])

    // Again: the same piece, nothing new written.
    const again = await ensureBrandImagePiece(db.client, image() as never, BRAND)
    expect(again.id).toBe(piece.id)
    expect(db.tables.runs).toHaveLength(1)
  })

  it('a piece made by another call first wins: this call\'s run is removed and that piece is used', async () => {
    const winner = { id: 'piece-1', client_workspace_id: BRAND, is_current: true, review_status: 'draft', content: { kind: 'agent_media', source_table: 'ai_image_generations', source_generation_id: IMAGE } }
    const tables: Record<string, Row[]> = { format_specs: [graphicSpec], runs: [], content_outputs: [] }
    const db = fakeDb(tables, { unique: (table, row, rows) => {
      // The other call's row lands between this call's read and its insert.
      if (table === 'content_outputs' && rows.length === 0) rows.push(winner)
      return unique(table, row, rows)
    } })
    const piece = await ensureBrandImagePiece(db.client, image() as never, BRAND)
    expect(piece.id).toBe('piece-1')
    expect(tables.runs).toEqual([])
  })

  it('opening pieces after filing skips a picture still saving and never throws', async () => {
    const db = fakeDb({ ai_image_generations: [image({ status: 'processing' })], format_specs: [graphicSpec] })
    await expect(openBrandImagePieces(db.client, BRAND, [IMAGE])).resolves.toBeUndefined()
    expect(db.tables.content_outputs ?? []).toEqual([])
  })
})

describe('readBrandImagePostRequest', () => {
  it('takes a caption, Instagram or TikTok, and TikTok\'s who-sees-it choice only', () => {
    expect(readBrandImagePostRequest({ caption: ' New bottle ', platforms: ['instagram', 'instagram'] })).toEqual({ caption: 'New bottle', platforms: ['instagram'], tiktokPublic: false })
    for (const body of [
      { caption: 'x', platforms: ['youtube'] },
      { caption: '', platforms: ['instagram'] },
      { caption: 'x', platforms: [] },
      { caption: 'x', platforms: ['instagram'], workspaceId: OTHER },
      { caption: 'x', platforms: ['instagram'], tiktokPublic: 'yes' },
    ]) {
      expect(() => readBrandImagePostRequest(body)).toThrow(BrandImagePostError)
    }
  })
})

describe('prepareBrandImagePost', () => {
  async function setup(pieceOver: Row = {}) {
    const { preparePublish } = await import('@/lib/social/publish-headless')
    const prepare = vi.mocked(preparePublish)
    prepare.mockReset()
    const piece = { id: 'piece-1', client_workspace_id: BRAND, is_current: true, review_status: 'draft', content: { kind: 'agent_media', source_table: 'ai_image_generations', source_generation_id: IMAGE, title: 't' }, ...pieceOver }
    const db = fakeDb({ ai_image_generations: [image()], content_outputs: [piece], format_specs: [graphicSpec], content_output_posts: [] })
    return { prepare, db, piece }
  }

  it('saves the caption, records the poster\'s approval, then prepares each platform through the publisher', async () => {
    const { prepare, db, piece } = await setup()
    prepare.mockImplementation(async (_s, input) => ({ ok: true, platform: input.platform }) as never)
    const outcome = await prepareBrandImagePost(db.client, { workspaceId: BRAND, imageId: IMAGE, userId: OWNER, caption: 'New bottle', platforms: ['instagram', 'tiktok'], tiktokPublic: false })
    expect(outcome.accepted).toHaveLength(2)
    expect(piece).toMatchObject({ review_status: 'approved', reviewed_by: OWNER, content: expect.objectContaining({ text: 'New bottle', source_generation_id: IMAGE }) })
    expect(prepare).toHaveBeenNthCalledWith(1, db.client, expect.objectContaining({
      contentOutputId: 'piece-1', workspaceId: BRAND, platform: 'instagram', actorUserId: OWNER, publisherUserId: OWNER,
      captionOverride: 'New bottle', payload: null, reason: { kind: 'operator' },
    }))
    expect(prepare).toHaveBeenNthCalledWith(2, db.client, expect.objectContaining({ platform: 'tiktok', payload: { privacy: 'private' } }))
  })

  it('a platform already posted is refused by the publisher\'s claim, so it is never posted twice', async () => {
    const { prepare, db, piece } = await setup({ review_status: 'published' })
    prepare.mockResolvedValue({ ok: false, refusal: { code: 'already_in_flight', reason: 'A post is already in progress', gate: 'concurrency' }, http: { status: 409, body: {} } })
    const outcome = await prepareBrandImagePost(db.client, { workspaceId: BRAND, imageId: IMAGE, userId: OWNER, caption: 'Again', platforms: ['instagram'], tiktokPublic: false })
    expect(outcome.accepted).toEqual([])
    expect(outcome.refused).toEqual([{ platform: 'instagram', error: 'This picture is already posted there, or still posting.', status: 409 }])
    // Its earlier status stands: nothing here approved it.
    expect(piece.review_status).toBe('published')
  })

  it('takes back the approval it recorded when every platform is refused', async () => {
    const { prepare, db, piece } = await setup()
    prepare.mockResolvedValue({ ok: false, refusal: { code: 'no_connection', reason: 'Instagram is not connected for this client.', gate: 'connection' }, http: { status: 400, body: {} } })
    const outcome = await prepareBrandImagePost(db.client, { workspaceId: BRAND, imageId: IMAGE, userId: OWNER, caption: 'x', platforms: ['instagram'], tiktokPublic: false })
    expect(outcome.refused[0]).toMatchObject({ platform: 'instagram', error: 'Instagram is not connected for this client.' })
    expect(piece).toMatchObject({ review_status: 'draft', reviewed_by: null })
  })

  it('a picture not filed under this brand posts nothing and changes nothing', async () => {
    const { prepare, db, piece } = await setup()
    await expect(prepareBrandImagePost(db.client, { workspaceId: OTHER, imageId: IMAGE, userId: OWNER, caption: 'x', platforms: ['instagram'], tiktokPublic: false }))
      .rejects.toMatchObject({ status: 404 })
    expect(prepare).not.toHaveBeenCalled()
    expect(piece.review_status).toBe('draft')
  })
})

describe('brandImagePostState', () => {
  it('reports the piece\'s posts and caption, queued as posting', async () => {
    const db = fakeDb({
      content_outputs: [{ id: 'piece-1', client_workspace_id: BRAND, is_current: true, content: { source_table: 'ai_image_generations', source_generation_id: IMAGE, text: 'Kept' } }],
      content_output_posts: [
        { id: 'p1', content_output_id: 'piece-1', platform: 'instagram', status: 'completed', url: 'https://instagram.com/p/1', error_message: null },
        { id: 'p2', content_output_id: 'piece-1', platform: 'tiktok', status: 'queued', url: null, error_message: null },
      ],
    })
    expect(await brandImagePostState(db.client, BRAND, IMAGE)).toEqual({
      caption: 'Kept',
      posts: [
        { attempt_id: 'p1', platform: 'instagram', status: 'completed', url: 'https://instagram.com/p/1', error_message: null },
        { attempt_id: 'p2', platform: 'tiktok', status: 'uploading', url: null, error_message: null },
      ],
    })
    expect(await brandImagePostState(db.client, OTHER, IMAGE)).toEqual({ posts: [], caption: '' })
  })
})
