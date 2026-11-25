import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import * as fs from 'node:fs'
import * as path from 'node:path'

/**
 * BEHAVIORAL proof that every live publishing surface enforces the editorial
 * approval gate — i.e. that an unapproved client piece cannot reach a real
 * platform.
 *
 * Why this file exists separately from publish-surface-coverage.test.ts:
 * that file mocks `@/lib/social/verify-ownership` as a whole module and stubs
 * `blockedByApprovalGate` permanently open, so by construction no test in it can
 * observe a route dropping the gate. A structural grep for the identifier is not
 * enough either — it matches the import line, so deleting the CALL still passes.
 *
 * So here the mock is PARTIAL: `blockedByApprovalGate` is the REAL
 * implementation and only the ownership lookup is stubbed. Deleting the gate
 * call from any route below fails these tests.
 */

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
// ENG-1666 — no piece is booked on Today here; that gate has its own tests (scheduled-slot, publish-headless).
vi.mock('@/lib/editorial/scheduled-slot', async (io) => ({
  ...(await io<typeof import('@/lib/editorial/scheduled-slot')>()),
  scheduledSlotFor: vi.fn(async () => null),
}))

// Partial mock — the approval gate itself stays REAL.
vi.mock('@/lib/social/verify-ownership', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/social/verify-ownership')>()),
  verifyContentOutputOwnership: vi.fn(),
  verifyContentOutputWorkspace: vi.fn(),
}))

// Regulated lookup returns false, so the gate must BLOCK an unapproved piece.
vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: vi.fn(async () => false) }))

vi.mock('@/lib/compliance/publish-guard', async (io) => ({
  ...(await io<typeof import('@/lib/compliance/publish-guard')>()),
  assertPublishAllowed: vi.fn(async () => ({ regulated: false })),
}))
vi.mock('@/lib/compliance/publish-state', () => ({
  beginPublishing: vi.fn(),
  rollupFromPosts: vi.fn(),
}))
vi.mock('@/lib/social/post-helpers', async (io) => ({
  ...(await io<typeof import('@/lib/social/post-helpers')>()),
  tryClaimPostUpload: vi.fn(async () => true),
}))
vi.mock('@/lib/social/postforme-client', () => ({
  createPost: vi.fn(),
  isTokenExpiredError: () => false,
}))
vi.mock('@/lib/social/prepare-media', () => ({ prepareMediaForPostForMe: vi.fn() }))
vi.mock('@/lib/social/oauth-tokens-storage', () => ({
  OAUTH_TOKENS_BUCKET: 'oauth_tokens',
  downloadTokenData: vi.fn(async () => ({ access_token: 't', expires_at: 9_999_999_999 })),
}))
vi.mock('@/lib/social/wordpress/wordpress-connection-store', () => ({
  getWordPressCredentials: vi.fn(async () => ({
    siteUrl: 'https://client.example',
    username: 'u',
    applicationPassword: 'p',
    config: { postStatus: 'publish' },
  })),
}))
vi.mock('@/lib/social/wordpress/wordpress-client', async (io) => ({
  ...(await io<typeof import('@/lib/social/wordpress/wordpress-client')>()),
  publishToWordPress: vi.fn(),
}))
vi.mock('@/lib/content/claim-check', () => ({ checkClaims: vi.fn(async () => ({ ok: true })) }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (io) => ({
  ...(await io<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: vi.fn(async () => ({
    ok: true,
    workspaceId: 'ws',
    workspace: { onboarding_status: 'onboarded' },
  })),
}))
vi.mock('sharp', () => ({ default: vi.fn() }))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { verifyContentOutputOwnership } from '@/lib/social/verify-ownership'
import { tryClaimPostUpload } from '@/lib/social/post-helpers'
import { createPost } from '@/lib/social/postforme-client'
import { publishToWordPress } from '@/lib/social/wordpress/wordpress-client'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { assertPublishAllowed } from '@/lib/compliance/publish-guard'

import { POST as socialPost } from '@/app/api/social/post/route'
import { POST as liText } from '@/app/api/linkedin/post-text/route'
import { POST as liImage } from '@/app/api/linkedin/post-image/route'
import { POST as liMulti } from '@/app/api/linkedin/post-multi-image/route'
import { POST as xPost } from '@/app/api/x/post/route'
import { POST as wpPublish } from '@/app/api/social/wordpress/publish/route'

/**
 * An explicitly REJECTED client-workspace piece. Deliberately `creative` /
 * non-research so the ENG-90 source gate passes and the approval gate is the
 * thing under test. A single image makes it format-eligible for the
 * Post for Me route and satisfies the LinkedIn image routes.
 */
/** Every route the behavioral cases below actually drive. */
// ENG-536 — `/api/social/post` is still driven behaviourally below, but the file that submits to
// Post for Me is now `src/lib/social/publish-headless.ts`: the route authenticates and delegates
// the whole gate stack so the ENG-529 daily-routine cron can run the identical stack with no
// browser session. Discovery follows the `createPost` call, so this list names the file that makes
// it. The behavioural test still enters through the route, which is what proves the delegation
// carries the approval gate rather than dropping it.
const COVERED_ROUTES = [
  'src/lib/social/publish-headless.ts',
  'linkedin/post-text/route.ts',
  'linkedin/post-image/route.ts',
  'linkedin/post-multi-image/route.ts',
  'x/post/route.ts',
  'social/wordpress/publish/route.ts',
]

const REJECTED_CLIENT_PIECE = {
  id: 'co',
  run_id: 'run-1',
  client_workspace_id: 'ws',
  review_status: 'rejected',
  content_class: 'creative',
  research_derived: false,
  sources: [],
  content: { text: 'A piece the client rejected.' },
  generated_image_urls: ['https://cdn.example/a.png'],
}

/** Table-aware service double: a graphic/Single-page carousel run, no social connection. */
function service(outputRow: Record<string, unknown> | null = null) {
  return {
    from: (table: string) => {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.is = () => b
      b.update = () => b
      const row =
        table === 'runs'
          ? { format_specs: { format: 'graphic', spec_name: 'Single-page carousel' } }
          : table === 'content_outputs'
            ? outputRow
            : null
      b.single = async () => ({ data: row, error: row ? null : { message: 'no rows' } })
      b.maybeSingle = async () => ({ data: row, error: null })
      return b
    },
    rpc: vi.fn(async () => ({ data: true, error: null })),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
  } as never)
  vi.mocked(createServiceClient).mockResolvedValue(service() as never)
  vi.mocked(verifyContentOutputOwnership).mockResolvedValue(REJECTED_CLIENT_PIECE as never)
})

function jsonReq(url: string, body: Record<string, unknown>) {
  return new NextRequest(url, { method: 'POST', body: JSON.stringify(body) })
}

describe('every live publishing surface refuses an unapproved client piece', () => {
  it('POST /api/social/post (Post for Me, all six platforms)', async () => {
    const res = await socialPost(
      jsonReq('http://localhost/api/social/post', {
        contentOutputId: 'co',
        platform: 'instagram',
        payload: { caption: 'A caption.' },
      }),
    )

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ error: expect.stringMatching(/must be approved/) })
    expect(tryClaimPostUpload).not.toHaveBeenCalled()
    expect(createPost).not.toHaveBeenCalled()
  })

  const LEGACY = [
    { name: 'POST /api/linkedin/post-text', handler: liText, url: 'http://localhost/api/linkedin/post-text' },
    { name: 'POST /api/linkedin/post-image', handler: liImage, url: 'http://localhost/api/linkedin/post-image' },
    { name: 'POST /api/linkedin/post-multi-image', handler: liMulti, url: 'http://localhost/api/linkedin/post-multi-image' },
    { name: 'POST /api/x/post', handler: xPost, url: 'http://localhost/api/x/post' },
  ]

  for (const route of LEGACY) {
    it(route.name, async () => {
      const res = await route.handler(
        jsonReq(route.url, { content_output_id: 'co', text: 'Body.', tweet_text: 'Body.' }),
      )

      expect(res.status).toBe(400)
      await expect(res.json()).resolves.toMatchObject({
        error: expect.stringMatching(/must be approved/),
      })
      expect(tryClaimPostUpload).not.toHaveBeenCalled()
    })
  }

  it('POST /api/social/wordpress/publish (publishes to the CLIENT own live site)', async () => {
    const svc = service(REJECTED_CLIENT_PIECE)
    vi.mocked(createServiceClient).mockResolvedValue(svc as never)

    const res = await wpPublish(
      jsonReq('http://localhost/api/social/wordpress/publish', { contentOutputId: 'co' }),
    )

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringMatching(/must be approved/),
    })
    expect(publishToWordPress).not.toHaveBeenCalled()
    // And the CAS claim was never reached, so no content_output_posts row is
    // stranded at 'uploading' -- which would 409 every later legitimate publish
    // of this output. The other five routes assert this via tryClaimPostUpload.
    expect(svc.rpc).not.toHaveBeenCalledWith('try_claim_post_upload', expect.anything())
  })
})

describe('an APPROVED client piece is not blocked by the approval gate', () => {
  it('POST /api/social/post proceeds past the gate (stops later, not with an approval 400)', async () => {
    vi.mocked(verifyContentOutputOwnership).mockResolvedValue({
      ...REJECTED_CLIENT_PIECE,
      review_status: 'approved',
    } as never)

    const res = await socialPost(
      jsonReq('http://localhost/api/social/post', {
        contentOutputId: 'co',
        platform: 'instagram',
        payload: { caption: 'A caption.' },
      }),
    )

    // Assert the EXACT downstream refusal, not merely "not the approval error":
    // a bare negative assertion would also be satisfied by a 500 or an early 404
    // that never reached the gate, quietly turning this into a vacuous test.
    // "not connected" comes from the social_connections lookup, which sits after
    // the gate -- so seeing it proves the gate let an approved piece through.
    const body = (await res.json()) as { error?: string }
    expect(body.error).toMatch(/is not connected/)
  })
})

/**
 * Completeness: the six handlers driven above must BE the full set of
 * platform-submitting routes. Without this, adding a seventh surface would only
 * have to satisfy the structural grep in publish-surface-coverage.test.ts and
 * could skip the behavioral proof entirely -- which is the weaker guarantee that
 * let an ungated WordPress route ship in the first place.
 */
describe('the behavioral suite covers every platform-submitting route', () => {
  it('matches the structurally discovered surface list', () => {
    const API_ROOT = path.join(process.cwd(), 'src/app/api')
    const MARKERS = [
      /api\.(twitter|x)\.com\/2\/tweets/,
      /rest\/posts|\/ugcPosts/,
      /publishToWordPress\s*\(/,
      /\bcreatePost\s*\(/,
    ]
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const full = path.join(dir, e.name)
        if (e.isDirectory()) return walk(full)
        return e.name === 'route.ts' ? [full] : []
      })

    // A submitter no longer has to be a route file — see the note on COVERED_ROUTES.
    const LIBRARY_SUBMITTERS = [path.join(process.cwd(), 'src/lib/social/publish-headless.ts')]

    const discovered = [...walk(API_ROOT), ...LIBRARY_SUBMITTERS]
      .filter((f) => {
        const src = fs.readFileSync(f, 'utf8')
        return MARKERS.some((m) => m.test(src))
      })
      .map((f) =>
        (f.startsWith(API_ROOT)
          ? path.relative(API_ROOT, f)
          : path.relative(process.cwd(), f)
        ).replace(/\\/g, '/'),
      )
      .sort()

    expect(discovered).toEqual(COVERED_ROUTES.slice().sort())
  })
})

/**
 * ENG-172 — the divergence fail-closed on the WordPress route.
 *
 * Lives HERE and not in publish-surface-coverage.test.ts because that file stubs
 * `blockedByApprovalGate` permanently open, which makes `exemptedAsRegulated` always false and this
 * branch unreachable. Here the gate is REAL, so the divergence can actually be produced.
 *
 * The two gates resolve "regulated" from different places — the approval gate from the WORKSPACE, the
 * compliance guard from the PIECE (and it keeps enforcing once a piece exists even if the workspace's
 * jurisdiction is later cleared). When the first exempts a piece and the second does not treat it as
 * regulated, NEITHER gate approved it, and publishing would be the exact fail-open ENG-172 closed.
 */
describe('WordPress publish — approval/compliance divergence fails CLOSED (ENG-172)', () => {
  it('refuses when the gate exempted as regulated but the compliance guard says not regulated', async () => {
    const svc = service(REJECTED_CLIENT_PIECE)
    vi.mocked(createServiceClient).mockResolvedValue(svc as never)
    // Workspace reads as regulated → the REAL gate exempts the unapproved piece.
    vi.mocked(isRegulatedWorkspace).mockResolvedValue(true as never)
    // …but the guard does not treat the PIECE as regulated. Divergence.
    vi.mocked(assertPublishAllowed).mockResolvedValue({ regulated: false } as never)

    const res = await wpPublish(
      jsonReq('http://localhost/api/social/wordpress/publish', { contentOutputId: 'co' }),
    )

    expect(res.status).toBe(400)
    expect(publishToWordPress).not.toHaveBeenCalled()
    // THE DISCRIMINATING ASSERTION. This piece is unapproved, so the approval gate ALSO returns 400 —
    // without this line the test passes whether the divergence check exists or not, and would still
    // pass if the regulated lookup were reverted to `async () => false`. `assertPublishAllowed` is
    // only reached once the approval gate has let the piece through by exempting it, so this proves
    // the 400 came from the divergence branch and not from the gate above it.
    expect(assertPublishAllowed).toHaveBeenCalledTimes(1)
  })

  it('and publishes when the two AGREE the piece is regulated — the check is not a blanket refusal', async () => {
    const svc = service(REJECTED_CLIENT_PIECE)
    vi.mocked(createServiceClient).mockResolvedValue(svc as never)
    vi.mocked(isRegulatedWorkspace).mockResolvedValue(true as never)
    vi.mocked(assertPublishAllowed).mockResolvedValue({ regulated: true } as never)

    const res = await wpPublish(
      jsonReq('http://localhost/api/social/wordpress/publish', { contentOutputId: 'co' }),
    )

    expect(res.status).not.toBe(400)
  })
})
