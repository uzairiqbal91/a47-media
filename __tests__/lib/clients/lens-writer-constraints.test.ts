/**
 * Behavioural tests for the confirmed writer-constraints helpers (U2 · R1, R4, R6).
 *
 * ─── The split with the integration suite ───
 *
 * The write's SCOPING — lens-belongs-to-workspace, then `lens_id` + `lens_type` re-pinned on the
 * UPDATE — is the only control on the service-role path (KTD3), so it is exercised against a real
 * Postgres in `__tests__/integration/lens-writer-constraints.test.ts`, where the predicates hit real
 * rows. What is covered HERE is what a database cannot answer: the three-way read discriminant, the
 * resolver's two outcomes, the plausibility bands, and the structural bind between the write's
 * columns and the read's.
 *
 * The mock records every filter each query applies, because the filters ARE the control — asserting
 * only the returned status would pass for a helper that scoped nothing.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  COLUMNS_NOT_WRITTEN_BY_CONFIRMATION,
  confirmingWouldArmArticleBand,
  confirmingWouldArmRequirements,
  constraintsAreConfirmed,
  WRITER_CONSTRAINT_COLUMNS,
  WRITER_CONSTRAINT_SELECT,
  buildConfirmationPatch,
  loadConfirmedConstraints,
  prefillFromExtraction,
  recordConfirmedConstraints,
  resolveWriterConstraints,
  validateWriterConstraintValues,
  type WriterConstraintValues,
} from '@/lib/clients/lens-writer-constraints'
import {
  HOUSE_DEFAULTS,
  PLAUSIBLE_PARAGRAPH_SENTENCES,
  PLAUSIBLE_SENTENCE_WORDS,
  deriveConstraintsFromLens,
} from '@/lib/lens/writer-constraints'

const WS = '11111111-1111-1111-1111-111111111111'
const LENS = '33333333-3333-3333-3333-333333333333'
const VERSION = '44444444-4444-4444-4444-444444444444'
const OTHER_VERSION = '55555555-5555-5555-5555-555555555555'
const STAFF = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

type Result = { data: unknown; error: { message: string } | null }
interface Recorded {
  table: string
  op: 'select' | 'update'
  select: string | null
  eqs: Array<[string, unknown]>
  is: Array<[string, unknown]>
  payload: Record<string, unknown> | null
}

/** A chainable Supabase double that RECORDS every filter and returns a queued result per table hit. */
function makeClient(queue: Result[]): { client: SupabaseClient; calls: Recorded[] } {
  const calls: Recorded[] = []
  let i = 0

  const client = {
    from(table: string) {
      const rec: Recorded = { table, op: 'select', select: null, eqs: [], is: [], payload: null }
      calls.push(rec)
      const result = queue[i++] ?? { data: null, error: null }

      const builder: Record<string, unknown> = {
        select: (cols?: string) => {
          rec.select = cols ?? null
          return builder
        },
        update: (payload: Record<string, unknown>) => {
          rec.op = 'update'
          rec.payload = payload
          return builder
        },
        eq: (col: string, val: unknown) => {
          rec.eqs.push([col, val])
          return builder
        },
        // RECORDED, not swallowed. This was `() => builder`, so `.is('archived_at', null)` — the
        // filter that stops an ARCHIVED lens being confirmed against — left no trace, and deleting
        // it from the source kept every test green. A mock that silently accepts a call cannot
        // witness its absence.
        is: (col: string, val: unknown) => {
          rec.is.push([col, val])
          return builder
        },
        maybeSingle: () => Promise.resolve(result),
        then: (resolve: (r: Result) => unknown) => Promise.resolve(result).then(resolve),
      }
      return builder
    },
  } as unknown as SupabaseClient

  return { client, calls }
}

/** A `lenses` row that passes the workspace/type check. */
const LENS_OK: Result = {
  data: { id: LENS, client_workspace_id: WS, lens_type: 'master' },
  error: null,
}

const VALUES: WriterConstraintValues = {
  maxSentenceWords: 18,
  maxParagraphSentences: 3,
  maxParagraphWords: 45,
  forbidBodyQuestions: true,
  forbidBodyExclamations: false,
  openingSummaryEnabled: true,
  openingSummaryBulletCount: 3,
  openingSummaryMaxWordsPerBullet: 35,
  researchPosture: 'evergreen',
  articleMinWords: null,
  articleMaxWords: null,
}

const DAMAN_ARTICLE_REQUIREMENTS = {
  maxSentenceWords: 20,
  maxParagraphSentences: 4,
  maxParagraphWords: 45,
  forbidBodyQuestions: true,
  forbidBodyExclamations: true,
  openingSummaryEnabled: true,
  openingSummaryBulletCount: 3,
  openingSummaryMaxWordsPerBullet: 35,
  researchPosture: 'evergreen',
  articleMinWords: null,
  articleMaxWords: null,
} satisfies WriterConstraintValues

/** A `lens_versions` row carrying a complete confirmation. */
function confirmedRow(overrides: Record<string, unknown> = {}) {
  return {
    id: VERSION,
    version_number: 2,
    writer_target_article_words: null,
    writer_article_min_words: null,
    writer_article_max_words: null,
    writer_max_sentence_words: 18,
    writer_max_paragraph_sentences: 3,
    writer_max_paragraph_words: 45,
    writer_forbid_body_questions: true,
    writer_forbid_body_exclamations: false,
    writer_opening_summary_enabled: true,
    writer_opening_summary_bullet_count: 3,
    writer_opening_summary_max_words_per_bullet: 35,
    writer_research_posture: 'evergreen',
    writer_constraints_confirmed_at: '2026-08-07T09:00:00.000Z',
    writer_constraints_confirmed_by: STAFF,
    writer_constraints_confirmed_by_name: 'Andre',
    ...overrides,
  }
}

/** A confirmation written before the article-requirement columns existed. */
function legacyConfirmedRow(overrides: Record<string, unknown> = {}) {
  return confirmedRow({
    writer_max_paragraph_words: null,
    writer_opening_summary_enabled: null,
    writer_opening_summary_bullet_count: null,
    writer_opening_summary_max_words_per_bullet: null,
    writer_research_posture: null,
    ...overrides,
  })
}

/** A `lens_versions` row that was selected correctly and holds no confirmation. */
function unconfirmedRow(id = VERSION) {
  return {
    id,
    version_number: 3,
    writer_target_article_words: null,
    writer_article_min_words: null,
    writer_article_max_words: null,
    writer_max_sentence_words: null,
    writer_max_paragraph_sentences: null,
    writer_max_paragraph_words: null,
    writer_forbid_body_questions: null,
    writer_forbid_body_exclamations: null,
    writer_opening_summary_enabled: null,
    writer_opening_summary_bullet_count: null,
    writer_opening_summary_max_words_per_bullet: null,
    writer_research_posture: null,
    writer_constraints_confirmed_at: null,
    writer_constraints_confirmed_by: null,
    writer_constraints_confirmed_by_name: null,
  }
}

afterEach(() => vi.restoreAllMocks())

describe('the write is scoped, and its attribution is server-derived', () => {
  it('round-trips the four values, pinned to the version they were written against', async () => {
    const { client, calls } = makeClient([LENS_OK, { data: confirmedRow(), error: null }])

    const result = await recordConfirmedConstraints(client, {
      workspaceId: WS,
      lensId: LENS,
      versionId: VERSION,
      values: VALUES,
      confirmedByUserId: STAFF,
      confirmedByName: 'Andre',
    })

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    // Asserted against what came BACK from the database, which is what the helper parses — not
    // against `VALUES`, which would only prove the object was passed along.
    expect({
      versionId: result.constraints.versionId,
      versionNumber: result.constraints.versionNumber,
      maxSentenceWords: result.constraints.maxSentenceWords,
      maxParagraphSentences: result.constraints.maxParagraphSentences,
      maxParagraphWords: result.constraints.maxParagraphWords,
      forbidBodyQuestions: result.constraints.forbidBodyQuestions,
      forbidBodyExclamations: result.constraints.forbidBodyExclamations,
      openingSummaryEnabled: result.constraints.openingSummaryEnabled,
      openingSummaryBulletCount: result.constraints.openingSummaryBulletCount,
      openingSummaryMaxWordsPerBullet: result.constraints.openingSummaryMaxWordsPerBullet,
      researchPosture: result.constraints.researchPosture,
      confirmedByName: result.constraints.confirmedByName,
    }).toEqual({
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
      confirmedByName: 'Andre',
    })

    // The UPDATE re-pins all three, so a version id from another lens cannot be reached by naming
    // this workspace's lens in the URL.
    const update = calls[1]
    expect(update.op).toBe('update')
    expect(update.eqs).toEqual([
      ['id', VERSION],
      ['lens_id', LENS],
      ['lens_type', 'master'],
    ])
  })

  it('derives the timestamp and the recorder server-side, and accepts neither from the caller', async () => {
    const { client, calls } = makeClient([LENS_OK, { data: confirmedRow(), error: null }])

    await recordConfirmedConstraints(client, {
      workspaceId: WS,
      lensId: LENS,
      versionId: VERSION,
      values: VALUES,
      confirmedByUserId: STAFF,
      confirmedByName: 'Andre',
    })

    const payload = calls[1].payload as Record<string, unknown>
    // The signature has no slot for a timestamp, so the only way to check it is stamped here is to
    // look at what was written. A recent ISO string is the assertion; the exact value cannot be.
    expect(typeof payload.writer_constraints_confirmed_at).toBe('string')
    expect(
      Date.now() - Date.parse(payload.writer_constraints_confirmed_at as string),
    ).toBeLessThan(60_000)
    expect(payload.writer_constraints_confirmed_by).toBe(STAFF)
  })

  /**
   * ENG-317 U4 — the target rides the SAME update as the confirmation, OUTSIDE the attributed patch.
   *
   * Two things are being pinned at once and they pull in opposite directions. One write, so a card
   * save cannot half-apply. But not one PATCH: `buildConfirmationPatch` is a person vouching for
   * the four voice rules, and putting a sample-derived number under those attribution columns would
   * make an unconfirmed lens read as confirmed.
   */
  describe('the article-length target rides beside the confirmation, never inside it', () => {
    async function writeWith(targetArticleWords?: number | null) {
      const { client, calls } = makeClient([LENS_OK, { data: confirmedRow(), error: null }])
      await recordConfirmedConstraints(client, {
        workspaceId: WS,
        lensId: LENS,
        versionId: VERSION,
        values: VALUES,
        confirmedByUserId: STAFF,
        confirmedByName: 'Andre',
        ...(targetArticleWords === undefined ? {} : { targetArticleWords }),
      })
      return calls[1].payload as Record<string, unknown>
    }

    it('does not name the column at all when no target was supplied', async () => {
      // The shape that leaves a seeded value standing. `writer_target_article_words: undefined`
      // would ALSO satisfy a `toBeUndefined()` check while PostgREST wrote a null, so the assertion
      // is on the KEY's presence, not on its value.
      const payload = await writeWith()

      expect(Object.keys(payload)).not.toContain('writer_target_article_words')
    })

    it('writes the column in the same UPDATE when one was supplied', async () => {
      const payload = await writeWith(250)

      expect(payload.writer_target_article_words).toBe(250)
      // …and it is genuinely ONE statement: the confirmation columns are in the same payload.
      expect(payload.writer_constraints_confirmed_by).toBe(STAFF)
    })

    it('writes an explicit null, which clears the stored length', async () => {
      const payload = await writeWith(null)

      expect(Object.keys(payload)).toContain('writer_target_article_words')
      expect(payload.writer_target_article_words).toBeNull()
    })

    it('is NOT produced by the attributed patch — the guard test stays untouched', () => {
      // `buildConfirmationPatch` is what the column-guard test inspects. If the target ever appeared
      // there it would be written under the confirmation's attribution, and the exemption list
      // would have to be edited to keep that guard green — a deliberate act, not an omission.
      expect(Object.keys(buildConfirmationPatch(VALUES, {
        confirmedByUserId: STAFF,
        confirmedByName: 'Andre',
      }))).not.toContain('writer_target_article_words')
      expect(COLUMNS_NOT_WRITTEN_BY_CONFIRMATION).toContain('writer_target_article_words')
    })
  })

  it('refuses a lens that belongs to another workspace, and writes nothing', async () => {
    const { client, calls } = makeClient([
      { data: { id: LENS, client_workspace_id: 'someone-else', lens_type: 'master' }, error: null },
    ])

    const result = await recordConfirmedConstraints(client, {
      workspaceId: WS,
      lensId: LENS,
      versionId: VERSION,
      values: VALUES,
      confirmedByUserId: STAFF,
      confirmedByName: 'Andre',
    })

    expect(result.status).toBe('lens_workspace_mismatch')
    // The refusal must be that no write HAPPENED, not that a write returned a refusing status.
    expect(calls.filter((c) => c.op === 'update')).toEqual([])
  })

  it('refuses a lens whose type is not master, and writes nothing', async () => {
    const { client, calls } = makeClient([
      { data: { id: LENS, client_workspace_id: WS, lens_type: 'qa' }, error: null },
    ])

    const result = await recordConfirmedConstraints(client, {
      workspaceId: WS,
      lensId: LENS,
      versionId: VERSION,
      values: VALUES,
      confirmedByUserId: STAFF,
      confirmedByName: 'Andre',
    })

    expect(result.status).toBe('lens_workspace_mismatch')
    expect(calls.filter((c) => c.op === 'update')).toEqual([])
  })

  it('refuses an ARCHIVED lens, and the filter that does it is witnessed', async () => {
    // `.is('archived_at', null)` had no test and the mock's `is()` was a no-op returning the
    // builder, so deleting the filter from the source left the whole suite green. An archived lens
    // is a lens the operator retired; confirming constraints onto its versions writes to prose
    // nobody is generating from, under a card that would report the confirmation as recorded.
    //
    // The sibling `lens-client-confirmation.test.ts` has exactly this test — the omission here was
    // a gap in the copy, not a difference in the design.
    const { client, calls } = makeClient([{ data: null, error: null }])

    const result = await recordConfirmedConstraints(client, {
      workspaceId: WS,
      lensId: LENS,
      versionId: VERSION,
      values: VALUES,
      confirmedByUserId: STAFF,
      confirmedByName: 'Andre',
    })

    expect(result.status).toBe('lens_workspace_mismatch')
    // Refused by NOT WRITING, not by writing and rolling back.
    expect(calls.filter((c) => c.op === 'update')).toEqual([])
    // And the refusal came from the archived filter being on the query at all. Without this the
    // test would still pass with `.is()` deleted, because the seeded `data: null` alone produces
    // the same result — the assertion that makes the mutation red is this one.
    expect(calls[0].is).toContainEqual(['archived_at', null])
  })

  it('reports not_found when the version is not on this lens', async () => {
    // The UPDATE's own re-pin doing its job: the lens check passed, the row did not match.
    const { client } = makeClient([LENS_OK, { data: null, error: null }])

    const result = await recordConfirmedConstraints(client, {
      workspaceId: WS,
      lensId: LENS,
      versionId: OTHER_VERSION,
      values: VALUES,
      confirmedByUserId: STAFF,
      confirmedByName: 'Andre',
    })

    expect(result.status).toBe('not_found')
  })
})

describe('the read is version-pinned and three-way (KTD5, KTD7)', () => {
  it('returns the confirmation for the version asked about', async () => {
    const { client, calls } = makeClient([{ data: confirmedRow(), error: null }])

    const result = await loadConfirmedConstraints(client, VERSION)

    expect(result.status).toBe('confirmed')
    expect(calls[0].eqs).toEqual([['id', VERSION]])
  })

  it('returns unconfirmed — not read_failed — for a version nobody confirmed', async () => {
    const { client } = makeClient([{ data: unconfirmedRow(), error: null }])
    expect((await loadConfirmedConstraints(client, VERSION)).status).toBe('unconfirmed')
  })

  it('surfaces the stored target on EVERY arm — the card needs it whether or not anyone confirmed', async () => {
    // ENG-317 U2. The select has always fetched this column; the decode dropped it, which is why
    // the card had nothing to show. On the unconfirmed arm too, because the target is seeded from
    // the client's own samples and has nothing to do with the voice-rule confirmation — that arm is
    // 8 of the 9 live workspaces this feature exists for.
    const confirmed = makeClient([
      { data: { ...confirmedRow(), writer_target_article_words: 198 }, error: null },
    ])
    expect((await loadConfirmedConstraints(confirmed.client, VERSION)).targetArticleWords).toBe(198)

    const unconfirmed = makeClient([
      { data: { ...unconfirmedRow(), writer_target_article_words: 442 }, error: null },
    ])
    expect((await loadConfirmedConstraints(unconfirmed.client, VERSION)).targetArticleWords).toBe(442)
  })

  it('re-checks the plausibility band on read, so a hand-run UPDATE cannot reach the card', async () => {
    // Same discipline as `resolveWriterConstraints`: out of band degrades to "no stated length",
    // which every reader already handles, rather than putting 40,000 in an operator's box.
    const { client } = makeClient([
      { data: { ...confirmedRow(), writer_target_article_words: 40_000 }, error: null },
    ])
    expect((await loadConfirmedConstraints(client, VERSION)).targetArticleWords).toBeNull()
  })

  it('returns unconfirmed for a version id that matches no row', async () => {
    // "No such version" is an answer, not a failure to find out.
    const { client } = makeClient([{ data: null, error: null }])
    expect((await loadConfirmedConstraints(client, VERSION)).status).toBe('unconfirmed')
  })

  it('keeps a pre-migration confirmation explicit instead of replacing it with house defaults', async () => {
    const { client } = makeClient([{ data: legacyConfirmedRow(), error: null }])

    const result = await loadConfirmedConstraints(client, VERSION)

    expect(result.status).toBe('confirmed')
    if (result.status !== 'confirmed') return
    expect(result.constraints.confirmationCoverage).toBe('legacy')
    expect(result.constraints.maxSentenceWords).toBe(18)
    expect(result.constraints.maxParagraphSentences).toBe(3)
  })

  it('parses a row with the five migrated fields present and BOTH article columns NULL', () => {
    // §15 U9 step 2, and the regression it exists to prevent. Every already-confirmed row on
    // production looks exactly like this the moment the columns land. Folding the band into the
    // five-field group would read it as "mixed", throw, and break generation for every confirmed
    // client — with locally passing tests, because the fixtures would be fully populated.
    const resolved = resolveWriterConstraints(confirmedRow({
      writer_article_min_words: null,
      writer_article_max_words: null,
    }))
    expect(resolved.provenance).toBe('confirmed')
    expect(resolved.confirmationCoverage).toBe('complete')
    expect(resolved.articleLength ?? null).toBeNull()
  })

  it('carries a confirmed article band onto the resolved constraints', () => {
    const resolved = resolveWriterConstraints(confirmedRow({
      writer_article_min_words: 600,
      writer_article_max_words: 800,
    }))
    expect(resolved.articleLength).toEqual({ min: 600, max: 800 })
  })

  it('carries a band on a LEGACY confirmation too — its own group, its own rule', () => {
    const resolved = resolveWriterConstraints(legacyConfirmedRow({
      writer_article_min_words: null,
      writer_article_max_words: 800,
    }))
    expect(resolved.confirmationCoverage).toBe('legacy')
    expect(resolved.articleLength).toEqual({ min: null, max: 800 })
  })

  it('DROPS an unsatisfiable band rather than refusing every article this client writes', () => {
    // A floor above the cap can never be satisfied, so honouring it would block every piece
    // forever and leave the operator clearing each one by hand. The database refuses this shape;
    // reaching it means the row predates that CHECK.
    const resolved = resolveWriterConstraints(confirmedRow({
      writer_article_min_words: 900,
      writer_article_max_words: 400,
    }))
    expect(resolved.articleLength ?? null).toBeNull()
  })

  it('refuses a mixed migrated-field group instead of mistaking it for legacy or unconfirmed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const row = legacyConfirmedRow({ writer_max_paragraph_words: 45 })
    const { client } = makeClient([{ data: row, error: null }])

    expect((await loadConfirmedConstraints(client, VERSION)).status).toBe('read_failed')
    expect(() => resolveWriterConstraints(row)).toThrow(/migrated writer-constraint fields/i)
  })

  it('returns read_failed on a query error — asserted on the discriminant, not the values', async () => {
    const { client } = makeClient([{ data: null, error: { message: 'connection reset' } }])

    const result = await loadConfirmedConstraints(client, VERSION)

    // The whole point of KTD7 is that this is NOT `unconfirmed`. Asserting the status is the test;
    // asserting values here would pass for a helper that collapsed the two, because both carry none.
    expect(result.status).toBe('read_failed')
    if (result.status === 'read_failed') expect(result.error).toBe('connection reset')
  })

  it('returns read_failed when the client THROWS rather than returning an error', async () => {
    // A rejected promise and an `{ error }` result are the same fact about the world, and only one
    // of the two shapes is what Supabase actually produces on a network failure.
    const client = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.reject(new Error('socket hang up')),
          }),
        }),
      }),
    } as unknown as SupabaseClient

    expect((await loadConfirmedConstraints(client, VERSION)).status).toBe('read_failed')
  })

  it('treats a PARTIAL row as unconfirmed rather than confirmed', async () => {
    // Unreachable through any sanctioned path — the write sets all seven columns at once and the
    // guard refuses everyone else — but the direction matters: house defaults are safe, and a
    // half-written row licensing the block's provenance claim is exactly what this unit prevents.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client } = makeClient([
      { data: confirmedRow({ writer_max_sentence_words: null }), error: null },
    ])

    expect((await loadConfirmedConstraints(client, VERSION)).status).toBe('unconfirmed')
    expect(console.error).toHaveBeenCalled()
  })

  /**
   * ONE CASE PER DISJUNCT.
   *
   * The guard is a six-way OR and only `typeof words !== 'number'` was exercised, so five of the six
   * could each be deleted individually and the suite stayed green — the shape a conjunction/
   * disjunction guard fails in, and the reason "it has a test" is not the same as "it is tested".
   *
   * The `Date` case is not hypothetical: it is the defect this PR hit in its own integration
   * adapter. Raw `pg` returns `timestamptz` as a `Date` while PostgREST returns an ISO string, and
   * the reader's early return had been swallowing it — reading a REAL confirmation as unconfirmed,
   * silently, in the safe-looking direction.
   */
  it.each([
    ['a Date timestamp (raw pg, not PostgREST)', { writer_constraints_confirmed_at: new Date() }],
    ['an empty-string timestamp', { writer_constraints_confirmed_at: '' }],
    ['a non-numeric paragraph limit', { writer_max_paragraph_sentences: '3' }],
    ['a non-boolean question flag', { writer_forbid_body_questions: 'true' }],
    ['a non-boolean exclamation flag', { writer_forbid_body_exclamations: 1 }],
    ['a missing version_number', { version_number: undefined }],
    ['a non-string id', { id: 42 }],
    // The disjunct the previous round's docblock CLAIMED to cover and did not: removing
    // `versionId.length === 0` from the source left every test in this family green.
    ['an empty-string id', { id: '' }],
  ])('refuses to read %s as a confirmation, and says so', async (_label, override) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client } = makeClient([{ data: confirmedRow(override), error: null }])

    expect((await loadConfirmedConstraints(client, VERSION)).status).toBe('unconfirmed')
    // LOUD, not silent: each of these means the caller loaded the row the wrong way, which is a
    // different fact from "this client never confirmed anything" and must not read as one.
    expect(console.error).toHaveBeenCalled()
  })
})

describe('the resolver refuses a row the select narrowed', () => {
  /**
   * ONE CASE PER NAME IN THE PRESENCE LOOP, `id` and `version_number` included.
   *
   * Those two are not in `WRITER_CONSTRAINT_COLUMNS` — they ride along in each select string — and
   * when they were added to the loop NOTHING went red: the only test that would have caught it was
   * a pipeline fixture, and that fixture was corrected in the same change. A guard whose removal
   * costs nothing is not a guard.
   */
  it.each([
    'id',
    'version_number',
    ...WRITER_CONSTRAINT_COLUMNS,
  ])('throws when the row is missing %s, rather than house-defaulting in silence', (column) => {
    const row = confirmedRow()
    delete (row as Record<string, unknown>)[column]

    expect(() => resolveWriterConstraints(row)).toThrow(column)
  })

  it('does NOT throw for a legitimately unconfirmed row — every column present and NULL', () => {
    // The other side of the same guard: absent KEYS mean a narrowed select, NULL VALUES mean a
    // client who has not confirmed. Collapsing those would make every unconfirmed client a crash.
    expect(() => resolveWriterConstraints(unconfirmedRow())).not.toThrow()
    expect(resolveWriterConstraints(unconfirmedRow()).provenance).toBe('house')
  })
})

describe('the resolver hands both consumers the same answer (KTD4)', () => {
  it('resolves a confirmed row to its values, marked as this publication’s', () => {
    const resolved = resolveWriterConstraints(confirmedRow())

    expect(resolved.provenance).toBe('confirmed')
    expect(resolved.confirmationCoverage).toBe('complete')
    expect(resolved.confirmedForVersionId).toBe(VERSION)
    expect(resolved.constraints.maxSentenceWords).toBe(18)
    expect(resolved.constraints.maxParagraphSentences).toBe(3)
    expect(resolved.constraints.forbidBodyQuestions).toBe(true)
    expect(resolved.constraints.forbidBodyExclamations).toBe(false)
  })

  it('resolves an unconfirmed row to house defaults, as a real answer (R6)', () => {
    const resolved = resolveWriterConstraints(unconfirmedRow())

    expect(resolved.provenance).toBe('house')
    expect(resolved.confirmedForVersionId).toBeNull()
    expect(resolved.constraints.maxSentenceWords).toBe(HOUSE_DEFAULTS.maxSentenceWords)
    expect(resolved.constraints.maxParagraphSentences).toBe(HOUSE_DEFAULTS.maxParagraphSentences)
  })

  it('preserves only the four approved legacy values and invents no new approvals', () => {
    const resolved = resolveWriterConstraints(legacyConfirmedRow())

    expect(resolved.provenance).toBe('confirmed')
    expect(resolved.confirmationCoverage).toBe('legacy')
    expect(resolved.confirmedForVersionId).toBe(VERSION)
    expect(resolved.constraints).toMatchObject({
      maxSentenceWords: 18,
      maxParagraphSentences: 3,
      forbidBodyQuestions: true,
      forbidBodyExclamations: false,
    })
    expect(resolved.articleRequirements).toBeUndefined()
    expect(resolved.researchPosture).toBeUndefined()
  })

  it('resolves a run with no lens version at all to house defaults', () => {
    expect(resolveWriterConstraints(null).provenance).toBe('house')
    expect(resolveWriterConstraints(undefined).provenance).toBe('house')
  })

  it('carries NO exemptions and NO derivedFields on the confirmed path', () => {
    // Both would be claims nobody made. `derivedFields` in particular would tell a reader these
    // values came from a regex, which is the one thing confirmation exists to stop being true.
    const resolved = resolveWriterConstraints(confirmedRow())

    expect(resolved.constraints.questionExemption).toBeNull()
    expect(resolved.constraints.exclamationExemption).toBeNull()
    expect(resolved.constraints.derivedFields).toEqual([])
  })

  it('THROWS on a row whose select omitted the columns, rather than silently house-defaulting', () => {
    // The failure this guard exists for: a narrowed select would make every client on earth resolve
    // to house defaults with nothing in the output saying a confirmed publication's limits had been
    // replaced by ours.
    expect(() => resolveWriterConstraints({ id: VERSION, version_number: 2 })).toThrow(
      /WRITER_CONSTRAINT_COLUMNS/,
    )
  })

  it('does NOT throw for a row where the columns are present and null', () => {
    // The distinction the guard rests on: an absent KEY is a select that forgot; a null VALUE is a
    // client nobody confirmed. Collapsing them would make the guard fire on every ordinary run.
    expect(() => resolveWriterConstraints(unconfirmedRow())).not.toThrow()
  })
})

describe('the write cannot outrun the read (the shared column constant)', () => {
  it('names every column the write sets', () => {
    // Fails if the write starts writing a column the read does not select — a value stored,
    // guarded, and invisible to both consumers, which looks exactly like an unconfirmed client.
    const written = Object.keys(
      buildConfirmationPatch(VALUES, { confirmedByUserId: STAFF, confirmedByName: 'Andre' }),
    )

    // Still BIDIRECTIONAL, minus the columns declared read-only to the confirmation. A new column
    // added to the list and forgotten in the patch fails here unless someone also declares it
    // exempt, which is a deliberate act rather than an omission.
    const expected = WRITER_CONSTRAINT_COLUMNS.filter(
      (column) => !(COLUMNS_NOT_WRITTEN_BY_CONFIRMATION as readonly string[]).includes(column),
    )
    expect([...written].sort()).toEqual([...expected].sort())
  })

  it('selects every column it names, plus the version identity', () => {
    const selected = WRITER_CONSTRAINT_SELECT.split(', ')
    for (const column of WRITER_CONSTRAINT_COLUMNS) expect(selected).toContain(column)
    expect(selected).toContain('id')
    expect(selected).toContain('version_number')
  })

  it('is what the write actually passes to select()', async () => {
    // Binds the constant to the call site. A write that hand-wrote its select string would pass the
    // two assertions above and still drift.
    const { client, calls } = makeClient([LENS_OK, { data: confirmedRow(), error: null }])
    await recordConfirmedConstraints(client, {
      workspaceId: WS,
      lensId: LENS,
      versionId: VERSION,
      values: VALUES,
      confirmedByUserId: STAFF,
      confirmedByName: 'Andre',
    })
    expect(calls[1].select).toBe(WRITER_CONSTRAINT_SELECT)
  })
})

describe('out-of-band values are refused, not stored and clamped', () => {
  const base = {
    maxSentenceWords: 18,
    maxParagraphSentences: 3,
    maxParagraphWords: 45,
    forbidBodyQuestions: true,
    forbidBodyExclamations: false,
    openingSummaryEnabled: true,
    openingSummaryBulletCount: 3,
    openingSummaryMaxWordsPerBullet: 35,
    researchPosture: 'evergreen',
    articleMinWords: null,
    articleMaxWords: null,
  }

  it('accepts a plausible set', () => {
    const result = validateWriterConstraintValues(base)
    expect(result.ok).toBe(true)
  })

  it.each([
    ['maxSentenceWords below the band', { maxSentenceWords: PLAUSIBLE_SENTENCE_WORDS.min - 1 }],
    ['maxSentenceWords above the band', { maxSentenceWords: PLAUSIBLE_SENTENCE_WORDS.max + 1 }],
    [
      'maxParagraphSentences below the band',
      { maxParagraphSentences: PLAUSIBLE_PARAGRAPH_SENTENCES.min - 1 },
    ],
    [
      'maxParagraphSentences above the band',
      { maxParagraphSentences: PLAUSIBLE_PARAGRAPH_SENTENCES.max + 1 },
    ],
  ])('refuses %s and names the bound', (_label, override) => {
    const result = validateWriterConstraintValues({ ...base, ...override })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      // The message has to be actionable — "invalid" tells an operator nothing about what to type.
      expect(result.error).toMatch(/between \d+ and \d+/)
    }
  })

  it('accepts the exact band edges', () => {
    // Off-by-one in the other direction: a band that refused its own bounds would make the card's
    // labelled minimum unenterable.
    expect(
      validateWriterConstraintValues({
        ...base,
        maxSentenceWords: PLAUSIBLE_SENTENCE_WORDS.min,
        maxParagraphSentences: PLAUSIBLE_PARAGRAPH_SENTENCES.max,
      }).ok,
    ).toBe(true)
  })

  it.each([
    ['a fractional word count', { maxSentenceWords: 12.5 }],
    ['a numeric string', { maxSentenceWords: '18' }],
    ['a missing value', { maxSentenceWords: undefined }],
    ['a non-boolean flag', { forbidBodyQuestions: 'yes' }],
    ['a missing flag', { forbidBodyExclamations: undefined }],
  ])('refuses %s', (_label, override) => {
    expect(validateWriterConstraintValues({ ...base, ...override }).ok).toBe(false)
  })
})

describe('confirmed article requirements stay version-bound with the writing constraints', () => {
  it('maps confirmed Daman article requirements to columns', () => {
    const result = validateWriterConstraintValues(DAMAN_ARTICLE_REQUIREMENTS)

    expect(result).toEqual({
      ok: true,
      values: expect.objectContaining({ maxParagraphWords: 45 }),
    })
    if (!result.ok) return
    expect(
      buildConfirmationPatch(result.values, { confirmedByUserId: STAFF, confirmedByName: 'Andre' }),
    ).toMatchObject({
      writer_max_paragraph_words: 45,
      writer_opening_summary_enabled: true,
      writer_opening_summary_bullet_count: 3,
      writer_opening_summary_max_words_per_bullet: 35,
      writer_research_posture: 'evergreen',
    })
  })

  it.each([
    [{ maxParagraphWords: 19 }, 'maxParagraphWords'],
    [{ maxParagraphWords: 201 }, 'maxParagraphWords'],
    [{ openingSummaryEnabled: true, openingSummaryBulletCount: 2 }, 'openingSummaryBulletCount'],
    [{ openingSummaryEnabled: true, openingSummaryBulletCount: 4 }, 'openingSummaryBulletCount'],
    [{ openingSummaryMaxWordsPerBullet: 9 }, 'openingSummaryMaxWordsPerBullet'],
    [{ openingSummaryMaxWordsPerBullet: 81 }, 'openingSummaryMaxWordsPerBullet'],
  ])('rejects invalid bounded requirement %o', (override, key) => {
    expect(
      validateWriterConstraintValues({ ...DAMAN_ARTICLE_REQUIREMENTS, ...override }),
    ).toEqual({ ok: false, error: expect.stringContaining(key) })
  })
})

describe('extraction pre-fills the operator and reaches nothing else (R5)', () => {
  it('seeds the card from what the lens states', () => {
    const extracted = deriveConstraintsFromLens(
      'Sentences are short and direct, typically 10-20 words.\nNo paragraph exceeds four sentences.',
    )
    expect(prefillFromExtraction(extracted)).toEqual({
      maxSentenceWords: 20,
      maxParagraphSentences: 4,
      maxParagraphWords: 100,
      forbidBodyQuestions: false,
      forbidBodyExclamations: false,
      openingSummaryEnabled: false,
      openingSummaryBulletCount: 3,
      openingSummaryMaxWordsPerBullet: 35,
      researchPosture: 'evergreen',
      // §15 U9 — no band pre-fills from the LENS. Only the client's own §15 states one, and an
      // unstated band is null, which checks nothing. A house default here would refuse a client's
      // article on a word cap nobody agreed to.
      articleMinWords: null,
      articleMaxWords: null,
    })
  })

  it('falls back to house defaults when there is nothing to extract from', () => {
    expect(prefillFromExtraction(null)).toEqual({
      maxSentenceWords: HOUSE_DEFAULTS.maxSentenceWords,
      maxParagraphSentences: HOUSE_DEFAULTS.maxParagraphSentences,
      maxParagraphWords: 100,
      forbidBodyQuestions: false,
      forbidBodyExclamations: false,
      openingSummaryEnabled: false,
      openingSummaryBulletCount: 3,
      openingSummaryMaxWordsPerBullet: 35,
      researchPosture: 'evergreen',
      // §15 U9 — no band pre-fills from the LENS. Only the client's own §15 states one, and an
      // unstated band is null, which checks nothing. A house default here would refuse a client's
      // article on a word cap nobody agreed to.
      articleMinWords: null,
      articleMaxWords: null,
    })
  })

  it('a pre-filled value is NOT a resolved value — the resolver never sees extraction', () => {
    // The dotted edge in the plan's design diagram, stated as a test. A lens plainly stating a
    // 12-word cap still resolves to house defaults until a person confirms it, because the row
    // carries no confirmation.
    const lens = 'Keep sentences to no more than 12 words.'
    expect(prefillFromExtraction(deriveConstraintsFromLens(lens)).maxSentenceWords).toBe(12)
    expect(resolveWriterConstraints(unconfirmedRow()).constraints.maxSentenceWords).toBe(
      HOUSE_DEFAULTS.maxSentenceWords,
    )
  })
})

/**
 * ENG-326 R11 / KTD6 — "would confirming ARM the structure checker?"
 *
 * The card asks for a separate tick when this is true. Getting the predicate wrong in either
 * direction is a real cost: too eager and every save nags (and a nag people click through is worse
 * than none), too shy and the one class of client where confirming changes behaviour gets no warning
 * at all — which is exactly what happened to Daman Markets, whose confirmation was on record and
 * whose checker was dormant.
 */
describe('confirmingWouldArmRequirements', () => {
  it('is FALSE for a complete confirmation — the checker already runs, nothing new is switched on', () => {
    expect(confirmingWouldArmRequirements({ versionId: 'v1', confirmationCoverage: 'complete' })).toBe(false)
  })

  it('is TRUE for a LEGACY confirmation — non-null, and not armed', () => {
    // `state.confirmed === null` would answer FALSE here and show no consent prompt. This is the
    // case the whole predicate exists for.
    expect(confirmingWouldArmRequirements({ versionId: 'v1', confirmationCoverage: 'legacy' })).toBe(true)
  })

  it('is TRUE when the promoted version carries no confirmation', () => {
    expect(confirmingWouldArmRequirements({ versionId: 'v1', confirmationCoverage: null })).toBe(true)
  })

  it('is TRUE when the promoted-version read failed — fail toward asking for consent', () => {
    // Arming a checker on the strength of a read that did not work is the one outcome worth
    // preventing; an unnecessary tick costs a click.
    expect(confirmingWouldArmRequirements(null)).toBe(true)
    expect(confirmingWouldArmRequirements(undefined)).toBe(true)
  })
})

/**
 * ENG-317 KTD4 — the band's own arming predicate.
 *
 * A SECOND predicate, never a widening of the one above. They gate different behaviours: that one
 * is the paragraph/summary structure checker, this one is the word band a length check counts
 * against. Folding them would put one tick in front of two consequences, which is how a consent
 * prompt becomes a formality — the ENG-326 lesson turned on itself.
 */
describe('confirmingWouldArmArticleBand', () => {
  const BAND = { min: 600, max: 800 }
  const NO_BAND = { min: null, max: null }

  it('is FALSE when the form writes no band — nothing is being armed, so nothing is disclosed', () => {
    expect(confirmingWouldArmArticleBand(null, NO_BAND)).toBe(false)
    expect(confirmingWouldArmArticleBand({ versionId: 'v1', confirmationCoverage: null }, NO_BAND)).toBe(false)
  })

  it('is TRUE when the PROMOTED version holds no band and this form writes one', () => {
    expect(
      confirmingWouldArmArticleBand(
        { versionId: 'v1', confirmationCoverage: 'complete', articleBand: null },
        BAND,
      ),
    ).toBe(true)
    // A confirmation with both bounds null is the same answer as no band: nothing is being checked.
    expect(
      confirmingWouldArmArticleBand(
        { versionId: 'v1', confirmationCoverage: 'complete', articleBand: NO_BAND },
        BAND,
      ),
    ).toBe(true)
  })

  it('is FALSE when the promoted version already carries a band', () => {
    // Re-confirming an already-banded client does not re-ask: the behaviour is already on.
    expect(
      confirmingWouldArmArticleBand(
        { versionId: 'v1', confirmationCoverage: 'legacy', articleBand: BAND },
        BAND,
      ),
    ).toBe(false)
    // A half-band counts as armed — one bound already refuses articles.
    expect(
      confirmingWouldArmArticleBand(
        { versionId: 'v1', confirmationCoverage: 'legacy', articleBand: { min: null, max: 800 } },
        BAND,
      ),
    ).toBe(false)
  })

  it('is independent of confirmation COVERAGE — the band is its own group', () => {
    // A legacy confirmation is not armed for structure and may still carry a band; a complete one
    // may carry none. Reading coverage to answer this question gets both cases wrong.
    expect(
      confirmingWouldArmArticleBand(
        { versionId: 'v1', confirmationCoverage: 'legacy', articleBand: BAND },
        BAND,
      ),
    ).toBe(false)
    expect(
      confirmingWouldArmArticleBand(
        { versionId: 'v1', confirmationCoverage: 'complete', articleBand: null },
        BAND,
      ),
    ).toBe(true)
  })

  it('is TRUE when the promoted-version read failed, on the same fail-toward-consent discipline', () => {
    expect(confirmingWouldArmArticleBand(null, BAND)).toBe(true)
    expect(confirmingWouldArmArticleBand(undefined, BAND)).toBe(true)
  })
})


/**
 * ENG-477 — "have the writing limits been confirmed?"
 *
 * This predicate exists because the obvious expression was wrong in production. The onboarding page
 * gated on `Boolean(applied)` — which is true whenever the approved-version read merely SUCCEEDED —
 * so the gate that was meant to hold a client at the guideline screen was open from the start, and
 * an operator reached the go-live screen with no rules written and nothing confirmed.
 *
 * The tests below are all about which input answers which question.
 */
describe('constraintsAreConfirmed', () => {
  it('is true only when the attestation is present', () => {
    expect(
      constraintsAreConfirmed({ ok: true, confirmed: { confirmationCoverage: 'complete' } }),
    ).toBe(true)
  })

  it('is false when nothing has been confirmed, however healthy the read was', () => {
    // The state an onboarding workspace sits in for most of the flow: the read worked, and the
    // answer it returned is "nobody has confirmed anything".
    expect(constraintsAreConfirmed({ ok: true, confirmed: null })).toBe(false)
  })

  it('counts a LEGACY confirmation as confirmed', () => {
    // A legacy confirmation is a real one: a person looked at the values that existed then. It arms
    // fewer checkers (see `confirmingWouldArmRequirements`), which is a different question from
    // whether anybody agreed.
    expect(
      constraintsAreConfirmed({ ok: true, confirmed: { confirmationCoverage: 'legacy' } }),
    ).toBe(true)
  })

  it('is false when the read FAILED — "we could not find out" never releases a gate', () => {
    // The other side of this answer takes a client live. Fail closed.
    expect(constraintsAreConfirmed({ ok: false })).toBe(false)
  })

  it('is false for a missing state', () => {
    expect(constraintsAreConfirmed(null)).toBe(false)
    expect(constraintsAreConfirmed(undefined)).toBe(false)
  })
})


/**
 * ENG-477 — the shortest/longest boxes, seeded from the client's own samples.
 *
 * Andre, sixth run-through: *"it should have placeholders already in the box, as guided by the
 * sample articles themselves."* Those two fields were the only ones that came up blank, because the
 * band had no source but the client's §15.
 *
 * The precedence is the whole point: their own stated rule outranks arithmetic over three samples,
 * and arithmetic over three samples outranks nothing at all. There is still NO house default — a
 * band from nowhere would hold a client to a word cap they never agreed to, on a gate that refuses
 * publishing.
 */
describe('prefillFromExtraction — the article band', () => {
  it('leaves the band empty when there is nothing to derive it from', () => {
    // Today's behaviour for every caller that passes no samples. Not a regression: an unstated band
    // is `null`, which checks nothing.
    const filled = prefillFromExtraction(null)

    expect(filled.articleMinWords).toBeNull()
    expect(filled.articleMaxWords).toBeNull()
  })

  it('seeds the band from the measured sample average', () => {
    // ±15% around 1000, rounded to the nearest 25 — the band `suggestedArticleWordBand` was written
    // for and which nothing called until now.
    const filled = prefillFromExtraction(null, null, 1000)

    expect(filled.articleMinWords).toBe(850)
    expect(filled.articleMaxWords).toBe(1150)
  })

  it('lets the client\u2019s OWN stated band outrank the samples', () => {
    // Their §15 is the client writing their own rule; the seed is arithmetic over three pieces of
    // their writing. The rule wins.
    const filled = prefillFromExtraction(
      null,
      {
        articleMinWords: { value: 600, sourceLine: 'Articles run 600-800 words.' },
        articleMaxWords: { value: 800, sourceLine: 'Articles run 600-800 words.' },
      } as never,
      1000,
    )

    expect(filled.articleMinWords).toBe(600)
    expect(filled.articleMaxWords).toBe(800)
  })

  it('clamps an implausible average rather than seeding a band the save would refuse', () => {
    // `suggestedArticleWordBand` clamps to the plausibility bounds the DB CHECK enforces.
    const filled = prefillFromExtraction(null, null, 100_000)

    expect(filled.articleMaxWords).toBeLessThanOrEqual(3000)
  })

  it('ignores a null average', () => {
    const filled = prefillFromExtraction(null, null, null)

    expect(filled.articleMinWords).toBeNull()
    expect(filled.articleMaxWords).toBeNull()
  })
})
