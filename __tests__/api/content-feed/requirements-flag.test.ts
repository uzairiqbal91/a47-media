/**
 * ENG-326 U4/U3 — the flag's read surfaces: the feed badge, its filter, the pre-migration fallback,
 * and the edit that clears it.
 *
 * ─── THE FAKE CLIENT ACTUALLY FILTERS ───
 *
 * The fake `content_outputs` query below applies the `.eq()` predicates it was given to a two-row
 * fixture, one row per workspace. That is deliberate: the feed route runs on a service-role client
 * with RLS BYPASSED, so `client_workspace_id` is the ONLY tenant boundary on the query, and the
 * missing-column fallback (KTD4) rebuilds the query. A fake that ignored filters would return the
 * right shape while proving nothing about the boundary — the exact class of test that lets a
 * cross-tenant leak ship green.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/resolve-workspace-actor')>(
    '@/lib/workspace/resolve-workspace-actor',
  )
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: vi.fn(async () => false) }))
vi.mock('@/lib/compliance/gate', () => ({ onContentEdited: vi.fn(async () => undefined) }))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { GET } from '@/app/api/content-feed/route'
import { POST as EDIT_TEXT } from '@/app/api/content-feed/[id]/edit-text/route'

const WS = '11111111-1111-1111-1111-111111111111'
const OTHER_WS = '99999999-9999-9999-9999-999999999999'
const USER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const CO = 'dddddddd-dddd-dddd-dddd-dddddddddddd'

const MISSING_COLUMN = {
  code: '42703',
  message: 'column content_outputs.article_requirements_status does not exist',
  details: null,
  hint: null,
}

interface FakeRow {
  id: string
  client_workspace_id: string
  article_requirements_status?: string | null
  review_status?: string
}

/** One recorded query attempt: what the route asked the database for. */
interface Attempt {
  select: string
  eq: Array<[string, unknown]>
  in: Array<[string, unknown]>
  limit: number | null
}

function row(over: Partial<FakeRow> & { id: string }): Record<string, unknown> {
  return {
    run_id: 'run-1',
    content: { content: { title: 'A piece', body: 'Body text.' } },
    version_number: 1,
    is_current: true,
    created_at: '2026-08-18T00:00:00.000Z',
    status: 'final',
    review_status: 'draft',
    guideline_verdict: null,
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
    client_workspace_id: WS,
    runs: {
      id: 'run-1',
      format_spec_id: 'fs-1',
      news_id: 'news-1',
      publisher_id: null,
      conversation_id: null,
      metadata: {},
      format_specs: { id: 'fs-1', spec_name: 'Custom Text', format: 'text' },
      news: { title: 'Source title', summary: 'Summary', image_scrape_url: null },
    },
    ...over,
  }
}

/**
 * A `content_outputs` fake that honours the filters it is handed.
 *
 * `missingColumnUntilAttempt` makes the FIRST attempt fail the way PostgREST fails on an absent
 * column: the whole query errors, not just the field.
 */
function makeFeedClient(options: {
  rows: Array<Record<string, unknown>>
  failWhenSelectingFlag?: boolean
}) {
  const attempts: Attempt[] = []
  const client = {
    from(table: string) {
      if (table === 'content_outputs') {
        const attempt: Attempt = { select: '', eq: [], in: [], limit: null }
        const builder: Record<string, unknown> = {}
        const chain = () => builder
        builder.select = (list: string) => {
          attempt.select = list
          attempts.push(attempt)
          return builder
        }
        builder.eq = (column: string, value: unknown) => {
          attempt.eq.push([column, value])
          return chain()
        }
        builder.in = (column: string, value: unknown) => {
          attempt.in.push([column, value])
          return chain()
        }
        builder.order = chain
        builder.lt = chain
        builder.or = chain
        builder.not = chain
        builder.limit = (n: number) => {
          attempt.limit = n
          const namesFlag = attempt.select.includes('article_requirements_status')
          if (namesFlag && options.failWhenSelectingFlag) {
            return Promise.resolve({ data: null, error: MISSING_COLUMN })
          }
          // Apply the recorded predicates, so an omitted tenant filter SHOWS UP as a leak.
          const filtered = options.rows.filter((candidate) => (
            attempt.eq.every(([column, value]) => candidate[column] === value)
            && attempt.in.every(([column, values]) => (values as unknown[]).includes(candidate[column]))
          ))
          const visible = filtered.map((candidate) => {
            if (namesFlag) return candidate
            const { article_requirements_status: _dropped, ...rest } = candidate
            return rest
          })
          return Promise.resolve({ data: visible, error: null })
        }
        return builder
      }
      if (table === 'agent_tasks') {
        const builder: Record<string, unknown> = {}
        const chain = () => builder
        builder.select = chain
        builder.eq = chain
        builder.not = chain
        builder.order = chain
        builder.in = () => Promise.resolve({ data: [], error: null })
        builder.limit = () => Promise.resolve({ data: [], error: null })
        return builder
      }
      if (table === 'publishers') {
        const builder: Record<string, unknown> = {}
        builder.select = () => builder
        builder.in = () => Promise.resolve({ data: [], error: null })
        return builder
      }
      throw new Error(`unexpected table ${table}`)
    },
  }
  return { client, attempts }
}

/** The feed page query. #1665 also reads `content_log` on the same table after the page lands. */
function feedAttempts(attempts: Attempt[]) {
  return attempts.filter((attempt) => attempt.select.includes('guideline_verdict'))
}

async function callFeed(client: unknown, query = `workspace_id=${WS}`) {
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
  } as never)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client, isStaff: true } as never)
  const res = await GET(new NextRequest(`http://localhost/api/content-feed?${query}`))
  return { status: res.status, body: await res.json() }
}

describe('the content feed surfaces the requirements flag (R7)', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ['repair_failed', true],
    ['unchecked', true],
    ['passed', false],
    ['repaired', false],
    [null, false],
  ] as const)('%s → requirementsFlagged %s', async (status, flagged) => {
    const { client } = makeFeedClient({ rows: [row({ id: CO, article_requirements_status: status })] })

    const { status: httpStatus, body } = await callFeed(client)

    expect(httpStatus).toBe(200)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].requirementsFlagged).toBe(flagged)
    expect(body.items[0].requirementsStatus).toBe(status)
  })

  it('names the flag column in the select', async () => {
    const { client, attempts } = makeFeedClient({ rows: [row({ id: CO })] })
    await callFeed(client)
    expect(feedAttempts(attempts)).toHaveLength(1)
    expect(feedAttempts(attempts)[0].select).toContain('article_requirements_status')
  })
})

describe('the flagged filter (R9)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('maps `requirements_flagged` to an IN over the two flagged statuses, not to review_status', async () => {
    const { client, attempts } = makeFeedClient({
      rows: [
        row({ id: CO, article_requirements_status: 'repair_failed' }),
        row({ id: 'unchecked-1', article_requirements_status: 'unchecked' }),
        row({ id: 'passed-1', article_requirements_status: 'passed' }),
        row({ id: 'null-1', article_requirements_status: null }),
      ],
    })

    const { body } = await callFeed(client, `workspace_id=${WS}&status=requirements_flagged`)

    expect(attempts[0].in).toContainEqual(['article_requirements_status', ['repair_failed', 'unchecked']])
    // The filter value is NOT a review_status — translating it into one would silently match nothing.
    expect(attempts[0].eq.map(([column]) => column)).not.toContain('review_status')
    expect(body.items.map((i: { id: string }) => i.id)).toEqual([CO, 'unchecked-1'])
  })

  it('leaves every other status filter alone', async () => {
    const { client, attempts } = makeFeedClient({ rows: [row({ id: CO })] })
    await callFeed(client, `workspace_id=${WS}&status=approved`)
    expect(attempts[0].eq).toContainEqual(['review_status', 'approved'])
    expect(attempts[0].in).toEqual([])
  })
})

describe('the pre-migration window (KTD4, AE6)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('retries with the legacy select and still serves the feed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client, attempts } = makeFeedClient({
      rows: [row({ id: CO, article_requirements_status: 'repair_failed' })],
      failWhenSelectingFlag: true,
    })

    const { status, body } = await callFeed(client)

    expect(status).toBe(200)
    expect(feedAttempts(attempts)).toHaveLength(2)
    expect(feedAttempts(attempts)[1].select).not.toContain('article_requirements_status')
    // Every item reads as unflagged rather than the request 500ing.
    expect(body.items[0].requirementsFlagged).toBe(false)
    expect(body.items[0].requirementsStatus).toBeNull()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('article_requirements_status is missing'))
    // The 500 path was NOT taken.
    expect(error).not.toHaveBeenCalled()
    warn.mockRestore()
    error.mockRestore()
  })

  it('the fallback carries the tenant filter, the cursor and the limit — it is the SAME builder', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const cursor = Buffer.from('2026-08-18T00:00:00.000Z|dddddddd-dddd-dddd-dddd-dddddddddddd').toString('base64')
    const { client, attempts } = makeFeedClient({
      rows: [row({ id: CO })],
      failWhenSelectingFlag: true,
    })

    await callFeed(client, `workspace_id=${WS}&cursor=${encodeURIComponent(cursor)}&limit=5`)

    const feed = feedAttempts(attempts)
    expect(feed).toHaveLength(2)
    // Identical in everything except the select list. That is the property the shared builder buys.
    expect(feed[1].eq).toEqual(feed[0].eq)
    expect(feed[1].in).toEqual(feed[0].in)
    expect(feed[1].limit).toBe(feed[0].limit)
    expect(feed[1].eq).toContainEqual(['client_workspace_id', WS])
    expect(feed[1].limit).toBe(6)
  })

  it('does NOT serve another workspace’s piece in the degraded state', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client } = makeFeedClient({
      rows: [
        row({ id: CO }),
        row({ id: 'other-tenant', client_workspace_id: OTHER_WS }),
      ],
      failWhenSelectingFlag: true,
    })

    const { body } = await callFeed(client)

    expect(body.items.map((i: { id: string }) => i.id)).toEqual([CO])
  })

  it('DROPS the flagged filter rather than matching nothing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client, attempts } = makeFeedClient({
      rows: [row({ id: CO }), row({ id: 'second' })],
      failWhenSelectingFlag: true,
    })

    const { body } = await callFeed(client, `workspace_id=${WS}&status=requirements_flagged`)

    // An empty list would read as "nothing needs a look", which is the one wrong answer. The full,
    // visibly unfiltered feed is the honest degradation.
    expect(attempts[1].in).toEqual([])
    expect(attempts[1].eq.map(([column]) => column)).not.toContain('review_status')
    expect(body.items).toHaveLength(2)
  })
})

describe('a body edit clears the flag (R16, KTD9, AE8)', () => {
  const BODY_BEFORE = 'The original body.\n\nSources: none'
  function makeEditService(options: {
    failOnFlagColumns?: boolean
    failOnWritingRuleColumns?: boolean
    /**
     * ENG-392 — the §15 verdict the row carries before the edit. The transition is
     * VALUE-DEPENDENT (`violated` keeps refusing as `stale_after_violation`; anything else
     * collapses to NULL), so unlike the two pairs above this one cannot be tested with a single
     * fixture.
     */
    guidelineVerdict?: string | null
  } = {}) {
    const updates: Array<Record<string, unknown>> = []
    let attempt = 0
    const service = {
      rpc: async () => ({ data: true, error: null }),
      from(table: string) {
        if (table !== 'content_outputs') throw new Error(`unexpected table ${table}`)
        const builder: Record<string, unknown> = {}
        builder.select = () => builder
        builder.eq = () => builder
        builder.single = async () => ({
          data: {
            id: CO,
            client_workspace_id: WS,
            content: { content: { body: BODY_BEFORE } },
            is_current: true,
            review_status: 'approved',
            guideline_verdict: options.guidelineVerdict ?? null,
          },
          error: null,
        })
        builder.update = (payload: Record<string, unknown>) => {
          updates.push({ ...payload })
          attempt += 1
          const namesFlag = 'article_requirements_status' in payload
          // ENG-371 — the SECOND advisory pair rides the same write, and the two migrations are
          // hand-applied on different days, so the fake has to be able to be missing either one
          // independently. A fake that could only fail on both together would let a retry that
          // dropped the wrong pair's keys pass.
          const namesWritingRule = 'writing_rule_status' in payload
          const chain: Record<string, unknown> = {}
          chain.eq = () => chain
          chain.select = async () => {
            if (namesFlag && options.failOnFlagColumns) {
              return { data: null, error: { code: 'PGRST204', message: "Could not find the 'article_requirements_status' column of 'content_outputs' in the schema cache" } }
            }
            if (namesWritingRule && options.failOnWritingRuleColumns) {
              return { data: null, error: { code: 'PGRST204', message: "Could not find the 'writing_rule_status' column of 'content_outputs' in the schema cache" } }
            }
            return { data: [{ id: CO }], error: null }
          }
          return chain
        }
        return builder
      },
      attempts: () => attempt,
    }
    return { service, updates }
  }

  async function callEdit(service: unknown, body: string) {
    vi.mocked(createClient).mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
    } as never)
    vi.mocked(createServiceClient).mockResolvedValue(service as never)
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: service, isStaff: true } as never)
    const res = await EDIT_TEXT(
      new NextRequest(`http://localhost/api/content-feed/${CO}/edit-text`, {
        method: 'POST',
        body: JSON.stringify({ body }),
        headers: { 'content-type': 'application/json' },
      }),
      { params: Promise.resolve({ id: CO }) },
    )
    return { status: res.status, body: await res.json() }
  }

  beforeEach(() => vi.clearAllMocks())

  it('nulls BOTH fields when the body changes', async () => {
    const { service, updates } = makeEditService()

    const { status } = await callEdit(service, 'A rewritten body.\n\nSources: none')

    expect(status).toBe(200)
    expect(updates).toHaveLength(1)
    expect(updates[0].article_requirements_status).toBeNull()
    expect(updates[0].article_requirements_check).toBeNull()
    // The existing approval-void behaviour is untouched.
    expect(updates[0].review_status).toBe('draft')
  })

  it('leaves them alone when the submitted body is identical', async () => {
    // A no-op save is not a review. Clearing on it would ship the acknowledge action this iteration
    // deliberately defers.
    const { service, updates } = makeEditService()

    await callEdit(service, BODY_BEFORE)

    expect(updates).toHaveLength(1)
    expect('article_requirements_status' in updates[0]).toBe(false)
    expect('article_requirements_check' in updates[0]).toBe(false)
  })

  it('still saves the edit when the columns do not exist yet (R14)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { service, updates } = makeEditService({ failOnFlagColumns: true })

    const { status } = await callEdit(service, 'A rewritten body.\n\nSources: none')

    expect(status).toBe(200)
    expect(updates).toHaveLength(2)
    expect('article_requirements_status' in updates[1]).toBe(false)
    expect(updates[1].content).toEqual(updates[0].content)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('article_requirements_* columns are missing'))
    warn.mockRestore()
  })

  // ─── ENG-371 U4 — the writing-rule pair clears on the SAME event ───

  it('nulls the writing-rule pair too when the body changes', async () => {
    // The write guard forbids every non-service clear, so this route is the ONLY exit the flag has.
    // Without this the "missed writing rules" queue could only grow.
    const { service, updates } = makeEditService()

    const { status } = await callEdit(service, 'A rewritten body.\n\nSources: none')

    expect(status).toBe(200)
    expect(updates).toHaveLength(1)
    expect(updates[0].writing_rule_status).toBeNull()
    expect(updates[0].writing_rule_check).toBeNull()
  })

  it('leaves the writing-rule pair alone when the submitted body is identical', async () => {
    // A no-op save is not a fix. Clearing on it would ship a dismiss action nobody agreed to.
    const { service, updates } = makeEditService()

    await callEdit(service, BODY_BEFORE)

    expect('writing_rule_status' in updates[0]).toBe(false)
    expect('writing_rule_check' in updates[0]).toBe(false)
  })

  // ─── ENG-392 — the §15 verdict is voided on the SAME event, ASYMMETRICALLY ───

  it('a VIOLATED piece becomes stale_after_violation — it must keep refusing', async () => {
    // Collapsing this one to NULL would make "edit one character, save, publish" strictly cheaper
    // than the clearance path, with the violating sentence intact and no audit row.
    const { service, updates } = makeEditService({ guidelineVerdict: 'violated' })

    const { status } = await callEdit(service, 'A rewritten body.\n\nSources: none')

    expect(status).toBe(200)
    expect(updates[0].guideline_verdict).toBe('stale_after_violation')
    expect(updates[0].guideline_verdict_body_hash).toBeNull()
    // The forensic record survives — only the verdict and its binding are voided.
    expect('guideline_check' in updates[0]).toBe(false)
  })

  it.each(['compliant', 'judge_failed', 'not_applicable'])(
    'a %s verdict collapses to NULL — a stale PASS is as wrong as a stale block',
    async (verdict) => {
      const { service, updates } = makeEditService({ guidelineVerdict: verdict })

      const { status } = await callEdit(service, 'A rewritten body.\n\nSources: none')

      expect(status).toBe(200)
      expect(updates[0].guideline_verdict).toBeNull()
      expect(updates[0].guideline_verdict_body_hash).toBeNull()
    },
  )

  it('a never-judged row is NOT stamped — nothing to void', async () => {
    const { service, updates } = makeEditService({ guidelineVerdict: null })

    await callEdit(service, 'A rewritten body.\n\nSources: none')

    expect('guideline_verdict' in updates[0]).toBe(false)
    expect('guideline_verdict_body_hash' in updates[0]).toBe(false)
  })

  it('an already-stale verdict is not re-stamped on a second edit', async () => {
    const { service, updates } = makeEditService({ guidelineVerdict: 'stale_after_violation' })

    await callEdit(service, 'A rewritten body.\n\nSources: none')

    expect('guideline_verdict' in updates[0]).toBe(false)
  })

  it('leaves the verdict alone when the submitted body is identical', async () => {
    // Same rule as the two pairs above: a no-op save has not made the verdict stale, and voiding on
    // it would let a re-save silently discard a live block.
    const { service, updates } = makeEditService({ guidelineVerdict: 'violated' })

    await callEdit(service, BODY_BEFORE)

    expect('guideline_verdict' in updates[0]).toBe(false)
  })

  it('still saves the edit when only the ENG-371 columns are missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { service, updates } = makeEditService({ failOnWritingRuleColumns: true })

    const { status } = await callEdit(service, 'A rewritten body.\n\nSources: none')

    expect(status).toBe(200)
    expect(updates).toHaveLength(2)
    expect('writing_rule_status' in updates[1]).toBe(false)
    // The OTHER pair's keys survived — a shared retry would have thrown them away with ours.
    expect(updates[1].article_requirements_status).toBeNull()
    expect(updates[1].content).toEqual(updates[0].content)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('writing_rule_* columns are missing'))
    warn.mockRestore()
  })

  it('survives BOTH migrations being unapplied — two retries, one saved edit', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { service, updates } = makeEditService({
      failOnFlagColumns: true,
      failOnWritingRuleColumns: true,
    })

    const { status } = await callEdit(service, 'A rewritten body.\n\nSources: none')

    expect(status).toBe(200)
    expect(updates).toHaveLength(3)
    expect('article_requirements_status' in updates[2]).toBe(false)
    expect('writing_rule_status' in updates[2]).toBe(false)
    expect(updates[2].content).toEqual(updates[0].content)
    // The edit itself never depended on either flag — the article is worth more than the badge.
    expect(updates[2].review_status).toBe('draft')
    warn.mockRestore()
  })
})

describe('the flag is NOT a publish gate (R8, KTD3, AE4)', () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

  // The inverse of `pipeline-content-class.test.ts`'s "every gate-read select names content_class".
  // These columns look exactly like that one — same table, same insert, same guard trigger — and a
  // sweep that treated them alike would convert "please read this" into an unclearable refusal.
  it.each([
    'src/lib/social/verify-ownership.ts', // social/post + x + all three linkedin routes
    'src/lib/agent/agent-tools.ts', // executePublishContent gate select
    'src/app/api/content-feed/[id]/publish/route.ts',
    'src/app/api/social/wordpress/publish/route.ts',
  ])('%s does not read the requirements flag', (rel) => {
    expect(read(rel)).not.toContain('article_requirements')
  })

  it('nothing outside this declared set names the columns at all', () => {
    // An ALLOWLIST rather than a denylist, because the failure mode is a file nobody thought to
    // check. A new reader has to be added here on purpose, which is the moment to ask whether it
    // gates a publish.
    const allowed = new Set([
      'src/lib/content/article-requirements.ts', // the record shape
      'src/lib/content/article-requirements-flag.ts', // the vocabulary
      'src/lib/automation/pipeline.ts', // the only writer
      'src/app/api/content-feed/route.ts', // the badge + filter read
      'src/app/api/content-feed/[id]/edit-text/route.ts', // the clear-on-edit
      // ENG-370 — the opened-article payload, so the attention panel can say IN PLAIN ENGLISH which
      // rule the piece missed. A DISPLAY read: it renders the stored record and decides nothing.
      // Declared here on purpose, which is the moment the question "does it gate a publish?" gets
      // asked — the answer is no, and the gate-read list above is what holds that.
      'src/app/api/content-feed/[id]/detail/route.ts',
      'src/types/content-output.ts', // the row type
      'src/components/workspace/ContentFeedFilters.tsx', // names the column in a COMMENT only
      // ENG-371's vocabulary module. A DOC-COMMENT reference only — it explains that its own NULL
      // semantics follow `article_requirements_status`'s rule. The file imports nothing at all and
      // therefore cannot read a database. The question this allowlist exists to force was asked:
      // it gates nothing.
      'src/lib/content/writing-rule-flag.ts',
      // ENG-548 — the constraint receipt. It names `article_requirements` as a STRING LABEL in the
      // arrival record ("did the CONFIRMED ARTICLE REQUIREMENTS section reach the prompt?"), never
      // as a column. It reads no database at all: its only inputs are the assembled prompt string
      // and the already-resolved constraints. The question this allowlist exists to force was
      // asked — it gates nothing, and by construction it cannot: a missing constraint yields a
      // receipt saying so and the generation proceeds, which is ENG-326's lesson.
      'src/lib/lens/constraint-receipt.ts',
    ])
    const found = execFileSync('git', ['grep', '-l', 'article_requirements', '--', 'src'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    })
      .split('\n')
      .filter(Boolean)
      // Tests may name them freely — they assert, they do not gate.
      .filter((path) => !/\.test\.tsx?$/.test(path) && !path.includes('__tests__/'))
    expect(found.filter((path) => !allowed.has(path))).toEqual([])
  })

  it('the three surfaces that DO read it still do', () => {
    // The inverse assertion: an allowlist proves nothing if the real readers dropped the column.
    expect(read('src/app/api/content-feed/route.ts')).toContain('article_requirements_status')
    expect(read('src/app/api/content-feed/[id]/edit-text/route.ts')).toContain('article_requirements_status')
    expect(read('src/app/api/content-feed/[id]/detail/route.ts')).toContain('article_requirements_status')
  })
})

/**
 * ENG-335 R10 / KTD6 — `news.research_recency` joins the same structural guard, for the same reason.
 *
 * It is an advisory column on a table whose SIBLING columns are read by publish gates: `sources`,
 * `research_posture` and `source_type` all feed real refusals. A consistency sweep that added
 * `research_recency` to a gate's select would convert "here is why this source ranked third" into a
 * publish block with no clearance path — the ranking is a measurement, and a measurement that can
 * refuse a piece stops being one.
 */
describe('news.research_recency is advisory and can never become a gate (ENG-335 R10)', () => {
  const readSource = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

  it.each([
    'src/lib/content/publish-sources.ts', // the sources publish gate
    'src/lib/content/claim-check.ts', // the publish-time claim check
    'src/lib/content/content-class.ts', // factual / factual_unverified / creative
    'src/lib/social/verify-ownership.ts', // the five social publish surfaces
    'src/lib/agent/agent-tools.ts', // executePublishContent's gate select
    'src/app/api/content-feed/[id]/publish/route.ts',
    'src/app/api/social/wordpress/publish/route.ts',
    // ENG-276 — the quality gate WRITES a `dropped` array into this column, so the modules that
    // decide what to drop are the obvious place a future change would start reading it back.
    'src/lib/ai/source-quality.ts',
    'src/lib/ai/research-ranking.ts',
    'src/lib/agent/source-quality-fields.ts',
  ])('%s does not read research_recency', (rel) => {
    expect(readSource(rel)).not.toContain('research_recency')
  })

  it('nothing outside the declared writer/type set names the column at all', () => {
    // An ALLOWLIST, for the reason the sibling guard above gives: the failure mode is a file nobody
    // thought to check, so a new reader has to be added here on purpose — which is the moment to ask
    // whether it gates anything.
    const allowed = new Set([
      'src/lib/ai/research-topic.ts', // the only writer
      'src/types/database.ts', // the row type
      // Event name `research_recency_widened` only — not a column read (ENG-335).
      'src/lib/agent/recency-window-fields.ts',
      // ENG-276: a DOC-COMMENT reference explaining where `DroppedSourceRecord` is persisted to, in a
      // module that imports nothing at all and therefore cannot read a database. Added on purpose,
      // and the question the allowlist exists to force was asked: it gates nothing. Writing to this
      // column is sanctioned — the convention constrains READS ("no gate may ever read it").
      'src/lib/ai/source-quality-types.ts',
    ])
    const found = execFileSync('git', ['grep', '-l', 'research_recency', '--', 'src'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    })
      .split('\n')
      .filter(Boolean)
      .filter((path) => !/\.test\.tsx?$/.test(path) && !path.includes('__tests__/'))
    expect(found.filter((path) => !allowed.has(path))).toEqual([])
  })

  it('the writer still writes it — an allowlist proves nothing if the producer dropped the column', () => {
    expect(readSource('src/lib/ai/research-topic.ts')).toContain('research_recency:')
  })
})

/**
 * ENG-371 — the writing-rule pair joins the SAME structural guard, for the SAME reason.
 *
 * `writing_rule_status` / `writing_rule_check` sit on `content_outputs` beside `content_class`,
 * `guideline_verdict` and `article_requirements_*`. Three of those five ARE read by publish gates.
 * A sweep that "added the new columns to the gate selects like the others" would turn `flagged` —
 * a piece that shipped carrying a breach of a rule its client confirmed, with a human asked to
 * look — into a publish refusal that nothing can clear, because the flag's only exit is a body
 * edit. The ENG-326 incident is the standing evidence for the cost: a length arm that REFUSED
 * destroyed three of Daman's articles in thirteen minutes on 2026-08-17.
 */
describe('the writing-rule flag is NOT a publish gate (ENG-371 R4, KTD1)', () => {
  const readSource = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

  it.each([
    'src/lib/social/verify-ownership.ts', // social/post + x + all three linkedin routes
    'src/lib/agent/agent-tools.ts', // executePublishContent gate select
    'src/app/api/content-feed/[id]/publish/route.ts',
    'src/app/api/social/wordpress/publish/route.ts',
    'src/lib/content/publish-sources.ts',
    'src/lib/content/claim-check.ts',
  ])('%s does not read the writing-rule flag', (rel) => {
    expect(readSource(rel)).not.toContain('writing_rule')
  })

  it('nothing outside this declared set names the columns at all', () => {
    // An ALLOWLIST, not a denylist: the failure mode is a file nobody thought to check. Re-derived
    // from the COLUMN NAME with `git grep`, never from a plan's file list — ENG-326's own review
    // found the edit-text seam missing from exactly such a list.
    const allowed = new Set([
      'src/lib/content/writing-rule-flag.ts', // the vocabulary + the tolerance predicate
      'src/lib/automation/pipeline.ts', // the only writer
      'src/app/api/content-feed/[id]/edit-text/route.ts', // the clear-on-edit
      'src/types/content-output.ts', // the row type
      // NOT the content feed card: ENG-370 puts the operator-facing wording in the DETAIL view, and
      // the feed route never reads these two columns.
      //
      // ENG-370 — the opened-article payload, so the attention panel can quote the offending
      // sentence this record stores. A DISPLAY read: it renders the record and decides nothing. The
      // question this allowlist exists to force was asked at the read site, and the answer is no —
      // the gate-read assertions above are what hold it.
      'src/app/api/content-feed/[id]/detail/route.ts',
    ])
    const found = execFileSync('git', ['grep', '-l', 'writing_rule', '--', 'src'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    })
      .split('\n')
      .filter(Boolean)
      // Tests may name them freely — they assert, they do not gate.
      .filter((path) => !/\.test\.tsx?$/.test(path) && !path.includes('__tests__/'))
    expect(found.filter((path) => !allowed.has(path))).toEqual([])
  })

  it('the two writers still write it — an allowlist proves nothing if the producer dropped it', () => {
    expect(readSource('src/lib/automation/pipeline.ts')).toContain('writing_rule_status')
    expect(readSource('src/app/api/content-feed/[id]/edit-text/route.ts')).toContain('writing_rule_status')
  })
})
