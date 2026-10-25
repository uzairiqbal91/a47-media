/**
 * ENG-429 — the tenant boundary on the image-status poll, and its input validation.
 *
 * This route runs its query on the actor's SERVICE-ROLE client, so RLS is bypassed and
 * `.eq('client_workspace_id', …)` plus `resolveWorkspaceActor` are the ONLY things standing between
 * one workspace and another's rows. The component tests stub `fetch` wholesale and are structurally
 * blind to all of it (review round 4, finding 5), and every sibling feed route has a test file.
 */
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest'

const getUser = vi.fn()
const resolveWorkspaceActor = vi.fn()
let capturedFilters: Array<{ op: string; column: string; value: unknown }> = []
let queryResult: { data: unknown; error: { message: string } | null } = { data: [], error: null }

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser } }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: (...args: unknown[]) => resolveWorkspaceActor(...args),
  workspaceActorErrorResponse: () =>
    new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }),
}))

function fakeClient() {
  const q: Record<string, unknown> = {}
  for (const method of ['select']) q[method] = () => q
  q.eq = (column: string, value: unknown) => { capturedFilters.push({ op: 'eq', column, value }); return q }
  q.in = (column: string, value: unknown) => { capturedFilters.push({ op: 'in', column, value }); return q }
  q.then = (resolve: (v: unknown) => unknown) => Promise.resolve(queryResult).then(resolve)
  return { from: () => q }
}

import { IMAGE_STATUS_MAX_IDS } from '@/lib/content/feed-image-status'

import { GET } from './route'

const WS = '11111111-1111-4111-8111-111111111111'
const ID_A = '22222222-2222-4222-8222-222222222222'
const ID_B = '33333333-3333-4333-8333-333333333333'

const req = (query: string) => new Request(`https://x.test/api/content-feed/image-status?${query}`) as never

beforeEach(() => {
  vi.clearAllMocks()
  capturedFilters = []
  queryResult = { data: [], error: null }
  getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
  resolveWorkspaceActor.mockResolvedValue({ ok: true, client: fakeClient(), workspaceId: WS })
})

describe('GET /api/content-feed/image-status', () => {
  it('refuses an unauthenticated caller before touching the database', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const res = await GET(req(`workspace_id=${WS}&ids=${ID_A}`))
    expect(res.status).toBe(401)
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('refuses a caller the workspace actor rejects', async () => {
    resolveWorkspaceActor.mockResolvedValue({ ok: false, reason: 'not_a_member' })
    const res = await GET(req(`workspace_id=${WS}&ids=${ID_A}`))
    expect(res.status).toBe(403)
  })

  /**
   * The load-bearing one. Without the workspace predicate this becomes a probe for whether a piece
   * exists in someone else's workspace — the query runs service-role, so nothing else stops it.
   */
  it('scopes the query to the workspace as well as the ids', async () => {
    await GET(req(`workspace_id=${WS}&ids=${ID_A},${ID_B}`))
    expect(capturedFilters).toContainEqual({ op: 'eq', column: 'client_workspace_id', value: WS })
    expect(capturedFilters).toContainEqual({ op: 'in', column: 'id', value: [ID_A, ID_B] })
  })

  /**
   * Review round 9, finding 6 — the same ROW SET as the feed, not merely the same column.
   *
   * The feed route filters `is_current`; this one did not. A regenerated carousel supersedes its
   * row, and the superseded one lingers in the feed's paginated tail, which the page-1 merge
   * structurally cannot shrink — so the poll answered about that dead row and patched its pictures
   * and review state onto a card the feed itself would no longer serve.
   */
  it('asks only about the current version of a piece, as the feed route does', async () => {
    await GET(req(`workspace_id=${WS}&ids=${ID_A}`))
    expect(capturedFilters).toContainEqual({ op: 'eq', column: 'is_current', value: true })
  })

  /**
   * `.in()` is ONE query: a single malformed value makes Postgres reject all of them (22P02), the
   * client sees a 500 and silently reschedules, and every carousel in the batch stays blank until
   * its budget runs out — with no signal anywhere.
   */
  it('rejects a malformed id instead of poisoning the whole batch', async () => {
    const res = await GET(req(`workspace_id=${WS}&ids=${ID_A},not-a-uuid`))
    expect(res.status).toBe(400)
    expect(capturedFilters).toEqual([])
  })

  it('requires a workspace', async () => {
    expect((await GET(req(`ids=${ID_A}`))).status).toBe(400)
  })

  it('answers nothing for no ids, without querying', async () => {
    const res = await GET(req(`workspace_id=${WS}&ids=`))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ ready: {} })
    expect(capturedFilters).toEqual([])
  })

  it('reports a piece as ready only once it has a picture', async () => {
    queryResult = {
      data: [
        { id: ID_A, generated_image_urls: ['https://cdn.test/slide-1.png'], hero_image: null, review_status: 'draft', rejection_reason: null, reviewed_at: null, reviewed_by: null },
        { id: ID_B, generated_image_urls: [], hero_image: null, review_status: 'draft', rejection_reason: null, reviewed_at: null, reviewed_by: null },
      ],
      error: null,
    }
    const body = await (await GET(req(`workspace_id=${WS}&ids=${ID_A},${ID_B}`))).json()
    expect(body.ready[ID_A].thumbnailUrl).toBe('https://cdn.test/slide-1.png')
    expect(body.ready[ID_B]).toBeNull()
  })


  it('rejects a malformed workspace id rather than surfacing a 22P02 as a 500', async () => {
    const res = await GET(req(`workspace_id=not-a-uuid&ids=${ID_A}`))
    expect(res.status).toBe(400)
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('logs a query failure rather than failing silently', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    queryResult = { data: null, error: { message: 'permission denied' } }
    const res = await GET(req(`workspace_id=${WS}&ids=${ID_A}`))
    expect(res.status).toBe(500)
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  /**
   * Review round 7, finding 7 + round 8, finding 3 — the cap, and why it is now a REFUSAL.
   *
   * Nothing exercised either side's cap: deleting a `.slice` left all 25 tests green, on the exact
   * drift that caused the round-2 bug. Truncating silently was survivable then — the surplus merely
   * starved over ten minutes. It stopped being survivable once round 7 made an unmentioned id mean
   * "this row is gone": the client now retires the surplus on the FIRST poll, permanently, for the
   * life of the mount. So an over-ask is an error, and a caller that drifts finds out immediately
   * instead of blanking every piece past the fiftieth in silence.
   */
  it('refuses an over-ask rather than silently answering about part of it', async () => {
    const many = Array.from(
      { length: IMAGE_STATUS_MAX_IDS + 7 },
      (_, i) => `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`,
    )
    const res = await GET(req(`workspace_id=${WS}&ids=${many.join(',')}`))
    expect(res.status).toBe(400)
    expect(capturedFilters).toEqual([])
  })

  it('answers about the full batch at exactly the cap', async () => {
    const many = Array.from(
      { length: IMAGE_STATUS_MAX_IDS },
      (_, i) => `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`,
    )
    await GET(req(`workspace_id=${WS}&ids=${many.join(',')}`))
    const inFilter = capturedFilters.find((f) => f.op === 'in')
    expect((inFilter?.value as string[]).length).toBe(IMAGE_STATUS_MAX_IDS)
  })

  /**
   * Round 8, finding 7 — the empty-ids short-circuit answered 200 before authorization ran.
   *
   * It carried no data, but it made the status code itself a differentiator (200 for a stranger's
   * workspace, 403 for the same request with one id) and contradicted the route's own claim that
   * `resolveWorkspaceActor` IS the check rather than a formality.
   */
  it('checks the workspace actor even when asked about nothing', async () => {
    resolveWorkspaceActor.mockResolvedValue({ ok: false, reason: 'not_a_member' })
    const res = await GET(req(`workspace_id=${WS}&ids=`))
    expect(res.status).toBe(403)
  })

  /**
   * Round 7, finding 3 — the first slide can be withheld while the rest render.
   *
   * `generated_image_urls` is position-aligned, so a withheld first slide is an empty string, not a
   * missing element. Reading `urls[0]` blindly made `thumbnailUrl` fall through to a hero or the
   * source photo in the feed, and to NOTHING here — where readiness was gated on that same value,
   * so the card polled its whole budget out on a question the database had already answered.
   */
  it('draws the first slide that actually has a URL, not blindly the first element', async () => {
    queryResult = {
      data: [{
        id: ID_A,
        generated_image_urls: ['', 'https://cdn.test/slide-2.png'],
        hero_image: { status: 'completed', image_url: 'https://cdn.test/hero.png' },
        review_status: 'draft', rejection_reason: null, reviewed_at: null, reviewed_by: null,
      }],
      error: null,
    }
    const body = await (await GET(req(`workspace_id=${WS}&ids=${ID_A}`))).json()
    expect(body.ready[ID_A].thumbnailUrl).toBe('https://cdn.test/slide-2.png')
  })

  /**
   * Round 7, finding 3 — readiness and drawability are SEPARATE questions.
   *
   * Collapsing them meant a row whose slides had genuinely landed, but from which no URL string
   * could be read, answered "not ready" here while the feed route reported `hasImages: true` for
   * the very same row — so the client polled forever and a reload was still required, which is the
   * entire symptom this route exists to remove.
   */
  it('is ready once slides exist, even when no picture can be drawn from them', async () => {
    queryResult = {
      data: [{
        id: ID_A,
        // Written by a path other than `select_content_render_variant`, e.g. the n8n callback.
        generated_image_urls: [{ url: 'https://cdn.test/slide-1.png' }],
        hero_image: null,
        review_status: 'draft', rejection_reason: null, reviewed_at: null, reviewed_by: null,
      }],
      error: null,
    }
    const body = await (await GET(req(`workspace_id=${WS}&ids=${ID_A}`))).json()
    expect(body.ready[ID_A]).not.toBeNull()
    expect(body.ready[ID_A].thumbnailUrl).toBeNull()
  })

  /**
   * Round 7, finding 6 — an id with no row must be distinguishable from one that is not ready.
   *
   * The client stops watching an id the route does not mention at all, so this omission is now
   * load-bearing: returning a `null` entry for a row that does not exist would make a hard-deleted
   * piece indistinguishable from one still rendering, and it would poll until its budget ran out.
   */
  it('says nothing at all about an id that matched no row', async () => {
    queryResult = {
      data: [{
        id: ID_A,
        generated_image_urls: [],
        hero_image: null,
        review_status: 'draft', rejection_reason: null, reviewed_at: null, reviewed_by: null,
      }],
      error: null,
    }
    const body = await (await GET(req(`workspace_id=${WS}&ids=${ID_A},${ID_B}`))).json()
    expect(ID_A in body.ready).toBe(true)
    expect(ID_B in body.ready).toBe(false)
  })
})

describe('ENG-588 (1a) — the poll hands out a signed thumbnail', () => {
  const ORIGIN = 'https://proj.supabase.co'
  const slide = `${ORIGIN}/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/slide-1.png`

  beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN))
  afterEach(() => vi.unstubAllEnvs())

  it('signs an A47 slide thumbnail after the workspace check, in one call', async () => {
    const createSignedUrls = vi.fn(async (paths: string[]) => ({
      data: paths.map((path) => ({ path, signedUrl: `${ORIGIN}/storage/v1/object/sign/A47/${path}?token=t`, error: null })),
      error: null,
    }))
    resolveWorkspaceActor.mockResolvedValue({ ok: true, client: { ...fakeClient(), storage: { from: () => ({ createSignedUrls }) } }, workspaceId: WS })
    queryResult = {
      data: [{ id: ID_A, run_id: 'run-1', generated_image_urls: [slide], hero_image: null, review_status: 'draft', rejection_reason: null, reviewed_at: null, reviewed_by: null }],
      error: null,
    }
    const body = await (await GET(req(`workspace_id=${WS}&ids=${ID_A}`))).json()
    expect(body.ready[ID_A].thumbnailUrl).toBe(`${ORIGIN}/storage/v1/object/sign/A47/CarouselVariants/run-1/v-1/slide-1.png?token=t`)
    expect(JSON.stringify(body)).not.toContain('/object/public/A47/')
    expect(createSignedUrls).toHaveBeenCalledTimes(1)
  })

  it("signs a video carousel's slide from its carousel's run, read in this workspace only", async () => {
    const CAROUSEL = '44444444-4444-4444-8444-444444444444'
    const sourceSlide = `${ORIGIN}/storage/v1/object/public/A47/CarouselVariants/run-src/v-1/slide-2.png`
    const createSignedUrls = vi.fn(async (paths: string[]) => ({
      data: paths.map((path) => ({ path, signedUrl: `${ORIGIN}/storage/v1/object/sign/A47/${path}?token=t`, error: null })),
      error: null,
    }))
    const sourceFilters: Array<[string, unknown]> = []
    const base = fakeClient()
    const client = {
      from: (table: string) => {
        const q = base.from() as Record<string, unknown>
        if (table !== 'content_outputs') return q
        return {
          ...q,
          select: (columns: string) => {
            if (columns !== 'run_id') return q
            const source: Record<string, unknown> = {}
            source.in = (column: string, value: unknown) => { sourceFilters.push([column, value]); return source }
            source.eq = (column: string, value: unknown) => { sourceFilters.push([column, value]); return source }
            source.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [{ run_id: 'run-src' }], error: null }).then(resolve)
            return source
          },
        }
      },
      storage: { from: () => ({ createSignedUrls }) },
    }
    resolveWorkspaceActor.mockResolvedValue({ ok: true, client, workspaceId: WS })
    queryResult = {
      data: [{ id: ID_A, run_id: 'run-vc', content: { kind: 'video_carousel', video_carousel_of: CAROUSEL }, generated_image_urls: [sourceSlide], hero_image: null, review_status: 'draft', rejection_reason: null, reviewed_at: null, reviewed_by: null }],
      error: null,
    }
    const body = await (await GET(req(`workspace_id=${WS}&ids=${ID_A}`))).json()
    expect(body.ready[ID_A].thumbnailUrl).toBe(`${ORIGIN}/storage/v1/object/sign/A47/CarouselVariants/run-src/v-1/slide-2.png?token=t`)
    expect(sourceFilters).toEqual([['id', [CAROUSEL]], ['client_workspace_id', WS]])
  })
})
