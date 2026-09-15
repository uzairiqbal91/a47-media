/**
 * ENG-538 — GET / PUT /api/w/[workspaceId]/routine.
 *
 * Per-route auth assertions are not ceremony: a per-route auth rule is how one of six publish
 * surfaces once shipped ungated. Both verbs go through `resolveWorkspaceActor` — creator or staff —
 * and never through the staff-only session helper, which on a client-facing screen would make the
 * feature unreachable by the people it is for.
 *
 * The other properties under test are what the body may NOT say. `added_by` and `added_at` on a
 * cleared footage account are the section-8 licence record and are stamped server-side; a
 * `permission_note` is required, because an account on that list with no recorded permission is the
 * exact state the playbook's hard limit exists to prevent; and a truncated `off_limits` object fails
 * toward covering LESS, never toward covering a war.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
  workspaceActorErrorResponse: vi.fn(),
}))
vi.mock('@/lib/api/rate-limit', () => ({ checkRateLimit: vi.fn() }))
vi.mock('@/lib/editorial/routine-setup', async (importOriginal) => {
  // `PRIMARY_BEATS_MAX` and `OFF_LIMITS_EXTRA_MAX_CHARS` shape the route's own schema, so the real
  // constants are kept and only the two IO functions are replaced.
  const actual = await importOriginal<typeof import('@/lib/editorial/routine-setup')>()
  return { ...actual, loadRoutineSetupContext: vi.fn(), saveRoutineSetup: vi.fn() }
})

import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { loadRoutineSetupContext, saveRoutineSetup } from '@/lib/editorial/routine-setup'
import { MAX_PIECES_PER_DAY, offLimitsSchema } from '@/lib/editorial/types'
import { GET, PUT } from '@/app/api/w/[workspaceId]/routine/route'

const WS = '11111111-1111-4111-8111-111111111111'
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }

const getUser = vi.fn()

const getReq = () => new NextRequest(`http://localhost/api/w/${WS}/routine`)
const putReq = (body: unknown) =>
  new NextRequest(`http://localhost/api/w/${WS}/routine`, {
    method: 'PUT',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })

const CONTEXT = {
  routine: null,
  beat: 'UAE business',
  primaryBeats: ['UAE business'],
  audience: {
    resolved: { region: 'UAE', label: 'UAE residents', source: 'lens' },
    inferred: { region: 'UAE', label: 'UAE residents', source: 'lens' },
  },
  suggestions: [],
  customFeeds: [],
  tier1Publications: [],
  hasGuideline: true,
  ownBannedBeats: [],
  offLimitsExtra: null,
  instagramConnected: true,
  instagramUsername: '@client',
  suggestedTimezone: 'Asia/Dubai',
}

const VALID_BODY = {
  timezone: 'Asia/Dubai',
  morning_time: '08:30',
  deadline_time: '11:00',
  slot_times: ['13:00', '17:00', '21:00'],
  max_pieces: 3,
  weekend_max_pieces: 2,
  publish_enabled: true,
  prefer_clip_reel: true,
  off_limits: offLimitsSchema.parse({}),
  off_limits_extra: null,
  cleared_footage_accounts: [{ handle: '@dubaifoodie', permission_note: 'written agreement' }],
  primary_beats: ['UAE business'],
  suggestion_feed_urls: ['https://gulfnews.com/stories.rss'],
  custom_feed_ids: [],
}

/** The one call `PUT` makes on the service client before delegating: the actor's display name. */
const serviceClient = {
  from: () => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ data: { id: USER, display_name: 'Andre' }, error: null }),
      }),
    }),
  }),
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: USER } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspace: { id: WS } as never,
    client: serviceClient as never,
    workspaceId: WS,
    actorUserId: USER,
    via: 'owner',
  })
  vi.mocked(workspaceActorErrorResponse).mockReturnValue(
    NextResponse.json({ error: 'Workspace not found or access denied' }, { status: 403 }),
  )
  vi.mocked(checkRateLimit).mockReturnValue({ allowed: true, retryAfterSec: 0 })
  vi.mocked(loadRoutineSetupContext).mockResolvedValue(CONTEXT as never)
  vi.mocked(saveRoutineSetup).mockResolvedValue({
    ok: true,
    routine: { id: 'routine-1' } as never,
    feedChanges: [],
    guideline: { status: 'mirrored', lines: 4 },
    primaryBeats: 'written',
  })
})

describe('GET /api/w/[workspaceId]/routine', () => {
  it('401s an unauthenticated caller before looking anything up', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    expect((await GET(getReq(), PARAMS)).status).toBe(401)
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('403s a caller who is neither the creator nor staff', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' })
    expect((await GET(getReq(), PARAMS)).status).toBe(403)
    expect(loadRoutineSetupContext).not.toHaveBeenCalled()
  })

  it('does NOT gate the read on go-live, because reads are never gated', async () => {
    await GET(getReq(), PARAMS)
    expect(vi.mocked(resolveWorkspaceActor).mock.calls[0][3]?.requireOnboarded).toBeFalsy()
  })

  it('reads through the SERVICE client the actor resolver hands back', async () => {
    // `editorial_routines` and `workspace_feed_sources` are both REVOKEd from `authenticated`, so a
    // browser session client raises Postgres 42501 rather than returning an empty setup.
    await GET(getReq(), PARAMS)
    expect(loadRoutineSetupContext).toHaveBeenCalledWith(serviceClient, WS)
  })

  it('returns the whole setup context', async () => {
    const res = await GET(getReq(), PARAMS)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(CONTEXT)
  })

  it('500s a read failure rather than answering "you have no routine"', async () => {
    // The two send a client to different screens, and the second one offers to create a routine
    // that already exists.
    vi.mocked(loadRoutineSetupContext).mockRejectedValue(new Error('pooler exhausted'))
    expect((await GET(getReq(), PARAMS)).status).toBe(500)
  })
})

describe('PUT /api/w/[workspaceId]/routine', () => {
  it('401s an unauthenticated caller', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    expect((await PUT(putReq(VALID_BODY), PARAMS)).status).toBe(401)
  })

  it('403s a caller who is neither the creator nor staff, before writing anything', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' })
    expect((await PUT(putReq(VALID_BODY), PARAMS)).status).toBe(403)
    expect(saveRoutineSetup).not.toHaveBeenCalled()
  })

  it('REQUIRES the workspace to be live, because it arms an unattended cron', async () => {
    await PUT(putReq(VALID_BODY), PARAMS)
    expect(vi.mocked(resolveWorkspaceActor).mock.calls[0][3]?.requireOnboarded).toBe(true)
  })

  it('saves and returns each part’s outcome', async () => {
    const res = await PUT(putReq(VALID_BODY), PARAMS)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.guideline).toEqual({ status: 'mirrored', lines: 4 })
    expect(body.primaryBeats).toBe('written')
  })

  it('passes the verified actor and their display name, never anything from the body', async () => {
    await PUT(putReq({ ...VALID_BODY, actorUserId: 'someone-else' }), PARAMS)
    // `.strict()` — an undeclared key is a 400, so that request never reaches the save at all.
    expect(saveRoutineSetup).not.toHaveBeenCalled()

    await PUT(putReq(VALID_BODY), PARAMS)
    expect(vi.mocked(saveRoutineSetup).mock.calls[0][1]).toMatchObject({
      workspaceId: WS,
      actorUserId: USER,
      actorDisplayName: 'Andre',
    })
  })

  describe('400 — the body is not a completed interview', () => {
    it('refuses a missing field rather than silently keeping the stored value', async () => {
      // The review page the client just read named every one of these values.
      const { max_pieces: _dropped, ...missing } = VALID_BODY
      expect((await PUT(putReq(missing), PARAMS)).status).toBe(400)
    })

    it('refuses a cleared footage account with no permission note', async () => {
      const body = {
        ...VALID_BODY,
        cleared_footage_accounts: [{ handle: '@dubaifoodie', permission_note: '  ' }],
      }
      expect((await PUT(putReq(body), PARAMS)).status).toBe(400)
      expect(saveRoutineSetup).not.toHaveBeenCalled()
    })

    it('refuses a body that tries to stamp its own licence record', async () => {
      const body = {
        ...VALID_BODY,
        cleared_footage_accounts: [
          { handle: '@x', permission_note: 'ok', added_by: USER, added_at: '2020-01-01' },
        ],
      }
      expect((await PUT(putReq(body), PARAMS)).status).toBe(400)
    })

    it('refuses more posting slots than the ceiling, and more pieces than the ceiling', async () => {
      // ENG-645 — five slots for three pieces is fine now (more posting times than pieces is
      // allowed); the ceiling is what a body cannot exceed.
      const tooMany = Array.from({ length: MAX_PIECES_PER_DAY + 1 }, (_, i) => `${String(8 + i).padStart(2, '0')}:00`)
      expect((await PUT(putReq({ ...VALID_BODY, slot_times: tooMany }), PARAMS)).status).toBe(400)
      expect((await PUT(putReq({ ...VALID_BODY, max_pieces: MAX_PIECES_PER_DAY + 1 }), PARAMS)).status).toBe(400)
    })

    it('refuses a time the clock cannot read and a zone it cannot format', async () => {
      expect((await PUT(putReq({ ...VALID_BODY, morning_time: '8:30am' }), PARAMS)).status).toBe(400)
      expect((await PUT(putReq({ ...VALID_BODY, timezone: 'Mars/Olympus' }), PARAMS)).status).toBe(400)
    })

    it('refuses a body that is not JSON at all', async () => {
      const req = new NextRequest(`http://localhost/api/w/${WS}/routine`, {
        method: 'PUT',
        body: 'not json',
        headers: { 'content-type': 'application/json' },
      })
      expect((await PUT(req, PARAMS)).status).toBe(400)
    })
  })

  it('422s more pieces than posting times, in the sentence the review and the Save button use (ENG-645)', async () => {
    // A pick past the last slot is made, charged and never posted — so the route refuses it even
    // though the screen disables Save first.
    const body = { ...VALID_BODY, max_pieces: 5, slot_times: ['13:00', '17:00', '21:00'] }
    const res = await PUT(putReq(body), PARAMS)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('You asked for 5 pieces a day but gave 3 posting times. Add 2 more, or ask for fewer pieces.')
    expect(saveRoutineSetup).not.toHaveBeenCalled()
  })

  it('422s a deadline that is not later in the day than the morning card', async () => {
    // 422 rather than 400: the patch is well-formed, the pair is not a routine the clock can run.
    // Checked here so it reads as a sentence the client can fix, not a 23514 surfacing as a 500.
    const body = { ...VALID_BODY, morning_time: '11:00', deadline_time: '08:30' }
    const res = await PUT(putReq(body), PARAMS)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toMatch(/later in the day/)
    expect(saveRoutineSetup).not.toHaveBeenCalled()
  })

  it('defaults a MISSING off-limits class to on, so a truncated body covers less, not more', async () => {
    const body = { ...VALID_BODY, off_limits: { war_conflict: false } }
    await PUT(putReq(body), PARAMS)
    expect(vi.mocked(saveRoutineSetup).mock.calls[0][1].routine.off_limits).toEqual({
      war_conflict: false,
      politics_elections: true,
      religion_beyond_practical: true,
      private_individuals_crime: true,
    })
  })

  it('sends `prefer_clip_reel` as a PATCH, so a slide count set elsewhere survives', async () => {
    await PUT(putReq(VALID_BODY), PARAMS)
    expect(vi.mocked(saveRoutineSetup).mock.calls[0][1].routine.format_preferences).toEqual({
      prefer_clip_reel: true,
    })
  })

  it('429s over the per-user cap, with a Retry-After', async () => {
    vi.mocked(checkRateLimit).mockReturnValue({ allowed: false, retryAfterSec: 30 })
    const res = await PUT(putReq(VALID_BODY), PARAMS)
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('30')
    expect(saveRoutineSetup).not.toHaveBeenCalled()
  })

  it('409s an archived routine, and says what has to happen instead of "try again"', async () => {
    vi.mocked(saveRoutineSetup).mockResolvedValue({ ok: false, reason: 'routine_archived' })
    const res = await PUT(putReq(VALID_BODY), PARAMS)
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/archived and cannot be restarted/)
  })

  it('500s a save that threw, rather than reporting a routine nobody wrote', async () => {
    vi.mocked(saveRoutineSetup).mockRejectedValue(new Error('pooler exhausted'))
    expect((await PUT(putReq(VALID_BODY), PARAMS)).status).toBe(500)
  })
})
