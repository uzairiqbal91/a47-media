/**
 * ENG-893 — the server decides, before the ordinary article rescue, whether a carousel is made from
 * the operator's own copy (reads only), then writes ONE grounding article per draft per conversation
 * after the call's free validations.
 *
 * The operator's words come from `loadOperatorWords` (tested in operator-brief.test.ts); here they are
 * the production messages themselves, in the shape that loader returns.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { OperatorWordsLoaded } from '@/lib/content/operator-brief'

const words = vi.hoisted(() => ({ value: null as OperatorWordsLoaded | null }))
vi.mock('@/lib/content/operator-brief', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/operator-brief')>()),
  loadOperatorWords: vi.fn(async () => words.value),
}))
// ENG-978 — the reports attached in the conversation, as the server read them at upload.
const attachedDocuments = vi.hoisted(() => ({ value: [] as Array<{ name: string; text: string }> | null, reads: 0 }))
vi.mock('@/lib/agent/chat-documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agent/chat-documents')>()),
  loadConversationDocumentTexts: vi.fn(async () => {
    attachedDocuments.reads += 1
    return attachedDocuments.value
  }),
}))

import {
  decideOwnCopy,
  ownCopyApprovalRefusal,
  ownCopyFallbackRefusal,
  ownCopyRefusalHint,
  ownCopyUnresolvedRefusal,
  persistOwnCopyArticle,
  type OwnCopyDecision,
  type OwnCopyGroundingInput,
} from '@/lib/agent/own-copy-grounding'
import { operatorAnswersFromTranscript } from '@/lib/agent/clarifying-questions'
import { AURUM_DRAFT, AURUM_N26_MESSAGE, AURUM_N27_MESSAGE } from '@/lib/content/__tests__/fixtures/eng890-operator-requests'
import {
  ONLY_MY_FIGURES_ANSWER,
  ONLY_MY_FIGURES_COPY,
  ONLY_MY_FIGURES_MESSAGE,
  ONLY_MY_FIGURES_TURN_2,
  ONLY_MY_FIGURES_TURN_3,
} from '@/lib/content/__tests__/fixtures/eng977-only-my-figures'

const ACTOR = '60000000-0000-4000-8000-000000000006'
const WS = '50000000-0000-4000-8000-000000000005'
const CONVERSATION = 'conversation-1'
const EDGE_SOURCE = {
  url: 'https://theedgemalaysia.com/node/771234',
  title: 'Three companies set for ACE Market debuts on Bursa Malaysia',
  source_name: 'The Edge Malaysia',
  excerpt: 'Butterfield FB plans to raise RM72 million in its ACE Market listing on Bursa Malaysia.',
  excerpt_v: 2,
}
const EDGE_RESEARCH = {
  news_id: 'research-1',
  source_type: 'user_topic',
  publisher_id: ACTOR,
  title: 'Three companies set for ACE Market debuts on Bursa Malaysia',
  summary: 'Butterfield FB, United Asiapac and Pioneer Heat plan ACE Market listings.',
  search_keyword: 'Bursa Malaysia listed companies everyday businesses',
  deep_research_article: 'Bursa Malaysia will see three ACE Market debuts; Butterfield FB plans to raise RM72 million.',
  sources: [EDGE_SOURCE],
}
const PRESS_RELEASE = 'Aurum Capital today announced record quarterly revenue of RM48 million, up 22% year on year. '
  + 'In our view, the results show the strength of our regional strategy. The company also opened a new office in Penang '
  + 'and expects to hire forty more staff across its three offices by the end of the year.'

type Row = Record<string, unknown>

function operatorWords(parts: Partial<OperatorWordsLoaded> & { message: string }): OperatorWordsLoaded {
  return {
    brief: parts.message,
    context: null,
    plannedHeadline: null,
    requestMessages: [],
    earlierMessages: [],
    requestAnswers: [],
    conversationAnswers: [],
    readFailed: false,
    ...parts,
  }
}

const detailOf = (row: Row) => (row.article_detail_json as { own_copy?: Row } | undefined)?.own_copy ?? {}

/** A `news` table that applies `.eq` filters (including the jsonb `->>` keys) and records every write. */
function fakeClient(
  seed: Row[] = [],
  options: { readError?: boolean; workspaceName?: string; jurisdiction?: string | null; brandReadError?: boolean; kitClaims?: string[] } = {},
) {
  const rows: Row[] = seed.map((row) => ({ created_at: '2026-09-28T00:00:00Z', ...row }))
  const inserted: Row[] = []
  const updated: Row[] = []
  const cell = (row: Row, column: string) => {
    if (column === 'article_detail_json->own_copy->>key') return detailOf(row).key
    if (column === 'article_detail_json->own_copy->>conversation') return detailOf(row).conversation
    return row[column]
  }
  const client = {
    from(table: string) {
      // ENG-980 — the brand's names and whether it is a regulated client.
      if (table === 'client_workspaces' || table === 'compliance_workspace_config') {
        const single = async () => (options.brandReadError
          ? { data: null, error: { message: 'database offline' } }
          : { data: table === 'client_workspaces' ? { name: options.workspaceName ?? 'Aurum Story / Stephanie', brand_kits: { brand_claims: options.kitClaims ?? [] } } : options.jurisdiction ? { jurisdiction: options.jurisdiction } : null, error: null })
        const chain: Row = { select: () => chain, eq: () => chain, maybeSingle: single }
        return chain
      }
      if (table !== 'news') throw new Error(`unexpected table ${table}`)
      const filters: Array<[string, unknown]> = []
      let ascending = false
      const matching = () => rows
        .filter((row) => filters.every(([column, value]) => cell(row, column) === value))
        .sort((a, b) => (ascending ? 1 : -1) * String(a.created_at).localeCompare(String(b.created_at)))
      const failure = { data: null, error: { message: 'database offline' } }
      const query: Row = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          filters.push([column, value])
          return query
        },
        or: () => query,
        order: (_column: string, order?: { ascending?: boolean }) => {
          ascending = order?.ascending === true
          return query
        },
        limit: () => query,
        maybeSingle: async () => (options.readError ? failure : { data: matching()[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => resolve(options.readError ? failure : { data: matching(), error: null }),
        insert: async (row: Row) => {
          const stored = { created_at: `2026-09-29T0${inserted.length}:00:00Z`, ...row }
          rows.push(stored)
          inserted.push(stored)
          return { error: null }
        },
        update: (patch: Row) => ({
          eq: async (column: string, value: unknown) => {
            const row = rows.find((candidate) => candidate[column] === value)
            if (row) Object.assign(row, patch)
            updated.push({ [column]: value, ...patch })
            return { error: null }
          },
        }),
      }
      return query
    },
  }
  return { client: client as never, rows, inserted, updated }
}

function input(overrides: Partial<OwnCopyGroundingInput> = {}): OwnCopyGroundingInput {
  return {
    actorUserId: ACTOR,
    workspaceId: WS,
    taskId: 'task-1',
    conversationId: CONVERSATION,
    modality: 'carousel',
    operatorCopy: AURUM_DRAFT,
    opinionReframed: false,
    suppliedArticleId: null,
    latestResearchArticleId: null,
    ...overrides,
  }
}

async function ground(client: never, decision: OwnCopyDecision) {
  if (decision.kind !== 'own_copy') throw new Error(`expected own copy, got ${JSON.stringify(decision)}`)
  const persisted = await persistOwnCopyArticle(client, decision.plan)
  if (!persisted.ok) throw new Error(persisted.message)
  return persisted.articleNewsId
}

beforeEach(() => {
  words.value = operatorWords({ message: AURUM_N26_MESSAGE })
})

describe('Stephanie\'s draft (Aurum n=26): always made from her copy', () => {
  it('research found nothing: an operator_copy article grounds the run, with the draft, NO sources, a neutral subject, out of every pool', async () => {
    const { client, inserted } = fakeClient()
    const decision = await decideOwnCopy(client, input())
    expect(inserted).toHaveLength(0) // deciding writes nothing
    const newsId = await ground(client, decision)

    expect(inserted).toHaveLength(1)
    expect(inserted[0]).toMatchObject({
      news_id: newsId,
      source_type: 'operator_copy',
      publisher_id: ACTOR,
      client_workspace_id: WS,
      sources: [],
      research_posture: 'evergreen',
      editor_approved: false,
      search_keyword: 'Bursa Malaysia',
      title: 'Own copy: Bursa Malaysia',
    })
    expect(inserted[0].deep_research_article).toContain('built something that now employs hundreds of people')
    expect(detailOf(inserted[0])).toMatchObject({ draft: AURUM_DRAFT, supporting_research: '', conversation: CONVERSATION })
  })

  it('n=27 "Retry the carousel": a ~4.5k draft one message earlier still verifies, read whole, never the 3k context', async () => {
    const longDraft = Array.from({ length: 6 }, () => AURUM_DRAFT.replace(/\n+/g, ' ')).join('\n\n')
    expect(longDraft.length).toBeGreaterThan(4_000)
    const earlier = `I want a thought provoking storytelling carousel from Stephanie's own experience. Here is the copy:\n\n${longDraft}`
    words.value = operatorWords({ message: AURUM_N27_MESSAGE, earlierMessages: [earlier], context: earlier.slice(0, 3_000) })
    const { client } = fakeClient()
    expect((await decideOwnCopy(client, input({ operatorCopy: longDraft.slice(0, 6_000) }))).kind).toBe('own_copy')
  })

  it('the LATEST research found one supporting source about the draft: it is attached, and its write-up backs the facts', async () => {
    const { client, inserted } = fakeClient([EDGE_RESEARCH])
    const decision = await decideOwnCopy(client, input({ latestResearchArticleId: 'research-1' }))
    expect(decision).toMatchObject({ kind: 'own_copy', plan: { supportingArticleId: 'research-1' } })
    await ground(client, decision)
    // The FULL persisted shape: excerpt and version intact for the publish-time reader.
    expect(inserted[0].sources).toEqual([EDGE_SOURCE])
    expect(detailOf(inserted[0])).toMatchObject({ supporting_research: EDGE_RESEARCH.deep_research_article, supporting_article_id: 'research-1' })
  })

  it('research that is NOT about the draft backs nothing: tariff research with a founder\'s story cites no source', async () => {
    const founder = 'I opened my first bakery in Ipoh with one oven and a borrowed van. Twelve years later we bake for '
      + 'forty cafés, and every loaf still starts at four in the morning. Craft scales if you let people own it.'
    words.value = operatorWords({ message: `A storytelling carousel from my own experience:\n\n${founder}` })
    const tariffs = {
      news_id: 'research-tariffs',
      source_type: 'user_topic',
      publisher_id: ACTOR,
      title: 'Malaysia data-centre electricity tariffs to rise in 2027',
      summary: 'TNB sets new tariff bands for hyperscale operators.',
      search_keyword: 'data centre electricity tariffs',
      sources: [{ url: 'https://www.thestar.com.my/business/tariffs', title: 'Tariffs rise' }],
    }
    const { client, inserted } = fakeClient([tariffs])
    await ground(client, await decideOwnCopy(client, input({ operatorCopy: founder, latestResearchArticleId: 'research-tariffs' })))
    expect(inserted[0].sources).toEqual([])
  })

  it('a reframed opinion carries no sources, even with a verified article to hand (R12)', async () => {
    const { client, inserted } = fakeClient([EDGE_RESEARCH])
    await ground(client, await decideOwnCopy(client, input({ latestResearchArticleId: 'research-1', opinionReframed: true })))
    expect(inserted[0].sources).toEqual([])
  })

  it('a social-only research set backs nothing', async () => {
    const social = { ...EDGE_RESEARCH, news_id: 'social-1', sources: [{ url: 'https://x.com/a/status/1', title: 'Bursa Malaysia listings' }] }
    const { client, inserted } = fakeClient([social])
    await ground(client, await decideOwnCopy(client, input({ latestResearchArticleId: 'social-1' })))
    expect(inserted[0].sources).toEqual([])
  })
})

describe('ONE row per draft per conversation, across turns', () => {
  it('turn 1 makes it with its sources; turn 2 "Retry the carousel" (no research) reuses that row and keeps them', async () => {
    const four = [1, 2, 3, 4].map((index) => ({ ...EDGE_SOURCE, url: `https://theedgemalaysia.com/node/${index}` }))
    const { client, inserted } = fakeClient([{ ...EDGE_RESEARCH, sources: four }])
    const first = await ground(client, await decideOwnCopy(client, input({ latestResearchArticleId: 'research-1' })))
    expect(inserted[0].sources).toEqual(four)

    words.value = operatorWords({ message: AURUM_N27_MESSAGE, earlierMessages: [AURUM_N26_MESSAGE] })
    const retry = await ground(client, await decideOwnCopy(client, input({ taskId: 'task-2' })))
    expect(retry).toBe(first)
    expect(inserted).toHaveLength(1)
  })

  it('new research that backs the same draft UPDATES its row\'s support', async () => {
    const { client, inserted, updated } = fakeClient([EDGE_RESEARCH])
    const first = await ground(client, await decideOwnCopy(client, input()))
    expect(inserted[0].sources).toEqual([])
    const again = await ground(client, await decideOwnCopy(client, input({ taskId: 'task-2', latestResearchArticleId: 'research-1' })))
    expect(again).toBe(first)
    expect(updated[0]).toMatchObject({ news_id: first, sources: [EDGE_SOURCE] })
  })

  it('review round 3, finding 10 — a turn with NO support never wipes the support the row already has', async () => {
    const { client, rows, updated } = fakeClient([EDGE_RESEARCH])
    const first = await ground(client, await decideOwnCopy(client, input({ latestResearchArticleId: 'research-1' })))
    // Turn 2's plan carries no support (as when the row is past the ten this conversation's check
    // reads back, or its stored support is social-only).
    const decision = await decideOwnCopy(client, input({ taskId: 'task-2' }))
    if (decision.kind !== 'own_copy') throw new Error('expected own copy')
    const persisted = await persistOwnCopyArticle(client, { ...decision.plan, supportingArticleId: null, sources: [] })
    expect(persisted).toEqual({ ok: true, articleNewsId: first })
    expect(updated).toHaveLength(0)
    expect(rows.find((row) => row.news_id === first)).toMatchObject({ sources: [EDGE_SOURCE] })
  })

  it('review round 3, finding 10 — two rows sharing a key: the OLDEST is always the one reused', async () => {
    const { client, rows } = fakeClient()
    const decision = await decideOwnCopy(client, input())
    if (decision.kind !== 'own_copy') throw new Error('expected own copy')
    const own = { ...decision.plan.fields, source_type: 'operator_copy', publisher_id: ACTOR, sources: [] }
    rows.push({ ...own, news_id: 'older', created_at: '2026-09-27T00:00:00Z' }, { ...own, news_id: 'newer', created_at: '2026-09-28T00:00:00Z' })
    expect(await persistOwnCopyArticle(client, decision.plan)).toEqual({ ok: true, articleNewsId: 'older' })
  })

  it('a REVISED draft in a follow-up builds from the NEW draft: a new row, never the old one', async () => {
    const { client, inserted } = fakeClient()
    const first = await ground(client, await decideOwnCopy(client, input()))
    const revised = AURUM_DRAFT.replace('three listed companies', 'four listed companies').replace('That\'s worth paying attention to.', 'Pay attention.')
    // Turn 2 says nothing about "storytelling": the revision of this conversation's own-copy piece is enough.
    words.value = operatorWords({ message: `Here is a tighter version:\n\n${revised}`, earlierMessages: [AURUM_N26_MESSAGE] })
    const second = await ground(client, await decideOwnCopy(client, input({ taskId: 'task-2', operatorCopy: revised })))
    expect(second).not.toBe(first)
    expect(detailOf(inserted[1]).draft).toBe(revised)
  })

  it('review round 3, finding 5 — the newest explicit ask for a report overrides a revision, same draft or not', async () => {
    const { client } = fakeClient()
    await ground(client, await decideOwnCopy(client, input()))
    const revised = AURUM_DRAFT.replace('three listed companies', 'four listed companies')
    for (const copy of [AURUM_DRAFT, revised]) {
      words.value = operatorWords({ message: `Now make it a news carousel instead:\n\n${copy}`, earlierMessages: [AURUM_N26_MESSAGE] })
      expect(await decideOwnCopy(client, input({ taskId: 'task-2', operatorCopy: copy }))).toMatchObject({ kind: 'not_own_copy', reason: 'not_asked' })
    }
  })
})

describe('the ask comes from the operator\'s own words, across their turns', () => {
  it('ask in turn 1, draft in turn 2, "go ahead" in turn 3 → made', async () => {
    words.value = operatorWords({
      message: 'go ahead',
      requestMessages: ['Make me a storytelling carousel from my own experience. I will paste the copy next.', AURUM_DRAFT],
      earlierMessages: [AURUM_DRAFT, 'Make me a storytelling carousel from my own experience. I will paste the copy next.'],
    })
    const { client } = fakeClient()
    expect((await decideOwnCopy(client, input())).kind).toBe('own_copy')
  })

  it('the agent\'s question never counts: "Is this a storytelling piece?" → "No, it\'s a news report" is not an ask', async () => {
    words.value = operatorWords({
      message: `Make a carousel from my notes:\n\n${AURUM_DRAFT}`,
      requestAnswers: operatorAnswersFromTranscript('- Is this a storytelling piece? → No, it\'s a news report'),
    })
    const { client } = fakeClient()
    expect(await decideOwnCopy(client, input())).toMatchObject({ kind: 'not_own_copy', reason: 'not_asked' })

    words.value = operatorWords({
      message: `Make a carousel from my notes:\n\n${AURUM_DRAFT}`,
      requestAnswers: operatorAnswersFromTranscript('- What kind of piece? → Yes, from my own experience'),
    })
    expect((await decideOwnCopy(client, input())).kind).toBe('own_copy')
  })

  it('a press release that says "In our view", pasted with "make a news carousel from this", is not an opinion ask', async () => {
    words.value = operatorWords({ message: `Make a news carousel from this:\n\n${PRESS_RELEASE}` })
    const { client } = fakeClient()
    const decision = await decideOwnCopy(client, input({ operatorCopy: PRESS_RELEASE }))
    expect(decision).toMatchObject({ kind: 'not_own_copy', reason: 'not_asked' })
    expect(ownCopyRefusalHint(decision)).toMatch(/reframe_as_opinion/)
    // ...until the operator chooses the reframe.
    expect((await decideOwnCopy(client, input({ operatorCopy: PRESS_RELEASE, opinionReframed: true }))).kind).toBe('own_copy')
  })

  it('an EARLIER turn\'s storytelling ask never turns this turn\'s pasted press release into opinion', async () => {
    words.value = operatorWords({
      message: `Now a news carousel from this press release:\n\n${PRESS_RELEASE}`,
      requestMessages: [AURUM_N26_MESSAGE],
      earlierMessages: [AURUM_N26_MESSAGE],
    })
    const { client } = fakeClient()
    expect(await decideOwnCopy(client, input({ operatorCopy: PRESS_RELEASE }))).toMatchObject({ kind: 'not_own_copy', reason: 'not_asked' })
  })
})

describe('ENG-977 — "use only my figures, no web search" is made from their figures on the first call', () => {
  it('turn 1 (with their answer to the agent\'s question): own copy, grounded on their figures alone — no research, no sources', async () => {
    words.value = operatorWords({
      message: ONLY_MY_FIGURES_MESSAGE,
      requestAnswers: [ONLY_MY_FIGURES_ANSWER],
      conversationAnswers: [ONLY_MY_FIGURES_ANSWER],
    })
    const { client, inserted } = fakeClient()
    const decision = await decideOwnCopy(client, input({ operatorCopy: ONLY_MY_FIGURES_COPY }))
    expect(decision.kind).toBe('own_copy')
    if (decision.kind !== 'own_copy') return
    expect(decision.plan.supportingArticleId).toBeNull()
    expect(decision.plan.sources).toEqual([])
    await ground(client, decision)
    expect(inserted).toHaveLength(1)
    // Every figure is kept in the draft the writer and the claim check read.
    const draft = String(detailOf(inserted[0]).draft)
    for (const figure of ['1.24M', '87.9K', '327', '196', '131', '486.3K', '+3,428%']) expect(draft).toContain(figure)
  })

  it('turns 2 and 3 ("Just do it from the above text", "Do it") are the same ask', async () => {
    const { client } = fakeClient()
    words.value = operatorWords({
      message: ONLY_MY_FIGURES_TURN_2,
      requestMessages: [ONLY_MY_FIGURES_MESSAGE],
      earlierMessages: [ONLY_MY_FIGURES_MESSAGE],
    })
    expect((await decideOwnCopy(client, input({ taskId: 'task-2', operatorCopy: ONLY_MY_FIGURES_COPY }))).kind).toBe('own_copy')
    words.value = operatorWords({
      message: ONLY_MY_FIGURES_TURN_3,
      requestMessages: [ONLY_MY_FIGURES_MESSAGE, ONLY_MY_FIGURES_TURN_2],
      earlierMessages: [ONLY_MY_FIGURES_TURN_2, ONLY_MY_FIGURES_MESSAGE],
    })
    expect((await decideOwnCopy(client, input({ taskId: 'task-3', operatorCopy: ONLY_MY_FIGURES_COPY }))).kind).toBe('own_copy')
  })

  it('the refusal for copy nobody asked to use never sends the model to research past a "no research" instruction', () => {
    const notAsked: OwnCopyDecision = { kind: 'not_own_copy', reason: 'not_asked', operator: null }
    expect(ownCopyRefusalHint(notAsked)).toMatch(/no research/i)
  })
})

describe('the draft is found wherever the operator supplied it', () => {
  it('given as an answer to ask_operator', async () => {
    words.value = operatorWords({
      message: 'Make a storytelling carousel from my own experience',
      conversationAnswers: operatorAnswersFromTranscript(`- Please paste your draft → ${AURUM_DRAFT}`),
    })
    const { client } = fakeClient()
    expect((await decideOwnCopy(client, input())).kind).toBe('own_copy')
  })

  it('and nowhere else: copy the operator never supplied is not their own copy', async () => {
    words.value = operatorWords({ message: 'Make a storytelling carousel from my own experience' })
    const { client, inserted } = fakeClient()
    const decision = await decideOwnCopy(client, input())
    expect(decision).toMatchObject({ kind: 'not_own_copy', reason: 'not_operators_words' })
    expect(ownCopyUnresolvedRefusal(decision)).toMatch(/VERBATIM/)
    expect(inserted).toHaveLength(0)
  })
})

describe('the draft checks run only when the operator asked for their own copy', () => {
  it('a news carousel with a one-line hook (ENG-890) is not asked: no draft check, the existing path', async () => {
    const hook = 'What changes on Monday morning after you list?'
    words.value = operatorWords({ message: `A news carousel on what listing means for a company. Open with "${hook}"` })
    const { client } = fakeClient()
    const decision = await decideOwnCopy(client, input({ operatorCopy: hook }))
    expect(decision).toMatchObject({ kind: 'not_own_copy', reason: 'not_asked' })
    expect(ownCopyUnresolvedRefusal(decision)).toBeNull()
  })

  it('a storytelling ask with only a one-liner: not a draft (and, with no article, the model is told to ask for it)', async () => {
    const oneLiner = 'Make a storytelling carousel for Stephanie about everyday businesses behind Bursa tickers.'
    words.value = operatorWords({ message: oneLiner })
    const { client } = fakeClient()
    const decision = await decideOwnCopy(client, input({ operatorCopy: oneLiner }))
    expect(decision).toMatchObject({ kind: 'not_own_copy', reason: 'not_a_draft' })
    expect(ownCopyUnresolvedRefusal(decision)).toMatch(/Ask them for their draft/)
  })

  it('a text piece, a call with no task, and a task row that does not exist never qualify (and are never retried)', async () => {
    const { client } = fakeClient()
    expect((await decideOwnCopy(client, input({ modality: 'text' }))).kind).toBe('not_own_copy')
    expect(await decideOwnCopy(client, input({ taskId: null }))).toMatchObject({ kind: 'not_own_copy', reason: 'unverifiable' })
    words.value = null
    expect(await decideOwnCopy(client, input())).toMatchObject({ kind: 'not_own_copy', reason: 'unverifiable' })
  })
})

describe('failures are retried, never read as refusals', () => {
  it('a failed read of the operator\'s words, of this conversation\'s own-copy rows, or of the support is a read error', async () => {
    words.value = { ...operatorWords({ message: AURUM_N26_MESSAGE }), readFailed: true }
    expect((await decideOwnCopy(fakeClient().client, input())).kind).toBe('read_error')
    words.value = operatorWords({ message: AURUM_N26_MESSAGE })
    expect((await decideOwnCopy(fakeClient([], { readError: true }).client, input({ latestResearchArticleId: 'research-1' }))).kind).toBe('read_error')
  })
})

describe('copy that is not own copy never lands on an EARLIER own-copy article', () => {
  it('refuses pointing FORWARD to their newest draft, never back to remaking the old one; a failed read is retryable', async () => {
    const earlier = { news_id: 'own-1', source_type: 'operator_copy', publisher_id: ACTOR }
    const { client } = fakeClient([earlier, EDGE_RESEARCH])
    const notAsked: OwnCopyDecision = { kind: 'not_own_copy', reason: 'not_asked', operator: null }
    const refused = await ownCopyFallbackRefusal(client, notAsked, 'own-1', ACTOR)
    expect(refused).toMatchObject({ kind: 'refuse' })
    expect(refused?.message).toMatch(/new or revised draft, pass it VERBATIM/)
    expect(refused?.message).not.toMatch(/remake/)
    expect(await ownCopyFallbackRefusal(client, notAsked, 'research-1', ACTOR)).toBeNull()
    expect(await ownCopyFallbackRefusal(client, { kind: 'not_own_copy', reason: 'no_operator_copy', operator: null }, 'own-1', ACTOR)).toBeNull()
    expect(await ownCopyFallbackRefusal(fakeClient([], { readError: true }).client, notAsked, 'own-1', ACTOR)).toMatchObject({ kind: 'read_error' })
    // Review round 3, finding 3 — when the own-copy check itself could not read, an ordinary article is
    // the soft path; landing on an own-copy row is retried, never built on.
    const unread: OwnCopyDecision = { kind: 'read_error', message: 'could not read; retry the run' }
    expect(await ownCopyFallbackRefusal(client, unread, 'research-1', ACTOR)).toBeNull()
    expect(await ownCopyFallbackRefusal(client, unread, 'own-1', ACTOR)).toEqual(unread)
  })
})

describe('only a person approves own copy with a flagged claim', () => {
  it('the agent never approves own_copy_unsupported, on any turn; every other class is untouched', () => {
    expect(ownCopyApprovalRefusal('own_copy_unsupported')).toMatch(/only a person may approve it/)
    expect(ownCopyApprovalRefusal('own_copy')).toBeNull()
    expect(ownCopyApprovalRefusal('factual')).toBeNull()
  })
})

describe('ENG-975 — "exact copy, do not change anything" makes their copy the piece, word for word', () => {
  const EXACT_MESSAGE = `Make a carousel for Aurum Story from this. Exact copy, do not change anything.\n\n${AURUM_DRAFT}`

  it('is an own-copy ask on its own, and the grounding row says exact', async () => {
    words.value = operatorWords({ message: EXACT_MESSAGE })
    const { client, inserted } = fakeClient()
    const decision = await decideOwnCopy(client, input())
    expect(decision.kind).toBe('own_copy')
    await ground(client, decision)
    expect(detailOf(inserted[0])).toMatchObject({ draft: AURUM_DRAFT, exact: true })
  })

  it('asked for exactly after a first piece of the same draft: a new row, so the ask takes effect', async () => {
    const { client, inserted } = fakeClient()
    await ground(client, await decideOwnCopy(client, input()))
    words.value = operatorWords({ message: 'Use my copy word for word this time.', earlierMessages: [AURUM_N26_MESSAGE] })
    await ground(client, await decideOwnCopy(client, input()))
    expect(inserted).toHaveLength(2)
    expect(detailOf(inserted[0]).exact).toBeUndefined()
    expect(detailOf(inserted[1]).exact).toBe(true)
  })

  it('a storytelling ask alone is not exact', async () => {
    const { client, inserted } = fakeClient()
    await ground(client, await decideOwnCopy(client, input()))
    expect(detailOf(inserted[0]).exact).toBeUndefined()
  })

  it('ENG-1163 — "Use only this copy" is exact, so the writer does not rewrite the sentences', async () => {
    words.value = operatorWords({
      message: `Use only this copy. No web search. Make a 5-slide LinkedIn carousel.\n\n${AURUM_DRAFT}`,
    })
    const { client, inserted } = fakeClient()
    const decision = await decideOwnCopy(client, input())
    expect(decision.kind).toBe('own_copy')
    await ground(client, decision)
    expect(detailOf(inserted[0]).exact).toBe(true)
  })
})

describe('ENG-978 — a passage of a report the operator attached is their own copy', () => {
  const REPORT_TEXT = 'Social Growth Report, Q3 2026. Followers rose 18% to 24,000 across Instagram and LinkedIn. '
    + 'Engagement held at 4.2%, while video views doubled to 310,000. Three of the five campaigns beat their target, '
    + 'and the newsletter added 1,150 subscribers. The strongest month was August, when the brand film reached 95,000 people. '
    + 'Next quarter the team will test two posts a day on LinkedIn and a weekly founder video.'
  const PASSAGE = REPORT_TEXT.slice(REPORT_TEXT.indexOf('Followers'), REPORT_TEXT.indexOf('Next quarter')).trim()

  beforeEach(() => {
    attachedDocuments.value = [{ name: 'Social Growth Report.pdf', text: REPORT_TEXT }]
    attachedDocuments.reads = 0
  })

  it('"make a carousel from this report": no separate ask needed — the report is their material', async () => {
    words.value = operatorWords({ message: 'Make a carousel from this report' })
    const { client, inserted } = fakeClient()
    const decision = await decideOwnCopy(client, input({ operatorCopy: PASSAGE }))
    expect(decision.kind).toBe('own_copy')
    await ground(client, decision)
    // The figures the writer, the number check and the claim check read are the report's.
    const draft = String(detailOf(inserted[0]).draft)
    for (const figure of ['18%', '24,000', '4.2%', '310,000', '1,150', '95,000']) expect(draft).toContain(figure)
  })

  it('"only use its figures": the ask and the words both come right', async () => {
    words.value = operatorWords({ message: 'make a carousel from this report, only use its figures' })
    const { client } = fakeClient()
    expect((await decideOwnCopy(client, input({ operatorCopy: PASSAGE }))).kind).toBe('own_copy')
  })

  it('"here\'s our report on Q3" names the document — it is not an ask for reporting', async () => {
    words.value = operatorWords({ message: "Here's our report on Q3, make a carousel from it" })
    const { client } = fakeClient()
    expect((await decideOwnCopy(client, input({ operatorCopy: PASSAGE }))).kind).toBe('own_copy')
  })

  it('an older news ask in the conversation does not override the newest message about their report', async () => {
    words.value = operatorWords({
      message: "Here's our report on Q3, make a carousel from it",
      requestMessages: ['Make a news carousel about bank rates'],
      earlierMessages: ['Make a news carousel about bank rates'],
    })
    const { client } = fakeClient()
    expect((await decideOwnCopy(client, input({ operatorCopy: PASSAGE }))).kind).toBe('own_copy')
  })

  it('their explicit ask for a news report still governs', async () => {
    words.value = operatorWords({ message: 'Make a news carousel about this report' })
    const { client } = fakeClient()
    const decision = await decideOwnCopy(client, input({ operatorCopy: PASSAGE }))
    expect(decision).toMatchObject({ kind: 'not_own_copy', reason: 'not_asked' })
  })

  it('copy the model wrote itself is still refused, report or not', async () => {
    words.value = operatorWords({ message: 'make a carousel from this report, only use its figures' })
    const { client } = fakeClient()
    const invented = 'Our audience exploded this quarter thanks to a bold new strategy. We tripled reach, won two awards '
      + 'and signed four new partners. That proves the plan is working better than anyone expected, and next year will be bigger still.'
    const decision = await decideOwnCopy(client, input({ operatorCopy: invented }))
    expect(decision).toMatchObject({ kind: 'not_own_copy', reason: 'not_operators_words' })
  })

  it('no report attached: unchanged — no ask is not own copy', async () => {
    attachedDocuments.value = []
    words.value = operatorWords({ message: 'Make a carousel from this report' })
    const { client } = fakeClient()
    expect(await decideOwnCopy(client, input({ operatorCopy: PASSAGE }))).toMatchObject({ kind: 'not_own_copy', reason: 'not_asked' })
  })

  it('a failed read of the reports is treated as none (the ordinary path), never as their words', async () => {
    attachedDocuments.value = null
    words.value = operatorWords({ message: 'Make a carousel from this report' })
    const { client } = fakeClient()
    expect(await decideOwnCopy(client, input({ operatorCopy: PASSAGE }))).toMatchObject({ kind: 'not_own_copy', reason: 'not_asked' })
  })

  it('reports are not read when their messages settle it', async () => {
    words.value = operatorWords({ message: ONLY_MY_FIGURES_MESSAGE, conversationAnswers: [ONLY_MY_FIGURES_ANSWER] })
    const { client } = fakeClient()
    expect((await decideOwnCopy(client, input({ operatorCopy: ONLY_MY_FIGURES_COPY }))).kind).toBe('own_copy')
    expect(attachedDocuments.reads).toBe(0)
  })
})

describe('ENG-980 — a short statement the operator wrote about their own brand is their copy', () => {
  const COFFEE = 'We make the best coffee in Dubai.'
  const t10 = { workspaceName: 'Torchlight 10' }

  it('Torchlight 10 "say we make the best coffee in Dubai": own copy, labelled Opinion on the grounding row, no research', async () => {
    words.value = operatorWords({ message: 'say we make the best coffee in Dubai' })
    const { client } = fakeClient([], t10)
    const decision = await decideOwnCopy(client, input({ operatorCopy: COFFEE }))
    expect(decision.kind).toBe('own_copy')
    if (decision.kind !== 'own_copy') return
    expect(decision.plan.sources).toEqual([])
    expect(decision.plan.fields.article_detail_json.own_copy.brand_claims).toEqual([{ text: COFFEE, kind: 'opinion', origin: 'operator' }])
  })

  it('"our app cuts reporting time in half": a product claim', async () => {
    words.value = operatorWords({ message: 'Make a carousel: our app cuts reporting time in half' })
    const { client } = fakeClient([], t10)
    const decision = await decideOwnCopy(client, input({ operatorCopy: 'Our app cuts reporting time in half.' }))
    expect(decision.kind === 'own_copy' && decision.plan.fields.article_detail_json.own_copy.brand_claims)
      .toEqual([{ text: 'Our app cuts reporting time in half.', kind: 'product_claim', origin: 'operator' }])
  })

  it('Aurum "guaranteed returns": taken as their copy but never labelled — it stays checked, so a person must approve it', async () => {
    words.value = operatorWords({ message: 'post that we offer guaranteed returns of 12% a year' })
    const { client } = fakeClient([], { workspaceName: 'Aurum (mirror)' })
    const decision = await decideOwnCopy(client, input({ operatorCopy: 'We offer guaranteed returns of 12% a year.' }))
    expect(decision.kind).toBe('own_copy')
    if (decision.kind !== 'own_copy') return
    const detail = decision.plan.fields.article_detail_json.own_copy
    expect(detail.brand_claims).toBeUndefined()
    expect(detail.brand_claims_checked).toEqual([
      { text: 'We offer guaranteed returns of 12% a year.', reason: 'sensitive', words: ['guaranteed', 'returns'] },
    ])
  })

  it('a regulated client: no short-statement path at all (every claim checked, the existing path)', async () => {
    words.value = operatorWords({ message: 'say we make the best coffee in Dubai' })
    const { client } = fakeClient([], { ...t10, jurisdiction: 'AE-CMA' })
    expect(await decideOwnCopy(client, input({ operatorCopy: COFFEE }))).toMatchObject({ kind: 'not_own_copy', reason: 'not_asked' })
  })

  it('the brand could not be read: treated as regulated (fail closed)', async () => {
    words.value = operatorWords({ message: 'say we make the best coffee in Dubai' })
    const { client } = fakeClient([], { ...t10, brandReadError: true })
    expect((await decideOwnCopy(client, input({ operatorCopy: COFFEE }))).kind).toBe('not_own_copy')
  })

  it('words the operator never wrote (a page, the model) are never their brand statement', async () => {
    words.value = operatorWords({ message: 'make a carousel about our café' })
    const { client } = fakeClient([], t10)
    expect(await decideOwnCopy(client, input({ operatorCopy: 'We are the award-winning roaster Dubai loves most.' })))
      .toMatchObject({ kind: 'not_own_copy', reason: 'not_asked' })
  })

  it('a request passed as copy, a line not about the brand, or an explicit news ask is not a brand statement', async () => {
    const { client } = fakeClient([], t10)
    words.value = operatorWords({ message: 'Make a post saying we make the best coffee in Dubai' })
    expect((await decideOwnCopy(client, input({ operatorCopy: 'Make a post saying we make the best coffee in Dubai' }))).kind).toBe('not_own_copy')
    words.value = operatorWords({ message: 'Dubai coffee prices rose 20% this year' })
    expect((await decideOwnCopy(client, input({ operatorCopy: 'Dubai coffee prices rose 20% this year' }))).kind).toBe('not_own_copy')
    words.value = operatorWords({ message: 'a news carousel: we make the best coffee in Dubai' })
    expect((await decideOwnCopy(client, input({ operatorCopy: COFFEE }))).kind).toBe('not_own_copy')
  })

  it('review round 1 — an answer (a clicked option is the agent\'s wording) never labels a claim', async () => {
    words.value = operatorWords({ message: 'make a post about us', conversationAnswers: ["We're Dubai's award-winning roaster."] })
    const { client } = fakeClient([], t10)
    expect((await decideOwnCopy(client, input({ operatorCopy: "We're Dubai's award-winning roaster." }))).kind).toBe('not_own_copy')
  })

  it('a sentence from an attached report is never labelled as their own claim', async () => {
    const report = 'We are the number one coffee roaster in the UAE. Our beans come from twelve farms in Ethiopia and Brazil, '
      + 'and every batch is roasted by hand in our Al Quoz workshop before it reaches the cafés that serve it across the city.'
    attachedDocuments.value = [{ name: 'brand-report.pdf', text: report }]
    words.value = operatorWords({ message: 'make a carousel from this report' })
    const { client } = fakeClient([], t10)
    const decision = await decideOwnCopy(client, input({ operatorCopy: report }))
    expect(decision.kind).toBe('own_copy')
    if (decision.kind !== 'own_copy') return
    expect(decision.plan.fields.article_detail_json.own_copy.brand_claims).toBeUndefined()
    attachedDocuments.value = []
  })
})

describe('ENG-980 PR 3 — a Brand Kit claim in their draft is labelled "from the Brand Kit list"', () => {
  it('a kit claim in a report they attached is labelled from the Brand Kit; the report\'s other lines never are', async () => {
    const kit = 'Torchlight 10 turns a news story into a carousel in under ten minutes.'
    const report = `Newsrooms are drowning in formats. ${kit} We are the number one newsroom tool in the Gulf. `
      + 'Editors use it every morning before the first meeting, and the format work no longer eats the day.'
    attachedDocuments.value = [{ name: 'launch.pdf', text: report }]
    words.value = operatorWords({ message: 'make a carousel from this report' })
    const { client } = fakeClient([], { workspaceName: 'Torchlight 10', kitClaims: [kit] })
    const decision = await decideOwnCopy(client, input({ operatorCopy: report }))
    attachedDocuments.value = []
    expect(decision.kind).toBe('own_copy')
    if (decision.kind !== 'own_copy') return
    expect(decision.plan.fields.article_detail_json.own_copy.brand_claims).toEqual([{ text: kit, kind: 'product_claim', origin: 'brand_kit' }])
  })

  it('PR 3 review — a kit claim with a figure changed (in a report) is NOT on the list: never labelled', async () => {
    const kit = 'Torchlight 10 turns a news story into a carousel in under ten minutes.'
    const report = 'Newsrooms are drowning in formats. Torchlight 10 turns a news story into a carousel in under two minutes. '
      + 'Editors use it every morning before the first meeting, and the format work no longer eats the day.'
    attachedDocuments.value = [{ name: 'launch.pdf', text: report }]
    words.value = operatorWords({ message: 'make a carousel from this report' })
    const { client } = fakeClient([], { workspaceName: 'Torchlight 10', kitClaims: [kit] })
    const decision = await decideOwnCopy(client, input({ operatorCopy: report }))
    attachedDocuments.value = []
    expect(decision.kind === 'own_copy' && decision.plan.fields.article_detail_json.own_copy.brand_claims).toBeUndefined()
  })

  it('their own typed line that is also on the list is labelled from their words', async () => {
    const kit = 'We make the best coffee in Dubai.'
    words.value = operatorWords({ message: 'say we make the best coffee in Dubai' })
    const { client } = fakeClient([], { workspaceName: 'Torchlight 10', kitClaims: [kit] })
    const decision = await decideOwnCopy(client, input({ operatorCopy: kit }))
    expect(decision.kind === 'own_copy' && decision.plan.fields.article_detail_json.own_copy.brand_claims)
      .toEqual([{ text: kit, kind: 'opinion', origin: 'operator' }])
  })
})
