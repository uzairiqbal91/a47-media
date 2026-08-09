/**
 * ENG-275 / ENG-274 — the claim-check refusal rate on LIVE client workspaces.
 *
 *   npx tsx scripts/eng275-live-refusal-rate.ts --ceiling 15
 *   npx tsx scripts/eng275-live-refusal-rate.ts --limit 0 --confirm-trials 0   # stage 1 only
 *   npx tsx scripts/eng275-live-refusal-rate.ts --dry                          # corpus only, no judge
 *
 * THE QUESTION. Every fabrication number we hold is n = 4 on `xyz-2`, a test workspace, and all four
 * were pre-selected for having been refused. ENG-273's 46% came from 8 pairs on the same workspace.
 * So we do not know the rate on the workspaces that bill. This measures it.
 *
 * WHAT IS MEASURED. `checkClaims` replayed over every CURRENT `factual` output of every live client
 * workspace, with the persisted body and the persisted sources — production's exact arguments, taken
 * from `src/app/api/content-feed/[id]/publish/route.ts`:
 *
 *     checkClaims({ body: resolveArticleBody(co.content).body, sources: co.sources,
 *                   contentClass: co.content_class })
 *
 * No enforcement replay, no footnote stripping, no body reconstruction. The shipped string is the
 * string production judges, so it is the string judged here. That is the whole point: this is not a
 * comparison between two arms, it is the marginal rate on real client work.
 *
 * WHY ONE TRIAL IS THE RIGHT DEFAULT, having spent ENG-273 proving the judge is non-deterministic.
 * `SHIPPED_CLAIM_CHECK_CONFIG.judgeTrials` is **1**. Production forms its verdict from exactly one
 * judgement, so one judgement per body IS the production event. Non-determinism biases a PAIRED
 * comparison on a single body (ENG-273's trap) but not a rate estimated across 44 independent
 * bodies — there the per-call noise averages out, and adding trials would measure a 3-vote gate that
 * nobody ships. Stage 2 then re-judges only the refusals, to separate a stable refusal from a
 * coin-flip; that is a per-body question, so it needs the trials.
 *
 * WHAT THIS RUN CANNOT DO. `7adf9f00` (the ENG-275 fix) landed 2026-08-09 14:42 +0800. The newest
 * live-client factual output predates it. **Zero bodies here are post-fix.** This is therefore the
 * PRE-FIX BASELINE on live workspaces — the number a post-fix re-run is compared against, not
 * evidence about the fix. Re-run this script unchanged once live workspaces have generated on the
 * new writer seam.
 *
 * THE DENOMINATOR IS BODIES THE JUDGE ACTUALLY JUDGED, NOT BODIES SUBMITTED. `checkClaims` returns a
 * bare `{ ok: true }` on four no-op paths, and one of them fires on real live data: when every source
 * carries a pre-ENG-135-U3 head-500 excerpt (`!set.hasPostFixEvidence`), the check is skipped and the
 * body looks exactly like a pass. The first version of this script did not record
 * `ClaimCheckResult.diagnostics` — the only field that distinguishes the two — and reported 13/37 =
 * 35.1% when the truth was 13/28 = 46.4%: nine South Era Network bodies with July excerpts had never
 * been judged at all. A skipped body is not evidence about the gate's bar in either direction.
 *
 * THREE GUARDS AGAINST MEASUREMENT LIES.
 *   1. A rate is NEVER printed off an empty set. `completed === 0` is a hard error, not a 0% refusal
 *      rate. (Last session a verification script printed "the fix works" after all four runs errored,
 *      because `refused === 0` is trivially true when nothing ran.)
 *   2. Outages are excluded from the rate and counted out loud. Above OUTAGE_ALARM the headline rate
 *      is suppressed entirely rather than qualified in a footnote — ENG-271 is exactly the shape
 *      where a quiet outage made a number mean something other than what it said.
 *   3. Skips are excluded from the rate and counted out loud, on the `diagnostics` bit rather than on
 *      any inference from `ok`. All three failure modes share one shape: something that did not
 *      happen being counted as something that did.
 */
import { readFileSync, writeFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

// ── env, before anything imports a module that reads it ────────────────────────────────────────
for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

// The judge must NOT be killed by a stray env value: an explicit 'false' turns every checkClaims
// call into a silent `{ok:true}` no-op and the run prints a clean, meaningless 0% refusal rate.
if (process.env.CLAIM_CHECK_ENABLED !== undefined && process.env.CLAIM_CHECK_ENABLED !== 'true') {
  throw new Error(`CLAIM_CHECK_ENABLED is "${process.env.CLAIM_CHECK_ENABLED}" — the judge would no-op; refusing to run`)
}

const SCRATCH =
  '/private/tmp/claude-501/-Users-andreteow-windsurf-projects-a47-projects-a47-newsroom-platform-andre/7ac3c5d6-68a4-4d59-8855-21b04162899e/scratchpad'

/**
 * A workspace is EXCLUDED as ours-not-a-client's when its name matches one of these. Deliberately a
 * name test and not a hand-listed set of ids: a new test workspace called `xyz-3` must be excluded by
 * default, because the failure mode that matters is a test workspace silently inflating a number
 * reported as "live clients".
 */
const TEST_NAME_PATTERNS = [/^xyz/i, /test/i]

/** Above this share of outages the headline rate is suppressed, not footnoted. */
const OUTAGE_ALARM = 0.1

const arg = (k: string, d: number): number => {
  const i = process.argv.indexOf(k)
  if (i < 0 || !process.argv[i + 1]) return d
  const n = Number(process.argv[i + 1])
  if (!Number.isFinite(n) || n < 0) throw new Error(`${k} expects a non-negative number, got "${process.argv[i + 1]}"`)
  return n
}
const CEILING_USD = arg('--ceiling', 15)
const CONFIRM_TRIALS = arg('--confirm-trials', 2)
const LIMIT = arg('--limit', 0)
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

/** One judgement, reduced to what a rate may be computed from. */
interface Verdict {
  /** The judge passed the body. */
  ok: boolean
  /**
   * THE JUDGE ACTUALLY RAN. `ClaimCheckResult.diagnostics` is present ONLY off the judging path, so
   * it is the single bit that separates a pass from a silent no-op.
   *
   * This field was missing from the first version of this script and it cost the headline number.
   * `checkClaims` returns a bare `{ ok: true }` on four skip paths — kill switch, non-`factual`,
   * empty body, and (the one that bit) `!set.hasPostFixEvidence`, where every source carries a
   * pre-ENG-135-U3 head-500 excerpt. Nine of 37 live bodies took that branch, were recorded as
   * PASSES, and diluted the rate from 46.4% (13/28 judged) to a reported 35.1% (13/37).
   *
   * A skipped body is not evidence about the gate's bar in either direction. It is excluded from the
   * denominator and counted out loud.
   */
  judged: boolean
  /**
   * A COMPLETED judgement: a pass, or an adverse verdict the judge actually reached. Anything else
   * (timeout, parse failure, contract violation) is an OUTAGE — `checkClaims` fails CLOSED, so an
   * outage arrives looking exactly like a refusal, and counting it as one would report an infra
   * problem as a fabrication rate.
   */
  completed: boolean
  reason: string | null
  /** The resolved verdict + per-trial votes, when the judge ran. Measurement metadata only. */
  diagnostics: unknown
}

interface BodyResult {
  outputId: string
  workspace: string
  createdAt: string
  chars: number
  sourceCount: number
  /** Stage 1: the single production-equivalent judgement. */
  first: Verdict
  /** Stage 2, refusals only: CONFIRM_TRIALS further judgements. */
  confirm: Verdict[]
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

async function main() {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })

  const { resolveArticleBody } = await import('../src/lib/content/article-body')
  const { normalizeSources } = await import('../src/lib/content/sources')
  const { checkClaims } = await import('../src/lib/content/claim-check')
  const { SHIPPED_CLAIM_CHECK_CONFIG } = await import('../src/lib/content/claim-check-config')

  // The default config is what production uses; assert the assumption this script's design rests on
  // rather than restating it in a comment that can go stale.
  if (SHIPPED_CLAIM_CHECK_CONFIG.judgeTrials !== 1) {
    throw new Error(
      `SHIPPED_CLAIM_CHECK_CONFIG.judgeTrials is ${SHIPPED_CLAIM_CHECK_CONFIG.judgeTrials}, not 1 — ` +
        `stage 1 is no longer one judgement per production event; re-read this script's header before trusting it`,
    )
  }

  // ── the live corpus ───────────────────────────────────────────────────────────────────────────
  const { data: workspaces, error: wsErr } = await sb
    .from('client_workspaces')
    .select('id, name, archived_at, is_personal')
  if (wsErr) throw new Error(`workspace read failed: ${wsErr.message}`)

  const live = new Map<string, string>()
  for (const w of workspaces ?? []) {
    if (w.archived_at !== null) continue
    if (w.is_personal === true) continue
    if (TEST_NAME_PATTERNS.some((re) => re.test(w.name ?? ''))) continue
    live.set(w.id as string, (w.name as string) ?? '(unnamed)')
  }
  if (live.size === 0) throw new Error('no live workspaces matched — refusing to report a rate over nothing')

  const { data: outputs, error: outErr } = await sb
    .from('content_outputs')
    .select('id, content, sources, content_class, created_at, client_workspace_id')
    .eq('is_current', true)
    .eq('content_class', 'factual')
    .in('client_workspace_id', [...live.keys()])
    .order('created_at', { ascending: false })
  if (outErr) throw new Error(`output read failed: ${outErr.message}`)

  interface Candidate {
    outputId: string
    workspace: string
    createdAt: string
    body: string
    sources: unknown
    sourceCount: number
  }
  const candidates: Candidate[] = []
  const skipped: Array<{ id: string; why: string }> = []
  for (const co of outputs ?? []) {
    const resolved = resolveArticleBody(co.content)
    if (!resolved?.body) {
      // A non-text output has no claims to check — production skips it the same way.
      skipped.push({ id: co.id as string, why: 'no resolvable article body' })
      continue
    }
    const sourceCount = normalizeSources(co.sources).length
    if (sourceCount === 0) {
      // The sources gate refuses these before the claim check ever runs; they are not claim-check events.
      skipped.push({ id: co.id as string, why: 'no verified sources (blocked by the sources gate, not the judge)' })
      continue
    }
    candidates.push({
      outputId: co.id as string,
      workspace: live.get(co.client_workspace_id as string)!,
      createdAt: co.created_at as string,
      body: resolved.body,
      sources: co.sources,
      sourceCount,
    })
  }

  const corpus = LIMIT > 0 ? candidates.slice(0, LIMIT) : candidates
  console.log(`live workspaces: ${live.size} (${[...live.values()].join(', ')})`)
  console.log(`factual current outputs: ${(outputs ?? []).length} → judgeable: ${candidates.length}, skipped: ${skipped.length}`)
  for (const s of skipped) console.log(`  skip ${s.id.slice(0, 8)}: ${s.why}`)
  console.log(`judging: ${corpus.length}${LIMIT > 0 ? ` (--limit ${LIMIT})` : ''}\n`)

  if (corpus.length === 0) throw new Error('no judgeable bodies — refusing to report a rate over nothing')
  if (DRY) {
    console.log('--dry: corpus only, no judge calls made. No rate is reported.')
    return
  }

  const baseline = await usage()
  let ceilingHit = false

  const judge = async (body: string, sources: unknown): Promise<Verdict> => {
    const r = await checkClaims({ body, sources, contentClass: 'factual' })
    const judged = r.diagnostics !== undefined
    return {
      ok: r.ok === true,
      judged,
      // An unjudged body is not a completed judgement, whatever `ok` says.
      completed: judged && (r.ok === true || r.overridable === true),
      reason: r.reason ?? null,
      diagnostics: r.diagnostics ?? null,
    }
  }

  // ── stage 1: one production-equivalent judgement per body ──────────────────────────────────────
  const results: BodyResult[] = []
  await mapLimit(corpus, CONCURRENCY, async (c, i) => {
    if (ceilingHit) return
    const spent = (await usage()) - baseline
    if (spent >= CEILING_USD) {
      ceilingHit = true
      console.log(`\nSPEND CEILING REACHED: $${spent.toFixed(2)} >= $${CEILING_USD} — stopping stage 1.`)
      return
    }
    const first = await judge(c.body, c.sources)
    results.push({
      outputId: c.outputId,
      workspace: c.workspace,
      createdAt: c.createdAt,
      chars: c.body.length,
      sourceCount: c.sourceCount,
      first,
      confirm: [],
    })
    const mark = !first.judged ? 'SKIP  ' : !first.completed ? 'OUTAGE' : first.ok ? 'pass  ' : 'REFUSE'
    console.log(
      `[${String(i + 1).padStart(3)}/${corpus.length}] ${mark} ${c.outputId.slice(0, 8)} ${c.workspace.padEnd(18)} ` +
        // `c.body.length`, not `c.chars` — a Candidate has no `chars` field, so the original printed
        // "undefinedch" on every row. Only the console line was wrong; the JSON always stored the real
        // length. tsc caught it.
        `${String(c.body.length).padStart(6)}ch ${c.sourceCount}src`,
    )
  })

  // ── stage 2: re-judge the refusals — is this stable, or a coin-flip? ───────────────────────────
  const refused = results.filter((r) => r.first.completed && !r.first.ok)
  if (CONFIRM_TRIALS > 0 && refused.length > 0 && !ceilingHit) {
    console.log(`\nstage 2: ${refused.length} refusals × ${CONFIRM_TRIALS} further trials`)
    await mapLimit(refused, CONCURRENCY, async (r) => {
      const c = corpus.find((x) => x.outputId === r.outputId)!
      for (let t = 0; t < CONFIRM_TRIALS; t++) {
        if (ceilingHit) return
        const spent = (await usage()) - baseline
        if (spent >= CEILING_USD) {
          ceilingHit = true
          console.log(`\nSPEND CEILING REACHED: $${spent.toFixed(2)} >= $${CEILING_USD} — stopping stage 2.`)
          return
        }
        r.confirm.push(await judge(c.body, c.sources))
      }
    })
  }

  // ── the rate ──────────────────────────────────────────────────────────────────────────────────
  const attempted = results.length
  const judgeSkipped = results.filter((r) => !r.first.judged).length
  const judged = attempted - judgeSkipped
  const outages = results.filter((r) => r.first.judged && !r.first.completed).length
  const completed = judged - outages
  const refusals = results.filter((r) => r.first.completed && !r.first.ok).length

  // GUARD 1 — a rate over nothing is not 0%.
  if (completed === 0) {
    throw new Error(
      `no completed judgement exists across ${attempted} bodies (${judgeSkipped} skipped, ${outages} outages). ` +
        `No refusal rate exists for this run. Do NOT read this as 0% refusals — the judge never answered. ` +
        `If skipped dominates, the sources carry pre-U3 excerpts and checkClaims no-ops; if outages ` +
        `dominate, check JUDGE_MAX_TOKENS / CLAIM_CHECK_TIMEOUT_MS (ENG-271).`,
    )
  }

  const rate = refusals / completed
  const outageShare = judged === 0 ? 0 : outages / judged

  const byWorkspace = new Map<string, { completed: number; refusals: number; outages: number; skipped: number }>()
  for (const r of results) {
    const w = byWorkspace.get(r.workspace) ?? { completed: 0, refusals: 0, outages: 0, skipped: 0 }
    if (!r.first.judged) w.skipped++
    else if (!r.first.completed) w.outages++
    else {
      w.completed++
      if (!r.first.ok) w.refusals++
    }
    byWorkspace.set(r.workspace, w)
  }

  const stable = refused.filter((r) => r.confirm.filter((v) => v.completed && !v.ok).length === r.confirm.length && r.confirm.length > 0)
  const flipped = refused.filter((r) => r.confirm.some((v) => v.completed && v.ok))

  console.log(`\n${'='.repeat(78)}`)
  console.log(`LIVE-WORKSPACE CLAIM-CHECK REFUSAL RATE — pre-7adf9f00 baseline`)
  console.log(`${'='.repeat(78)}`)
  console.log(`bodies attempted   ${attempted}${ceilingHit ? ' (SPEND CEILING — partial corpus)' : ''}`)
  console.log(`SKIPPED (no judge) ${judgeSkipped}  <- excluded from the rate; pre-U3 excerpts, checkClaims no-ops`)
  console.log(`bodies judged      ${judged}`)
  console.log(`completed          ${completed}`)
  console.log(`outages            ${outages} (${(outageShare * 100).toFixed(1)}% of judged)`)
  if (outageShare > OUTAGE_ALARM) {
    console.log(`\n*** HEADLINE RATE SUPPRESSED: outages ${(outageShare * 100).toFixed(1)}% > ${OUTAGE_ALARM * 100}%.`)
    console.log(`*** ${refusals}/${completed} completed judgements refused, but at this outage share the`)
    console.log(`*** corpus that answered is not the corpus that was sampled. Fix the outage, re-run.`)
  } else {
    console.log(`REFUSAL RATE       ${refusals}/${completed} = ${(rate * 100).toFixed(1)}%`)
  }
  console.log(`\nper workspace:`)
  for (const [name, w] of [...byWorkspace.entries()].sort((a, b) => b[1].completed - a[1].completed)) {
    const r = w.completed > 0 ? `${((w.refusals / w.completed) * 100).toFixed(0)}%` : 'n/a'
    console.log(
      `  ${name.padEnd(20)} ${String(w.refusals).padStart(2)}/${String(w.completed).padEnd(3)} refused = ${r.padStart(4)}` +
        `${w.skipped > 0 ? `  (${w.skipped} skipped, unjudged)` : ''}${w.outages > 0 ? `  (${w.outages} outage)` : ''}`,
    )
  }
  if (CONFIRM_TRIALS > 0) {
    console.log(`\nstage 2 — refusal stability (${CONFIRM_TRIALS} further trials each):`)
    console.log(`  stable refusals   ${stable.length} of ${refused.length}`)
    console.log(`  flipped to pass   ${flipped.length} of ${refused.length}  ← judge noise, not a finding`)
  }
  console.log(`\nspend $${((await usage()) - baseline).toFixed(2)}`)

  const out = `${SCRATCH}/eng275-live-refusal-rate.json`
  writeFileSync(
    out,
    JSON.stringify(
      {
        measuredAt: new Date().toISOString(),
        headOfBranch: '7adf9f00 shipped 2026-08-09T06:42:50Z — every body below PREDATES it',
        ceilingHit,
        liveWorkspaces: [...live.values()],
        attempted,
        judgeSkipped,
        judged,
        completed,
        outages,
        refusals,
        rate,
        confirmTrials: CONFIRM_TRIALS,
        stableRefusals: stable.length,
        flippedToPass: flipped.length,
        skipped,
        results,
      },
      null,
      2,
    ),
  )
  console.log(`\nrows → ${out}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
