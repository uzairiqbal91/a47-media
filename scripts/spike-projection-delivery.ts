/**
 * SPIKE — does delivering the lens's machine-checkable constraints as a structured block reduce
 * violations of those constraints in the output?
 *
 * Pre-registration: `scratchpad/spike-preregistration.md`, written before any model call. That file
 * is NOT committed (it lives in the untracked scratchpad), so the pre-registered rule is quoted in
 * full in the analysis doc's Limits section instead — treat the quote as the record.
 *
 * Kept (not deleted) because `docs/analysis/2026-08-05-projection-delivery-spike.md` names this
 * file as the reproduction path. Delete it only together with that Reproducing section.
 *
 *   npx tsx scripts/spike-projection-delivery.ts selftest    # scorer non-vacuity gate (no env needed)
 *   SPIKE_DATA_DIR=/some/dir npx tsx scripts/spike-projection-delivery.ts run [n]
 *
 * SCORER VERSIONING — read before comparing any new run against the published table.
 * The table in the analysis doc was produced by SCORER v1. Review of this PR found three scoring
 * defects in v1; they are fixed below and the scorer is now v2. A v2 run will NOT reproduce the v1
 * numbers. Both the defects and the direction of each bias are recorded in the analysis doc under
 * "Instrument defects found after the run". Do not silently re-baseline: report the version.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { GENERATE_FREEFORM_TEXT } from '../src/lib/ai/text-prompts'
import { callOpenRouter, parseAIResponse } from '../src/lib/ai/openrouter'
import { assembleLensText } from '../src/lib/lens/lens-assembly'

export const SCORER_VERSION = 2

/**
 * The model the published run used. It was NOT pinned at run time — the harness passed no `model`,
 * so every trial went to `callOpenRouter`'s private default, which was `anthropic/claude-sonnet-4.5`
 * on 2026-08-05. Pinning it here makes the result reproducible against a moving default.
 */
const SPIKE_MODEL = 'anthropic/claude-sonnet-4.5'

/**
 * Where the two inputs live: `live-lens-docs.json` (a dump of live lens documents) and
 * `spike-article.json` (one real source article). Both are hand-extracted from production and kept
 * out of the repo — they are production client content. The extraction queries are not committed.
 */
function requireDataDir(): string {
  const sp = process.env.SPIKE_DATA_DIR
  if (!sp) {
    console.error('Set SPIKE_DATA_DIR to a directory holding live-lens-docs.json and spike-article.json')
    process.exit(1)
  }
  return sp
}

// ─────────────────────────────────────────────────────────────────────────────
// The four constraints, taken from what xyz-2's approved lens actually states.
// ─────────────────────────────────────────────────────────────────────────────

const MAX_SENTENCE_WORDS = 20
const MAX_PARAGRAPH_SENTENCES = 4

/** A line that is markdown scaffolding rather than body prose. */
const MARKER_LINE = /^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\|)/

/** Fenced code never contains scorable prose; remove it before splitting. */
function stripFencedCode(markdown: string): string {
  return markdown.replace(/^```[\s\S]*?^```/gm, '')
}

/**
 * Split prose into paragraphs, dropping scaffolding.
 *
 * v1 DEFECT (fixed): v1 split on blank lines and then discarded any BLOCK whose first characters
 * looked like a heading/list/quote/fence. A model that wrote `## Heading` and its body on the very
 * next line (no blank line between) produced one block starting with `##`, so the body prose — and
 * every violation in it — was deleted before scoring. Measured on a real fixture: the same prose
 * scored 4 violations with blank lines after headings and 0 with tight headings. v2 filters
 * scaffolding LINE BY LINE and keeps the surviving prose in the block.
 */
function paragraphsOf(markdown: string): string[] {
  return stripFencedCode(markdown)
    .split(/\n\s*\n/)
    .map((block) =>
      block
        .split('\n')
        .filter((line) => !MARKER_LINE.test(line))
        .join(' ')
        .trim(),
    )
    .filter((p) => p.length > 0)
}

/** Trailing tokens that end in '.' but do not end a sentence. */
const ABBREVIATION_TAIL = /(?:^|\s)(?:[A-Z]\.[A-Z]|Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Inc|Ltd|Co|Corp|vs|etc|no|fig|approx|e\.g|i\.e|a\.m|p\.m|U\.S|U\.K)\.$/i

/**
 * Sentence split: a terminator, an optional closing quote/bracket, whitespace, then something that
 * can begin a sentence.
 *
 * v1 DEFECT (fixed): v1 was `/(?<=[.!?])\s+(?=[A-Z0-9"'“‘🚨🎬🤖💔])/` — no `u` flag (so the emoji
 * class matched bare surrogate halves), no allowance for a closing quote after the terminator, and
 * no allowance for a markdown emphasis or open-paren at the start of the next sentence. Real prose
 * emits `."  The next...` and `**Bold** lead-in.`, so v1 merged adjacent sentences into one
 * over-limit sentence. Sentence length is ~95% of all recorded violations, so this bias landed
 * directly on the primary metric — and it inflates it (merged sentences are longer).
 */
function sentencesOf(paragraph: string): string[] {
  const flat = paragraph.replace(/\s+/g, ' ').trim()
  if (!flat) return []

  const parts = flat.split(
    /(?<=[.!?]["'”’)\]]?)\s+(?=[*_([“‘"'A-Z0-9]|\p{Extended_Pictographic})/u,
  )

  // Re-join a split that fell after a known abbreviation.
  const out: string[] = []
  for (const part of parts) {
    const prev = out[out.length - 1]
    if (prev !== undefined && ABBREVIATION_TAIL.test(prev)) out[out.length - 1] = `${prev} ${part}`
    else out.push(part)
  }
  return out.map((s) => s.trim()).filter(Boolean)
}

function wordCount(s: string): number {
  return s.replace(/[#*_`>]/g, '').split(/\s+/).filter(Boolean).length
}

export interface Violations {
  longSentences: number
  longParagraphs: number
  bodyQuestions: number
  bodyExclamations: number
  scoredParagraphs: number
  total: number
  examples: string[]
}

/**
 * Score one piece.
 *
 * v1 DEFECT (fixed): v1 scored `paras.slice(0, paras.length - 2)` — it exempted the last TWO
 * paragraphs from EVERY rule, on the theory that they are the closing engagement prompt and the
 * CTA. Two problems. First, the lens's carve-out is narrower than that: it exempts rhetorical
 * questions in the closing engagement prompt. It does not exempt those paragraphs from the sentence
 * or paragraph length rules, and it does not exempt a CTA from anything. Second, a piece with two
 * or fewer paragraphs scored an EMPTY body and reported a clean zero — and `assertLooksLikeProse`
 * only requires one paragraph break, so a two-paragraph output passed the guard and scored 0. That
 * is the same blind-zero class the harness was hardened against.
 *
 * v2 scores every paragraph, applies the question carve-out to the final paragraph only, and
 * refuses to score a piece with no scorable paragraphs at all.
 */
export function scoreViolations(markdown: string): Violations {
  const paras = paragraphsOf(markdown)
  if (paras.length === 0) {
    throw new Error('scoreViolations: no scorable paragraphs — refusing to report a clean zero')
  }
  const closingIndex = paras.length - 1

  const v: Violations = {
    longSentences: 0,
    longParagraphs: 0,
    bodyQuestions: 0,
    bodyExclamations: 0,
    scoredParagraphs: paras.length,
    total: 0,
    examples: [],
  }

  paras.forEach((p, index) => {
    const sentences = sentencesOf(p)
    if (sentences.length > MAX_PARAGRAPH_SENTENCES) {
      v.longParagraphs++
      v.examples.push(`para/${sentences.length}s: ${p.slice(0, 70)}…`)
    }
    for (const s of sentences) {
      const w = wordCount(s)
      if (w > MAX_SENTENCE_WORDS) {
        v.longSentences++
        v.examples.push(`sent/${w}w: ${s.slice(0, 70)}…`)
      }
      // The lens allows rhetorical questions in the closing engagement prompt only.
      if (index !== closingIndex && s.includes('?')) {
        v.bodyQuestions++
        v.examples.push(`question: ${s.slice(0, 70)}…`)
      }
      // Headlines may carry '!' per the lens; body copy may not. Headings are already excluded.
      if (s.includes('!')) {
        v.bodyExclamations++
        v.examples.push(`exclaim: ${s.slice(0, 70)}…`)
      }
    }
  })

  v.total = v.longSentences + v.longParagraphs + v.bodyQuestions + v.bodyExclamations
  return v
}

// ─────────────────────────────────────────────────────────────────────────────
// The five arms. Only the block inserted at the head of CREATOR LENS differs.
//
// EXPERIMENTAL VALIDITY DEPENDS ON THESE DIFFERING ONLY IN THE INTENDED DIMENSION.
// Arm | heading                        | values | exemption wording
//  B  | "derived from this lens"       | 20/4   | the lens's own vocabulary
//  C  | "apply to every publication"   | 25/5   | generic
//  D  | "apply to every publication"   | 20/4   | generic
//  E  | "derived from this lens"       | 20/4   | generic
// NOTE: no arm carries a heading that asserts the limits bind this publication WITHOUT also
// claiming derivation. The recommended honest constant block is therefore untested — see the
// analysis doc's Limits.
// ─────────────────────────────────────────────────────────────────────────────

/** Arm B — derived from xyz-2's own approved lens. This is what U4/U5 would emit. */
const DERIVED_PROJECTION = `### STRUCTURED CONSTRAINTS (derived from this lens — these are hard limits)

- max_sentence_words: 20
- max_paragraph_sentences: 4
- rhetorical_questions_in_body: forbidden (allowed only in the closing engagement prompt)
- exclamation_points_in_body: forbidden (allowed only in emoji-prefixed headlines)

Every sentence and paragraph you write must satisfy these before you consider the piece done.
`

/** Arm C — same four constraint TYPES, house-default values, not derived from any lens. */
const STATIC_HOUSE_RULES = `### HOUSE STYLE CONSTRAINTS (apply to every publication — these are hard limits)

- max_sentence_words: 25
- max_paragraph_sentences: 5
- rhetorical_questions_in_body: forbidden (allowed only in a closing prompt to the reader)
- exclamation_points_in_body: forbidden (allowed only in headlines)

Every sentence and paragraph you write must satisfy these before you consider the piece done.
`

/**
 * Arm D — FOLLOW-UP, not pre-registered. Added after run 1 showed B (derived, 20/4) beating
 * C (static, 25/5), because that comparison conflates two different things: deriving from the
 * client's lens, and simply carrying the correct threshold values. D is a static block with xyz-2's
 * values hardcoded — same numbers as B, none of the derivation. If D matches B, the benefit is the
 * VALUES reaching the writer in structured form, and derivation is merely the only way to get
 * per-client values at scale — not a source of benefit in itself.
 */
const STATIC_WITH_CORRECT_VALUES = `### HOUSE STYLE CONSTRAINTS (apply to every publication — these are hard limits)

- max_sentence_words: 20
- max_paragraph_sentences: 4
- rhetorical_questions_in_body: forbidden (allowed only in a closing prompt to the reader)
- exclamation_points_in_body: forbidden (allowed only in headlines)

Every sentence and paragraph you write must satisfy these before you consider the piece done.
`

/**
 * Arm E — FOLLOW-UP to the follow-up. D proved the VALUES are not what helps: D carries B's exact
 * numbers with generic framing and scores like C, which carries looser numbers with generic
 * framing. So whatever B has, it is in the WORDING, and the model cannot see whether a block was
 * derived — it only sees text.
 *
 * B and D differ in two ways at once: the heading line (section label + "derived from this lens" vs
 * "applies to every publication") and the exemption phrasing (B echoes the lens's own vocabulary —
 * "the closing engagement prompt", "emoji-prefixed headlines"). E holds B's heading line and uses
 * D's GENERIC exemptions, isolating the heading line.
 *
 * CAUTION when reading the D→E delta: the heading line changes in TWO ways at once (the section
 * label AND the derivation claim), so D→E isolates "the heading line", not any single clause.
 */
const DERIVED_HEADING_GENERIC_BODY = `### STRUCTURED CONSTRAINTS (derived from this lens — these are hard limits)

- max_sentence_words: 20
- max_paragraph_sentences: 4
- rhetorical_questions_in_body: forbidden (allowed only in a closing prompt to the reader)
- exclamation_points_in_body: forbidden (allowed only in headlines)

Every sentence and paragraph you write must satisfy these before you consider the piece done.
`

type Arm =
  | 'A_control'
  | 'B_derived'
  | 'C_static'
  | 'D_static_correct_values'
  | 'E_derived_heading_generic_body'

/**
 * `Record<Arm, string>` is load-bearing: TypeScript requires an entry for every member of `Arm`, so
 * a sixth arm added to the union fails the build here instead of silently inheriting the control's
 * empty block and reporting as a real arm.
 */
const ARM_HEADS: Record<Arm, string> = {
  A_control: '',
  B_derived: DERIVED_PROJECTION,
  C_static: STATIC_HOUSE_RULES,
  D_static_correct_values: STATIC_WITH_CORRECT_VALUES,
  E_derived_heading_generic_body: DERIVED_HEADING_GENERIC_BODY,
}

const ALL_ARMS: Arm[] = [
  'A_control',
  'B_derived',
  'C_static',
  'D_static_correct_values',
  'E_derived_heading_generic_body',
]

function buildUserPrompt(arm: Arm, lensMarkdown: string, article: { title: string; body: string }): string {
  const head = ARM_HEADS[arm]

  // Mirrors pipeline.ts's free-form text branch (the path the chat agent takes), MINUS the
  // `## SELECTED ANGLE` block, the `## NARRATIVE OUTLINE` storyboard block, and `brandContext`.
  // Those three are identical across arms, so every between-arm delta is unaffected — but the
  // prompt sent here is NOT byte-identical to production, so the ABSOLUTE rates are rates for this
  // abbreviated prompt, not for the deployed one.
  return `
## SOURCE ARTICLE
**Title:** ${article.title}

${article.body}

---

## CREATOR LENS
${head}${lensMarkdown}

---

## REQUESTED FORMAT
A short news piece for the publication's newsletter.
Target length: about 400 words.

---

Write the piece in EXACTLY the requested format, in the creator's voice, grounded in the source article. Return the JSON shape defined in your system prompt.
`.trim()
}

/**
 * The writer returns `{"content": {"title": …, "body": …}}` — `content` is an OBJECT, so an
 * earlier version of this that only checked for a string fell through to `JSON.stringify` and
 * scored the serialised blob. That blob has no real line breaks, so every paragraph check saw one
 * giant paragraph of escaped `\n`, and all three arms reported a clean zero.
 *
 * That is why `assertLooksLikeProse` runs on every extraction rather than on a sample: a scorer
 * reading the wrong field reports the same zero a compliant model does. `selftest` now exercises
 * both this function and that assertion — the regression guard used to be untested itself.
 */
export function extractProse(raw: string): string {
  const parsed = parseAIResponse(raw) as Record<string, unknown> | null
  if (!parsed) return raw

  const fromObject = (o: Record<string, unknown>): string | null => {
    for (const key of ['body', 'markdown', 'text', 'article', 'content']) {
      const v = o[key]
      if (typeof v === 'string' && v.trim()) return v
    }
    return null
  }

  const content = parsed.content
  if (content && typeof content === 'object') {
    const nested = fromObject(content as Record<string, unknown>)
    if (nested) return nested
  }

  const direct = fromObject(parsed)
  if (direct) return direct

  throw new Error(`could not find prose in model output: keys=${Object.keys(parsed).join(',')}`)
}

/** Refuse to score anything that is not prose. A blind scorer's zero is indistinguishable. */
export function assertLooksLikeProse(s: string, arm: string, trial: number): void {
  if (s.trimStart().startsWith('{') || s.trimStart().startsWith('[')) {
    throw new Error(`${arm}#${trial}: extracted text is JSON, not prose`)
  }
  if (!/\n\s*\n/.test(s)) {
    throw new Error(`${arm}#${trial}: extracted text has no paragraph breaks — scorer would be blind`)
  }
}

// ─────────────────────────────────────────────────────────────────────────────

const PLANTED = `# A heading that is fine

This sentence is deliberately far longer than the twenty word ceiling the lens sets because it keeps going and going well past the limit.

One. Two. Three. Four. Five.

Is this a rhetorical question in the body?

This one ends with an exclamation point!

Closing engagement prompt goes here.`

/** Exactly MAX_SENTENCE_WORDS + 1 = 21 words, to pin the boundary rather than a value far past it. */
const BOUNDARY_21_WORDS =
  'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty alpha.'
/** Exactly MAX_SENTENCE_WORDS = 20 words — must NOT count. */
const BOUNDARY_20_WORDS =
  'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty.'

function threw(fn: () => unknown): boolean {
  try {
    fn()
    return false
  } catch {
    return true
  }
}

/**
 * Every check is a THUNK, and a throwing thunk is a FAIL, not a crash.
 *
 * This matters more than it looks. When the checks were eager expressions in an array literal, a
 * regression that made one of them throw aborted `selftest()` before it printed a single line — so
 * the run produced no FAIL output at all and a mutation test that counted FAIL lines scored it as
 * "nothing broke". A gate whose failure mode is silence cannot prove the scorer is not blind, which
 * is the only job this gate has.
 */
function selftest() {
  const checks: Array<[string, () => boolean]> = [
    ['detects a >20-word sentence', () => scoreViolations(PLANTED).longSentences >= 1],
    ['detects a >4-sentence paragraph', () => scoreViolations(PLANTED).longParagraphs >= 1],
    ['detects a body question', () => scoreViolations(PLANTED).bodyQuestions >= 1],
    ['detects a body exclamation', () => scoreViolations(PLANTED).bodyExclamations >= 1],
    ['scores clean prose as zero', () => scoreViolations('Short line here.\n\nAnother short one.\n\nClose.').total === 0],
    [
      'exempts the closing prompt from the question rule',
      () => scoreViolations('Body line.\n\nWhat do you think?').bodyQuestions === 0,
    ],
    [
      'still scores a question that is NOT in the closing paragraph',
      () => scoreViolations('Is this counted?\n\nBody line.\n\nClosing prompt.').bodyQuestions === 1,
    ],

    // --- boundary, not "far past the limit" ---
    ['21 words counts as a long sentence', () => scoreViolations(`${BOUNDARY_21_WORDS}\n\nClose.`).longSentences === 1],
    ['20 words does NOT count', () => scoreViolations(`${BOUNDARY_20_WORDS}\n\nClose.`).longSentences === 0],

    // --- v1 defect regressions ---
    [
      'a heading with no blank line does not delete its body',
      () =>
        scoreViolations(
          `## Section title\nThis sentence is deliberately far longer than the twenty word ceiling the lens sets because it keeps going well past it.\n\nClosing prompt.`,
        ).longSentences === 1,
    ],
    ['a quoted sentence end still splits', () => sentencesOf('He said "it was short." The second sentence is also short.').length === 2],
    ['a markdown-emphasis sentence start still splits', () => sentencesOf('First sentence here. **Bold** lead-in starts the second one.').length === 2],
    ['an abbreviation does not split a sentence', () => sentencesOf('The U.S. market moved today.').length === 1],
    ['refuses to score a piece with no scorable paragraphs', () => threw(() => scoreViolations('## Only a heading'))],

    // --- the extraction path that produced the original all-zeros result ---
    [
      'extractProse reads the nested content object',
      () =>
        extractProse(JSON.stringify({ content: { title: 'T', body: 'Para one.\n\nPara two.' } })) ===
        'Para one.\n\nPara two.',
    ],
    [
      'extractProse reads a string content field',
      () => extractProse(JSON.stringify({ content: 'Para one.\n\nPara two.' })) === 'Para one.\n\nPara two.',
    ],
    [
      'extractProse throws rather than returning a blob',
      () => threw(() => extractProse(JSON.stringify({ quality_checks: { ok: true } }))),
    ],
    [
      'assertLooksLikeProse rejects a stringified object',
      () => threw(() => assertLooksLikeProse(JSON.stringify({ body: 'x' }), 'test', 0)),
    ],
    [
      'assertLooksLikeProse rejects text with no paragraph breaks',
      () => threw(() => assertLooksLikeProse('one line only', 'test', 0)),
    ],
    ['assertLooksLikeProse accepts real prose', () => !threw(() => assertLooksLikeProse('a\n\nb', 'test', 0))],
  ]

  let failed = 0
  for (const [name, fn] of checks) {
    let ok = false
    let note = ''
    try {
      ok = fn()
    } catch (err) {
      ok = false
      note = ` (threw: ${(err as Error).message.slice(0, 80)})`
    }
    if (!ok) failed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note}`)
  }
  console.log(`\nscorer v${SCORER_VERSION}, ${checks.length} checks, ${failed} failed`)
  process.exitCode = failed === 0 ? 0 : 1
}

interface TrialResult {
  arm: Arm
  trial: number
  v: Violations
  words: number
  prose: string
}

interface TrialFailure {
  arm: Arm
  trial: number
  reason: string
}

async function run(n: number) {
  const SP = requireDataDir()

  const rows = JSON.parse(readFileSync(`${SP}/live-lens-docs.json`, 'utf8')) as Array<{
    workspace: string | null
    lens_type: string
    doc: string
  }>
  const lensRow = rows.find((r) => r.lens_type === 'master' && r.workspace === 'xyz-2')
  if (!lensRow) throw new Error('no xyz-2 master lens in the dump')

  // Through the SHIPPED assembly, so the arms see exactly what production would send.
  const lensMarkdown = assembleLensText(
    { lens_type: 'master', json_payload: { master_lens_md: lensRow.doc } },
    '(No creator lens defined)',
  )

  const article = JSON.parse(readFileSync(`${SP}/spike-article.json`, 'utf8')) as {
    title: string
    body: string
  }

  const wanted = process.env.SPIKE_ARMS?.split(',').map((s) => s.trim())
  const arms: Arm[] = wanted ? ALL_ARMS.filter((a) => wanted.includes(a)) : ALL_ARMS

  const results: TrialResult[] = []
  const failures: TrialFailure[] = []
  const outPath = `${SP}/spike-results-${process.env.SPIKE_RUN_TAG || 'run'}.json`
  const flush = () =>
    writeFileSync(
      outPath,
      JSON.stringify({ scorerVersion: SCORER_VERSION, model: SPIKE_MODEL, n, arms, results, failures }, null, 2),
    )

  for (const arm of arms) {
    const userPrompt = buildUserPrompt(arm, lensMarkdown, article)
    for (let i = 0; i < n; i++) {
      // Retry the TRANSPORT only. A dropped socket killed run 2 after 7 trials, so the network call
      // is retried — but extraction and scoring are NOT, because retrying them would redraw the
      // sample on a criterion correlated with the outcome and quietly filter the worst outputs.
      let raw: string | null = null
      let lastError = ''
      for (let attempt = 0; attempt < 3 && raw === null; attempt++) {
        try {
          raw = await callOpenRouter(GENERATE_FREEFORM_TEXT, userPrompt, {
            model: SPIKE_MODEL,
            temperature: 0.7,
            maxTokens: 2048,
            timeout: 180_000,
            responseFormat: { type: 'json_object' },
            // callOpenRouter retries transients internally too; keep one layer here for a clean
            // restart and let its own layer handle the fast retries.
            maxRetries: 1,
          })
        } catch (err) {
          lastError = (err as Error).message
          console.log(`${arm} #${i} transport attempt ${attempt}: FAILED — ${lastError}`)
        }
      }

      if (raw === null) {
        failures.push({ arm, trial: i, reason: `transport: ${lastError}` })
        console.log(`${arm} #${i}: DROPPED (transport)`)
        flush()
        continue
      }

      // Scored exactly once. A failure here is recorded, never redrawn.
      try {
        const prose = extractProse(raw)
        assertLooksLikeProse(prose, arm, i)
        const v = scoreViolations(prose)
        results.push({ arm, trial: i, v, words: wordCount(prose), prose })
        console.log(
          `${arm} #${i}: total=${v.total} (sent=${v.longSentences} para=${v.longParagraphs} q=${v.bodyQuestions} ex=${v.bodyExclamations}) paras=${v.scoredParagraphs} words=${wordCount(prose)}`,
        )
      } catch (err) {
        failures.push({ arm, trial: i, reason: `scoring: ${(err as Error).message}` })
        console.log(`${arm} #${i}: DROPPED (scoring) — ${(err as Error).message}`)
      }
      flush()
    }
  }

  const summary = arms.map((arm) => {
    const rs = results.filter((r) => r.arm === arm)
    const mean = (f: (v: Violations) => number) =>
      rs.length ? rs.reduce((a, r) => a + f(r.v), 0) / rs.length : NaN
    const sd = (f: (v: Violations) => number) => {
      if (rs.length < 2) return NaN
      const m = mean(f)
      return Math.sqrt(rs.reduce((a, r) => a + (f(r.v) - m) ** 2, 0) / (rs.length - 1))
    }
    return {
      arm,
      requested: n,
      scored: rs.length,
      dropped: failures.filter((f) => f.arm === arm).length,
      meanTotal: +mean((v) => v.total).toFixed(2),
      sdTotal: +sd((v) => v.total).toFixed(2),
      meanLongSentences: +mean((v) => v.longSentences).toFixed(2),
      meanLongParagraphs: +mean((v) => v.longParagraphs).toFixed(2),
      meanBodyQuestions: +mean((v) => v.bodyQuestions).toFixed(2),
      meanBodyExclamations: +mean((v) => v.bodyExclamations).toFixed(2),
      cleanPieces: rs.filter((r) => r.v.total === 0).length,
      meanWords: Math.round(rs.reduce((a, r) => a + r.words, 0) / (rs.length || 1)),
    }
  })

  writeFileSync(
    outPath,
    JSON.stringify(
      { scorerVersion: SCORER_VERSION, model: SPIKE_MODEL, n, arms, summary, results, failures },
      null,
      2,
    ),
  )
  console.log('\n' + JSON.stringify(summary, null, 2))

  // The denominator is part of the result. A run that quietly scored fewer trials than it requested
  // must not be quoted as if it were complete.
  const short = summary.filter((s) => s.scored !== s.requested)
  if (short.length) {
    console.error(
      `\nINCOMPLETE RUN — do not quote these means. Short arms: ${short
        .map((s) => `${s.arm} ${s.scored}/${s.requested}`)
        .join(', ')}`,
    )
    process.exitCode = 1
  }
  const control = summary.find((s) => s.arm === 'A_control')
  if (control && control.scored > 0 && control.meanTotal === 0) {
    console.error('\nCONTROL SCORED ZERO — the scorer is blind or the pre-registration premise failed.')
    process.exitCode = 1
  }
}

const [cmd, nArg] = process.argv.slice(2)
if (cmd === 'selftest') selftest()
else if (cmd === 'run') run(Number(nArg) || 10)
else console.log('usage: selftest | run [n]')
