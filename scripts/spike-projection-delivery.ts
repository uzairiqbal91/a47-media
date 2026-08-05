/**
 * SPIKE — does delivering the lens's machine-checkable constraints as a structured block reduce
 * violations of those constraints in the output?
 *
 * Pre-registration: scratchpad/spike-preregistration.md, written before any model call.
 * TEMPORARY. Delete after the finding is written up.
 *
 *   npx tsx scripts/spike-projection-delivery.ts selftest    # scorer non-vacuity gate
 *   npx tsx scripts/spike-projection-delivery.ts run [n]     # n trials per arm (default 10)
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { GENERATE_FREEFORM_TEXT } from '../src/lib/ai/text-prompts'
import { callOpenRouter, parseAIResponse } from '../src/lib/ai/openrouter'
import { assembleLensText } from '../src/lib/lens/lens-assembly'

/**
 * Where the two inputs live: `live-lens-docs.json` (a dump of live lens documents) and
 * `spike-article.json` (one real source article). Both are produced by the SQL in
 * `docs/analysis/2026-08-05-projection-delivery-spike.md`. Kept out of the repo — they are
 * production client content.
 */
const SP = process.env.SPIKE_DATA_DIR
if (!SP) {
  console.error('Set SPIKE_DATA_DIR to a directory holding live-lens-docs.json and spike-article.json')
  process.exit(1)
}

// ─────────────────────────────────────────────────────────────────────────────
// The four constraints, taken from what xyz-2's approved lens actually states.
// ─────────────────────────────────────────────────────────────────────────────

const MAX_SENTENCE_WORDS = 20
const MAX_PARAGRAPH_SENTENCES = 4

/** Split prose into paragraphs, dropping headings, list items, blockquotes and code. */
function paragraphsOf(markdown: string): string[] {
  return markdown
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .filter((p) => !/^#{1,6}\s/.test(p))
    .filter((p) => !/^[-*+]\s/.test(p) && !/^\d+[.)]\s/.test(p))
    .filter((p) => !/^>/.test(p))
    .filter((p) => !/^```/.test(p))
}

/** Naive but adequate sentence split: terminator followed by space + capital, or end of string. */
function sentencesOf(paragraph: string): string[] {
  return paragraph
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'“‘🚨🎬🤖💔])/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function wordCount(s: string): number {
  return s.replace(/[#*_`>]/g, '').split(/\s+/).filter(Boolean).length
}

/**
 * The LAST paragraph is the closing engagement prompt, which the lens explicitly exempts from the
 * no-rhetorical-questions rule ("Rhetorical questions appear only in the closing engagement
 * prompt"). Scoring it as a violation would measure the scorer's ignorance of the lens.
 */
export interface Violations {
  longSentences: number
  longParagraphs: number
  bodyQuestions: number
  bodyExclamations: number
  total: number
  examples: string[]
}

export function scoreViolations(markdown: string): Violations {
  const paras = paragraphsOf(markdown)
  // Exempt the closing engagement prompt + CTA — the lens's own carve-out.
  const body = paras.slice(0, Math.max(0, paras.length - 2))

  const v: Violations = {
    longSentences: 0,
    longParagraphs: 0,
    bodyQuestions: 0,
    bodyExclamations: 0,
    total: 0,
    examples: [],
  }

  for (const p of body) {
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
      if (s.includes('?')) {
        v.bodyQuestions++
        v.examples.push(`question: ${s.slice(0, 70)}…`)
      }
      // Headlines may carry '!' per the lens; body copy may not. Headings are already excluded.
      if (s.includes('!')) {
        v.bodyExclamations++
        v.examples.push(`exclaim: ${s.slice(0, 70)}…`)
      }
    }
  }

  v.total = v.longSentences + v.longParagraphs + v.bodyQuestions + v.bodyExclamations
  return v
}

// ─────────────────────────────────────────────────────────────────────────────
// The three arms. Only the block inserted at the head of CREATOR LENS differs.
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
 * B and D differ in two ways at once: the heading ("derived from this lens" vs "applies to every
 * publication") and the exemption phrasing (B echoes the lens's own vocabulary — "the closing
 * engagement prompt", "emoji-prefixed headlines"). E holds B's heading and uses D's GENERIC
 * exemptions, isolating the heading.
 *
 *   E ≈ B → a constant heading does the work. No derivation needed; U4 is a prompt edit.
 *   E ≈ D → the client's own vocabulary does the work, and that genuinely requires derivation.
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

function buildUserPrompt(arm: Arm, lensMarkdown: string, article: { title: string; body: string }): string {
  const head =
    arm === 'B_derived'
      ? DERIVED_PROJECTION
      : arm === 'C_static'
        ? STATIC_HOUSE_RULES
        : arm === 'D_static_correct_values'
          ? STATIC_WITH_CORRECT_VALUES
          : arm === 'E_derived_heading_generic_body'
            ? DERIVED_HEADING_GENERIC_BODY
            : ''

  // Mirrors pipeline.ts's free-form text branch (the path the chat agent takes), minus the angle
  // and storyboard blocks, which are identical across arms and would only add cost.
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
 * reading the wrong field reports the same zero a compliant model does.
 */
function extractProse(raw: string): string {
  const parsed = parseAIResponse(raw) as Record<string, unknown> | null
  if (!parsed) return raw

  const fromObject = (o: Record<string, unknown>): string | null => {
    for (const key of ['body', 'markdown', 'text', 'article', 'content']) {
      const v = o[key]
      if (typeof v === 'string' && v.trim()) return v
    }
    return null
  }

  const direct = fromObject(parsed)
  if (direct) return direct

  const content = parsed.content
  if (content && typeof content === 'object') {
    const nested = fromObject(content as Record<string, unknown>)
    if (nested) return nested
  }
  throw new Error(`could not find prose in model output: keys=${Object.keys(parsed).join(',')}`)
}

/** Refuse to score anything that is not prose. A blind scorer's zero is indistinguishable. */
function assertLooksLikeProse(s: string, arm: string, trial: number): void {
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

Closing engagement prompt goes here.

Newsletter CTA goes here.`

function selftest() {
  const v = scoreViolations(PLANTED)
  const checks: Array<[string, boolean]> = [
    ['detects a >20-word sentence', v.longSentences >= 1],
    ['detects a >4-sentence paragraph', v.longParagraphs >= 1],
    ['detects a body question', v.bodyQuestions >= 1],
    ['detects a body exclamation', v.bodyExclamations >= 1],
    ['scores clean prose as zero', scoreViolations('Short line here.\n\nAnother short one.\n\nClose.\n\nCTA.').total === 0],
    ['exempts the closing prompt from the question rule', scoreViolations('Body line.\n\nWhat do you think?\n\nSubscribe here.').bodyQuestions === 0],
  ]
  for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  console.log(JSON.stringify(v, null, 2))
  process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1
}

async function run(n: number) {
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

  const ALL: Arm[] = [
    'A_control',
    'B_derived',
    'C_static',
    'D_static_correct_values',
    'E_derived_heading_generic_body',
  ]
  const wanted = process.env.SPIKE_ARMS?.split(',').map((s) => s.trim())
  const arms: Arm[] = wanted ? ALL.filter((a) => wanted.includes(a)) : ALL

  const results: Array<{ arm: Arm; trial: number; v: Violations; words: number; prose: string }> = []
  const outPath = `${SP}/spike-results-${process.env.SPIKE_RUN_TAG || 'run'}.json`

  for (const arm of arms) {
    const userPrompt = buildUserPrompt(arm, lensMarkdown, article)
    for (let i = 0; i < n; i++) {
      // A dropped socket killed run 2 after 7 trials. Retry transients, and flush after EVERY
      // trial so a crash costs one call rather than the whole run.
      let done = false
      for (let attempt = 0; attempt < 3 && !done; attempt++) {
        try {
          const raw = await callOpenRouter(GENERATE_FREEFORM_TEXT, userPrompt, {
            temperature: 0.7,
            maxTokens: 2048,
            timeout: 180_000,
            responseFormat: { type: 'json_object' },
          })
          const prose = extractProse(raw)
          assertLooksLikeProse(prose, arm, i)
          const v = scoreViolations(prose)
          results.push({ arm, trial: i, v, words: wordCount(prose), prose })
          console.log(`${arm} #${i}: total=${v.total} (sent=${v.longSentences} para=${v.longParagraphs} q=${v.bodyQuestions} ex=${v.bodyExclamations}) words=${wordCount(prose)}`)
          done = true
        } catch (err) {
          console.log(`${arm} #${i} attempt ${attempt}: FAILED — ${(err as Error).message}`)
        }
      }
      writeFileSync(outPath, JSON.stringify({ n, results }, null, 2))
    }
  }

  const summary = arms.map((arm) => {
    const rs = results.filter((r) => r.arm === arm)
    const mean = (f: (v: Violations) => number) =>
      rs.length ? rs.reduce((a, r) => a + f(r.v), 0) / rs.length : NaN
    return {
      arm,
      trials: rs.length,
      meanTotal: +mean((v) => v.total).toFixed(2),
      meanLongSentences: +mean((v) => v.longSentences).toFixed(2),
      meanLongParagraphs: +mean((v) => v.longParagraphs).toFixed(2),
      meanBodyQuestions: +mean((v) => v.bodyQuestions).toFixed(2),
      meanBodyExclamations: +mean((v) => v.bodyExclamations).toFixed(2),
      cleanPieces: rs.filter((r) => r.v.total === 0).length,
      meanWords: Math.round(mean(() => 0) || 0) || Math.round(rs.reduce((a, r) => a + r.words, 0) / (rs.length || 1)),
    }
  })

  writeFileSync(outPath, JSON.stringify({ n, summary, results }, null, 2))
  console.log('\n' + JSON.stringify(summary, null, 2))
}

const [cmd, nArg] = process.argv.slice(2)
if (cmd === 'selftest') selftest()
else if (cmd === 'run') run(Number(nArg) || 10)
else console.log('usage: selftest | run [n]')
