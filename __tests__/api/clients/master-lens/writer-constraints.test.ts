/**
 * Route-boundary tests for
 * `POST /api/clients/[workspaceId]/master-lens/[lensId]/writer-constraints` (U3 · R1, R2).
 *
 * Helper behaviour lives in `__tests__/lib/clients/lens-writer-constraints.test.ts`, its scoping is
 * proved against a real Postgres in `__tests__/integration/lens-writer-constraints.test.ts`, and the
 * database guard in `__tests__/integration/lens-definitive-guard.test.ts`. What is covered HERE is
 * the contract only this boundary owns: the documented status codes, the plausibility bands, and —
 * most importantly — that every attribution field is derived server-side and that a caller supplying
 * those fields in the body cannot influence what is written.
 *
 * Every refusal asserts that NO WRITE OCCURRED, not merely that the status was non-200. A route that
 * wrote first and then returned 400 would satisfy the weaker assertion completely.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/workspace/staff-workspace-client')
  >('@/lib/workspace/staff-workspace-client')
  return { ...actual, createStaffWorkspaceSession: vi.fn() }
})
vi.mock('@/lib/clients/lens-writer-constraints', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/clients/lens-writer-constraints')
  >('@/lib/clients/lens-writer-constraints')
  // Only the WRITE is mocked. `validateWriterConstraintValues` stays real, so the band assertions
  // below exercise the shipped validator against the shipped bounds rather than a copy of them.
  return { ...actual, recordConfirmedConstraints: vi.fn() }
})

import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { recordConfirmedConstraints } from '@/lib/clients/lens-writer-constraints'
import {
  PLAUSIBLE_ARTICLE_WORDS,
  PLAUSIBLE_PARAGRAPH_SENTENCES,
  PLAUSIBLE_SENTENCE_WORDS,
} from '@/lib/lens/writer-constraints'
import { POST } from '@/app/api/clients/[workspaceId]/master-lens/[lensId]/writer-constraints/route'

const STAFF = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WS = '11111111-1111-1111-1111-111111111111'
const LENS = '33333333-3333-3333-3333-333333333333'
const VERSION = '44444444-4444-4444-4444-444444444444'

const getUser = vi.fn()

const STORED = {
  versionId: VERSION,
  versionNumber: 2,
  maxSentenceWords: 18,
  maxParagraphSentences: 3,
  maxParagraphWords: 45,
  forbidBodyQuestions: true,
  forbidBodyExclamations: false,
  openingSummaryEnabled: true,
  openingSummaryBulletCount: 3,
  openingSummaryMaxWordsPerBullet: 35,
  researchPosture: 'evergreen',
  confirmedAt: '2026-08-07T00:00:00Z',
  confirmedByName: 'Andre',
}

/** A session client whose only job here is the `publishers` display-name lookup. */
function makeSessionClient(publisher: Record<string, unknown> | null) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: () => Promise.resolve({ data: publisher, error: null }) }),
      }),
    }),
  }
}

function post(body: unknown) {
  return POST(
    new NextRequest('http://localhost/api/clients/x/master-lens/y/writer-constraints', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ workspaceId: WS, lensId: LENS }) },
  )
}

const VALID = {
  version_id: VERSION,
  max_sentence_words: 18,
  max_paragraph_sentences: 3,
  max_paragraph_words: 45,
  forbid_body_questions: true,
  forbid_body_exclamations: false,
  opening_summary_enabled: true,
  opening_summary_bullet_count: 3,
  opening_summary_max_words_per_bullet: 35,
  research_posture: 'evergreen',
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    client: makeSessionClient({ display_name: 'Andre', name: 'andre' }),
    workspace: { id: WS },
  } as never)
  vi.mocked(createServiceClient).mockResolvedValue({} as never)
  vi.mocked(recordConfirmedConstraints).mockResolvedValue({
    status: 'ok',
    constraints: STORED,
  } as never)
})

describe('auth and staff gating', () => {
  it('401 when there is no signed-in user, and writes nothing', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const res = await post(VALID)
    expect(res.status).toBe(401)
    expect(recordConfirmedConstraints).not.toHaveBeenCalled()
  })

  it('403 when the caller is not staff, and writes nothing', async () => {
    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: false,
      reason: 'not_staff',
    } as never)
    const res = await post(VALID)
    expect(res.status).toBe(403)
    expect(recordConfirmedConstraints).not.toHaveBeenCalled()
  })

  it('403 when the workspace does not exist, and writes nothing', async () => {
    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: false,
      reason: 'workspace_not_found',
    } as never)
    const res = await post(VALID)
    expect(res.status).toBe(403)
    expect(recordConfirmedConstraints).not.toHaveBeenCalled()
  })
})

describe('body validation', () => {
  it('400 on an unparseable body, and writes nothing', async () => {
    const res = await post('not json')
    expect(res.status).toBe(400)
    expect(recordConfirmedConstraints).not.toHaveBeenCalled()
  })

  it('400 when version_id is missing or not a string', async () => {
    const { version_id: _omitted, ...withoutVersion } = VALID
    expect((await post(withoutVersion)).status).toBe(400)
    expect((await post({ ...VALID, version_id: 42 })).status).toBe(400)
    expect(recordConfirmedConstraints).not.toHaveBeenCalled()
  })

  it.each([
    ['the literal null', 'null'],
    ['a bare array', '[]'],
    ['a bare string', '"hello"'],
  ])('400 on a body that is %s, and writes nothing', async (_label, raw) => {
    // These are all VALID JSON, so `request.json()` RESOLVES and the `.catch` never fires — only
    // unparseable text reaches it. The type assertion is erased at runtime, so the next property
    // access on `null` threw a TypeError and Next mapped it to a 500: an input error reported as a
    // server fault, on a route whose contract documents 400.
    const res = await post(raw)
    expect(res.status).toBe(400)
    // The MESSAGE, not just the status. For an array or a bare string, `body.version_id` is
    // `undefined` either way, so the downstream version_id check returns 400 on its own — meaning a
    // status-only assertion stayed green with the object-ness guard deleted. Naming the error is
    // what makes each case exercise the guard it is here for.
    expect(await res.json()).toEqual({ error: 'Body must be a JSON object' })
    expect(recordConfirmedConstraints).not.toHaveBeenCalled()
  })

  it('400 on a lensId PATH segment that is not a uuid, and writes nothing', async () => {
    // The path param had no shape check while the body's did, so a malformed URL reached PostgREST
    // inside the lens lookup and came back a 500. Nothing caught its absence until this test: the
    // check could be deleted and the whole suite stayed green.
    const res = await POST(
      new NextRequest('http://localhost/api/clients/x/master-lens/y/writer-constraints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(VALID),
      }),
      { params: Promise.resolve({ workspaceId: WS, lensId: 'not-a-uuid' }) },
    )

    expect(res.status).toBe(400)
    expect(recordConfirmedConstraints).not.toHaveBeenCalled()
  })

  it('400 on a version_id that is not a uuid, rather than a 500 from the database', async () => {
    // A non-uuid reaches PostgREST, raises 22P02, and comes back through the helper's throw as a
    // 500 — which sends an operator looking for an outage that is not there.
    const res = await post({ ...VALID, version_id: 'not-a-uuid' })
    expect(res.status).toBe(400)
    expect(recordConfirmedConstraints).not.toHaveBeenCalled()
  })

  it.each([
    ['max_sentence_words', 'max_sentence_words'],
    ['max_paragraph_sentences', 'max_paragraph_sentences'],
    ['max_paragraph_words', 'max_paragraph_words'],
    ['forbid_body_questions', 'forbid_body_questions'],
    ['forbid_body_exclamations', 'forbid_body_exclamations'],
    ['opening_summary_enabled', 'opening_summary_enabled'],
    ['opening_summary_bullet_count', 'opening_summary_bullet_count'],
    ['opening_summary_max_words_per_bullet', 'opening_summary_max_words_per_bullet'],
    ['research_posture', 'research_posture'],
  ])('400 when %s is missing, and writes nothing', async (_label, key) => {
    // A partial confirmation must not be storable: the resolver requires all four, so a row missing
    // one reads as unconfirmed forever while the operator is told it saved.
    const body: Record<string, unknown> = { ...VALID }
    delete body[key]
    const res = await post(body)
    expect(res.status).toBe(400)
    expect(recordConfirmedConstraints).not.toHaveBeenCalled()
  })

  it.each([
    ['below the sentence band', { max_sentence_words: PLAUSIBLE_SENTENCE_WORDS.min - 1 }],
    ['above the sentence band', { max_sentence_words: PLAUSIBLE_SENTENCE_WORDS.max + 1 }],
    [
      'below the paragraph band',
      { max_paragraph_sentences: PLAUSIBLE_PARAGRAPH_SENTENCES.min - 1 },
    ],
    [
      'above the paragraph band',
      { max_paragraph_sentences: PLAUSIBLE_PARAGRAPH_SENTENCES.max + 1 },
    ],
  ])('400 %s, naming the bound, and writes nothing', async (_label, override) => {
    const res = await post({ ...VALID, ...override })
    expect(res.status).toBe(400)
    // Refused, not clamped: storing an out-of-band number would put a value in front of the writer
    // that neither the client nor the operator chose.
    expect(recordConfirmedConstraints).not.toHaveBeenCalled()
    const body = (await res.json()) as { error?: string }
    expect(body.error).toMatch(/between \d+ and \d+/)
  })

  it('400 on a value that is a numeric string rather than a number', async () => {
    const res = await post({ ...VALID, max_sentence_words: '18' })
    expect(res.status).toBe(400)
    expect(recordConfirmedConstraints).not.toHaveBeenCalled()
  })

  it('400 on an unsupported research posture, and writes nothing', async () => {
    const res = await post({ ...VALID, research_posture: 'breaking_news' })
    expect(res.status).toBe(400)
    expect(recordConfirmedConstraints).not.toHaveBeenCalled()
    expect(await res.json()).toEqual({ error: 'researchPosture must be evergreen or current_news' })
  })

  it('accepts the exact band edges', async () => {
    const res = await post({
      ...VALID,
      max_sentence_words: PLAUSIBLE_SENTENCE_WORDS.min,
      max_paragraph_sentences: PLAUSIBLE_PARAGRAPH_SENTENCES.max,
    })
    expect(res.status).toBe(200)
  })
})

/**
 * ENG-317 U4 — the `target_article_words` branch, which shipped with zero coverage.
 *
 * The distinction worth a test more than any other here is ABSENT vs `null`. They are two different
 * instructions to the same column: absent leaves the stored value alone, null clears it. Collapsing
 * them would make every ordinary confirmation — someone ticking the voice rules and never touching
 * length — silently wipe a target seeded from the client's own onboarding samples, on all 9 live
 * workspaces, with a green suite.
 */
describe('body validation — the article-length target', () => {
  const targetArg = () =>
    (vi.mocked(recordConfirmedConstraints).mock.calls[0][1] as { targetArticleWords?: unknown })
      .targetArticleWords

  it('leaves the column ALONE when the field is absent — a plain confirm never wipes a seed', async () => {
    const res = await post(VALID)

    expect(res.status).toBe(200)
    // `undefined`, not `null`. The helper's update spreads nothing for undefined, so the column is
    // not named in the patch at all — which is the only shape that leaves a stored value standing.
    expect(targetArg()).toBeUndefined()
  })

  it('clears the column on an explicit null — "this publication states no length" is an answer', async () => {
    const res = await post({ ...VALID, target_article_words: null })

    expect(res.status).toBe(200)
    expect(targetArg()).toBeNull()
  })

  it('writes an in-bounds integer', async () => {
    const res = await post({ ...VALID, target_article_words: 250 })

    expect(res.status).toBe(200)
    expect(targetArg()).toBe(250)
  })

  it('accepts the exact plausibility edges', async () => {
    for (const edge of [PLAUSIBLE_ARTICLE_WORDS.min, PLAUSIBLE_ARTICLE_WORDS.max]) {
      vi.mocked(recordConfirmedConstraints).mockClear()
      const res = await post({ ...VALID, target_article_words: edge })
      expect(res.status, String(edge)).toBe(200)
      expect(targetArg()).toBe(edge)
    }
  })

  it.each([
    ['below the band', PLAUSIBLE_ARTICLE_WORDS.min - 1],
    ['above the band', PLAUSIBLE_ARTICLE_WORDS.max + 1],
    ['fractional', 250.5],
    ['a numeric string', '250'],
    ['a boolean', true],
  ])('400 on %s, naming the constraint, and writes nothing', async (_label, value) => {
    const res = await post({ ...VALID, target_article_words: value })

    expect(res.status).toBe(400)
    // Refused, not clamped or coerced — a clamped target is a number nobody chose reaching a prompt.
    expect(recordConfirmedConstraints).not.toHaveBeenCalled()
    const body = (await res.json()) as { error?: string }
    expect(body.error).toMatch(
      new RegExp(`target_article_words .*${PLAUSIBLE_ARTICLE_WORDS.min}.*${PLAUSIBLE_ARTICLE_WORDS.max}`),
    )
  })
})

describe('attribution is server-derived', () => {
  it('ignores confirmation fields supplied in the request body', async () => {
    // An operator must not be able to backdate a confirmation or attribute it to somebody else.
    await post({
      ...VALID,
      writer_constraints_confirmed_at: '1999-01-01T00:00:00Z',
      writer_constraints_confirmed_by: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      confirmed_by_name: 'Someone Else',
    })

    const args = vi.mocked(recordConfirmedConstraints).mock.calls[0][1]
    expect(args.confirmedByUserId).toBe(STAFF)
    expect(args.confirmedByName).toBe('Andre')
    expect(JSON.stringify(args)).not.toContain('1999-01-01')
    expect(JSON.stringify(args)).not.toContain('Someone Else')
  })

  it('passes exactly the confirmed values through, and nothing else', async () => {
    // The card posts four values and nothing derived client-side. A body carrying extra keys must
    // not smuggle them into the write.
    await post({ ...VALID, derived_fields: ['max_sentence_words'], provenance: 'confirmed' })

    const args = vi.mocked(recordConfirmedConstraints).mock.calls[0][1]
    expect(args.values).toEqual({
      maxSentenceWords: 18,
      maxParagraphSentences: 3,
      maxParagraphWords: 45,
      forbidBodyQuestions: true,
      forbidBodyExclamations: false,
      openingSummaryEnabled: true,
      openingSummaryBulletCount: 3,
      openingSummaryMaxWordsPerBullet: 35,
      researchPosture: 'evergreen',
      // §15 U9 — an untouched band posts as null on both bounds. The route must pass that through
      // rather than dropping the keys, or a confirmation could never CLEAR a band.
      articleMinWords: null,
      articleMaxWords: null,
    })
    expect(JSON.stringify(args)).not.toContain('derived_fields')
    expect(JSON.stringify(args)).not.toContain('provenance')
  })

  it('passes the workspace and lens from the URL, never from the body', async () => {
    await post({ ...VALID, workspaceId: 'attacker-ws', lensId: 'attacker-lens' })
    const args = vi.mocked(recordConfirmedConstraints).mock.calls[0][1]
    expect(args.workspaceId).toBe(WS)
    expect(args.lensId).toBe(LENS)
  })

  it('falls back through display_name -> name -> null for the confirmer', async () => {
    for (const [publisher, expected] of [
      [{ display_name: 'Andre', name: 'andre' }, 'Andre'],
      [{ display_name: null, name: 'andre' }, 'andre'],
      [null, null],
    ] as const) {
      vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
        ok: true,
        client: makeSessionClient(publisher as Record<string, unknown> | null),
        workspace: { id: WS },
      } as never)
      await post(VALID)
      const args = vi.mocked(recordConfirmedConstraints).mock.calls.at(-1)![1]
      expect(args.confirmedByName).toBe(expected)
    }
  })
})

describe('helper status mapping', () => {
  it('403 with a code for a lens that is not this workspace’s master lens', async () => {
    vi.mocked(recordConfirmedConstraints).mockResolvedValue({
      status: 'lens_workspace_mismatch',
    } as never)
    const res = await post(VALID)
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'lens_workspace_mismatch' })
  })

  it('404 when the version is not on that lens', async () => {
    vi.mocked(recordConfirmedConstraints).mockResolvedValue({ status: 'not_found' } as never)
    const res = await post(VALID)
    expect(res.status).toBe(404)
  })

  it('200 returns the values as PERSISTED, not as submitted', async () => {
    // The helper reads its result back off the row it wrote. Echoing the request body here would
    // tell the operator their confirmation landed whatever the database did with it.
    vi.mocked(recordConfirmedConstraints).mockResolvedValue({
      status: 'ok',
      constraints: { ...STORED, maxSentenceWords: 18 },
    } as never)
    const res = await post({ ...VALID, max_sentence_words: 19 })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ constraints: { ...STORED, maxSentenceWords: 18 } })
  })
})
