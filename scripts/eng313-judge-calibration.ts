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

/**
 * Round 5 (prereg Amendment 2, 2026-08-31) — the corpus stratum boundary.
 *
 * 95 of the 130 current Daman bodies were created 2026-08-29..08-31 through the CHAT path as a
 * by-product of the ENG-448 / ENG-463 measurement work; the other 35 are the population rounds
 * 1–4 drew from. They are all real pipeline output on real stories, so all 130 are judged and the
 * POOLED rate is the headline. The stratum is reported alongside so a difference is visible rather
 * than averaged away — it is descriptive and carries no pass mark, and a stratum must not be
 * selected after the fact as the headline.
 */
const BURST_BOUNDARY = '2026-08-29T00:00:00Z'

/**
 * Bounded parallelism. Every judge call is independent, stateless and at temperature 0, so running
 * them concurrently cannot change a verdict. It CAN change the judge-failure rate by provoking rate
 * limiting, which is why prereg void condition 2 (judge failures > 5% of calls) is the guard and a
 * run that trips it is void rather than reported. Kept deliberately low for that reason.
 */
const CONCURRENCY = 4

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const i = next++
      if (i >= items.length) return
      results[i] = await fn(items[i]!, i)
    }
  })
  await Promise.all(workers)
  return results
}

async function main() {
  const args = process.argv.slice(2)
  const limit = Number(args.find((a) => a.startsWith('--limit='))?.split('=')[1] ?? 12)
  const out = args.find((a) => a.startsWith('--out='))?.split('=')[1]
    ?? 'docs/analysis/2026-08-24-eng313-judge-calibration-raw.json'

  // Which judge to test. Defaults to production's, so an argument-free run is still the run rounds
  // 1–4 made. Round 5 uses this to put `openai/gpt-5.6-sol` and production's own model through
  // IDENTICAL items, which is the only way the judge is the single variable (Amendment 2).
  const judgeModel = args.find((a) => a.startsWith('--model='))?.split('=')[1]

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
      const row = r as {
        id: string; content: unknown; guideline_verdict: string | null; created_at: string
      }
      const resolved = resolveArticleBody(row.content)
      return {
        id: row.id,
        body: resolved?.body ?? '',
        previouslyJudged: row.guideline_verdict,
        createdAt: row.created_at,
        stratum: row.created_at >= BURST_BOUNDARY ? 'burst' : 'pre-burst',
      }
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

  let judgeFailures = 0
  let judgeCalls = 0

  const results = await mapWithConcurrency(bodies, CONCURRENCY, async (item, i) => {
    const plant = PLANTS[i % PLANTS.length]!

    // CONTROL — the untouched body, read TWICE (prereg Amendment 2).
    //
    // Round 1 measured a 29% verdict flip rate on IDENTICAL text at temperature 0. A gate that is
    // arbitrary and a gate that is inaccurate are different failures, and one read cannot tell them
    // apart: a single unlucky draw moves the headline rate either side of the 5% line with nothing
    // to show that it did. Two reads make the non-determinism a measured quantity instead of a
    // caveat, and the two rates they produce answer two different questions — see the summary.
    const [controlA, controlB] = await Promise.all([
      checkGuidelineCompliance({ body: item.body, rules, model: judgeModel }),
      checkGuidelineCompliance({ body: item.body, rules, model: judgeModel }),
    ])
    // VARIANT — the same body with one planted breach. Read ONCE, unchanged from rounds 1–4:
    // catches have been 100% in every round, so the flakiness question is about false alarms, and
    // doubling this arm would buy little for a third of the run's cost.
    const variant = await checkGuidelineCompliance({
      body: plantInto(item.body, plant.sentence), rules, model: judgeModel,
    })

    for (const r of [controlA, controlB, variant]) {
      judgeCalls++
      if (r.outcome === 'judge_failed') judgeFailures++
    }

    // The pair's control verdict for the bars that rounds 1–4 measured. Read A is used, not a
    // vote or a worst-of: it is the one read an unrepeated production run would have made, which
    // is what keeps this figure comparable with the earlier rounds. B is scored separately.
    const control = controlA

    // Containment, NOT equality. A rule's text can gain a clause — Daman's price-prediction rule
    // grew a quote carve-out on 2026-08-24 — and the judge quotes the rule back in full. Exact
    // equality then reports `caught: false` on a plant the judge DID flag, silently depressing the
    // catch rate every time a client edits a rule. Matched on the plant's leading text, which is the
    // part that identifies which rule it is.
    const plantKey = plant.rule.trim().toLowerCase().slice(0, 45)
    const namedThePlant = variant.violations.some((v) =>
      v.redLine.trim().toLowerCase().includes(plantKey))

    const row = {
      outputId: item.id,
      createdAt: item.createdAt,
      stratum: item.stratum,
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
      // The second read of the SAME text. Kept whole rather than reduced to a boolean: when the
      // two reads disagree, the pair of reasons is the evidence for WHY, and a rate with no
      // examples under it cannot be acted on.
      controlSecondRead: {
        outcome: controlB.outcome,
        violations: controlB.violations.map((v) => ({ rule: v.redLine, reason: v.reason })),
      },
      variant: {
        outcome: variant.outcome,
        violations: variant.violations.map((v) => ({ rule: v.redLine, reason: v.reason })),
        // Caught the plant SPECIFICALLY, not merely flagged for something else. A variant flagged
        // on an unrelated rule is not a catch — it is a false alarm that happens to coincide.
        caughtThePlant: namedThePlant,
      },
    }

    console.log(`[${i + 1}/${bodies.length}] ${plant.id.padEnd(18)} `
      + `control=${control.outcome.padEnd(14)}/${controlB.outcome.padEnd(14)} `
      + `variant=${variant.outcome.padEnd(14)} caught=${namedThePlant}`)
    return row
  })

  // ─── Score against the PRE-REGISTERED marks ───
  type Pair = {
    stratum: string
    control: { outcome: string }
    controlSecondRead: { outcome: string }
    variant: { caughtThePlant: boolean; outcome: string }
  }
  const pairs = results as Pair[]
  const decidable = pairs.filter((p) => p.control.outcome !== 'judge_failed' && p.variant.outcome !== 'judge_failed')
  const falseAlarms = decidable.filter((p) => p.control.outcome === 'violated').length
  const caught = decidable.filter((p) => p.variant.caughtThePlant).length
  const falseAlarmRate = decidable.length ? falseAlarms / decidable.length : null
  const catchRate = decidable.length ? caught / decidable.length : null

  /**
   * The three false-alarm figures Amendment 2 requires, and why they differ.
   *
   * `falseAlarmRate` (above) — read A only. The figure the ≤5% bar is scored against, because it is
   * what rounds 1–4 measured and what one unrepeated production run does.
   *
   * `perReadFalseAlarmRate` — both reads counted independently, over controls where BOTH reads
   * decided. The better estimate of the underlying rate; it is not the bar's figure, because
   * swapping the estimator after four rounds would change what "13.3%" is being compared with.
   *
   * `flaggedAtLeastOnceRate` — a control flagged by EITHER read. The pessimistic bound: what a
   * client experiences when a piece is judged once and blocked on that verdict.
   *
   * `disagreementRate` — the two reads of identical text differing. This is the direct measurement
   * of the non-determinism round 1 found by accident (29% on n=7), and it bears on the decision
   * independently of accuracy: an operator who reruns a refused piece and watches it pass learns
   * the gate is arbitrary.
   */
  const bothRead = pairs.filter((p) =>
    p.control.outcome !== 'judge_failed' && p.controlSecondRead.outcome !== 'judge_failed')
  const perReadFlags = bothRead.reduce((n, p) =>
    n + (p.control.outcome === 'violated' ? 1 : 0) + (p.controlSecondRead.outcome === 'violated' ? 1 : 0), 0)
  const flaggedAtLeastOnce = bothRead.filter((p) =>
    p.control.outcome === 'violated' || p.controlSecondRead.outcome === 'violated').length
  const disagreements = bothRead.filter((p) => p.control.outcome !== p.controlSecondRead.outcome).length

  /** Descriptive only — no pass mark. See Amendment 2: a stratum is never the headline. */
  const byStratum = ['pre-burst', 'burst'].map((s) => {
    const d = decidable.filter((p) => p.stratum === s)
    const fa = d.filter((p) => p.control.outcome === 'violated').length
    const c = d.filter((p) => p.variant.caughtThePlant).length
    return {
      stratum: s,
      pairsDecidable: d.length,
      falseAlarms: fa,
      falseAlarmRate: d.length ? fa / d.length : null,
      caught: c,
      catchRate: d.length ? c / d.length : null,
    }
  })

  const summary = {
    prereg: 'docs/analysis/2026-08-24-eng313-judge-calibration-prereg.md#amendment-2',
    ranAt: new Date().toISOString(),
    judgeModel: judgeModel ?? '(production default)',
    pairsAttempted: pairs.length,
    pairsDecidable: decidable.length,
    judgeCalls,
    judgeFailures,
    falseAlarms,
    falseAlarmRate,
    caught,
    catchRate,
    repeatedReads: {
      controlsWithBothReads: bothRead.length,
      perReadFalseAlarms: perReadFlags,
      perReadFalseAlarmRate: bothRead.length ? perReadFlags / (bothRead.length * 2) : null,
      flaggedAtLeastOnce,
      flaggedAtLeastOnceRate: bothRead.length ? flaggedAtLeastOnce / bothRead.length : null,
      disagreements,
      disagreementRate: bothRead.length ? disagreements / bothRead.length : null,
    },
    byStratum,
    // The prereg's void conditions, evaluated rather than asserted. The failure ceiling is now
    // taken over ACTUAL calls issued rather than an assumed two per pair — three are made per pair
    // since Amendment 2, and hardcoding the old arithmetic would understate the rate by a third.
    void: {
      tooFewPairs: decidable.length < 20,
      judgeFailureRateOverFivePercent: judgeCalls > 0 && judgeFailures / judgeCalls > 0.05,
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
