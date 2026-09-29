import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PostgrestClient } from '@supabase/postgrest-js'

const callOpenRouterMock = vi.fn()
/** finish_reason for the next calls, in order; 'stop' when empty. */
const finishes = vi.hoisted(() => [] as string[])
vi.mock('@/lib/ai/openrouter', () => ({
  callOpenRouter: (...args: unknown[]) => callOpenRouterMock(...args),
  callOpenRouterWithFinishReason: async (...args: unknown[]) => ({
    content: await callOpenRouterMock(...args),
    finishReason: finishes.shift() ?? 'stop',
    model: null,
    usage: null,
  }),
  HAIKU_MODEL: 'anthropic/claude-haiku-4.5',
  parseAIResponse: (raw: string) => JSON.parse(raw),
}))

import {
  bansWholeFormat,
  composeChangedLesson,
  LESSON_CONDITION,
  distillRejectionToLessons,
  findDuplicateLesson,
  lessonKey,
  loadOpenLessons,
  learnedFromRejection,
  losesSpecifics,
  mentionsBanned,
  parseDistilledLessons,
  saveLesson,
  verbatimLesson,
  type OpenLessonRow,
  type OpenLessons,
} from '@/lib/learning/propose-rule'
import type { DistilledLesson } from '@/lib/learning/types'

const PIECE = {
  caption: 'Gemini hits rate limits in production. #AI #Gemini #ProductionAI #AITools',
  slides: [
    { headline: 'Rate limits bite', body: 'Teams hit the ceiling within a week.' },
    { headline: 'What changed', body: 'Quotas were cut for the free tier.' },
  ],
  snippet: '',
}

/** Answer the distiller, then the self-check, in call order. */
function answer(distilled: unknown, selfCheck: unknown = { results: [] }) {
  callOpenRouterMock
    .mockResolvedValueOnce(JSON.stringify(distilled))
    .mockResolvedValueOnce(JSON.stringify(selfCheck))
}

function open(rows: OpenLessonRow[] = [], legacy = false): OpenLessons {
  return { rows, legacy, touched: new Set() }
}

beforeEach(() => {
  callOpenRouterMock.mockReset()
  finishes.length = 0
})

describe('distillRejectionToLessons (ENG-892)', () => {
  it('reads the full reason and the piece, and returns one lesson per fault with targets and bans', async () => {
    answer({
      lessons: [
        {
          text: 'Never put hashtags or emojis in the caption.',
          targets: ['caption'],
          bans: [{ field: 'caption', pattern: 'hashtags' }, { field: 'caption', pattern: 'emoji' }],
          failure_signature: 'hashtags_in_caption',
        },
        {
          text: 'Keep the headline font identical on every slide.',
          targets: ['visual'],
          bans: [],
          failure_signature: 'inconsistent_heading_font',
        },
      ],
    })

    const lessons = await distillRejectionToLessons({
      reason: 'No hashtags or emojis in the caption, ever. Also the headline font changes between slides.',
      piece: PIECE,
    })

    expect(lessons).toHaveLength(2)
    expect(lessons[0]).toMatchObject({
      targets: ['caption'],
      bans: [{ field: 'caption', pattern: 'hashtags' }, { field: 'caption', pattern: 'emoji' }],
    })
    expect(lessons[1]).toMatchObject({ targets: ['visual'], bans: [] })
    const prompt = String(callOpenRouterMock.mock.calls[0][1])
    expect(prompt).toContain('No hashtags or emojis in the caption, ever. Also the headline font changes between slides.')
    expect(prompt).toContain('#AI #Gemini')
    expect(prompt).toContain('Headline: What changed | Body: Quotas were cut for the free tier.')
  })

  it("honours the model's explicit no-ban and never re-infers over it", () => {
    const [explicitNone] = parseDistilledLessons({ lessons: [{ text: 'Never use hashtags.', check: null, failure_signature: 'h' }] })
    expect(explicitNone.bans).toEqual([])
    const [emptyList] = parseDistilledLessons({ lessons: [{ text: 'Never use hashtags.', bans: [], failure_signature: 'h' }] })
    expect(emptyList.bans).toEqual([])
    const [silent] = parseDistilledLessons({ lessons: [{ text: 'Never use hashtags.', failure_signature: 'h' }] })
    expect(silent.bans).toEqual([{ field: 'all', pattern: 'hashtags' }])
  })

  it("refuses Aurum's inverted lesson and keeps the reviewer's own words instead", async () => {
    answer({
      lessons: [{
        text: 'Never generate carousel format content; produce only standard article text unless explicitly requested.',
        targets: ['format'],
        failure_signature: 'carousel_generation_failure',
      }],
    })

    const lessons = await distillRejectionToLessons({ reason: 'complete generation failure', piece: PIECE })

    expect(lessons).toHaveLength(1)
    expect(lessons[0].text).toBe('Reviewer\'s correction, in their words: "complete generation failure"')
    expect(lessons[0].text).not.toMatch(/never generate carousel/i)
  })

  it('drops a lesson the self-check calls unfaithful', async () => {
    answer(
      {
        lessons: [
          { text: 'Lead with the verified number.', targets: ['copy'], failure_signature: 'buried_lead' },
          { text: 'Avoid covering earnings stories.', targets: ['topic'], failure_signature: 'no_earnings' },
        ],
      },
      { results: [{ n: 1, faithful: true }, { n: 2, faithful: false, why: 'never asked' }] },
    )

    const lessons = await distillRejectionToLessons({ reason: 'The number is buried below the lead.', piece: PIECE })

    expect(lessons.map((l) => l.text)).toEqual(['Lead with the verified number.'])
  })

  it('still teaches when the model is down: the reason itself, with its hashtag ban', async () => {
    callOpenRouterMock.mockRejectedValue(new Error('timeout'))

    const lessons = await distillRejectionToLessons({ reason: 'Remove the hashtags from the caption.', piece: PIECE })

    expect(lessons).toHaveLength(1)
    expect(lessons[0].text).toContain('Remove the hashtags from the caption.')
    expect(lessons[0].bans).toEqual([{ field: 'caption', pattern: 'hashtags' }])
  })

  it('never cuts a lesson inside a word, and caps the count at five', () => {
    const long = `${'Keep every slide consistent with the approved brand template. '.repeat(10)}`
    const parsed = parseDistilledLessons({
      lessons: Array.from({ length: 7 }, (_, i) => ({ text: `${long} Variant ${i}`, failure_signature: `sig_${i}` })),
    })
    expect(parsed).toHaveLength(5)
    for (const lesson of parsed) {
      expect(lesson.text.length).toBeLessThanOrEqual(400)
      expect(lesson.text).toMatch(/template\.$/)
    }
  })

  it('every model call fits inside the deadline, and one there is no time for is skipped (PR #1257, #9)', async () => {
    const reason = 'No hashtags in the caption.'
    let clock = 1_000_000
    // 5 s left: less than a call plus the saves' reserve. No call; a staff reviewer keeps their words.
    const [late] = await distillRejectionToLessons({ reason, piece: PIECE, reviewerIsStaff: true, deadlineAt: clock + 5_000, now: () => clock })
    expect(callOpenRouterMock).not.toHaveBeenCalled()
    expect(late.text).toBe(`Reviewer's correction, in their words: "${reason}"`)

    // 10 s left: the distill gets at most 7 s (3 s kept for the saves), then the self-check is skipped.
    callOpenRouterMock.mockImplementationOnce(async () => {
      clock += 6_000
      return JSON.stringify({ lessons: [{ text: 'No hashtags in captions.', targets: ['caption'], bans: [{ field: 'caption', pattern: 'hashtags' }], failure_signature: 'h' }] })
    })
    const lessons = await distillRejectionToLessons({ reason, piece: PIECE, deadlineAt: clock + 10_000, now: () => clock })
    expect(callOpenRouterMock).toHaveBeenCalledOnce()
    expect((callOpenRouterMock.mock.calls[0][2] as { timeout: number }).timeout).toBe(7_000)
    expect(lessons.map((lesson) => lesson.text)).toEqual(['No hashtags in captions.'])
  })

  it('never takes a lesson from a reply cut off by the token cap: the distill falls back, the rephrase keeps the words (PR #1257 r3, #1)', async () => {
    const reason = 'Keep the headline typeface identical on every slide.'
    // The distill's reply ran out of tokens mid-lesson; jsonrepair would have saved "…identical on ev".
    callOpenRouterMock.mockResolvedValueOnce('{"lessons": [{"text": "Keep the headline typeface identical on ev')
    finishes.push('length')
    const [fallback] = await distillRejectionToLessons({ reason, piece: PIECE })
    expect(fallback.text).toBe(`Reviewer's correction, in their words: "${reason}"`)
    expect((callOpenRouterMock.mock.calls[0][2] as { maxTokens: number }).maxTokens).toBeGreaterThanOrEqual(4000)

    // A staff reviewer: the distill fails, the neutral rephrase is cut off — their own words, never half a sentence.
    callOpenRouterMock.mockReset()
    callOpenRouterMock
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce('{"text": "Keep the headline typeface identi')
    finishes.push('length')
    const [staff] = await distillRejectionToLessons({ reason, piece: PIECE, reviewerIsStaff: true })
    expect(staff.text).toBe(`Reviewer's correction, in their words: "${reason}"`)
  })

  it('keeps the verbatim lesson within 400 characters with its closing quote (review round 1, finding 14)', () => {
    const reason = `${'The headline font keeps changing between slides and the colours drift away from the brand. '.repeat(6)}`
    const lesson = verbatimLesson(reason)
    expect(lesson.text.length).toBeLessThanOrEqual(400)
    expect(lesson.text.endsWith('"')).toBe(true)
    expect(lesson.text.startsWith('Reviewer\'s correction, in their words: "')).toBe(true)
    const oneLongWord = verbatimLesson('x'.repeat(500))
    expect(oneLongWord.text.length).toBeLessThanOrEqual(400)
    expect(oneLongWord.text.endsWith('"')).toBe(true)
  })

  it("a STAFF reviewer's fallback lesson stays actionable: a neutral rephrase, else their own words", async () => {
    const reason = 'Honestly this is lazy work, strip the hashtags from the caption.'
    // Distiller down, neutral rephrase answers.
    callOpenRouterMock
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(JSON.stringify({ text: 'Remove the hashtags from the caption.' }))
    const [rephrased] = await distillRejectionToLessons({ reason, piece: PIECE, reviewerIsStaff: true })
    expect(rephrased.text).toBe('Remove the hashtags from the caption.')
    expect(rephrased.text).not.toContain('lazy')
    expect(rephrased.bans).toEqual([{ field: 'caption', pattern: 'hashtags' }])

    // Everything down: the reviewer's own words — what the writer and the checks need — with the
    // reason's ban. (Rejection reasons are visible to the client workspace already.)
    callOpenRouterMock.mockReset()
    callOpenRouterMock.mockRejectedValue(new Error('timeout'))
    const [kept] = await distillRejectionToLessons({ reason, piece: PIECE, reviewerIsStaff: true })
    expect(kept.text).toBe(`Reviewer's correction, in their words: "${reason}"`)
    expect(kept.bans).toEqual([{ field: 'caption', pattern: 'hashtags' }])

    // A client reviewer's own words are theirs to see.
    const [own] = await distillRejectionToLessons({ reason, piece: PIECE, reviewerIsStaff: false })
    expect(own.text).toContain('lazy work')
  })
})

describe('a lesson transfers to the next story (staging 29 Sep: Bursa IPO → a UAE rail story)', () => {
  const REASON = 'The caption just lists figures and ends flat. Open the caption with why this matters to a Malaysian business owner, and close with one plain line on what it means for them.'
  const CONDITIONAL = 'For stories about Malaysian companies or markets: open the caption with why it matters to Malaysian business owners, and close with one plain line on what it means for them.'
  const BURSA = { caption: 'Bursa Malaysia saw 12 IPOs this quarter, raising RM2.1 billion.', slides: [], snippet: '' }

  it('asks for the general case, and an audience only as a condition; the conditional lesson survives both guards', async () => {
    answer(
      { lessons: [{ text: CONDITIONAL, targets: ['caption'], bans: [], failure_signature: 'flat_caption_no_relevance', same_as: null }] },
      { results: [{ n: 1, faithful: true }] },
    )

    const lessons = await distillRejectionToLessons({ reason: REASON, piece: BURSA })

    expect(lessons.map((lesson) => lesson.text)).toEqual([CONDITIONAL])
    expect(bansWholeFormat(CONDITIONAL, REASON)).toBe(false)
    const distill = String(callOpenRouterMock.mock.calls[0][0])
    expect(distill).toContain('State the general case, never the rejected piece\'s own subject: no "this IPO", "this company", "this story", "this piece"')
    expect(distill).toContain('keep it only as an explicit CONDITION at the start that says which stories it is for')
    expect(distill).toContain('in ONE sentence that holds everything the condition governs')
    expect(distill).toContain('"For stories about Malaysian companies or markets: open the caption with why it matters to Malaysian business owners')
    // A ban applies to every piece, so a ban limited to some stories stays text (PR #1261 r1, 3).
    expect(distill).toContain('A ban limited to some stories ("For Saudi stories: no emoji") stays in the lesson text with "bans": [] — "bans" are applied to every piece.')
    const selfCheck = String(callOpenRouterMock.mock.calls[1][0])
    expect(selfCheck).toContain('A lesson that limits itself to the kind of story the reviewer\'s audience or market belongs to')
    expect(selfCheck).toContain('is faithful')
  })

  it('a global ban is kept whatever words open the lesson (PR #1261 r2, 1)', () => {
    const [filed] = parseDistilledLessons({
      lessons: [{ text: 'For all posts: never use hashtags.', targets: ['caption'], bans: [{ field: 'all', pattern: 'hashtags' }], failure_signature: 'h' }],
    })
    expect(filed.bans).toEqual([{ field: 'all', pattern: 'hashtags' }])
    const [inferred] = parseDistilledLessons({ lessons: [{ text: 'For all posts: never use hashtags.', failure_signature: 'h' }] })
    expect(inferred.bans).toEqual([{ field: 'all', pattern: 'hashtags' }])
  })

  it('a condition names a subject; "For all posts:", "For example:" or a bare format is none (PR #1261 r2, 3)', () => {
    for (const condition of ['For stories about Malaysian companies or markets: open the caption.', 'For Malaysian stories: open the caption.']) {
      expect(LESSON_CONDITION.test(condition), condition).toBe(true)
    }
    for (const plain of [
      'For all posts: never use hashtags.', 'For every piece: no exclamation marks.', 'For each slide: one idea.', 'For any story: cite it.',
      'For example: "RM", not "MYR".', 'For instance: name the CEO.', 'If in doubt: leave it out.', 'When writing captions: never use hashtags or emoji.',
      'For captions: use two hashtags.', 'For slides: one font.',
    ]) {
      expect(LESSON_CONDITION.test(plain), plain).toBe(false)
    }
    // Not a condition, so a merge still splits it: the other instruction survives a hashtag change.
    const changed = composeChangedLesson(
      { text: 'For captions: use two brand hashtags, and end with a question.', bans: [], targets: ['caption'] },
      { text: 'Never use hashtags.', targets: ['caption'], bans: [{ field: 'all', pattern: 'hashtags' }], failure_signature: 'h', same_as: 'rule-q' },
    )
    expect(changed.text).toBe('Never use hashtags. End with a question.')
  })

  it('a condition governs its whole sentence, semicolons included (PR #1261 r2, 4)', () => {
    const SEMICOLON = 'For Malaysian stories: open with why it matters to Malaysian business owners; close with one plain line on what it means for them.'
    const changed = composeChangedLesson(
      { text: SEMICOLON, bans: [], targets: ['caption'] },
      { text: 'Never use hashtags in the caption.', targets: ['caption'], bans: [{ field: 'caption', pattern: 'hashtags' }], failure_signature: 'h', same_as: 'rule-s' },
    )
    expect(changed.text).toBe(`Never use hashtags in the caption. ${SEMICOLON}`)
    expect(changed.text).not.toMatch(/(?:^|[.!?]\s+)Close with/)
  })

  it('a conditional ban never lifts a global one: the ban and its sentence survive (PR #1261 r2, 5)', () => {
    const changed = composeChangedLesson(
      { text: 'No emoji in captions.', bans: [{ field: 'caption', pattern: 'emoji' }], targets: ['caption'] },
      { text: 'For Saudi stories: no emoji in the caption.', targets: ['caption'], bans: [], failure_signature: 'e', same_as: 'rule-e' },
    )
    expect(changed.bans).toEqual([{ field: 'caption', pattern: 'emoji' }])
    expect(changed.text).toBe('For Saudi stories: no emoji in the caption. No emoji in captions.')
  })

  it('a merge never detaches a clause from its condition (PR #1261 r1, 4a)', () => {
    // The open conditional lesson, and a change of it that adds a caption hashtag ban.
    const changed = composeChangedLesson(
      { text: CONDITIONAL, bans: [], targets: ['caption'] },
      {
        text: 'For stories about Malaysian companies or markets: open the caption with why it matters to Malaysian business owners. Never use hashtags in the caption.',
        targets: ['caption'], bans: [{ field: 'caption', pattern: 'hashtags' }], failure_signature: 'x', same_as: 'rule-c',
      },
    )
    expect(changed.bans).toEqual([{ field: 'caption', pattern: 'hashtags' }])
    // Before: "…Never use hashtags in the caption. Close with one plain line on what it means for them."
    expect(changed.text).not.toMatch(/(?:^|[.!?]\s+)Close with/)
    expect(changed.text).toContain(CONDITIONAL)
    expect(changed.text.length).toBeLessThanOrEqual(400)
  })

  it('an unconditional restatement never replaces the conditional lesson it restates (PR #1261 r1, 4c)', async () => {
    const UNCONDITIONAL = 'Open the caption with why it matters to Malaysian business owners, and close with one plain line on what it means for them.'
    expect(losesSpecifics(CONDITIONAL, UNCONDITIONAL)).toBe(true)
    // The same condition, reworded around it, is a fair restatement.
    expect(losesSpecifics(CONDITIONAL, CONDITIONAL.replace('open the caption', 'begin the caption'))).toBe(false)

    const updates: Array<Record<string, unknown>> = []
    const client = {
      from: () => {
        const chain: Record<string, unknown> = {}
        for (const method of ['eq', 'select']) chain[method] = () => chain
        chain.update = (values: Record<string, unknown>) => { updates.push(values); return chain }
        chain.then = (resolve: (value: unknown) => unknown) => resolve({ error: null, data: [{ id: 'rule-c' }] })
        return chain
      },
    }
    const row: OpenLessonRow = {
      id: 'rule-c', status: 'applied', rule_text: CONDITIONAL, failure_signature: 'relevance', targets: ['caption'], check_spec: { bans: [] }, hit_count: 1,
    }
    const saved = await saveLesson(client as never, {
      workspaceId: 'ws-1', contentOutputId: 'co', reason: REASON, createdBy: 'u', rejectionKey: 'co:u', open: open([row]),
      lesson: { text: UNCONDITIONAL, targets: ['caption'], bans: [], failure_signature: 'relevance', same_as: null },
    })
    expect(saved).toEqual({ id: 'rule-c', merged: true })
    expect(updates[0]).not.toHaveProperty('rule_text')
    expect(updates[0]).toMatchObject({ hit_count: 2 })
    expect(row.rule_text).toBe(CONDITIONAL)
  })

  it("a staff reviewer's neutral rephrase is held to the same general case", async () => {
    callOpenRouterMock
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(JSON.stringify({ text: CONDITIONAL }))

    const [lesson] = await distillRejectionToLessons({ reason: REASON, piece: BURSA, reviewerIsStaff: true })

    expect(lesson.text).toBe(CONDITIONAL)
    const neutral = String(callOpenRouterMock.mock.calls[1][0])
    expect(neutral).toContain('State the general case, never the rejected piece\'s own subject ("this IPO", "this company", "this story")')
    expect(neutral).toContain('An audience or market the reviewer names is kept only as a condition at the start')
  })
})

describe('bansWholeFormat', () => {
  it('flags a format ban the reviewer never asked for, and allows one they did', () => {
    expect(bansWholeFormat('Preserve modular list structure; do not convert to carousel format.', 'Photo-led, not infographic')).toBe(true)
    expect(bansWholeFormat('Never generate carousel format content.', "Stop making carousels for us, we only want articles")).toBe(false)
    expect(bansWholeFormat('Never make slides with two different headline fonts.', 'fonts differ')).toBe(false)
  })
})

describe('saving: active at once, merged only when it is the same lesson', () => {
  const lesson: DistilledLesson = {
    text: 'Never put hashtags in the caption.',
    targets: ['caption'],
    bans: [{ field: 'caption', pattern: 'hashtags' }],
    failure_signature: 'hashtags_in_caption',
  }

  interface Write { op: string; row: Record<string, unknown>; filters: Array<[string, unknown]> }

  /**
   * Records writes. `insertResult` answers inserts; `updateErrors` answers updates in order;
   * `reload` answers a re-read of the open lessons.
   */
  function recordingClient(options: {
    insertResult?: { data?: unknown; error?: unknown }
    updateErrors?: unknown[]
    /** Per update, in order: did the conditional update match the row (default yes)? */
    updateMatches?: boolean[]
    reload?: OpenLessonRow[]
    /** What a re-read of one row returns, in order. */
    rereads?: Array<OpenLessonRow | null>
  } = {}) {
    const writes: Write[] = []
    const updateErrors = [...(options.updateErrors ?? [])]
    const updateMatches = [...(options.updateMatches ?? [])]
    const rereads = [...(options.rereads ?? [])]
    const client = {
      from: (table: string) => {
        expect(table).toBe('workspace_learning_rules')
        const filters: Array<[string, unknown]> = []
        let pending: { op: string; row: Record<string, unknown> } | null = null
        const chain: Record<string, unknown> = {}
        chain.insert = (row: Record<string, unknown>) => { pending = { op: 'insert', row }; return chain }
        chain.update = (row: Record<string, unknown>) => { pending = { op: 'update', row }; return chain }
        chain.eq = (col: string, val: unknown) => { filters.push([col, val]); return chain }
        chain.in = () => chain
        chain.select = () => chain
        chain.order = () => chain
        chain.limit = async () => ({ data: options.reload ?? [], error: null })
        chain.range = async () => ({ data: options.reload ?? [], error: null })
        chain.maybeSingle = async () => ({ data: rereads.shift() ?? null, error: null })
        chain.single = async () => {
          writes.push({ ...pending!, filters })
          return options.insertResult ?? { data: { id: 'new-rule' }, error: null }
        }
        chain.then = (resolve: (v: unknown) => unknown) => {
          writes.push({ ...pending!, filters })
          const error = updateErrors.shift() ?? null
          const matched = error ? false : updateMatches.shift() ?? true
          return resolve({ error, data: error ? null : matched ? [{ id: 'matched' }] : [] })
        }
        return chain
      },
    }
    return { client: client as never, writes }
  }

  it('inserts a new lesson ACTIVE, with targets, bans, one hit and its evidence', async () => {
    const { client, writes } = recordingClient()

    const saved = await saveLesson(client, {
      workspaceId: 'ws-1', contentOutputId: 'co-1', reason: 'No hashtags.', createdBy: 'user-1', rejectionKey: 'co-1:k', lesson, distilled: [lesson], open: open(),
    })

    expect(saved).toEqual({ id: 'new-rule', merged: false })
    expect(writes[0].op).toBe('insert')
    expect(writes[0].row).toMatchObject({
      status: 'applied',
      origin_reason: 'No hashtags.',
      targets: ['caption'],
      check_spec: { bans: [{ field: 'caption', pattern: 'hashtags' }] },
      hit_count: 1,
      resolved_by: 'user-1',
    })
    expect((writes[0].row.evidence as unknown[])[0]).toMatchObject({
      reason: 'No hashtags.', content_output_id: 'co-1', rejection_key: 'co-1:k',
      lesson_key: 'never put hashtags in the caption',
      distilled: [{ text: lesson.text, targets: ['caption'], bans: [{ field: 'caption', pattern: 'hashtags' }], failure_signature: 'hashtags_in_caption', same_as: null }],
    })
  })

  it('merges a true repeat: newer phrasing, hit count bumped, evidence appended', async () => {
    const { client, writes } = recordingClient()
    const rows: OpenLessonRow[] = [{
      id: 'rule-1', status: 'applied', rule_text: 'Never put hashtags in captions', failure_signature: 'other_tag',
      targets: ['caption'], hit_count: 6, evidence: [{ reason: 'first' }],
    }]

    const saved = await saveLesson(client, {
      workspaceId: 'ws-1', contentOutputId: 'co-2', reason: 'Hashtags again!', createdBy: 'user-2', rejectionKey: 'co-2:k', lesson, open: open(rows),
    })

    expect(saved).toEqual({ id: 'rule-1', merged: true })
    expect(writes[0].op).toBe('update')
    expect(writes[0].row).toMatchObject({ rule_text: lesson.text, hit_count: 7, targets: ['caption'] })
    expect(writes[0].row.evidence).toHaveLength(2)
    // Conditional on the row as it was read: still active, same hit count.
    expect(writes[0].filters).toEqual([['id', 'rule-1'], ['client_workspace_id', 'ws-1'], ['status', 'applied'], ['hit_count', 6]])
  })

  it('never merges two different lessons that share a failure tag (the CEO name vs the revenue figure)', async () => {
    const ceo: OpenLessonRow = {
      id: 'rule-ceo', status: 'applied', rule_text: "Always give the CEO's full name on first mention.",
      failure_signature: 'factual_errors', targets: ['copy'],
    }
    const revenue: DistilledLesson = {
      text: 'Always state which year a revenue figure refers to.',
      targets: ['copy'], bans: [], failure_signature: 'factual_errors',
    }
    expect(findDuplicateLesson([ceo], revenue)).toBeNull()

    const { client, writes } = recordingClient()
    const saved = await saveLesson(client, {
      workspaceId: 'ws-1', contentOutputId: 'co-3', reason: 'Wrong year on revenue.', createdBy: 'u', rejectionKey: 'co-3:k', lesson: revenue, open: open([ceo]),
    })
    expect(saved).toEqual({ id: 'new-rule', merged: false })
    expect(writes.map((write) => write.op)).toEqual(['insert'])
  })

  it('shows the distiller the open lessons, so it can name the one a new lesson restates', async () => {
    answer({ lessons: [{ text: 'Use at most two hashtags.', targets: ['caption'], bans: [], failure_signature: 'h', same_as: 'rule-h' }] })
    const [softer] = await distillRejectionToLessons({
      reason: 'Two hashtags are fine now.', piece: PIECE, existing: [{ id: 'rule-h', text: 'Never use hashtags' }],
    })
    expect(String(callOpenRouterMock.mock.calls[0][1])).toContain('[rule-h] Never use hashtags')
    expect(softer.same_as).toBe('rule-h')
  })

  it('needs the same targets too: similar words about a different stage are a different lesson', () => {
    const visual: OpenLessonRow = { id: 'v', status: 'applied', rule_text: 'Keep headline font consistent on every carousel slide', failure_signature: 'a', targets: ['visual'] }
    expect(findDuplicateLesson([visual], {
      text: 'Keep headline wording consistent on every carousel slide', targets: ['copy'], bans: [], failure_signature: 'b',
    })).toBeNull()
  })

  it('within one rejection, two lessons never merge into one row', async () => {
    const { client, writes } = recordingClient()
    const existing: OpenLessonRow = { id: 'rule-1', status: 'applied', rule_text: 'Never put hashtags in the caption.', failure_signature: 'x', targets: ['caption'] }
    const lessons = open([existing])
    await saveLesson(client, { workspaceId: 'ws-1', contentOutputId: 'co', reason: 'r', createdBy: 'u', rejectionKey: 'co:k', lesson, open: lessons })
    await saveLesson(client, {
      workspaceId: 'ws-1', contentOutputId: 'co', reason: 'r', createdBy: 'u', rejectionKey: 'co:k', open: lessons,
      lesson: { ...lesson, text: 'Never put any hashtags in the caption.' },
    })
    expect(writes.map((write) => write.op)).toEqual(['update', 'insert'])
  })

  it('on a change the NEW lesson governs what it talks about: "never use hashtags" → "use at most two hashtags" lifts the ban (finding 10)', async () => {
    const { client, writes } = recordingClient()
    const row: OpenLessonRow = {
      id: 'rule-h', status: 'applied', rule_text: 'Never use hashtags in the caption', failure_signature: 'hashtags',
      targets: ['caption'], check_spec: { bans: [{ field: 'all', pattern: 'hashtags' }] }, hit_count: 2,
    }
    // The distiller was shown the open lessons and named the hashtag policy this one updates.
    const softer: DistilledLesson = { text: 'Use at most two hashtags in the caption', targets: ['caption'], bans: [], failure_signature: 'hashtags', same_as: 'rule-h' }
    expect(findDuplicateLesson([row], softer)?.id).toBe('rule-h')
    await saveLesson(client, { workspaceId: 'ws-1', contentOutputId: 'co', reason: 'Two tags are fine.', createdBy: 'u', rejectionKey: 'co:1', lesson: softer, open: open([row]) })
    expect(writes[0].row).toMatchObject({ rule_text: 'Use at most two hashtags in the caption.', check_spec: { bans: [] } })
  })

  it("a change keeps everything the older lesson said about anything else, and records before/after (round 2, #6)", async () => {
    const { client, writes } = recordingClient()
    const row: OpenLessonRow = {
      id: 'rule-he', status: 'applied', rule_text: 'Never use hashtags or emojis', failure_signature: 'hashtags',
      targets: ['caption'], check_spec: { bans: [{ field: 'all', pattern: 'hashtags' }, { field: 'all', pattern: 'emoji' }] }, hit_count: 4,
      evidence: [{ reason: 'first' }],
    }
    const brand: DistilledLesson = { text: 'Use two brand hashtags', targets: ['caption'], bans: [], failure_signature: 'hashtags', same_as: 'rule-he' }
    const saved = await saveLesson(client, {
      workspaceId: 'ws-1', contentOutputId: 'co-7', reason: 'Add our two brand hashtags.', createdBy: 'u', rejectionKey: 'co-7:k', lesson: brand, open: open([row]),
    })
    expect(saved).toEqual({ id: 'rule-he', merged: true })
    const written = writes[0].row
    // The hashtag ban is lifted (the new lesson asks for hashtags); the emoji ban survives, in words too.
    expect(written.check_spec).toEqual({ bans: [{ field: 'all', pattern: 'emoji' }] })
    expect(written.rule_text).toBe('Use two brand hashtags. No emoji.')
    expect(written.hit_count).toBe(5)
    const evidence = written.evidence as Array<Record<string, unknown>>
    expect(evidence).toHaveLength(2)
    expect(evidence[1]).toMatchObject({
      rejection_key: 'co-7:k',
      change: {
        before: { text: 'Never use hashtags or emojis', bans: [{ field: 'all', pattern: 'hashtags' }, { field: 'all', pattern: 'emoji' }] },
        after: { text: 'Use two brand hashtags. No emoji.', bans: [{ field: 'all', pattern: 'emoji' }] },
      },
    })
  })

  it('a change keeps the older lesson\'s other instructions too', async () => {
    const { client, writes } = recordingClient()
    const row: OpenLessonRow = {
      id: 'rule-c', status: 'applied', rule_text: 'Never use hashtags, and keep captions under three sentences.', failure_signature: 'hashtags',
      targets: ['caption'], check_spec: { bans: [{ field: 'all', pattern: 'hashtags' }] },
    }
    const brand: DistilledLesson = { text: 'Use two brand hashtags', targets: ['caption'], bans: [], failure_signature: 'hashtags', same_as: 'rule-c' }
    await saveLesson(client, { workspaceId: 'ws-1', contentOutputId: 'co', reason: 'r', createdBy: 'u', rejectionKey: 'co:c', lesson: brand, open: open([row]) })
    expect(writes[0].row.rule_text).toBe('Use two brand hashtags. Keep captions under three sentences.')
    expect(writes[0].row.check_spec).toEqual({ bans: [] })
  })

  it("a changed hashtag rule never drops the old lesson's unrelated caption instruction (round 3, #3)", () => {
    const composed = composeChangedLesson(
      { text: 'Never use hashtags, and end the caption with a question.', bans: [{ field: 'all', pattern: 'hashtags' }], targets: ['caption'] },
      { text: 'Use two brand hashtags in the caption', targets: ['caption'], bans: [], failure_signature: 'hashtags' },
    )
    expect(composed.text).toBe('Use two brand hashtags in the caption. End the caption with a question.')
    expect(composed.bans).toEqual([])
  })

  it('a hex colour or "#1" is not a hashtag: it neither lifts a hashtag ban nor drops a clause (round 3, #5)', () => {
    expect(mentionsBanned('Set headlines in #C9A227', 'hashtags')).toBe(false)
    expect(mentionsBanned('Lead with the #1 fact', 'hashtags')).toBe(false)
    expect(mentionsBanned('Tag #Dubai once', 'hashtags')).toBe(true)
    expect(mentionsBanned('Use two hashtags', 'hashtags')).toBe(true)
    const composed = composeChangedLesson(
      { text: 'Never use hashtags. Headlines in #C9A227.', bans: [{ field: 'all', pattern: 'hashtags' }], targets: ['caption', 'visual'] },
      { text: 'Headlines in #C9A227 gold, always', targets: ['visual'], bans: [], failure_signature: 'colour' },
    )
    expect(composed.bans).toEqual([{ field: 'all', pattern: 'hashtags' }])
    expect(composed.text).toContain('Never use hashtags')
  })

  it('a restatement keeps every ban either lesson carried', async () => {
    const { client, writes } = recordingClient()
    const row: OpenLessonRow = {
      id: 'rule-r', status: 'applied', rule_text: 'Never put hashtags in the caption.', failure_signature: 'x',
      targets: ['caption'], check_spec: { bans: [{ field: 'caption', pattern: 'hashtags' }, { field: 'all', pattern: 'emoji' }] },
    }
    await saveLesson(client, { workspaceId: 'ws-1', contentOutputId: 'co', reason: 'r', createdBy: 'u', rejectionKey: 'co:r', lesson, open: open([row]) })
    expect(writes[0].row.check_spec).toEqual({ bans: [{ field: 'caption', pattern: 'hashtags' }, { field: 'all', pattern: 'emoji' }] })
    expect((writes[0].row.evidence as Array<Record<string, unknown>>)[0]).not.toHaveProperty('change')
  })

  it('two concurrent rejections with the same reason make one active lesson: the loser merges (finding 11)', async () => {
    const winner: OpenLessonRow = { id: 'rule-won', status: 'applied', rule_text: lesson.text, failure_signature: 'x', targets: ['caption'], hit_count: 1 }
    const { client, writes } = recordingClient({
      insertResult: { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "workspace_learning_rules_active_key_uidx"' } },
      reload: [winner],
    })

    const saved = await saveLesson(client, {
      workspaceId: 'ws-1', contentOutputId: 'co-9', reason: 'No hashtags.', createdBy: 'u2', rejectionKey: 'co-9:k', lesson, open: open(),
    })

    expect(saved).toEqual({ id: 'rule-won', merged: true })
    expect(writes.map((write) => write.op)).toEqual(['insert', 'update'])
    expect(writes[1].row).toMatchObject({ hit_count: 2 })
    expect(lessonKey('Never put hashtags in the caption.')).toBe(lessonKey('never put HASHTAGS in the caption'))
  })

  it("keeps the row's own text when the newer phrasing is already another active lesson's", async () => {
    const { client, writes } = recordingClient({ updateErrors: [{ code: '23505', message: 'duplicate key' }] })
    const row: OpenLessonRow = { id: 'rule-1', status: 'applied', rule_text: 'Never put hashtags in captions', failure_signature: 'x', targets: ['caption'], hit_count: 3 }
    const saved = await saveLesson(client, { workspaceId: 'ws-1', contentOutputId: 'co', reason: 'r', createdBy: 'u', rejectionKey: 'co:k', lesson, open: open([row]) })
    expect(saved).toEqual({ id: 'rule-1', merged: true })
    expect(writes[1].row).not.toHaveProperty('rule_text')
    expect(writes[1].row).toMatchObject({ hit_count: 4 })
  })

  it('merges into the lesson already in force before a dormant copy of it', () => {
    const dormant: OpenLessonRow = { id: 'old', status: 'proposed', rule_text: lesson.text, failure_signature: 'x' }
    const active: OpenLessonRow = { id: 'live', status: 'applied', rule_text: lesson.text, failure_signature: 'x' }
    expect(findDuplicateLesson([dormant, active], lesson)?.id).toBe('live')
  })

  it("never merges into a dormant proposed row, so Aurum's never-approved format ban is never activated (round 3, #4)", async () => {
    const { client, writes } = recordingClient()
    // Aurum, pre-ENG-892: proposed, never approved, and it bans the carousel format.
    const dormant: OpenLessonRow = {
      id: 'aurum-dormant', status: 'proposed', failure_signature: 'heading_font', targets: ['visual'],
      rule_text: 'Keep the Aurum gold headline font on every slide; produce only standard article text unless explicitly requested.',
    }
    const repeat: DistilledLesson = {
      text: 'Keep the Aurum gold headline font on every slide.', targets: ['visual'], bans: [], failure_signature: 'heading_font', same_as: 'aurum-dormant',
    }
    expect(findDuplicateLesson([dormant], repeat)).toBeNull()
    const saved = await saveLesson(client, { workspaceId: 'ws-1', contentOutputId: 'co', reason: 'The headline font changes between slides.', createdBy: 'u', rejectionKey: 'co:a', lesson: repeat, open: open([dormant]) })
    expect(saved).toEqual({ id: 'new-rule', merged: false })
    expect(writes.map((write) => write.op)).toEqual(['insert'])
    expect(writes[0].row).toMatchObject({ rule_text: repeat.text })
    expect(dormant.status).toBe('proposed')
  })

  it('never writes a composed lesson that bans a whole format the reviewer never banned (round 3, #4)', async () => {
    const { client, writes } = recordingClient()
    const active: OpenLessonRow = {
      id: 'rule-f', status: 'applied', failure_signature: 'hashtags', targets: ['caption'], hit_count: 2,
      rule_text: 'Never use hashtags; produce only standard article text unless explicitly requested.',
      check_spec: { bans: [{ field: 'all', pattern: 'hashtags' }] },
    }
    const brand: DistilledLesson = { text: 'Use two brand hashtags', targets: ['caption'], bans: [], failure_signature: 'hashtags', same_as: 'rule-f' }
    const saved = await saveLesson(client, { workspaceId: 'ws-1', contentOutputId: 'co', reason: 'Add our two brand hashtags.', createdBy: 'u', rejectionKey: 'co:f', lesson: brand, open: open([active]) })
    expect(saved).toEqual({ id: 'new-rule', merged: false })
    expect(writes.map((write) => write.op)).toEqual(['insert'])
  })

  it('an UNDO between the read and the merge is never overwritten or re-activated (round 3, #11)', async () => {
    const row: OpenLessonRow = {
      id: 'rule-u', status: 'applied', rule_text: 'Never put hashtags in captions', failure_signature: 'x', targets: ['caption'], hit_count: 3,
    }
    // The conditional update matches nothing: the client undid the lesson after it was read.
    const { client, writes } = recordingClient({
      updateMatches: [false],
      rereads: [{ ...row, status: 'reverted' }],
    })
    const saved = await saveLesson(client, { workspaceId: 'ws-1', contentOutputId: 'co', reason: 'r', createdBy: 'u', rejectionKey: 'co:u', lesson, open: open([row]) })

    expect(writes.map((write) => write.op)).toEqual(['update', 'insert'])
    expect(writes[0].filters).toContainEqual(['status', 'applied'])
    expect(writes[0].filters).toContainEqual(['hit_count', 3])
    // The undone row is left alone; the rejection is stored as its own lesson.
    expect(saved).toEqual({ id: 'new-rule', merged: false })
    expect(row.status).toBe('reverted')
  })

  it('a concurrent merge between the read and the write is re-read and counted on top, never lost (round 3, #11)', async () => {
    const row: OpenLessonRow = {
      id: 'rule-c', status: 'applied', rule_text: 'Never put hashtags in captions', failure_signature: 'x', targets: ['caption'], hit_count: 3,
      evidence: [{ reason: 'a' }],
    }
    const { client, writes } = recordingClient({
      updateMatches: [false, true],
      rereads: [{ ...row, hit_count: 4, evidence: [{ reason: 'a' }, { reason: 'b' }] }],
    })
    const saved = await saveLesson(client, { workspaceId: 'ws-1', contentOutputId: 'co', reason: 'c', createdBy: 'u', rejectionKey: 'co:c', lesson, open: open([row]) })
    expect(saved).toEqual({ id: 'rule-c', merged: true })
    expect(writes[1].filters).toContainEqual(['hit_count', 4])
    expect(writes[1].row).toMatchObject({ hit_count: 5 })
    expect(writes[1].row.evidence).toHaveLength(3)
  })

  it('a restatement keeps the older text when only it holds a specific: the Aurum gold #C9A227 (round 3, #12)', async () => {
    const { client, writes } = recordingClient()
    const row: OpenLessonRow = {
      id: 'rule-g', status: 'applied', failure_signature: 'colour', targets: ['visual'], hit_count: 1,
      rule_text: 'Set every headline in the Aurum gold #C9A227 on a black background.', check_spec: { bans: [] },
    }
    const vaguer: DistilledLesson = {
      text: 'Set every headline in the Aurum gold on a black background.', targets: ['visual'], bans: [], failure_signature: 'colour',
    }
    expect(losesSpecifics(row.rule_text, vaguer.text)).toBe(true)
    expect(losesSpecifics(vaguer.text, row.rule_text)).toBe(false)
    const saved = await saveLesson(client, { workspaceId: 'ws-1', contentOutputId: 'co', reason: 'r', createdBy: 'u', rejectionKey: 'co:g', lesson: vaguer, open: open([row]) })
    expect(saved).toEqual({ id: 'rule-g', merged: true })
    expect(writes[0].row).not.toHaveProperty('rule_text')
    expect(writes[0].row).toMatchObject({ hit_count: 2 })
    expect(row.rule_text).toContain('#C9A227')
  })

  it('keys a Hindi or vowelled-Arabic lesson the way it is stored, and finds the winner of a race by that key (round 3, #13)', async () => {
    const hindi = 'कैप्शन में हैशटैग न डालें।'
    expect(lessonKey(hindi)).toBe(lessonKey('कैप्शन में हैशटैग न डालें'))
    expect(lessonKey(hindi)).toContain('कैप्शन')
    const arabic = 'لا تَسْتَخْدِمْ الوُسوم في التعليق.'
    expect(lessonKey(arabic)).toBe(lessonKey('لا تَسْتَخْدِمْ الوُسوم  في التعليق'))
    expect(lessonKey(arabic)).toContain('تَسْتَخْدِمْ')

    const hindiLesson: DistilledLesson = { text: hindi, targets: ['caption'], bans: [], failure_signature: 'h' }
    const winner: OpenLessonRow = {
      id: 'rule-hi', status: 'applied', rule_text: 'कैप्शन में हैशटैग न डालें', rule_key: lessonKey(hindi), failure_signature: 'h', targets: ['caption'], hit_count: 1,
    }
    const { client, writes } = recordingClient({
      insertResult: { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "workspace_learning_rules_active_key_uidx"' } },
      reload: [winner],
    })
    const saved = await saveLesson(client, { workspaceId: 'ws-1', contentOutputId: 'co', reason: 'r', createdBy: 'u', rejectionKey: 'co:hi', lesson: hindiLesson, open: open() })
    expect(writes[0].row).toMatchObject({ rule_key: lessonKey(hindi) })
    expect(saved).toEqual({ id: 'rule-hi', merged: true })
  })

  it('loads open lessons active first, then most-repeated, then most recent, page by page (round 2, #13)', async () => {
    const orders: Array<[string, unknown]> = []
    const ranges: Array<[number, number]> = []
    const page = (n: number, offset: number) => Array.from({ length: n }, (_, i) => ({ id: `r${offset + i}`, status: 'applied', rule_text: `t${offset + i}`, failure_signature: 's' }))
    const client = {
      from: () => {
        const chain: Record<string, unknown> = {}
        chain.select = () => chain
        chain.eq = () => chain
        chain.in = () => chain
        chain.order = (col: string, opts: unknown) => { orders.push([col, opts]); return chain }
        chain.range = async (from: number, to: number) => { ranges.push([from, to]); return { data: from === 0 ? page(1000, 0) : page(3, 1000), error: null } }
        return chain
      },
    }
    const loaded = await loadOpenLessons(client as never, 'ws-1')
    expect(loaded.rows).toHaveLength(1003)
    expect(ranges).toEqual([[0, 999], [1000, 1999]])
    // `id` last: a total order, so paging never skips or repeats a row (round 3, #15).
    expect(orders.slice(0, 4)).toEqual([
      ['status', { ascending: true }],
      ['hit_count', { ascending: false }],
      ['last_seen_at', { ascending: false }],
      ['id', { ascending: true }],
    ])
  })

  it('writes the pre-ENG-892 columns only while the migration is not applied', async () => {
    const { client, writes } = recordingClient()
    await saveLesson(client, {
      workspaceId: 'ws-1', contentOutputId: 'co-1', reason: 'r', createdBy: 'u', rejectionKey: 'co-1:k', lesson, open: open([], true),
    })
    expect(writes[0].row).toMatchObject({ status: 'applied', rule_text: lesson.text })
    expect(writes[0].row).not.toHaveProperty('targets')
    expect(writes[0].row).not.toHaveProperty('evidence')
  })
})

/**
 * Round 3, #1 and PR #1257 #9 — the idempotency guard, through the REAL PostgREST client: the URL it
 * builds, evaluated the way PostgREST evaluates `cs.` on a jsonb column (`@>`); and it is PER LESSON,
 * so a step killed halfway saves only the lessons still missing on its re-run.
 */
describe('learnedFromRejection builds a filter PostgREST accepts, and reads what each lesson saved', () => {
  const ANSWER = [
    { text: 'No hashtags in captions.', targets: ['caption'], bans: [{ field: 'caption', pattern: 'hashtags' }], failure_signature: 'h' },
    { text: 'Keep the headline typeface identical on every slide.', targets: ['visual'], bans: [], failure_signature: 'f' },
  ]
  const ROWS = [
    { id: 'rule-1', client_workspace_id: 'ws-1', evidence: [{ reason: 'a', rejection_key: 'co-1:aaaa', lesson_key: 'no hashtags in captions', distilled: ANSWER }] },
    {
      id: 'rule-2', client_workspace_id: 'ws-1', evidence: [
        { reason: 'b', rejection_key: 'co-1:done', lesson_key: 'no hashtags in captions', distilled: ANSWER },
        { reason: 'b', rejection_key: 'co-1:done', lesson_key: 'keep the headline typeface identical on every slide', distilled: ANSWER },
      ],
    },
    { id: 'rule-3', client_workspace_id: 'ws-1', evidence: [{ reason: 'c', rejection_key: 'co-1:old' }] },
  ]
  /** jsonb `@>` for an array of objects: every object on the right is contained in some element. */
  const containsJson = (column: unknown, value: unknown): boolean =>
    Array.isArray(column) && Array.isArray(value) && value.every((wanted) =>
      column.some((element) => element && typeof element === 'object'
        && Object.entries(wanted as Record<string, unknown>).every(([key, v]) => (element as Record<string, unknown>)[key] === v)))

  function realClient(urls: string[]) {
    const fetch = async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      urls.push(url.toString())
      const filter = url.searchParams.get('evidence') ?? ''
      if (!filter.startsWith('cs.')) return new Response(JSON.stringify({ message: 'bad filter' }), { status: 400 })
      let wanted: unknown
      try {
        wanted = JSON.parse(filter.slice(3))
      } catch {
        // PostgREST refuses what is not valid JSON for a jsonb column: "invalid input syntax for type json".
        return new Response(JSON.stringify({ code: '22P02', message: 'invalid input syntax for type json' }), { status: 400 })
      }
      const workspace = (url.searchParams.get('client_workspace_id') ?? '').replace(/^eq\./, '')
      const rows = ROWS.filter((row) => row.client_workspace_id === workspace && containsJson(row.evidence, wanted))
      return new Response(JSON.stringify(rows.map(({ id, evidence }) => ({ id, evidence }))), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new PostgrestClient('http://db.test/rest/v1', { fetch: fetch as typeof globalThis.fetch }) as never
  }

  it('finds what a rejection saved by content, with the answer to replay and the rows it touched', async () => {
    const urls: string[] = []
    const partial = await learnedFromRejection(realClient(urls), 'ws-1', 'co-1:aaaa')
    expect(partial).toMatchObject({ complete: false, savedKeys: new Set(['no hashtags in captions']), rowIds: new Set(['rule-1']) })
    expect(partial.distilled?.map((lesson) => lesson.text)).toEqual(ANSWER.map((lesson) => lesson.text))
    expect((await learnedFromRejection(realClient(urls), 'ws-1', 'co-1:done')).complete).toBe(true)
    // Saved before content keys were recorded: the whole rejection counts as taught.
    expect((await learnedFromRejection(realClient(urls), 'ws-1', 'co-1:old')).complete).toBe(true)
    expect(await learnedFromRejection(realClient(urls), 'ws-1', 'co-1:none')).toEqual({ complete: false, distilled: null, savedKeys: new Set(), rowIds: new Set() })
    const filter = new URL(urls[0]).searchParams.get('evidence')
    expect(filter).toBe('cs.[{"rejection_key":"co-1:aaaa"}]')
    expect(filter).not.toContain('[object Object]')
  })
})
