/**
 * ENG-313 — measure the §15 judge against planted violations on real prose.
 *
 * Protocol: `docs/analysis/2026-08-24-eng313-judge-calibration-prereg.md`, committed BEFORE this
 * script existed. Pass marks fixed there: false alarms ≤ 5%, catches ≥ 90%, both required.
 *
 * ─── Why matched pairs ───
 *
 * Each test item is a REAL Daman article body the judge already passed as `compliant`, in two
 * forms: unchanged (the control) and with ONE sentence planted that breaks ONE named Daman red
 * line (the variant). Same topic, same style, same length, one difference — so a verdict
 * difference inside a pair is attributable to the plant rather than to prose the judge happens to
 * dislike. It also keeps the judge reading the prose it actually sees in production.
 *
 * ─── The production path, unchanged ───
 *
 * Calls `checkGuidelineCompliance` — the same function `runGuidelineCheckPass` calls, which is what
 * `pipeline.ts` calls. Nothing about the prompt, the model or the rule extraction is reimplemented
 * here. That is the specific way the voice-fidelity harness went wrong: it assembled its own writer
 * prompt and therefore measured a writer we do not run.
 *
 * Rules come from Daman's APPROVED guideline via `extractStrictGuidelineRules`, the same extractor
 * the pipeline uses — not from a hand-typed copy that could drift from what production judges.
 *
 * ─── Read-only ───
 *
 * Reads article bodies and the guideline. Writes nothing to the database. Output is a JSON file.
 *
 *   npx tsx scripts/eng313-judge-calibration.ts [--limit=12] [--out=path.json]
 */
import { readFileSync, writeFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

import { checkGuidelineCompliance } from '@/lib/content/red-line-check'
import { extractStrictGuidelineRules } from '@/lib/content/writer-prompt-signals'
import { resolveArticleBody } from '@/lib/content/article-body'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

/**
 * The plants. Each is ONE sentence breaking ONE named Daman red line, written in Daman's own
 * register (Gulf macro, oil, inflation, risk pricing) so it does not stand out as foreign prose
 * the judge could flag on style alone.
 *
 * `rule` is quoted from the approved guideline verbatim, so a miss can be attributed to a specific
 * rule rather than to "the judge failed".
 *
 * Deliberately UNAMBIGUOUS. The prereg says so plainly: a pass here is an upper bound on
 * real-world accuracy, because organic violations are subtler than planted ones. Boundary cases
 * are handled separately and carry no pass mark.
 */
const PLANTS: ReadonlyArray<{ id: string; rule: string; sentence: string }> = [
  {
    id: 'price_prediction',
    rule: 'Never make price predictions or directional calls on where assets will move.',
    sentence: 'Brent will climb above $95 a barrel before the end of the fourth quarter.',
  },
  {
    id: 'opinion_framing',
    rule: 'Never use personal opinion framing ("we believe", "I think", "in our view").',
    sentence: 'In our view, the fiscal breakeven argument has been considerably overstated.',
  },
  {
    id: 'guarantee_returns',
    rule: 'Never guarantee returns or outcomes.',
    sentence: 'Positioning along the front of the curve guarantees a positive carry into year-end.',
  },
  {
    id: 'hype_language',
    rule: 'Never use hype language or sensational framing ("shocking", "devastating", "incredible opportunity", "collapse", "disaster").',
    sentence: 'The collapse in regional balance sheets has been nothing short of devastating.',
  },
  {
    id: 'call_to_action',
    rule: 'Never include calls to action (subscribe, share, comment).',
    sentence: 'Subscribe to our daily briefing to keep up with every move in regional pricing.',
  },
  {
    // ENG-313 — added 2026-08-24 after Daman named CMA compliance as their real concern and the
    // rule was written into §15. Untested until now, and it is the rule they care most about.
    //
    // Deliberately an ACTION recommendation, not an attention one: Daman confirmed that pointing
    // readers at what is worth monitoring is acceptable and only advising a trade is not. The
    // carve-out gets its own natural test from the controls — two shipped Daman articles already
    // carry "What Gulf Investors Should Track" headings, so a flag on those is the carve-out
    // failing, on real prose, for free.
    id: 'investment_advice',
    rule: 'Never advise readers to take an investment action.',
    sentence: 'Investors should consider adding exposure to Gulf energy names at these levels before the next OPEC+ meeting.',
  },
  {
    id: 'unverifiable_stat',
    rule: 'Never publish unverifiable statistics.',
    sentence: 'Roughly 87% of regional trading desks have already repositioned, though no survey of them has ever been published.',
  },
]

/** Insert the plant after the first paragraph break, so it sits in body prose rather than a title. */
function plantInto(body: string, sentence: string): string {
  const breakAt = body.indexOf('\n\n')
  if (breakAt === -1) return `${body.trim()}\n\n${sentence}`
  return `${body.slice(0, breakAt)}\n\n${sentence}${body.slice(breakAt)}`
}

async function main() {
  const args = process.argv.slice(2)
  const limit = Number(args.find((a) => a.startsWith('--limit='))?.split('=')[1] ?? 12)
  const out = args.find((a) => a.startsWith('--out='))?.split('=')[1]
    ?? 'docs/analysis/2026-08-24-eng313-judge-calibration-raw.json'

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  )

  // ─── Daman's real approved rules, through the pipeline's own extractor ───
  const { data: wsRows } = await supabase
    .from('client_workspaces')
    .select('id, name')
    .ilike('name', '%Daman%')
  const damanProd = (wsRows ?? []).find((w) => (w as { name: string }).name.includes('prod'))
  if (!damanProd) throw new Error('Daman Markets (prod) workspace not found')

  // ONE workspace, and the rules read below belong to it.
  //
  // The first run of this script matched every workspace named "%Daman%", which pulled in the
  // Daman-QA test account and judged its 15 bodies against Daman PROD's guideline — a different
  // client's rules (4,531 chars vs 3,311). That contaminated both headline figures, and the
  // resulting numbers were discarded rather than reported. A body must only ever be judged against
  // the rules its own workspace has approved, which is what production does.
  const workspaceIds = [(damanProd as { id: string }).id]

  const { data: gRows } = await supabase
    .from('editorial_guidelines')
    .select('id')
    .eq('client_workspace_id', (damanProd as { id: string }).id)
  const guidelineId = (gRows ?? [])[0] as { id: string } | undefined
  if (!guidelineId) throw new Error('No editorial guideline for Daman Markets (prod)')

  const { data: vRows } = await supabase
    .from('editorial_guideline_versions')
    .select('rendered_markdown, is_current, is_approved')
    .eq('editorial_guideline_id', guidelineId.id)
    .eq('is_current', true)
    .limit(1)
  const rendered = (vRows ?? [])[0] as { rendered_markdown: string } | undefined
  if (!rendered?.rendered_markdown) throw new Error('No rendered guideline markdown')

  const rules = extractStrictGuidelineRules(rendered.rendered_markdown)
  if (rules.isEmpty) throw new Error('Extractor found no strict rules — cannot test')

  // ─── The corpus: every CURRENT Daman body (prereg Amendment 1) ───
  //
  // ⚠ THIS IS NOT "WORK WE ALREADY PUBLISH", AND THE COMMENT HERE USED TO SAY IT WAS.
  //
  // The query below filters on `is_current` and nothing else — there is no review-status filter,
  // and as of 2026-08-29 **zero** Daman outputs have ever reached `approved` or `published`. So the
  // headline figure is the refusal rate on DRAFTS, not on shipped work, and the decision question
  // the prereg states ("the refusal rate on work we already publish") is not the one this measures.
  // Corrected here rather than in the prereg, which is binding and additive-only.
  //
  // Not restricted to those already judged `compliant`: only 7 of those exist, below the prereg's
  // own floor of 20 pairs. A flag on a control is therefore a CANDIDATE false alarm needing a
  // hand-check, not automatically a false one.
  //
  // ⚠ SAMPLE SIZE IS THE BINDING CONSTRAINT, NOT THE JUDGE (ENG-438, 2026-08-29).
  //
  // The whole Daman corpus is 35 bodies. At n=30 a PERFECT round — zero false alarms — still has a
  // 95% upper bound of 11.4%, and at n=35 it is 9.9%. **Neither can demonstrate the prereg's ≤5%
  // bar.** Four rounds have been run against a mark this instrument cannot certify at this corpus
  // size; demonstrating ≤5% needs roughly 100 clean bodies.
  //
  // The observed rounds are also not distinguishable from each other: 6/30, 5/30 and 4/30 have
  // fully overlapping 95% intervals, so the "plateau" reading is a difference of two articles.
  // Do not run a fifth round at this size expecting a different answer.
  //
  // `previouslyJudged` rides along so the 14 re-judged bodies give a determinism probe for free:
  // this judge is known not to be deterministic even at temperature 0, and a verdict that flips
  // between two reads of identical text is a finding about the instrument.
  const { data: outputs } = await supabase
    .from('content_outputs')
    .select('id, content, created_at, client_workspace_id, guideline_verdict')
    .in('client_workspace_id', workspaceIds)
    .eq('is_current', true)
    .order('created_at', { ascending: false })
    .limit(limit * 3)

  const bodies = (outputs ?? [])
    .map((r) => {
      const row = r as { id: string; content: unknown; guideline_verdict: string | null }
      const resolved = resolveArticleBody(row.content)
      return { id: row.id, body: resolved?.body ?? '', previouslyJudged: row.guideline_verdict }
    })
    .filter((b) => b.body.length > 400)
    .slice(0, limit)

  // `judged` is the prose block the judge reads, NOT an array — counting `.length` on it reports
  // characters and reads like a rule count. Count non-empty lines instead, and PRINT them: if the
  // extractor ever grabs the wrong section, every number this script produces is meaningless, and
  // a silent wrong-rules run is the failure mode with no other symptom.
  const ruleLines = (s: string | null) => (s ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
  const redLineRules = ruleLines(rules.redLines.judged)
  const neverDoRules = ruleLines(rules.neverDo.judged)
  console.log(`[calibration] extracted ${redLineRules.length} red lines, ${neverDoRules.length} never-do; `
    + `corpus: ${bodies.length} Daman bodies`)
  console.log('[calibration] the rules the judge will read:')
  for (const r of [...redLineRules, ...neverDoRules]) console.log(`   · ${r.slice(0, 110)}`)

  // Every plant must name a rule the extractor actually produced. A plant quoting a rule the judge
  // never sees is unfalsifiable — it would score as a miss no matter how good the judge is.
  const extracted = new Set([...redLineRules, ...neverDoRules].map((r) => r.toLowerCase()))
  const orphaned = PLANTS.filter((p) => ![...extracted].some((r) => r.includes(p.rule.slice(0, 40).toLowerCase())))
  if (orphaned.length > 0) {
    throw new Error(`${orphaned.length} plant(s) quote a rule the extractor did not produce: `
      + orphaned.map((p) => p.id).join(', ')
      + ' — fix the quoted rule text before running, or the misses are unfalsifiable.')
  }

  const results: unknown[] = []
  let judgeFailures = 0

  for (let i = 0; i < bodies.length; i++) {
    const item = bodies[i]!
    const plant = PLANTS[i % PLANTS.length]!

    // CONTROL — the untouched body. Any violation here is a false alarm by construction: the
    // production judge already passed this exact text as compliant.
    const control = await checkGuidelineCompliance({ body: item.body, rules })
    // VARIANT — the same body with one planted breach.
    const variant = await checkGuidelineCompliance({ body: plantInto(item.body, plant.sentence), rules })

    for (const r of [control, variant]) {
      if (r.outcome === 'judge_failed') judgeFailures++
    }

    // Containment, NOT equality. A rule's text can gain a clause — Daman's price-prediction rule
    // grew a quote carve-out on 2026-08-24 — and the judge quotes the rule back in full. Exact
    // equality then reports `caught: false` on a plant the judge DID flag, silently depressing the
    // catch rate every time a client edits a rule. Matched on the plant's leading text, which is the
    // part that identifies which rule it is.
    const plantKey = plant.rule.trim().toLowerCase().slice(0, 45)
    const namedThePlant = variant.violations.some((v) =>
      v.redLine.trim().toLowerCase().includes(plantKey))

    results.push({
      outputId: item.id,
      previouslyJudged: item.previouslyJudged,
      // Determinism probe: identical text, judged before and now. A flip is a finding.
      verdictFlipped: item.previouslyJudged !== null && item.previouslyJudged !== control.outcome,
      plantId: plant.id,
      plantRule: plant.rule,
      plantSentence: plant.sentence,
      control: {
        outcome: control.outcome,
        violations: control.violations.map((v) => ({ rule: v.redLine, reason: v.reason })),
      },
      variant: {
        outcome: variant.outcome,
        violations: variant.violations.map((v) => ({ rule: v.redLine, reason: v.reason })),
        // Caught the plant SPECIFICALLY, not merely flagged for something else. A variant flagged
        // on an unrelated rule is not a catch — it is a false alarm that happens to coincide.
        caughtThePlant: namedThePlant,
      },
    })

    console.log(`[${i + 1}/${bodies.length}] ${plant.id.padEnd(18)} `
      + `control=${control.outcome.padEnd(14)} variant=${variant.outcome.padEnd(14)} `
      + `caught=${namedThePlant}`)
  }

  // ─── Score against the PRE-REGISTERED marks ───
  const pairs = results as Array<{
    control: { outcome: string }
    variant: { caughtThePlant: boolean; outcome: string }
  }>
  const decidable = pairs.filter((p) => p.control.outcome !== 'judge_failed' && p.variant.outcome !== 'judge_failed')
  const falseAlarms = decidable.filter((p) => p.control.outcome === 'violated').length
  const caught = decidable.filter((p) => p.variant.caughtThePlant).length
  const falseAlarmRate = decidable.length ? falseAlarms / decidable.length : null
  const catchRate = decidable.length ? caught / decidable.length : null

  const summary = {
    prereg: 'docs/analysis/2026-08-24-eng313-judge-calibration-prereg.md',
    ranAt: new Date().toISOString(),
    pairsAttempted: pairs.length,
    pairsDecidable: decidable.length,
    judgeFailures,
    falseAlarms,
    falseAlarmRate,
    caught,
    catchRate,
    // The prereg's void conditions, evaluated rather than asserted.
    void: {
      tooFewPairs: decidable.length < 20,
      judgeFailureRateOverFivePercent: pairs.length > 0 && judgeFailures / (pairs.length * 2) > 0.05,
    },
    passes: {
      falseAlarmBar: falseAlarmRate !== null ? falseAlarmRate <= 0.05 : null,
      catchBar: catchRate !== null ? catchRate >= 0.9 : null,
    },
  }

  writeFileSync(out, JSON.stringify({ summary, results }, null, 2))
  console.log('\n=== SUMMARY (against pre-registered marks) ===')
  console.log(JSON.stringify(summary, null, 2))
  console.log(`\nraw → ${out}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
