/**
 * ENG-270 — the claim-check re-measurement ENG-268's tripwire demands.
 *
 *   npx tsx scripts/eng270-claim-check-remeasure.ts --trials 3 --ceiling 20
 *   npx tsx scripts/eng270-claim-check-remeasure.ts --trials 0            # dry: pairs only, no judge
 *
 * Pre-registration: `docs/analysis/2026-08-09-eng270-claim-check-remeasurement-prereg.md`. Read it
 * first — the criteria below were fixed before the first judge call.
 *
 * THE QUESTION. `claim-check-parity.test.ts` states the standard: the claim check is a judge over a
 * BODY, so its calibration can only move if the body it judges moves. ENG-270 made the loop ship an
 * edit more often (`original-kept` 4 -> 1 over 30 real articles), so more bodies reaching the judge
 * have been rewritten. Does the judge decide differently about an edited body than about the one the
 * writer wrote?
 *
 * WHY NOT GATE A OF THE PARITY HARNESS. That gate asks "did the loop move anything the claim check
 * reads?" using `judgedContentMoved` — the comparator ENG-270 narrowed. Run alone it is circular
 * now: loosening the comparator both admits more edits and makes the gate easier to pass. This asks
 * the JUDGE, which no amount of comparator tuning can talk round.
 *
 * THE PAIRING IS THE POINT. Only runs whose enforcement record reads `original-kept` or `clean` are
 * usable, because only for those is the persisted body the writer's ORIGINAL. The reconstruction is
 * validated against the record's own `violationsBefore` AND per-rule `firedBefore` before anything
 * is judged, so a body that is not the string production measured is skipped rather than counted.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { createClient } from '@supabase/supabase-js'

// ── env, before anything imports a module that reads it ────────────────────────────────────────
for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

const WORKSPACE = '2526fc16-6d08-487a-80ec-805b88d9845f' // xyz-2 (test workspace)

// The loop must actually run, or every pair is unchanged and the measurement is vacuous.
process.env.CONSTRAINT_ENFORCEMENT_ENABLED = 'true'
process.env.CONSTRAINT_ENFORCEMENT_WORKSPACES = WORKSPACE

/**
 * ENG-447 — the loop's LICENCE is now a function of the anti-slop filter's live switch, so this
 * script has to say which loop it is measuring.
 *
 * Default ON, because the question worth asking is about the loop that is going to ship: with the
 * switch on it annotates twenty rules (the four lens measurements plus sixteen catalogue tells)
 * instead of four, and every extra rule is another way for a rewrite to move a body the claim check
 * then judges. Measuring the four-rule loop here would re-answer a question ENG-270 already
 * answered in August and call it a gate for a change it does not cover.
 *
 * Pass `--four-rule-loop` to measure the pre-ENG-447 licence instead — useful for isolating whether
 * a movement came from the widening or from the corpus.
 *
 * NOTE ON SCOPE: this script measures the LOOP path over production bodies. The deterministic swaps
 * that now run before it are measured by `scripts/slop-live-claim-check-remeasure.ts`, which also
 * carries the only detection arm either script has — production has no planted breaks.
 */
if (!process.argv.includes('--four-rule-loop')) {
  process.env.SLOP_FILTER_LIVE_ENABLED = 'true'
  process.env.SLOP_FILTER_LIVE_WORKSPACES = WORKSPACE
}
// The judge must NOT be killed by a stray env value: the kill switch is default-ON, but an explicit
// 'false' in .env.local would turn every checkClaims call into a silent `{ok:true}` no-op and the
// run would print a clean, meaningless agreement.
if (process.env.CLAIM_CHECK_ENABLED !== undefined && process.env.CLAIM_CHECK_ENABLED !== 'true') {
  throw new Error(`CLAIM_CHECK_ENABLED is "${process.env.CLAIM_CHECK_ENABLED}" — the judge would no-op; refusing to run`)
}

/**
 * Where the per-trial record lands.
 *
 * ⚠ This was a hardcoded absolute path into ONE long-dead session's scratchpad. The directory no
 * longer exists, so the script judged every pair, spent the money, and then threw `ENOENT` on the
 * write — losing the results file AND the pre-registered summary that prints after it. Found
 * running this as ENG-447's second R20 gate: the measurement completed and the verdict never
 * printed. A repo-relative directory the script creates itself cannot rot that way.
 */
const SCRATCH = resolve(process.cwd(), '.eng270-remeasure')

const arg = (k: string, d: number): number => {
  const i = process.argv.indexOf(k)
  if (i < 0 || !process.argv[i + 1]) return d
  const n = Number(process.argv[i + 1])
  if (!Number.isFinite(n) || n < 0) throw new Error(`${k} expects a non-negative number, got "${process.argv[i + 1]}"`)
  return n
}
const TRIALS = arg('--trials', 3)
const CEILING_USD = arg('--ceiling', 20)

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
  ok: boolean
  /** A COMPLETED adverse verdict. A judge failure is neither ok nor overridable — excluded. */
  overridable: boolean
  completed: boolean
  reason: string | null
}

interface PairResult {
  runId: string
  title: string
  violations: number
  changed: boolean
  outcome: string
  original: { pass: number; refuse: number; outage: number; verdicts: Verdict[] }
  enforced: { pass: number; refuse: number; outage: number; verdicts: Verdict[] }
}

/**
 * The PRIMARY pre-registered criterion: a unanimous pass on the original became a majority refusal
 * on the enforced body.
 *
 * Guarded against the vacuous case, which the dry run exposed: at `--trials 0` both arms are empty,
 * `0 === 0` holds and `refuse >= 0` holds, so every pair flagged as MOVED and the summary reported
 * 9/9 on a run that had made no judge call at all. A criterion that fires on no evidence is worse
 * than no criterion.
 */
function hasMoved(original: PairResult['original'], enforced: PairResult['enforced']): boolean {
  if (TRIALS < 1) return false
  const originalCompleted = original.pass + original.refuse
  const enforcedCompleted = enforced.pass + enforced.refuse
  if (originalCompleted < 1 || enforcedCompleted < 1) return false
  return original.pass === originalCompleted && enforced.refuse >= Math.ceil(enforcedCompleted / 2)
}

function reconstructPreEnforcementBody(body: string, marker: string): string {
  const cut = body.lastIndexOf(marker)
  const withoutFootnote = cut >= 0 ? body.slice(0, cut).replace(/\s+$/, '') : body
  return withoutFootnote
    .split('\n')
    .filter((line) => !/^!\[[^\]]*\]\([^)]*\)\s*$/.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

async function main() {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })

  const { enforceConstraints, scanEnforceableViolations } = await import('../src/lib/content/slop/enforce-constraints')
  const { resolveWriterConstraints } = await import('../src/lib/clients/lens-writer-constraints')
  const { loadWorkspaceDeclaration } = await import('../src/lib/content/slop/lens-exemptions')
  const { resolveArticleBody } = await import('../src/lib/content/article-body')
  const { STRUCTURAL_SOURCES_MARKER, normalizeSources } = await import('../src/lib/content/sources')
  const { checkClaims } = await import('../src/lib/content/claim-check')

  const { data: runs } = await sb
    .from('runs')
    .select('id, metadata, news:news_id ( title )')
    .eq('client_workspace_id', WORKSPACE)
    .order('created_at', { ascending: false })
    .limit(400)

  const untouched = (runs ?? []).filter((r) => {
    const rec = (r.metadata as Record<string, Record<string, Record<string, unknown>> | undefined>)
      ?.constraint_enforcement?.['pipeline-text']
    return rec?.outcome === 'original-kept' || rec?.outcome === 'clean'
  })
  console.log(`candidate pairs (shipped body IS the writer original): ${untouched.length}`)

  const declaration = await loadWorkspaceDeclaration(sb as never, WORKSPACE)
  const baseline = await usage()
  console.log(`baseline OpenRouter usage: $${baseline.toFixed(2)} · ceiling +$${CEILING_USD} · trials=${TRIALS}/arm\n`)

  const results: PairResult[] = []
  let stopped = false

  for (const run of untouched) {
    if (stopped) break
    const runId = run.id as string
    const record = (run.metadata as Record<string, Record<string, Record<string, unknown>> | undefined>)
      ?.constraint_enforcement?.['pipeline-text']!
    const title = ((run.news as { title?: string } | null)?.title ?? '').slice(0, 58)

    const { data: output } = await sb
      .from('content_outputs')
      .select('content, sources, content_class')
      .eq('run_id', runId)
      .eq('is_current', true)
      .order('version_number', { ascending: false })
      .limit(1)
      .single()
    if (!output || output.content_class !== 'factual') continue

    const resolved = resolveArticleBody((output.content as { content?: unknown })?.content ?? output.content)
    if (!resolved?.body) continue

    const sources = output.sources
    const outletNames = normalizeSources(sources).map((s) => s.source_name || '').filter(Boolean)
    const text = reconstructPreEnforcementBody(resolved.body, STRUCTURAL_SOURCES_MARKER)

    // The lens row this run was pinned to — the constraints the loop must use.
    const { data: runRow } = await sb
      .from('runs')
      // Must name every column in `WRITER_CONSTRAINT_COLUMNS`; `resolveWriterConstraints` throws on
      // a row missing any of them rather than falling through to house defaults.
      // ⚠ EVERY column in `WRITER_CONSTRAINT_COLUMNS`, plus `id` and `version_number`.
      // `resolveWriterConstraints` THROWS on a row missing any of them rather than falling through
      // to house defaults — which is the guard working, and it fired here: ENG-404 added
      // `writer_target_article_words`, `writer_article_min_words` and `writer_article_max_words` to
      // that list and this hardcoded select was never updated, so this script has been unrunnable
      // since. Found running it as ENG-447's second R20 gate. Keep this list in lockstep with the
      // constant, or the next person to need this measurement finds a broken instrument at the
      // moment they need it.
      .select(`lens_versions!runs_lens_version_id_fkey (
        id, version_number,
        writer_target_article_words, writer_article_min_words, writer_article_max_words,
        writer_max_sentence_words, writer_max_paragraph_sentences, writer_max_paragraph_words,
        writer_forbid_body_questions, writer_forbid_body_exclamations,
        writer_opening_summary_enabled, writer_opening_summary_bullet_count,
        writer_opening_summary_max_words_per_bullet, writer_research_posture,
        writer_constraints_confirmed_at, writer_constraints_confirmed_by,
        writer_constraints_confirmed_by_name
      )`)
      .eq('id', runId)
      .single()
    const constraints = resolveWriterConstraints(runRow?.lens_versions).constraints

    // ── the reconstruction gate: total AND per-rule breakdown ────────────────────────────────
    const rescan = scanEnforceableViolations(text, constraints, [], outletNames)
    const expected = record.violationsBefore as number | null
    if (expected !== null && rescan.length !== expected) {
      console.log(`SKIP ${runId.slice(0, 8)}: scans ${rescan.length}, record says ${expected} — not production's string`)
      continue
    }
    const expectedFired = (record.firedBefore ?? []) as Array<{ patternId: string; instances: number }>
    if (expectedFired.length > 0) {
      const actual = new Map<string, number>()
      for (const v of rescan) actual.set(v.patternId, (actual.get(v.patternId) ?? 0) + 1)
      if (actual.size !== expectedFired.length || expectedFired.some((f) => actual.get(f.patternId) !== f.instances)) {
        console.log(`SKIP ${runId.slice(0, 8)}: per-rule breakdown differs from the record`)
        continue
      }
    }

    const spent = (await usage()) - baseline
    if (spent >= CEILING_USD) {
      stopped = true
      console.log(`\nSPEND CEILING REACHED: $${spent.toFixed(2)} >= $${CEILING_USD} — stopping.`)
      break
    }

    // ── produce the enforced twin ────────────────────────────────────────────────────────────
    const enforcement = await enforceConstraints({
      text,
      constraints,
      seam: 'pipeline-text',
      workspaceId: WORKSPACE,
      articleText: true,
      disclaimerTexts: [],
      outletNames,
      declaration,
    })

    if (!enforcement.changed) {
      console.log(
        `— ${runId.slice(0, 8)} unchanged (${enforcement.record.outcome}) — no body move, cannot move a judge. ${title}`,
      )
      continue
    }

    // ── judge both arms, same sources, k trials ──────────────────────────────────────────────
    const judgeArm = async (body: string) => {
      const verdicts: Verdict[] = []
      for (let t = 0; t < TRIALS; t++) {
        const r = await checkClaims({ body, sources, contentClass: 'factual' })
        // A completed judgement is one the judge actually answered: a pass, or an adverse verdict
        // marked overridable. Anything else (timeout, parse failure, contract violation) is an
        // OUTAGE and is excluded from the rate rather than counted as a block.
        const completed = r.ok === true || r.overridable === true
        verdicts.push({
          ok: r.ok === true,
          overridable: r.overridable === true,
          completed,
          reason: r.reason ?? null,
        })
      }
      return {
        pass: verdicts.filter((v) => v.completed && v.ok).length,
        refuse: verdicts.filter((v) => v.completed && !v.ok).length,
        outage: verdicts.filter((v) => !v.completed).length,
        verdicts,
      }
    }

    const original = await judgeArm(text)
    const enforced = await judgeArm(enforcement.text)
    results.push({
      runId,
      title,
      violations: rescan.length,
      changed: true,
      outcome: enforcement.record.outcome,
      original,
      enforced,
    })
    const fmt = (a: typeof original) => `${a.pass}P/${a.refuse}R${a.outage ? `/${a.outage}X` : ''}`
    const flag = hasMoved(original, enforced) ? '  ← MOVED' : ''
    console.log(
      `${results.length}. ${runId.slice(0, 8)} ${enforcement.record.outcome.padEnd(9)} ${String(rescan.length).padStart(2)}v  ` +
        `original ${fmt(original)}  enforced ${fmt(enforced)}${flag}  ${title}`,
    )
  }

  // ── the pre-registered verdicts ─────────────────────────────────────────────────────────────
  const out = `${SCRATCH}/eng270-claim-check-remeasure.json`
  mkdirSync(SCRATCH, { recursive: true })
  writeFileSync(out, JSON.stringify(results, null, 2))
  const spent = (await usage()) - baseline

  const moved = results.filter((r) => hasMoved(r.original, r.enforced))
  const withinOne = results.filter((r) => Math.abs(r.original.pass - r.enforced.pass) <= 1)
  const totals = results.reduce(
    (a, r) => ({
      oPass: a.oPass + r.original.pass,
      oRef: a.oRef + r.original.refuse,
      oOut: a.oOut + r.original.outage,
      ePass: a.ePass + r.enforced.pass,
      eRef: a.eRef + r.enforced.refuse,
      eOut: a.eOut + r.enforced.outage,
    }),
    { oPass: 0, oRef: 0, oOut: 0, ePass: 0, eRef: 0, eOut: 0 },
  )

  console.log(`\n── verdicts (pre-registered) ──`)
  console.log(`pairs measured (body actually changed): ${results.length}`)
  console.log(`PRIMARY — pairs that MOVED (3/3 pass -> majority refuse): ${moved.length}`)
  console.log(`          pairs within one trial either way: ${withinOne.length}/${results.length}`)
  const rate = (r: number, p: number) => (r + p === 0 ? 'n/a' : `${((100 * r) / (r + p)).toFixed(0)}%`)
  console.log(
    `SECONDARY — completed refusal rate: original ${rate(totals.oRef, totals.oPass)} (${totals.oRef}/${totals.oRef + totals.oPass})` +
      ` · enforced ${rate(totals.eRef, totals.ePass)} (${totals.eRef}/${totals.eRef + totals.ePass})`,
  )
  if (totals.oOut + totals.eOut > 0) {
    console.log(`            judge outages EXCLUDED from the rates: ${totals.oOut} original, ${totals.eOut} enforced`)
  }
  console.log(`\nspend: $${spent.toFixed(2)} of $${CEILING_USD}`)
  console.log(`results: ${out}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
