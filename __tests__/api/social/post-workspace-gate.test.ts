/**
 * ENG-244 — `/api/social/post` must gate on the SERVER-owned workspace, not on a request field.
 *
 * ─── What a forged request achieved before the fix ───
 *
 * The route accepted an optional `workspaceId` in the JSON body and ran the workspace gate
 * (`resolveWorkspaceActor` with `{ requireOnboarded: true }`) only `if (workspaceId)`. Omitting one
 * key therefore skipped the gate entirely and sent the request down `verifyContentOutputOwnership`,
 * whose only test is `runs.publisher_id = user.id`.
 *
 * That predicate is a HISTORICAL fact — who once ran the pipeline — not a live statement about who
 * may act on this client today, so a caller who dropped `workspaceId` from the body got:
 *
 *   1. Revocation defeated. `resolveWorkspaceActor` is the one place `created_by = actor OR
 *      is_staff(actor)` is re-read per side-effecting call, precisely so a cleared staff flag takes
 *      effect at the next call. Skipping it meant an ex-staff operator kept publishing every
 *      workspace output whose run they had published — 78 such outputs across 8 publishers, on
 *      workspaces they did not create, measured on production.
 *   2. The O6 onboarding lock skipped. A client that has not gone live "must not be DRIVEN — no
 *      agent turn, no generation, no publish"; this surface published for them anyway.
 *   3. Archived clients still publishable. `resolveWorkspaceActor` treats an archived workspace as
 *      not-found; the sibling surfaces (WordPress, content-feed) already refuse on that basis and
 *      this one did not.
 *
 * And this was not only a crafted request: `/dashboard/history/[id]` loads a run by `publisher_id`
 * with NO workspace exclusion, and the `PublishModal` it renders calls this route WITHOUT
 * `workspaceId` — so the ungated path was reachable by clicking.
 *
 * ─── Why these assertions are the ones that bite ───
 *
 * The DISCRIMINATING tests post a body with NO `workspaceId`. That is the whole bug: asserting the
 * gate with the field present passes against the broken code too. The fixture's workspace id lives
 * only on the loaded `content_output`, so a gate reading anything but server state cannot see it.
 *
 * Several tests deliberately do NOT fit that description and are labelled where they appear — the
 * self-serve regression guards, the supplied-`workspaceId` narrowing cases, the structural tests
 * and the unmocked select tests (which issue no request at all).
 *
 * MEASURED by running the suite against the pre-PR route, not estimated: 10 of the 15 tests turn
 * red — 7 behavioural and 3 structural. The 5 that stay green are the two self-serve regression
 * guards, the supplied-`workspaceId` narrowing case, and the two unmocked select tests (which read
 * a different file entirely).
 *
 * Re-MEASURE this number when adding a test; do not adjust it by arithmetic. Both earlier versions
 * of this sentence were wrong, in opposite directions, because they were reasoned rather than run.
 *
 * ─── What review added, and why the original set could not have caught it ───
 *
 * 1. WHERE the post lands, not just whether it may be sent. The gate was fixed to read
 *    `output.client_workspace_id` while the `social_connections` lookup still read the request
 *    field — so a workspace-bound output published without `workspaceId` authorized against the
 *    client and then posted through the OPERATOR'S PERSONAL connection. The original doubles made
 *    `.eq()`/`.is()` identity functions returning null for every table, so both branches produced
 *    the same 400 and the divergence was invisible. `recordingDouble` captures the filters.
 *
 * 2. That the loaders actually SELECT the column both gates read. Every test here supplies
 *    `client_workspace_id` as a literal on a mocked output. Delete that one column from the
 *    `.select()` string in verify-ownership.ts and `output.client_workspace_id` becomes
 *    `undefined`, which this route reads as "self-serve, nothing to authorize" — the workspace
 *    gate AND the ENG-89 approval gate both silently switch off, with the whole suite green. The
 *    unmocked block at the bottom pins the real query text.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
// ENG-1666 — no piece is booked on Today here; that gate has its own tests (scheduled-slot, publish-headless).
vi.mock('@/lib/editorial/scheduled-slot', async (io) => ({
  ...(await io<typeof import('@/lib/editorial/scheduled-slot')>()),
  scheduledSlotFor: vi.fn(async () => null),
}))
// Whole-module factory: every export the route imports must be listed or it arrives undefined.
// The approval gate is stubbed OPEN on purpose — it already keys on server state and has its own
// coverage in src/lib/social/__tests__/approval-gate.test.ts. Stubbing it open also proves these
// refusals come from the workspace gate and not from an unapproved review_status.
vi.mock('@/lib/social/verify-ownership', () => ({
  verifyContentOutputOwnership: vi.fn(),
  verifyContentOutputWorkspace: vi.fn(),
  blockedByApprovalGate: vi.fn(async () => ({ blocked: null, exemptedAsRegulated: false })),
  APPROVAL_REQUIRED_MESSAGE: 'This piece must be approved in the client workspace before it can be published.',
}))
// Partial mock: `resolveWorkspaceActor` is the subject, but `workspaceActorErrorResponse` stays REAL
// so the 403 body/`code` asserted below is the one production emits.
vi.mock('@/lib/workspace/resolve-workspace-actor', async (io) => ({
  ...(await io<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: vi.fn(),
}))
vi.mock('@/lib/compliance/publish-guard', async (io) => ({
  ...(await io<typeof import('@/lib/compliance/publish-guard')>()),
  assertPublishAllowed: vi.fn(),
}))
vi.mock('@/lib/social/post-helpers', async (io) => ({
  ...(await io<typeof import('@/lib/social/post-helpers')>()),
  tryClaimPostUpload: vi.fn(),
}))
vi.mock('@/lib/social/postforme-client', () => ({
  createPost: vi.fn(),
  isTokenExpiredError: vi.fn(() => false),
}))
vi.mock('@/lib/social/prepare-media', async (io) => ({
  // ENG-2492 — the early picture-ownership check reads the real folder parser; only signing is stubbed.
  ...(await io<typeof import('@/lib/social/prepare-media')>()),
  prepareMediaForPostForMe: vi.fn(),
}))
vi.mock('@/lib/compliance/publish-state', () => ({ beginPublishing: vi.fn(), rollupFromPosts: vi.fn() }))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  verifyContentOutputOwnership,
  verifyContentOutputWorkspace,
} from '@/lib/social/verify-ownership'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { assertPublishAllowed } from '@/lib/compliance/publish-guard'
import { tryClaimPostUpload } from '@/lib/social/post-helpers'
import { createPost } from '@/lib/social/postforme-client'
import { POST as socialPost } from '@/app/api/social/post/route'

const USER = 'user-1'
const WORKSPACE = 'ws-client-1'

/**
 * A single-image graphic output owned by WORKSPACE. `content_class: 'creative'` +
 * `research_derived: false` keeps the REAL source gate a no-op, so nothing shadows the
 * refusal under test.
 */
const WORKSPACE_OUTPUT = {
  id: 'co-1',
  run_id: 'run-1',
  client_workspace_id: WORKSPACE,
  review_status: 'approved',
  content_class: 'creative',
  research_derived: false,
  sources: [],
  generated_image_urls: ['https://cdn.example/a.png'],
}

/**
 * Supabase double. `runs` resolves to a graphic::Single-page carousel run so the format matrix admits
 * Instagram (otherwise every request 422s on eligibility before reaching anything interesting);
 * `social_connections` resolves to null so a request that CLEARS every gate stops at a harmless
 * 400 "not connected" instead of posting.
 */
function serviceDouble(format = 'graphic', specName = 'Single-page carousel') {
  return {
    from: (table: string) => {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.is = () => b
      const row = table === 'runs' ? { format_specs: { format, spec_name: specName } } : null
      b.single = async () => ({ data: row, error: null })
      b.maybeSingle = async () => ({ data: row, error: null })
      return b
    },
  }
}

/**
 * Same as `serviceDouble`, but RECORDS the filters applied per table.
 *
 * The plain double makes `.eq()`/`.is()` identity functions, so it cannot tell
 * `client_workspace_id = ws` from `publisher_id = user AND client_workspace_id IS NULL` — the two
 * branches of the connection lookup. That is precisely the distinction the credential-scope fix
 * turns on, so proving it needs a double that remembers.
 */
function recordingDouble() {
  const filters: Record<string, Array<[string, unknown]>> = {}
  return {
    filters,
    client: {
      from: (table: string) => {
        filters[table] ??= []
        const b: Record<string, unknown> = {}
        b.select = () => b
        b.update = () => b
        b.eq = (col: string, val: unknown) => {
          filters[table].push([col, val])
          return b
        }
        b.is = (col: string, val: unknown) => {
          filters[table].push([col, val])
          return b
        }
        const row = table === 'runs' ? { format_specs: { format: 'graphic', spec_name: 'Single-page carousel' } } : null
        b.single = async () => ({ data: row, error: null })
        b.maybeSingle = async () => ({ data: row, error: null })
        return b
      },
    },
  }
}

/** The forged shape: a body with NO `workspaceId`, for an output that HAS one. */
function reqWithoutWorkspaceId() {
  return new NextRequest('http://localhost/api/social/post', {
    method: 'POST',
    body: JSON.stringify({
      contentOutputId: WORKSPACE_OUTPUT.id,
      platform: 'instagram',
      payload: { caption: 'A caption.' },
    }),
  })
}

const getUser = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: USER } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(createServiceClient).mockResolvedValue(serviceDouble() as never)
  vi.mocked(assertPublishAllowed).mockResolvedValue({ regulated: false } as never)
  // The run publisher check succeeds — that is exactly the point. The caller IS the historical
  // run publisher; the question the gate has to answer is whether they may act on this client NOW.
  vi.mocked(verifyContentOutputOwnership).mockResolvedValue(WORKSPACE_OUTPUT as never)
  vi.mocked(verifyContentOutputWorkspace).mockResolvedValue(WORKSPACE_OUTPUT as never)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspace: { id: WORKSPACE, onboarding_status: 'onboarded' },
    client: {},
    workspaceId: WORKSPACE,
    actorUserId: USER,
    via: 'staff',
  } as never)
})

describe('/api/social/post — workspace gate keys on server state (ENG-244)', () => {
  it('runs the gate on the OUTPUT’s workspace even though the request omits workspaceId', async () => {
    await socialPost(reqWithoutWorkspaceId())

    // The id can only have come from `content_outputs.client_workspace_id`: the request body has
    // no such field. Before the fix this assertion failed with zero calls.
    expect(resolveWorkspaceActor).toHaveBeenCalledTimes(1)
    expect(vi.mocked(resolveWorkspaceActor).mock.calls[0][0]).toBe(WORKSPACE)
    expect(vi.mocked(resolveWorkspaceActor).mock.calls[0][1]).toBe(USER)
    // The onboarding lock must be folded in, not left to the caller to remember.
    expect(vi.mocked(resolveWorkspaceActor).mock.calls[0][3]).toMatchObject({ requireOnboarded: true })
  })

  it('403s a workspace still ONBOARDING, with no workspaceId in the body', async () => {
    // Without the fix this request published for a client that has not gone live: the gate never
    // ran, the run-publisher check passed, and the route continued to the platform submission.
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: false,
      reason: 'not_onboarded',
      workspace: { onboarding_status: 'onboarding' },
    } as never)

    const res = await socialPost(reqWithoutWorkspaceId())

    expect(res.status).toBe(403)
    await expect(res.json()).resolves.toMatchObject({ code: 'workspace_not_onboarded' })
    expect(tryClaimPostUpload).not.toHaveBeenCalled()
    expect(createPost).not.toHaveBeenCalled()
  })

  it('403s an actor who is no longer authorized on the client (revoked staff), with no workspaceId in the body', async () => {
    // The live case the old code could not see. `runs.publisher_id = user.id` is immutable history,
    // so clearing `publishers.is_staff` changed nothing: the ex-staff operator kept publishing every
    // workspace output whose run they had published. Only re-reading the predicate refuses them.
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)

    const res = await socialPost(reqWithoutWorkspaceId())

    expect(res.status).toBe(403)
    expect(tryClaimPostUpload).not.toHaveBeenCalled()
    expect(createPost).not.toHaveBeenCalled()
  })

  it('403s an ARCHIVED client, matching the WordPress and content-feed surfaces', async () => {
    // resolveWorkspaceActor filters `archived_at IS NULL`, so an archived client reads as
    // workspace_not_found. 70 workspace outputs sit in archived clients on prod (6 of them
    // approved) and this surface was the one that would still ship them.
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'workspace_not_found' } as never)

    const res = await socialPost(reqWithoutWorkspaceId())

    expect(res.status).toBe(403)
    expect(createPost).not.toHaveBeenCalled()
  })

  it('a transient lookup failure is a 500, never a silent pass', async () => {
    // Fail closed: an infra error must not read as "no workspace to check".
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: false,
      reason: 'infra_error',
      error: 'connection reset',
    } as never)

    const res = await socialPost(reqWithoutWorkspaceId())

    expect(res.status).toBe(500)
    expect(createPost).not.toHaveBeenCalled()
  })

  it('404s when the supplied workspaceId does not match the output, without authorizing it', async () => {
    // The PR's exculpatory claim — "a foreign workspaceId fails verifyContentOutputWorkspace's
    // binding" — had no test. The binding is what makes the supplied field unable to widen
    // anything, so it is load-bearing for the whole "strictly widens" argument.
    vi.mocked(verifyContentOutputWorkspace).mockResolvedValue(null as never)

    const res = await socialPost(
      new NextRequest('http://localhost/api/social/post', {
        method: 'POST',
        body: JSON.stringify({
          contentOutputId: WORKSPACE_OUTPUT.id,
          platform: 'instagram',
          workspaceId: 'ws-someone-else',
          payload: { caption: 'A caption.' },
        }),
      }),
    )

    expect(res.status).toBe(404)
    // Never authorized, never claimed, never posted — the refusal is the binding, not the gate.
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
    expect(tryClaimPostUpload).not.toHaveBeenCalled()
    expect(createPost).not.toHaveBeenCalled()
  })

  it('posts through the CLIENT’s connection, not the operator’s, when the body omits workspaceId', async () => {
    // The half the gate fix alone did not close. Authorization now reads the output's workspace;
    // the credential lookup used to read the request field. Omit `workspaceId` on a
    // workspace-bound output — exactly what /dashboard/history's PublishModal does — and the
    // route authorized against the CLIENT while selecting the OPERATOR'S PERSONAL connection.
    // The piece ships to the wrong channel and rolls up as the client output's published state.
    const rec = recordingDouble()
    vi.mocked(createServiceClient).mockResolvedValue(rec.client as never)

    await socialPost(reqWithoutWorkspaceId())

    const connFilters = rec.filters['social_connections'] ?? []
    // Scoped to the workspace the gate authorized…
    expect(connFilters).toContainEqual(['client_workspace_id', WORKSPACE])
    // …and NOT to the caller's personal, workspace-less connections.
    expect(connFilters).not.toContainEqual(['publisher_id', USER])
    expect(connFilters).not.toContainEqual(['client_workspace_id', null])
  })

  it('still selects the personal connection for genuinely self-serve content', async () => {
    // The other side of the same branch: keying the lookup on the server value must not brick the
    // self-serve library, where `client_workspace_id` is NULL by design.
    const rec = recordingDouble()
    vi.mocked(createServiceClient).mockResolvedValue(rec.client as never)
    vi.mocked(verifyContentOutputOwnership).mockResolvedValue({
      ...WORKSPACE_OUTPUT,
      client_workspace_id: null,
    } as never)

    await socialPost(reqWithoutWorkspaceId())

    const connFilters = rec.filters['social_connections'] ?? []
    expect(connFilters).toContainEqual(['publisher_id', USER])
    expect(connFilters).toContainEqual(['client_workspace_id', null])
  })

  it('does NOT gate self-serve content, which has no workspace to authorize against', async () => {
    // Regression guard with teeth: an unconditional gate would brick the entire self-serve library,
    // where every content_output has a NULL client_workspace_id.
    vi.mocked(verifyContentOutputOwnership).mockResolvedValue({
      ...WORKSPACE_OUTPUT,
      client_workspace_id: null,
    } as never)

    const res = await socialPost(reqWithoutWorkspaceId())

    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
    // Cleared every gate and stopped at the connection lookup — not refused.
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ error: expect.stringContaining('not connected') })
  })

  it('still gates on server state when the request DOES supply workspaceId', async () => {
    // The supplied field may narrow the lookup (verifyContentOutputWorkspace binds the output to it)
    // but it is never what the gate reads — so a body carrying some other client's id cannot be what
    // gets authorized.
    const res = await socialPost(
      new NextRequest('http://localhost/api/social/post', {
        method: 'POST',
        body: JSON.stringify({
          contentOutputId: WORKSPACE_OUTPUT.id,
          platform: 'instagram',
          workspaceId: WORKSPACE,
          payload: { caption: 'A caption.' },
        }),
      }),
    )

    expect(verifyContentOutputWorkspace).toHaveBeenCalledWith(expect.anything(), WORKSPACE_OUTPUT.id, WORKSPACE)
    expect(resolveWorkspaceActor).toHaveBeenCalledTimes(1)
    expect(vi.mocked(resolveWorkspaceActor).mock.calls[0][0]).toBe(WORKSPACE)
    expect(res.status).toBe(400) // stopped at the connection lookup, after the gate passed
  })
})

describe('/api/social/post — caption preflight', () => {
  const textOutput = {
    ...WORKSPACE_OUTPUT,
    generated_image_urls: [],
    content: { content: { body: 'Stored AI copy that must not be used after the operator clears it.' } },
  }

  function textRequest(platform: 'facebook' | 'x', text: string) {
    return new NextRequest('http://localhost/api/social/post', {
      method: 'POST',
      body: JSON.stringify({
        contentOutputId: textOutput.id,
        platform,
        payload: { text },
      }),
    })
  }

  beforeEach(() => {
    vi.mocked(createServiceClient).mockResolvedValue(serviceDouble('text', 'Social Post') as never)
    vi.mocked(verifyContentOutputOwnership).mockResolvedValue(textOutput as never)
  })

  it('treats an explicit empty caption as the operator intent instead of restoring stored AI copy', async () => {
    const res = await socialPost(textRequest('facebook', ''))

    expect(res.status).toBe(422)
    await expect(res.json()).resolves.toMatchObject({ code: 'caption_required' })
    expect(tryClaimPostUpload).not.toHaveBeenCalled()
  })

  it('refuses an over-limit X caption before claiming an external post', async () => {
    const res = await socialPost(textRequest('x', 'a'.repeat(281)))

    expect(res.status).toBe(422)
    await expect(res.json()).resolves.toMatchObject({ code: 'caption_too_long', limit: 280, length: 281 })
    expect(tryClaimPostUpload).not.toHaveBeenCalled()
  })
})

/**
 * ENG-536 — the four source greps below MOVED WITH THE CODE.
 *
 * `/api/social/post` no longer owns the gate stack: it authenticates and hands everything below to
 * `publishContentOutputHeadless` (`src/lib/social/publish-headless.ts`), because the ENG-529 daily
 * routine has to run the identical stack from a cron with no browser session, and two copies of a
 * gate stack are two gate stacks.
 *
 * A grep left pointing at `route.ts` would not have failed honestly — it would have gone on
 * matching nothing and reporting green the moment somebody rewrote the module it was written to
 * guard. So each one now reads the file that CONTAINS the code it pins, and a new grep pins that
 * the route still delegates rather than growing a second implementation. The fourteen behavioural
 * tests above are untouched and pass through the delegation unchanged, which is the evidence that
 * the refactor preserved the HTTP contract.
 */
const PUBLISHER = 'src/lib/social/publish-headless.ts'

describe('/api/social/post — the gate is not readable from the request body (structural)', () => {
  it('delegates the whole gate stack instead of keeping a second copy', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const src = fs.readFileSync(path.join(process.cwd(), 'src/app/api/social/post/route.ts'), 'utf8')

    // The whole call, not the bare identifier: an import that is never called would satisfy a
    // `toContain('preparePublish')` and publish nothing.
    expect(src).toMatch(/await preparePublish\(\s*serviceClient\s*,/)
    expect(src).toMatch(/await submitPublish\(prepared\)/)
    // …and the route must not re-acquire any of the gates it just handed over. Each of these
    // living in two places is the drift this unit exists to prevent.
    expect(src).not.toMatch(/from\('social_connections'\)/)
    expect(src).not.toMatch(/tryClaimPostUpload\(/)
    expect(src).not.toMatch(/createPost\(/)
    expect(src).not.toMatch(/beginPublishing\(/)
  })

  it('never passes a request-derived workspace id into resolveWorkspaceActor', async () => {
    // Behavioural tests prove the gate runs; this one pins WHERE its argument comes from, so a
    // future edit cannot reintroduce `resolveWorkspaceActor(workspaceId, ...)` while the
    // behavioural suite stays green (it would, whenever the two ids happen to agree).
    const fs = await import('node:fs')
    const path = await import('node:path')
    const src = fs.readFileSync(
      path.join(process.cwd(), PUBLISHER),
      'utf8',
    )

    // `workspaceId` is the destructured request field. The gate's first argument must not be it.
    expect(src).not.toMatch(/resolveWorkspaceActor\(\s*workspaceId\s*,/)
    // …and it must be derived from the loaded output.
    expect(src).toMatch(/=\s*output\.client_workspace_id/)

    // The above pair is satisfied by `const gatedWorkspaceId = workspaceId ?? output.client_workspace_id`
    // — the request field wins whenever it is present, which is the exact fail-open a future edit
    // would write, and no behavioural test can catch it because the two ids always agree when both
    // are set. So pin the assignment as EXACTLY the server value, with nothing preferred over it.
    // Tolerant of a type annotation and a trailing comment — both are behaviour-preserving edits
    // that an exact-string compare rejected with a message reading "the gate has been removed",
    // which is the worst thing a guard can say when the gate is present and fine. What it must
    // reject is a request-derived value being PREFERRED, so that is asserted directly.
    const assignment = /const\s+gatedWorkspaceId(?:\s*:[^=]+)?\s*=\s*([^\n]+)/.exec(src)
    expect(assignment, 'gatedWorkspaceId assignment not found').not.toBeNull()
    const rhs = assignment![1].replace(/\/\/.*$/, '').trim().replace(/;$/, '')
    expect(rhs).toMatch(/^output\.client_workspace_id(?:\s*\?\?\s*null)?$/)
    expect(rhs, 'a request-derived id must never be preferred over server state').not.toMatch(
      /\bworkspaceId\b/,
    )
  })

  it('scopes the connection lookup to the server-derived workspace, not the request field', async () => {
    // Pins the credential half structurally as well as behaviourally: the two must be derived from
    // ONE value. A reviewer reading only the gate would accept a route that authorizes one
    // workspace and posts to another.
    const fs = await import('node:fs')
    const path = await import('node:path')
    const src = fs.readFileSync(path.join(process.cwd(), PUBLISHER), 'utf8')

    // No branch on the raw request field may select or mutate a connection row.
    expect(src).not.toMatch(/connectionQuery\s*=\s*workspaceId\b/)
    expect(src).not.toMatch(/disconnectQuery\s*=\s*workspaceId\b/)
    expect(src).toMatch(/connectionQuery\s*=\s*gatedWorkspaceId\b/)
    expect(src).toMatch(/disconnectQuery\s*=\s*gatedWorkspaceId\b/)

    // The THIRD leg. `handlePostFailure` used to take a `workspaceId`, whose only effect is a
    // second, loose-substring `disconnectOnAuthError` on top of the strict one this route already
    // runs. Handing it the client's workspace pointed that classifier at the client's live
    // connector; handing it the request field wrote to a row we never posted through. This route
    // opts out instead, and that opt-out is pinned here because nothing else pins it.
    // Scoped to the handlePostFailure CALL, not the whole file — `workspaceId:` also appears as a
    // log field and in the 400 body, where it is a label rather than a scope, and a file-wide
    // assertion fired on those.
    // The client BINDING is not the subject — the options are. Matching any identifier keeps this
    // guard pointed at the opt-out rather than at whatever the enclosing module calls its client.
    const call = /await handlePostFailure\(\s*\w+,\s*\{([\s\S]*?)\n\s*\}\)/.exec(src)
    expect(call, 'handlePostFailure call not found').not.toBeNull()
    expect(call![1]).toMatch(/skipDisconnect:\s*true/)
    // Assert on the WHOLE block with comments stripped, not on a line-anchored token: the anchored
    // form was bypassed by a spread (`...(ws ? { workspaceId: ws } : {})`) or an aliased options
    // object, either of which silently re-arms the loose classifier against the client's connector.
    const optionsOnly = call![1].replace(/\/\/.*$/gm, '')
    expect(optionsOnly, 'handlePostFailure must not re-acquire a workspace scope').not.toMatch(
      /workspaceId/,
    )
  })

  it('opting out of the helper disconnect keeps detection, on the server scope', () => {
    // `skipDisconnect` is only safe because this route runs its own disconnect. The two
    // classifiers OVERLAP rather than nest — `isTokenExpiredError` needs HTTP 401/403 or a
    // contiguous "token expired"/"token revoked"/"reconnect", while the platform tables carry
    // "token has expired", "oauthexception", "invalid_grant" and so on, none of which satisfy it.
    // Skipping the helper WITHOUT widening the inline check left a revoked connector flagged
    // healthy forever. This pins the coupling that makes the opt-out sound.
    const fs = require('node:fs') as typeof import('node:fs')
    const path = require('node:path') as typeof import('node:path')
    const src = fs.readFileSync(path.join(process.cwd(), PUBLISHER), 'utf8')

    expect(src).toMatch(/matchesAuthPattern\(platform,/)
    // …and gated on a real provider error, so media-prep noise cannot disconnect anything.
    // `providerError` is the Post for Me error, or the Postiz error when that vendor answered.
    expect(src).toMatch(/extractPfmError\(error\)/)
    expect(src).toMatch(/providerError !== null && matchesAuthPattern/)
  })

  it('runs the free gates before the paid judge, and refuses before the compliance chokepoint', () => {
    // Keying the lookup on the server workspace made the "not connected" 400 reachable for a whole
    // new population. `beginPublishing` moves a regulated piece to `publishing`, and nothing
    // settles it from there without a claimed content_output_posts row — which is created below
    // this point. The route's own approval-gate comment states the rule; this pins the ordering
    // the new refusal has to obey.
    const fs = require('node:fs') as typeof import('node:fs')
    const path = require('node:path') as typeof import('node:path')
    const src = fs.readFileSync(path.join(process.cwd(), PUBLISHER), 'utf8')

    const approvalGate = src.indexOf('blockedByApprovalGate(')
    const carouselQa = src.indexOf('carouselRequiresQaEvidence(')
    const sourceGate = src.indexOf("code: 'sources_required'")
    const claimCheck = src.indexOf('await checkClaimsOnce(') // ENG-2490: the request-cached judge
    const lookup = src.indexOf("from('social_connections')")
    const chokepoint = src.indexOf('await beginPublishing(')
    const rowClaim = src.indexOf('tryClaimPostUpload(')
    for (const [name, idx] of Object.entries({
      approvalGate, carouselQa, sourceGate, claimCheck, lookup, chokepoint, rowClaim,
    })) {
      expect(idx, `${name} not found — this ordering guard would pass vacuously`).toBeGreaterThan(-1)
    }

    // The WHOLE documented chain, not just its tail. Pinning only `lookup < chokepoint` left the
    // lookup's UPPER bound free: hoisting it above the approval gate would keep every test green
    // while making connection state observable for a DRAFT or explicitly REJECTED piece.
    //
    // ENG-536 INVERTED the first pair, deliberately. This used to assert `sourceGate <
    // approvalGate`, which was about which refusal an operator SEES when a piece fails both — not a
    // safety property. Once the ENG-171 claim check joined this stack that ordering had a price: a
    // draft or an explicitly REJECTED piece bought a PAID, uncached, fail-closed LLM judge call and
    // wrote a `publish_refusals` row before the free, purely server-state gate that was always
    // going to refuse it. The order below is the one `/api/content-feed/[id]/publish` runs, so the
    // two publish surfaces no longer disagree.
    //
    // `claimCheck` is anchored on `await checkClaims(` — the JUDGE. The last line anchors on
    // `tryClaimPostUpload(`, which is the ROW CLAIM and a different thing entirely; conflating the
    // two names would leave the judge's position unpinned.
    expect(approvalGate, 'the free approval gate must precede the paid judge').toBeLessThan(claimCheck)
    expect(approvalGate, 'the approval gate must precede the carousel QA gate').toBeLessThan(carouselQa)
    expect(carouselQa, 'carousel QA must precede the source 422').toBeLessThan(sourceGate)
    expect(sourceGate, 'the source 422 must precede the claim check').toBeLessThan(claimCheck)
    expect(claimCheck, 'the claim check must precede the connection lookup').toBeLessThan(lookup)
    expect(lookup, 'the lookup must refuse before the compliance chokepoint').toBeLessThan(chokepoint)
    expect(chokepoint, 'the chokepoint must precede the row claim').toBeLessThan(rowClaim)
  })
})

describe('the column both gates read is actually SELECTed (unmocked)', () => {
  // Every other test in this file hands the route a mocked output carrying `client_workspace_id`
  // as a literal. That makes the whole suite blind to the one edit that disables the gate without
  // touching the route: dropping the column from the loader's `.select()`. `output.client_workspace_id`
  // would then be `undefined`, the `if (gatedWorkspaceId)` guard would read it as "self-serve,
  // no workspace to authorize", and BOTH this gate and ENG-89's approval gate would silently
  // switch off — green suite, no workspace authorization on a live publish surface.
  //
  // So this block bypasses the module mock and asserts the real query text.
  it.each(['verifyContentOutputOwnership', 'verifyContentOutputWorkspace'] as const)(
    '%s selects client_workspace_id',
    async (fnName) => {
      const actual = await vi.importActual<typeof import('@/lib/social/verify-ownership')>(
        '@/lib/social/verify-ownership',
      )

      let captured = ''
      const spy = {
        from: () => ({
          select: (cols: string) => {
            captured = cols
            return {
              eq: () => ({
                eq: () => ({ single: async () => ({ data: null, error: { message: 'stop' } }) }),
                single: async () => ({ data: null, error: { message: 'stop' } }),
              }),
            }
          },
        }),
      }

      await actual[fnName](spy as never, 'co-1', 'x-1')

      expect(captured, `${fnName} ran no select`).not.toBe('')
      expect(captured).toContain('client_workspace_id')
      // review_status is the ENG-89 approval gate's input and rides the same select — losing it
      // has the same shape of consequence, so pin it here rather than in a second place.
      expect(captured).toContain('review_status')
    },
  )
})
