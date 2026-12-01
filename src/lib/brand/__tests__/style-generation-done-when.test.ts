// @vitest-environment node
/**
 * ENG-1543 Done-when gaps the engine/billing files do not cover: staff-only routes, 409/429/503,
 * approve → painting, retry only on a failed set, and adopt as an ordinary generated set.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const {
  getUser,
  resolveWorkspaceActor,
  forbidIfExternal,
  isStaffActor,
  findRunningStyleGeneration,
  insertStyleGeneration,
  readStyleGeneration,
  saveStyleGeneration,
  listStyleVariations,
  insertPlannedVariation,
  quoteStyleRound,
  enqueueWorkflowRun,
  createReferenceSet,
  setReferenceSetItemRole,
  selectReferenceSetAsStyle,
  updateStyleVariation,
  requeueUnchargedVariation,
  savePaintState,
  runChargedPaint,
  reportOpsAlert,
  resolveWorkspaceBilling,
} = vi.hoisted(() => ({
  getUser: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  forbidIfExternal: vi.fn(),
  isStaffActor: vi.fn(),
  findRunningStyleGeneration: vi.fn(),
  insertStyleGeneration: vi.fn(),
  readStyleGeneration: vi.fn(),
  saveStyleGeneration: vi.fn(),
  listStyleVariations: vi.fn(),
  insertPlannedVariation: vi.fn(),
  quoteStyleRound: vi.fn(),
  enqueueWorkflowRun: vi.fn(),
  createReferenceSet: vi.fn(),
  setReferenceSetItemRole: vi.fn(),
  selectReferenceSetAsStyle: vi.fn(),
  updateStyleVariation: vi.fn(),
  requeueUnchargedVariation: vi.fn(),
  savePaintState: vi.fn(),
  runChargedPaint: vi.fn(),
  reportOpsAlert: vi.fn(),
  resolveWorkspaceBilling: vi.fn(),
}))

// ENG-1553 — who pays decides whether a client owner may make style sets.
vi.mock('@/lib/usage/workspace-payer', async (orig) => ({
  ...(await orig<typeof import('@/lib/usage/workspace-payer')>()),
  resolveWorkspaceBilling,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser } }),
}))

vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor, isStaffActor }
})

vi.mock('@/lib/workspace/mc-capability-gates', () => ({
  forbidIfExternal,
}))

vi.mock('@/lib/brand/style-generation-store', async (orig) => {
  const actual = await orig<typeof import('@/lib/brand/style-generation-store')>()
  return {
    ...actual,
    findRunningStyleGeneration,
    insertStyleGeneration,
    readStyleGeneration,
    saveStyleGeneration,
    listStyleVariations,
    insertPlannedVariation,
    requeueUnchargedVariation,
    savePaintState,
  }
})
// ENG-1548 — no reel round is running in these tests.
vi.mock('@/lib/brand/reel-style-round', () => ({
  findRunningReelRound: vi.fn(async () => null),
  releaseStaleReelRound: vi.fn(async () => true),
  reelRoundIsStale: vi.fn((round: { updatedAt: string }, now: number) => now - Date.parse(round.updatedAt) > 600_000),
}))
vi.mock('@/lib/brand/style-generation-charge', async (orig) => {
  const actual = await orig<typeof import('@/lib/brand/style-generation-charge')>()
  return { ...actual, runChargedPaint }
})
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert }))

vi.mock('@/lib/usage/style-set-billing', async (orig) => {
  const actual = await orig<typeof import('@/lib/usage/style-set-billing')>()
  return { ...actual, quoteStyleRound }
})

vi.mock('@/lib/workflow/enqueue', () => ({
  enqueueWorkflowRun,
}))

vi.mock('workflow/api', () => ({
  resumeHook: vi.fn(async () => undefined),
  start: vi.fn(),
}))

vi.mock('@/workflows/style-generation', () => ({
  styleGenerationWorkflow: async () => undefined,
  styleGenerationRetryWorkflow: async () => undefined,
}))

vi.mock('@/lib/brand/reference-sets', async (orig) => {
  const actual = await orig<typeof import('@/lib/brand/reference-sets')>()
  return { ...actual, createReferenceSet, setReferenceSetItemRole, selectReferenceSetAsStyle }
})

// ENG-1760 — a post that is not saved yet is read and saved (mocked: no Apify call here).
const { savePostLinkAsSet } = vi.hoisted(() => ({ savePostLinkAsSet: vi.fn() }))
vi.mock('@/lib/brand/instagram-post-set', async (orig) => ({ ...(await orig<typeof import('@/lib/brand/instagram-post-set')>()), savePostLinkAsSet }))

// ENG-2510 — the approved post a round is previewed on. A story by default; null for "none yet".
const { loadPreviewStory } = vi.hoisted(() => ({ loadPreviewStory: vi.fn() }))
vi.mock('@/lib/brand/style-preview-story', async (orig) => ({ ...(await orig<typeof import('@/lib/brand/style-preview-story')>()), loadPreviewStory }))

vi.mock('@/lib/brand/style-generations', async (orig) => {
  const actual = await orig<typeof import('@/lib/brand/style-generations')>()
  return { ...actual, updateStyleVariation }
})

import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { STYLE_GENERATOR_OWNER_OR_STAFF } from '@/lib/brand/style-generation-role'
import {
  abandonUnstartedRetry,
  activeStyleGeneration,
  adoptVariation,
  approveReading,
  asRoundRefusal,
  cancelStyleRound,
  finishStyleRound,
  openRetry,
  paintOneVariation,
  prepareVariationPlans,
  stopRound,
  readingRecorded,
} from '@/lib/brand/style-generation-run'
import { instagramLinkForms, openStyleRound, REEL_ROUND_RUNNING, styleRoundStartInfo } from '@/lib/brand/style-generation-start'
import { NO_APPROVED_POST } from '@/lib/brand/style-preview-story'
import { POST as startRound } from '@/app/api/w/[workspaceId]/brand-kit/style-generations/route'
import { GET as readStartInfo } from '@/app/api/w/[workspaceId]/brand-kit/style-generations/start-info/route'
import { approveStyleReadingBodySchema, startStyleGenerationBodySchema, styleGenerationView, type StyleGenerationInputs } from '@/lib/brand/style-generation-contract'

const WS = '11111111-1111-4111-8111-111111111111'
const KIT = '22222222-2222-4222-8222-222222222222'
const ROUND = '33333333-3333-4333-8333-333333333333'
const VARIATION = '44444444-4444-4444-8444-444444444444'
const ASSET_A = '55555555-5555-4555-8555-555555555555'
const ASSET_B = '66666666-6666-4666-8666-666666666666'
const SET = '77777777-7777-4777-8777-777777777777'
const ACTOR = '88888888-8888-4888-8888-888888888888'
const REF = '99999999-9999-4999-8999-999999999999'

function fakeClient() {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { id: WS, brand_kit_id: KIT }, error: null }),
        }),
      }),
      update: () => ({
        eq: () => ({
          // ENG-2419 — touchStyleRound adds `.lt(...)` after its two `eq`s.
          eq: () => Object.assign(Promise.resolve({ error: null }), { lt: async () => ({ error: null }) }),
        }),
      }),
    }),
  }
}

function staffActor() {
  getUser.mockResolvedValue({ data: { user: { id: ACTOR } } })
  resolveWorkspaceActor.mockResolvedValue({
    ok: true,
    client: fakeClient(),
    workspaceId: WS,
    actorUserId: ACTOR,
    via: 'staff',
  })
  forbidIfExternal.mockResolvedValue(null)
  isStaffActor.mockResolvedValue(true)
}

function awaitingInputs(): StyleGenerationInputs {
  return {
    version: 1,
    mode: 'make_it_mine',
    kind: 'image_carousel',
    stage: 'awaiting_approval',
    approved: false,
    source: { referenceSetId: REF },
    reference: { name: 'Example', origin: 'upload', slides: [{ assetId: ASSET_A, path: 'ref/a.png' }] },
    brand: {
      colours: ['#111111'],
      headingFont: 'Newsreader',
      bodyFont: 'Inter',
      headingCatalogId: KIT,
      bodyCatalogId: KIT,
      lookInWords: 'quiet navy',
      palette: { background: '#111111', foreground: '#ffffff', accent: '#00b889' },
      logoPath: null,
      logoPlacement: null,
    },
    story: { contentOutputId: 'piece', title: 'Kenya sells a stake', lines: ['Kenya sells a stake'], photos: [] },
    layout: [],
    reading: {
      keep: [{ id: 'keep:1', text: 'Cover: headline.', checked: true }],
      leaveOut: [{ id: 'leave:1', text: 'Download the A47 app now', why: 'example words', checked: true }],
    },
    quote: { usageCents: 265, minutes: 3, roundsLeftThisWeek: 2 },
    error: null,
  }
}

function roundRow(over: Partial<{ status: 'running' | 'ready' | 'failed'; inputs: StyleGenerationInputs }> = {}) {
  return {
    id: ROUND,
    workspaceId: WS,
    brandKitId: KIT,
    status: over.status ?? 'running' as const,
    createdBy: ACTOR,
    workflowRunId: 'run-1',
    updatedAt: '2026-10-23T00:00:00.000Z',
    inputs: over.inputs ?? awaitingInputs(),
  }
}

function variationRow(status: 'queued' | 'painting' | 'ready' | 'failed', chargeStatus: string | null = 'refunded') {
  return {
    id: VARIATION,
    letter: 'A' as const,
    version: 1,
    spec: { palette: { background: '#111', foreground: '#fff', accent: '#0b8' } },
    preview_paths: [{ path: 'set/cover.png' }, { path: 'set/end.png' }],
    paint_state: {
      status,
      name: 'Closest to the example',
      description: 'The example, in brand colours.',
      done: status === 'ready' ? 2 : 0,
      total: 2,
      slides: [
        { role: 'cover', label: 'Cover', path: 'set/cover.png', ready: status === 'ready', assetId: ASSET_A, checks: null },
        { role: 'end', label: 'End', path: 'set/end.png', ready: status === 'ready', assetId: ASSET_B, checks: null },
      ],
    },
    charge_status: chargeStatus,
    adopted_reference_set_id: null,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('STYLE_SET_GENERATOR_ENABLED', 'true')
  staffActor()
  saveStyleGeneration.mockResolvedValue(true)
  insertStyleGeneration.mockResolvedValue(roundRow())
  insertPlannedVariation.mockResolvedValue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1')
  createReferenceSet.mockResolvedValue({ id: SET, origin: 'generated', name: 'Torchlight painted A', items: [] })
  updateStyleVariation.mockResolvedValue({ id: VARIATION })
  requeueUnchargedVariation.mockResolvedValue(true)
  savePaintState.mockResolvedValue(undefined)
  reportOpsAlert.mockResolvedValue({ outcome: 'inserted' })
  findRunningStyleGeneration.mockResolvedValue(null)
  loadPreviewStory.mockResolvedValue({ contentOutputId: 'piece', title: 'Kenya sells a stake', lines: ['Kenya sells a stake'], photos: [] })
})

describe('who may use the routes (ENG-1553: staff, and client owners whoever pays)', () => {
  it('returns 401 with no session and 403 for an external', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const unsigned = await authoriseStyleGeneration(WS)
    expect(unsigned.ok).toBe(false)
    if (!unsigned.ok) expect(unsigned.response.status).toBe(401)

    staffActor()
    forbidIfExternal.mockResolvedValue(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))
    const external = await authoriseStyleGeneration(WS)
    expect(external.ok).toBe(false)
    if (!external.ok) expect(external.response.status).toBe(403)
    expect(isStaffActor).not.toHaveBeenCalled()
  })

  it('lets a client owner in when the brand is billed to their own account', async () => {
    staffActor()
    resolveWorkspaceActor.mockResolvedValue({ ok: true, client: fakeClient(), workspaceId: WS, actorUserId: ACTOR, via: 'owner' })
    isStaffActor.mockResolvedValue(false)
    resolveWorkspaceBilling.mockResolvedValue({ paidBy: 'client' })
    const owner = await authoriseStyleGeneration(WS)
    expect(owner.ok).toBe(true)
    if (owner.ok) expect(owner.role).toBe('owner')
  })

  it('lets an owner in when A47 pays for the brand (Andre, 1 Dec 2026)', async () => {
    staffActor()
    resolveWorkspaceActor.mockResolvedValue({ ok: true, client: fakeClient(), workspaceId: WS, actorUserId: ACTOR, via: 'owner' })
    isStaffActor.mockResolvedValue(false)
    resolveWorkspaceBilling.mockResolvedValue({ paidBy: 'a47' })
    const a47Paid = await authoriseStyleGeneration(WS)
    expect(a47Paid.ok).toBe(true)
    if (a47Paid.ok) expect(a47Paid.role).toBe('owner')
  })

  it('refuses a non-staff person admitted any other way (an allowlisted reviewer)', async () => {
    staffActor()
    isStaffActor.mockResolvedValue(false)
    resolveWorkspaceBilling.mockResolvedValue({ paidBy: 'a47' })
    resolveWorkspaceActor.mockResolvedValue({ ok: true, client: fakeClient(), workspaceId: WS, actorUserId: ACTOR, via: 'allowlist' })
    const guest = await authoriseStyleGeneration(WS)
    expect(guest.ok).toBe(false)
    if (!guest.ok) {
      expect(guest.response.status).toBe(403)
      expect(await guest.response.json()).toEqual({ error: STYLE_GENERATOR_OWNER_OR_STAFF })
    }
  })
})

describe('start refusals', () => {
  it('returns 409 when a round is already running', async () => {
    findRunningStyleGeneration.mockResolvedValue(roundRow())
    await expect(openStyleRound(fakeClient() as never, {
      workspaceId: WS,
      actorUserId: ACTOR,
      body: { kind: 'image_carousel', mode: 'make_it_mine', source: { referenceSetId: REF } },
      now: Date.parse('2026-10-23T01:00:00.000Z'),
    })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/already running/), detail: { roundId: ROUND } })
    expect(quoteStyleRound).not.toHaveBeenCalled()
    expect(insertStyleGeneration).not.toHaveBeenCalled()
  })

  it('returns 429 at the weekly cap and names the reset day', async () => {
    findRunningStyleGeneration.mockResolvedValue(null)
    quoteStyleRound.mockResolvedValue({
      usageCents: 265,
      minutes: 3,
      roundsLeftThisWeek: 0,
      resetsAt: '2026-10-14T15:00:00.000Z',
      blocked: {
        message: 'This brand has already made 3 style rounds this week. The next round is available on Wednesday 14 October at 15:00 UTC. Redoing one set does not count toward this.',
        resetsAt: '2026-10-14T15:00:00.000Z',
      },
      billing: { paidBy: 'a47' },
    })
    try {
      await openStyleRound(fakeClient() as never, {
        workspaceId: WS,
        actorUserId: ACTOR,
        body: { kind: 'image_carousel', mode: 'make_it_mine', source: { referenceSetId: REF } },
      })
      expect.unreachable()
    } catch (error) {
      const refusal = asRoundRefusal(error)
      expect(refusal?.status).toBe(429)
      expect(refusal?.message).toContain('3 style rounds')
      expect(refusal?.message).toContain('Wednesday 14 October at 15:00 UTC')
    }
    expect(insertStyleGeneration).not.toHaveBeenCalled()
  })

  it('ENG-1782: start-info gives the price and rounds left before Start, and the reason at the cap', async () => {
    const params = { params: Promise.resolve({ workspaceId: WS }) }
    const request = new NextRequest(`https://stg.a47media.com/api/w/${WS}/brand-kit/style-generations/start-info`)
    quoteStyleRound.mockResolvedValue({ usageCents: 265, minutes: 3, roundsLeftThisWeek: 2, resetsAt: '2026-11-04T15:00:00.000Z', blocked: null, billing: { paidBy: 'a47' } })
    const open = await readStartInfo(request, params)
    expect(open.status).toBe(200)
    expect(await open.json()).toEqual({ quote: { usageCents: 265, minutes: 3, roundsLeftThisWeek: 2, resetsAt: '2026-11-04T15:00:00.000Z' }, blocked: null })
    expect(quoteStyleRound).toHaveBeenCalledWith(expect.anything(), { workspaceId: WS, actorUserId: ACTOR, now: expect.any(Number) })
    expect(insertStyleGeneration).not.toHaveBeenCalled()

    quoteStyleRound.mockResolvedValue({ usageCents: 265, minutes: 3, roundsLeftThisWeek: 0, resetsAt: '2026-11-04T15:00:00.000Z', blocked: { message: 'This brand has already made 3 style rounds this week.', resetsAt: '2026-11-04T15:00:00.000Z' }, billing: { paidBy: 'a47' } })
    expect(await (await readStartInfo(request, params)).json()).toMatchObject({ quote: { roundsLeftThisWeek: 0 }, blocked: 'This brand has already made 3 style rounds this week.' })

    isStaffActor.mockResolvedValue(false)
    expect((await readStartInfo(request, params)).status).toBe(403)
  })

  it('ENG-1782: start-info says so while a reel round runs, and ignores one that stopped moving', async () => {
    const { findRunningReelRound } = await import('@/lib/brand/reel-style-round')
    quoteStyleRound.mockResolvedValue({ usageCents: 265, minutes: 3, roundsLeftThisWeek: 2, resetsAt: '2026-11-04T15:00:00.000Z', blocked: null, billing: { paidBy: 'a47' } })
    const now = Date.parse('2026-10-29T08:00:00.000Z')
    vi.mocked(findRunningReelRound).mockResolvedValueOnce({ id: ROUND, updatedAt: '2026-10-29T07:59:00.000Z' } as never)
    expect((await styleRoundStartInfo(fakeClient() as never, WS, ACTOR, now)).blocked).toBe(REEL_ROUND_RUNNING)
    vi.mocked(findRunningReelRound).mockResolvedValueOnce({ id: ROUND, updatedAt: '2026-10-29T06:00:00.000Z' } as never)
    expect((await styleRoundStartInfo(fakeClient() as never, WS, ACTOR, now)).blocked).toBeNull()
  })

  describe('a brand with no approved post yet (ENG-2510)', () => {
    const open = { usageCents: 265, minutes: 3, roundsLeftThisWeek: 2, resetsAt: '2026-11-04T15:00:00.000Z', blocked: null, billing: { paidBy: 'client', billingPublisherId: ACTOR, a47Reason: null } }

    it('start-info greys out Paint with "Approve a post first" before anything starts', async () => {
      quoteStyleRound.mockResolvedValue(open)
      loadPreviewStory.mockResolvedValue(null)
      const info = await styleRoundStartInfo(fakeClient() as never, WS, ACTOR)
      expect(info).toEqual({ quote: { usageCents: 265, minutes: 3, roundsLeftThisWeek: 2, resetsAt: '2026-11-04T15:00:00.000Z' }, blocked: NO_APPROVED_POST, needsApprovedPost: true })
      expect(loadPreviewStory).toHaveBeenCalledWith(expect.anything(), WS)
      expect(insertStyleGeneration).not.toHaveBeenCalled()
    })

    it('start-info keeps the week cap as the reason when both apply, and says nothing extra with a post', async () => {
      loadPreviewStory.mockResolvedValue(null)
      quoteStyleRound.mockResolvedValue({ ...open, roundsLeftThisWeek: 0, blocked: { message: 'This brand has already made 3 style rounds this week.', resetsAt: open.resetsAt } })
      const capped = await styleRoundStartInfo(fakeClient() as never, WS, ACTOR)
      expect(capped.blocked).toBe('This brand has already made 3 style rounds this week.')
      expect(capped.needsApprovedPost).toBeUndefined()

      loadPreviewStory.mockResolvedValue({ contentOutputId: 'piece', title: 'A post', lines: ['A post'], photos: ['https://x.supabase.co/a.jpg'] })
      quoteStyleRound.mockResolvedValue(open)
      const fine = await styleRoundStartInfo(fakeClient() as never, WS, ACTOR)
      expect(fine.blocked).toBeNull()
      expect(fine.needsApprovedPost).toBeUndefined()
    })

    it.each([
      ['an example', { kind: 'image_carousel', mode: 'make_it_mine', source: { instagramPostUrl: 'https://www.instagram.com/p/NEW123/' } }],
      ['trending formats', { kind: 'image_carousel', mode: 'trends', source: { trendFormatIds: [] } }],
    ] as const)('the start route refuses a round from %s: no round, no post read, nothing charged', async (_label, body) => {
      quoteStyleRound.mockResolvedValue(open)
      loadPreviewStory.mockResolvedValue(null)
      // The link is not saved yet, so a round that got past the check would read the post.
      const unsaved = {
        from: () => ({
          select: () => ({
            eq: () => ({
              in: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
              maybeSingle: async () => ({ data: { id: WS, brand_kit_id: KIT }, error: null }),
            }),
          }),
        }),
      }
      await expect(openStyleRound(unsaved as never, { workspaceId: WS, actorUserId: ACTOR, body: body as never }))
        .rejects.toMatchObject({ status: 400, message: NO_APPROVED_POST })
      expect(savePostLinkAsSet).not.toHaveBeenCalled()
      expect(insertStyleGeneration).not.toHaveBeenCalled()
    })
  })

  it('returns 503 when the job does not start, marks the round failed, and does not charge', async () => {
    findRunningStyleGeneration.mockResolvedValue(null)
    quoteStyleRound.mockResolvedValue({
      usageCents: 265,
      minutes: 3,
      roundsLeftThisWeek: 3,
      resetsAt: '2026-10-28T00:00:00.000Z',
      blocked: null,
      billing: { paidBy: 'a47', billingPublisherId: null, a47Reason: 'staff_confirmed' },
    })
    enqueueWorkflowRun.mockResolvedValue({ started: false })
    readStyleGeneration.mockResolvedValue(roundRow())

    const response = await startRound(
      new NextRequest('http://local.test', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'image_carousel',
          mode: 'make_it_mine',
          source: { referenceSetId: REF },
        }),
      }),
      { params: Promise.resolve({ workspaceId: WS }) },
    )
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'The job did not start. Nothing was charged.' })
    expect(saveStyleGeneration).toHaveBeenCalledWith(
      expect.anything(),
      WS,
      ROUND,
      expect.objectContaining({ stage: 'done', error: 'The job did not start. Nothing was charged.' }),
      'failed',
    )
  })
})

describe('approve, retry, and adopt', () => {
  it('approve writes the reading and the route answers painting', async () => {
    readStyleGeneration.mockResolvedValue(roundRow())
    await approveReading(fakeClient() as never, { workspaceId: WS, generationId: ROUND, actorUserId: ACTOR }, ['keep:1'], [])
    expect(saveStyleGeneration).toHaveBeenCalledWith(
      expect.anything(),
      WS,
      ROUND,
      expect.objectContaining({
        approved: true,
        reading: expect.objectContaining({
          keep: [expect.objectContaining({ id: 'keep:1', checked: true })],
          leaveOut: [expect.objectContaining({ id: 'leave:1', checked: false })],
        }),
      }),
      'running',
    )

    const many = Array.from({ length: 60 }, (_, index) => `leave:words:${index}:0`)
    expect(approveStyleReadingBodySchema.safeParse({ keep: ['keep:1'], leaveOut: many }).success).toBe(true)
  })

  it('retry refuses a set that did not fail, and opens a new version when it did', async () => {
    readStyleGeneration.mockResolvedValue(roundRow())
    listStyleVariations.mockResolvedValue([variationRow('ready', 'settled')])
    await expect(openRetry(fakeClient() as never, {
      workspaceId: WS,
      generationId: ROUND,
      actorUserId: ACTOR,
    }, 'A')).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/failed/) })
    expect(insertPlannedVariation).not.toHaveBeenCalled()

    listStyleVariations.mockResolvedValue([variationRow('failed', 'refunded')])
    const opened = await openRetry(fakeClient() as never, {
      workspaceId: WS,
      generationId: ROUND,
      actorUserId: ACTOR,
    }, 'A')
    expect(opened.version).toBe(2)
    expect(insertPlannedVariation).toHaveBeenCalledWith(
      expect.anything(),
      WS,
      ROUND,
      expect.objectContaining({ letter: 'A', version: 2, parentVariationId: VARIATION }),
      expect.objectContaining({ status: 'queued' }),
    )
  })

  it('adopt saves an ordinary reference set with origin generated', async () => {
    readStyleGeneration.mockResolvedValue(roundRow({ status: 'ready', inputs: { ...awaitingInputs(), approved: true, stage: 'done' } }))
    listStyleVariations.mockResolvedValue([variationRow('ready', 'settled')])
    const saved = await adoptVariation(
      fakeClient() as never,
      { workspaceId: WS, generationId: ROUND, actorUserId: ACTOR },
      'A',
      'Torchlight painted A',
      true,
    )
    expect(saved).toEqual({ referenceSetId: SET })
    expect(createReferenceSet).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      workspaceId: WS,
      brandKitId: KIT,
      name: 'Torchlight painted A',
      origin: 'generated',
      assetIds: [ASSET_A, ASSET_B],
    }))
    expect(updateStyleVariation).toHaveBeenCalledWith(expect.anything(), WS, VARIATION, { adoptedReferenceSetId: SET })
    expect(selectReferenceSetAsStyle).toHaveBeenCalledWith(expect.anything(), WS, SET)
  })
})

describe('money and the one-round rule (review fixes)', () => {
  const job = { workspaceId: WS, generationId: ROUND, actorUserId: ACTOR }

  it('returns 409 when a second round wins the race to the insert', async () => {
    insertStyleGeneration.mockResolvedValue(null)
    quoteStyleRound.mockResolvedValue({
      usageCents: 265,
      minutes: 3,
      roundsLeftThisWeek: 2,
      resetsAt: '2026-10-27T00:00:00.000Z',
      blocked: null,
      billing: { paidBy: 'a47', billingPublisherId: null, a47Reason: 'no_billing_account' },
    })
    await expect(openStyleRound(fakeClient() as never, {
      workspaceId: WS,
      actorUserId: ACTOR,
      body: { kind: 'image_carousel', mode: 'make_it_mine', source: { referenceSetId: REF } },
    })).rejects.toMatchObject({ status: 409 })
  })

  it('queues a set that was never charged again as itself, so its hold is checked as a fresh set', async () => {
    readStyleGeneration.mockResolvedValue(roundRow({ status: 'ready', inputs: { ...awaitingInputs(), approved: true, stage: 'done' } }))
    listStyleVariations.mockResolvedValue([variationRow('failed', null)])
    const opened = await openRetry(fakeClient() as never, job, 'A')
    expect(opened).toEqual({ version: 1, variationId: VARIATION })
    expect(insertPlannedVariation).not.toHaveBeenCalled()
    expect(requeueUnchargedVariation).toHaveBeenCalledWith(expect.anything(), VARIATION, expect.objectContaining({ status: 'queued', done: 0 }))
    expect(saveStyleGeneration).toHaveBeenCalledWith(expect.anything(), WS, ROUND, expect.objectContaining({ stage: 'painting' }), 'running')

    requeueUnchargedVariation.mockResolvedValue(false)
    await expect(openRetry(fakeClient() as never, job, 'A')).rejects.toMatchObject({ status: 409 })
  })

  it('does not reopen a finished round while another round is running', async () => {
    readStyleGeneration.mockResolvedValue(roundRow({ status: 'ready', inputs: { ...awaitingInputs(), approved: true, stage: 'done' } }))
    listStyleVariations.mockResolvedValue([variationRow('failed', 'refunded')])
    findRunningStyleGeneration.mockResolvedValue({ ...roundRow(), id: 'another-round' })
    await expect(openRetry(fakeClient() as never, job, 'A')).rejects.toMatchObject({ status: 409 })
    expect(insertPlannedVariation).not.toHaveBeenCalled()
    expect(saveStyleGeneration).not.toHaveBeenCalled()
  })

  it('leaves the round running while another set is still painting, and closes it once none is', async () => {
    readStyleGeneration.mockResolvedValue(roundRow({ inputs: { ...awaitingInputs(), approved: true, stage: 'painting' } }))
    listStyleVariations.mockResolvedValue([variationRow('failed', 'refunded'), { ...variationRow('painting', 'held'), id: 'b', letter: 'B' }])
    await finishStyleRound(fakeClient() as never, job)
    expect(saveStyleGeneration).not.toHaveBeenCalled()

    listStyleVariations.mockResolvedValue([variationRow('failed', 'refunded'), { ...variationRow('ready', 'settled'), id: 'b', letter: 'B' }])
    await finishStyleRound(fakeClient() as never, job)
    expect(saveStyleGeneration).toHaveBeenCalledWith(expect.anything(), WS, ROUND, expect.objectContaining({ stage: 'done' }), 'ready')
  })

  it('tells ops, and paints nothing, when a hold errors but the set is still held', async () => {
    readStyleGeneration.mockResolvedValue(roundRow({ inputs: { ...awaitingInputs(), approved: true, stage: 'painting' } }))
    listStyleVariations.mockResolvedValue([variationRow('queued', 'held')])
    runChargedPaint.mockResolvedValue({ ok: false, outcome: 'error', message: 'style sets: the hold went through but could not be recorded; try again.' })
    await paintOneVariation(fakeClient() as never, job, 'A')
    expect(reportOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      kind: 'style_set_charge_indeterminate',
      dedupeKey: `style-set:${VARIATION}`,
    }))
    expect(savePaintState).toHaveBeenCalledWith(expect.anything(), WS, VARIATION, expect.objectContaining({
      status: 'failed',
      error: expect.stringMatching(/could not be confirmed/),
    }))

    // A refusal that held nothing (the weekly cap) is a plain failure: no alert.
    reportOpsAlert.mockClear()
    listStyleVariations.mockResolvedValue([variationRow('queued', null)])
    runChargedPaint.mockResolvedValue({ ok: false, outcome: 'cap', message: 'Three rounds a week.', resetsAt: '2026-10-27T00:00:00.000Z' })
    await paintOneVariation(fakeClient() as never, job, 'A')
    expect(reportOpsAlert).not.toHaveBeenCalled()
  })
})

describe('Phase 1 review fixes (ENG-1569)', () => {
  const job = { workspaceId: WS, generationId: ROUND, actorUserId: ACTOR }
  const quote = {
    usageCents: 265,
    minutes: 3,
    roundsLeftThisWeek: 2,
    resetsAt: '2026-10-27T00:00:00.000Z',
    blocked: null,
    billing: { paidBy: 'a47', billingPublisherId: null, a47Reason: 'no_billing_account' },
  }

  it('the routes do not exist while the switch is off, for staff too', async () => {
    vi.stubEnv('STYLE_SET_GENERATOR_ENABLED', 'false')
    const access = await authoriseStyleGeneration(WS)
    expect(access.ok).toBe(false)
    if (!access.ok) expect(access.response.status).toBe(404)
    expect(getUser).not.toHaveBeenCalled()
  })

  it('closes a round stuck on the reading step and starts the new one', async () => {
    findRunningStyleGeneration.mockResolvedValue(roundRow())
    quoteStyleRound.mockResolvedValue(quote)
    const opened = await openStyleRound(fakeClient() as never, {
      workspaceId: WS,
      actorUserId: ACTOR,
      body: { kind: 'image_carousel', mode: 'make_it_mine', source: { referenceSetId: REF } },
      now: Date.parse('2026-10-25T06:00:00.000Z'),
    })
    expect(opened.id).toBe(ROUND)
    expect(saveStyleGeneration).toHaveBeenCalledWith(
      expect.anything(), WS, ROUND,
      expect.objectContaining({ stage: 'done', error: expect.stringMatching(/Nothing was charged/) }),
      'failed', '2026-10-23T00:00:00.000Z',
    )
    expect(insertStyleGeneration).toHaveBeenCalled()
  })

  describe('a pasted Instagram link that is not saved yet (ENG-1760)', () => {
    const unsaved = () => {
      const query: Record<string, unknown> = {
        select: () => query,
        eq: () => query,
        in: () => query,
        limit: () => query,
        maybeSingle: async () => ({ data: { brand_kit_id: 'kit-1' }, error: null }),
      }
      // The post lookup finds nothing; the brand kit lookup finds the kit.
      return { from: (table: string) => (table === 'brand_kit_reference_sets' ? { ...query, maybeSingle: async () => ({ data: null, error: null }) } : query) }
    }
    const start = (link: string) => openStyleRound(unsaved() as never, {
      workspaceId: WS,
      actorUserId: ACTOR,
      body: { kind: 'image_carousel', mode: 'make_it_mine', source: { instagramPostUrl: link } },
    })
    beforeEach(() => {
      savePostLinkAsSet.mockReset()
      quoteStyleRound.mockResolvedValue(quote)
    })

    it('reads and saves the post as a set, then starts the round from it (not the brand\'s chosen style)', async () => {
      savePostLinkAsSet.mockResolvedValue({ ok: true, set: { id: 'set-new', items: [] }, itemCount: 7, videoCoverCount: 0, runStatus: 'completed' })
      await start('https://www.instagram.com/p/DbC7ch4DAmp/?img_index=1')
      expect(savePostLinkAsSet).toHaveBeenCalledWith(expect.anything(), { brandKitId: 'kit-1', workspaceId: WS, actorUserId: ACTOR, postUrl: 'https://www.instagram.com/p/DbC7ch4DAmp/' })
      expect(insertStyleGeneration.mock.calls.at(-1)![1]).toMatchObject({ inputs: { source: { referenceSetId: 'set-new' } } })
      expect(selectReferenceSetAsStyle).not.toHaveBeenCalled()
    })

    it('says why in words when the post cannot be read, and opens no round', async () => {
      savePostLinkAsSet.mockResolvedValue({ ok: false, failureReason: 'private_or_unavailable', error: 'That post could not be read — it may be private or unavailable.', httpStatus: 502 })
      await expect(start('https://www.instagram.com/p/DcabLGrk8F0/')).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/private or unavailable/) })
      expect(insertStyleGeneration).not.toHaveBeenCalled()
    })

    it('refuses a reel link before any read', async () => {
      await expect(start('https://www.instagram.com/reel/C1234abcd/')).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/Reels can't be a style/) })
      expect(savePostLinkAsSet).not.toHaveBeenCalled()
    })

    it('reads nothing for a post already saved', async () => {
      const saved: Record<string, unknown> = { select: () => saved, eq: () => saved, in: () => saved, limit: () => saved, order: () => saved, maybeSingle: async () => ({ data: { id: REF }, error: null }) }
      await openStyleRound({ from: () => saved } as never, {
        workspaceId: WS,
        actorUserId: ACTOR,
        body: { kind: 'image_carousel', mode: 'make_it_mine', source: { instagramPostUrl: 'instagram.com/p/DbC7ch4DAmp/' } },
      }).catch(() => undefined)
      expect(savePostLinkAsSet).not.toHaveBeenCalled()
    })

    it('reads nothing when the round is not allowed this week', async () => {
      quoteStyleRound.mockResolvedValue({ ...quote, blocked: { message: 'This brand has made 3 rounds this week.' } })
      await expect(start('https://www.instagram.com/p/DcabLGrk8F0/')).rejects.toMatchObject({ status: 429 })
      expect(savePostLinkAsSet).not.toHaveBeenCalled()
    })
  })

  it('matches a pasted link to the stored form, query or reel path and all', () => {
    expect(instagramLinkForms('https://instagram.com/reel/DcabLGrk8F0?igsh=abc')).toContain('https://www.instagram.com/p/DcabLGrk8F0/')
    expect(instagramLinkForms('not a link')).toEqual(['not a link'])
  })

  it('never paints a failed round again, nor a set already charged or not confirmed', async () => {
    readStyleGeneration.mockResolvedValue(roundRow({ status: 'failed', inputs: { ...awaitingInputs(), approved: true, stage: 'done' } }))
    listStyleVariations.mockResolvedValue([variationRow('failed', 'refunded')])
    await expect(openRetry(fakeClient() as never, job, 'A')).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Start a new round/) })

    readStyleGeneration.mockResolvedValue(roundRow({ status: 'ready', inputs: { ...awaitingInputs(), approved: true, stage: 'done' } }))
    for (const charge of ['settled', 'indeterminate']) {
      listStyleVariations.mockResolvedValue([variationRow('failed', charge)])
      await expect(openRetry(fakeClient() as never, job, 'A')).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/checking this set/) })
    }
    expect(insertPlannedVariation).not.toHaveBeenCalled()
    expect(saveStyleGeneration).not.toHaveBeenCalled()
  })

  it('cancels a round waiting on the reading step, and only that', async () => {
    readStyleGeneration.mockResolvedValue(roundRow())
    await cancelStyleRound(fakeClient() as never, job)
    expect(saveStyleGeneration).toHaveBeenCalledWith(
      expect.anything(), WS, ROUND,
      expect.objectContaining({ stage: 'done', error: expect.stringMatching(/cancelled/) }),
      'failed', '2026-10-23T00:00:00.000Z',
    )

    readStyleGeneration.mockResolvedValue(roundRow({ inputs: { ...awaitingInputs(), approved: true, stage: 'painting' } }))
    await expect(cancelStyleRound(fakeClient() as never, job)).rejects.toMatchObject({ status: 409 })

    // Approved but the job not yet awake: too late to cancel, the sets are about to be charged.
    readStyleGeneration.mockResolvedValue(roundRow({ inputs: { ...awaitingInputs(), approved: true } }))
    await expect(cancelStyleRound(fakeClient() as never, job)).rejects.toMatchObject({ status: 409 })
  })

  it('neither plans nor charges a set in a round that is no longer running', async () => {
    readStyleGeneration.mockResolvedValue(roundRow({ status: 'failed', inputs: { ...awaitingInputs(), approved: true, stage: 'done' } }))
    expect(await prepareVariationPlans(fakeClient() as never, job)).toEqual({ ok: false })
    listStyleVariations.mockResolvedValue([variationRow('queued', null)])
    await paintOneVariation(fakeClient() as never, job, 'A')
    expect(runChargedPaint).not.toHaveBeenCalled()
    expect(savePaintState).toHaveBeenCalledWith(expect.anything(), WS, VARIATION, expect.objectContaining({ status: 'failed' }))
  })

  it('does not call a set ready when its charge was finished elsewhere but the paint failed', async () => {
    readStyleGeneration.mockResolvedValue(roundRow({ inputs: { ...awaitingInputs(), approved: true, stage: 'painting' } }))
    listStyleVariations.mockResolvedValue([variationRow('queued', 'held')])
    runChargedPaint.mockResolvedValue({ outcome: 'already_finished' })
    await paintOneVariation(fakeClient() as never, job, 'A')
    expect(savePaintState).toHaveBeenCalledWith(expect.anything(), WS, VARIATION, expect.objectContaining({ status: 'failed' }))
    expect(savePaintState).not.toHaveBeenCalledWith(expect.anything(), WS, VARIATION, expect.objectContaining({ status: 'ready' }))
  })

  it('puts the round back when a retry never started', async () => {
    readStyleGeneration.mockResolvedValue(roundRow({ inputs: { ...awaitingInputs(), approved: true, stage: 'painting' } }))
    listStyleVariations
      .mockResolvedValueOnce([variationRow('queued', null)])
      .mockResolvedValue([variationRow('failed', null)])
    await abandonUnstartedRetry(fakeClient() as never, job, VARIATION)
    expect(saveStyleGeneration).toHaveBeenCalledWith(expect.anything(), WS, ROUND, expect.objectContaining({ stage: 'done' }), 'failed')
  })

  it('stops a round whose job died: open sets fail, ops hear about held charges, the brand is unlocked', async () => {
    readStyleGeneration.mockResolvedValue(roundRow({ inputs: { ...awaitingInputs(), approved: true, stage: 'painting' } }))
    listStyleVariations
      .mockResolvedValueOnce([variationRow('painting', 'held')])
      .mockResolvedValue([variationRow('failed', 'held')])
    await stopRound(fakeClient() as never, job)
    expect(savePaintState).toHaveBeenCalledWith(expect.anything(), WS, VARIATION, expect.objectContaining({ status: 'failed' }))
    expect(reportOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ dedupeKey: `style-round-stopped:${ROUND}` }))
    expect(saveStyleGeneration).toHaveBeenCalledWith(expect.anything(), WS, ROUND, expect.objectContaining({ stage: 'done' }), 'failed')
  })

  it('keeps a finished, unsaved round on the Styles tile', async () => {
    const finished = roundRow({ status: 'ready', inputs: { ...awaitingInputs(), approved: true, stage: 'done' } })
    const lookups = vi.spyOn(await import('@/lib/brand/style-generation-store'), 'findUnsavedReadyStyleGeneration')
    lookups.mockResolvedValue(finished)
    listStyleVariations.mockResolvedValue([variationRow('ready', 'settled')])
    const active = await activeStyleGeneration(fakeClient() as never, WS)
    expect(active).toMatchObject({ id: ROUND, stage: 'done', readyCount: 1 })
  })
})

describe('paint straight after reading (ENG-1766)', () => {
  const quote = {
    usageCents: 265,
    minutes: 3,
    roundsLeftThisWeek: 2,
    resetsAt: '2026-10-27T00:00:00.000Z',
    blocked: null,
    billing: { paidBy: 'a47', billingPublisherId: null, a47Reason: 'no_billing_account' },
  }
  const post = (extra: Record<string, unknown>) => startRound(
    new NextRequest('http://local.test', {
      method: 'POST',
      body: JSON.stringify({ kind: 'image_carousel', mode: 'make_it_mine', source: { referenceSetId: REF }, ...extra }),
    }),
    { params: Promise.resolve({ workspaceId: WS }) },
  )

  it('keeps the go-ahead on the round; without it, the round stops on the reading as before', async () => {
    quoteStyleRound.mockResolvedValue(quote)
    enqueueWorkflowRun.mockResolvedValue({ started: true, runId: 'run-1' })
    expect((await post({ paintAfterReading: true })).status).toBe(201)
    expect(insertStyleGeneration.mock.calls.at(-1)![1].inputs).toMatchObject({ paintAfterReading: true, approved: false, stage: 'reading' })
    expect((await post({})).status).toBe(201)
    expect(insertStyleGeneration.mock.calls.at(-1)![1].inputs).not.toHaveProperty('paintAfterReading')
  })

  it('a trends round never carries it: there is no reading to approve', () => {
    const trends = startStyleGenerationBodySchema.parse({ kind: 'image_carousel', mode: 'trends', source: {}, paintAfterReading: true })
    expect(trends).not.toHaveProperty('paintAfterReading')
    const example = startStyleGenerationBodySchema.parse({ kind: 'image_carousel', mode: 'make_it_mine', source: { referenceSetId: REF }, paintAfterReading: true })
    expect(example).toMatchObject({ paintAfterReading: true })
  })

  describe('what a finished reading writes', () => {
    const fresh = (): StyleGenerationInputs => ({ ...awaitingInputs(), stage: 'reading', reading: null, layout: [] })
    const read = () => ({
      reference: awaitingInputs().reference!,
      brand: awaitingInputs().brand!,
      story: awaitingInputs().story,
      reading: {
        keep: [{ id: 'keep:1', text: 'Cover: headline at the bottom.', checked: true }],
        leaveOut: [{ id: 'leave:words', text: 'The example\'s words', why: 'example words', checked: true }],
        layout: [],
      },
      readingCostUsd: 0.01,
    })

    it('with the go-ahead: approved as read, default ticks kept, and no stop', () => {
      const recorded = readingRecorded({ ...fresh(), paintAfterReading: true }, read())
      expect(recorded.skipReading).toBe(true)
      expect(recorded.inputs).toMatchObject({ approved: true, stage: 'reading', reading: { keep: [{ checked: true }], leaveOut: [{ checked: true }] } })
    })

    it('ENG-1767: while it reads, a round with the go-ahead shows as approved; one without does not', () => {
      const view = (inputs: StyleGenerationInputs) => styleGenerationView({ id: 'round-1', status: 'running', inputs, variations: [], sign: () => null })
      expect(view({ ...fresh(), paintAfterReading: true }).approved).toBe(true)
      expect(view(fresh()).approved).toBe(false)
    })

    it('without it: stops for the person, unapproved, exactly as before', () => {
      const recorded = readingRecorded(fresh(), read())
      expect(recorded.skipReading).toBe(false)
      expect(recorded.inputs).toMatchObject({ approved: false, stage: 'reading' })
      expect(recorded.inputs).not.toHaveProperty('paintAfterReading')
    })
  })
})
