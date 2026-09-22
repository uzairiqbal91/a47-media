import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { onAiUsage, type AiUsageEvent } from '@/lib/ai/usage-meter'
import {
  buildShadowQuestions,
  decideSentence,
  isCheckable,
  logShadowComparison,
  runClaimCheckShadow,
  sentenceTags,
  SHADOW_THRESHOLDS,
  splitSentences,
} from '@/lib/content/claim-check-shadow'

const BODY = [
  '# Federal Reserve Holds Rates',
  '',
  'The U.S. Federal Reserve held its benchmark rate at 3.50%-3.75% on July 29, 2026 [Kitco]. Chair Warsh said "price stability" is the priority [USA Today, CNBC].',
  'Markets expect an extended pause. Fed funds futures price a 38% chance of a hike [CNBC].',
  '',
  'The Fed is the central bank of the United States.',
  '',
  '- Kitco: "Gold holds as Fed pauses" (July 23, 2026)',
].join('\n')

const ENTRIES = [
  { outlet: 'kitco.com', excerpt: 'The Fed held its benchmark rate at 3.50%-3.75% on July 29, 2026.' },
  { outlet: 'cnbc.com', excerpt: 'Fed funds futures indicate a 38% probability of a quarter-point hike.' },
]

/** A TypeSafe response whose every noul is `value`, for the given question ids. */
function nouls(ids: string[], value: number, overrides: Record<string, number> = {}) {
  const answers = Object.fromEntries(ids.map((id) => [id, { type: 'noul', noul: overrides[id] ?? value }]))
  return new Response(JSON.stringify({ model: 'jev-1.13.0', answers, usage: { input_tokens: 1234, output_tokens: 20 } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

describe('splitSentences', () => {
  it('drops headings, splits on sentence ends, keeps [Outlet] tags attached, and does not split "U.S."', () => {
    const s = splitSentences(BODY)
    expect(s[0]).toMatch(/^The U\.S\. Federal Reserve held/)
    expect(s[0]).toMatch(/\[Kitco\]\.$/)
    expect(s[1]).toMatch(/\[USA Today, CNBC\]\.$/)
    expect(s[2]).toBe('Markets expect an extended pause.')
    expect(s[3]).toMatch(/\[CNBC\]\.$/)
    expect(s.some((x) => x.startsWith('#'))).toBe(false)
  })

  it('is deterministic (the log records indexes into it)', () => {
    expect(splitSentences(BODY)).toEqual(splitSentences(BODY))
  })
})

describe('isCheckable / sentenceTags', () => {
  it('needs a digit or a tag, and skips bibliography lines', () => {
    expect(isCheckable('Markets expect an extended pause.')).toBe(false)
    expect(isCheckable('Rates rose 25 basis points.')).toBe(true)
    expect(isCheckable('The Fed paused [Reuters].')).toBe(true)
    expect(isCheckable('- Kitco: "Gold holds as Fed pauses" (July 23, 2026)')).toBe(false)
    expect(isCheckable('Morningstar data (cited in Private Equity Wire, July 2026)')).toBe(false)
  })

  it('splits a multi-outlet tag on commas', () => {
    expect(sentenceTags('Warsh spoke [USA Today, CNBC].')).toEqual(['USA Today', 'CNBC'])
    expect(sentenceTags('No tag here.')).toEqual([])
  })
})

describe('buildShadowQuestions', () => {
  it('asks supported/background/material for every checkable sentence and attribution only for tagged ones', () => {
    const sentences = splitSentences(BODY)
    const { questions, checked } = buildShadowQuestions(sentences)
    // sentences: [0] rate+tag, [1] quote+tag, [2] no digit/tag, [3] 38%+tag, [4] background prose, [5] bibliography
    expect(checked).toEqual([0, 1, 3])
    expect(Object.keys(questions).sort()).toEqual(['a0', 'a1', 'a3', 'bg0', 'bg1', 'bg3', 'm0', 'm1', 'm3', 's0', 's1', 's3'])
    expect(questions.s0.type).toBe('noul')
    expect(String(questions.s0.instructions)).toContain('`sentences[0]`')
    const a1 = questions.a1.instructions as { tags: string[] }
    expect(a1.tags).toEqual(['USA Today', 'CNBC'])
  })
})

describe('decideSentence — the corpus-fitted rule', () => {
  const base = { supported: 0.9, material: 0.9, background: 0.1, attribution: null }

  it('flags a precise, non-background figure the excerpts do not give', () => {
    expect(decideSentence({ ...base, supported: 0.05 })).toBe('fact')
  })

  it('does not flag an unsupported HEDGED magnitude (materiality decided in code, ENG-278)', () => {
    expect(decideSentence({ ...base, supported: 0.05, material: 0.2 })).toBeNull()
  })

  it('does not flag pure background on support alone, and only at the high bar', () => {
    expect(decideSentence({ ...base, supported: 0.05, background: 0.95 })).toBeNull()
    // 0.78 was the highest background score on any planted mutation — it must still be caught.
    expect(decideSentence({ ...base, supported: 0.05, background: 0.78 })).toBe('fact')
  })

  it('flags a wrong outlet tag even when the sentence is otherwise supported', () => {
    expect(decideSentence({ ...base, attribution: 0.4 })).toBe('attribution')
    expect(decideSentence({ ...base, attribution: 0.7 })).toBeNull()
  })

  it('thresholds are the measured constants', () => {
    expect(SHADOW_THRESHOLDS).toEqual({ supported: 0.2, attribution: 0.6, material: 0.5, backgroundExempt: 0.9 })
  })
})

describe('runClaimCheckShadow', () => {
  const fetchMock = vi.fn()
  let events: AiUsageEvent[]
  let off: () => void

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
    process.env.TYPESAFE_API_KEY = 'test-key'
    delete process.env.CLAIM_CHECK_SHADOW_ENABLED
    events = []
    off = onAiUsage((e) => events.push(e))
  })
  afterEach(() => {
    off()
    vi.unstubAllGlobals()
    delete process.env.TYPESAFE_API_KEY
    delete process.env.CLAIM_CHECK_SHADOW_ENABLED
  })

  it('does not run without a key, and never touches the network', async () => {
    delete process.env.TYPESAFE_API_KEY
    const out = await runClaimCheckShadow({ body: BODY, entries: ENTRIES })
    expect(out).toEqual({ ran: false, reason: 'no_key' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('honours the kill switch', async () => {
    process.env.CLAIM_CHECK_SHADOW_ENABLED = 'false'
    const out = await runClaimCheckShadow({ body: BODY, entries: ENTRIES })
    expect(out).toEqual({ ran: false, reason: 'disabled' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends the split body and the structured entries as state, with the questions', async () => {
    const ids = ['s0', 'bg0', 'm0', 'a0', 's1', 'bg1', 'm1', 'a1', 's3', 'bg3', 'm3', 'a3']
    fetchMock.mockResolvedValueOnce(nouls(ids, 0.9, { bg0: 0.1, bg1: 0.1, bg3: 0.1 }))
    const out = await runClaimCheckShadow({ body: BODY, entries: ENTRIES, outputId: 'out-1' })

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.typesafe.ai/v1/systemone')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-key')
    const sent = JSON.parse(String(init.body)) as { state: { sentences: string[]; verified_sources: unknown }; questions: Record<string, unknown>; model: string }
    expect(sent.model).toBe('jev-latest')
    expect(sent.state.verified_sources).toEqual(ENTRIES)
    expect(sent.state.sentences).toEqual(splitSentences(BODY))
    expect(Object.keys(sent.questions).sort()).toEqual([...ids].sort())
    // The output id is log correlation only — it must not reach the model.
    expect(String(init.body)).not.toContain('out-1')

    expect(out).toMatchObject({ ran: true, blocked: false, flagged: [], sentences: 6, checked: 3, questions: 12, inputTokens: 1234, model: 'jev-1.13.0' })
  })

  it('flags the sentence whose figure is unsupported and the one whose tag is wrong', async () => {
    const ids = ['s0', 'bg0', 'm0', 'a0', 's1', 'bg1', 'm1', 'a1', 's3', 'bg3', 'm3', 'a3']
    fetchMock.mockResolvedValueOnce(nouls(ids, 0.9, { bg0: 0.1, bg1: 0.1, bg3: 0.1, s0: 0.03, a3: 0.15 }))
    const out = await runClaimCheckShadow({ body: BODY, entries: ENTRIES })
    expect(out.ran).toBe(true)
    if (!out.ran) return
    expect(out.blocked).toBe(true)
    expect(out.flagged.map((f) => [f.sentence, f.why])).toEqual([[0, 'fact'], [3, 'attribution']])
  })

  it('records the usage meter with its own tag and a list-price cost', async () => {
    const ids = ['s0', 'bg0', 'm0', 'a0', 's1', 'bg1', 'm1', 'a1', 's3', 'bg3', 'm3', 'a3']
    fetchMock.mockResolvedValueOnce(nouls(ids, 0.9))
    await runClaimCheckShadow({ body: BODY, entries: ENTRIES })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ label: 'typesafe', tag: 'judge.claim-check-shadow', requestedModel: 'jev-latest', returnedModel: 'jev-1.13.0', status: 'ok', promptTokens: 1234 })
    expect(events[0].costUsd).toBeCloseTo(1234 * 0.042 / 1_000_000, 12)
  })

  it('turns a non-2xx into a ran:false outcome and records the error', async () => {
    fetchMock.mockResolvedValueOnce(new Response('overloaded', { status: 529 }))
    const out = await runClaimCheckShadow({ body: BODY, entries: ENTRIES })
    expect(out).toMatchObject({ ran: false, reason: 'error', error: 'TypeSafe API error: 529' })
    expect(events[0]).toMatchObject({ status: 'error', httpStatus: 529 })
  })

  it('turns a transport throw into a ran:false outcome — it never rejects', async () => {
    fetchMock.mockRejectedValueOnce(new Error('socket hang up'))
    await expect(runClaimCheckShadow({ body: BODY, entries: ENTRIES })).resolves.toMatchObject({ ran: false, reason: 'error', error: 'socket hang up' })
  })

  it('turns a malformed answer set into a ran:false outcome', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ model: 'jev-1.13.0', answers: { s0: { type: 'choice', choice: 'x' } }, usage: {} }), { status: 200 }))
    const out = await runClaimCheckShadow({ body: BODY, entries: ENTRIES })
    expect(out).toMatchObject({ ran: false, reason: 'error' })
  })

  it('has nothing to ask on a body with no checkable sentence, without a network call', async () => {
    const out = await runClaimCheckShadow({ body: 'Markets expect a pause. Nothing is certain.', entries: ENTRIES })
    expect(out).toEqual({ ran: false, reason: 'no_sentences' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('logShadowComparison', () => {
  it('logs indexes and probabilities only — never sentence, body, or excerpt text (R7)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    logShadowComparison({
      outputId: 'out-1',
      primaryVerdict: 'supported',
      primaryBlocked: false,
      primaryJudgeFailed: false,
      shadow: {
        ran: true,
        blocked: true,
        flagged: [{ sentence: 0, why: 'fact', supported: 0.031, material: 0.9, background: 0.1, attribution: 0.88 }],
        sentences: 6,
        checked: 3,
        questions: 12,
        inputTokens: 1234,
        durationMs: 1300,
        model: 'jev-1.13.0',
      },
    })
    const [tag, payload] = warn.mock.calls[0] as [string, Record<string, unknown>]
    expect(tag).toBe('[claim-check-shadow] compared')
    expect(payload).toMatchObject({ outputId: 'out-1', primaryBlocked: false, shadowRan: true, shadowBlocked: true, agree: false })
    expect(payload.flagged).toEqual([{ sentence: 0, why: 'fact', supported: 0.03, material: 0.9, background: 0.1, attribution: 0.88 }])
    expect(JSON.stringify(payload)).not.toMatch(/Federal Reserve|benchmark|kitco/i)
    warn.mockRestore()
  })

  it('reports agree:null when the primary judge failed (no verdict to agree with)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    logShadowComparison({ outputId: undefined, primaryVerdict: 'unsupported', primaryBlocked: true, primaryJudgeFailed: true, shadow: { ran: false, reason: 'no_key' } })
    const [, payload] = warn.mock.calls[0] as [string, Record<string, unknown>]
    expect(payload).toMatchObject({ outputId: null, shadowRan: false, shadowReason: 'no_key' })
    expect(payload).not.toHaveProperty('agree')
    warn.mockRestore()
  })
})
