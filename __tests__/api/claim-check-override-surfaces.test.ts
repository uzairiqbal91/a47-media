/**
 * ENG-171 U7 — the operator override, wired on all THREE surfaces that run the claim check.
 *
 * `checkClaims` has exactly three call sites (verified by exhaustive grep, not assumed):
 *   - `content-feed/[id]/publish`      the internal dry run;
 *   - `social/wordpress/publish`       the CLIENT'S OWN LIVE WEBSITE — the only externally
 *                                      consequential one, and the reason the override is worth
 *                                      building at all (KTD3);
 *   - `agent-tools.publish_content`    the agent tool, which may NEVER self-acknowledge.
 *
 * The assertion that matters most is the negative one: a JUDGE FAILURE stays a hard stop on every
 * surface. That is the case that turns an outage into a waved-through publish, and it has to be
 * checked per-route because each route composes the refusal itself.
 *
 * `checkClaims` is mocked so the branch is deterministic; the override primitive
 * (`resolveClaimCheckOverride`, hashing, parsing) is REAL — a test that stubbed the very function
 * whose bypass is the risk would go green exactly when the bypass is live.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (io) => ({
  ...(await io<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: vi.fn(),
}))
vi.mock('@/lib/compliance/publish-guard', async (io) => ({
  ...(await io<typeof import('@/lib/compliance/publish-guard')>()),
  assertPublishAllowed: vi.fn(),
}))
vi.mock('@/lib/social/verify-ownership', () => ({
  verifyContentOutputOwnership: vi.fn(),
  verifyContentOutputWorkspace: vi.fn(),
  blockedByApprovalGate: vi.fn(async () => ({ blocked: null, exemptedAsRegulated: false })),
  APPROVAL_REQUIRED_MESSAGE: 'approval required',
}))
vi.mock('@/lib/social/wordpress/wordpress-connection-store', () => ({ getWordPressCredentials: vi.fn() }))
vi.mock('@/lib/social/wordpress/wordpress-client', async (io) => ({
  ...(await io<typeof import('@/lib/social/wordpress/wordpress-client')>()),
  publishToWordPress: vi.fn(),
}))
vi.mock('sharp', () => ({ default: vi.fn() }))
vi.mock('@/lib/content/claim-check', () => ({ checkClaims: vi.fn(async () => ({ ok: true })) }))
// The agent-tool surface only. `publish_content` is OFF by default (`agent_config.enabledTools`), and
// that gate fires BEFORE the executor — so without stubbing it open, the self-acknowledge test would
// pass because the tool was disabled, not because the acknowledgement was refused. Opening it is the
// only way to prove the guard itself is load-bearing.
vi.mock('@/lib/agent/tool-policy', async (io) => ({
  ...(await io<typeof import('@/lib/agent/tool-policy')>()),
  assertToolEnabled: vi.fn(async () => {}),
}))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { assertPublishAllowed } from '@/lib/compliance/publish-guard'
import { getWordPressCredentials } from '@/lib/social/wordpress/wordpress-connection-store'
import { publishToWordPress } from '@/lib/social/wordpress/wordpress-client'
import { checkClaims } from '@/lib/content/claim-check'
import { claimCheckBodyHash } from '@/lib/content/claim-check-override'

import { POST as contentFeedPublish } from '@/app/api/content-feed/[id]/publish/route'
import { POST as wpPublish } from '@/app/api/social/wordpress/publish/route'

const USER = 'u1'
const WS = 'ws'
const CO = 'co'
const BODY = 'The report credited CBS News for the scoop.'
const SOURCES = [{ url: 'https://nypost.com/a', source_name: 'New York Post', excerpt: 'x', excerpt_v: 2 }]

/** A COMPLETED adverse verdict — overridable. */
const ADVERSE = {
  ok: false,
  reason: 'this piece makes a claim its verified sources do not support',
  overridable: true,
  diagnostics: { configName: 'shipped', verdict: 'unsupported', score: 2, judgeFailed: false, trialVerdicts: ['unsupported'] },
}
/** A judge that never answered — NOT overridable (KTD8). */
const JUDGE_FAILED = {
  ok: false,
  reason: 'the publish-time claim check could not complete',
  overridable: false,
  diagnostics: { configName: 'shipped', verdict: 'unsupported', score: 0, judgeFailed: true, trialVerdicts: [] },
}

const getUser = vi.fn()
/** Every row inserted anywhere, so the audit write can be asserted exactly once. */
let inserts: Array<{ table: string; row: unknown }> = []

/**
 * One service double both routes can use. `client_workspace_audit_log` inserts are captured; the
 * WordPress CAS rpc returns false so the route stops right after the gates without running the
 * background poster.
 */
function service(output: Record<string, unknown> | null, opts?: { auditFails?: boolean }) {
  const updateEq = vi.fn(async () => ({ data: null, error: null }))
  const from = (table: string) => {
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.eq = () => b
    b.single = async () =>
      table === 'content_outputs'
        ? { data: output, error: output ? null : { message: 'no rows' } }
        : { data: null, error: null }
    b.maybeSingle = async () => ({ data: null, error: null })
    b.insert = async (row: unknown) => {
      inserts.push({ table, row })
      return opts?.auditFails ? { error: { message: 'check constraint violated' } } : { error: null }
    }
    b.update = () => ({ eq: updateEq, then: (r: (v: unknown) => void) => r({ data: null, error: null }) })
    b.then = (resolve: (v: { data: unknown; error: null }) => void) => resolve({ data: null, error: null })
    return b
  }
  return { svc: { from, rpc: vi.fn(async () => ({ data: false, error: null })) } as never, updateEq }
}

const auditRows = () => inserts.filter((i) => i.table === 'client_workspace_audit_log')

beforeEach(() => {
  vi.clearAllMocks()
  inserts = []
  getUser.mockResolvedValue({ data: { user: { id: USER } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(assertPublishAllowed).mockResolvedValue({ regulated: false } as never)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true, workspaceId: WS, workspace: { onboarding_status: 'onboarded' },
  } as never)
  vi.mocked(getWordPressCredentials).mockResolvedValue({
    siteId: 's', username: 'u', appPassword: 'p', config: { postStatus: 'draft' },
  } as never)
  vi.mocked(publishToWordPress).mockResolvedValue({
    mode: 'rest', status: 'draft', wordpressPostId: 1, wordpressLink: 'http://s/p', featuredMediaId: null,
  } as never)
})

// ── Surface 1: the internal dry run ─────────────────────────────────────────────────────────────

describe('content-feed/[id]/publish — operator override', () => {
  const row = () => ({
    id: CO, review_status: 'approved', client_workspace_id: WS,
    content_class: 'factual', created_at: '2026-08-01T00:00:00Z',
    sources: SOURCES, research_derived: true, content: BODY,
  })
  const params = { params: Promise.resolve({ id: CO }) }
  const req = (payload?: unknown) =>
    new NextRequest(`http://localhost/api/content-feed/${CO}/publish`, {
      method: 'POST',
      body: JSON.stringify({
        confirm_internal_only: true,
        ...(payload && typeof payload === 'object' ? payload : {}),
      }),
    })

  it('a completed adverse verdict returns an OVERRIDABLE refusal carrying the reason and body hash', async () => {
    vi.mocked(checkClaims).mockResolvedValue(ADVERSE as never)
    const { svc, updateEq } = service(row())
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await contentFeedPublish(req({ platforms: [] }), params)
    const data = await res.json()

    expect(res.status).toBe(422)
    expect(data).toMatchObject({
      code: 'claim_check_failed',
      overridable: true,
      output_id: CO,
      body_hash: claimCheckBodyHash(CO, BODY),
      error: ADVERSE.reason,
    })
    expect(updateEq).not.toHaveBeenCalled()
    expect(auditRows()).toHaveLength(0)
  })

  it('a JUDGE FAILURE returns a NON-overridable refusal and carries NO hash to acknowledge', async () => {
    vi.mocked(checkClaims).mockResolvedValue(JUDGE_FAILED as never)
    const { svc, updateEq } = service(row())
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await contentFeedPublish(req({ platforms: [] }), params)
    const data = await res.json()

    expect(res.status).toBe(422)
    expect(data.overridable).toBe(false)
    expect(data.body_hash).toBeUndefined()
    expect(updateEq).not.toHaveBeenCalled()
  })

  it('an acknowledgement on a JUDGE FAILURE is refused — an outage is never waved through', async () => {
    vi.mocked(checkClaims).mockResolvedValue(JUDGE_FAILED as never)
    const { svc, updateEq } = service(row())
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await contentFeedPublish(
      req({ claim_check_override: { acknowledged: true, output_id: CO, body_hash: claimCheckBodyHash(CO, BODY) } }),
      params,
    )

    expect(res.status).toBe(422)
    expect(updateEq).not.toHaveBeenCalled()
    expect(auditRows()).toHaveLength(0)
  })

  it('a VALID acknowledgement publishes and writes exactly one audit row', async () => {
    vi.mocked(checkClaims).mockResolvedValue(ADVERSE as never)
    const { svc, updateEq } = service(row())
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await contentFeedPublish(
      req({ claim_check_override: { acknowledged: true, output_id: CO, body_hash: claimCheckBodyHash(CO, BODY) } }),
      params,
    )

    expect(res.status).toBe(200)
    expect(updateEq).toHaveBeenCalledTimes(1)
    expect(auditRows()).toHaveLength(1)
    expect(auditRows()[0].row).toMatchObject({
      client_workspace_id: WS,
      field: 'claim_check_override',
      changed_by: USER,
    })
  })

  it('a bare `acknowledged: true` with no hash is refused (400), and nothing publishes', async () => {
    vi.mocked(checkClaims).mockResolvedValue(ADVERSE as never)
    const { svc, updateEq } = service(row())
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await contentFeedPublish(req({ claim_check_override: { acknowledged: true } }), params)

    expect(res.status).toBe(400)
    expect(updateEq).not.toHaveBeenCalled()
  })

  it('an acknowledgement replayed against a DIFFERENT piece is refused', async () => {
    vi.mocked(checkClaims).mockResolvedValue(ADVERSE as never)
    const { svc, updateEq } = service(row())
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await contentFeedPublish(
      req({ claim_check_override: { acknowledged: true, output_id: 'co-other', body_hash: claimCheckBodyHash('co-other', BODY) } }),
      params,
    )

    expect(res.status).toBe(400)
    expect(updateEq).not.toHaveBeenCalled()
  })

  it('an acknowledgement of STALE text is refused (409) — approving text A cannot publish text B', async () => {
    vi.mocked(checkClaims).mockResolvedValue(ADVERSE as never)
    const { svc, updateEq } = service(row())
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await contentFeedPublish(
      req({ claim_check_override: { acknowledged: true, output_id: CO, body_hash: claimCheckBodyHash(CO, 'the text I reviewed yesterday') } }),
      params,
    )

    expect(res.status).toBe(409)
    expect(updateEq).not.toHaveBeenCalled()
  })

  it('AUTHORIZATION is re-verified on the acknowledged request — it does not inherit it', async () => {
    vi.mocked(checkClaims).mockResolvedValue(ADVERSE as never)
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    const { svc, updateEq } = service(row())
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await contentFeedPublish(
      req({ claim_check_override: { acknowledged: true, output_id: CO, body_hash: claimCheckBodyHash(CO, BODY) } }),
      params,
    )

    expect(res.status).toBe(403)
    expect(updateEq).not.toHaveBeenCalled()
    expect(auditRows()).toHaveLength(0)
  })

  it('an unrecordable override does NOT publish (fail closed)', async () => {
    vi.mocked(checkClaims).mockResolvedValue(ADVERSE as never)
    const { svc, updateEq } = service(row(), { auditFails: true })
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await contentFeedPublish(
      req({ claim_check_override: { acknowledged: true, output_id: CO, body_hash: claimCheckBodyHash(CO, BODY) } }),
      params,
    )

    expect(res.status).toBe(500)
    expect(updateEq).not.toHaveBeenCalled()
  })

  it('a bare POST with no body still works — the override is strictly additive', async () => {
    vi.mocked(checkClaims).mockResolvedValue({ ok: true } as never)
    const { svc, updateEq } = service(row())
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await contentFeedPublish(req(), params)

    expect(res.status).toBe(200)
    expect(updateEq).toHaveBeenCalledTimes(1)
  })
})

// ── Surface 2: the client's own live website ────────────────────────────────────────────────────

describe('social/wordpress/publish — operator override (the client’s LIVE site)', () => {
  const row = () => ({
    id: CO, client_workspace_id: WS, content_class: 'factual',
    research_derived: true, sources: SOURCES, content: BODY,
  })
  const req = (payload: Record<string, unknown>) =>
    new NextRequest('http://localhost/api/social/wordpress/publish', {
      method: 'POST',
      body: JSON.stringify({ contentOutputId: CO, ...payload }),
    })

  it('a completed adverse verdict returns an OVERRIDABLE refusal, and nothing reaches the site', async () => {
    vi.mocked(checkClaims).mockResolvedValue(ADVERSE as never)
    const { svc } = service(row())
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await wpPublish(req({}))
    const data = await res.json()

    expect(res.status).toBe(422)
    expect(data).toMatchObject({ code: 'claim_check_failed', overridable: true, output_id: CO })
    expect(data.body_hash).toMatch(/^[a-f0-9]{64}$/)
    expect(publishToWordPress).not.toHaveBeenCalled()
    expect((svc as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc).not.toHaveBeenCalledWith('try_claim_post_upload', expect.anything())
  })

  it('a JUDGE FAILURE is NOT overridable, even with a well-formed acknowledgement', async () => {
    vi.mocked(checkClaims).mockResolvedValue(JUDGE_FAILED as never)
    const { svc } = service(row())
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const first = await wpPublish(req({}))
    const hint = await first.json()
    expect(hint.overridable).toBe(false)

    const res = await wpPublish(
      req({ claim_check_override: { acknowledged: true, output_id: CO, body_hash: claimCheckBodyHash(CO, BODY) } }),
    )

    expect(res.status).toBe(422)
    expect(publishToWordPress).not.toHaveBeenCalled()
    expect(auditRows()).toHaveLength(0)
  })

  it('a VALID acknowledgement records the override and lets the publish proceed past the gate', async () => {
    vi.mocked(checkClaims).mockResolvedValue(ADVERSE as never)
    const { svc } = service(row())
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    // The hash is over the judged text — `wpContent.markdown`, which for a plain-string body is
    // the body itself. Recomputed here the same way the route does it.
    const res = await wpPublish(
      req({ claim_check_override: { acknowledged: true, output_id: CO, body_hash: claimCheckBodyHash(CO, BODY) } }),
    )

    // It is no longer a claim-check refusal; the route proceeds to the CAS claim (stubbed false → 409).
    expect(res.status).not.toBe(422)
    expect(auditRows()).toHaveLength(1)
    expect(auditRows()[0].row).toMatchObject({ field: 'claim_check_override', changed_by: USER, client_workspace_id: WS })
    expect((svc as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc).toHaveBeenCalled()
  })

  it('a stale-body acknowledgement is refused and nothing is recorded', async () => {
    vi.mocked(checkClaims).mockResolvedValue(ADVERSE as never)
    const { svc } = service(row())
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await wpPublish(
      req({ claim_check_override: { acknowledged: true, output_id: CO, body_hash: claimCheckBodyHash(CO, 'older text') } }),
    )

    expect(res.status).toBe(409)
    expect(publishToWordPress).not.toHaveBeenCalled()
    expect(auditRows()).toHaveLength(0)
  })

  it('AUTHORIZATION is re-verified on the acknowledged request', async () => {
    vi.mocked(checkClaims).mockResolvedValue(ADVERSE as never)
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    const { svc } = service(row())
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await wpPublish(
      req({ claim_check_override: { acknowledged: true, output_id: CO, body_hash: claimCheckBodyHash(CO, BODY) } }),
    )

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(publishToWordPress).not.toHaveBeenCalled()
    expect(auditRows()).toHaveLength(0)
  })
})

// ── Surface 3: the agent tool, which may never self-acknowledge ─────────────────────────────────

describe('publish_content agent tool — the agent cannot acknowledge on its own behalf', () => {
  /** Runs `publish_content` through the real dispatcher, with the enable-gate stubbed open. */
  async function runTool(args: Record<string, unknown>) {
    const { executeAgentTool } = await import('@/lib/agent/agent-tools')
    const { svc } = service({
      id: CO, review_status: 'approved', client_workspace_id: WS,
      content_class: 'factual', research_derived: true, sources: SOURCES, content: BODY,
    })
    // `executePublishContent` reads the content output through the ACTOR's client (`scoped.client`),
    // NOT the service client. Without one the tool throws a TypeError at that read and never reaches
    // the claim check — and a test asserting only `success === false` passes on that crash exactly as
    // it would on a real refusal. Wiring the actor's client is what makes the claim-check assertions
    // below about the gate rather than about a missing mock.
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true, workspaceId: WS, workspace: { onboarding_status: 'onboarded' }, client: svc,
    } as never)
    return executeAgentTool('publish_content', args, WS, USER, svc)
  }

  it('refuses a tool-initiated publish carrying an acknowledgement, before any DB read', async () => {
    // There is no human at the keyboard mid-run. A model that learned to append this field would
    // retire the gate for every autonomous publish — and it would look like the gate was working
    // right up until it wasn't.
    vi.mocked(checkClaims).mockResolvedValue(ADVERSE as never)
    const result = await runTool({
      content_output_id: CO,
      platforms: ['linkedin'],
      claim_check_override: { acknowledged: true, output_id: CO, body_hash: claimCheckBodyHash(CO, BODY) },
    })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/cannot be issued by the agent/i)
    expect(auditRows()).toHaveLength(0)
    // Refused BEFORE the claim check even runs — the agent never gets a verdict to argue with.
    expect(checkClaims).not.toHaveBeenCalled()
  })

  it('the refusal names the operator as the only route — the agent must SURFACE it, not retry', async () => {
    const result = await runTool({
      content_output_id: CO,
      platforms: ['linkedin'],
      claim_check_override: { acknowledged: true },
    })
    expect(result.error).toMatch(/only a person can publish/i)
  })

  it('refuses the acknowledgement on ANY agent tool, not just publish_content', async () => {
    // The rule is "no agent tool may carry a claim-check acknowledgement", stated once. Scoping it
    // to publish_content would leave the next publishing tool to rediscover it.
    const { executeAgentEffectTool } = await import('@/lib/agent/agent-tools')
    const { svc } = service(null)
    const res = await executeAgentEffectTool(
      'render_video',
      { content_output_id: CO, claim_check_override: { acknowledged: true } },
      WS, USER, svc,
    )
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/cannot be issued by the agent/i)
  })

  it('the guard reads the RAW args — a schema that strips unknown keys must not disarm it', async () => {
    // `publish_content` is an EFFECT tool, so the dispatcher delegates before the local executor is
    // reached, and `inputSchema.safeParse()` strips `claim_check_override` on the way. A guard
    // placed downstream of validation inspects an object the field is already gone from and can
    // never fire — which is exactly what the ENG-171 rebase surfaced.
    vi.mocked(checkClaims).mockResolvedValue(ADVERSE as never)
    const result = await runTool({
      content_output_id: CO,
      platforms: ['linkedin'],
      claim_check_override: { acknowledged: true, output_id: CO, body_hash: claimCheckBodyHash(CO, BODY) },
    })
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/cannot be issued by the agent/i)
    expect(checkClaims).not.toHaveBeenCalled()
  })

  it('an adverse verdict WITHOUT an acknowledgement is still a plain refusal, never a publish', async () => {
    vi.mocked(checkClaims).mockResolvedValue(ADVERSE as never)
    const result = await runTool({ content_output_id: CO, platforms: ['linkedin'] })
    expect(result.success).toBe(false)
    // The gate must be what refused. `success: false` alone is also true of a crash on the way to
    // it, so assert the check actually ran — otherwise this test cannot tell the two apart.
    expect(checkClaims).toHaveBeenCalled()
    expect(auditRows()).toHaveLength(0)
  })

  /**
   * The two verdicts need DIFFERENT things from the operator, and the agent is the only thing that
   * can tell them apart on this surface — it has no `overridable` field to return, only prose.
   * A refusal that reads the same for both leaves the operator at a dead end on a block a human was
   * entitled to clear, and invites a pointless retry on an outage. Assert the prose distinguishes
   * them, without ever letting the agent act on either.
   */
  it('a COMPLETED adverse verdict is reported as a human decision, not an agent one', async () => {
    vi.mocked(checkClaims).mockResolvedValue(ADVERSE as never)
    const result = await runTool({ content_output_id: CO, platforms: ['linkedin'] })
    expect(result.success).toBe(false)
    expect(String(result.error)).toMatch(/only a person may overrule it/i)
    expect(String(result.error)).toMatch(/report the verdict to the operator/i)
    // It must NOT promise a one-click override: this tool publishes to social platforms, and the
    // audited override lives on the two body surfaces. Naming a button here would point the
    // operator at a surface that writes no claim_check_override audit row.
    expect(String(result.error)).not.toMatch(/publish it anyway/i)
    expect(auditRows()).toHaveLength(0)
  })

  it('a JUDGE FAILURE tells the agent nobody may override it — not even the operator', async () => {
    vi.mocked(checkClaims).mockResolvedValue(JUDGE_FAILED as never)
    const result = await runTool({ content_output_id: CO, platforms: ['linkedin'] })
    expect(result.success).toBe(false)
    expect(String(result.error)).toMatch(/not overridable by anyone/i)
    // BOTH negatives, on the branch where it matters most. An outage is the fail-open this design
    // exists to prevent, so the message must neither invite an overrule nor name a "publish anyway"
    // affordance. Asserting only the positive above would stay green if either phrase came back.
    expect(String(result.error)).not.toMatch(/only a person may overrule it/i)
    expect(String(result.error)).not.toMatch(/publish it anyway/i)
    expect(auditRows()).toHaveLength(0)
  })
})
