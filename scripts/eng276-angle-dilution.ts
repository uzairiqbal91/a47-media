/**
 * ENG-276 — does off-ANGLE evidence predict a claim-check refusal?
 *
 *   npx tsx scripts/eng276-angle-dilution.ts <eng275-live-refusal-rate.json> --ceiling 5
 *   npx tsx scripts/eng276-angle-dilution.ts <json> --dry     # corpus + angles only, no judge
 *
 * PRE-REGISTRATION: `scripts/evidence/2026-08-09-eng276-angle-dilution-prereg.md`. Read it first — the
 * primary criterion and the 10-percentage-point decision rule were fixed before the first judge call
 * and this script does not get to move them.
 *
 * THE QUESTION. ENG-277's baseline killed the VOLUME half of ENG-276's causal chain: within Daman
 * Markets, refused and passed bodies had indistinguishable evidence volume (median 16,000 vs 15,513
 * chars) and the refused ones carried LESS expansion pressure. Only the RELEVANCE half survives — a
 * source can be genuinely relevant to the broad SEARCH TOPIC and worthless to the NARROW ANGLE, while
 * still consuming budget the writer and the judge both read.
 *
 * THE ANGLE IS `news.title`, NOT THE ARTICLE'S OWN HEADLINE. The article's lede is literally the angle
 * that got written, and is rejected for circularity: if the writer fabricated, the fabrication is IN
 * the lede, and sources would be judged irrelevant to an invented angle — biasing the measurement
 * towards the hypothesis under test. `news.title` is fixed before generation. Cost of that choice: it
 * is one line, so a null result leaves "the angle statement was too thin to discriminate" live as an
 * alternative explanation, and the results doc must say so.
 *
 * THE INSTRUMENT IS PRODUCTION'S RELEVANCE JUDGE, REUSED — BUT ON A STRONGER MODEL. Same
 * `judgeGrounded`, same question shape, same verdict schema as `verifySources`, with the ANGLE
 * substituted for the search topic. The judge sees only the angle and one excerpt: never the body,
 * never the claim-check verdict, never which arm it is in. Blind by construction.
 *
 * THE MODEL IS SONNET, NOT PRODUCTION'S HAIKU (Andre's call, made before the first judge call).
 * Angle-relevance is a subtler judgement than topic-relevance: "does this page bear on US blue-chip
 * index movements" is near keyword matching, while "does it bear on THIS angle about Dow component
 * divergence" needs the angle's actual claim held in mind. A judge too weak for the question returns
 * noise, and noise does not land neutrally here — random verdicts equalise the two arms and so bias
 * towards the NULL. Running at Haiku and reporting "no effect" would have been the cheapest way to get
 * this wrong.
 *
 * What that costs: this no longer answers "would production's existing gate catch it?" but "is there
 * off-angle dilution to catch?" — the question that decides whether Option C is worth building. A
 * positive result needs a Haiku follow-up before assuming production's gate could act on it.
 *
 * `maxTokens` stays at judgeGrounded's default 3,000. Sonnet is reasoning-capable and a reasoning model
 * under a tight cap returns `finish_reason: length` with EMPTY content — the ENG-271 failure exactly.
 *
 * THE WEIGHT IS THE EXCERPT AS INCLUDED BY `buildVerifiedSet`, not the stored excerpt. Budget share is
 * the whole harm being measured, so the string that matters is the one that survived the water-fill
 * into the writer's and the judge's view.
 *
 * GUARD — A FAILED JUDGEMENT IS NOT AN OFF-ANGLE ONE. `judgeGrounded` fails CLOSED to
 * `does_not_support`, so an outage is indistinguishable from a real off-angle verdict and would
 * manufacture exactly the finding predicted. Failures are excluded from numerator AND denominator and
 * counted; above FAILURE_ALARM the headline is suppressed. This is the third instance today of one
 * trap: something that did not happen being counted as something that did.
 */
import { readFileSync, writeFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

const SCRATCH =
  '/private/tmp/claude-501/-Users-andreteow-windsurf-projects-a47-projects-a47-newsroom-platform-andre/7ac3c5d6-68a4-4d59-8855-21b04162899e/scratchpad'

/** The pre-registered corpus: the only workspace with a usable refused/passed split. */
const WORKSPACE_NAME = 'Daman Markets'

/** Pre-registered: below this the primary criterion reads NULL. */
const DECISION_THRESHOLD_PP = 10

/** Above this share of failed judgements the headline is suppressed, not footnoted. */
const FAILURE_ALARM = 0.1

/**
 * Mirror of the (unexported) `MODEL` in `src/lib/ai/openrouter.ts` — the repo's primary Sonnet pin.
 * Overridable with `--model` so the Haiku follow-up (production's actual relevance model) is one flag
 * away and does not need an edit between runs; a sweep whose rows come from hand-edits is
 * unrepeatable.
 */
const SONNET_MODEL = 'anthropic/claude-sonnet-4.5'

const modelArg = (): string => {
  const i = process.argv.indexOf('--model')
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : SONNET_MODEL
}
const JUDGE_MODEL = modelArg()

/**
 * Mirror of the (unexported) `VERIFY_VERDICT_SCHEMA` in `src/lib/ai/verify-sources.ts`. A deliberate
 * local mirror rather than an export, following `MIN_EXCERPT_VERSION` in `claim-check.ts`: this script
 * must keep asking production's question even if that module's internals move, and a silent change
 * there should show up as a discrepancy here rather than be absorbed. Bump both together.
 */
const VERIFY_VERDICT_SCHEMA = {
  verdicts: ['supports', 'does_not_support', 'unclear'],
  closedVerdict: 'does_not_support',
  minScore: 0,
  maxScore: 10,
  closedScore: 0,
} as const

/** Mirror of the (unexported) `scrubStructural` in `claim-check.ts` — needed to reproduce the exact
 *  included slice, since a collapsed `\r\n\t` run shifts every offset after it. */
const scrubStructural = (v: string): string => v.replace(/[\r\n\t]+/g, ' ')

const arg = (k: string, d: number): number => {
  const i = process.argv.indexOf(k)
  if (i < 0 || !process.argv[i + 1]) return d
  const n = Number(process.argv[i + 1])
  if (!Number.isFinite(n) || n < 0) throw new Error(`${k} expects a non-negative number, got "${process.argv[i + 1]}"`)
  return n
}
const CEILING_USD = arg('--ceiling', 5)
const CONCURRENCY = arg('--concurrency', 4)
const DRY = process.argv.includes('--dry')

async function usage(): Promise<number> {
  const r = await fetch('https://openrouter.ai/api/v1/credits', {
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` },
  })
  const j = (await r.json()) as { data?: { total_usage?: number } }
  const u = j.data?.total_usage
  if (typeof u !== 'number') throw new Error('could not read OpenRouter usage — refusing to run unbounded')
  return u
}

const median = (a: number[]): number | null => {
  if (a.length === 0) return null
  const s = [...a].sort((x, y) => x - y)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    for (;;) {
      const i = next++
      if (i >= items.length) return
      out[i] = await fn(items[i]!, i)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  return out
}

interface SourceJudgement {
  outlet: string
  includedChars: number
  verdict: string
  failed: boolean
}

interface BodyResult {
  outputId: string
  refused: boolean
  angle: string
  searchKeyword: string | null
  judgements: SourceJudgement[]
  /** null when no completed judgement exists — the body is DROPPED, never scored 0%. */
  offAngleShare: number | null
  offAngleCount: number
  judgedChars: number
}

async function main() {
  const jsonPath = process.argv[2]
  if (!jsonPath || jsonPath.startsWith('--')) {
    throw new Error('usage: eng276-angle-dilution.ts <eng275-live-refusal-rate.json> [--ceiling N] [--dry]')
  }

  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })

  const { normalizeSources } = await import('../src/lib/content/sources')
  const { buildVerifiedSet } = await import('../src/lib/content/claim-check')
  const { judgeGrounded, MAX_MULTI_SOURCE_BODY_LENGTH } = await import('../src/lib/ai/grounded-judge')

  // ── the arms come from the baseline run's stored verdicts, never from re-judging (guard 3) ──────
  const prior = JSON.parse(readFileSync(jsonPath, 'utf8')) as {
    results: Array<{ outputId: string; workspace: string; first: { ok: boolean; completed: boolean } }>
  }
  const labelled = prior.results
    .filter((r) => r.workspace === WORKSPACE_NAME && r.first.completed)
    .map((r) => ({ outputId: r.outputId, refused: !r.first.ok }))
  if (labelled.length === 0) throw new Error(`no completed ${WORKSPACE_NAME} bodies in ${jsonPath}`)

  const { data: rows, error } = await sb
    .from('content_outputs')
    .select('id, sources, run_id')
    .in(
      'id',
      labelled.map((l) => l.outputId),
    )
  if (error) throw new Error(`output read failed: ${error.message}`)

  // The ANGLE: news.title, fixed before the writer ran.
  const runIds = [...new Set((rows ?? []).map((r) => r.run_id as string).filter(Boolean))]
  const { data: runRows } = await sb.from('runs').select('id, news_id').in('id', runIds)
  const newsIds = [...new Set((runRows ?? []).map((r) => r.news_id).filter(Boolean))]
  const { data: newsRows } = await sb.from('news').select('news_id, title, search_keyword').in('news_id', newsIds)
  const newsById = new Map((newsRows ?? []).map((n) => [n.news_id, n]))
  const newsForRun = new Map((runRows ?? []).map((r) => [r.id as string, newsById.get(r.news_id)]))

  interface Item {
    outputId: string
    refused: boolean
    angle: string
    searchKeyword: string | null
    entries: Array<{ outlet: string; text: string; includedChars: number }>
  }
  const items: Item[] = []
  const dropped: Array<{ id: string; why: string }> = []

  for (const l of labelled) {
    const row = (rows ?? []).find((r) => r.id === l.outputId)
    if (!row) {
      dropped.push({ id: l.outputId, why: 'output row not found' })
      continue
    }
    const news = newsForRun.get(row.run_id as string)
    const angle = typeof news?.title === 'string' ? news.title.trim() : ''
    if (!angle) {
      // No pre-writing angle statement exists → this body cannot be measured by the registered method.
      dropped.push({ id: l.outputId, why: 'no news.title — no uncontaminated angle statement' })
      continue
    }

    const sources = normalizeSources(row.sources)
    const set = buildVerifiedSet(sources, MAX_MULTI_SOURCE_BODY_LENGTH)
    // `buildVerifiedSet` keeps sources with a non-empty scrubbed excerpt, in order, and pushes one
    // `excerptChars` entry per kept source. Rebuild that same sequence to recover each included slice.
    const kept = sources
      .map((s) => ({ s, scrubbed: scrubStructural(typeof s.excerpt === 'string' ? s.excerpt : '').trim() }))
      .filter((e) => e.scrubbed !== '')
    if (kept.length !== set.excerptChars.length) {
      dropped.push({
        id: l.outputId,
        why: `cannot align sources to buildVerifiedSet (${kept.length} kept vs ${set.excerptChars.length} budgeted) — refusing to guess`,
      })
      continue
    }
    const entries = kept
      .map((e, i) => ({
        outlet: (e.s.source_name || e.s.title || 'unknown outlet').slice(0, 60),
        text: e.scrubbed.slice(0, set.excerptChars[i]!),
        includedChars: set.excerptChars[i]!,
      }))
      .filter((e) => e.includedChars > 0)
    if (entries.length === 0) {
      dropped.push({ id: l.outputId, why: 'no source survived the budget' })
      continue
    }

    items.push({
      outputId: l.outputId,
      refused: l.refused,
      angle,
      searchKeyword: typeof news?.search_keyword === 'string' ? news.search_keyword : null,
      entries,
    })
  }

  const totalJudgements = items.reduce((n, i) => n + i.entries.length, 0)
  console.log(`${WORKSPACE_NAME}: ${items.length} bodies (${items.filter((i) => i.refused).length} refused, ${items.filter((i) => !i.refused).length} passed)`)
  console.log(`source judgements to make: ${totalJudgements}  (judge: ${JUDGE_MODEL})`)
  for (const d of dropped) console.log(`  DROPPED ${d.id.slice(0, 8)}: ${d.why}`)
  if (items.length === 0) throw new Error('no measurable bodies — refusing to report a share over nothing')

  if (DRY) {
    console.log('\n--dry: no judge calls made. No share is reported.\n')
    for (const i of items) {
      console.log(`${i.refused ? 'REFUSED' : 'passed '} ${i.outputId.slice(0, 8)} ${i.entries.length}src  angle: ${i.angle.slice(0, 70)}`)
    }
    return
  }

  const baseline = await usage()
  let ceilingHit = false

  const question = (angle: string) =>
    `Does the SOURCE TEXT substantiate this topic? Answer "supports" only if it clearly does. Topic: ${angle}`

  const results: BodyResult[] = []
  for (const item of items) {
    const judgements = await mapLimit(item.entries, CONCURRENCY, async (e) => {
      if (ceilingHit) return { outlet: e.outlet, includedChars: e.includedChars, verdict: 'skipped', failed: true }
      const spent = (await usage()) - baseline
      if (spent >= CEILING_USD) {
        ceilingHit = true
        console.log(`\nSPEND CEILING REACHED: $${spent.toFixed(2)} >= $${CEILING_USD} — stopping.`)
        return { outlet: e.outlet, includedChars: e.includedChars, verdict: 'skipped', failed: true }
      }
      let v: { verdict: string; failed: boolean }
      try {
        v = await judgeGrounded({
          untrustedText: e.text,
          question: question(item.angle),
          verdictSchema: VERIFY_VERDICT_SCHEMA as unknown as Parameters<typeof judgeGrounded>[0]['verdictSchema'],
          model: JUDGE_MODEL,
        })
      } catch {
        v = { verdict: VERIFY_VERDICT_SCHEMA.closedVerdict, failed: true }
      }
      return { outlet: e.outlet, includedChars: e.includedChars, verdict: v.verdict, failed: v.failed }
    })

    // GUARD — failures out of BOTH numerator and denominator.
    const completed = judgements.filter((j) => !j.failed)
    const judgedChars = completed.reduce((n, j) => n + j.includedChars, 0)
    const offAngle = completed.filter((j) => j.verdict !== 'supports')
    const offAngleChars = offAngle.reduce((n, j) => n + j.includedChars, 0)
    const offAngleShare = judgedChars > 0 ? offAngleChars / judgedChars : null

    results.push({
      outputId: item.outputId,
      refused: item.refused,
      angle: item.angle,
      searchKeyword: item.searchKeyword,
      judgements,
      offAngleShare,
      offAngleCount: offAngle.length,
      judgedChars,
    })

    const shareTxt = offAngleShare === null ? ' DROPPED (no completed judgement)' : `${(offAngleShare * 100).toFixed(0)}%`
    console.log(
      `${item.refused ? 'REFUSED' : 'passed '} ${item.outputId.slice(0, 8)} ` +
        `off-angle ${String(offAngle.length).padStart(2)}/${String(completed.length).padEnd(2)} sources, ` +
        `${shareTxt.padStart(4)} of budget`,
    )
  }

  // ── the primary criterion ──────────────────────────────────────────────────────────────────────
  const allJudgements = results.flatMap((r) => r.judgements)
  const failures = allJudgements.filter((j) => j.failed).length
  const failureShare = allJudgements.length === 0 ? 1 : failures / allJudgements.length

  const scored = results.filter((r) => r.offAngleShare !== null)
  const droppedForNoJudgement = results.length - scored.length
  const refusedShares = scored.filter((r) => r.refused).map((r) => r.offAngleShare!)
  const passedShares = scored.filter((r) => !r.refused).map((r) => r.offAngleShare!)

  if (refusedShares.length === 0 || passedShares.length === 0) {
    throw new Error(
      `one arm is empty (refused ${refusedShares.length}, passed ${passedShares.length}) — no comparison ` +
        `exists. Do NOT read this as "no difference".`,
    )
  }

  const refusedMedian = median(refusedShares)!
  const passedMedian = median(passedShares)!
  const deltaPP = (refusedMedian - passedMedian) * 100

  console.log(`\n${'='.repeat(78)}`)
  console.log(`ENG-276 — OFF-ANGLE BUDGET SHARE vs REFUSAL  (${WORKSPACE_NAME}, pre-7adf9f00)`)
  console.log(`${'='.repeat(78)}`)
  console.log(`bodies scored        ${scored.length} (${refusedShares.length} refused, ${passedShares.length} passed)` +
    `${droppedForNoJudgement > 0 ? `  [${droppedForNoJudgement} dropped, no completed judgement]` : ''}`)
  console.log(`source judgements    ${allJudgements.length}`)
  console.log(`judge failures       ${failures} (${(failureShare * 100).toFixed(1)}%)`)

  if (failureShare > FAILURE_ALARM) {
    console.log(`\n*** HEADLINE SUPPRESSED: judge failures ${(failureShare * 100).toFixed(1)}% > ${FAILURE_ALARM * 100}%.`)
    console.log(`*** judgeGrounded fails CLOSED to "${VERIFY_VERDICT_SCHEMA.closedVerdict}", so at this failure share the`)
    console.log(`*** off-angle counts are contaminated by outages in exactly the predicted direction. Re-run.`)
  } else {
    console.log(`\nPRIMARY — median off-angle share of the evidence budget:`)
    console.log(`  refused  ${(refusedMedian * 100).toFixed(1)}%`)
    console.log(`  passed   ${(passedMedian * 100).toFixed(1)}%`)
    console.log(`  delta    ${deltaPP >= 0 ? '+' : ''}${deltaPP.toFixed(1)} pp   (pre-registered threshold: ${DECISION_THRESHOLD_PP} pp)`)
    const verdict =
      deltaPP >= DECISION_THRESHOLD_PP
        ? 'SUPPORTED — off-angle evidence is associated with refusal; Option C has a measured basis'
        : deltaPP <= -DECISION_THRESHOLD_PP
          ? 'INVERTED — off-angle evidence is associated with PASSING; needs its own explanation before any build'
          : `NULL — no effect of the registered size. ENG-276's causal chain is dead in BOTH forms, and the 46.4% belongs to the writer, not retrieval.`
    console.log(`\n  >>> ${verdict}`)
    console.log(`\n  Power: n = ${refusedShares.length} vs ${passedShares.length}. This bounds a LARGE effect only. A null here does not`)
    console.log(`  prove no effect exists — it proves none of the size that would justify a per-source model call.`)
  }

  console.log(`\nSECONDARY — off-angle source COUNT (median): refused ${median(scored.filter((r) => r.refused).map((r) => r.offAngleCount))}, passed ${median(scored.filter((r) => !r.refused).map((r) => r.offAngleCount))}`)
  console.log(`bodies majority off-angle by budget: ${scored.filter((r) => (r.offAngleShare ?? 0) > 0.5).length} of ${scored.length}`)
  console.log(`\nspend $${((await usage()) - baseline).toFixed(2)}${ceilingHit ? ' (CEILING HIT — partial)' : ''}`)

  const out = `${SCRATCH}/eng276-angle-dilution.json`
  writeFileSync(
    out,
    JSON.stringify(
      {
        prereg: 'scripts/evidence/2026-08-09-eng276-angle-dilution-prereg.md',
        workspace: WORKSPACE_NAME,
        angleSource: 'news.title (pre-writing, uncontaminated by the writer)',
        model: JUDGE_MODEL,
        ceilingHit,
        judgements: allJudgements.length,
        failures,
        refusedMedian,
        passedMedian,
        deltaPP,
        decisionThresholdPP: DECISION_THRESHOLD_PP,
        dropped,
        droppedForNoJudgement,
        results,
      },
      null,
      2,
    ),
  )
  console.log(`rows → ${out}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
