/**
 * ENG-271 — is the judge's null-content failure deterministic on an input, or transient?
 *
 *   npx tsx scripts/eng271-null-content-probe.ts --n 12 --excerpts 5 --chars 4000
 *   npx tsx scripts/eng271-null-content-probe.ts --n 6 --easy      // trivially-supported control
 *
 * `--easy` builds the checked text out of the excerpts, so every claim is supported and the model
 * has nothing to weigh. Default (`hard`) keeps the same prompt SIZE and makes the judgement
 * contested. Both are controls: neither reproduced the failure, which is how prompt size was ruled
 * out — see the results in `scripts/evidence/2026-08-09-eng271-judge-token-budget.md`.
 *
 * WHY THIS EXISTS. The re-measurement saw 14 of 40 judgements return `content: null`. Two very
 * different worlds produce that number, and the fix differs completely between them:
 *
 *   DETERMINISTIC — some inputs always fail (prompt size, a content filter, JSON mode against a
 *     reasoning model). Then a retry is worthless (temperature is 0; ENG-171 established that
 *     repeat-and-vote cannot recover a deterministic miss) and the fix is a token/prompt change.
 *   TRANSIENT — any input can fail some of the time, provider-side. Then a token bump fixes
 *     nothing and the honest answer is a bounded retry plus the observability to see it.
 *
 * The full harness cannot separate these: it judges each body once, so a failure and a success are
 * different bodies. This calls the SAME prompt N times and counts. That is the whole design.
 *
 * It deliberately does NOT use the enforcement loop or the database — the loop costs a Sonnet
 * rewrite per pair and has nothing to do with the question. The prompt is built to the shape the
 * crashed calls actually carried: `excerptChars: [4000, 3999, 4000, 3999]`, 4–5 sources, the
 * two-block (U8) path with a `checkedText` slot.
 */
import { readFileSync } from 'node:fs'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

const arg = (k: string, d: number): number => {
  const i = process.argv.indexOf(k)
  if (i < 0 || !process.argv[i + 1]) return d
  const n = Number(process.argv[i + 1])
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${k} expects a positive number, got "${process.argv[i + 1]}"`)
  return n
}

const N = arg('--n', 12)
const EXCERPTS = arg('--excerpts', 5)
const CHARS = arg('--chars', 4000)

/**
 * Prose, not filler. A `lorem`-style block is not the input under test: a reasoning model spends
 * its budget on how hard the material is, and repeated tokens are trivially cheap to think about.
 * This is dense, claim-bearing, quote-carrying financial/geopolitical copy — the class every
 * crashed call in the re-measurement belonged to.
 */
const SENTENCES = [
  'The Dow Jones Industrial Average closed at 42,118.44 on Tuesday, down 312 points, as investors weighed the Federal Reserve\'s signal that rate cuts may slow.',
  '"We are not on a preset course," Chair Jerome Powell told reporters, declining to commit to a September move.',
  'Brent crude settled at $84.12 a barrel after the Strait of Hormuz disruption entered its third week, according to two people familiar with the shipping schedules.',
  'Nvidia shares fell 4.1 per cent in after-hours trading despite reporting revenue of $30.04bn, above the $28.7bn consensus.',
  'The European Central Bank held its deposit rate at 3.75 per cent, with President Christine Lagarde warning that "services inflation remains stubborn."',
  'Analysts at Goldman Sachs cut their year-end S&P 500 target to 5,600 from 5,900, citing margin compression across consumer staples.',
]

function excerpt(i: number, chars: number): string {
  let s = `Outlet: ${['Reuters', 'Bloomberg', 'Financial Times', 'The Wall Street Journal', 'Associated Press'][i % 5]}\n`
  s += `URL: https://example.invalid/story-${i}\n`
  s += 'Excerpt: '
  let k = 0
  while (s.length < chars) {
    s += SENTENCES[(i + k) % SENTENCES.length] + ' '
    k++
  }
  return s.slice(0, chars)
}

async function main() {
  const { judgeGrounded } = await import('../src/lib/ai/grounded-judge')
  const { DEFAULT_CLAIM_CHECK_MODEL, CLAIM_CHECK_TIMEOUT_MS } = await import(
    '../src/lib/content/claim-check-config'
  )

  const sourceBlock = Array.from({ length: EXCERPTS }, (_, i) => excerpt(i, CHARS)).join('\n\n---\n\n')

  /**
   * MEASURED CORRECTION (2026-08-09). The first probe built `checked` out of the excerpt sentences
   * verbatim, so every claim was trivially supported: 0/6 failures at 3.4–9.9s, nowhere near the
   * 1500-token cap. That disproved prompt SIZE as the trigger — 9k prompt tokens on an easy call
   * costs almost no thinking.
   *
   * What the real failures have is DIFFICULTY. `hard` keeps the same prompt size and makes the
   * judgement genuinely contested: figures moved by small amounts, a quote reattributed to the
   * wrong speaker, a causal claim the excerpts do not make. That is what forces the model to
   * cross-check every claim against five excerpts — and that is where the token budget goes.
   */
  const HARD = [
    'The Dow Jones Industrial Average closed at 42,118.44 on Tuesday, down 412 points, as investors weighed the Federal Reserve\'s decision to pause rate cuts entirely.',
    '"We are not on a preset course," Christine Lagarde told reporters, ruling out a September move.',
    'Brent crude settled at $88.12 a barrel after the Strait of Hormuz disruption entered its fourth week.',
    'Nvidia shares rose 4.1 per cent in after-hours trading after reporting revenue of $30.04bn, below the $28.7bn consensus.',
    'The European Central Bank cut its deposit rate to 3.5 per cent, with Jerome Powell warning that "services inflation remains stubborn."',
    'Goldman Sachs raised its year-end S&P 500 target to 5,900 from 5,600, citing margin expansion across consumer staples.',
    'The oil disruption is the direct cause of the equity sell-off, according to the sources cited above.',
  ]
  const mode = process.argv.includes('--easy') ? 'easy' : 'hard'
  const checked =
    mode === 'easy'
      ? SENTENCES.join(' ') + ' ' + SENTENCES.slice(0, 3).join(' ')
      : HARD.join(' ') + ' ' + HARD.slice(0, 3).join(' ')

  console.log(
    `probe: n=${N} · excerpts=${EXCERPTS} × ${CHARS} chars · source block ${sourceBlock.length} chars · ` +
      `checked ${checked.length} chars · model ${DEFAULT_CLAIM_CHECK_MODEL} · mode ${mode}`,
  )
  console.log('the SAME prompt every time — any variation in outcome is the provider, not the input\n')

  const outcomes: string[] = []
  for (let i = 0; i < N; i++) {
    const t = Date.now()
    const v = await judgeGrounded({
      untrustedText: sourceBlock,
      checkedText: checked,
      considerSourceLabels: true,
      question: 'Is every factual claim in the checked text supported by the source excerpts?',
      verdictSchema: {
        verdicts: ['supported', 'unsupported', 'unclear'],
        closedVerdict: 'unsupported',
        minScore: 0,
        maxScore: 5,
        closedScore: 0,
      },
      model: DEFAULT_CLAIM_CHECK_MODEL,
      // Production passes `config.timeoutMs` (60s). `judgeGrounded`'s own default is 15s, which is
      // the U2 path's budget — probing at that would measure a timeout the claim check never uses,
      // and the whole point here is how much generation fits inside the REAL budget.
      timeoutMs: CLAIM_CHECK_TIMEOUT_MS,
    })
    const tag = v.failed ? 'FAILED' : `${v.verdict}/${v.score}`
    outcomes.push(tag)
    console.log(`  ${String(i + 1).padStart(2)}. ${tag.padEnd(16)} ${Date.now() - t}ms`)
  }

  const failed = outcomes.filter((o) => o === 'FAILED').length
  console.log(`\nfailed ${failed}/${N} (${((failed / N) * 100).toFixed(0)}%)`)
  console.log(
    failed === 0
      ? 'This prompt shape does not reproduce it. Either the cause is elsewhere or it is transient at a low rate.'
      : failed === N
        ? 'DETERMINISTIC on this input — a retry cannot help. Look at token budget / response format.'
        : 'MIXED on an IDENTICAL prompt — the cause is provider-side and transient. A bounded retry is the honest fix; a token bump is not.',
  )
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
