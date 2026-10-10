/**
 * ENG-478 D8/D9 — the wording and the measurement, both pinned.
 *
 * The refusal STRINGS are load-bearing: they are the only instruction the model gets about how to
 * obtain a human's choice at a confirm gate. Before ENG-478 both told it to ask in prose — the very
 * blank box this ticket removes. Nothing asserted them, so a rewrite could have silently restored
 * the second way to ask.
 *
 * The conditional phrasing is the part most likely to be "simplified" away, so it is asserted
 * separately with its reason.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { AGENT_TOOL_REGISTRY, HEADLESS_FORBIDDEN_TOOLS } from '../tool-registry'
import {
  clarifyingQuestionSetSchema,
  MAX_CLARIFYING_OPTION_CHARS,
  MAX_CLARIFYING_QUESTIONS,
} from '../clarifying-questions'
import { agentTaskEventMetadataSchema } from '../durable/task-event-store'

function registration(name: string) {
  const found = AGENT_TOOL_REGISTRY.find((tool) => tool.name === name)
  if (!found) throw new Error(`${name} is not registered`)
  return found
}

describe('ENG-478 · one way to ask', () => {
  it('registers ask_operator as a control tool that is stripped from unattended runs', () => {
    const tool = registration('ask_operator')
    expect(tool.executionClass).toBe('control')
    expect(tool.approval).toBe('never')
    expect(tool.catalogStatus).toBe('active')
    expect(tool.headless).toBe('forbidden')
    expect(HEADLESS_FORBIDDEN_TOOLS).toContain('ask_operator')
  })

  it('tells the model not to write its own "something else" option', () => {
    // The interface always supplies the free-text escape. A model-authored one would sit ABOVE it,
    // giving two escapes on every question and burning one of the four option slots.
    expect(registration('ask_operator').description.toLowerCase())
      .toMatch(/never write an "other" or "something else" option/)
  })

  it('caps the set at three questions and each option at a phone-readable length', () => {
    const tooMany = Array.from({ length: MAX_CLARIFYING_QUESTIONS + 1 }, () => ({
      question: 'Which angle?',
      options: ['One', 'Two'],
    }))
    expect(clarifyingQuestionSetSchema.safeParse(tooMany).success).toBe(false)

    const tooLong = [{
      question: 'Which angle?',
      options: ['x'.repeat(MAX_CLARIFYING_OPTION_CHARS + 1), 'Two'],
    }]
    expect(clarifyingQuestionSetSchema.safeParse(tooLong).success).toBe(false)
  })

  it('repairs sloppy option lists in the SCHEMA, because there is no repair hook', () => {
    // Trap 4 — a `repairToolCall` is a function, the durable runtime serialises step arguments, and
    // that route took production chat down once. All leniency has to live here instead.
    const parsed = clarifyingQuestionSetSchema.parse([{
      question: '  Which angle should I take?  ',
      options: ['The regulatory angle', '  ', 'the regulatory ANGLE', 'What it costs'],
    }])
    expect(parsed[0].question).toBe('Which angle should I take?')
    // Blank dropped, case-insensitive duplicate dropped, order preserved.
    expect(parsed[0].options).toEqual(['The regulatory angle', 'What it costs'])
  })

  it('rejects a question list that de-duplicates down below two real options', () => {
    expect(clarifyingQuestionSetSchema.safeParse([{
      question: 'Which angle?',
      options: ['The regulatory angle', 'the regulatory angle', ''],
    }]).success).toBe(false)
  })
})

describe('ENG-478 D8 · the confirm gates point at the tool, not at prose', () => {
  // These executors live behind `validatedArgs`; the strings are produced by the shared invalid-
  // input path, so they are asserted against the source rather than executed.
  const source = require('node:fs').readFileSync(
    require('node:path').join(process.cwd(), 'src/lib/agent/agent-tools.ts'),
    'utf8',
  ) as string

  it('sends reframe_as_opinion through ask_operator', () => {
    expect(source).toMatch(/Reframing as opinion is the operator/)
    expect(source).toMatch(/then use ask_operator to offer the choice/)
    // The gate itself is unchanged — a human's explicit choice is still required.
    expect(source).toMatch(/toolName === 'reframe_as_opinion' && args\.confirm !== true/)
  })

  it('keeps resolve_partial_video CONDITIONAL, because it still runs unattended', () => {
    // `resolve_partial_video` is NOT headless-forbidden, so it runs on turns where `ask_operator`
    // has been stripped. An unconditional instruction there would order a cron to call a tool it
    // was never given. If this assertion is ever "simplified", read that sentence again.
    expect(HEADLESS_FORBIDDEN_TOOLS).not.toContain('resolve_partial_video')
    expect(source).toMatch(/If you have ask_operator, use it to offer the choices; otherwise ask in plain words/)
  })
})

describe('ENG-848 · understand first, ask at most once', () => {
  // GPT-6 Sol obeyed the old "ALWAYS ask once before you start, before any research" line on 16 of
  // 16 replayed chat turns — asking what angle to take on a link it had not read. Both places the
  // model reads about asking must say the same new thing, and neither may bring the old line back.
  const prompt = readFileSync(join(process.cwd(), 'src/lib/agent/workspace-context.ts'), 'utf8')
  const description = registration('ask_operator').description

  it('the system prompt reads first, acts when clear, and asks at most once', () => {
    expect(prompt).toMatch(/it is never your first move on material you have not looked at/)
    expect(prompt).toMatch(/When the request is clear enough to act on, act/)
    expect(prompt).toMatch(/at most ONE ask per piece of work/)
    expect(prompt).not.toMatch(/call it ONCE before beginning a new piece of work/)
  })

  it('keeps the rule conditional on the tool, so an unattended run is never told to ask', () => {
    expect(prompt).toMatch(/\*\*if ask_operator is among your tools\*\*/)
    expect(prompt).toMatch(/If ask_operator is NOT among your tools, ask nothing and proceed/)
  })

  it('the tool description says the same thing', () => {
    expect(description).toMatch(/Never call this as your first move on material you have not looked at/)
    expect(description).toMatch(/At most one ask per piece of work/)
    expect(description).not.toMatch(/ALWAYS call this once before you start/)
  })

  it('ENG-1004 — both places name the operator\'s own "ask me questions first" as the exception to "act"', () => {
    // "When the request is clear enough to act on, act" beat that ask on production (piece 3799dd8d).
    expect(prompt).toMatch(/ONE EXCEPTION to "act": when the operator asks you to ask them questions first/)
    expect(prompt).toMatch(/put the questions in ask_operator, never in your reply/)
    expect(description).toMatch(/EXCEPTION: when the operator asked you to ask them questions first/)
  })

  it('a brief that does not name the format is a second exception to "act"', () => {
    expect(prompt).toMatch(/ANOTHER EXCEPTION to "act": when they asked for a piece but did not name the format/)
    expect(prompt).toMatch(/I have not decided on photos/)
    expect(prompt).toMatch(/write about whether/)
    expect(prompt).toMatch(/so the finished piece follows the pick/)
    expect(description).toMatch(/when they asked for a piece but did not name the format/)
    expect(description).toMatch(/I have not decided on photos/)
    expect(description).toMatch(/write about whether/)
    expect(description).toMatch(/so the piece follows the pick/)
  })
})

describe('ENG-478 D9 · the measurement is declared before it is emitted', () => {
  it('accepts the clarifying counters on a task event', () => {
    // The metadata schema is a `strictObject` whose own docblock records that an undeclared key
    // throws, the step never settles, and the turn retries forever — it took production chat down.
    // So this is not a formality: emitting the counters without this entry is an outage.
    const parsed = agentTaskEventMetadataSchema.safeParse({
      waitReason: 'user_input',
      waitSequence: 1,
      clarifyingAsk: {
        questionCount: 3,
        optionAnswers: 2,
        freeTextAnswers: 0,
        skippedAnswers: 1,
      },
    })
    expect(parsed.success).toBe(true)
  })

  it('accepts the ENG-573 released-links count the answered event now carries — declared before emitted', () => {
    // Same outage shape as above: `agent-turn.ts` writes `askedUrlsReleased` on every answered
    // ask, and a strict schema that did not know the key would retry the step forever.
    const parsed = agentTaskEventMetadataSchema.safeParse({
      waitReason: 'user_input',
      waitSequence: 1,
      clarifyingAsk: {
        questionCount: 1,
        optionAnswers: 1,
        freeTextAnswers: 0,
        skippedAnswers: 0,
        askedUrlsReleased: 1,
      },
    })
    expect(parsed.success).toBe(true)
  })

  it('carries counts only — never the operator’s own words', () => {
    // `agent_task_events` metadata is browser-readable through RLS.
    const parsed = agentTaskEventMetadataSchema.safeParse({
      clarifyingAsk: {
        questionCount: 1,
        optionAnswers: 1,
        freeTextAnswers: 0,
        skippedAnswers: 0,
        answerText: 'the regulatory angle',
      },
    })
    expect(parsed.success).toBe(false)
  })
})
