import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

// ENG-588 step 3 — the WordPress route uploads the piece's own hero picture from a service read of
// storage, and tells the operator when the post goes out without it (it used to be dropped silently).

const mocks = vi.hoisted(() => ({
  download: vi.fn(),
  safeFetch: vi.fn(),
  storageClient: vi.fn(),
  publishToWordPress: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.storageClient }))
vi.mock('@/lib/net/safe-fetch', async (io) => ({
  ...(await io<typeof import('@/lib/net/safe-fetch')>()),
  safeFetch: mocks.safeFetch,
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (io) => ({
  ...(await io<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: vi.fn(async () => ({ ok: true, workspaceId: 'ws', workspace: { onboarding_status: 'onboarded' } })),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: vi.fn(async () => null) }))
vi.mock('@/lib/social/wordpress/wordpress-connection-store', () => ({
  getWordPressCredentials: vi.fn(async () => ({ siteId: 's', username: 'u', appPassword: 'p', config: { postStatus: 'draft' } })),
}))
vi.mock('@/lib/social/wordpress/wordpress-client', async (io) => ({
  ...(await io<typeof import('@/lib/social/wordpress/wordpress-client')>()),
  publishToWordPress: mocks.publishToWordPress,
}))
vi.mock('@/lib/social/verify-ownership', () => ({
  blockedByApprovalGate: vi.fn(async () => ({ blocked: null, exemptedAsRegulated: false })),
  APPROVAL_REQUIRED_MESSAGE: 'approve first',
}))
vi.mock('@/lib/editorial/sweep/approve-from-plan', () => ({ blockedByCancelledPlanItem: vi.fn(async () => null) }))
vi.mock('@/lib/compliance/publish-guard', async (io) => ({
  ...(await io<typeof import('@/lib/compliance/publish-guard')>()),
  assertPublishAllowed: vi.fn(async () => ({ regulated: false })),
}))
vi.mock('@/lib/compliance/publish-state', () => ({ beginPublishing: vi.fn() }))
vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: vi.fn(async () => false) }))
vi.mock('@/lib/content/claim-check', () => ({ checkClaims: vi.fn(async () => ({ ok: true })) }))
vi.mock('@/lib/content/brand-claim-gate', () => ({ loadBrandClaimsForOutput: vi.fn(async () => []) }))
vi.mock('@/lib/content/publish-refusals', () => ({ recordPublishRefusal: vi.fn(async () => undefined) }))

import sharp from 'sharp'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { assertPublishAllowed, PublishBlockedError } from '@/lib/compliance/publish-guard'
import { beginPublishing } from '@/lib/compliance/publish-state'
import { blockedByApprovalGate } from '@/lib/social/verify-ownership'
import { checkClaims } from '@/lib/content/claim-check'
import { recordPublishRefusal } from '@/lib/content/publish-refusals'
import { POST } from './route'

const SUPABASE = 'https://proj.supabase.co'
const HERO = `${SUPABASE}/storage/v1/object/public/hero-images/run-1/hero.png`

/** The route's service client: the content_outputs row, the claim RPC, and the post-row update. */
function routeService(output: Record<string, unknown>) {
  const updates: Record<string, unknown>[] = []
  const from = (table: string) => {
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.eq = () => b
    b.single = async () => (table === 'content_outputs' ? { data: output, error: null } : { data: null, error: null })
    b.maybeSingle = async () => ({ data: null, error: null })
    b.update = (row: Record<string, unknown>) => {
      updates.push(row)
      return b
    }
    b.then = (resolve: (v: { data: unknown; error: null }) => void) => resolve({ data: null, error: null })
    return b
  }
  return { client: { from, rpc: vi.fn(async () => ({ data: true, error: null })) }, updates }
}

const OUTPUT = {
  id: 'co',
  run_id: 'run-1',
  client_workspace_id: 'ws',
  content_class: 'creative',
  research_derived: false,
  sources: [],
  content: { text: 'Article body.' },
  hero_image: { image_url: HERO, status: 'completed' },
}

function request() {
  return new NextRequest('http://localhost/api/social/wordpress/publish', {
    method: 'POST',
    body: JSON.stringify({ contentOutputId: 'co' }),
  })
}

let png: Buffer

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE)
  vi.stubEnv('MC_IMAGE_SIGNED_LINKS', '')
  png ??= await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer()
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } } as never)
  mocks.storageClient.mockResolvedValue({ storage: { from: () => ({ download: mocks.download }) } })
  mocks.download.mockResolvedValue({ data: new Blob([new Uint8Array(png)], { type: 'image/png' }), error: null })
  mocks.publishToWordPress.mockResolvedValue({ mode: 'wordpress_rest', status: 'draft', wordpressPostId: 5, wordpressLink: 'https://site/p', featuredMediaId: 7 })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('POST /api/social/wordpress/publish — featured picture', () => {
  it('uploads the hero picture from a service read of storage, never fetching its link', async () => {
    const { client } = routeService(OUTPUT)
    vi.mocked(createServiceClient).mockResolvedValue(client as never)

    const res = await POST(request())

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.warning).toBeUndefined()
    expect(mocks.download).toHaveBeenCalledWith('run-1/hero.png', undefined, expect.anything())
    expect(mocks.safeFetch).not.toHaveBeenCalled()
    const arg = mocks.publishToWordPress.mock.calls[0][0] as { featuredImage: { bytes: Uint8Array; contentType: string } | null }
    expect(arg.featuredImage?.contentType).toBe('image/jpeg')
    expect(arg.featuredImage?.bytes.byteLength).toBeGreaterThan(0)
  })

  it('ENG-2375: reads no picture of another run, in the text or featured, and claims nothing', async () => {
    const THEIRS = 'bbbbbbbb-0000-4000-8000-000000000004'
    const theirs = `${SUPABASE}/storage/v1/object/public/A47/Graphic/${THEIRS}/1.png`
    for (const output of [
      { ...OUTPUT, content: { text: `Body\n\n![x](${theirs})\n` } },
      { ...OUTPUT, hero_image: { image_url: theirs, status: 'completed' } },
    ]) {
      const { client, updates } = routeService(output)
      const withRuns = { ...client, from: (table: string) => {
        const b = client.from(table)
        return table === 'runs' ? { ...b, select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { publisher_id: 'maker' }, error: null }) }), in: async () => ({ data: [{ id: THEIRS, publisher_id: 'other', client_workspace_id: 'other' }], error: null }) }) } : b
      } }
      vi.mocked(createServiceClient).mockResolvedValue(withRuns as never)
      const res = await POST(request())
      expect(res.status).toBe(422)
      expect(mocks.download).not.toHaveBeenCalled()
      expect(mocks.publishToWordPress).not.toHaveBeenCalled()
      expect(assertPublishAllowed).not.toHaveBeenCalled()
      expect(client.rpc).not.toHaveBeenCalled()
      expect(updates).toEqual([])
    }
  })

  it('publishes without it but says so, in the response and on the post row, when the picture cannot be read', async () => {
    mocks.download.mockResolvedValue({ data: null, error: { message: 'Object not found' } })
    const { client, updates } = routeService(OUTPUT)
    vi.mocked(createServiceClient).mockResolvedValue(client as never)

    const res = await POST(request())

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.warning).toBe('Posted without its featured picture: the featured picture could not be read from storage.')
    expect((mocks.publishToWordPress.mock.calls[0][0] as { featuredImage: unknown }).featuredImage).toBeNull()
    expect(mocks.safeFetch).not.toHaveBeenCalled()
    const completed = updates.find((u) => u.status === 'completed') as { payload: Record<string, unknown> }
    expect(completed.payload.featuredImageError).toBe('the featured picture could not be read from storage')
  })

  it('also warns when WordPress refused the featured upload', async () => {
    mocks.publishToWordPress.mockResolvedValue({
      mode: 'wordpress_rest', status: 'draft', wordpressPostId: 5, wordpressLink: 'https://site/p', featuredMediaId: null,
      mediaUploadError: 'Sorry, you are not allowed to upload files.',
    })
    const { client } = routeService(OUTPUT)
    vi.mocked(createServiceClient).mockResolvedValue(client as never)

    const body = await (await POST(request())).json()

    expect(body.warning).toBe('Posted without its featured picture: the upload to WordPress failed.')
  })

  it('fails the publish with the reason when an in-body picture could not be copied', async () => {
    mocks.publishToWordPress.mockRejectedValue(new Error('WordPress post not created: article picture 1 of 1 could not be read from our storage. Try again.'))
    const { client, updates } = routeService(OUTPUT)
    vi.mocked(createServiceClient).mockResolvedValue(client as never)

    const res = await POST(request())

    expect(res.status).toBe(502)
    await expect(res.json()).resolves.toEqual({ error: 'WordPress post not created: article picture 1 of 1 could not be read from our storage. Try again.' })
    expect(updates.some((u) => u.status === 'failed')).toBe(true)
  })
})

describe('POST /api/social/wordpress/publish — ENG-2338 withdrawn approval', () => {
  it('a regulated piece whose approval was withdrawn after the guard passed: 409, nothing claimed or sent', async () => {
    const { client } = routeService(OUTPUT)
    vi.mocked(createServiceClient).mockResolvedValue(client as never)
    const piece = { id: 'p', current_approval_id: 'appr-1' }
    vi.mocked(assertPublishAllowed).mockResolvedValueOnce({ regulated: true, piece } as never)
    vi.mocked(beginPublishing).mockRejectedValueOnce(new PublishBlockedError('not_approved', 'piece is draft; its approval was withdrawn before publishing started, so nothing was posted'))

    const res = await POST(request())

    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('not_approved')
    expect(beginPublishing).toHaveBeenCalledWith(client, 'co', 'u1', piece)
    expect(client.rpc).not.toHaveBeenCalled()
    expect(mocks.publishToWordPress).not.toHaveBeenCalled()
  })
})

describe('POST /api/social/wordpress/publish — ENG-2486 the shared content checks', () => {
  function serve(output: Record<string, unknown>) {
    const service = routeService(output)
    vi.mocked(createServiceClient).mockResolvedValue(service.client as never)
    return service
  }

  it('refuses an article whose cover is still being made: 409, nothing claimed or sent', async () => {
    const { client } = serve({ ...OUTPUT, hero_image: { status: 'generating' } })

    const res = await POST(request())

    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('pictures_pending')
    expect(client.rpc).not.toHaveBeenCalled()
    expect(mocks.publishToWordPress).not.toHaveBeenCalled()
    expect(checkClaims).not.toHaveBeenCalled()
  })

  it('refuses an article whose in-body pictures are still being made', async () => {
    serve({ ...OUTPUT, hero_image: { image_url: HERO, status: 'completed', body_images: 'pending' } })

    const res = await POST(request())

    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('pictures_pending')
    expect(mocks.publishToWordPress).not.toHaveBeenCalled()
  })

  it('still publishes an article whose cover failed: a failed cover is finished, not pending', async () => {
    serve({ ...OUTPUT, hero_image: { status: 'failed' } })

    const res = await POST(request())

    expect(res.status).toBe(200)
    expect(mocks.publishToWordPress).toHaveBeenCalledTimes(1)
  })

  it('refuses a rendered carousel with no slide check yet: 422 carousel_qa_required', async () => {
    const { client } = serve({
      ...OUTPUT,
      carousel_copy: { slides: [{ headline: 'One' }], render_metadata: { renderer: 'html' } },
    })

    const res = await POST(request())

    expect(res.status).toBe(422)
    expect((await res.json()).code).toBe('carousel_qa_required')
    expect(client.rpc).not.toHaveBeenCalled()
    expect(mocks.publishToWordPress).not.toHaveBeenCalled()
  })

  it('names an unapproved piece with a code, before the paid claim check', async () => {
    serve(OUTPUT)
    vi.mocked(blockedByApprovalGate).mockResolvedValueOnce({ blocked: 'approve first', exemptedAsRegulated: false })

    const res = await POST(request())

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'approve first', code: 'not_approved' })
    expect(checkClaims).not.toHaveBeenCalled()
  })

  it('tells an unapproved draft with no sources to get approved first, and records no sources refusal', async () => {
    serve({ ...OUTPUT, content_class: 'factual', research_derived: true, sources: [] })
    vi.mocked(blockedByApprovalGate).mockResolvedValueOnce({ blocked: 'approve first', exemptedAsRegulated: false })

    const res = await POST(request())

    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('not_approved')
    expect(recordPublishRefusal).not.toHaveBeenCalled()
  })

  it('still refuses an approved factual piece with no sources (422), recording it', async () => {
    serve({ ...OUTPUT, content_class: 'factual', research_derived: true, sources: [] })

    const res = await POST(request())

    expect(res.status).toBe(422)
    expect((await res.json()).code).toBe('sources_required')
    expect(recordPublishRefusal).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ gate: 'sources' }))
  })

  it('records a claim-check refusal, as the social publishers do', async () => {
    const { client } = serve(OUTPUT)
    vi.mocked(checkClaims).mockResolvedValueOnce({ ok: false, reason: 'misattributes the quote', overridable: false } as never)

    const res = await POST(request())

    expect(res.status).toBe(422)
    expect((await res.json()).code).toBe('claim_check_failed')
    expect(recordPublishRefusal).toHaveBeenCalledWith(client, expect.objectContaining({
      surface: 'wordpress',
      gate: 'claim_check',
      reason: 'misattributes the quote',
      contentOutputId: 'co',
    }))
    expect(mocks.publishToWordPress).not.toHaveBeenCalled()
  })
})
