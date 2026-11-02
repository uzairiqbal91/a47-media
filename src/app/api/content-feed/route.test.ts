/**
 * ENG-68 (plan 2026-07-22-001, U1+U2) — the content feed is workspace-scoped through the
 * AUTHORIZED actor client, not the caller's RLS client, and each item carries its creator.
 *
 * Before U1 the primary query ran on the RLS-bound user client, so
 * `content_outputs_select_own` (runs.publisher_id = auth.uid()) silently AND-ed the
 * workspace filter: a staff co-viewer saw only content whose run THEY triggered. These
 * tests pin the fix: the primary query goes through `actor.client` (the RLS client's
 * `.from` is never touched), the workspace id is the real boundary, and a colleague's
 * content is returned to an authorized co-viewer — hub feed and chat-scoped alike.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let currentUser: { id: string } | null = { id: 'staff-b' }
const rlsFrom = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: currentUser } }) },
    from: rlsFrom,
  }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/compliance/regulated', () => ({
  isRegulatedWorkspace: vi.fn(async () => false),
}))

import { GET } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'

const WS = 'ws-1'
const CONV_A = '11111111-2222-3333-4444-555555555555'

// ─── Fluent-thenable query mock ────────────────────────────────────────────────
// The route awaits the built query directly, so the chain must be thenable. Every
// filter method records its call so tests can assert the real boundary was applied.

type RecordedQuery = {
  table: string
  eq: Array<[string, unknown]>
  in: Array<[string, unknown[]]>
  lt: Array<[string, unknown]>
  limit: number[]
  or: string[]
  order: Array<[string, { ascending?: boolean } | undefined]>
  range: Array<[number, number]>
  /** Set when the route actually awaits the query — a built-but-never-awaited builder
   *  (e.g. the automation short-circuit's abandoned primary query) never hits the DB. */
  awaited: boolean
  /** The column list the route asked PostgREST for. ENG-365 pins that a dropped field is not
   *  merely unmapped but no longer selected. */
  select: string | null
}

function makeQuery(data: unknown[], recorded: RecordedQuery, error: { message: string } | null = null) {
  const q: Record<string, unknown> = {}
  q.select = (columns?: string) => {
    if (typeof columns === 'string') recorded.select = columns
    return q
  }
  q.eq = (k: string, v: unknown) => {
    recorded.eq.push([k, v])
    return q
  }
  q.in = (k: string, v: unknown[]) => {
    recorded.in.push([k, v])
    return q
  }
  q.lt = (k: string, v: unknown) => {
    recorded.lt.push([k, v])
    return q
  }
  q.not = () => q
  q.or = (expr: string) => {
    recorded.or.push(expr)
    return q
  }
  q.order = (column: string, options?: { ascending?: boolean }) => {
    recorded.order.push([column, options])
    return q
  }
  q.range = (from: number, to: number) => {
    recorded.range.push([from, to])
    return q
  }
  q.limit = (n: number) => {
    recorded.limit.push(n)
    return q
  }
  q.is = () => q
  q.maybeSingle = () => {
    recorded.awaited = true
    const row = Array.isArray(data) ? data[0] ?? null : data
    return Promise.resolve(error ? { data: null, error } : { data: row ?? null, error: null })
  }
  q.then = (resolve: (v: unknown) => unknown) => {
    recorded.awaited = true
    // PostgREST shape: an errored query resolves { data: null, error } — never rejects.
    return Promise.resolve(error ? { data: null, error } : { data, error: null }).then(resolve)
  }
  return q
}

function makeActorClient(fixtures: {
  contentOutputs?: unknown[]
  agentTasks?: unknown[]
  publishers?: unknown[]
  contentOutputPosts?: unknown[]
  compliancePieces?: unknown[]
  complianceWorkspaceApprovers?: unknown[]
  lessons?: unknown[]
  /** When set, the content_outputs / publishers queries resolve with this postgrest error. */
  contentOutputsError?: { message: string }
  publishersError?: { message: string }
  contentOutputPostsError?: { message: string }
}) {
  const queries: RecordedQuery[] = []
  const client = {
    from: (table: string) => {
      const data =
        table === 'content_outputs'
          ? (fixtures.contentOutputs ?? [])
          : table === 'agent_tasks'
            ? (fixtures.agentTasks ?? [])
            : table === 'publishers'
              ? (fixtures.publishers ?? [])
              : table === 'content_output_posts'
                ? (fixtures.contentOutputPosts ?? [])
                : table === 'compliance_pieces'
                  ? (fixtures.compliancePieces ?? [])
                  : table === 'compliance_workspace_approvers'
                    ? (fixtures.complianceWorkspaceApprovers ?? [])
                    : table === 'workspace_learning_rules'
                      ? (fixtures.lessons ?? [])
                      : []
      const error =
        table === 'content_outputs'
          ? (fixtures.contentOutputsError ?? null)
          : table === 'publishers'
            ? (fixtures.publishersError ?? null)
            : table === 'content_output_posts'
              ? (fixtures.contentOutputPostsError ?? null)
              : null
      const recorded: RecordedQuery = {
        table,
        eq: [],
        in: [],
        lt: [],
        limit: [],
        or: [],
        order: [],
        range: [],
        awaited: false,
        select: null,
      }
      queries.push(recorded)
      return makeQuery(data, recorded, error)
    },
  }
  return { client: client as never, queries }
}

function authorize(client: never, actorUserId = 'staff-b') {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    client,
    actorUserId,
    workspaceId: WS,
    via: 'staff',
  } as never)
}

// ─── Fixtures ──────────────────────────────────────────────────────────────────

function coItem(over: Record<string, unknown> = {}) {
  return {
    id: 'co-1',
    run_id: 'run-1',
    content: { title: 'Colleague piece' },
    version_number: 1,
    is_current: true,
    created_at: '2026-07-22T00:00:00Z',
    status: 'final',
    review_status: 'pending_review',
    reviewed_by: null,
    reviewed_at: null,
    rejection_reason: null,
    carousel_structure: null,
    carousel_copy: null,
    generated_image_urls: null,
    audio_file: null,
    video_url: null,
    video_status: null,
    hero_image: null,
    runs: {
      id: 'run-1',
      format_spec_id: 'fs-1',
      news_id: null,
      publisher_id: 'staff-a',
      conversation_id: CONV_A,
      format_specs: { id: 'fs-1', spec_name: 'Social Post', format: 'text' },
      news: null,
    },
    ...over,
  }
}

function publisher(id: string, over: Record<string, unknown> = {}) {
  return { id, display_name: 'Alice A', name: 'Alice Fallback', avatar_url: null, ...over }
}

function req(params: Record<string, string> = {}) {
  const search = new URLSearchParams({ workspace_id: WS, ...params })
  return { url: `http://localhost/api/content-feed?${search}` } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  currentUser = { id: 'staff-b' }
})

describe('GET /api/content-feed — auth + boundary (U1)', () => {
  it('401 when unauthenticated', async () => {
    currentUser = null
    expect((await GET(req())).status).toBe(401)
  })

  it('400 when workspace_id is missing', async () => {
    const r = { url: 'http://localhost/api/content-feed' } as never
    expect((await GET(r)).status).toBe(400)
  })

  it('403 when the actor is not authorized for the workspace (R5 isolation)', async () => {
    // An account authorized only for W asks for workspace X: the resolver denies, the
    // response is the same non-enumerating 403, and no query ever runs.
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: false,
      reason: 'not_authorized',
    } as never)
    const res = await GET(req())
    expect(res.status).toBe(403)
    expect(rlsFrom).not.toHaveBeenCalled()
  })

  it('queries content_outputs through the actor client, never the RLS client, with the workspace as boundary', async () => {
    const { client, queries } = makeActorClient({ contentOutputs: [coItem()] })
    authorize(client)

    const res = await GET(req())
    expect(res.status).toBe(200)

    const primary = queries.find((q) => q.table === 'content_outputs')
    expect(primary).toBeDefined()
    expect(primary!.eq).toContainEqual(['client_workspace_id', WS])
    expect(primary!.eq).toContainEqual(['is_current', true])
    // THE bug: this used to run on the RLS-bound user client.
    expect(rlsFrom).not.toHaveBeenCalled()
  })
})

describe('GET /api/content-feed — cross-staff visibility (U1)', () => {
  it('uses the generated title for text instead of the source title', async () => {
    const item = coItem({
      content: { content: { title: 'Oil and the United Arab Emirates' } },
      runs: {
        ...coItem().runs,
        format_specs: { id: 'fs-1', spec_name: 'Blog Post Long', format: 'text' },
        news: { title: 'OPEC exit reshapes regional production outlook', summary: '' },
      },
    })
    const { client } = makeActorClient({ contentOutputs: [item] })
    authorize(client)

    const body = await (await GET(req())).json()

    expect(body.items[0].title).toBe('Oil and the United Arab Emirates')
  })

  it.each([
    ['video', '30-second video'],
    ['audio', 'Audio Short'],
    ['graphic', 'Carousel 7'],
  ])('keeps the legacy Untitled fallback for %s when the source title is absent', async (format, specName) => {
    const item = coItem({
      content: { content: { title: 'Generated media title' } },
      runs: {
        ...coItem().runs,
        format_specs: { id: 'fs-1', spec_name: specName, format },
        news: { title: null, summary: '' },
      },
    })
    const { client } = makeActorClient({ contentOutputs: [item] })
    authorize(client)

    const body = await (await GET(req())).json()

    expect(body.items[0].title).toBe('Untitled')
  })

  it('ENG-1222: names a chat-made clip reel from its own headline, not Untitled', async () => {
    const headline = 'Video shows traditionally dressed robots presented with a stroller at an expo.'
    const item = coItem({
      content: { kind: 'clip_reel', modality: 'video', title: headline, headline },
      runs: {
        ...coItem().runs,
        format_specs: { id: 'fs-1', spec_name: '30-second video', format: 'video' },
        news: null,
      },
    })
    const { client } = makeActorClient({ contentOutputs: [item] })
    authorize(client)

    const body = await (await GET(req())).json()

    expect(body.items[0].title).toBe(headline)
  })

  it('names a carousel from its cover headline when the news title is missing', async () => {
    const item = coItem({
      content: 'CAROUSEL_FORMAT',
      carousel_copy: {
        slides: [{ source_content: { headline: 'E311 drops to 100km/h—101 gets you fined' } }],
      },
      runs: {
        ...coItem().runs,
        format_specs: { id: 'fs-1', spec_name: 'Carousel 7', format: 'graphic' },
        news: { title: null, summary: '' },
      },
    })
    const { client } = makeActorClient({ contentOutputs: [item] })
    authorize(client)

    const body = await (await GET(req())).json()

    expect(body.items[0].title).toBe('E311 drops to 100km/h—101 gets you fined')
  })

  it('ENG-1561: a staff viewer gets the style set name from the run, anyone else does not', async () => {
    const item = coItem({ runs: { ...coItem().runs, metadata: { style_choice: { setId: 's1', name: 'Clean Arc', reason: 'Matched Serious news.', source: 'match' } } } })
    const staff = makeActorClient({ contentOutputs: [item] })
    authorize(Object.assign(staff.client as object, { rpc: vi.fn(async () => ({ data: true, error: null })) }) as never)
    let body = await (await GET(req())).json()
    expect(body.items[0].styleSetName).toBe('Clean Arc')

    const other = makeActorClient({ contentOutputs: [item] })
    authorize(Object.assign(other.client as object, { rpc: vi.fn(async () => ({ data: false, error: null })) }) as never)
    body = await (await GET(req())).json()
    expect(body.items[0].styleSetName).toBeNull()
  })

  it("R1: a staff co-viewer sees content whose run a colleague triggered", async () => {
    const { client } = makeActorClient({ contentOutputs: [coItem()] })
    authorize(client)

    const res = await GET(req())
    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].title).toBe('Colleague piece')
  })

  it('lists every version of one piece on that piece', async () => {
    const { client } = makeActorClient({
      contentOutputs: [coItem({
        content_log: [
          { version: 1, generatedAt: '2026-10-15T05:08:00.000Z', createdBy: 'Uzair', createdByKind: 'staff', rejection: null, changed: null, nextVersion: 2 },
          { version: 2, generatedAt: '2026-10-15T05:16:00.000Z', createdBy: 'Uzair', createdByKind: 'staff', rejection: null, changed: 'Redid slide 1.', previousVersion: 1, key: 'variant:v-2' },
        ],
      })],
    })
    authorize(client)

    const body = await (await GET(req())).json()

    expect(body.items).toHaveLength(1)
    expect(body.items[0].contentLog).toMatchObject([
      { version: 1, nextVersion: 2 },
      { version: 2, previousVersion: 1, changed: 'Redid slide 1.' },
    ])
  })

  it("R2: chat-scoped — the co-viewer sees a colleague's content in the colleague's thread", async () => {
    const { client, queries } = makeActorClient({ contentOutputs: [coItem()] })
    authorize(client)

    const res = await GET(req({ conversation_id: CONV_A }))
    const body = await res.json()
    expect(body.items).toHaveLength(1)
    const primary = queries.find((q) => q.table === 'content_outputs')!
    expect(primary.eq).toContainEqual(['runs.conversation_id', CONV_A])
  })

  it('solo preserved: the viewer still sees their own content exactly as before', async () => {
    const own = coItem({
      id: 'co-own',
      runs: { ...coItem().runs, publisher_id: 'staff-b' },
    })
    const { client } = makeActorClient({ contentOutputs: [own] })
    authorize(client)

    const res = await GET(req())
    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('co-own')
  })

  it('ignores a malformed conversation_id rather than filtering on it (injection guard stays)', async () => {
    const { client, queries } = makeActorClient({ contentOutputs: [coItem()] })
    authorize(client)

    const res = await GET(req({ conversation_id: 'not-a-uuid' }))
    expect(res.status).toBe(200)
    const primary = queries.find((q) => q.table === 'content_outputs')!
    expect(primary.eq.find(([k]) => k === 'runs.conversation_id')).toBeUndefined()
  })

  it('source=automation still short-circuits on the actor client when no automation tasks exist', async () => {
    const { client, queries } = makeActorClient({ agentTasks: [] })
    authorize(client)

    const res = await GET(req({ source: 'automation' }))
    const body = await res.json()
    expect(body.items).toEqual([])
    // The automation id-set lookup ran on the actor client; the primary content query was
    // built but abandoned before execution — it never hit the DB.
    expect(queries.some((q) => q.table === 'agent_tasks')).toBe(true)
    expect(queries.some((q) => q.table === 'content_outputs' && q.awaited)).toBe(false)
  })

  it('source=automation WITH a matching task: item carries fromAutomation AND creator, with no second agent_tasks query', async () => {
    const { client, queries } = makeActorClient({
      agentTasks: [{ conversation_id: CONV_A, trigger_type: 'automation' }],
      contentOutputs: [coItem()],
      publishers: [publisher('staff-a')],
    })
    authorize(client)

    const body = await (await GET(req({ source: 'automation' }))).json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].fromAutomation).toBe(true)
    expect(body.items[0].creator.name).toBe('Alice A')
    // The automation id-set lookup ran once (early); the parallel enrichment block reuses it.
    expect(queries.filter((q) => q.table === 'agent_tasks')).toHaveLength(1)
    expect(queries.filter((q) => q.table === 'publishers')).toHaveLength(1)
  })
})

describe('GET /api/content-feed — creator attribution (U2)', () => {
  it("R4: an item produced by staff A carries creator.name = A's display name", async () => {
    const { client } = makeActorClient({
      contentOutputs: [coItem()],
      publishers: [publisher('staff-a', { avatar_url: 'https://cdn.example/alice.png' })],
    })
    authorize(client)

    const body = await (await GET(req())).json()
    expect(body.items[0].creator).toEqual({
      id: 'staff-a',
      name: 'Alice A',
      avatarUrl: 'https://cdn.example/alice.png',
    })
  })

  it('resolves multiple creators for the page in ONE batch publishers query (no N+1)', async () => {
    const itemA = coItem()
    const itemB = coItem({
      id: 'co-2',
      run_id: 'run-2',
      runs: { ...coItem().runs, id: 'run-2', publisher_id: 'staff-c' },
    })
    const { client, queries } = makeActorClient({
      contentOutputs: [itemA, itemB],
      publishers: [
        publisher('staff-a'),
        publisher('staff-c', { display_name: 'Carol C' }),
      ],
    })
    authorize(client)

    const body = await (await GET(req())).json()
    expect(body.items[0].creator.name).toBe('Alice A')
    expect(body.items[1].creator.name).toBe('Carol C')

    const pubQueries = queries.filter((q) => q.table === 'publishers')
    expect(pubQueries).toHaveLength(1)
    const inCall = pubQueries[0].in.find(([k]) => k === 'id')
    expect(inCall).toBeDefined()
    expect(new Set(inCall![1] as string[])).toEqual(new Set(['staff-a', 'staff-c']))
  })

  it('falls back to `name` when display_name is null', async () => {
    const { client } = makeActorClient({
      contentOutputs: [coItem()],
      publishers: [publisher('staff-a', { display_name: null, name: 'Alice Fallback' })],
    })
    authorize(client)

    const body = await (await GET(req())).json()
    expect(body.items[0].creator).toEqual({
      id: 'staff-a',
      name: 'Alice Fallback',
      avatarUrl: null,
    })
  })

  it('missing/unresolvable publisher → creator is null, no crash', async () => {
    const { client } = makeActorClient({
      contentOutputs: [coItem()],
      publishers: [], // deleted account / legacy row
    })
    authorize(client)

    const body = await (await GET(req())).json()
    expect(body.items[0].creator).toBeNull()
  })

  it('null publisher_id (legacy run) → creator is null and no publishers query runs', async () => {
    const legacy = coItem({
      runs: { ...coItem().runs, publisher_id: null },
    })
    const { client, queries } = makeActorClient({ contentOutputs: [legacy] })
    authorize(client)

    const body = await (await GET(req())).json()
    expect(body.items[0].creator).toBeNull()
    expect(queries.some((q) => q.table === 'publishers')).toBe(false)
  })

  it("falls back to 'Unknown' when BOTH display_name and name are null", async () => {
    const { client } = makeActorClient({
      contentOutputs: [coItem()],
      publishers: [publisher('staff-a', { display_name: null, name: null })],
    })
    authorize(client)

    const body = await (await GET(req())).json()
    expect(body.items[0].creator.name).toBe('Unknown')
  })
})

describe('GET /api/content-feed — error contract', () => {
  it('500s when the primary content_outputs query errors', async () => {
    const { client } = makeActorClient({ contentOutputsError: { message: 'relation dropped' } })
    authorize(client)

    const res = await GET(req())
    expect(res.status).toBe(500)
  })

  it('degrades to creator:null (never a 500) when the publishers attribution lookup errors', async () => {
    const { client } = makeActorClient({
      contentOutputs: [coItem()],
      publishersError: { message: 'postgrest down' },
    })
    authorize(client)

    const res = await GET(req())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.items[0].creator).toBeNull()
  })
})

/**
 * §15 R20 / KTD15 — a blocked piece is visible IN THE FEED, not only in the chat that made it.
 *
 * An unattended automation run has no conversation to announce into, so chat alone leaves a blocked
 * piece invisible until someone attempts a publish — and makes the week-three block-rate criterion
 * measure a queue nobody works.
 */
describe('GET /api/content-feed — §15 clearance visibility (R20)', () => {
  it('marks a violating piece as awaiting clearance on the card', async () => {
    const { client } = makeActorClient({
      contentOutputs: [coItem({ guideline_verdict: 'violated' })],
    })
    authorize(client)
    const data = await (await GET(req())).json()
    expect(data.items[0].awaitingGuidelineClearance).toBe(true)
    expect(data.items[0].guidelineVerdict).toBe('violated')
  })

  it('marks a stale_after_violation piece too — it still refuses at publish', async () => {
    const { client } = makeActorClient({
      contentOutputs: [coItem({ guideline_verdict: 'stale_after_violation' })],
    })
    authorize(client)
    const data = await (await GET(req())).json()
    expect(data.items[0].awaitingGuidelineClearance).toBe(true)
  })

  it.each(['compliant', 'judge_failed', 'not_applicable', null])('does NOT mark a %s piece', async (verdict) => {
    const { client } = makeActorClient({ contentOutputs: [coItem({ guideline_verdict: verdict })] })
    authorize(client)
    const data = await (await GET(req())).json()
    expect(data.items[0].awaitingGuidelineClearance).toBe(false)
  })

  it('filters on the VERDICT, not on review_status — the two are independent', async () => {
    // A piece can be editorially APPROVED and still §15-blocked, which is exactly the state that
    // needs finding. Filtering on review_status would never surface it.
    const { client, queries } = makeActorClient({ contentOutputs: [] })
    authorize(client)
    await GET(req({ status: 'awaiting_guideline_clearance' }))
    const primary = queries.find((q) => q.table === 'content_outputs')!
    expect(primary.in).toContainEqual(['guideline_verdict', ['violated', 'stale_after_violation']])
    expect(primary.eq.some(([col]) => col === 'review_status')).toBe(false)
  })

  it('an ordinary status filter is untouched by the new value', async () => {
    const { client, queries } = makeActorClient({ contentOutputs: [] })
    authorize(client)
    await GET(req({ status: 'approved' }))
    const primary = queries.find((q) => q.table === 'content_outputs')!
    expect(primary.eq).toContainEqual(['review_status', 'approved'])
  })

  /**
   * ENG-370 R6 / KTD4 — "not checked yet" is a THIRD state, and it fires on an eligibility
   * predicate rather than on a bare empty column.
   *
   * The trap this pins is the ENG-368 one: a NULL verdict on a row created before the check existed
   * is a fact about the calendar, not about the piece. Rendering the chip on a bare NULL would tag
   * ~94% of the live table, and a chip that fires on almost everything tells nobody anything.
   */
  describe('the "not checked yet" chip (R6)', () => {
    const ELIGIBLE = { created_at: '2026-08-19T00:00:00Z' }

    it('marks an article-text piece created after the check shipped with no verdict', async () => {
      const { client } = makeActorClient({
        contentOutputs: [coItem({ ...ELIGIBLE, guideline_verdict: null })],
      })
      authorize(client)
      expect((await (await GET(req())).json()).items[0].notCheckedYet).toBe(true)
    })

    it('marks a judge_failed piece too — the judge ran and could not decide', async () => {
      const { client } = makeActorClient({
        contentOutputs: [coItem({ ...ELIGIBLE, guideline_verdict: 'judge_failed' })],
      })
      authorize(client)
      expect((await (await GET(req())).json()).items[0].notCheckedYet).toBe(true)
    })

    it.each(['compliant', 'violated', 'stale_after_violation', 'not_applicable'])(
      'does NOT mark a %s piece — that is a real answer',
      async (verdict) => {
        const { client } = makeActorClient({
          contentOutputs: [coItem({ ...ELIGIBLE, guideline_verdict: verdict })],
        })
        authorize(client)
        expect((await (await GET(req())).json()).items[0].notCheckedYet).toBe(false)
      },
    )

    it('does NOT mark a carousel — the check never enters a format it cannot read', async () => {
      const { client } = makeActorClient({
        contentOutputs: [
          coItem({
            ...ELIGIBLE,
            guideline_verdict: null,
            runs: {
              ...coItem().runs,
              format_specs: { id: 'fs-2', spec_name: 'Carousel 7', format: 'carousel' },
            },
          }),
        ],
      })
      authorize(client)
      expect((await (await GET(req())).json()).items[0].notCheckedYet).toBe(false)
    })

    it('does NOT mark a piece created BEFORE the check shipped', async () => {
      // The default fixture's 2026-07-22 predates the boundary — the legacy case, which is most of
      // the table and none of the chip's business.
      const { client } = makeActorClient({ contentOutputs: [coItem({ guideline_verdict: null })] })
      authorize(client)
      expect((await (await GET(req())).json()).items[0].notCheckedYet).toBe(false)
    })

    it('does NOT mark a row whose created_at cannot be read', async () => {
      // Every uncertain input answers "no chip": a missing chip on an unchecked piece is a gap in
      // the data; a chip on a piece that passed reads as a defect in the product.
      const { client } = makeActorClient({
        contentOutputs: [coItem({ created_at: 'not-a-timestamp', guideline_verdict: null })],
      })
      authorize(client)
      expect((await (await GET(req())).json()).items[0].notCheckedYet).toBe(false)
    })
  })
})

describe('GET /api/content-feed — ENG-365: the confidence score is gone', () => {
  it('drops confidenceScore from the payload even when the row still stores a 45', async () => {
    // The column and its 238 stored `45`s stay in the database — nothing reads them. What must not
    // survive is a key on the response, because that is what a card or a caller could render.
    const { client, queries } = makeActorClient({
      contentOutputs: [coItem({ confidence_score: 45, article_requirements_status: 'flagged' })],
    })
    authorize(client)

    const data = await (await GET(req())).json()

    expect(data.items[0]).not.toHaveProperty('confidenceScore')
    // …and the column is no longer even read.
    const primary = queries.find((q) => q.table === 'content_outputs')!
    expect(primary.select).not.toMatch(/confidence_score/)

    // The neighbouring keys in the same mapped object are untouched — a removal, not a rewrite.
    expect(data.items[0].requirementsStatus).toBe('flagged')
    expect(data.items[0].reviewedBy).toBeNull()
    expect(data.items[0].reviewedAt).toBeNull()
    expect(data.items[0].rejectionReason).toBeNull()
  })
})


/**
 * ENG-552 item 3 — the Published filter reads the SOCIAL record, not `review_status`.
 *
 * No social publish surface writes `review_status = 'published'`, so a piece the morning routine
 * posted to Instagram stays `approved`. The decision was not to start flipping that column — that
 * would be a third writer for one fact — so the filter reads `content_output_posts` instead.
 */
describe('GET /api/content-feed — the Published filter (ENG-552)', () => {
  it('BOUNDS the id set it inlines into the query — the `.in()` URL-limit rule', async () => {
    // Every id lands in `id.in.(…)` on a GET. Three hundred UUIDs is an 11 KB query string, which
    // the gateway rejects: the Published tab would 500 for exactly the clients who publish most.
    const posts = Array.from({ length: 500 }, (_, i) => ({ content_output_id: `co-${i}` }))
    const { client, queries } = makeActorClient({ contentOutputs: [coItem()], contentOutputPosts: posts })
    authorize(client)

    await GET(req({ status: 'published' }))

    const postsQuery = queries.find((q) => q.table === 'content_output_posts')!
    expect(postsQuery.limit.length).toBeGreaterThan(0)
    expect(Math.max(...postsQuery.limit)).toBeLessThanOrEqual(200)
  })

  it('matches the social record OR the internal dry run, never review_status alone', async () => {
    const { client, queries } = makeActorClient({
      contentOutputs: [coItem({ review_status: 'approved' })],
      contentOutputPosts: [{ content_output_id: 'co-1' }],
    })
    authorize(client)

    const res = await GET(req({ status: 'published' }))
    const body = await res.json()

    const feedQuery = queries.find((q) => q.table === 'content_outputs' && q.awaited)!
    expect(feedQuery.or.join(' ')).toMatch(/review_status\.eq\.published/)
    expect(feedQuery.or.join(' ')).toMatch(/id\.in\.\(co-1\)/)
    expect(body.items[0].sociallyPublished).toBe(true)
  })

  it('REPORTS a failed lookup instead of rendering an empty Published tab', async () => {
    // The fallback is `review_status = 'published'`, which for a routine-driven workspace matches
    // nothing — so an empty tab would read as "nothing has ever gone out". A momentary error is a
    // truthful answer; silence is not.
    const { client } = makeActorClient({
      contentOutputs: [coItem()],
      contentOutputPostsError: { message: 'connection reset' },
    })
    authorize(client)

    const res = await GET(req({ status: 'published' }))
    expect(res.status).toBe(503)
    expect((await res.json()).error).toMatch(/could not check what has gone out/i)
  })

  it('does not pay for the lookup on the ordinary feed', async () => {
    const { client, queries } = makeActorClient({ contentOutputs: [coItem()] })
    authorize(client)

    const res = await GET(req())
    expect(queries.some((q) => q.table === 'content_output_posts')).toBe(false)
    // `null` is "not checked on this request", never "no".
    expect((await res.json()).items[0].sociallyPublished).toBeNull()
  })
})

// ENG-1498 — a piece only MARKED published must not read like one that went out.
describe('GET /api/content-feed — marked-published pieces say whether they were posted', () => {
  it('checks this page’s published pieces and reports one with no social post as not posted', async () => {
    const { client, queries } = makeActorClient({
      contentOutputs: [coItem({ review_status: 'published' })],
      contentOutputPosts: [],
    })
    authorize(client)

    const res = await GET(req())
    const postsQuery = queries.find((q) => q.table === 'content_output_posts')
    expect(postsQuery).toBeTruthy()
    expect((await res.json()).items[0].sociallyPublished).toBe(false)
  })

  it('reports a published piece with a completed social post as posted', async () => {
    const { client } = makeActorClient({
      contentOutputs: [coItem({ review_status: 'published' })],
      contentOutputPosts: [{ content_output_id: 'co-1' }],
    })
    authorize(client)

    const res = await GET(req())
    expect((await res.json()).items[0].sociallyPublished).toBe(true)
  })

  it('leaves it unchecked (null) when the lookup fails, never "not posted"', async () => {
    const { client } = makeActorClient({
      contentOutputs: [coItem({ review_status: 'published' })],
      contentOutputPostsError: { message: 'connection reset' },
    })
    authorize(client)

    const res = await GET(req())
    expect(res.status).toBe(200)
    expect((await res.json()).items[0].sociallyPublished).toBeNull()
  })
})

describe('GET /api/content-feed — keyset pagination (ENG-651)', () => {
  const CURSOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const CURSOR_TS = '2026-07-22T00:00:00Z'
  const cursorToken = Buffer.from(`${CURSOR_TS}|${CURSOR_ID}`).toString('base64')
  const offsetCursor = Buffer.from(`2026-07-22T00:00:00+00:00|${CURSOR_ID}`).toString('base64')

  it('keeps the workspace + is_current boundary and never uses OFFSET', async () => {
    const { client, queries } = makeActorClient({ contentOutputs: [coItem()] })
    authorize(client)

    const res = await GET(req())
    expect(res.status).toBe(200)
    const primary = queries.find((q) => q.table === 'content_outputs')
    expect(primary!.eq).toContainEqual(['client_workspace_id', WS])
    expect(primary!.eq).toContainEqual(['is_current', true])
    expect(primary!.range).toEqual([])
    expect(primary!.order).toEqual([
      ['created_at', { ascending: false }],
      ['id', { ascending: false }],
    ])
  })

  it('seeks on (created_at, id), not a timestamp-only lt', async () => {
    const { client, queries } = makeActorClient({
      contentOutputs: [coItem(), coItem({ id: 'co-2', created_at: '2026-07-21T00:00:00Z' })],
    })
    authorize(client)

    const res = await GET(req({ cursor: cursorToken, limit: '1' }))
    expect(res.status).toBe(200)
    const primary = queries.find((q) => q.table === 'content_outputs')
    expect(primary!.lt).toEqual([])
    expect(primary!.or).toContain(
      `created_at.lt.${CURSOR_TS},and(created_at.eq.${CURSOR_TS},id.lt.${CURSOR_ID})`,
    )
    expect(primary!.range).toEqual([])
  })

  it('accepts a +00:00 cursor the old regex would ignore', async () => {
    const { client, queries } = makeActorClient({ contentOutputs: [coItem()] })
    authorize(client)

    await GET(req({ cursor: offsetCursor }))
    const primary = queries.find((q) => q.table === 'content_outputs')
    expect(primary!.or).toContain(
      `created_at.lt.${CURSOR_TS},and(created_at.eq.${CURSOR_TS},id.lt.${CURSOR_ID})`,
    )
  })

  it('ignores an invalid cursor and still returns page 1', async () => {
    const { client, queries } = makeActorClient({ contentOutputs: [coItem()] })
    authorize(client)

    const res = await GET(req({ cursor: '%%%not-base64%%%' }))
    expect(res.status).toBe(200)
    const primary = queries.find((q) => q.table === 'content_outputs')
    expect(primary!.or).toEqual([])
    expect(primary!.lt).toEqual([])
    expect((await res.json()).items).toHaveLength(1)
  })

  it('returns a composite nextCursor from the last item on the page', async () => {
    const { client } = makeActorClient({
      contentOutputs: [
        coItem({ id: '11111111-1111-4111-8111-111111111111', created_at: '2026-07-22T00:00:00Z' }),
        coItem({ id: '22222222-2222-4222-8222-222222222222', created_at: '2026-07-21T00:00:00Z' }),
      ],
    })
    authorize(client)

    const body = await (await GET(req({ limit: '1' }))).json()
    expect(body.hasMore).toBe(true)
    expect(body.nextCursor).toBe(
      Buffer.from('2026-07-22T00:00:00Z|11111111-1111-4111-8111-111111111111').toString('base64'),
    )
  })
})

describe('GET /api/content-feed — compliance piece join (ENG-147)', () => {
  it('does not join compliance_pieces on an unregulated workspace', async () => {
    const { client, queries } = makeActorClient({ contentOutputs: [coItem()] })
    authorize(client)

    const body = await (await GET(req())).json()
    expect(queries.some((q) => q.table === 'compliance_pieces')).toBe(false)
    expect(body.items[0].compliancePieceId).toBeNull()
    expect(body.canRetract).toBe(false)
  })

  it('joins the bound piece by content_output_id when the workspace is regulated', async () => {
    vi.mocked(isRegulatedWorkspace).mockResolvedValueOnce(true)
    const { client, queries } = makeActorClient({
      contentOutputs: [coItem({ review_status: 'approved' })],
      compliancePieces: [{ id: 'cp-1', content_output_id: 'co-1', status: 'published' }],
      publishers: [{ id: 'staff-b', is_staff: true, display_name: 'Staff', name: 'Staff', avatar_url: null }],
    })
    authorize(client)

    const body = await (await GET(req())).json()
    const pieceQuery = queries.find((q) => q.table === 'compliance_pieces')
    expect(pieceQuery?.in).toContainEqual(['content_output_id', ['co-1']])
    expect(body.items[0].compliancePieceId).toBe('cp-1')
    expect(body.items[0].compliancePieceStatus).toBe('published')
    expect(body.canRetract).toBe(true)
  })
})

describe('GET /api/content-feed — image count (ENG-1073)', () => {
  it('counts the generated images so the client view can label a carousel', async () => {
    const { client } = makeActorClient({
      contentOutputs: [
        coItem({ id: 'co-1', generated_image_urls: ['a.png', 'b.png', 'c.png'] }),
        coItem({ id: 'co-2', generated_image_urls: null }),
        coItem({ id: 'co-3', generated_image_urls: { not: 'an array' } }),
      ],
    })
    authorize(client)

    const body = await (await GET(req())).json()
    expect(body.items.map((i: { imageCount: number }) => i.imageCount)).toEqual([3, 0, 0])
  })
})

describe('ENG-588 (1a) — slide, hero and version pictures go out signed', () => {
  const ORIGIN = 'https://proj.supabase.co'
  const pub = (bucket: string, path: string) => `${ORIGIN}/storage/v1/object/public/${bucket}/${path}`
  const sig = (bucket: string, path: string) => `${ORIGIN}/storage/v1/object/sign/${bucket}/${path}?token=t`

  beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN))
  afterEach(() => vi.unstubAllEnvs())

  it('signs the thumbnail, the hero and each version’s slides in one call per bucket', async () => {
    const calls: Array<{ bucket: string; paths: string[]; ttl: number }> = []
    const { client } = makeActorClient({
      contentOutputs: [coItem({
        generated_image_urls: [pub('A47', 'CarouselVariants/run-1/v-2/slide-1.png')],
        hero_image: { status: 'completed', image_url: pub('hero-images', 'run-1/hero-v1.png') },
        content_log: [
          { version: 1, generatedAt: '2026-10-15T05:08:00.000Z', createdBy: 'Uzair', createdByKind: 'staff', rejection: null, changed: null, nextVersion: 2, key: 'variant:v-1' },
          { version: 2, generatedAt: '2026-10-15T05:16:00.000Z', createdBy: 'Uzair', createdByKind: 'staff', rejection: null, changed: 'Redid slide 1.', previousVersion: 1, key: 'variant:v-2' },
        ],
      })],
    })
    const recorded = { table: 'content_render_variants', eq: [], in: [], lt: [], limit: [], or: [], order: [], range: [], awaited: false, select: null }
    const variants = [
      { id: 'v-1', content_output_id: 'co-1', image_urls: [pub('A47', 'CarouselVariants/run-1/v-1/slide-1.png')] },
      { id: 'v-2', content_output_id: 'co-1', image_urls: [pub('A47', 'CarouselVariants/run-1/v-2/slide-1.png')] },
    ]
    const actorClient = {
      from: (table: string) => (table === 'content_render_variants' ? makeQuery(variants, recorded) : (client as unknown as { from: (t: string) => unknown }).from(table)),
      storage: {
        from: (bucket: string) => ({
          createSignedUrls: async (paths: string[], ttl: number) => {
            calls.push({ bucket, paths, ttl })
            return { data: paths.map((path) => ({ path, signedUrl: sig(bucket, path), error: null })), error: null }
          },
        }),
      },
    }
    authorize(actorClient as never)

    const body = await (await GET(req())).json()
    const item = body.items[0]
    expect(JSON.stringify(body)).not.toMatch(/\/object\/public\/(A47|hero-images)\//)
    expect(item.thumbnailUrl).toBe(sig('A47', 'CarouselVariants/run-1/v-2/slide-1.png'))
    expect(item.heroImage.image_url).toBe(sig('hero-images', 'run-1/hero-v1.png'))
    expect(item.contentLog.map((entry: { imageUrls: string[] }) => entry.imageUrls)).toEqual([
      [sig('A47', 'CarouselVariants/run-1/v-1/slide-1.png')],
      [sig('A47', 'CarouselVariants/run-1/v-2/slide-1.png')],
    ])
    expect(calls.map((c) => c.bucket).sort()).toEqual(['A47', 'hero-images'])
    expect(calls.every((c) => c.ttl === 3600)).toBe(true)
  })

  it("never signs a rejection reason, nor a picture outside this page's runs", async () => {
    const calls: string[][] = []
    const own = pub('A47', 'CarouselVariants/run-1/v-1/slide-1.png')
    const foreign = pub('A47', 'CarouselVariants/run-9/v-1/slide-1.png')
    const { client } = makeActorClient({
      contentOutputs: [coItem({ generated_image_urls: [foreign], rejection_reason: `Use ${own}`, review_status: 'rejected' })],
    })
    const actorClient = Object.assign(client as object, {
      storage: { from: () => ({ createSignedUrls: async (paths: string[]) => { calls.push(paths); return { data: [], error: null } } }) },
    })
    authorize(actorClient as never)

    const item = (await (await GET(req())).json()).items[0]
    expect(item.rejectionReason).toBe(`Use ${own}`)
    expect(item.thumbnailUrl).toBe(foreign)
    expect(calls).toEqual([])
  })

  it("signs a video carousel's slides from its carousel's run, read in this workspace only", async () => {
    const CAROUSEL = '44444444-4444-4444-4444-444444444444'
    const slide = pub('A47', 'CarouselVariants/run-src/v-1/slide-2.png')
    const { client } = makeActorClient({
      contentOutputs: [coItem({ content: { title: 'Video carousel', kind: 'video_carousel', video_carousel_of: CAROUSEL }, generated_image_urls: [slide] })],
    })
    const base = client as unknown as { from: (t: string) => Record<string, unknown> }
    const sourceRead = { table: 'content_outputs', eq: [], in: [], lt: [], limit: [], or: [], order: [], range: [], awaited: false, select: null } as RecordedQuery
    const actorClient = {
      from: (table: string) => {
        const q = base.from(table)
        if (table !== 'content_outputs') return q
        const select = q.select as (columns?: string) => unknown
        q.select = (columns?: string) => (columns === 'run_id' ? (makeQuery([{ run_id: 'run-src' }], sourceRead).select as (c?: string) => unknown)(columns) : select(columns))
        return q
      },
      storage: {
        from: (bucket: string) => ({
          createSignedUrls: async (paths: string[]) => ({ data: paths.map((path) => ({ path, signedUrl: sig(bucket, path), error: null })), error: null }),
        }),
      },
    }
    authorize(actorClient as never)

    const item = (await (await GET(req())).json()).items[0]
    expect(item.thumbnailUrl).toBe(sig('A47', 'CarouselVariants/run-src/v-1/slide-2.png'))
    expect(sourceRead.in).toEqual([['id', [CAROUSEL]]])
    expect(sourceRead.eq).toContainEqual(['client_workspace_id', WS])
  })
})

describe('GET /api/content-feed — a client rule still broken rides the card (ENG-1821)', () => {
  const lessonRow = (id: string, text: string) => ({
    id, rule_text: text, status: 'applied', targets: ['copy'], check_spec: { bans: [] }, hit_count: 1,
    last_seen_at: '2026-11-02T00:00:00Z', evidence: [], rule_key: text.toLowerCase(), resolved_at: '2026-11-02T00:00:00Z',
  })
  const flagged = {
    version: 1, status: 'flagged', lessonIds: ['l-on', 'l-undone'],
    violations: [
      { lessonId: 'l-on', lesson: 'Every story needs a clear Malaysia angle.', quote: null, kind: 'judged' },
      { lessonId: 'l-undone', lesson: 'An undone lesson.', quote: null, kind: 'judged' },
    ],
  }

  it('names the active lessons a flagged piece breaks, and selects the record to do it', async () => {
    const { client, queries } = makeActorClient({
      contentOutputs: [coItem({ lesson_check: flagged }), coItem({ id: 'co-2', lesson_check: { version: 1, status: 'passed', violations: [] } })],
      lessons: [lessonRow('l-on', 'Every story needs a clear Malaysia angle.')],
    })
    authorize(client)
    const body = await (await GET(req())).json()

    expect(body.items.find((i: { id: string }) => i.id === 'co-1').brokenLessons).toEqual(['Every story needs a clear Malaysia angle.'])
    expect(body.items.find((i: { id: string }) => i.id === 'co-2').brokenLessons).toEqual([])
    expect(queries.find((q) => q.table === 'content_outputs')?.select).toMatch(/lesson_check/)
    const lessonRead = queries.find((q) => q.table === 'workspace_learning_rules')
    expect(lessonRead?.eq).toEqual(expect.arrayContaining([['client_workspace_id', WS], ['status', 'applied']]))
  })

  it('does not read the lessons when no piece on the page was checked', async () => {
    const { client, queries } = makeActorClient({ contentOutputs: [coItem()] })
    authorize(client)
    const body = await (await GET(req())).json()
    expect(body.items[0].brokenLessons).toEqual([])
    expect(queries.some((q) => q.table === 'workspace_learning_rules')).toBe(false)
  })
})
