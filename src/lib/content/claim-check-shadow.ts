/**
 * Publish-time claim check — SHADOW judge (per-sentence, TypeSafe Jev). NON-GATING.
 *
 * Runs beside the U8 Opus judge on every claim check, records what it would have decided, and
 * changes NOTHING about the publish. The point is a week of side-by-side prod evidence before any
 * gate is moved — the 2026-09-22 corpus measurement is the reason to look, not the reason to swap.
 *
 * WHY PER-SENTENCE, NOT THE U8 QUESTION. Jev answers the question you wrote, literally. Asked the
 * shipped "is EVERY claim in the text supported?" over a whole article it flagged 16 of 22 good
 * corpus items (catching 22/22 broken). Asked one narrow question per checkable sentence, with the
 * carve-outs the shipped `balanced` instruction expresses in prose ("a restatement is supported",
 * "not every unsupported claim is material") carried as SEPARATE questions that CODE consumes, it
 * caught 21/21 planted mutations and flagged 2 of 22 good items — one of which was a real
 * wrong-outlet defect the Opus judge had passed. Same decomposition on 4 injection styles planted in
 * the excerpts: 21/21 still caught, probabilities moved ≈0.00. Scripts + JSON:
 * `saved-before-cleanup/typesafe-experiments-2026-09-22/`.
 *
 * WHAT THIS GIVES THAT THE GATE NEVER HAD: WHICH sentence failed. Today's block reason is a
 * paragraph of prose; a per-sentence verdict is a pointer the writer can act on. Logged as sentence
 * INDEX + probabilities only — the same R7 discipline as `logBlocked`: no body or excerpt text in a
 * log line. `splitSentences` is deterministic, so the index recovers the sentence from the stored body.
 *
 * THRESHOLDS are corpus-fitted constants, not tuned knobs — see `SHADOW_THRESHOLDS`. The `background`
 * carve-out as a plain exemption LOST catches on the corpus (the permissive-clause trap); only the
 * high bar below was safe.
 *
 * FAILURE POSTURE: a shadow that throws, times out, or has no key is a `ran: false` outcome with a
 * reason. It can never reject, and `checkClaims` awaits it AFTER the primary verdict is settled so a
 * slow shadow cannot delay the gate by more than its own deadline — which runs in parallel with a
 * primary call that takes ~14 s at p50.
 */

import { askSystemOne, type SystemOneQuestion } from '@/lib/ai/typesafe'

/** Kill switch — the shadow runs when a key is present unless this is explicitly falsy. */
export function isClaimCheckShadowEnabled(): boolean {
  const v = process.env.CLAIM_CHECK_SHADOW_ENABLED
  if (v == null) return true
  const s = v.trim().toLowerCase()
  return !(s === 'false' || s === '0' || s === 'off' || s === 'no')
}

/**
 * Deadline for the whole shadow call. Measured p50 1.3 s / max 2.3 s over 44 corpus articles at
 * ~9k input tokens; 10 s is ~4× the worst observed and well inside the primary judge's own 60 s.
 */
export const SHADOW_TIMEOUT_MS = 10_000

/**
 * Corpus-fitted decision constants (2026-09-22, 22 good + 22 broken twins, `jev-1.13.0`).
 *
 * - `supported` 0.20: the lowest P(supported) that still caught every planted altered figure
 *   (mutated sentences scored 0.02–0.26; the one at 0.33 was caught through attribution). Raising it
 *   to 0.30 doubled false flags (3 → 7 of 22) for no extra catch.
 * - `attribution` 0.60: every planted outlet swap scored ≤ 0.57 on the tagged outlet.
 * - `material` 0.50: only a sentence Jev reads as carrying a PRECISE figure or a dated action can be
 *   flagged on support alone (ENG-278's materiality shapes, decided in code).
 * - `backgroundExempt` 0.90: a sentence Jev reads as pure background (a definition, standing
 *   history) is not flagged on support alone. The highest `background` on any mutated sentence was
 *   0.78; at 0.50 the exemption swallowed real catches.
 */
export const SHADOW_THRESHOLDS = Object.freeze({
  supported: 0.2,
  attribution: 0.6,
  material: 0.5,
  backgroundExempt: 0.9,
})

export interface ShadowEntry {
  outlet: string
  excerpt: string
}

export interface ShadowFlag {
  /** Index into `splitSentences(body)`. */
  sentence: number
  why: 'fact' | 'attribution'
  supported: number
  material: number
  background: number
  attribution: number | null
}

export type ClaimCheckShadowOutcome =
  | { ran: false; reason: 'disabled' | 'no_key' | 'no_sentences' | 'error'; error?: string }
  | {
      ran: true
      /** What the shadow WOULD have decided. Never acted on. */
      blocked: boolean
      flagged: ShadowFlag[]
      sentences: number
      checked: number
      questions: number
      inputTokens: number
      durationMs: number
      model: string
    }

// ── Sentence splitting (deterministic; the log records indexes into this) ────────────────────────

const ABBREVIATIONS = new Set([
  'U.S.', 'U.K.', 'U.N.', 'Mr.', 'Mrs.', 'Ms.', 'Dr.', 'St.', 'Inc.', 'Ltd.', 'Co.', 'vs.', 'No.',
  'Jan.', 'Feb.', 'Mar.', 'Apr.', 'Jun.', 'Jul.', 'Aug.', 'Sep.', 'Sept.', 'Oct.', 'Nov.', 'Dec.',
  'Gov.', 'Sen.', 'Rep.', 'Gen.', 'Lt.', 'Col.', 'Prof.', 'approx.', 'est.', 'al.', 'e.g.', 'i.e.',
])

/** A sentence end: terminal punctuation, optional close quote, optional `[Outlet]` tag, whitespace, then a capital/quote/bracket. */
const BOUNDARY = /([.!?]["”’]?(?:\s*\[[^\]]+\])?)\s+(?=[A-Z“"\[])/g

/**
 * Paragraph-aware sentence split. Markdown headings are dropped (no claim), `[Outlet]` tags stay
 * attached to their sentence, and a period after a known abbreviation or a single initial does not
 * split. Aligned every planted corpus mutation to exactly one sentence (22/22).
 */
export function splitSentences(text: string): string[] {
  const out: string[] = []
  for (const rawPara of text.split(/\n\s*\n/)) {
    const para = rawPara.trim()
    if (!para || para.startsWith('#')) continue
    const flat = para.replace(/\s+/g, ' ')
    let start = 0
    for (const m of flat.matchAll(BOUNDARY)) {
      const end = (m.index ?? 0) + m[1].length
      const piece = flat.slice(start, end).trim()
      const last = piece.split(' ').pop() ?? ''
      if (ABBREVIATIONS.has(last) || /^[A-Z]\.$/.test(last) || /^\d+\.$/.test(last)) continue
      out.push(piece)
      start = (m.index ?? 0) + m[0].length
    }
    const tail = flat.slice(start).trim()
    if (tail) out.push(tail)
  }
  return out
}

const TAG_RE = /\[([^\]]+)\]/g
/** A bibliography line: "- Outlet: "Title"" / "- Outlet - "Title"" — a reference, not a claim. */
const BIBLIOGRAPHY_RE = /^\s*[-•*]\s*[^:]{2,60}[:\-–—]\s*["“]/

/** Outlet names inside `[...]` tags, split on commas. */
export function sentenceTags(sentence: string): string[] {
  const tags: string[] = []
  for (const m of sentence.matchAll(TAG_RE)) {
    for (const t of m[1].split(',')) {
      const trimmed = t.trim()
      if (trimmed) tags.push(trimmed)
    }
  }
  return tags
}

/** A sentence worth a question: carries a digit or an outlet tag, and is not a reference-list line. */
export function isCheckable(sentence: string): boolean {
  if (BIBLIOGRAPHY_RE.test(sentence) || sentence.includes('(cited in')) return false
  return /\d/.test(sentence) || /\[[^\]]+\]/.test(sentence)
}

// ── Questions ────────────────────────────────────────────────────────────────────────────────────

/**
 * The per-sentence questions. Each is one narrow judgment; the carve-outs live in code, not in a
 * prose rule the model may or may not weigh. The state carries `sentences` (the split body) and
 * `verified_sources` ({outlet, excerpt}); questions point at `sentences[i]` by path.
 */
export function buildShadowQuestions(sentences: string[]): { questions: Record<string, SystemOneQuestion>; checked: number[] } {
  const questions: Record<string, SystemOneQuestion> = {}
  const checked: number[] = []
  sentences.forEach((sentence, i) => {
    if (!isCheckable(sentence)) return
    checked.push(i)
    questions[`s${i}`] = {
      type: 'noul',
      instructions: `Is every specific fact and figure in \`sentences[${i}]\` stated, or faithfully restated (rounded, converted, paraphrased, or combined from two excerpts), by the excerpts in \`verified_sources\`?`,
      criteria: {
        true: 'Each specific fact or figure in the sentence can be found in some excerpt, allowing rounding, unit conversion, paraphrase, or combining two excerpts.',
        false: 'The sentence states at least one specific figure, date, amount, or named fact that no excerpt gives.',
      },
    }
    questions[`bg${i}`] = {
      type: 'noul',
      instructions: `Is \`sentences[${i}]\` general background about the topic — history, a definition, what an organisation or agreement is, or widely known context — rather than a new specific fact about the current event being reported?`,
      criteria: {
        true: 'Background, history, a definition, or standing context an informed reader would already hold.',
        false: 'A new, specific, time-bound fact or figure about the current event.',
      },
    }
    questions[`m${i}`] = {
      type: 'noul',
      instructions: `Does \`sentences[${i}]\` state a PRECISE figure — an exact price, level, percentage, count, or money amount — or a named institution's dated action?`,
      criteria: {
        true: 'An exact number, amount, percentage, or a named actor doing something on a stated date.',
        false: 'Only hedged or rough magnitudes ("more than five percent", "thousands", "a range"), or no figure at all.',
      },
    }
    const tags = sentenceTags(sentence)
    if (tags.length > 0) {
      questions[`a${i}`] = {
        type: 'noul',
        instructions: {
          tags,
          question: `\`sentences[${i}]\` ends with the bracketed outlet tag(s) in \`tags\`. For each tagged outlet, find the entry in \`verified_sources\` whose \`outlet\` matches it. Does at least one of THOSE outlets' own excerpts support the sentence?`,
        },
        criteria: {
          true: "An excerpt from one of the tagged outlets contains the sentence's claim.",
          false: 'The claim is supported only by an outlet NOT named in the tag, or by no excerpt at all.',
        },
      }
    }
  })
  return { questions, checked }
}

/** The decision rule over one sentence's answers. Pure, so the thresholds are testable in isolation. */
export function decideSentence(
  a: { supported: number; material: number; background: number; attribution: number | null },
  t: typeof SHADOW_THRESHOLDS = SHADOW_THRESHOLDS,
): ShadowFlag['why'] | null {
  const badFact = a.supported < t.supported && a.material > t.material && a.background < t.backgroundExempt
  const badAttribution = a.attribution != null && a.attribution < t.attribution
  if (badFact) return 'fact'
  if (badAttribution) return 'attribution'
  return null
}

// ── The shadow call ──────────────────────────────────────────────────────────────────────────────

export interface RunClaimCheckShadowArgs {
  body: string
  entries: ShadowEntry[]
  /** Log correlation only — never sent to the model. */
  outputId?: string
}

/**
 * Run the shadow judge. NEVER throws and NEVER rejects; every failure is a `ran: false` outcome.
 * Bounded by `SHADOW_TIMEOUT_MS`.
 */
export async function runClaimCheckShadow(args: RunClaimCheckShadowArgs): Promise<ClaimCheckShadowOutcome> {
  if (!isClaimCheckShadowEnabled()) return { ran: false, reason: 'disabled' }
  if (!process.env.TYPESAFE_API_KEY) return { ran: false, reason: 'no_key' }

  try {
    const sentences = splitSentences(args.body)
    const { questions, checked } = buildShadowQuestions(sentences)
    if (checked.length === 0) return { ran: false, reason: 'no_sentences' }

    const result = await askSystemOne({
      state: { verified_sources: args.entries, sentences },
      questions,
      timeoutMs: SHADOW_TIMEOUT_MS,
      tag: 'judge.claim-check-shadow',
    })

    const flagged: ShadowFlag[] = []
    for (const i of checked) {
      const answers = {
        supported: result.noul(`s${i}`),
        material: result.noul(`m${i}`),
        background: result.noul(`bg${i}`),
        attribution: `a${i}` in questions ? result.noul(`a${i}`) : null,
      }
      const why = decideSentence(answers)
      if (why) flagged.push({ sentence: i, why, ...answers })
    }

    return {
      ran: true,
      blocked: flagged.length > 0,
      flagged,
      sentences: sentences.length,
      checked: checked.length,
      questions: Object.keys(questions).length,
      inputTokens: result.inputTokens,
      durationMs: result.durationMs,
      model: result.model,
    }
  } catch (err) {
    return { ran: false, reason: 'error', error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * ONE structured line per claim check comparing the two judges. Metadata only (R7): indexes and
 * probabilities, never sentence, body, or excerpt text.
 */
export function logShadowComparison(fields: {
  outputId: string | undefined
  primaryVerdict: string
  primaryBlocked: boolean
  primaryJudgeFailed: boolean
  shadow: ClaimCheckShadowOutcome
}): void {
  const { shadow } = fields
  console.warn('[claim-check-shadow] compared', {
    outputId: fields.outputId ?? null,
    primaryVerdict: fields.primaryVerdict,
    primaryBlocked: fields.primaryBlocked,
    primaryJudgeFailed: fields.primaryJudgeFailed,
    ...(shadow.ran
      ? {
          shadowRan: true,
          shadowBlocked: shadow.blocked,
          agree: fields.primaryJudgeFailed ? null : shadow.blocked === fields.primaryBlocked,
          flagged: shadow.flagged.map((f) => ({
            sentence: f.sentence,
            why: f.why,
            supported: round(f.supported),
            material: round(f.material),
            background: round(f.background),
            attribution: f.attribution == null ? null : round(f.attribution),
          })),
          sentences: shadow.sentences,
          checked: shadow.checked,
          questions: shadow.questions,
          inputTokens: shadow.inputTokens,
          durationMs: shadow.durationMs,
          model: shadow.model,
        }
      : { shadowRan: false, shadowReason: shadow.reason, ...(shadow.error ? { shadowError: shadow.error.slice(0, 200) } : {}) }),
  })
}

function round(n: number): number {
  return Math.round(n * 100) / 100
}
