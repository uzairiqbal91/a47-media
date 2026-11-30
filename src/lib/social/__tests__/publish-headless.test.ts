/**
 * ENG-536 — the unattended publisher: the write it performs, and every gate it refuses on.
 *
 * ─── The one test that would have caught the shipped defect ───
 *
 * The agent's `executePublishContent` upserted `content_output_posts` with `status: 'pending'` and
 * no `publisher_id`. Both are constraint violations — `status` has a CHECK of
 * `queued|uploading|completed|failed`, `publisher_id` is NOT NULL — so the write failed on every
 * call, and the executor then flipped `review_status` to `'published'` anyway, without contacting
 * Post for Me. Nothing caught it because no test asserted WHAT WAS WRITTEN: a test that stubbed the
 * table double would have passed against the broken code, and a test that only checked the returned
 * status would have passed too.
 *
 * So the first block below asserts the RPC BY NAME AND ARGUMENT. `try_claim_post_upload` is the
 * only correct write for this table, and the two arguments the defect got wrong are the two pinned.
 *
 * ─── Why a fake Supabase client rather than module mocks for the gates ───
 *
 * The gates are the subject. Each refusal test moves exactly one thing — the review status, the
 * source array, the QA snapshot, the connection rows — and asserts the code that comes back. The
 * loaders and the compliance guard ARE mocked, because they have their own coverage and because
 * driving `verifyContentOutputWorkspace`'s hand-written select through a double would test the
 * double. `extractPfmError` and `isTokenExpiredError` stay REAL: the indeterminate/failed split at
 * the submission seam is decided by them, and a stub would decide it for us.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ENG-2382: the connection check has its own tests; here it is ok unless a test says otherwise.
vi.mock('@/lib/social/connection-ownership', async (io) => ({
  ...(await io<typeof import('@/lib/social/connection-ownership')>()),
  verifyPostingConnection: vi.fn(async () => 'ok'),
}))
vi.mock('@/lib/social/verify-ownership', async (io) => ({
  ...(await io<typeof import('@/lib/social/verify-ownership')>()),
  verifyContentOutputWorkspace: vi.fn(),
  verifyContentOutputOwnership: vi.fn(),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (io) => ({
  ...(await io<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: vi.fn(),
}))
// `publishBlockedToHttp` and `PublishBlockedError` stay REAL so the compliance refusal carries the
// guard's own reason rather than a copy of it.
vi.mock('@/lib/compliance/publish-guard', async (io) => ({
  ...(await io<typeof import('@/lib/compliance/publish-guard')>()),
  assertPublishAllowed: vi.fn(),
}))
vi.mock('@/lib/compliance/publish-state', () => ({ beginPublishing: vi.fn(), rollupFromPosts: vi.fn() }))
vi.mock('@/lib/social/postforme-client', async (io) => ({
  ...(await io<typeof import('@/lib/social/postforme-client')>()),
  createPost: vi.fn(),
}))
vi.mock('@/lib/social/prepare-media', async (io) => ({
  ...(await io<typeof import('@/lib/social/prepare-media')>()),
  prepareMediaForPostForMe: vi.fn(async (url: string) => `${url}?signed=1`),
}))
vi.mock('@/lib/net/safe-fetch', async (io) => ({
  ...(await io<typeof import('@/lib/net/safe-fetch')>()),
  safeFetch: vi.fn(async () => new Response(null, { status: 200 })),
}))
vi.mock('@/lib/content/publish-refusals', () => ({ recordPublishRefusal: vi.fn(async () => undefined) }))
// ENG-1666 — nothing is booked on Today unless a test says so; its own lookups are covered in scheduled-slot.test.
vi.mock('@/lib/editorial/scheduled-slot', async (io) => ({
  ...(await io<typeof import('@/lib/editorial/scheduled-slot')>()),
  scheduledSlotFor: vi.fn(async () => null),
}))
// ENG-989 — the workspace's CURRENTLY active lessons; each test sets them.
vi.mock('@/lib/learning/lessons', async (io) => ({
  ...(await io<typeof import('@/lib/learning/lessons')>()),
  loadActiveLessonIds: vi.fn(async () => new Set<string>()),
}))

import { verifyContentOutputWorkspace } from '@/lib/social/verify-ownership'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { assertPublishAllowed, PublishBlockedError } from '@/lib/compliance/publish-guard'
import { beginPublishing } from '@/lib/compliance/publish-state'
import { createPost } from '@/lib/social/postforme-client'
import { verifyPostingConnection } from '@/lib/social/connection-ownership'
import { prepareMediaForPostForMe } from '@/lib/social/prepare-media'
import { recordPublishRefusal } from '@/lib/content/publish-refusals'
import { loadActiveLessonIds } from '@/lib/learning/lessons'
import { scheduledSlotFor } from '@/lib/editorial/scheduled-slot'
import {
  preparePublish,
  publishContentOutputHeadless,
  resolveMedia,
  type PublishHeadlessInput,
} from '@/lib/social/publish-headless'

const WORKSPACE = 'ws-client-1'
const OUTPUT_ID = 'co-1'
const DECIDER = 'user-decider'
const OWNER = 'user-routine-owner'

/** A single-picture graphic output (a 1-slide carousel). `creative` keeps the source gate and claim check no-ops. */
const GRAPHIC_OUTPUT = {
  id: OUTPUT_ID,
  run_id: 'run-1',
  client_workspace_id: WORKSPACE,
  review_status: 'approved',
  content_class: 'creative',
  research_derived: false,
  sources: [],
  content: 'CAROUSEL_FORMAT',
  generated_image_urls: ['https://cdn.example/a.png'],
}

const CAROUSEL_OUTPUT = {
  ...GRAPHIC_OUTPUT,
  content: 'CAROUSEL_FORMAT',
  generated_image_urls: ['https://cdn.example/1.png', 'https://cdn.example/2.png'],
}

/** A QA snapshot whose STATUS is a hard blocker. */
const FAILED_QA = {
  status: 'failed',
  renderedCount: 5,
  expectedCount: 5,
  reasonCodes: ['body_overflow'],
  safeSummary: 'two slides overflowed',
}

interface ClientOptions {
  format?: string
  specName?: string
  /** `null` = no connection; an object = one row; `'ambiguous'` = maybeSingle errors (>1 row). */
  connection?: { postforme_account_id: string } | null | 'ambiguous' | 'two_rows'
  claim?: boolean
  /** A compliance jurisdiction configured for the workspace. */
  regulated?: boolean
  /** The `content_outputs` row a direct read returns (ENG-987's who-approved-it read). */
  contentOutput?: Record<string, unknown> | null
  /** ENG-2325 — the same row once the slot has been claimed, when it changed in between. */
  contentOutputAfterClaim?: Record<string, unknown> | null
  /** ENG-989 — the `content_outputs` check read fails. */
  contentOutputReadError?: boolean
  /** ENG-2489 — `false`: the approval compare-and-swap matches no row (someone changed the piece first). */
  approvalCasWins?: boolean
  /** ENG-2492 — `runs.publisher_id` of the piece's own run, and the rows the picture-owner read returns. */
  runPublisherId?: string
  runRows?: Array<{ id: string; publisher_id: string }>
  runsReadError?: boolean
}

/**
 * Records every filter, update and RPC, per table. The plain identity-function doubles used
 * elsewhere in this repo cannot tell `client_workspace_id = ws` from
 * `publisher_id = user AND client_workspace_id IS NULL`, which is exactly the distinction the
 * disconnect scope turns on.
 */
function makeClient(options: ClientOptions = {}) {
  const format = options.format ?? 'graphic'
  const specName = options.specName ?? 'Single-page carousel'
  const filters: Record<string, Array<[string, unknown]>> = {}
  const updates: Array<{ table: string; payload: Record<string, unknown> }> = []
  const inserts: Array<{ table: string; payload: unknown }> = []
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = []

  function rowFor(table: string): unknown {
    switch (table) {
      case 'runs':
        return { format_specs: { format, spec_name: specName }, ...(options.runPublisherId ? { publisher_id: options.runPublisherId } : {}) }
      case 'social_connections':
        return typeof options.connection === 'string' ? null : options.connection ?? null
      case 'content_output_posts':
        return { id: 'post-row-1' }
      case 'compliance_workspace_config':
        return options.regulated ? { jurisdiction: 'UAE' } : null
      // ENG-1862 — the approval is read again after the claim; an approved piece unless a test says.
      case 'content_outputs':
        if (options.contentOutputAfterClaim !== undefined && rpcCalls.some((call) => call.name === 'try_claim_post_upload')) {
          return options.contentOutputAfterClaim
        }
        return options.contentOutput === null ? null : { review_status: 'approved', ...(options.contentOutput ?? {}) }
      default:
        return null
    }
  }

  const client = {
    from(table: string) {
      filters[table] ??= []
      const builder: Record<string, unknown> = {}
      let isUpdate = false
      builder.select = () => builder
      builder.insert = (payload: unknown) => {
        inserts.push({ table, payload })
        return builder
      }
      builder.update = (payload: Record<string, unknown>) => {
        updates.push({ table, payload })
        isUpdate = true
        return builder
      }
      builder.in = (column: string, value: unknown) => {
        filters[table].push([column, value])
        return builder
      }
      builder.eq = (column: string, value: unknown) => {
        filters[table].push([column, value])
        return builder
      }
      builder.is = (column: string, value: unknown) => {
        filters[table].push([column, value])
        return builder
      }
      builder.single = async () => ({ data: rowFor(table), error: null })
      builder.maybeSingle = async () =>
        isUpdate && table === 'content_outputs'
          ? { data: options.approvalCasWins === false ? null : { id: OUTPUT_ID }, error: null }
          : table === 'social_connections' && typeof options.connection === 'string'
          ? { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', ...(options.connection === 'two_rows' ? { code: 'PGRST116' } : {}) } }
          : table === 'content_outputs' && options.contentOutputReadError
            ? { data: null, error: { message: 'connection reset' } }
            : { data: rowFor(table), error: null }
      // Awaited directly (the `.update(...).eq(...)` writes and the notification insert).
      builder.then = (resolve: (value: { data: unknown; error: unknown }) => unknown) =>
        Promise.resolve(resolve(
          table === 'runs' && options.runsReadError
            ? { data: null, error: { message: 'connection reset' } }
            : { data: table === 'runs' ? options.runRows ?? null : null, error: null },
        ))
      return builder
    },
    async rpc(name: string, args: Record<string, unknown>) {
      rpcCalls.push({ name, args })
      return { data: options.claim ?? true, error: null }
    },
  }

  return { client, filters, updates, inserts, rpcCalls }
}

function input(overrides: Partial<PublishHeadlessInput> = {}): PublishHeadlessInput {
  return {
    contentOutputId: OUTPUT_ID,
    workspaceId: WORKSPACE,
    platform: 'instagram',
    actorUserId: DECIDER,
    publisherUserId: OWNER,
    reason: { kind: 'daily_routine', planId: 'plan-1', planItemId: 'item-1', decisionKind: 'human' },
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(verifyContentOutputWorkspace).mockResolvedValue(GRAPHIC_OUTPUT as never)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspace: { id: WORKSPACE, onboarding_status: 'onboarded' },
    client: {},
    workspaceId: WORKSPACE,
    actorUserId: DECIDER,
    via: 'owner',
  } as never)
  vi.mocked(assertPublishAllowed).mockResolvedValue({ regulated: false } as never)
  vi.mocked(createPost).mockResolvedValue({
    id: 'pfm-post-1',
    caption: '',
    status: 'processing',
    social_accounts: ['acct-1'],
  } as never)
})

// ─── The write ─────────────────────────────────────────────────────────────────────────────────

describe('ENG-2492 — a piece\'s pictures are its own before anything is claimed', () => {
  const OWN_RUN = 'aaaaaaaa-0000-4000-8000-000000000001'
  const OTHER_RUN = 'bbbbbbbb-0000-4000-8000-000000000002'
  const picture = (run: string) => `https://p.supabase.co/storage/v1/object/public/A47/Graphic/${run}/1.png`

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://p.supabase.co')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('a piece whose picture is in its own run posts as before', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({ ...GRAPHIC_OUTPUT, generated_image_urls: [picture(OWN_RUN)] } as never)
    const { client } = makeClient({ connection: { postforme_account_id: 'acct-1' }, runPublisherId: OWNER, runRows: [{ id: OWN_RUN, publisher_id: OWNER }] })
    expect((await preparePublish(client as never, input({ reason: { kind: 'operator' } }))).ok).toBe(true)
  })

  it('a picture of another person\'s run is refused with its own reason, before compliance and the claim', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({ ...GRAPHIC_OUTPUT, generated_image_urls: [picture(OTHER_RUN)] } as never)
    const { client, rpcCalls } = makeClient({ connection: { postforme_account_id: 'acct-1' }, runPublisherId: OWNER, runRows: [{ id: OTHER_RUN, publisher_id: 'someone-else' }] })
    const prepared = await preparePublish(client as never, input({ reason: { kind: 'operator' } }))
    expect(prepared).toMatchObject({
      ok: false,
      refusal: { code: 'media_not_own', gate: 'media' },
      http: { status: 422, body: { error: 'A picture on this content is not its own, so it was not posted.', code: 'media_not_own' } },
    })
    expect(rpcCalls).toEqual([])
    expect(assertPublishAllowed).not.toHaveBeenCalled()
    expect(createPost).not.toHaveBeenCalled()
  })

  it('a routine piece held for its caption stays held: the picture check comes after the caption gates', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      generated_image_urls: [picture(OTHER_RUN)],
      carousel_copy: { caption: 'Meet [stem names] today.', slides: [] },
    } as never)
    const { client } = makeClient({
      connection: { postforme_account_id: 'acct-1' },
      runPublisherId: OWNER,
      runsReadError: true,
      contentOutput: { review_status: 'approved', carousel_copy: { caption: 'Meet [stem names] today.', slides: [] } },
    })
    const prepared = await preparePublish(client as never, input())
    expect(prepared).toMatchObject({ ok: false, refusal: { code: 'caption_has_blank' } })
  })

  it('an owner read that fails is a try-again (503), never a pass', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({ ...GRAPHIC_OUTPUT, generated_image_urls: [picture(OWN_RUN)] } as never)
    const { client, rpcCalls } = makeClient({ connection: { postforme_account_id: 'acct-1' }, runPublisherId: OWNER, runsReadError: true })
    const prepared = await preparePublish(client as never, input({ reason: { kind: 'operator' } }))
    expect(prepared).toMatchObject({ ok: false, refusal: { code: 'media_unverified' }, http: { status: 503 } })
    expect(rpcCalls).toEqual([])
  })
})

describe('ENG-2489 — post_it approves only once the checks have passed (approveAs)', () => {
  const DRAFT = { ...GRAPHIC_OUTPUT, review_status: 'draft' }
  const postIt = (over: Partial<PublishHeadlessInput> = {}) => input({ reason: { kind: 'operator' }, approveAs: DECIDER, ...over })
  const approvalWrites = (updates: Array<{ table: string; payload: Record<string, unknown> }>) =>
    updates.filter((u) => u.table === 'content_outputs' && u.payload.review_status === 'approved')

  beforeEach(() => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue(DRAFT as never)
  })

  it('a draft passes the checks as approved, and the approval is written before compliance and the claim', async () => {
    const { client, updates, rpcCalls } = makeClient({ connection: { postforme_account_id: 'acct-1' } })
    let writesAtCompliance = -1
    vi.mocked(assertPublishAllowed).mockImplementation(async () => {
      writesAtCompliance = approvalWrites(updates).length
      return { regulated: false } as never
    })

    const prepared = await preparePublish(client as never, postIt())

    expect(prepared).toMatchObject({ ok: true, approvalStamped: true })
    expect(approvalWrites(updates)).toEqual([
      { table: 'content_outputs', payload: expect.objectContaining({ review_status: 'approved', reviewed_by: DECIDER }) },
    ])
    expect(writesAtCompliance).toBe(1)
    expect(rpcCalls.map((call) => call.name)).toEqual(['try_claim_post_upload'])
  })

  it('the same draft without approveAs is refused at the approval gate and nothing is written', async () => {
    const { client, updates } = makeClient({ connection: { postforme_account_id: 'acct-1' } })
    const prepared = await preparePublish(client as never, input({ reason: { kind: 'operator' } }))
    expect(prepared).toMatchObject({ ok: false, refusal: { code: 'approval_gate' } })
    expect(approvalWrites(updates)).toEqual([])
  })

  it('a check that refuses leaves the piece unapproved: nothing written, nothing to undo', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({ ...DRAFT, carousel_copy: { slides: [{}], render_metadata: { renderer: 'html' } } } as never)
    const { client, updates } = makeClient({ connection: { postforme_account_id: 'acct-1' } })
    const prepared = await preparePublish(client as never, postIt())
    expect(prepared).toMatchObject({ ok: false, refusal: { code: 'qa_gate' } })
    expect(prepared).not.toHaveProperty('approvalStamped')
    expect(approvalWrites(updates)).toEqual([])
  })

  it('a reject that lands while the checks run wins: refused, never overwritten, nothing claimed', async () => {
    const { client, rpcCalls } = makeClient({
      connection: { postforme_account_id: 'acct-1' },
      approvalCasWins: false,
      contentOutput: { review_status: 'rejected' },
    })
    const prepared = await preparePublish(client as never, postIt())
    expect(prepared).toMatchObject({ ok: false, refusal: { code: 'approval_gate' }, http: { status: 409, body: { code: 'approval_changed' } } })
    expect(prepared).not.toHaveProperty('approvalStamped')
    expect(rpcCalls).toEqual([])
    expect(assertPublishAllowed).not.toHaveBeenCalled()
  })

  it('someone else approving it in between is still an approval: it posts, and is not ours to undo', async () => {
    const { client } = makeClient({ connection: { postforme_account_id: 'acct-1' }, approvalCasWins: false })
    const prepared = await preparePublish(client as never, postIt())
    expect(prepared.ok).toBe(true)
    if (prepared.ok) expect(prepared.approvalStamped).toBe(false)
  })

  it('a compliance refusal after the write says so, so post_it can undo it', async () => {
    vi.mocked(assertPublishAllowed).mockRejectedValue(new PublishBlockedError('not_approved', 'Compliance has not approved this piece.'))
    const { client } = makeClient({ connection: { postforme_account_id: 'acct-1' } })
    const result = await publishContentOutputHeadless(client as never, postIt())
    expect(result).toMatchObject({ ok: false, refusal: { code: 'compliance_blocked' }, approvalStamped: true })
    expect(beginPublishing).not.toHaveBeenCalled()
  })

  it('a rejected piece is never approved by post_it', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({ ...DRAFT, review_status: 'rejected' } as never)
    const { client, updates } = makeClient({ connection: { postforme_account_id: 'acct-1' } })
    const prepared = await preparePublish(client as never, postIt())
    expect(prepared).toMatchObject({ ok: false, refusal: { code: 'approval_gate' } })
    expect(approvalWrites(updates)).toEqual([])
  })

  it('a successful post carries approvalStamped through the send', async () => {
    const { client } = makeClient({ connection: { postforme_account_id: 'acct-1' } })
    const result = await publishContentOutputHeadless(client as never, postIt())
    expect(result).toMatchObject({ ok: true, approvalStamped: true })
  })
})

describe('the row it writes', () => {
  it('ENG-1862 — an approval taken back after the first read gives the claimed slot up, unsent', async () => {
    // The first approval read is the piece handed in; the read after the claim finds it back in review
    // ("Take back approval" landed while the claim judge ran). Nothing has been sent, so `failed`.
    const { client, rpcCalls, updates } = makeClient({
      connection: { postforme_account_id: 'acct-1' },
      contentOutput: { review_status: 'pending_review' },
    })

    const prepared = await preparePublish(client as never, input())

    expect(prepared.ok).toBe(false)
    expect(rpcCalls.map((call) => call.name)).toEqual(['try_claim_post_upload'])
    expect(updates).toContainEqual({ table: 'content_output_posts', payload: expect.objectContaining({ status: 'failed' }) })
    if (!prepared.ok) expect(prepared.refusal.code).toBe('approval_gate')
  })

  it('ENG-1862 — a piece already published on one channel still posts to another past the re-read', async () => {
    const { client } = makeClient({ connection: { postforme_account_id: 'acct-1' }, contentOutput: { review_status: 'published' } })
    expect((await preparePublish(client as never, input())).ok).toBe(true)
  })

  describe('ENG-2325 — the caption saved now is the one that posts', () => {
    const piece = (caption: unknown, over: Record<string, unknown> = {}) => ({ ...GRAPHIC_OUTPUT, carousel_copy: { caption, slides: [] }, ...over })
    const setup = (caption: unknown, savedNow: unknown, over: Record<string, unknown> = {}, options: ClientOptions = {}) => {
      vi.mocked(verifyContentOutputWorkspace).mockResolvedValue(piece(caption, over) as never)
      return makeClient({
        connection: { postforme_account_id: 'acct-1' },
        contentOutput: { review_status: 'approved', carousel_copy: { caption: savedNow, slides: [] } },
        ...options,
      })
    }

    const after = (caption: unknown, over: Record<string, unknown> = {}) => ({ contentOutputAfterClaim: { review_status: 'approved', carousel_copy: { caption, slides: [] }, ...over } })

    it('a caption saved while the checks ran: refused before anything is claimed or sent', async () => {
      const { client, updates, rpcCalls } = setup('Old words.', 'New words.')
      const result = await publishContentOutputHeadless(client as never, input({ reason: { kind: 'operator' } }))
      expect(result).toMatchObject({ ok: false, refusal: { code: 'caption_changed', gate: 'caption' }, http: { status: 409 } })
      expect(updates).toEqual([])
      expect(rpcCalls).toEqual([])
      expect(assertPublishAllowed).not.toHaveBeenCalled()
      expect(createPost).not.toHaveBeenCalled()
    })

    it('saved between that check and the claim: the slot is given up and nothing is sent', async () => {
      const { client, updates } = setup('Old words.', 'Old words.', {}, after('New words.'))
      const result = await publishContentOutputHeadless(client as never, input({ reason: { kind: 'operator' } }))
      expect(result).toMatchObject({ ok: false, refusal: { code: 'caption_changed' } })
      expect(updates).toEqual([{ table: 'content_output_posts', payload: expect.objectContaining({ status: 'failed' }) }])
      expect(createPost).not.toHaveBeenCalled()
    })

    it('a regulated piece is refused before it moves to publishing; a read that fails never refuses it', async () => {
      vi.mocked(assertPublishAllowed).mockResolvedValue({ regulated: true } as never)
      const changed = setup('Old words.', 'New words.', {}, { regulated: true })
      expect(await preparePublish(changed.client as never, input({ reason: { kind: 'operator' } }))).toMatchObject({ ok: false, refusal: { code: 'caption_changed' } })
      expect(beginPublishing).not.toHaveBeenCalled()
      const unreadable = setup('Old words.', 'Old words.', {}, { regulated: true, contentOutput: null })
      expect((await preparePublish(unreadable.client as never, input())).ok).toBe(true)
      const unreadableLater = setup('Old words.', 'Old words.', {}, { regulated: true, contentOutputAfterClaim: null })
      expect((await preparePublish(unreadableLater.client as never, input())).ok).toBe(true)
    })

    it('the same caption posts; an approval taken back is still named first', async () => {
      const same = setup('Old words.', 'Old words.')
      expect((await preparePublish(same.client as never, input())).ok).toBe(true)
      const takenBack = setup('Old words.', 'Old words.', {}, after('New words.', { review_status: 'pending_review' }))
      expect(await preparePublish(takenBack.client as never, input())).toMatchObject({ ok: false, refusal: { code: 'approval_gate' } })
    })

    it('a piece with no caption that got one meanwhile is refused, not posted bare', async () => {
      const { client } = setup(undefined, 'New words.')
      expect(await preparePublish(client as never, input({ reason: { kind: 'operator' } }))).toMatchObject({ ok: false, refusal: { code: 'caption_changed' } })
    })

    it('never refuses words given for this post: the Publish dialog, or a captionOverride', async () => {
      for (const given of [{ payload: { text: 'For this post only.' } }, { payload: { caption: 'x' } }, { captionOverride: 'Exactly this.' }]) {
        const { client } = setup('Old words.', 'New words.')
        expect((await preparePublish(client as never, input(given))).ok).toBe(true)
      }
    })

    it('never refuses a piece whose caption is not its carousel copy (`content.text` is read first)', async () => {
      const { client } = setup('Copied.', 'Copied, edited.', { content: { text: 'Its own caption.' } })
      const prepared = await preparePublish(client as never, input())
      expect(prepared).toMatchObject({ ok: true, caption: 'Its own caption.' })
    })

    it('post_it: the previewed caption posts, or it is refused before anything is claimed', async () => {
      const edited = setup('Edited after the preview.', 'Edited after the preview.')
      expect(await preparePublish(edited.client as never, input({ reason: { kind: 'operator' }, expectedCaption: 'Previewed.' })))
        .toMatchObject({ ok: false, refusal: { code: 'caption_changed' } })
      expect(edited.rpcCalls).toEqual([])
      const same = setup('Previewed.', 'Previewed.')
      expect(await preparePublish(same.client as never, input({ reason: { kind: 'operator' }, expectedCaption: 'Previewed.' }))).toMatchObject({ ok: true, caption: 'Previewed.' })
    })

    it('the routine starts over once, before any post row exists, and posts the new caption', async () => {
      const { client, rpcCalls, updates } = setup('Old words.', 'New words.')
      vi.mocked(verifyContentOutputWorkspace)
        .mockResolvedValueOnce(piece('Old words.') as never)
        .mockResolvedValue(piece('New words.') as never)
      const result = await publishContentOutputHeadless(client as never, input())
      expect(result.ok).toBe(true)
      // One claim, and the row is never `failed`: the settlement cannot fail an item that is posting.
      expect(rpcCalls.filter((call) => call.name === 'try_claim_post_upload')).toHaveLength(1)
      expect(updates.some((update) => update.payload.status === 'failed')).toBe(false)
      expect(vi.mocked(createPost).mock.calls).toHaveLength(1)
      expect(JSON.stringify(vi.mocked(createPost).mock.calls[0])).toContain('New words.')
    })

    it('changed again: refused with no row written', async () => {
      const { client, updates, rpcCalls } = setup('Old words.', 'New words.')
      expect(await publishContentOutputHeadless(client as never, input())).toMatchObject({ ok: false, refusal: { code: 'caption_changed' } })
      expect(updates).toEqual([])
      expect(rpcCalls).toEqual([])
    })

    it('changed after the claim: failed once and never tried again, so it cannot post while being settled as failed', async () => {
      const { client, rpcCalls, updates } = setup('Old words.', 'Old words.', {}, after('New words.'))
      expect(await publishContentOutputHeadless(client as never, input())).toMatchObject({ ok: false, refusal: { code: 'caption_changed' } })
      expect(rpcCalls.filter((call) => call.name === 'try_claim_post_upload')).toHaveLength(1)
      expect(updates).toEqual([{ table: 'content_output_posts', payload: expect.objectContaining({ status: 'failed' }) }])
      expect(createPost).not.toHaveBeenCalled()
      expect(verifyContentOutputWorkspace).toHaveBeenCalledTimes(1)
    })
  })

  it('claims through try_claim_post_upload with uploading semantics and a non-null publisher', async () => {
    // THE REGRESSION. Pinned by RPC NAME and ARGUMENT, because the defect was an argument: the old
    // agent write sent `status: 'pending'` (rejected by the CHECK) with no `publisher_id` (NOT NULL)
    // through a plain upsert. Mutation that kills this: swapping the RPC for `.upsert(...)`, or
    // dropping `p_publisher_id`.
    const { client, rpcCalls } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const prepared = await preparePublish(client as never, input())

    expect(prepared.ok).toBe(true)
    expect(rpcCalls).toHaveLength(1)
    expect(rpcCalls[0].name).toBe('try_claim_post_upload')
    expect(rpcCalls[0].args).toMatchObject({
      p_publisher_id: OWNER,
      p_content_output_id: OUTPUT_ID,
      p_platform: 'instagram',
      p_post_type: 'single_image',
    })
    // The publisher of record is the ROUTINE OWNER, not the human who confirmed the plan. Those two
    // separate for every silence-confirmed day, and the account the post is booked to is the owner's.
    expect(rpcCalls[0].args.p_publisher_id).not.toBe(DECIDER)
    expect(rpcCalls[0].args.p_publisher_id).toBeTruthy()
  })

  it('never writes a status the CHECK constraint rejects, and never touches review_status', async () => {
    // The other half of the defect: the executor recorded the piece as published without publishing.
    // `review_status` flips at the routine's publish settlement (ENG-713) or the human
    // content-feed publish route — never here.
    const { client, updates } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    await publishContentOutputHeadless(client as never, input())

    expect(updates.some((u) => u.table === 'content_outputs')).toBe(false)
    for (const update of updates) {
      expect(update.payload).not.toHaveProperty('review_status')
      expect(update.payload.status).toBeUndefined()
    }
  })

  it('passes the DECIDER to the compliance chokepoint and the workspace gate', async () => {
    // The two identities are not interchangeable. The gate and the compliance audit answer "who
    // authorized this", which is the human on the plan row; the post row answers "whose account".
    const { client } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    await preparePublish(client as never, input())

    expect(vi.mocked(resolveWorkspaceActor).mock.calls[0][1]).toBe(DECIDER)
    expect(vi.mocked(resolveWorkspaceActor).mock.calls[0][3]).toMatchObject({ requireOnboarded: true })
    expect(vi.mocked(assertPublishAllowed).mock.calls[0][2]).toBe(DECIDER)
  })
})

// ─── The gates ─────────────────────────────────────────────────────────────────────────────────

describe('every gate refuses with its own code', () => {
  it('approval_gate — a piece that is not approved', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      review_status: 'pending_review',
    } as never)
    const { client, rpcCalls } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('approval_gate')
    expect(result.refusal.gate).toBe('approval')
    expect(result.http).toMatchObject({ status: 400 })
    // Refused BEFORE anything outward or anything claimed.
    expect(rpcCalls).toHaveLength(0)
    expect(createPost).not.toHaveBeenCalled()
  })

  it('sources_required — a research-derived piece with nothing attached', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      content_class: 'factual',
      research_derived: true,
      sources: [],
    } as never)
    const { client } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('sources_required')
    expect(result.http).toMatchObject({ status: 422, body: { code: 'sources_required' } })
    // ENG-298 R8 — one row per refusal, at the refusal site.
    expect(recordPublishRefusal).toHaveBeenCalledTimes(1)
    expect(vi.mocked(recordPublishRefusal).mock.calls[0][1]).toMatchObject({
      surface: 'daily_routine',
      gate: 'sources',
    })
  })

  it('qa_gate — a carousel whose QA snapshot carries a hard blocker', async () => {
    // The gate `/api/social/post` never applied. Keyed on the RENDERER, so an unrendered carousel
    // and a failed one both refuse here rather than reaching a live account.
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...CAROUSEL_OUTPUT,
      carousel_copy: {
        slides: [{ headline: 'a' }, { headline: 'b' }],
        render_metadata: { renderer: 'html', qa_snapshot: FAILED_QA },
      },
    } as never)
    const { client, rpcCalls } = makeClient({
      format: 'graphic',
      specName: 'Carousel 5',
      connection: { postforme_account_id: 'acct-1' },
    })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('qa_gate')
    expect(result.http).toMatchObject({ status: 422, body: { code: 'carousel_qa_blocked' } })
    expect(rpcCalls).toHaveLength(0)
  })

  it('pictures_pending — an approved piece whose pictures are still being made (ENG-859)', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      hero_image: { status: 'completed', image_url: 'https://x/h.png', body_images: 'pending' },
    } as never)
    const { client, rpcCalls } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('pictures_pending')
    expect(result.refusal.gate).toBe('pictures')
    expect(result.refusal.reason).toMatch(/Publish it once they are in/)
    expect(result.http).toMatchObject({ status: 409, body: { code: 'pictures_pending' } })
    // Refused BEFORE anything outward or anything claimed.
    expect(rpcCalls).toHaveLength(0)
    expect(createPost).not.toHaveBeenCalled()
  })

  it('qa_gate — a gated carousel with NO snapshot at all', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...CAROUSEL_OUTPUT,
      carousel_copy: {
        slides: [{ headline: 'a' }, { headline: 'b' }],
        render_metadata: { renderer: 'html' },
      },
    } as never)
    const { client } = makeClient({
      specName: 'Carousel 5',
      connection: { postforme_account_id: 'acct-1' },
    })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('qa_gate')
    expect(result.http).toMatchObject({ body: { code: 'carousel_qa_required' } })
  })

  it('template_fallback_needs_review — a routine publish of a carousel with a template-fallback slide is held for a human', async () => {
    // ENG-615 — the piece is shippable (html_fallback is not a hard blocker), but the routine
    // confirmed the story before the piece was made, so nobody has seen the mixed-look carousel.
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...CAROUSEL_OUTPUT,
      carousel_copy: {
        slides: [{ headline: 'a' }, { headline: 'b' }],
        render_metadata: {
          renderer: 'ai_reference',
          qa_snapshot: {
            status: 'needs_review',
            renderedCount: 2,
            expectedCount: 2,
            reasonCodes: ['ai_generated_whole_slide', 'html_fallback'],
            safeSummary: 'one slide fell back to the template',
          },
        },
      },
    } as never)
    const { client, rpcCalls } = makeClient({
      specName: 'Carousel 5',
      connection: { postforme_account_id: 'acct-1' },
    })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('template_fallback_needs_review')
    expect(result.http).toMatchObject({ status: 409, body: { code: 'template_fallback_needs_review' } })
    // Held, never published: the claim RPC is never reached.
    expect(rpcCalls).toHaveLength(0)
  })

  // ENG-1005 — each problem refuses with ITS OWN code (= the plan row's held reason). Before, all of
  // them refused as `template_fallback_review`, and Today told the reviewer a template slide was
  // the problem when the real one was, e.g., painted words that did not match the copy.
  it.each([
    ['text_outside_safe_area', 'text_near_edge_needs_review', 'words too close to its edge'],
    ['painted_person_without_source', 'painted_person_needs_review', 'a photo of a person with no real photo behind it'],
    ['painted_text_mismatch', 'painted_words_mismatch', 'do not match its copy'],
    ['style_text_only_slide', 'text_only_slide_needs_review', 'text only where the style shows a picture'],
    ['word_check_unavailable', 'word_check_unavailable', 'could not be checked against its copy'],
    ['painted_text_cut_at_edge', 'painted_words_cut', 'run off its edge'],
    // Staging, 29 Sep — artwork painted where no real photo passed, that looks like a real photograph.
    ['painted_artwork_reads_as_photo', 'painted_artwork_looks_like_photo', 'meant to be painted artwork, not a photo, but it looks like a real photograph'],
    // ENG-1346 — a repaint kept with its picture unchecked.
    ['painted_picture_unchecked', 'painted_picture_unchecked', 'could not be checked for a real-photo look'],
    // ENG-2292 — the drawn backup shipped in a carousel of photos.
    ['drawn_in_photo_carousel', 'drawn_in_photo_carousel', 'a drawing in a carousel of photos'],
    // ENG-2431 — a landmark drawn among photos: the same hold, its own words.
    ['landmark_drawn_among_photos', 'drawn_in_photo_carousel', 'names a real place such as a stadium or landmark'],
    // ENG-1501 — two slides still show the same picture after the deck's repeat repaint.
    ['artwork_repeats_cover_subject', 'painted_picture_repeated', 'Two slides show the same picture'],
    ['artwork_repeats_other_slide', 'painted_picture_repeated', 'Two slides show the same picture'],
    ['cover_words_hard_to_read', 'cover_words_hard_to_read', 'Some words on the cover are hard to read'],
    // ENG-2036 — the same on another painted slide, still so after its one repaint.
    ['slide_words_hard_to_read', 'slide_words_hard_to_read', 'Some words on one slide are hard to read'],
    // ENG-2376 — the stamped logo on words of the copy, no corner free.
    ['logo_over_words', 'logo_over_words', 'The logo covers some words on one slide'],
    // ENG-2440 — the stamped logo on the brand's product, no place free.
    ['logo_over_product', 'logo_over_product', 'The logo sits on your product on one slide'],
    // ENG-2337 — its own reason and words, never "hard to read against the picture".
    ['undrawable_script', 'slide_script_not_drawn', 'in a script we can\'t draw properly'],
    // ENG-2413 (Andre, 26 Nov) — a template slide's second line ends on "…": a person shortens it first.
    ['secondary_body_shortened', 'secondary_line_shortened', 'was too long for its space and ends with "…" — shorten its words'],
    // ENG-2430 (Andre, 27 Nov) — a template cover's own headline cut to fit ("KETTLE"): a person shortens it first.
    ['cover_headline_cut', 'cover_headline_cut', 'only part of it shows — shorten the headline'],
    // ENG-1893 — a still from the piece's own video on a slide naming a person, its face unconfirmed.
    ['source_video_frame_unconfirmed', 'source_video_frame_needs_check', 'check the photo before it publishes'],
    ['named_person_portrait', 'portrait_not_event_photo', 'The photo is a portrait, not a photo of the event — check it really is them, and that it suits the slide'],
    // ENG-2402 — a photo whose page names the person only by a short form of their name.
    ['person_named_by_short_name', 'short_name_needs_check', 'was found under a shorter form of the person\'s name — check it really is them'],
    // ENG-2444 — a portrait on a slide naming no event, which only its own page names.
    ['named_person_page_portrait', 'page_portrait_needs_check', 'is a portrait found by its page\'s caption, not confirmed from the photo itself — check it really is them'],
    // ENG-2231 — an AI likeness of a real person no real photo was found for.
    ['ai_person_likeness', 'painted_person_needs_review', 'an AI-made image of a real person'],
    // ENG-2231 (closing-slide gap) — a picture note named someone nobody could confirm: the picture has no person.
    ['picture_note_person_unconfirmed', 'painted_person_needs_review', 'could not be confirmed as a real person'],
  ])('ENG-889 / ENG-1005 — a routine publish of a carousel carrying %s is held for a human as %s', async (code, held, sentence) => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...CAROUSEL_OUTPUT,
      carousel_copy: {
        slides: [{ headline: 'a' }, { headline: 'b' }],
        render_metadata: {
          renderer: 'ai_reference',
          qa_snapshot: {
            status: 'needs_review',
            renderedCount: 2,
            expectedCount: 2,
            reasonCodes: ['ai_generated_whole_slide', code],
            safeSummary: 'a painted slide needs a look',
          },
        },
      },
    } as never)
    const { client, rpcCalls } = makeClient({
      specName: 'Carousel 5',
      connection: { postforme_account_id: 'acct-1' },
    })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe(held)
    expect(result.http).toMatchObject({ status: 409, body: { code: held, error: expect.stringContaining(sentence) } })
    expect(rpcCalls).toHaveLength(0)
  })

  it('ENG-2430 — a cut cover headline is named before the template hold it always comes with', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...CAROUSEL_OUTPUT,
      carousel_copy: {
        slides: [{ headline: 'a' }, { headline: 'b' }],
        render_metadata: {
          renderer: 'ai_reference',
          qa_snapshot: { status: 'needs_review', renderedCount: 2, expectedCount: 2, reasonCodes: ['html_fallback', 'cover_headline_cut'], safeSummary: 'x' },
        },
      },
    } as never)
    const { client } = makeClient({ specName: 'Carousel 5', connection: { postforme_account_id: 'acct-1' } })
    const result = await publishContentOutputHeadless(client as never, input())
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('cover_headline_cut')
  })

  it('ENG-2413 review — a shortened second line never hides a graver hold: the changed face or the template slide is named', async () => {
    for (const [graver, held] of [['edited_real_face_changed', 'edited_real_face_changed'], ['html_fallback', 'template_fallback_needs_review']] as const) {
      vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
        ...CAROUSEL_OUTPUT,
        carousel_copy: {
          slides: [{ headline: 'a' }, { headline: 'b' }],
          render_metadata: {
            renderer: 'ai_reference',
            qa_snapshot: { status: 'needs_review', renderedCount: 2, expectedCount: 2, reasonCodes: ['secondary_body_shortened', graver], safeSummary: 'x' },
          },
        },
      } as never)
      const { client } = makeClient({ specName: 'Carousel 5', connection: { postforme_account_id: 'acct-1' } })
      const result = await publishContentOutputHeadless(client as never, input())
      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.refusal.code).toBe(held)
    }
  })

  it('ENG-2231 — an AI likeness\'s hold is named before every other slide problem (a template slide included)', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...CAROUSEL_OUTPUT,
      carousel_copy: {
        slides: [{ headline: 'a' }, { headline: 'b' }],
        render_metadata: {
          renderer: 'ai_reference',
          qa_snapshot: {
            status: 'needs_review',
            renderedCount: 2,
            expectedCount: 2,
            reasonCodes: ['ai_generated_whole_slide', 'html_fallback', 'ai_person_likeness'],
            safeSummary: 'a slide shows an AI image of a real person',
          },
        },
      },
    } as never)
    const result = await publishContentOutputHeadless(makeClient({
      specName: 'Carousel 5',
      connection: { postforme_account_id: 'acct-1' },
    }).client as never, input())
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.refusal.code).toBe('painted_person_needs_review')
  })

  it.each([
    ['ai_person_likeness', 'painted_person_needs_review', 'an AI-made image of a real person'],
    ['named_person_portrait', 'portrait_not_event_photo', 'a portrait of a person, not a photo of the event'],
    ['person_named_by_short_name', 'short_name_needs_check', 'a photo found under a shorter form of the person\'s name'],
    ['named_person_page_portrait', 'page_portrait_needs_check', 'a portrait found by its page\'s caption, not confirmed from the photo itself'],
  ])('ENG-2231 / ENG-2385 — an API key (no person in front of the piece) never posts %s, approved or not', async (code, held, shows) => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...CAROUSEL_OUTPUT,
      carousel_copy: {
        slides: [{ headline: 'a' }, { headline: 'b' }],
        render_metadata: {
          renderer: 'ai_reference',
          qa_snapshot: {
            status: 'needs_review',
            renderedCount: 2,
            expectedCount: 2,
            reasonCodes: ['ai_generated_whole_slide', code],
            safeSummary: 'a slide shows an AI image of a real person',
          },
        },
      },
    } as never)
    const { client, rpcCalls } = makeClient({
      specName: 'Carousel 5',
      connection: { postforme_account_id: 'acct-1' },
      contentOutput: { review_status: 'approved', reviewed_by: 'api-key-owner' },
    })
    const result = await publishContentOutputHeadless(client as never, input({ reason: { kind: 'operator' }, machineActor: true }))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe(held)
    expect(result.http).toMatchObject({ status: 409, body: { error: expect.stringContaining(`This post shows ${shows}. A person must check it and post it from A47.`) } })
    expect(rpcCalls).toHaveLength(0)
  })

  it.each([
    ['painted_text_mismatch', 'painted_words_mismatch'],
    // ENG-2385 — a portrait on an event slide.
    ['named_person_portrait', 'portrait_not_event_photo'],
    // ENG-2402 — a photo found under a short form of the name.
    ['person_named_by_short_name', 'short_name_needs_check'],
    // ENG-2444 — a portrait only its own page names.
    ['named_person_page_portrait', 'page_portrait_needs_check'],
  ])('ENG-1712 — a carousel a PERSON approved (they looked at the slides) is not held for %s again', async (code, held) => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...CAROUSEL_OUTPUT,
      carousel_copy: {
        slides: [{ headline: 'a' }, { headline: 'b' }],
        render_metadata: {
          renderer: 'ai_reference',
          qa_snapshot: {
            status: 'needs_review',
            renderedCount: 2,
            expectedCount: 2,
            reasonCodes: ['ai_generated_whole_slide', code],
            safeSummary: 'a painted slide needs a look',
          },
        },
      },
    } as never)
    const person = await publishContentOutputHeadless(makeClient({
      specName: 'Carousel 5',
      connection: { postforme_account_id: 'acct-1' },
      contentOutput: { review_status: 'approved', reviewed_by: 'user-reviewer' },
    }).client as never, input())
    if (!person.ok) expect(person.refusal.code).not.toBe(held)

    // The plan's own stamp (no person) is still held.
    const stamp = await publishContentOutputHeadless(makeClient({
      specName: 'Carousel 5',
      connection: { postforme_account_id: 'acct-1' },
      contentOutput: { review_status: 'approved', reviewed_by: null },
    }).client as never, input())
    expect(stamp.ok).toBe(false)
    if (!stamp.ok) expect(stamp.refusal.code).toBe(held)
  })

  it('ENG-1005 — two slide problems: the template slide is named first, never the shared stand-in for the other', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...CAROUSEL_OUTPUT,
      carousel_copy: {
        slides: [{ headline: 'a' }, { headline: 'b' }],
        render_metadata: {
          renderer: 'ai_reference',
          qa_snapshot: {
            status: 'needs_review',
            renderedCount: 2,
            expectedCount: 2,
            // Order in the snapshot does not decide; the hold table's order does.
            reasonCodes: ['ai_generated_whole_slide', 'painted_text_mismatch', 'html_fallback'],
            safeSummary: 'two slides need a look',
          },
        },
      },
    } as never)
    const { client } = makeClient({ specName: 'Carousel 5', connection: { postforme_account_id: 'acct-1' } })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('template_fallback_needs_review')
  })

  it('ENG-1377 — an end card the template drew on purpose after its word check does not hold the routine publish', async () => {
    // The renderer writes `end_card_template_after_word_check` INSTEAD of `html_fallback` only when
    // every template slide is such an end card; any other template slide keeps html_fallback (above).
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...CAROUSEL_OUTPUT,
      carousel_copy: {
        slides: [{ headline: 'a' }, { headline: 'Follow A47 for more' }],
        render_metadata: {
          renderer: 'ai_reference',
          qa_snapshot: {
            status: 'needs_review',
            renderedCount: 2,
            expectedCount: 2,
            reasonCodes: ['ai_generated_whole_slide', 'text_inside_safe_area', 'end_card_template_after_word_check'],
            safeSummary: 'AI-reference slides rendered.',
          },
        },
      },
    } as never)
    const { client } = makeClient({ specName: 'Carousel 5', connection: { postforme_account_id: 'acct-1' } })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(true)
  })

  it('ENG-889 round 3 — a single-image Graphic with painted_text_mismatch keeps the ENG-708 behaviour: a review note, not a hold', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      generated_image_urls: ['https://cdn.example/graphic.png'],
      carousel_copy: {
        slides: [{ headline: 'a' }],
        render_metadata: {
          renderer: 'ai_reference',
          qa_snapshot: {
            status: 'needs_review',
            renderedCount: 1,
            expectedCount: 1,
            reasonCodes: ['ai_generated_whole_slide', 'painted_text_mismatch', 'word_check_unavailable'],
            safeSummary: 'the painted words need a look',
          },
        },
      },
    } as never)
    const { client } = makeClient({ specName: 'Graphic', connection: { postforme_account_id: 'acct-1' } })

    const result = await publishContentOutputHeadless(client as never, input())

    // It passes every gate and publishes: nothing held it for a human.
    expect(result.ok).toBe(true)
  })

  it('claims_review — the routine holds the client\'s own copy with an unapproved flagged claim (ENG-893)', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      content_class: 'own_copy_unsupported',
      review_status: 'pending_review',
    } as never)
    const { client, rpcCalls } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    // Held — not the approval gate's "refused", which would tell the client nobody wanted it.
    expect(result.refusal.code).toBe('claims_review')
    expect(result.http).toMatchObject({ status: 409, body: { code: 'claims_review' } })
    expect(rpcCalls).toHaveLength(0)
  })

  it('claims_review — once a PERSON approved it, the routine publishes it; an operator is never held (ENG-893)', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      content_class: 'own_copy_unsupported',
      review_status: 'approved',
    } as never)
    const approved = await publishContentOutputHeadless(makeClient({ connection: { postforme_account_id: 'acct-1' } }).client as never, input())
    if (!approved.ok) expect(approved.refusal.code).not.toBe('claims_review')

    // A piece a person REJECTED is refused as rejected, never "held for review".
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      content_class: 'own_copy_unsupported',
      review_status: 'rejected',
    } as never)
    const rejected = await publishContentOutputHeadless(makeClient({ connection: { postforme_account_id: 'acct-1' } }).client as never, input())
    expect(rejected.ok).toBe(false)
    if (!rejected.ok) expect(rejected.refusal.code).toBe('approval_gate')

    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      content_class: 'own_copy_unsupported',
      review_status: 'pending_review',
    } as never)
    const operator = await publishContentOutputHeadless(
      makeClient({ connection: { postforme_account_id: 'acct-1' } }).client as never,
      input({ reason: { kind: 'operator' } }),
    )
    expect(operator.ok).toBe(false)
    if (operator.ok) return
    // The operator still needs the approval every piece needs — only the routine's hold is lifted.
    expect(operator.refusal.code).toBe('approval_gate')
  })

  describe('lesson_review (ENG-989)', () => {
    const LESSON = 'Provide sufficient context on every slide: name the company and its business.'
    const flagged = {
      version: 1,
      status: 'flagged',
      violations: [{ lessonId: 'l-context', lesson: LESSON, quote: 'Shares fall again', kind: 'judged' }],
    }

    it('the routine holds a plan-approved piece that still breaks an active lesson', async () => {
      vi.mocked(loadActiveLessonIds).mockResolvedValue(new Set(['l-context']))
      vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({ ...GRAPHIC_OUTPUT, review_status: 'approved' } as never)
      const { client, rpcCalls } = makeClient({
        connection: { postforme_account_id: 'acct-1' },
        // The plan's stamp: approved, by nobody.
        contentOutput: { review_status: 'approved', reviewed_by: null, lesson_check: flagged },
      })

      const result = await publishContentOutputHeadless(client as never, input())

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.refusal.code).toBe('lesson_review')
      expect(result.refusal.reason).toContain(LESSON)
      expect(result.http).toMatchObject({ status: 409, body: { code: 'lesson_review' } })
      expect(rpcCalls).toHaveLength(0)
    })

    it('a lesson record that could not be read is not a pass: held the same way', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({ ...GRAPHIC_OUTPUT, review_status: 'approved' } as never)
      const result = await publishContentOutputHeadless(makeClient({
        connection: { postforme_account_id: 'acct-1' },
        contentOutputReadError: true,
      }).client as never, input())
      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.refusal.code).toBe('lesson_review')
      expect(result.refusal.reason).toContain('could not read')
    })

    it('a person\'s approval, an operator, an undone lesson and a regulated client are never held here', async () => {
      vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({ ...GRAPHIC_OUTPUT, review_status: 'approved' } as never)
      vi.mocked(loadActiveLessonIds).mockResolvedValue(new Set(['l-context']))
      const person = await publishContentOutputHeadless(makeClient({
        connection: { postforme_account_id: 'acct-1' },
        contentOutput: { review_status: 'approved', reviewed_by: 'user-reviewer', lesson_check: flagged },
      }).client as never, input())
      if (!person.ok) expect(person.refusal.code).not.toBe('lesson_review')

      const operator = await publishContentOutputHeadless(makeClient({
        connection: { postforme_account_id: 'acct-1' },
        contentOutput: { review_status: 'approved', reviewed_by: null, lesson_check: flagged },
      }).client as never, input({ reason: { kind: 'operator' } }))
      if (!operator.ok) expect(operator.refusal.code).not.toBe('lesson_review')

      const regulated = await publishContentOutputHeadless(makeClient({
        connection: { postforme_account_id: 'acct-1' },
        regulated: true,
        contentOutput: { review_status: 'approved', reviewed_by: null, lesson_check: flagged },
      }).client as never, input())
      if (!regulated.ok) expect(regulated.refusal.code).not.toBe('lesson_review')

      vi.mocked(loadActiveLessonIds).mockResolvedValue(new Set())
      const undone = await publishContentOutputHeadless(makeClient({
        connection: { postforme_account_id: 'acct-1' },
        contentOutput: { review_status: 'approved', reviewed_by: null, lesson_check: flagged },
      }).client as never, input())
      if (!undone.ok) expect(undone.refusal.code).not.toBe('lesson_review')
    })
  })

  describe('invented_numbers (ENG-987)', () => {
    // The Saqib 45%: the stored pool holds 55% (and an unrelated 45%), the CURRENT copy says 45%.
    const pool = [
      { m: 55, b: 55, s: 1, u: '', p: true, w: ['employer', 'introduc', 'officially', 'tool', 'user'] },
      { m: 45, b: 45, s: 1, u: '', p: true, w: ['busy', 'deliver', 'employee', 'meaningful', 'result'] },
    ]
    const heldCopy = {
      caption: 'Set the rules this week.',
      slides: [{ content: { headline: '45% of workers use AI their employer never approved.', body: '' } }],
      number_check: { version: 1, status: 'passed', pool, allowedYears: [2026] },
    }

    it('the routine holds a piece whose CURRENT copy carries a figure its sources do not hold, even plan-approved', async () => {
      vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({ ...GRAPHIC_OUTPUT, review_status: 'approved', carousel_copy: heldCopy } as never)
      const { client, rpcCalls } = makeClient({
        connection: { postforme_account_id: 'acct-1' },
        // The plan's stamp: approved, by nobody.
        contentOutput: { review_status: 'approved', reviewed_by: null },
      })

      const result = await publishContentOutputHeadless(client as never, input())

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.refusal.code).toBe('invented_numbers')
      expect(result.refusal.reason).toContain('"45%"')
      expect(result.http).toMatchObject({ status: 409, body: { code: 'invented_numbers' } })
      expect(rpcCalls).toHaveLength(0)
    })

    describe('ENG-2325 — a figure a caption edit added after a person approved', () => {
      const approvedAt = '2026-11-24T08:00:00+00:00'
      const caption = 'A striking 91% of firms changed course.'
      const edited = {
        ...heldCopy,
        caption,
        slides: [{ content: { headline: 'Set the rules', body: '' } }],
        number_check: { ...heldCopy.number_check, caption_check: { checkedAt: 'x', invented: ['91%'], unapproved: ['91%'], reviewed_at: approvedAt } },
      }
      const run = (copy: Record<string, unknown>, reviewedAt: string, over: Partial<PublishHeadlessInput> = {}) => {
        vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({ ...GRAPHIC_OUTPUT, review_status: 'approved', carousel_copy: copy } as never)
        return publishContentOutputHeadless(makeClient({
          connection: { postforme_account_id: 'acct-1' },
          contentOutput: { review_status: 'approved', reviewed_by: 'user-reviewer', reviewed_at: reviewedAt, carousel_copy: copy },
        }).client as never, input(over))
      }

      it('holds the unattended post, naming it, until a person approves', async () => {
        const held = await run(edited, approvedAt)
        expect(held).toMatchObject({ ok: false, refusal: { code: 'invented_numbers', reason: expect.stringContaining('"91%"') } })
        expect(createPost).not.toHaveBeenCalled()
        expect((await run(edited, '2026-11-24T09:30:00+00:00')).ok).toBe(true)
      })

      it('taking it out lifts the hold; a person posting by hand is never held', async () => {
        const removed = { ...edited, caption: 'Set the rules this week.', number_check: { ...edited.number_check, caption_check: { checkedAt: 'y', invented: [], unapproved: [], reviewed_at: approvedAt } } }
        expect((await run(removed, approvedAt)).ok).toBe(true)
        expect((await run(edited, approvedAt, { reason: { kind: 'operator' } })).ok).toBe(true)
      })
    })

    it('a REGULATED client is never held here: its compliance approver decides', async () => {
      vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({ ...GRAPHIC_OUTPUT, review_status: 'pending_review', carousel_copy: heldCopy } as never)
      const result = await publishContentOutputHeadless(makeClient({
        connection: { postforme_account_id: 'acct-1' },
        regulated: true,
        contentOutput: { review_status: 'pending_review', reviewed_by: null },
      }).client as never, input())
      if (!result.ok) expect(result.refusal.code).not.toBe('invented_numbers')
    })

    it('a person\'s approval lets the routine publish it; an operator is never held; a clean copy is never held', async () => {
      vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({ ...GRAPHIC_OUTPUT, review_status: 'approved', carousel_copy: heldCopy } as never)
      const person = await publishContentOutputHeadless(makeClient({
        connection: { postforme_account_id: 'acct-1' },
        contentOutput: { review_status: 'approved', reviewed_by: 'user-reviewer' },
      }).client as never, input())
      if (!person.ok) expect(person.refusal.code).not.toBe('invented_numbers')

      const operator = await publishContentOutputHeadless(
        makeClient({ connection: { postforme_account_id: 'acct-1' } }).client as never,
        input({ reason: { kind: 'operator' } }),
      )
      if (!operator.ok) expect(operator.refusal.code).not.toBe('invented_numbers')

      const cleanCopy = { ...heldCopy, slides: [{ content: { headline: 'Tool choice', body: 'Among AI users, 55% said their most-used tool was officially introduced by their employer.' } }] }
      vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({ ...GRAPHIC_OUTPUT, review_status: 'approved', carousel_copy: cleanCopy } as never)
      const clean = await publishContentOutputHeadless(makeClient({ connection: { postforme_account_id: 'acct-1' } }).client as never, input())
      if (!clean.ok) expect(clean.refusal.code).not.toBe('invented_numbers')
    })
  })

  it('claims_review — a REGULATED client is never held here: its compliance approver decides (ENG-893)', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      content_class: 'own_copy_unsupported',
      review_status: 'pending_review',
    } as never)
    const result = await publishContentOutputHeadless(
      makeClient({ connection: { postforme_account_id: 'acct-1' }, regulated: true }).client as never,
      input(),
    )
    // It reaches the compliance chokepoint (which decides, here mocked to clear) instead of a hold
    // nobody could ever clear.
    if (!result.ok) expect(result.refusal.code).not.toBe('claims_review')
    expect(vi.mocked(assertPublishAllowed)).toHaveBeenCalled()
  })

  it('an OPERATOR publishing the same fallback carousel is NOT held — they are looking at it', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...CAROUSEL_OUTPUT,
      carousel_copy: {
        slides: [{ headline: 'a' }, { headline: 'b' }],
        render_metadata: {
          renderer: 'ai_reference',
          qa_snapshot: {
            status: 'needs_review',
            renderedCount: 2,
            expectedCount: 2,
            reasonCodes: ['ai_generated_whole_slide', 'html_fallback'],
            safeSummary: 'one slide fell back to the template',
          },
        },
      },
    } as never)
    const { client } = makeClient({
      specName: 'Carousel 5',
      connection: { postforme_account_id: 'acct-1' },
    })

    const result = await publishContentOutputHeadless(client as never, input({ reason: { kind: 'operator' } }))

    // Whatever happens downstream, the template-fallback gate did not stop the operator.
    if (!result.ok) expect(result.refusal.code).not.toBe('template_fallback_needs_review')
  })

  it('not_postable — a text-only output aimed at Instagram', async () => {
    const { client } = makeClient({ format: 'text', specName: 'Social Post' })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('not_postable')
    expect(result.http).toMatchObject({ status: 422 })
  })

  it('no_connection — the client has no Instagram connector', async () => {
    const { client } = makeClient({ connection: null })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('no_connection')
    expect(result.http).toMatchObject({ status: 400, body: { code: 'not_connected' } })
  })

  it('connection_ambiguous — two rows match, which is NOT "not connected"', async () => {
    // `maybeSingle` errors when the filter matches more than one row, which the unique constraint
    // permits across publishers on one workspace. Folding that into "not connected" would tell an
    // unattended caller to go connect an account that is already connected twice.
    const { client } = makeClient({ connection: 'ambiguous' })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('connection_ambiguous')
    expect(result.http).toMatchObject({ status: 500 })
  })

  it('ENG-2382: two rows are refused in words, and nothing is claimed', async () => {
    const { client, rpcCalls } = makeClient({ connection: 'two_rows' })
    const result = await publishContentOutputHeadless(client as never, input())
    expect(result).toMatchObject({ ok: false, refusal: { code: 'connection_ambiguous', reason: expect.stringMatching(/More than one Instagram account.*Ask A47 to remove the extra one/) }, http: { status: 409 } })
    expect(rpcCalls).toEqual([])
    expect(createPost).not.toHaveBeenCalled()
  })

  it.each([
    ['not_workspace_owner', 409, 'no_connection'],
    ['account_in_use', 409, 'connection_ambiguous'],
    ['unreadable', 500, 'connection_ambiguous'],
  ] as const)('ENG-2382: a connection that is %s is refused before the claim, compliance or the vendor', async (verdict, status, code) => {
    vi.mocked(verifyPostingConnection).mockResolvedValueOnce(verdict)
    const { client, rpcCalls, updates } = makeClient({ connection: { id: 'conn-1', publisher_id: 'forger', postforme_account_id: 'acct-1' } as never })
    const result = await publishContentOutputHeadless(client as never, input())
    expect(result).toMatchObject({ ok: false, refusal: { code, gate: 'connection' }, http: { status } })
    expect(verifyPostingConnection).toHaveBeenCalledWith(expect.anything(), {
      connection: { id: 'conn-1', publisher_id: 'forger', postforme_account_id: 'acct-1' }, workspaceId: WORKSPACE, platform: 'instagram',
    })
    expect(rpcCalls).toEqual([])
    expect(updates).toEqual([])
    expect(assertPublishAllowed).not.toHaveBeenCalled()
    expect(createPost).not.toHaveBeenCalled()
  })

  it('compliance_blocked — the guard refuses, and its reason survives verbatim', async () => {
    // A regulated piece lacking its independent approval is REFUSED. The caller records it as held;
    // nothing here bypasses or downgrades it, and the reason names which rule said no.
    vi.mocked(assertPublishAllowed).mockRejectedValue(
      new PublishBlockedError('not_approved', 'the piece has no valid independent approval'),
    )
    const { client, rpcCalls } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('compliance_blocked')
    expect(result.refusal.reason).toBe('the piece has no valid independent approval')
    expect(result.http).toMatchObject({ status: 409, body: { code: 'not_approved' } })
    // Refused BEFORE the claim, so no row is stranded at `uploading`.
    expect(rpcCalls).toHaveLength(0)
  })

  it('ENG-2338 — an approval withdrawn after the guard passed and before publishing starts: refused, nothing posts', async () => {
    // The guard saw `approved`; by the time `beginPublishing` reads the piece it is a `draft` again,
    // and it refuses instead of returning quietly. Nothing has been claimed or sent.
    const piece = { id: 'piece-1', current_approval_id: 'appr-1' }
    vi.mocked(assertPublishAllowed).mockResolvedValue({ regulated: true, piece } as never)
    vi.mocked(beginPublishing).mockRejectedValueOnce(
      new PublishBlockedError('not_approved', 'piece is draft; its approval was withdrawn before publishing started, so nothing was posted'),
    )
    const { client, rpcCalls } = makeClient({ connection: { postforme_account_id: 'acct-1' }, regulated: true })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(beginPublishing).toHaveBeenCalledWith(client, OUTPUT_ID, expect.anything(), piece)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('compliance_blocked')
    expect(result.refusal.reason).toMatch(/approval was withdrawn/)
    expect(result.http).toMatchObject({ status: 409, body: { code: 'not_approved' } })
    expect(rpcCalls).toHaveLength(0)
    expect(createPost).not.toHaveBeenCalled()
  })

  it('already_in_flight — the atomic claim was lost to a concurrent caller', async () => {
    const { client } = makeClient({ connection: { postforme_account_id: 'acct-1' }, claim: false })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('already_in_flight')
    expect(result.http).toMatchObject({ status: 409 })
    expect(createPost).not.toHaveBeenCalled()
  })

  it('caption_too_long — a refusal an agent with no operator to trim can act on', async () => {
    // The agent path has no compose box: whatever comes back IS what the operator reads. So the
    // sentence has to say by how much and what to do, not just "too long". A 2,201-character
    // caption is one over Instagram's limit.
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      content: { text: 'x'.repeat(2201) },
    } as never)
    const { client, rpcCalls } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('caption_too_long')
    expect(result.refusal.reason).toMatch(/1 characters over Instagram's 2200-character limit/)
    expect(result.refusal.reason).toMatch(/Shorten it before posting/)
    expect(result.http).toMatchObject({ status: 422, body: { code: 'caption_too_long', limit: 2200 } })
    expect(rpcCalls).toHaveLength(0)
  })

  it('ENG-2344 caption_has_blank — with no person in front of it, a caption with a blank waits; by hand it goes out', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      content: { text: 'This week’s stems: [stem names].' },
    } as never)
    for (const unattended of [input(), input({ reason: { kind: 'operator' }, machineActor: true })]) {
      const { client, rpcCalls } = makeClient({ connection: { postforme_account_id: 'acct-1' } })
      const result = await publishContentOutputHeadless(client as never, unattended)
      expect(result).toMatchObject({
        ok: false,
        refusal: { code: 'caption_has_blank', reason: expect.stringContaining('"[stem names]"') },
        http: { status: 409 },
      })
      expect(rpcCalls).toHaveLength(0)
    }
    expect(createPost).not.toHaveBeenCalled()

    const { client } = makeClient({ connection: { postforme_account_id: 'acct-1' } })
    const byHand = await publishContentOutputHeadless(client as never, input({ reason: { kind: 'operator' } }))
    expect(byHand.ok).toBe(true)

    // A regulated client's compliance approver reads the exact caption, as with the other holds.
    vi.mocked(assertPublishAllowed).mockResolvedValueOnce({ regulated: true } as never)
    const approver = makeClient({ connection: { postforme_account_id: 'acct-1' }, regulated: true })
    expect(await publishContentOutputHeadless(approver.client as never, input())).not.toMatchObject({ refusal: { code: 'caption_has_blank' } })

    // Real brackets are not a blank.
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({ ...GRAPHIC_OUTPUT, content: { text: 'Listen from [12:57].' } } as never)
    const real = makeClient({ connection: { postforme_account_id: 'acct-1' } })
    expect((await publishContentOutputHeadless(real.client as never, input())).ok).toBe(true)
  })

  it('not_onboarded — a client that has not gone live, forwarded for the route to render', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: false,
      reason: 'not_onboarded',
      workspace: { onboarding_status: 'onboarding' },
    } as never)
    const { client } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('not_onboarded')
    expect(result.actorFailure).toMatchObject({ ok: false, reason: 'not_onboarded' })
  })
})

// ─── The submission ────────────────────────────────────────────────────────────────────────────

describe('the submission', () => {
  it('sends external_id = the content output id and an explicit Instagram placement', async () => {
    const { client } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.status).toBe('uploading')
    expect(result.externalId).toBe('pfm-post-1')
    expect(createPost).toHaveBeenCalledTimes(1)
    const params = vi.mocked(createPost).mock.calls[0][0]
    // The webhook and the poll cron correlate on this. Post for Me's own id comes back in the
    // response and is written to the row separately.
    expect(params.external_id).toBe(OUTPUT_ID)
    expect(params.social_accounts).toEqual(['acct-1'])
    // ALWAYS sent: a single image is a timeline post, and an unattended publisher must not leave
    // the destination to a provider default.
    expect(params.platform_configurations).toMatchObject({ instagram: { placement: 'timeline' } })
    // Never scheduled provider-side — the routine sweeps its own slot times, which is what keeps
    // "pausing the routine stops publishing" true.
    expect(params.scheduled_at).toBeUndefined()
  })

  it('a carousel sends timeline and media items that only carry a url', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue(CAROUSEL_OUTPUT as never)
    const { client } = makeClient({
      specName: 'Carousel 5',
      connection: { postforme_account_id: 'acct-1' },
    })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(true)
    const params = vi.mocked(createPost).mock.calls[0][0]
    expect(Object.keys(params).sort()).toEqual([
      'caption',
      'external_id',
      'media',
      'platform_configurations',
      'social_accounts',
    ])
    expect(params.external_id).toBe(OUTPUT_ID)
    expect(params.social_accounts).toEqual(['acct-1'])
    expect(params.platform_configurations).toEqual({ instagram: { placement: 'timeline' } })
    expect(params.media).toEqual([
      { url: 'https://cdn.example/1.png?signed=1' },
      { url: 'https://cdn.example/2.png?signed=1' },
    ])
    expect(params.scheduled_at).toBeUndefined()
  })

  it('refuses with media_error when Studio signing fails, before createPost', async () => {
    vi.mocked(prepareMediaForPostForMe).mockRejectedValueOnce(new Error('Failed to sign media URL for posting'))
    const { client } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('media_error')
    expect(createPost).not.toHaveBeenCalled()
  })

  it('sends placement reels for a video output, and honours an explicit override', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      content: null,
      generated_image_urls: [],
      video_url: 'https://cdn.example/v.mp4',
      video_status: 'completed',
    } as never)
    const { client } = makeClient({
      format: 'video',
      specName: 'Reel',
      connection: { postforme_account_id: 'acct-1' },
    })

    await publishContentOutputHeadless(client as never, input())
    expect(vi.mocked(createPost).mock.calls[0][0].platform_configurations).toMatchObject({
      instagram: { placement: 'reels' },
    })

    vi.mocked(createPost).mockClear()
    const second = makeClient({
      format: 'video',
      specName: 'Reel',
      connection: { postforme_account_id: 'acct-1' },
    })
    await publishContentOutputHeadless(second.client as never, input({ placement: 'timeline' }))
    expect(vi.mocked(createPost).mock.calls[0][0].platform_configurations).toMatchObject({
      instagram: { placement: 'timeline' },
    })
  })

  it('publishes the caption the clip-reel unit writes, at content.text', async () => {
    // U4v (ENG-535) stores a clip reel's authored caption on `content.text`. `extractCaption`
    // checks that key FIRST among the content branches, so a video row with no operator payload
    // ships the caption its maker wrote — not an empty string, and not the stored carousel copy.
    // Pinned here because the two units are built separately and nothing else connects them.
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      content: { text: 'Dubai port fees, in 30 seconds.' },
      generated_image_urls: [],
      video_url: 'https://cdn.example/reel.mp4',
      video_status: 'completed',
    } as never)
    const { client } = makeClient({
      format: 'video',
      specName: 'Reel',
      connection: { postforme_account_id: 'acct-1' },
    })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(true)
    const params = vi.mocked(createPost).mock.calls[0][0]
    expect(params.caption).toBe('Dubai port fees, in 30 seconds.')
    expect(params.platform_configurations).toMatchObject({ instagram: { placement: 'reels' } })
    // The signed video URL, not the raw storage one.
    expect(params.media).toEqual([{ url: 'https://cdn.example/reel.mp4?signed=1' }])
  })

  it('ENG-1225 — a slideshow saved with only its headline posts with its carousel\'s full caption', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      content: { kind: 'slideshow_reel', slideshow_of: 'car-1', headline: 'Hackathon launched', text: 'Hackathon launched', caption: 'Hackathon launched' },
      generated_image_urls: [],
      video_url: 'https://cdn.example/slideshow.mp4',
      video_status: 'completed',
    } as never)
    const { client, filters } = makeClient({
      format: 'video',
      specName: 'Reel',
      connection: { postforme_account_id: 'acct-1' },
      // The source carousel, as stored: the format marker as content, the caption on its copy.
      contentOutput: { content: 'CAROUSEL_FORMAT', carousel_copy: { caption: 'The full carousel caption. Via Gulf News' }, review_status: 'approved', reviewed_by: DECIDER },
    })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(true)
    expect(vi.mocked(createPost).mock.calls[0][0].caption).toBe('The full carousel caption. Via Gulf News')
    // The carousel is read from the same client only: the two filters sit side by side on one query.
    const reads = filters.content_outputs
    const at = reads.findIndex(([column, value]) => column === 'id' && value === 'car-1')
    expect(reads[at + 1]).toEqual(['client_workspace_id', WORKSPACE])

    // An operator's own text still wins, and the carousel is not read for it.
    vi.mocked(createPost).mockClear()
    const second = makeClient({ format: 'video', specName: 'Reel', connection: { postforme_account_id: 'acct-1' } })
    const edited = await publishContentOutputHeadless(second.client as never, input({ payload: { text: 'Our own words.' } }))
    expect(edited.ok).toBe(true)
    expect(vi.mocked(createPost).mock.calls[0][0].caption).toBe('Our own words.')
    expect(second.filters.content_outputs ?? []).not.toContainEqual(['id', 'car-1'])
  })

  it('a provider AUTH failure disconnects the workspace row and only the workspace row', async () => {
    vi.mocked(createPost).mockRejectedValue(
      Object.assign(new Error('Post for Me API error: token has expired'), {
        pfmError: { status: 401, message: 'token has expired', isAuthError: true },
      }),
    )
    const { client, updates, filters } = makeClient({
      connection: { postforme_account_id: 'acct-1' },
    })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('provider_error')
    // Determinate: we saw an HTTP status, so this is a real failure and NOT indeterminate.
    expect(result.submitted).toBeUndefined()

    const disconnect = updates.find(
      (u) => u.table === 'social_connections' && u.payload.connected === false,
    )
    expect(disconnect, 'the connection was never marked disconnected').toBeDefined()
    // Same scope the SELECT used. Splitting the two disconnects a row we did not post through.
    expect(filters['social_connections']).toContainEqual(['client_workspace_id', WORKSPACE])
    expect(filters['social_connections']).not.toContainEqual(['publisher_id', OWNER])
    expect(filters['social_connections']).not.toContainEqual(['client_workspace_id', null])
  })

  it('ENG-1816 — a missing Post for Me key marks the row failed and does not leave it uploading', async () => {
    vi.mocked(createPost).mockRejectedValue(new Error('POSTFORME_API_KEY is not configured'))
    const { client, updates } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.submitted).toBeUndefined()
    expect(result.refusal.reason).toBe(
      'Post for Me is not set up on this server, so this post was not sent.',
    )
    const failedWrite = updates.find(
      (u) => u.table === 'content_output_posts' && u.payload.status === 'failed',
    )
    expect(failedWrite?.payload.error_message).toBe(
      'Post for Me is not set up on this server, so this post was not sent.',
    )
    expect(updates.some((u) => u.table === 'social_connections')).toBe(false)
  })

  it('a LOST response leaves the row uploading, reports submitted:unknown, and never re-posts', async () => {
    // The durable-effect rule: `indeterminate` is not `failed`. No HTTP status came back, so Post
    // for Me may well have accepted the post. Marking it failed invites a retry, and a retry here is
    // a second live post on a client's account.
    vi.mocked(createPost).mockRejectedValue(
      Object.assign(new DOMException('The operation was aborted', 'TimeoutError')),
    )
    const { client, updates } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await publishContentOutputHeadless(client as never, input())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('provider_error')
    expect(result.submitted).toBe('unknown')
    expect(createPost).toHaveBeenCalledTimes(1)

    // The row must NOT have been marked failed — that is what `cleanupStalePosts` decides 30
    // minutes later, and what a late webhook can still overturn.
    const failedWrite = updates.find(
      (u) => u.table === 'content_output_posts' && u.payload.status === 'failed',
    )
    expect(failedWrite, 'an indeterminate submission was recorded as failed').toBeUndefined()
    // …and no connection was taken offline on an error that never came from the provider.
    expect(updates.some((u) => u.table === 'social_connections')).toBe(false)
  })
})

// ─── The two callers cannot drift ──────────────────────────────────────────────────────────────

describe('the HTTP route delegates rather than keeping a second gate stack', () => {
  it('/api/social/post calls publishContentOutputHeadless’ two phases', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src/app/api/social/post/route.ts'),
      'utf8',
    )

    // The WHOLE call, not a bare identifier: an import that is never invoked publishes nothing, and
    // `toContain('preparePublish')` would be satisfied by the import line alone.
    expect(src).toMatch(/await preparePublish\(\s*serviceClient\s*,[\s\S]{0,1500}?reason:\s*\{\s*kind:\s*'operator'\s*\}/)
    expect(src).toMatch(/after\(async \(\) => \{[\s\S]{0,200}?await submitPublish\(prepared\)/)
  })

  it('the agent tool routes through the same function and writes no post row of its own', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const src = fs.readFileSync(path.join(process.cwd(), 'src/lib/agent/agent-tools.ts'), 'utf8')

    expect(src).toMatch(/await publishContentOutputHeadless\(serviceClient,\s*\{/)
    // The two halves of the shipped defect, asserted as the whole statement each was part of.
    expect(src).not.toMatch(/from\('content_output_posts'\)\s*\n?\s*\.upsert\(/)
    expect(src).not.toMatch(/update\(\{\s*review_status:\s*'published'\s*\}\)/)
  })
})

describe('ENG-1177 — a reel\'s cover', () => {
  const reel = (content: Record<string, unknown>) => ({ video_url: 'https://p.supabase.co/storage/v1/object/public/ai_videos/o/r.mp4', content }) as never
  it('a cleaned cover is sent as the cover IMAGE (signed); otherwise the frame time, as before', async () => {
    expect(await resolveMedia(reel({ cover_cleaned: true, thumbnail_url: 'https://p.supabase.co/storage/v1/object/public/ai_videos/o/r-still.png', cover_seconds: 3.2 }), 'reel'))
      .toEqual([{ url: 'https://p.supabase.co/storage/v1/object/public/ai_videos/o/r.mp4?signed=1', thumbnail_timestamp_ms: 3200, thumbnail_url: 'https://p.supabase.co/storage/v1/object/public/ai_videos/o/r-still.png?signed=1' }])
    expect(await resolveMedia(reel({ thumbnail_url: 'https://x/still.png', cover_seconds: 3.2 }), 'reel'))
      .toEqual([{ url: 'https://p.supabase.co/storage/v1/object/public/ai_videos/o/r.mp4?signed=1', thumbnail_timestamp_ms: 3200 }])
  })

  it('review: a cover image that cannot be signed never stops the post (the frame time stands in)', async () => {
    vi.mocked(prepareMediaForPostForMe).mockImplementationOnce(async (url: string) => `${url}?signed=1`).mockRejectedValueOnce(new Error('sign failed'))
    expect(await resolveMedia(reel({ cover_cleaned: true, thumbnail_url: 'https://p.supabase.co/storage/v1/object/public/ai_videos/o/r-still.png', cover_seconds: 3.2 }), 'reel'))
      .toEqual([{ url: 'https://p.supabase.co/storage/v1/object/public/ai_videos/o/r.mp4?signed=1', thumbnail_timestamp_ms: 3200 }])
  })
})

describe('ENG-1179 — a video carousel', () => {
  const piece = { video_url: 'https://cdn/feed.mp4', generated_image_urls: ['https://img/2.png', 'https://img/3.png'], content: { kind: 'video_carousel' } } as never
  it('the 4:5 video first, then the slides, all signed; never as a reel', async () => {
    expect(await resolveMedia(piece, 'carousel')).toEqual([{ url: 'https://cdn/feed.mp4?signed=1' }, { url: 'https://img/2.png?signed=1' }, { url: 'https://img/3.png?signed=1' }])
    expect(await resolveMedia(piece, 'reel')).toEqual([])
  })
})

describe('ENG-2045 — X takes the first 4 carousel pictures', () => {
  const slides = (count: number) => ({
    generated_image_urls: Array.from({ length: count }, (_, index) => `https://cdn.example/${index + 1}.png`),
  }) as never

  it('sends every picture when there are 4 or fewer, and only the first 4 when there are more', async () => {
    expect(await resolveMedia(slides(4), 'image_tweet')).toEqual([
      { url: 'https://cdn.example/1.png?signed=1' },
      { url: 'https://cdn.example/2.png?signed=1' },
      { url: 'https://cdn.example/3.png?signed=1' },
      { url: 'https://cdn.example/4.png?signed=1' },
    ])
    expect(await resolveMedia(slides(7), 'image_tweet')).toEqual([
      { url: 'https://cdn.example/1.png?signed=1' },
      { url: 'https://cdn.example/2.png?signed=1' },
      { url: 'https://cdn.example/3.png?signed=1' },
      { url: 'https://cdn.example/4.png?signed=1' },
    ])
  })

  it('other destinations still get the whole carousel', async () => {
    const sent = await resolveMedia(slides(5), 'multi_photo')
    expect(sent).toHaveLength(5)
  })
})

describe('ENG-2090 — one chosen carousel slide', () => {
  const slides = (count: number) => ({
    generated_image_urls: Array.from({ length: count }, (_, index) => `https://cdn.example/${index + 1}.png`),
  }) as never

  it('sends only the chosen picture, including one past the first 4 on X', async () => {
    expect(await resolveMedia(slides(5), 'image_tweet', { slideIndex: 4 })).toEqual([
      { url: 'https://cdn.example/5.png?signed=1' },
    ])
    expect(await resolveMedia(slides(5), 'multi_photo', { slideIndex: 0 })).toEqual([
      { url: 'https://cdn.example/1.png?signed=1' },
    ])
    expect(await resolveMedia(slides(5), 'carousel', { slideIndex: 1 })).toEqual([
      { url: 'https://cdn.example/2.png?signed=1' },
    ])
    expect(await resolveMedia(slides(5), 'multi_image_li', { slideIndex: 2 })).toEqual([
      { url: 'https://cdn.example/3.png?signed=1' },
    ])
  })

  it('no choice still sends the first 4 to X and every picture to Facebook', async () => {
    expect(await resolveMedia(slides(5), 'image_tweet', { slideIndex: null })).toHaveLength(4)
    expect(await resolveMedia(slides(5), 'multi_photo', { slideIndex: null })).toHaveLength(5)
  })

  it('a raw slide number maps to the kept file, so slide 2 is not slide-5 and slide 3 is not the hero', async () => {
    const output = {
      generated_image_urls: [
        'https://cdn.example/slide-4.png',
        'https://cdn.example/slide-4-repeat.png',
        'https://cdn.example/slide-5.png',
      ],
      hero_image: { image_url: 'https://cdn.example/hero.png' },
    } as never
    expect(await resolveMedia(output, 'carousel', { slideIndex: 0 })).toEqual([
      { url: 'https://cdn.example/slide-4-repeat.png?signed=1' },
    ])
    expect(await resolveMedia(output, 'carousel', { slideIndex: 1 })).toEqual([
      { url: 'https://cdn.example/slide-4-repeat.png?signed=1' },
    ])
    expect(await resolveMedia(output, 'carousel', { slideIndex: 2 })).toEqual([
      { url: 'https://cdn.example/slide-5.png?signed=1' },
    ])
  })

  it('a Facebook post of slide 5 sends that picture and nothing else', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      generated_image_urls: ['https://cdn.example/1.png', 'https://cdn.example/2.png', 'https://cdn.example/3.png', 'https://cdn.example/4.png', 'https://cdn.example/5.png'],
    } as never)
    const { client } = makeClient({
      format: 'graphic',
      specName: 'Carousel 5',
      connection: { postforme_account_id: 'acct-1' },
    })
    const result = await publishContentOutputHeadless(client as never, input({
      platform: 'facebook',
      postType: 'multi_photo',
      payload: { text: 'Headline', slide: 5 },
      reason: { kind: 'operator' },
    }))
    expect(result.ok).toBe(true)
    expect(vi.mocked(createPost).mock.calls[0][0].media).toEqual([
      { url: 'https://cdn.example/5.png?signed=1' },
    ])
  })

  it('a slide that is not on the carousel is refused before anything is sent', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue({
      ...GRAPHIC_OUTPUT,
      generated_image_urls: ['https://cdn.example/1.png', 'https://cdn.example/2.png', 'https://cdn.example/3.png', 'https://cdn.example/4.png', 'https://cdn.example/5.png'],
    } as never)
    const { client } = makeClient({
      format: 'graphic',
      specName: 'Carousel 5',
      connection: { postforme_account_id: 'acct-1' },
    })
    const result = await publishContentOutputHeadless(client as never, input({
      platform: 'x',
      postType: 'image_tweet',
      payload: { text: 'Headline', slide: 6 },
      reason: { kind: 'operator' },
    }))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.reason).toMatch(/1 to 5/)
    expect(vi.mocked(createPost)).not.toHaveBeenCalled()
  })
})

describe('ENG-1383 — a highlight reel of the operator\'s own pasted video', () => {
  const X_POST = [{ url: 'https://x.com/cb_doge/status/2110915288296575280', title: 'Here’s the full Tesla Roadster unveiling event.', source_name: '@cb_doge' }]
  const reel = (contentClass: string) => ({
    ...GRAPHIC_OUTPUT,
    content_class: contentClass,
    research_derived: true,
    sources: X_POST,
    content: { kind: 'styled_video', format: 'reel', plan_status: 'made', seconds: 20, pages: [{ kind: 'video', url: 'https://cdn.example/reel.mp4', seconds: 20 }], text: 'Tesla Roadster event shows hovering vehicle\n\nVideo: @cb_doge on X.' },
    generated_image_urls: [],
    video_url: 'https://cdn.example/reel.mp4',
    video_status: 'completed',
  })
  const client = () => makeClient({ format: 'video', specName: 'Reel', connection: { postforme_account_id: 'acct-1' } }).client

  it('pasted_video posts, the flag line and the video\'s source on the caption', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue(reel('pasted_video') as never)
    const result = await publishContentOutputHeadless(client() as never, input())
    expect(result.ok).toBe(true)
    const caption = vi.mocked(createPost).mock.calls[0][0].caption
    expect(caption).toContain("\n\nFrom @cb_doge's own footage.")
    expect(caption).toContain('Sources: x.com')
  })

  it('the same reel classed factual_unverified is refused, whatever the request says', async () => {
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue(reel('factual_unverified') as never)
    // Request fields can only change the caption, never the server-owned class the gate reads.
    const result = await publishContentOutputHeadless(client() as never, input({
      payload: { text: "Roadster.\n\nFrom @cb_doge's own footage.", content_class: 'pasted_video', pastedVideoSource: true },
      includeSources: false,
    }))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('sources_required')
    expect(createPost).not.toHaveBeenCalled()
  })
})

// ─── ENG-1666 — a piece Today still has booked posts at its slot, not by hand ───────────────────

describe('a piece booked on Today', () => {
  const LATER = { itemId: 'item-1', slotAt: '2026-10-25T05:45:00.000Z', timezone: 'Asia/Kuala_Lumpur', passed: false, alternative: false }

  it('asks before a hand post: refused with the slot time and nothing claimed (the 25 Oct reel)', async () => {
    vi.mocked(scheduledSlotFor).mockResolvedValueOnce(LATER)
    const { client, rpcCalls } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await preparePublish(client as never, input({ reason: { kind: 'operator' } }))

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('scheduled_in_plan')
    expect(result.refusal.reason).toMatch(/1:45 pm/)
    expect(result.http).toMatchObject({ status: 409, body: { code: 'scheduled_in_plan', canPostNow: true } })
    expect(rpcCalls).toHaveLength(0)
    expect(vi.mocked(scheduledSlotFor).mock.calls[0][1]).toBe(WORKSPACE)
  })

  it('posts when the operator pressed "Post now anyway"', async () => {
    vi.mocked(scheduledSlotFor).mockResolvedValueOnce(LATER)
    const { client, rpcCalls } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await preparePublish(client as never, input({ reason: { kind: 'operator' }, postNow: true }))

    expect(result.ok).toBe(true)
    expect(rpcCalls).toHaveLength(1)
  })

  it('never posts by hand when the story has a video carousel chosen, even with "post now"', async () => {
    vi.mocked(scheduledSlotFor).mockResolvedValueOnce({ ...LATER, alternative: true })
    const { client, rpcCalls } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await preparePublish(client as never, input({ reason: { kind: 'operator' }, postNow: true }))

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('scheduled_in_plan')
    expect(result.http?.body).toMatchObject({ canPostNow: false })
    expect(result.refusal.reason).toContain('never both')
    expect(rpcCalls).toHaveLength(0)
  })

  it('refuses the agent too: it has no "post now"', async () => {
    vi.mocked(scheduledSlotFor).mockResolvedValueOnce(LATER)
    const { client, rpcCalls } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await preparePublish(client as never, input({ reason: { kind: 'agent_tool', taskId: 't-1' } }))

    expect(result.ok).toBe(false)
    expect(rpcCalls).toHaveLength(0)
  })

  it('only gates Instagram, the one platform the slot posts to', async () => {
    vi.mocked(scheduledSlotFor).mockResolvedValue(LATER)
    const { client } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await preparePublish(client as never, input({ reason: { kind: 'operator' }, platform: 'linkedin' }))

    expect(scheduledSlotFor).not.toHaveBeenCalled()
    expect(result.ok ? null : result.refusal.code).not.toBe('scheduled_in_plan')
    vi.mocked(scheduledSlotFor).mockResolvedValue(null)
  })

  it('is never asked for the routine itself: its publish IS the slot', async () => {
    const { client } = makeClient({ connection: { postforme_account_id: 'acct-1' } })

    const result = await preparePublish(client as never, input())

    expect(result.ok).toBe(true)
    expect(scheduledSlotFor).not.toHaveBeenCalled()
  })
})
