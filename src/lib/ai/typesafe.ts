/**
 * TypeSafe System One client — typed judgments (yes/no probability, choice, score) over a JSON
 * `state`. Docs: https://docs.typesafe.ai/api. One call = one `state` + a map of questions; the
 * answer for each question comes back under the same key, already typed. There is no free text to
 * parse, no completion budget to size, and no reasoning to wait for.
 *
 * SECOND VENDOR. Every other model call in this repo goes through OpenRouter (AGENTS.md: the single
 * LLM gateway). Andre approved TypeSafe as a second vendor on 2026-09-22 (ENG-796). This client is
 * the one place a `TYPESAFE_API_KEY` is read, and today it serves one NON-GATING shadow — the
 * claim check (`claim-check-shadow.ts`, tag `judge.claim-check-shadow` in `ai_call_usage`). The
 * watch-list beat/story-match twins were removed on 2026-10-05 after a week on production: 69%
 * agreement on the beat question, scores bunched around 0.5 (ENG-796). Letting Jev DECIDE anything
 * is a product decision, not a refactor.
 *
 * Shape follows `embeddings.ts`: direct `fetch` with `AbortSignal.timeout`, the usage meter recorded
 * on every exit path, errors thrown as plain `Error`s for the caller to contain.
 */

import { nowMs, recordAiUsage, shortError } from './usage-meter'

const SYSTEM_ONE_URL = 'https://api.typesafe.ai/v1/systemone'

/** The alias the docs recommend; the response reports the versioned id that answered. */
export const TYPESAFE_MODEL = 'jev-latest'

/**
 * Published list price for Jev, input tokens only (output tokens are free) — $0.042 per million
 * (https://docs.typesafe.ai/models, read 2026-09-22). The API returns token counts but no cost, so the
 * meter's `costUsd` is DERIVED from this constant rather than vendor-reported; the meter migration's
 * "OpenRouter's own figure" wording does not describe this row. Re-check the price page when the
 * model alias moves.
 */
export const TYPESAFE_USD_PER_INPUT_TOKEN = 0.042 / 1_000_000

export type SystemOneText = string | Record<string, unknown> | unknown[]

export type SystemOneQuestion =
  | { type: 'noul'; instructions: SystemOneText; criteria?: { true?: SystemOneText; false?: SystemOneText } }
  | { type: 'choice'; instructions: SystemOneText; criteria: Record<string, SystemOneText | null> }
  | { type: 'score'; instructions: SystemOneText; criteria: SystemOneText[] }

type NoulAnswer = { type: 'noul'; noul: number }
type ChoiceAnswer = { type: 'choice'; choice: string; probabilities: Record<string, number>; confidence: number }
type ScoreAnswer = { type: 'score'; score: number; probabilities: Record<string, number>; confidence: number }
type SystemOneAnswer = NoulAnswer | ChoiceAnswer | ScoreAnswer

export interface SystemOneResult {
  /** Versioned model id that answered (e.g. `jev-1.13.0`). */
  model: string
  inputTokens: number
  durationMs: number
  /** Probability of yes for a `noul` question. Throws if the key is missing or of another type. */
  noul(id: string): number
  choice(id: string): ChoiceAnswer
  score(id: string): ScoreAnswer
}

export interface AskSystemOneArgs {
  state: SystemOneText
  questions: Record<string, SystemOneQuestion>
  timeoutMs: number
  /** Usage-meter attribution, e.g. `judge.claim-check-shadow`. Never reaches the model. */
  tag: string
  model?: string
}

/**
 * One System One request. Throws on a missing key, transport failure, non-2xx, or a malformed body;
 * the caller decides what a failure means. Records the usage meter on every path.
 */
export async function askSystemOne(args: AskSystemOneArgs): Promise<SystemOneResult> {
  const apiKey = process.env.TYPESAFE_API_KEY
  if (!apiKey) throw new Error('TYPESAFE_API_KEY is not configured')

  const model = args.model ?? TYPESAFE_MODEL
  const started = nowMs()
  const meterBase = { label: 'typesafe', tag: args.tag, requestedModel: model }

  let response: Response
  try {
    response = await fetch(SYSTEM_ONE_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: args.state, model, questions: args.questions }),
      signal: AbortSignal.timeout(args.timeoutMs),
    })
  } catch (error) {
    recordAiUsage({ ...meterBase, status: 'error', errorMessage: shortError(error), durationMs: nowMs() - started })
    throw error
  }

  if (!response.ok) {
    const status = response.status
    recordAiUsage({ ...meterBase, status: 'error', httpStatus: status, errorMessage: `HTTP ${status}`, durationMs: nowMs() - started })
    throw new Error(`TypeSafe API error: ${status}`)
  }

  const data = (await response.json().catch(() => null)) as
    | { model?: unknown; answers?: unknown; usage?: { input_tokens?: unknown } }
    | null
  const answers = data?.answers
  if (!data || typeof answers !== 'object' || answers === null) {
    recordAiUsage({ ...meterBase, status: 'error', httpStatus: response.status, errorMessage: 'Invalid TypeSafe response shape', durationMs: nowMs() - started })
    throw new Error('Invalid TypeSafe response shape')
  }

  const durationMs = nowMs() - started
  const inputTokens = typeof data.usage?.input_tokens === 'number' ? data.usage.input_tokens : 0
  const returnedModel = typeof data.model === 'string' ? data.model : model
  recordAiUsage({
    ...meterBase,
    status: 'ok',
    httpStatus: response.status,
    durationMs,
    returnedModel,
    promptTokens: inputTokens,
    costUsd: inputTokens * TYPESAFE_USD_PER_INPUT_TOKEN,
  })

  const table = answers as Record<string, SystemOneAnswer>
  const pick = <T extends SystemOneAnswer['type']>(id: string, type: T): Extract<SystemOneAnswer, { type: T }> => {
    const a = table[id]
    if (!a || a.type !== type) throw new Error(`TypeSafe answer ${id} missing or not a ${type}`)
    return a as Extract<SystemOneAnswer, { type: T }>
  }

  return {
    model: returnedModel,
    inputTokens,
    durationMs,
    noul: (id) => {
      const a = pick(id, 'noul')
      if (typeof a.noul !== 'number' || !Number.isFinite(a.noul)) throw new Error(`TypeSafe answer ${id} has no numeric noul`)
      return a.noul
    },
    choice: (id) => pick(id, 'choice'),
    score: (id) => pick(id, 'score'),
  }
}
