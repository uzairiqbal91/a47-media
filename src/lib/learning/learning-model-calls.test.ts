/**
 * ENG-892 — the learning model calls REACH the model. Staging, 29 Sep: a staff rejection in
 * Torchlight 10 saved the neutral note as its lesson, and the next carousel's lesson check said
 * `lesson_check_failed`, with no distill, self-check, rephrase or judge row in `ai_call_usage`. Every
 * learning call passed `maxRetries: 0`, which `maxRetries` (a count of ATTEMPTS) then read as none:
 * nothing was sent. The client now treats a count below 1 as one attempt
 * (`openrouter-attempt-budget.test.ts`). The unit tests mock `callOpenRouter`, which accepts any count
 * — so these run the REAL client against a stubbed `fetch`.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/platform-learning', () => ({ recordPlatformLearningSignal: vi.fn(async () => ({ status: 'recorded' })) }))

import { recordRejectionLearning } from './record-rejection'
import { enforceLessonsOnCarouselCopy } from './lesson-check'
import { readModelJsonObject } from './lessons'
import type { WorkspaceLesson } from './types'
import { reasonsOf, restoreLessonText } from '../../../scripts/eng892-restore-staff-lesson-text'

const WS = '11111111-1111-4111-8111-111111111111'
const STAFF = '99999999-9999-4999-8999-999999999999'
const OUTPUT = '33333333-3333-4333-8333-333333333333'
const REASON = 'No hashtags in the caption, and keep the headline font the same on every slide.'

/** An OpenRouter chat completion, as the gateway returns it. */
function completion(content: string, finishReason = 'stop') {
  return new Response(JSON.stringify({
    id: 'gen-1',
    model: 'anthropic/claude-haiku-4.5',
    choices: [{ message: { role: 'assistant', content }, finish_reason: finishReason }],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  }), { status: 200, headers: { 'content-type': 'application/json' } })
}

let fetchMock: ReturnType<typeof vi.fn>
const modelRequests = () => fetchMock.mock.calls
  .filter(([url]) => String(url).includes('openrouter.ai'))
  .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as { model: string; messages: Array<{ content: string }> })

/** Just enough PostgREST for `recordRejectionLearning`: the piece, the staff check, the lessons. */
function fakeDb() {
  const inserted: Array<Record<string, unknown>> = []
  const client = {
    rpc: async () => ({ data: true, error: null }),
    from: (table: string) => {
      let insertRow: Record<string, unknown> | null = null
      const chain: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'in', 'order', 'contains']) chain[method] = () => chain
      chain.maybeSingle = async () => ({
        data: table === 'content_outputs'
          ? { content: null, carousel_copy: { caption: 'Gold hits a record. #Gold #Markets', slides: [{ content: { headline: 'Gold hits a record', body: 'Buyers kept coming.' } }] } }
          : null,
        error: null,
      })
      chain.limit = async () => ({ data: [], error: null })
      chain.range = async () => ({ data: [], error: null })
      chain.insert = (row: Record<string, unknown>) => { insertRow = row; return chain }
      chain.single = async () => {
        inserted.push(insertRow!)
        return { data: { id: `rule-${inserted.length}` }, error: null }
      }
      return chain
    },
  }
  return { client: client as never, inserted }
}

beforeEach(() => {
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a staff rejection is distilled by the model (the learning step calls the distiller)', () => {
  it('sends the distill and self-check requests, and saves targeted lessons from a real-shaped reply', async () => {
    fetchMock
      // Haiku, as it often answers: the JSON in a fence.
      .mockResolvedValueOnce(completion('```json\n' + JSON.stringify({
        lessons: [
          { text: 'No hashtags in captions.', targets: ['caption'], bans: [{ field: 'caption', pattern: 'hashtags' }], failure_signature: 'hashtags_in_caption', same_as: null },
          { text: 'Keep the headline typeface identical on every slide.', targets: ['visual'], bans: [], failure_signature: 'inconsistent_heading_font', same_as: null },
        ],
      }) + '\n```'))
      // The self-check, with a sentence around its JSON.
      .mockResolvedValueOnce(completion('Here is my check:\n{"results": [{"n": 1, "faithful": true}, {"n": 2, "faithful": true}]}'))
    const { client, inserted } = fakeDb()

    await recordRejectionLearning({ client, workspaceId: WS, contentOutputId: OUTPUT, createdBy: STAFF, rejectionReason: REASON, refreshSheet: false })

    const requests = modelRequests()
    expect(requests).toHaveLength(2)
    expect(requests[0].model).toBe('anthropic/claude-haiku-4.5')
    expect(requests[0].messages[1].content).toContain(REASON)
    expect(inserted.map((row) => row.rule_text)).toEqual([
      'No hashtags in captions.',
      'Keep the headline typeface identical on every slide.',
    ])
    expect(inserted[0]).toMatchObject({ targets: ['caption'], check_spec: { bans: [{ field: 'caption', pattern: 'hashtags' }] } })
    expect(inserted[1]).toMatchObject({ targets: ['visual'] })
  })

  it('with the model down, a staff lesson is still ACTIONABLE: the reviewer\'s own words, never a note', async () => {
    fetchMock.mockResolvedValue(new Response('{"error":{"message":"upstream"}}', { status: 500 }))
    const { client, inserted } = fakeDb()

    await recordRejectionLearning({ client, workspaceId: WS, contentOutputId: OUTPUT, createdBy: STAFF, rejectionReason: REASON, refreshSheet: false })

    // The distiller and the neutral rephrase were both ASKED (one attempt each).
    expect(modelRequests().length).toBeGreaterThanOrEqual(2)
    expect(inserted).toHaveLength(1)
    expect(inserted[0].rule_text).toBe(`Reviewer's correction, in their words: "${REASON}"`)
    expect(inserted[0]).toMatchObject({ targets: expect.arrayContaining(['caption', 'visual']), check_spec: { bans: [{ pattern: 'hashtags' }] } })
  })
})

/**
 * An in-memory `workspace_learning_rules` that evaluates what `recordRejectionLearning` sends it:
 * workspace and status filters, jsonb `@>` on evidence, conditional updates. `killAtInsert` throws on
 * that insert, as a durable step killed mid-save would stop.
 */
function memoryDb() {
  const rows: Array<Record<string, unknown>> = []
  const state = { inserts: 0, killAtInsert: 0, updates: 0, killAtUpdate: 0 }
  const containsJson = (column: unknown, wanted: unknown): boolean =>
    Array.isArray(column) && Array.isArray(wanted) && wanted.every((item) =>
      column.some((element) => element && typeof element === 'object'
        && Object.entries(item as Record<string, unknown>).every(([key, v]) => (element as Record<string, unknown>)[key] === v)))
  const client = {
    rpc: async () => ({ data: false, error: null }),
    from: (table: string) => {
      const filters: Array<(row: Record<string, unknown>) => boolean> = []
      let op: 'select' | 'insert' | 'update' = 'select'
      let payload: Record<string, unknown> = {}
      let from = 0
      let to = Number.POSITIVE_INFINITY
      const matching = () => rows.filter((row) => filters.every((keep) => keep(row)))
      const chain: Record<string, unknown> = {}
      for (const method of ['select', 'order']) chain[method] = () => chain
      chain.eq = (column: string, value: unknown) => { filters.push((row) => row[column] === value); return chain }
      chain.in = (column: string, values: unknown[]) => { filters.push((row) => values.includes(row[column])); return chain }
      chain.contains = (column: string, text: string) => { const wanted = JSON.parse(text); filters.push((row) => containsJson(row[column], wanted)); return chain }
      chain.limit = (n: number) => { to = n - 1; return chain }
      chain.range = (start: number, end: number) => { from = start; to = end; return chain }
      chain.insert = (row: Record<string, unknown>) => { op = 'insert'; payload = row; return chain }
      chain.update = (values: Record<string, unknown>) => { op = 'update'; payload = values; return chain }
      chain.maybeSingle = async () => table === 'content_outputs'
        ? { data: { content: null, carousel_copy: { caption: 'Gold hits a record. #Gold', slides: [{ content: { headline: 'Gold hits a record', body: 'Buyers kept coming.' } }] } }, error: null }
        : { data: matching()[0] ?? null, error: null }
      chain.single = async () => {
        state.inserts += 1
        if (state.inserts === state.killAtInsert) throw new Error('the step was killed')
        const id = `rule-${rows.length + 1}`
        rows.push({ id, ...payload })
        return { data: { id }, error: null }
      }
      chain.then = (resolve: (value: unknown) => unknown) => {
        if (op === 'update') {
          state.updates += 1
          if (state.updates === state.killAtUpdate) throw new Error('the step was killed')
          const hit = matching()
          for (const row of hit) Object.assign(row, payload)
          return resolve({ data: hit.map((row) => ({ id: row.id })), error: null })
        }
        return resolve({ data: matching().slice(from, to + 1).map((row) => ({ ...row })), error: null })
      }
      return chain
    },
  }
  return { client: client as never, rows, state }
}

describe('a step killed halfway through saving: every lesson is saved exactly once (PR #1257 r2, #1)', () => {
  it('the re-run replays the first answer — never a fresh, differently worded one — and saves what is missing', async () => {
    const answer = {
      lessons: [
        { text: 'No hashtags in captions.', targets: ['caption'], bans: [{ field: 'caption', pattern: 'hashtags' }], failure_signature: 'hashtags_in_caption' },
        { text: 'Keep the headline typeface identical on every slide.', targets: ['visual'], bans: [], failure_signature: 'heading_font' },
        { text: 'Lead the caption with the verified figure.', targets: ['caption'], bans: [], failure_signature: 'weak_lead' },
      ],
    }
    fetchMock
      .mockResolvedValueOnce(completion(JSON.stringify(answer)))
      .mockResolvedValueOnce(completion('{"results": [{"n": 1, "faithful": true}, {"n": 2, "faithful": true}, {"n": 3, "faithful": true}]}'))
      // Were the re-run to ask again, the model would word it differently.
      .mockResolvedValue(completion(JSON.stringify({ lessons: [{ text: 'Avoid hashtags at the end of captions.', targets: ['caption'], bans: [], failure_signature: 'h2' }] })))
    const db = memoryDb()
    const run = () => recordRejectionLearning({ client: db.client, workspaceId: WS, contentOutputId: OUTPUT, createdBy: STAFF, rejectionReason: REASON, refreshSheet: false })

    db.state.killAtInsert = 2
    await run()
    expect(db.rows.map((row) => row.rule_text)).toEqual(['No hashtags in captions.'])
    expect(modelRequests()).toHaveLength(2)

    db.state.killAtInsert = 0
    await run()
    await run()

    expect(modelRequests()).toHaveLength(2)
    expect(db.rows.map((row) => row.rule_text)).toEqual(answer.lessons.map((lesson) => lesson.text))
    expect(db.rows.map((row) => row.hit_count)).toEqual([1, 1, 1])
  })
})

describe('a replayed answer keeps each lesson\'s same_as (PR #1257 r3, #4)', () => {
  it('the replayed lesson merges into the lesson it changes — never a conflicting duplicate', async () => {
    const answer = {
      lessons: [
        { text: 'Lead the caption with the verified figure.', targets: ['caption'], bans: [], failure_signature: 'weak_lead', same_as: null },
        { text: 'Use two brand hashtags.', targets: ['caption'], bans: [], failure_signature: 'hashtags', same_as: 'rule-existing' },
      ],
    }
    fetchMock
      .mockResolvedValueOnce(completion(JSON.stringify(answer)))
      .mockResolvedValueOnce(completion('{"results": [{"n": 1, "faithful": true}, {"n": 2, "faithful": true}]}'))
    const db = memoryDb()
    db.rows.push({
      id: 'rule-existing', client_workspace_id: WS, status: 'applied', rule_text: 'Never use hashtags or emojis',
      failure_signature: 'hashtags', targets: ['caption'], check_spec: { bans: [{ field: 'all', pattern: 'hashtags' }, { field: 'all', pattern: 'emoji' }] },
      hit_count: 3, evidence: [],
    })
    const run = () => recordRejectionLearning({ client: db.client, workspaceId: WS, contentOutputId: OUTPUT, createdBy: STAFF, rejectionReason: REASON, refreshSheet: false })

    // Run 1 inserts lesson 1, then is killed at lesson 2's merge.
    db.state.killAtUpdate = 1
    await run()
    expect(db.rows.map((row) => row.id)).toEqual(['rule-existing', 'rule-2'])

    db.state.killAtUpdate = 0
    await run()

    // The replay merged lesson 2 into the lesson it changes: no third row.
    expect(db.rows).toHaveLength(2)
    expect(db.rows[0]).toMatchObject({ rule_text: 'Use two brand hashtags. No emoji.', hit_count: 4 })
  })
})

describe('the lesson check reaches the judge', () => {
  it('judges with one real request and reads a reply with prose around its JSON', async () => {
    const lesson: WorkspaceLesson = { id: 'l-font', text: 'Keep the headline typeface identical on every slide.', targets: ['copy'], bans: [], realPhotosOnly: false, failureSignature: 'x', hitCount: 1 }
    const loader = await import('./lessons')
    vi.spyOn(loader, 'loadWorkspaceLessons').mockResolvedValue({ ok: true, lessons: [lesson] })
    fetchMock.mockResolvedValueOnce(completion('Sure — here is the result.\n{"results": [{"n": 1, "broken": false, "quote": ""}]}\nLet me know if you need anything else.'))

    const result = await enforceLessonsOnCarouselCopy({
      client: {} as never,
      workspaceId: WS,
      metadata: {},
      carouselCopy: { caption: 'Calm caption.', slides: [{ content: { headline: 'Gold hits a record', body: 'Buyers kept coming.' } }] },
    })

    expect(modelRequests()).toHaveLength(1)
    expect(result?.record).toMatchObject({ status: 'passed', failureReason: null })
  })
})

describe('a model reply is read whatever surrounds its JSON (PR #1257, #4)', () => {
  it.each([
    ['same-line prose before', 'Here is the check: {"results": [{"n": 1, "broken": false}]}'],
    ['a note after', '{"results": [{"n": 1, "broken": false}]} (note: judged on the caption only)'],
    ['a fence and a postscript', '```json\n{"results": [{"n": 1, "broken": false}]}\n```\nHope that helps.'],
    ['braces inside a string', 'Sure. {"results": [{"n": 1, "broken": true, "quote": "a {curly} quote"}]} done'],
    ['a brace that is not JSON first', 'lesson {1}: {"results": [{"n": 1, "broken": false}]}'],
    ['a stray brace that never closes in the prose first (PR #1257 r3, #7)', 'Checking :{ now\n{"results": [{"n": 1, "broken": false}]}'],
  ])('%s', (_label, reply) => {
    expect(readModelJsonObject(reply)).toMatchObject({ results: [{ n: 1 }] })
  })

  it('is null when there is no object at all', () => {
    expect(readModelJsonObject('I cannot help with that.')).toBeNull()
  })
})

describe('the judge answers for every lesson it was sent (PR #1257, #5)', () => {
  it('a reply cut off before the last lesson leaves that lesson unchecked, never passed', async () => {
    const lessons: WorkspaceLesson[] = [
      { id: 'l-font', text: 'Keep the headline typeface identical on every slide.', targets: ['copy'], bans: [], realPhotosOnly: false, failureSignature: 'x', hitCount: 1 },
      { id: 'l-vendor', text: 'Name the vendor in the first line of the caption.', targets: ['caption'], bans: [], realPhotosOnly: false, failureSignature: 'y', hitCount: 1 },
    ]
    const loader = await import('./lessons')
    vi.spyOn(loader, 'loadWorkspaceLessons').mockResolvedValue({ ok: true, lessons })
    // Truncated mid-answer (max_tokens): the repair keeps lesson 1; lesson 2 has no yes/no.
    fetchMock.mockResolvedValueOnce(completion('{"results": [{"n": 1, "broken": false, "quote": ""}, {"n": 2, "bro', 'length'))

    const result = await enforceLessonsOnCarouselCopy({
      client: {} as never,
      workspaceId: WS,
      metadata: {},
      carouselCopy: { caption: 'Calm caption.', slides: [{ content: { headline: 'Gold hits a record', body: 'Buyers kept coming.' } }] },
    })

    expect(modelRequests()).toHaveLength(1)
    expect(result?.record).toMatchObject({ status: 'unchecked', failureReason: 'lesson_check_incomplete', uncheckedLessonIds: ['l-vendor'] })
  })
})

describe('the restore script finds the note however a merge punctuated it (PR #1257 r2, #9, #10)', () => {
  const reasons = "Report revenue in US$'000s, never $$."
  const words = `Reviewer's correction, in their words: "${reasons}"`
  it('replaces the whole note, the exact one or one a change merge re-punctuated', () => {
    expect(restoreLessonText('A reviewer on the A47 team asked for changes to a piece like this; the full note is kept for staff.', reasons)).toBe(words)
    expect(restoreLessonText('Use two brand hashtags. A reviewer on the A47 team asked for changes to a piece like this. The full note is kept for staff.', reasons))
      .toBe(`Use two brand hashtags. ${words}`)
  })

  it('replaces a lone clause of it, and removes the other', () => {
    expect(restoreLessonText('Keep it short. a reviewer on the A47 team asked for changes to a piece like this.', reasons)).toBe(`Keep it short. ${words}`)
  })

  it('never reads a $ in the reviewer\'s words as a replacement pattern', () => {
    const restored = restoreLessonText('A reviewer on the A47 team asked for changes to a piece like this; the full note is kept for staff.', reasons)
    expect(restored).toContain("US$'000s")
    expect(restored).toContain('never $$.')
  })

  it('a merged row: never re-adds what the kept text already states, and stays within 400 characters (PR #1257 r3, #9)', () => {
    const kept = 'Use two brand hashtags. No emoji.'
    const merged = `${kept} A reviewer on the A47 team asked for changes to a piece like this. The full note is kept for staff.`
    const restored = restoreLessonText(merged, 'Use two brand hashtags. Keep the headline font the same on every slide.')
    expect(restored).toBe(`${kept} Reviewer's correction, in their words: "Keep the headline font the same on every slide."`)
    const long = restoreLessonText(merged, 'Keep the headline font the same on every slide and the gold accent under it. '.repeat(10))
    expect(long.length).toBeLessThanOrEqual(400)
  })
})

describe('the restore script reads every reason a note row learned from (PR #1257, #6)', () => {
  it('joins the distinct reasons as separate sentences, in order', () => {
    expect(reasonsOf({
      evidence: [
        { reason: 'No hashtags in the caption' },
        { reason: 'Keep the headline font the same on every slide.' },
        { reason: 'no hashtags in the caption' },
        { triage: 'ENG-892' },
      ],
      origin_reason: 'ignored when the evidence has reasons',
    })).toBe('No hashtags in the caption. Keep the headline font the same on every slide.')
    expect(reasonsOf({ evidence: [], origin_reason: 'Use the gold' })).toBe('Use the gold.')
  })
})

describe('the learning calls state their attempt count plainly (belt and braces)', () => {
  it('pass maxRetries: 1, never 0 — the client clamps 0 to one attempt, but the call site says what it means', () => {
    const dir = join(process.cwd(), 'src/lib/learning')
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))) {
      expect(readFileSync(join(dir, file), 'utf8'), file).not.toMatch(/maxRetries:\s*0\b/)
    }
  })
})
