/**
 * ENG-274 — build a BLIND labelling sheet for the claim check's refusals.
 *
 *   npx tsx scripts/eng274-build-labelling-sheet.ts
 *
 * THE QUESTION. ENG-171 calibrated the judge at 6% false flags. On real generated bodies it
 * refuses ~46%. Those are only compatible if roughly 40% of what the writer produces genuinely
 * contains unsupported claims. Either that is true — a source-fidelity defect in the pipeline — or
 * the calibration does not describe production. A human reading body against sources settles it.
 *
 * WHY THE SHEET IS BLIND, AND WHY THAT IS NOT OPTIONAL. The labeller must not see the judge's
 * verdict, its refusal reason, or which arm a piece came from. This is the same bias ENG-162's
 * "blind ground truth" requirement was written for: shown a verdict first, a reader agrees with it,
 * and the exercise measures agreement-under-anchoring rather than accuracy. The judge's own account
 * would be the most tempting thing to include and the most corrosive — it is the thing under test.
 *
 * So this emits two files and you must only open the first:
 *
 *   eng274-labelling-sheet.md   body + sources + a blank verdict line. No judge output anywhere.
 *   eng274-key.json             piece id -> what the judge said. DO NOT OPEN UNTIL LABELS ARE IN.
 *
 * THE DECISION RULE, FIXED BEFORE ANY LABEL IS WRITTEN (a pre-registration, per the house pattern
 * in `scripts/evidence/2026-08-07-voice-fidelity-baseline-prereg.md`):
 *
 *   Let F = the share of judge-refused pieces the labeller marks SUPPORTED (i.e. false flags).
 *
 *     F <= 20%   the judge is broadly right. ~46% of output really is unsupported, and the finding
 *                is a WRITER/source-fidelity defect. ENG-171's 6% stands; it just never met this
 *                content.
 *     F >= 50%   the judge is over-refusing on real prose. ENG-171's 6% does not generalise, and
 *                the gate's bar is the defect.
 *     20% < F < 50%  mixed. Report as such and widen the sample rather than picking a story.
 *
 * Writing the rule down first is what stops the number being interpreted to taste afterwards.
 */
import { readFileSync, writeFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

import { resolveArticleBody } from '../src/lib/content/article-body'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

const RESULTS =
  '/private/tmp/claude-501/-Users-andreteow-windsurf-projects-a47-projects-a47-newsroom-platform-andre/fc643652-b343-41e3-aec6-1111d676877c/scratchpad/eng270-claim-check-remeasure.json'
const OUT_DIR = process.argv.includes('--out')
  ? process.argv[process.argv.indexOf('--out') + 1]!
  : 'docs/analysis'

interface Arm {
  pass: number
  refuse: number
  outage: number
  verdicts: Array<{ ok: boolean; overridable: boolean; completed: boolean; reason: string | null }>
}
interface Pair {
  runId: string
  title: string
  violations: number
  changed: boolean
  outcome: string
  original: Arm
  enforced: Arm
}

async function main() {
  const pairs = JSON.parse(readFileSync(RESULTS, 'utf8')) as Pair[]

  // The ORIGINAL arm only. The enforced arm is the same body after a rewrite, and ENG-273 showed
  // the two arms agree — including a second, near-identical copy of each piece would inflate n
  // without adding an independent judgement to label.
  //
  // Majority-of-three, because that is what the gate would actually do to the piece. A 1-of-3
  // refusal is judge noise (ENG-273 measured exactly that), not a block.
  const refused = pairs.filter((p) => p.original.refuse >= 2)

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  )

  const sheet: string[] = []
  const key: Record<string, unknown> = {}

  sheet.push('# ENG-274 — blind labelling sheet: is the claim check right to refuse these?')
  sheet.push('')
  sheet.push(
    'For each piece below, read the BODY against its SOURCES and answer one question:',
    '',
    '> Is every factual claim in the body supported by, and correctly attributed to, one of these sources?',
    '',
    'Write `SUPPORTED` or `UNSUPPORTED` on the verdict line. If UNSUPPORTED, quote the specific claim.',
    '',
    '**Do not open `eng274-key.json` until every verdict line is filled in.** It holds what the judge',
    'said, and reading it first turns this from a measurement into an agreement exercise.',
    '',
    'Pieces here were refused by the judge on at least 2 of 3 trials — what the gate would actually',
    'block. Nothing else about the judge\'s output appears in this file.',
    '',
    `## What ${refused.length} labels can and cannot settle`,
    '',
    `This corpus yields **${refused.length}** pieces at majority-of-three, not the 10–12 ENG-274 assumed.`,
    'At that n a single mislabel moves the result a whole category, so read the outcome as a DIRECTION',
    'to invest in, not a rate:',
    '',
    '| labeller says SUPPORTED | reading |',
    '| -- | -- |',
    '| 0 | the judge is right; ~46% of output really is unsupported — a writer/source defect |',
    '| 1 | mixed; widen the corpus before concluding |',
    '| 2 or more | the judge is over-refusing real prose; ENG-171\'s 6% does not generalise |',
    '',
    'Widening is cheap and does not need new judgements: re-run the ENG-273 harness on more articles.',
    'Do that BEFORE acting on a 1-vs-2 outcome — not after seeing which way it fell.',
    '',
    '---',
    '',
  )

  let n = 0
  for (const p of refused) {
    n += 1
    const label = `P${String(n).padStart(2, '0')}`

    const { data: out } = await supabase
      .from('content_outputs')
      .select('content, runs(news(sources))')
      .eq('run_id', p.runId)
      .eq('is_current', true)
      .maybeSingle()

    // `resolveArticleBody` is THE body-field resolver — the shape is `{ content: { body … } }`,
    // not a top-level `body`, and hand-rolling that here got it wrong the first time.
    //
    // The wrong version fell through to `JSON.stringify(content)`, which dumped `quality_checks`
    // into the sheet — including the writer's OWN verdict on itself:
    //
    //     source_grounded: "pass - All claims traced to source articles…"
    //
    // That is the same contamination as showing the judge's verdict, pointed the other way: it
    // anchors the labeller toward SUPPORTED before they have read a line. A blind sheet has to be
    // blind to BOTH machines that already have an opinion about this piece.
    const resolved = resolveArticleBody(out?.content)
    if (!resolved) {
      throw new Error(`no article body resolved for run ${p.runId} — refusing to emit a blank piece`)
    }
    const body = resolved.body

    const runs = out?.runs as { news?: { sources?: unknown } } | undefined
    const rawSources = runs?.news?.sources
    const sources = Array.isArray(rawSources) ? rawSources : []

    key[label] = {
      runId: p.runId,
      title: p.title,
      judgeRefusedTrials: `${p.original.refuse} of ${p.original.refuse + p.original.pass}`,
      outcome: p.outcome,
    }

    sheet.push(`## ${label}`)
    sheet.push('')
    sheet.push('**Verdict:** `________________`  (SUPPORTED / UNSUPPORTED — quote the claim if UNSUPPORTED)')
    sheet.push('')
    sheet.push('### Body')
    sheet.push('')
    sheet.push(body)
    sheet.push('')
    sheet.push(`### Sources (${sources.length})`)
    sheet.push('')
    if (sources.length === 0) {
      sheet.push('_No sources recorded on this run._')
      sheet.push('')
    }
    for (const [i, s] of sources.entries()) {
      const row = (s ?? {}) as Record<string, unknown>
      sheet.push(`#### S${i + 1} — ${String(row.source_name ?? 'unknown outlet')}`)
      sheet.push('')
      sheet.push(`- title: ${String(row.title ?? '')}`)
      sheet.push(`- url: ${String(row.url ?? '')}`)
      sheet.push('')
      sheet.push('```')
      sheet.push(String(row.excerpt ?? '').slice(0, 4000))
      sheet.push('```')
      sheet.push('')
    }
    sheet.push('---')
    sheet.push('')
  }

  const sheetPath = `${OUT_DIR}/2026-08-09-eng274-labelling-sheet.md`
  const keyPath = `${OUT_DIR}/2026-08-09-eng274-key.json`
  writeFileSync(sheetPath, sheet.join('\n'))
  writeFileSync(keyPath, JSON.stringify(key, null, 2))

  console.log(`pieces refused on >=2 of 3 trials (original arm): ${refused.length} of ${pairs.length}`)
  console.log(`sheet: ${sheetPath}`)
  console.log(`key:   ${keyPath}   <- do not open until labels are in`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
