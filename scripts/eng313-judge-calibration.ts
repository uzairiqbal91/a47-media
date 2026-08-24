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
  const workspaceIds = (wsRows ?? []).map((w) => (w as { id: string }).id)
  const damanProd = (wsRows ?? []).find((w) => (w as { name: string }).name.includes('prod'))
  if (!damanProd) throw new Error('Daman Markets (prod) workspace not found')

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

  // ─── The corpus: bodies the judge ALREADY passed, so a flag on the control is a false alarm ───
  const { data: outputs } = await supabase
    .from('content_outputs')
    .select('id, content, created_at, client_workspace_id')
    .in('client_workspace_id', workspaceIds)
    .eq('is_current', true)
    .eq('guideline_verdict', 'compliant')
    .order('created_at', { ascending: false })
    .limit(limit)

  const bodies = (outputs ?? [])
    .map((r) => {
      const resolved = resolveArticleBody((r as { content: unknown }).content)
      return { id: (r as { id: string }).id, body: resolved?.body ?? '' }
    })
    .filter((b) => b.body.length > 400)

  console.log(`[calibration] rules: ${rules.redLines.judged?.length ?? 0} red lines, `
    + `${rules.neverDo.judged?.length ?? 0} never-do; corpus: ${bodies.length} compliant bodies`)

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

    const namedThePlant = variant.violations.some((v) =>
      v.redLine.trim().toLowerCase() === plant.rule.trim().toLowerCase())

    results.push({
      outputId: item.id,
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
