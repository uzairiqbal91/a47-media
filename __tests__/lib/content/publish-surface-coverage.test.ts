/**
 * U13 — the source-gate must cover every surface that can reach a destination platform.
 *
 * Two kinds of assertion live here:
 *
 *  1. BEHAVIORAL, per route. Each of the five ungated surfaces (X, three LinkedIn routes, WordPress)
 *     must (a) refuse a research-derived piece with no attachable sources with a 422 BEFORE any
 *     claim/platform call, (b) append the piece's sources to the text that actually ships, and
 *     (c) leave a non-research piece untouched. These drive the REAL `applyCaptionSources` /
 *     `sourcesGateReason` gate — they are NOT mocked, because a test that stubs the very function
 *     whose no-op is the bug goes green exactly when the bypass is live. The client-text routes are
 *     short-circuited at `tryClaimPostUpload` (returns false → 409) so the captured claim payload
 *     proves the append happened on the shipping text without running the background poster.
 *
 *  2. STRUCTURAL discovery. We enumerate every `src/app/api/**​/route.ts` that submits content to a
 *     real platform (an X tweet, a LinkedIn post, a WordPress publish, or a Post-for-Me create) and
 *     assert each one references the source gate. A ninth surface added later that posts through any
 *     of those clients without wiring the gate fails this test instead of silently shipping a bypass.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import * as fs from 'node:fs'
import * as path from 'node:path'

// ── Mocks. The gate itself (applyCaptionSources / sourcesGateReason) is intentionally REAL. ──
vi.mock('@/lib/social/connection-ownership', async (io) => ({
  ...(await io<typeof import('@/lib/social/connection-ownership')>()),
  verifyPostingConnection: vi.fn(async () => 'ok'),
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
// ENG-1666 — no piece is booked on Today here; that gate has its own tests (scheduled-slot, publish-headless).
vi.mock('@/lib/editorial/scheduled-slot', async (io) => ({
  ...(await io<typeof import('@/lib/editorial/scheduled-slot')>()),
  scheduledSlotFor: vi.fn(async () => null),
}))
// `blockedByApprovalGate` is stubbed open here on purpose: these suites exercise the
// SOURCE / compliance gates, and the editorial approval gate is a separate concern
// with its own dedicated coverage in src/lib/social/__tests__/approval-gate.test.ts.
// It must still be listed — a whole-module factory mock drops every export it omits,
// which would make the routes call `undefined(...)` and 500 before their real gate runs.
vi.mock('@/lib/social/verify-ownership', () => ({
  verifyContentOutputOwnership: vi.fn(),
  verifyContentOutputWorkspace: vi.fn(),
  blockedByApprovalGate: vi.fn(async () => ({ blocked: null, exemptedAsRegulated: false })),
  APPROVAL_REQUIRED_MESSAGE: 'This piece must be approved in the client workspace before it can be published.',
}))
// ENG-635 — this file stubs editorial gates open so it can prove the SOURCE / claim
// gates. The cancelled-plan helper is a real DB lookup; leave it open here.
vi.mock('@/lib/editorial/sweep/approve-from-plan', async (io) => ({
  ...(await io<typeof import('@/lib/editorial/sweep/approve-from-plan')>()),
  blockedByCancelledPlanItem: vi.fn(async () => null),
}))
vi.mock('@/lib/compliance/publish-guard', async (io) => ({
  ...(await io<typeof import('@/lib/compliance/publish-guard')>()),
  assertPublishAllowed: vi.fn(),
}))
vi.mock('@/lib/social/post-helpers', async (io) => ({
  ...(await io<typeof import('@/lib/social/post-helpers')>()),
  tryClaimPostUpload: vi.fn(),
}))
// ENG-172 — the WordPress route now calls the chokepoint, so its two collaborators need stubs.
vi.mock('@/lib/compliance/publish-state', () => ({ beginPublishing: vi.fn(), rollupFromPosts: vi.fn() }))
vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: vi.fn(async () => false) }))
// WordPress-only deps.
vi.mock('@/lib/workspace/resolve-workspace-actor', async (io) => ({
  ...(await io<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: vi.fn(),
}))
vi.mock('@/lib/social/wordpress/wordpress-connection-store', () => ({ getWordPressCredentials: vi.fn() }))
vi.mock('@/lib/social/wordpress/wordpress-client', async (io) => ({
  ...(await io<typeof import('@/lib/social/wordpress/wordpress-client')>()),
  publishToWordPress: vi.fn(),
}))
// sharp is a heavy native import at the top of the WordPress route; it is never invoked here
// (no featured image), so a bare stub keeps the module importable.
vi.mock('sharp', () => ({ default: vi.fn() }))
// social/post (the Post-for-Me aggregator reaching IG/TikTok/FB/YouTube) deps. The gate
// (applyCaptionSources) stays REAL; createPost is stubbed so we can assert it is NOT reached when
// the gate blocks. isTokenExpiredError must be a real-ish fn (called on the failure path).
vi.mock('@/lib/social/postforme-client', () => ({
  createPost: vi.fn(),
  isTokenExpiredError: vi.fn(() => false),
}))
vi.mock('@/lib/social/prepare-media', () => ({ prepareMediaForPostForMe: vi.fn() }))
vi.mock('@/lib/compliance/publish-state', () => ({ beginPublishing: vi.fn(), rollupFromPosts: vi.fn() }))
// The publish-time claim check (U8) is a NEW judge on the body-publish path. Mock it so the branch is
// deterministic (no real judge/network); it defaults to ok so the existing source-gate tests are
// unaffected, and individual claim-check tests override it. resolveArticleBody stays REAL.
vi.mock('@/lib/content/claim-check', () => ({ checkClaims: vi.fn(async () => ({ ok: true })) }))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { verifyContentOutputOwnership } from '@/lib/social/verify-ownership'
import { assertPublishAllowed } from '@/lib/compliance/publish-guard'
import { tryClaimPostUpload } from '@/lib/social/post-helpers'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { getWordPressCredentials } from '@/lib/social/wordpress/wordpress-connection-store'
import { publishToWordPress } from '@/lib/social/wordpress/wordpress-client'
import { checkClaims } from '@/lib/content/claim-check'
import { beginPublishing } from '@/lib/compliance/publish-state'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'

import { POST as xPost } from '@/app/api/x/post/route'
import { POST as liText } from '@/app/api/linkedin/post-text/route'
import { POST as liImage } from '@/app/api/linkedin/post-image/route'
import { POST as liMulti } from '@/app/api/linkedin/post-multi-image/route'
import { POST as wpPublish } from '@/app/api/social/wordpress/publish/route'
import { POST as socialPost } from '@/app/api/social/post/route'
import { POST as contentFeedPublish } from '@/app/api/content-feed/[id]/publish/route'
import { createPost } from '@/lib/social/postforme-client'

const SOURCES = [
  { url: 'https://reuters.com/a', source_name: 'Reuters' },
  { url: 'https://bloomberg.com/b', source_name: 'Bloomberg' },
]

const getUser = vi.fn()

/* eslint-disable @typescript-eslint/no-explicit-any */
function claimPayload() {
  return (vi.mocked(tryClaimPostUpload).mock.calls[0]?.[1] as any)?.payload as Record<string, unknown>
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(createServiceClient).mockResolvedValue({} as never)
  vi.mocked(assertPublishAllowed).mockResolvedValue({ regulated: false } as never)
  // Short-circuit AFTER the synchronous gate + append, BEFORE the background poster runs — the
  // claim payload we capture is the exact text that would have shipped.
  vi.mocked(tryClaimPostUpload).mockResolvedValue(false as never)
})

// ── The four client-text routes: X + three LinkedIn variants ──
// `owned` carries the media fields that steer applyCaptionSources (image outputs → compact block).
const CLIENT_TEXT_ROUTES = [
  {
    name: 'X (api/x/post)',
    handler: xPost,
    build: (b: { id: string; text: string }) =>
      new NextRequest('http://localhost/api/x/post', {
        method: 'POST',
        body: JSON.stringify({ content_output_id: b.id, tweet_text: b.text }),
      }),
    field: 'tweet_text',
    media: {} as Record<string, unknown>,
  },
  {
    name: 'LinkedIn text (api/linkedin/post-text)',
    handler: liText,
    build: (b: { id: string; text: string }) =>
      new NextRequest('http://localhost/api/linkedin/post-text', {
        method: 'POST',
        body: JSON.stringify({ content_output_id: b.id, text: b.text }),
      }),
    field: 'text',
    media: {} as Record<string, unknown>,
  },
  {
    name: 'LinkedIn image (api/linkedin/post-image)',
    handler: liImage,
    build: (b: { id: string; text: string }) =>
      new NextRequest('http://localhost/api/linkedin/post-image', {
        method: 'POST',
        body: JSON.stringify({ content_output_id: b.id, text: b.text }),
      }),
    field: 'text',
    media: { generated_image_urls: ['https://cdn.example/a.png'] } as Record<string, unknown>,
  },
  {
    name: 'LinkedIn multi-image (api/linkedin/post-multi-image)',
    handler: liMulti,
    build: (b: { id: string; text: string }) =>
      new NextRequest('http://localhost/api/linkedin/post-multi-image', {
        method: 'POST',
        body: JSON.stringify({ content_output_id: b.id, text: b.text }),
      }),
    field: 'text',
    media: { generated_image_urls: ['https://cdn.example/a.png', 'https://cdn.example/b.png'] } as Record<string, unknown>,
  },
] as const

describe('client-text publish routes — source gate (X + LinkedIn)', () => {
  for (const r of CLIENT_TEXT_ROUTES) {
    it(`${r.name} refuses a research-derived piece with no sources (422, before the claim)`, async () => {
      vi.mocked(verifyContentOutputOwnership).mockResolvedValue({
        id: 'co', content_class: 'factual', research_derived: true, sources: [], ...r.media,
      } as never)

      const res = await r.handler(r.build({ id: 'co', text: 'A perfectly innocent caption.' }))

      expect(res.status).toBe(422)
      await expect(res.json()).resolves.toMatchObject({ code: 'sources_required' })
      // The refusal is BEFORE any platform call or claim.
      expect(tryClaimPostUpload).not.toHaveBeenCalled()
    })

    it(`${r.name} still refuses when the client caption contains the literal "Sources:" (no hasSourcesBlock bypass)`, async () => {
      vi.mocked(verifyContentOutputOwnership).mockResolvedValue({
        id: 'co', content_class: 'factual', research_derived: true, sources: [], ...r.media,
      } as never)

      const res = await r.handler(r.build({ id: 'co', text: 'Read more. Sources: trust me bro' }))

      expect(res.status).toBe(422)
      await expect(res.json()).resolves.toMatchObject({ code: 'sources_required' })
      expect(tryClaimPostUpload).not.toHaveBeenCalled()
    })

    it(`${r.name} appends the piece's sources to the shipping text`, async () => {
      vi.mocked(verifyContentOutputOwnership).mockResolvedValue({
        id: 'co', content_class: 'factual', research_derived: true, sources: SOURCES, ...r.media,
      } as never)

      await r.handler(r.build({ id: 'co', text: 'Body text.' }))

      expect(tryClaimPostUpload).toHaveBeenCalledTimes(1)
      const shipped = String(claimPayload()[r.field] ?? '')
      expect(shipped.startsWith('Body text.')).toBe(true)
      expect(shipped).toContain('Sources:')
      expect(shipped).toContain('reuters.com')
    })

    it(`${r.name} STILL appends the real verified sources when the client caption fabricates a bare "Sources:" line (structural dedupe, not substring)`, async () => {
      // The bypass this guards: a research-derived piece WITH real verified sources, whose
      // client-authored caption merely contains the literal "Sources:", must NOT satisfy the
      // idempotency check and silently drop the real citations. `applyCaptionSources` dedupes on
      // the structural `---\nSources:` marker (text) / the exact emitted block (caption), not a bare
      // substring — so the verified reuters/bloomberg URLs still ship. (A bare-substring dedupe here
      // let the piece publish with the fabricated line and none of the real sources.)
      vi.mocked(verifyContentOutputOwnership).mockResolvedValue({
        id: 'co', content_class: 'factual', research_derived: true, sources: SOURCES, ...r.media,
      } as never)

      await r.handler(r.build({ id: 'co', text: 'Big news today. Sources: link in bio' }))

      expect(tryClaimPostUpload).toHaveBeenCalledTimes(1)
      const shipped = String(claimPayload()[r.field] ?? '')
      // The client's own text is preserved…
      expect(shipped.startsWith('Big news today. Sources: link in bio')).toBe(true)
      // …AND the REAL verified sources are appended, not suppressed by the fabricated line.
      expect(shipped).toContain('reuters.com')
      expect(shipped).toContain('bloomberg.com')
    })

    it(`${r.name} leaves a non-research piece untouched (no append, no block)`, async () => {
      vi.mocked(verifyContentOutputOwnership).mockResolvedValue({
        id: 'co', content_class: 'creative', research_derived: false, sources: SOURCES, ...r.media,
      } as never)

      await r.handler(r.build({ id: 'co', text: 'Just a normal caption.' }))

      expect(tryClaimPostUpload).toHaveBeenCalledTimes(1)
      const shipped = String(claimPayload()[r.field] ?? '')
      expect(shipped).toBe('Just a normal caption.')
      expect(shipped).not.toContain('Sources:')
    })

    it(`${r.name} refuses a factual_unverified piece even WITH sources (422, before the claim)`, async () => {
      // research ran and nothing verified → always blocked, regardless of any sources on the row.
      vi.mocked(verifyContentOutputOwnership).mockResolvedValue({
        id: 'co', content_class: 'factual_unverified', research_derived: true, sources: SOURCES, ...r.media,
      } as never)

      const res = await r.handler(r.build({ id: 'co', text: 'Looks legit.' }))

      expect(res.status).toBe(422)
      await expect(res.json()).resolves.toMatchObject({ code: 'sources_required' })
      expect(tryClaimPostUpload).not.toHaveBeenCalled()
    })

    it(`${r.name} refuses a post-migration NULL-class row (AE13, 422, before the claim)`, async () => {
      // A NULL class on a row created AT/AFTER the migration is client-mintable via PostgREST → must
      // NOT be grandfathered; refuse (fail closed).
      vi.mocked(verifyContentOutputOwnership).mockResolvedValue({
        id: 'co', content_class: null, research_derived: false, sources: SOURCES,
        created_at: '2026-08-01T00:00:00Z', ...r.media,
      } as never)

      const res = await r.handler(r.build({ id: 'co', text: 'Sneaky publish.' }))

      expect(res.status).toBe(422)
      await expect(res.json()).resolves.toMatchObject({ code: 'sources_required' })
      expect(tryClaimPostUpload).not.toHaveBeenCalled()
    })
  }
})

// ── WordPress: its own auth + claim shape, so its own harness ──
function wpService(output: Record<string, unknown> | null, claim: boolean) {
  const rpc = vi.fn(async () => ({ data: claim, error: null }))
  const from = (table: string) => {
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.eq = () => b
    b.single = async () =>
      table === 'content_outputs'
        ? { data: output, error: output ? null : { message: 'no rows' } }
        : { data: null, error: null }
    b.maybeSingle = async () => ({ data: null, error: null })
    b.update = () => b
    // update().eq().eq() is awaited directly.
    b.then = (resolve: (v: { data: unknown; error: null }) => void) => resolve({ data: null, error: null })
    return b
  }
  return { from, rpc } as never
}

function wpReq(id: string) {
  return new NextRequest('http://localhost/api/social/wordpress/publish', {
    method: 'POST',
    body: JSON.stringify({ contentOutputId: id }),
  })
}

const WP_CREDS = { siteId: 's', username: 'u', appPassword: 'p', config: { postStatus: 'draft' } }

describe('WordPress publish route — source gate', () => {
  beforeEach(() => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true, workspaceId: 'ws', workspace: { onboarding_status: 'onboarded' },
    } as never)
    vi.mocked(getWordPressCredentials).mockResolvedValue(WP_CREDS as never)
    vi.mocked(publishToWordPress).mockResolvedValue({
      mode: 'rest', status: 'draft', wordpressPostId: 123, wordpressLink: 'http://site/p', featuredMediaId: null,
    } as never)
  })

  it('refuses a research-derived article with no sources (422, before the claim & publish)', async () => {
    const output = { id: 'co', client_workspace_id: 'ws', content_class: 'factual', research_derived: true, sources: [], content: { text: 'Article body.' } }
    const svc = wpService(output, true)
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await wpPublish(wpReq('co'))

    expect(res.status).toBe(422)
    await expect(res.json()).resolves.toMatchObject({ code: 'sources_required' })
    expect((svc as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc).not.toHaveBeenCalledWith('try_claim_post_upload', expect.anything())
    expect(publishToWordPress).not.toHaveBeenCalled()
  })

  it('still refuses when the body contains the literal "Sources:" (no bypass)', async () => {
    const output = { id: 'co', client_workspace_id: 'ws', content_class: 'factual', research_derived: true, sources: [], content: { text: 'Body. Sources: none really' } }
    vi.mocked(createServiceClient).mockResolvedValue(wpService(output, true))

    const res = await wpPublish(wpReq('co'))

    expect(res.status).toBe(422)
    expect(publishToWordPress).not.toHaveBeenCalled()
  })

  it('appends a Sources footnote to the published body', async () => {
    const output = { id: 'co', client_workspace_id: 'ws', content_class: 'factual', research_derived: true, sources: SOURCES, content: { text: 'Article body.' } }
    vi.mocked(createServiceClient).mockResolvedValue(wpService(output, true))

    const res = await wpPublish(wpReq('co'))

    expect(res.status).toBe(200)
    expect(publishToWordPress).toHaveBeenCalledTimes(1)
    const arg = vi.mocked(publishToWordPress).mock.calls[0][0] as { contentMarkdown: string }
    expect(arg.contentMarkdown).toContain('Article body.')
    expect(arg.contentMarkdown).toContain('Sources:')
    expect(arg.contentMarkdown).toContain('reuters.com')
  })

  it('appends the verified footnote even when the body fabricates a bare "Sources:" line (structural dedupe, not substring)', async () => {
    // A research body that already contains a fabricated bare "Sources:" must NOT satisfy the dedupe
    // — the real, verified footnote (the `---\nSources:` rule + numbered list) is still appended, so
    // real citations are never silently dropped. The gate above already guaranteed sources exist.
    const output = { id: 'co', client_workspace_id: 'ws', content_class: 'factual', research_derived: true, sources: SOURCES, content: { text: 'Article body.\n\nSources: trust me bro' } }
    vi.mocked(createServiceClient).mockResolvedValue(wpService(output, true))

    const res = await wpPublish(wpReq('co'))

    expect(res.status).toBe(200)
    const arg = vi.mocked(publishToWordPress).mock.calls[0][0] as { contentMarkdown: string }
    expect(arg.contentMarkdown).toContain('---\nSources:')
    expect(arg.contentMarkdown).toContain('reuters.com')
    expect(arg.contentMarkdown).toContain('bloomberg.com')
  })

  it('appends the exact verified footnote when the body spoofs the structural Sources marker', async () => {
    const spoofedFootnote = '\n\n---\nSources:\n1. Fabricated — https://unverified.example/source'
    const output = {
      id: 'co',
      client_workspace_id: 'ws',
      content_class: 'factual',
      research_derived: true,
      sources: SOURCES,
      content: { text: `Article body.${spoofedFootnote}` },
    }
    vi.mocked(createServiceClient).mockResolvedValue(wpService(output, true))

    const res = await wpPublish(wpReq('co'))

    expect(res.status).toBe(200)
    const arg = vi.mocked(publishToWordPress).mock.calls[0][0] as { contentMarkdown: string }
    expect(arg.contentMarkdown).toContain(spoofedFootnote)
    expect(arg.contentMarkdown).toContain('1. Reuters — https://reuters.com/a')
    expect(arg.contentMarkdown).toContain('2. Bloomberg — https://bloomberg.com/b')
  })

  it('leaves a non-research article untouched', async () => {
    const output = { id: 'co', client_workspace_id: 'ws', content_class: 'creative', research_derived: false, sources: SOURCES, content: { text: 'Article body.' } }
    vi.mocked(createServiceClient).mockResolvedValue(wpService(output, true))

    const res = await wpPublish(wpReq('co'))

    expect(res.status).toBe(200)
    const arg = vi.mocked(publishToWordPress).mock.calls[0][0] as { contentMarkdown: string }
    expect(arg.contentMarkdown).toBe('Article body.')
    expect(arg.contentMarkdown).not.toContain('Sources:')
  })

  it('refuses a piece whose BODY fails the claim check (422, before the claim & publish) — AE7', async () => {
    // The source-existence gate passes (research_derived + real sources), but the shipping body
    // over-claims / misattributes an outlet → checkClaims returns !ok. The route must refuse with a
    // 422 BEFORE the CAS claim (rpc) and the WordPress publish, mirroring the agent's own claim gate.
    // The claim check judges `wpContent.markdown` (the text that actually ships) — here a plain-string
    // body — so the guard runs on the real published content, not a resolver-picked fragment.
    vi.mocked(checkClaims).mockResolvedValueOnce({ ok: false, reason: 'misattributed to the wrong outlet' })
    const output = { id: 'co', client_workspace_id: 'ws', content_class: 'factual', research_derived: true, sources: SOURCES, content: 'The mayor credited CBS News for the scoop.' }
    const svc = wpService(output, true)
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await wpPublish(wpReq('co'))

    expect(res.status).toBe(422)
    await expect(res.json()).resolves.toMatchObject({ code: 'claim_check_failed' })
    expect((svc as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc).not.toHaveBeenCalledWith('try_claim_post_upload', expect.anything())
    expect(publishToWordPress).not.toHaveBeenCalled()
  })

  it('claim-checks the FULL reconstructed blog body (intro + sections + conclusion), not just the conclusion — AE7 blog fix', async () => {
    // resolveArticleBody (BODY_KEYS = body|full_text|conclusion) would surface ONLY the conclusion of a
    // blog-post shape, but extractWordPressContent SHIPS introduction + every section + conclusion. The
    // claim check must see the WHOLE shipping body, so a misattribution in the INTRODUCTION or a
    // SECTION (the CBS/NY-Post AE7 bug) is caught — not silently skipped because it isn't in the tail.
    const output = {
      id: 'co', client_workspace_id: 'ws', content_class: 'factual', research_derived: true, sources: SOURCES,
      content: {
        generation_meta: {}, quality_checks: {},
        content: {
          title: 'T',
          introduction: 'INTRO: according to CBS News the mayor resigned.',
          sections: [{ heading: 'Sec', body: 'SECTION-BODY paragraph.' }],
          conclusion: 'CONCLUSION closing paragraph.',
          meta_description: '', tags: [],
        },
      },
    }
    vi.mocked(createServiceClient).mockResolvedValue(wpService(output, true))

    await wpPublish(wpReq('co'))

    expect(checkClaims).toHaveBeenCalledTimes(1)
    const passedBody = (vi.mocked(checkClaims).mock.calls[0][0] as { body: string }).body
    expect(passedBody).toContain('INTRO: according to CBS News') // the introduction is checked…
    expect(passedBody).toContain('SECTION-BODY paragraph.') // …and the sections…
    expect(passedBody).toContain('CONCLUSION closing paragraph.') // …and the conclusion
  })

  it('claim-checks a newsletter body that resolveArticleBody would have SKIPPED entirely (null → no check)', async () => {
    // A newsletter's inner keys are greeting/introduction/sections/sign_off — none in BODY_KEYS — so
    // resolveArticleBody returns null and the OLD code skipped the claim check, shipping the whole
    // newsletter unchecked. extractWordPressContent DOES assemble it, so checking `wpContent.markdown`
    // now runs the guard on the real newsletter body.
    const output = {
      id: 'co', client_workspace_id: 'ws', content_class: 'factual', research_derived: true, sources: SOURCES,
      content: {
        generation_meta: {}, quality_checks: {},
        content: {
          subject_line: 'S', preview_text: 'P', greeting: 'Hi',
          introduction: 'NEWSLETTER-INTRO per Reuters.',
          sections: [{ heading: 'H', body: 'NL-SECTION body.' }],
          cta: { text: 't', button_text: 'b' }, sign_off: 'Bye',
        },
      },
    }
    vi.mocked(createServiceClient).mockResolvedValue(wpService(output, true))

    await wpPublish(wpReq('co'))

    expect(checkClaims).toHaveBeenCalledTimes(1)
    const passedBody = (vi.mocked(checkClaims).mock.calls[0][0] as { body: string }).body
    expect(passedBody).toContain('NEWSLETTER-INTRO per Reuters.')
    expect(passedBody).toContain('NL-SECTION body.')
  })

  it('a non-text output with no publishable body is rejected (400) before the claim check', async () => {
    // extractWordPressContent returns null for a content shape carrying no blog/newsletter/linkedin
    // /body text → the route 400s "no text content" BEFORE the claim check, so checkClaims is not run.
    const output = { id: 'co', client_workspace_id: 'ws', content_class: 'factual', research_derived: true, sources: SOURCES, content: { carousel: { slides: 3 } } }
    vi.mocked(createServiceClient).mockResolvedValue(wpService(output, true))

    const res = await wpPublish(wpReq('co'))

    expect(res.status).toBe(400)
    expect(checkClaims).not.toHaveBeenCalled()
  })
})

// ── social/post (Post-for-Me aggregator: IG/TikTok/FB/YouTube) — BEHAVIORAL gate coverage ──
// The structural discovery below only greps that this route REFERENCES the gate; it cannot catch a
// regression that keeps the `applyCaptionSources(...)` call but drops the `if (sourced.blocked)
// return 422` (or ships `baseCaption` instead of `sourced.caption`). This is the ONLY route reaching
// Instagram/TikTok/Facebook/YouTube, so these drive the REAL gate on a non-delegated platform so
// that removing the enforcement fails a test instead of silently shipping uncited research.
describe('social/post aggregator route — source gate (Instagram / non-delegated platform)', () => {
  function socialReq(platform: string, contentOutputId: string, caption: string) {
    return new NextRequest('http://localhost/api/social/post', {
      method: 'POST',
      body: JSON.stringify({ contentOutputId, platform, payload: { caption } }),
    })
  }

  // The route re-derives the format/platform matrix server-side BEFORE the source gate
  // (ENG-89), reading runs.format_specs. Without a runs row that resolves to an
  // Instagram-eligible format, every request 422s on format eligibility and never reaches
  // the ENG-90 gate these tests exist to protect. Stub `runs` as a graphic::Single-page carousel
  // run (-> instagram/single_image) and `social_connections` as absent, so the route stops
  // at "not connected" only AFTER both gates have run.
  function socialService() {
    return {
      from: (table: string) => {
        const b: Record<string, unknown> = {}
        b.select = () => b
        b.eq = () => b
        b.is = () => b
        const row =
          table === 'runs'
            ? { format_specs: { format: 'graphic', spec_name: 'Single-page carousel' } }
            : null
        b.single = async () => ({ data: row, error: null })
        b.maybeSingle = async () => ({ data: row, error: null })
        return b
      },
    }
  }

  // A single generated image -> hasSingleImage -> instagram is an eligible destination.
  const IMAGE_OUTPUT = {
    id: 'co',
    run_id: 'run-1',
    content_class: 'factual',
    research_derived: true,
    generated_image_urls: ['https://cdn.example/a.png'],
  }

  it('refuses a research-derived piece with no sources (422, before createPost + claim)', async () => {
    vi.mocked(verifyContentOutputOwnership).mockResolvedValue({ ...IMAGE_OUTPUT, sources: [] } as never)
    vi.mocked(createServiceClient).mockResolvedValue(socialService() as never)

    const res = await socialPost(socialReq('instagram', 'co', 'A caption.'))

    expect(res.status).toBe(422)
    // Specifically the SOURCE refusal, not the format-eligibility 422 that now precedes it.
    await expect(res.json()).resolves.toMatchObject({ code: 'sources_required' })
    // The refusal is BEFORE any platform submission or claim.
    expect(createPost).not.toHaveBeenCalled()
    expect(tryClaimPostUpload).not.toHaveBeenCalled()
  })

  it('lets a properly-sourced research piece past the gate (not 422; stops later at the connection lookup)', async () => {
    vi.mocked(verifyContentOutputOwnership).mockResolvedValue({ ...IMAGE_OUTPUT, sources: SOURCES } as never)
    // No social_connections row → the route 400s at "not connected", AFTER the gate passed. That
    // non-422 outcome proves a properly-sourced piece is not wrongly blocked by the gate.
    vi.mocked(createServiceClient).mockResolvedValue(socialService() as never)

    const res = await socialPost(socialReq('instagram', 'co', 'A caption.'))

    expect(res.status).not.toBe(422)
    expect(createPost).not.toHaveBeenCalled() // stopped at the connection lookup; the gate had already passed
  })
})

// ── social/post — the composer's "Include sources" opt-out, and the regulated carve-out ──
// The box ships UNCHECKED, so `includeSources: false` is the common case: the operator publishes a
// caption with no citation block appended. Two things must hold, and neither is visible from
// `applyCaptionSources`' own unit tests, because the carve-out lives at THIS call site (only the
// route has a database client to ask whether the client is regulated).
//
//   1. A literal `false` actually omits the block — otherwise the checkbox is decorative.
//   2. A REGULATED client ignores it. Their publishes answer to a jurisdiction A47 does not get to
//      waive from a compose box, and an operator ticking a box is not the independent approval that
//      cleared the piece. If this carve-out is ever dropped, the failure is silent and shippable —
//      uncited regulated posts, indistinguishable from correct ones after the fact.
//
// The observable is the caption handed to `assertPublishAllowed`, which is by construction the text
// that ships (the route passes the same `captionToPublish` to the poster) and is reached before the
// claim short-circuits the request.
describe('social/post — "Include sources" opt-out (ENG-90 / operator choice)', () => {
  const WS = 'ws-regulated-or-not'

  function optOutReq(body: Record<string, unknown>) {
    return new NextRequest('http://localhost/api/social/post', {
      method: 'POST',
      body: JSON.stringify({ contentOutputId: 'co', platform: 'instagram', payload: { caption: 'A caption.' }, ...body }),
    })
  }

  // Same graphic::Single-page carousel run as above, but WITH a connected account — the opt-out is applied
  // before the connection lookup, and a 400 there would stop the request short of the observable.
  function connectedService() {
    return {
      from: (table: string) => {
        const b: Record<string, unknown> = {}
        b.select = () => b
        b.eq = () => b
        b.is = () => b
        const row =
          table === 'runs'
            ? { format_specs: { format: 'graphic', spec_name: 'Single-page carousel' } }
            : table === 'social_connections'
              ? { postforme_account_id: 'pfm-1' }
              : null
        b.single = async () => ({ data: row, error: null })
        b.maybeSingle = async () => ({ data: row, error: null })
        b.update = () => b
        return b
      },
    }
  }

  const SOURCED_OUTPUT = {
    id: 'co',
    run_id: 'run-1',
    client_workspace_id: WS,
    content_class: 'factual',
    research_derived: true,
    sources: SOURCES,
    generated_image_urls: ['https://cdn.example/a.png'],
  }

  /** The caption the route committed to publishing, as handed to the compliance pre-screen. */
  function shippedCaption() {
    return String(vi.mocked(assertPublishAllowed).mock.calls[0]?.[3] ?? '')
  }

  beforeEach(() => {
    vi.mocked(verifyContentOutputOwnership).mockResolvedValue(SOURCED_OUTPUT as never)
    vi.mocked(createServiceClient).mockResolvedValue(connectedService() as never)
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      workspaceId: WS,
      workspace: { onboarding_status: 'onboarded' },
    } as never)
    vi.mocked(isRegulatedWorkspace).mockResolvedValue(false as never)
  })

  it('omits the sources block when the operator leaves the box unchecked', async () => {
    await socialPost(optOutReq({ includeSources: false }))

    expect(assertPublishAllowed).toHaveBeenCalledTimes(1)
    expect(shippedCaption()).toBe('A caption.')
    expect(shippedCaption()).not.toContain('reuters.com')
    // The claim double returns false, so the request stops at 409 and nothing is submitted.
    expect(createPost).not.toHaveBeenCalled()
  })

  it('ships the sources ANYWAY for a regulated client, whatever the box says', async () => {
    vi.mocked(isRegulatedWorkspace).mockResolvedValue(true as never)

    await socialPost(optOutReq({ includeSources: false }))

    expect(assertPublishAllowed).toHaveBeenCalledTimes(1)
    expect(shippedCaption()).toContain('Sources:')
    expect(shippedCaption()).toContain('reuters.com')
  })

  it('appends the sources when the caller never mentions the flag (unchanged API behavior)', async () => {
    await socialPost(optOutReq({}))

    expect(assertPublishAllowed).toHaveBeenCalledTimes(1)
    expect(shippedCaption()).toContain('reuters.com')
  })

  it('does NOT let the opt-out unblock a piece the gate refuses (factual_unverified stays 422)', async () => {
    // The opt-out changes what the caption SAYS. It must never turn unpublishable content into
    // publishable content — the tempting, wrong implementation is an early return above the gate.
    vi.mocked(verifyContentOutputOwnership).mockResolvedValue({
      ...SOURCED_OUTPUT,
      content_class: 'factual_unverified',
    } as never)

    const res = await socialPost(optOutReq({ includeSources: false }))

    expect(res.status).toBe(422)
    expect(assertPublishAllowed).not.toHaveBeenCalled()
    expect(createPost).not.toHaveBeenCalled()
  })
})

// ── content-feed/[id]/publish (8th surface): internal dry-run publish that flips review_status ──
// Not a platform-submitting route (so it sits outside the structural discovery set below), but it
// writes review_status='published'. A factual_unverified / post-migration-NULL piece must be refused
// here too, BEFORE that write. The gate (sourcesGateReason) is REAL; the write is observable via the
// mock so a regression that drops the gate fails a test instead of silently recording a false publish.
describe('content-feed/[id]/publish — source gate (internal publish)', () => {
  function cfService(output: Record<string, unknown> | null) {
    const updateEq = vi.fn(async () => ({ data: null, error: null }))
    const from = () => {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.single = async () => ({ data: output, error: output ? null : { message: 'no rows' } })
      b.update = () => ({ eq: updateEq })
      return b
    }
    return { svc: { from } as never, updateEq }
  }

  const cfReq = () => new NextRequest('http://localhost/api/content-feed/co/publish', {
    method: 'POST',
    body: JSON.stringify({ confirm_internal_only: true }),
  })
  const params = { params: Promise.resolve({ id: 'co' }) }

  beforeEach(() => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true, workspaceId: 'ws', workspace: { onboarding_status: 'onboarded' },
    } as never)
  })

  it('refuses a factual_unverified piece BEFORE the review_status write (422)', async () => {
    const { svc, updateEq } = cfService({
      id: 'co', review_status: 'approved', client_workspace_id: 'ws',
      content_class: 'factual_unverified', research_derived: true, sources: SOURCES, created_at: '2026-08-01T00:00:00Z',
    })
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await contentFeedPublish(cfReq(), params)

    expect(res.status).toBe(422)
    await expect(res.json()).resolves.toMatchObject({ code: 'sources_required' })
    expect(updateEq).not.toHaveBeenCalled() // no review_status write happened
  })

  it('refuses a post-migration NULL-class row (AE13) BEFORE the write', async () => {
    const { svc, updateEq } = cfService({
      id: 'co', review_status: 'approved', client_workspace_id: 'ws',
      content_class: null, research_derived: false, sources: SOURCES, created_at: '2026-08-01T00:00:00Z',
    })
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await contentFeedPublish(cfReq(), params)

    expect(res.status).toBe(422)
    expect(updateEq).not.toHaveBeenCalled()
  })

  it('lets a creative piece through to the internal publish (200, write happens)', async () => {
    const { svc, updateEq } = cfService({
      id: 'co', review_status: 'approved', client_workspace_id: 'ws',
      content_class: 'creative', research_derived: false, sources: [],
    })
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await contentFeedPublish(cfReq(), params)

    expect(res.status).toBe(200)
    expect(updateEq).toHaveBeenCalledTimes(1)
  })

  it('refuses a factual BODY that fails the claim check BEFORE the review_status write (422) — AE7', async () => {
    // Source gate passes (factual + real sources); the shipping body over-claims → checkClaims !ok.
    // The review_status='published' write must NOT happen. `content` is a wrapper string so
    // resolveArticleBody resolves a real body (a bare-null content would skip the check).
    vi.mocked(checkClaims).mockResolvedValueOnce({ ok: false, reason: 'unsupported claim' })
    const { svc, updateEq } = cfService({
      id: 'co', review_status: 'approved', client_workspace_id: 'ws',
      content_class: 'factual', research_derived: true, sources: SOURCES, content: 'The report credited CBS News.',
    })
    vi.mocked(createServiceClient).mockResolvedValue(svc)

    const res = await contentFeedPublish(cfReq(), params)

    expect(res.status).toBe(422)
    await expect(res.json()).resolves.toMatchObject({ code: 'claim_check_failed' })
    expect(updateEq).not.toHaveBeenCalled()
  })
})

// ── Structural discovery: no platform-submitting route may skip the gate ──
describe('publish-surface coverage — no platform-reaching route bypasses the source gate', () => {
  const API_ROOT = path.join(process.cwd(), 'src', 'app', 'api')

  // A route "reaches a platform" when it submits content through one of these clients/endpoints.
  // Auth/callback/webhook/disconnect/status-poll routes touch platform hosts but never post content,
  // so they are deliberately not matched.
  const PLATFORM_SUBMIT_MARKERS: Array<{ label: string; re: RegExp }> = [
    { label: 'X tweet create', re: /api\.(twitter|x)\.com\/2\/tweets/ },
    { label: 'LinkedIn post create', re: /rest\/posts|\/ugcPosts/ },
    { label: 'WordPress publish', re: /publishToWordPress\s*\(/ },
    { label: 'Post-for-Me create', re: /\bcreatePost\s*\(/ },
    // Future DIRECT-integration submission endpoints. These match NO route today (verified), so they
    // add no false positives — but the day a direct Instagram Graph / TikTok / Threads publish route
    // is added, discovery matches it and the gate assertion below forces it to wire the source gate,
    // instead of silently escaping the (formerly Post-for-Me-only) marker set.
    { label: 'Instagram Graph publish', re: /\/media_publish\b/ },
    { label: 'TikTok content publish', re: /open\.tiktokapis\.com\/v2\/post/ },
    { label: 'Threads publish', re: /graph\.threads\.net\/[^"'`]*\/threads_publish/ },
  ]
  // The gate is present when the route pulls in the publish-sources helpers.
  const GATE_MARKER = /@\/lib\/content\/publish-sources|applyCaptionSources|sourcesGateReason/

  function walkRoutes(dir: string): string[] {
    const out: string[] = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) out.push(...walkRoutes(full))
      else if (entry.name === 'route.ts' || entry.name === 'route.tsx') out.push(full)
    }
    return out
  }

  // ENG-536 — a submitter no longer has to be a route. `/api/social/post` handed its whole gate
  // stack, its connection lookup and its `createPost` call to `publishContentOutputHeadless`, so
  // that the ENG-529 daily-routine cron can run the identical stack without a browser session.
  // Scanning only `src/app/api/**` after that move would have quietly dropped a submitting surface
  // from discovery — the gate assertions below would still pass, over a set that no longer contains
  // the file that talks to Post for Me. So the scan covers the LIBRARY submitters too, and the
  // expected list names them by their repo-relative path.
  const LIBRARY_SUBMITTERS = [path.join(process.cwd(), 'src', 'lib', 'social', 'publish-headless.ts')]

  const candidateFiles = [...walkRoutes(API_ROOT), ...LIBRARY_SUBMITTERS]
  const platformRoutes = candidateFiles.filter((f) => {
    const src = fs.readFileSync(f, 'utf8')
    return PLATFORM_SUBMIT_MARKERS.some((m) => m.re.test(src))
  })

  /** Route files stay named relative to the API root; library files, relative to the repo. */
  function label(file: string): string {
    return file.startsWith(API_ROOT)
      ? path.relative(API_ROOT, file).replace(/\\/g, '/')
      : path.relative(process.cwd(), file).replace(/\\/g, '/')
  }

  it('discovers the known platform-submitting surfaces (guards against the discovery silently matching nothing)', () => {
    const rel = platformRoutes.map(label).sort()
    expect(rel).toEqual(
      [
        'linkedin/post-image/route.ts',
        'linkedin/post-multi-image/route.ts',
        'linkedin/post-text/route.ts',
        'src/lib/social/publish-headless.ts',
        'social/wordpress/publish/route.ts',
        'x/post/route.ts',
      ].sort(),
    )
  })

  it('every platform-submitting route references the source gate', () => {
    const offenders = platformRoutes.filter((f) => !GATE_MARKER.test(fs.readFileSync(f, 'utf8')))
    expect(offenders.map(label)).toEqual([])
  })

  // The editorial approval gate has the same "one unguarded surface defeats it"
  // property as the source gate: the run publisher is normally the workspace
  // owner, so an operator refused on one route can simply use another.
  //
  // This is a BACKSTOP for discovery only — the binding proof that each route
  // actually refuses an unapproved piece lives in approval-gate-wiring.test.ts,
  // which drives every handler with a rejected piece and asserts a 400. The
  // marker's job here is to fail loudly when a NEW submitting route appears
  // without the gate.
  //
  // It must match the CALL and its OWN enforcement, not the import: plain
  // `/blockedByApprovalGate/` is satisfied by the import line, and a bare
  // `.blocked` within N chars is satisfied by the unrelated `sourced.blocked`
  // every caption route already has in scope. Backreference the bound variable.
  const APPROVAL_GATE_MARKER =
    /const\s+(\w+)\s*=\s*await\s+blockedByApprovalGate\s*\([\s\S]{0,400}?if\s*\(\s*\1\.blocked\s*\)/

  it('every platform-submitting route wires the editorial approval gate', () => {
    const offenders = platformRoutes.filter((f) => !APPROVAL_GATE_MARKER.test(fs.readFileSync(f, 'utf8')))
    expect(offenders.map(label)).toEqual([])
  })

  // ENG-635 — a cancelled plan item must not stay publishable through an unguarded surface.
  // Same backreference shape as the approval gate: the import alone is not enough.
  const CANCELLED_PLAN_MARKER =
    /const\s+(\w+)\s*=\s*await\s+blockedByCancelledPlanItem\s*\([\s\S]{0,200}?if\s*\(\s*\1\s*\)/

  it('every platform-submitting route and the content-feed dry-run refuse a cancelled plan stamp', () => {
    const dryRun = path.join(process.cwd(), 'src/app/api/content-feed/[id]/publish/route.ts')
    const offenders = [...platformRoutes, dryRun].filter(
      (f) => !CANCELLED_PLAN_MARKER.test(fs.readFileSync(f, 'utf8')),
    )
    expect(offenders.map(label)).toEqual([])
  })
})

// ── Structural discovery: every BODY-publish surface must run the publish-time claim check (U8) ──
// Distinct from the source gate above (which every platform-submitting route needs): the claim check
// (checkClaims — AE7 wrong-outlet / over-claim) applies to surfaces that ship the ARTICLE BODY. The
// caption-only routes (social/post, x, linkedin) ship a short caption, not the body, and are correctly
// OUT of scope. This asserts the three body-publish surfaces each reference checkClaims, so a body
// surface that skips it fails here instead of shipping an unchecked body.
describe('body-publish coverage — every article-body surface runs the claim check (U8 / AE7)', () => {
  const REPO_ROOT = process.cwd()
  const BODY_PUBLISH_SURFACES = [
    'src/app/api/social/wordpress/publish/route.ts',
    'src/app/api/content-feed/[id]/publish/route.ts',
    'src/lib/agent/agent-tools.ts', // executePublishContent
  ]
  const CLAIM_CHECK_MARKER = /@\/lib\/content\/claim-check|\bcheckClaims\s*\(/

  it('the three body-publish surfaces each reference checkClaims', () => {
    const offenders = BODY_PUBLISH_SURFACES.filter(
      (rel) => !CLAIM_CHECK_MARKER.test(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8')),
    )
    expect(offenders).toEqual([])
  })
})

/**
 * ENG-172 — the sixth publish surface finally calls the compliance chokepoint.
 *
 * Until 2026-08-09 this route passed `async () => false` as the regulated lookup and never called
 * `assertPublishAllowed`. That was documented in the route as "refusing regulated clients", which is
 * not what it did: `blockedByApprovalGate` checks `review_status` FIRST and unconditionally, so an
 * editorially-approved regulated piece shipped the full article body to a client's live site with no
 * compliance approval, no separation of duties, no artifact-hash binding and no disclaimer scan.
 *
 * Nothing was exposed only because no regulated workspace had a WordPress connection.
 */
describe('WordPress publish route — compliance chokepoint (ENG-172)', () => {
  const APPROVED = {
    id: 'co',
    client_workspace_id: 'ws',
    content_class: 'creative', // keeps checkClaims a no-op; the chokepoint is what is under test
    research_derived: false,
    sources: SOURCES,
    review_status: 'approved',
    content: { generation_meta: {}, quality_checks: {}, content: { title: 'T', body: 'Body text.' } },
  }

  beforeEach(() => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true, workspaceId: 'ws', workspace: { onboarding_status: 'onboarded' },
    } as never)
    vi.mocked(getWordPressCredentials).mockResolvedValue(WP_CREDS as never)
    vi.mocked(publishToWordPress).mockResolvedValue({
      mode: 'rest', status: 'draft', wordpressPostId: 1, wordpressLink: 'http://s/p', featuredMediaId: null,
    } as never)
  })

  it('CALLS assertPublishAllowed — deleting the call fails here', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(wpService(APPROVED, true))
    await wpPublish(wpReq('co'))
    expect(assertPublishAllowed).toHaveBeenCalledTimes(1)
  })

  it('screens the text that SHIPS (footnote included), not the text the claim check judges', async () => {
    // The two differ by the appended source list, and deliberately: the claim check must not judge a
    // citation block derived from the sources it judges against, while a disclaimer or
    // prohibited-phrase screen must see everything the reader sees.
    const researched = { ...APPROVED, research_derived: true }
    vi.mocked(createServiceClient).mockResolvedValue(wpService(researched, true))

    await wpPublish(wpReq('co'))

    const screened = vi.mocked(assertPublishAllowed).mock.calls[0][3] as string
    expect(screened).toContain('Body text.')
    expect(screened).toContain('reuters.com') // the footnote the claim check never sees
  })

  it('calls beginPublishing ONLY when the piece is regulated', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(wpService(APPROVED, true))
    vi.mocked(assertPublishAllowed).mockResolvedValue({ regulated: false } as never)
    await wpPublish(wpReq('co'))
    expect(beginPublishing).not.toHaveBeenCalled()

    vi.mocked(assertPublishAllowed).mockResolvedValue({ regulated: true } as never)
    await wpPublish(wpReq('co'))
    expect(beginPublishing).toHaveBeenCalledTimes(1)
  })

  it('a compliance refusal maps to HTTP and never publishes', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(wpService(APPROVED, true))
    const { PublishBlockedError } = await import('@/lib/compliance/publish-guard')
    vi.mocked(assertPublishAllowed).mockRejectedValue(
      new PublishBlockedError('not_approved', 'an independent approval is required before publishing'),
    )

    const res = await wpPublish(wpReq('co'))

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(publishToWordPress).not.toHaveBeenCalled()
  })

  // The divergence check (approval gate exempted as regulated, compliance guard says not regulated)
  // CANNOT be tested here: this file stubs `blockedByApprovalGate` permanently open by whole-module
  // factory mock, so `exemptedAsRegulated` is always false and the branch is unreachable by
  // construction. It lives in `approval-gate-wiring.test.ts`, where the gate is the real
  // implementation — the reason those two files exist separately.

  it('ORDER: a claim-check refusal is returned BEFORE beginPublishing can strand the piece', async () => {
    // This is the one place this route deliberately departs from ENG-172's written scope, which said
    // "approval gate → compliance chokepoint → claim". `beginPublishing` moves a piece into the
    // `publishing` state with no automatic exit, and the claim check refuses ~46% of live articles —
    // so that order would strand a regulated piece on every claim-check block.
    // `content-feed/[id]/publish`, the only other surface with both gates, orders it the same way.
    const factual = { ...APPROVED, content_class: 'factual', research_derived: true }
    vi.mocked(createServiceClient).mockResolvedValue(wpService(factual, true))
    vi.mocked(checkClaims).mockResolvedValue({ ok: false, reason: 'nope', overridable: true } as never)
    // REGULATED, and that is what makes this test non-vacuous. `beginPublishing` only fires for a
    // regulated piece, so with the default `{ regulated: false }` this assertion held whatever the
    // order was — mutation-testing caught it passing against a build with the chokepoint moved ABOVE
    // the claim check, which is the exact defect it exists to forbid.
    vi.mocked(assertPublishAllowed).mockResolvedValue({ regulated: true } as never)

    const res = await wpPublish(wpReq('co'))

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(beginPublishing).not.toHaveBeenCalled() // nothing was moved into `publishing`
    expect(publishToWordPress).not.toHaveBeenCalled()
  })
})
