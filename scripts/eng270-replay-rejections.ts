/**
 * ENG-270 U0 — REPLAY the enforcement rejections that shipped a piece unrepaired, and capture the
 * candidate the gate refused.
 *
 *   npx tsx scripts/eng270-replay-rejections.ts                       # the four known failures
 *   npx tsx scripts/eng270-replay-rejections.ts --trials 3 --ceiling 5
 *   npx tsx scripts/eng270-replay-rejections.ts --discover            # find them from the DB instead
 *
 * WHY THIS EXISTS
 * ---------------
 * ENG-270 asserts the furniture gate "caught a real fidelity regression every time it fired". The
 * enforcement record cannot support that claim either way: it keeps `rejectedReasons` and never the
 * text they were about, and `judgedAttributions`' own docblock says it errs toward OVER-reporting.
 * So the observable facts are equally consistent with two opposite diagnoses —
 *
 *   the rewriter moved an attribution      → the fix belongs in the rewriter (skip those spans);
 *   the comparator over-fired on a split   → the fix belongs in the gate, which ENG-270 forbids
 *                                            touching, so that outcome is an escalation.
 *
 * This script gets the candidate back so the question can be answered by reading, once.
 *
 * WHY IT REPLAYS INSTEAD OF RE-GENERATING
 * ---------------------------------------
 * Every failing run in the ENG-262 corpus is `original-kept`, which means the body persisted on
 * `content_outputs` IS the writer's original — the loop shipped it unchanged. So the corpus of
 * interest already exists and costs nothing to obtain. Re-running `eng262-real-corpus.ts` would
 * spend ~$9 to regenerate 30 DIFFERENT articles and hope the same failure recurs.
 *
 * THE RECONSTRUCTION IS VALIDATED, NOT ASSUMED
 * --------------------------------------------
 * Two things are appended to the body AFTER enforcement runs: the structural `Sources:` footnote
 * (`appendFootnoteToTextContent`) and the inline body images (`![](url)` blocks, which also re-join
 * the prose paragraphs). Both are stripped here — and then the reconstruction must reproduce the
 * `violationsBefore` / `firedBefore` the stored record already carries. A mismatch means we are
 * about to measure a DIFFERENT string than production measured, which is the ENG-170 defect wearing
 * a harness; the piece is skipped and said so, never silently replayed.
 *
 * Spend is bounded by OpenRouter's own usage counter, the same way the ENG-262 runner bounds it.
 */
import { readFileSync, writeFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

// ── env, before anything imports a module that reads it ────────────────────────────────────────
for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

const WORKSPACE = '2526fc16-6d08-487a-80ec-805b88d9845f' // xyz-2 (test workspace)

// The conjunction production runs under. Without BOTH halves the loop returns `not-allowlisted`
// and the replay measures nothing while printing a clean run (the parity harness's own bug).
process.env.CONSTRAINT_ENFORCEMENT_ENABLED = 'true'
process.env.CONSTRAINT_ENFORCEMENT_WORKSPACES = WORKSPACE

/** The four ENG-262 corpus runs that shipped unrepaired. All `original-kept`, so their bodies are originals. */
const KNOWN_RUNS = [
  'e8576191-cef4-4f25-aa25-409d2e5650fd', // prefix  · quotations, attributions, attributions · 18→18
  '3cb945e5-f3e4-4478-9d47-ae8f4366245d', // postfix · attributions, attributions             · 8→8
  'da9762c8-88d5-412e-a26d-f63f3d61d492', // postfix · attributions, attributions             · 8→8
  '0ce8ad37-ffef-486e-8cc2-7cb2e8d86e86', // postfix · quotations, unparseable                · 7→7
]

const SCRATCH =
  '/private/tmp/claude-501/-Users-andreteow-windsurf-projects-a47-projects-a47-newsroom-platform-andre/fc643652-b343-41e3-aec6-1111d676877c/scratchpad'

const arg = (k: string, d: number): number => {
  const i = process.argv.indexOf(k)
  if (i < 0 || !process.argv[i + 1]) return d
  const n = Number(process.argv[i + 1])
  // A NaN is worse than a wrong number here (review F12): `trial <= NaN` is false, so the loop body
  // never runs, and `spent >= NaN` is false, so the ceiling never trips — a typo'd flag produces a
  // clean, silent, zero-work run that prints as a successful replay.
  if (!Number.isFinite(n) || n < 0) throw new Error(`${k} expects a non-negative number, got "${process.argv[i + 1]}"`)
  return n
}
const TRIALS = arg('--trials', 3)
const CEILING_USD = arg('--ceiling', 5)
const DISCOVER = process.argv.includes('--discover')

async function usage(): Promise<number> {
  const r = await fetch('https://openrouter.ai/api/v1/credits', {
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` },
  })
  const j = (await r.json()) as { data?: { total_usage?: number } }
  const u = j.data?.total_usage
  if (typeof u !== 'number') throw new Error('could not read OpenRouter usage — refusing to run unbounded')
  return u
}

interface Capture {
  runId: string
  title: string
  trial: number
  pass: number
  reasons: string[]
  hadCandidate: boolean
  /** Sets the gate compared, so a rejection can be read without re-deriving them. */
  before: { attributions: string[]; quotations: string[]; figures: string[] }
  after: { attributions: string[]; quotations: string[]; figures: string[] } | null
  attributionsAdded: string[]
  attributionsDropped: string[]
  quotationsAdded: string[]
  quotationsDropped: string[]
  original: string
  candidate: string | null
  raw: string | null
}

/** Remove everything production appended AFTER the enforcement loop ran. */
function reconstructPreEnforcementBody(body: string, marker: string): string {
  const cut = body.lastIndexOf(marker)
  const withoutFootnote = cut >= 0 ? body.slice(0, cut).replace(/\s+$/, '') : body
  // Inline body images are their own block: `![](url)\n\n<chunk>`. Drop the image lines and the
  // blank line that follows them; `generateBodyImages` re-joins paragraphs with exactly `\n\n`.
  return withoutFootnote
    .split('\n')
    .filter((line) => !/^!\[[^\]]*\]\([^)]*\)\s*$/.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function diff(before: string[], after: string[]): { added: string[]; dropped: string[] } {
  const count = (xs: string[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())
  const b = count(before)
  const a = count(after)
  const added: string[] = []
  const dropped: string[] = []
  for (const [k, n] of a) if (n > (b.get(k) ?? 0)) added.push(...Array(n - (b.get(k) ?? 0)).fill(k))
  for (const [k, n] of b) if (n > (a.get(k) ?? 0)) dropped.push(...Array(n - (a.get(k) ?? 0)).fill(k))
  return { added, dropped }
}

async function main() {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })

  // Imported AFTER the env above — the enforcement conjunction is read at call time, but keep the
  // ordering unambiguous rather than relying on that.
  const { enforceConstraints, scanEnforceableViolations } = await import('../src/lib/content/slop/enforce-constraints')
  const { resolveWriterConstraints } = await import('../src/lib/clients/lens-writer-constraints')
  const { loadWorkspaceDeclaration } = await import('../src/lib/content/slop/lens-exemptions')
  const { resolveArticleBody } = await import('../src/lib/content/article-body')
  const { STRUCTURAL_SOURCES_MARKER, normalizeSources } = await import('../src/lib/content/sources')
  const { judgedAttributions, judgedQuotations, judgedFigures } = await import('../src/lib/content/slop/judged-content')

  let runIds = KNOWN_RUNS
  if (DISCOVER) {
    const { data } = await sb
      .from('runs')
      .select('id, metadata')
      .eq('client_workspace_id', WORKSPACE)
      .order('created_at', { ascending: false })
      .limit(200)
    runIds = (data ?? [])
      .filter((r) => {
        const rec = (r.metadata as Record<string, Record<string, Record<string, unknown>> | undefined>)
          ?.constraint_enforcement?.['pipeline-text']
        const reasons = Array.isArray(rec?.passes)
          ? (rec!.passes as { rejectedReasons?: string[] }[]).flatMap((p) => p.rejectedReasons ?? [])
          : []
        return reasons.some((x) => x === 'attributions' || x === 'quotations')
      })
      .map((r) => r.id as string)
    console.log(`discovered ${runIds.length} runs with an attributions/quotations rejection`)
  }

  const declaration = await loadWorkspaceDeclaration(sb as never, WORKSPACE)
  const baseline = await usage()
  console.log(`baseline OpenRouter usage: $${baseline.toFixed(2)} · ceiling +$${CEILING_USD} · runs=${runIds.length} · trials=${TRIALS}\n`)

  const captures: Capture[] = []
  let stopped = false

  for (const runId of runIds) {
    if (stopped) break
    const { data: run, error } = await sb
      .from('runs')
      // The FK-hinted spelling the pipeline itself uses, and the columns written out rather than
      // interpolated from `WRITER_CONSTRAINT_SELECT`: supabase-js resolves the select at the TYPE
      // level, so a template hole makes the whole row a ParserError and `run.metadata` stops
      // existing. `resolveWriterConstraints` still throws if any column in
      // `WRITER_CONSTRAINT_COLUMNS` is missing, so the list below cannot silently drift into house
      // defaults — but it also means this literal must be extended whenever that list grows.
      .select(`
        id, metadata,
        news!runs_news_id_fkey ( title, sources ),
        lens_versions!runs_lens_version_id_fkey (
          id, version_number,
          writer_max_sentence_words, writer_max_paragraph_sentences, writer_max_paragraph_words,
          writer_forbid_body_questions, writer_forbid_body_exclamations,
          writer_opening_summary_enabled, writer_opening_summary_bullet_count,
          writer_opening_summary_max_words_per_bullet, writer_research_posture,
          writer_constraints_confirmed_at, writer_constraints_confirmed_by,
          writer_constraints_confirmed_by_name
        )
      `)
      .eq('id', runId)
      .single()
    if (error || !run) {
      console.log(`SKIP ${runId}: ${error?.message ?? 'run not found'}`)
      continue
    }

    const record = (run.metadata as Record<string, Record<string, Record<string, unknown>> | undefined>)
      ?.constraint_enforcement?.['pipeline-text']
    if (!record) {
      console.log(`SKIP ${runId}: no constraint_enforcement record`)
      continue
    }

    const { data: output } = await sb
      .from('content_outputs')
      .select('content, sources')
      .eq('run_id', runId)
      .eq('is_current', true)
      .order('version_number', { ascending: false })
      .limit(1)
      .single()
    const resolved = resolveArticleBody((output?.content as { content?: unknown })?.content ?? output?.content)
    if (!resolved?.body) {
      console.log(`SKIP ${runId}: no resolvable article body`)
      continue
    }

    const title = ((run.news as { title?: string } | null)?.title ?? '').slice(0, 60)
    const text = reconstructPreEnforcementBody(resolved.body, STRUCTURAL_SOURCES_MARKER)
    const constraints = resolveWriterConstraints(run.lens_versions).constraints
    const outletNames = normalizeSources((output?.sources as unknown) ?? (run.news as { sources?: unknown } | null)?.sources)
      .map((s) => s.source_name || '')
      .filter(Boolean)

    // ── the reconstruction gate ──────────────────────────────────────────────────────────────
    // The record says how many violations production's scan saw in the string it was handed. If
    // our reconstruction does not reproduce that number, it is not that string.
    const rescan = scanEnforceableViolations(text, constraints, [], outletNames)
    const expected = record.violationsBefore as number | null
    if (expected !== null && rescan.length !== expected) {
      console.log(
        `SKIP ${runId}: reconstruction scans ${rescan.length} violations, record says ${expected} — not the string production measured. ${title}`,
      )
      continue
    }
    // A TOTAL can match by coincidence (review F10). `violationsBefore` is partition-blind, so a
    // reconstruction whose trailing structure differs — which moves the closing carve-out, and with
    // it which violations are repairable — can reproduce the same count while the replay annotates
    // a different set. Comparing the per-pattern breakdown the record already stores costs nothing
    // and is much harder to satisfy by accident.
    const expectedFired = (record.firedBefore ?? []) as Array<{ patternId: string; instances: number }>
    if (expectedFired.length > 0) {
      const actual = new Map<string, number>()
      for (const v of rescan) actual.set(v.patternId, (actual.get(v.patternId) ?? 0) + 1)
      const mismatch = expectedFired.filter((f) => actual.get(f.patternId) !== f.instances)
      if (mismatch.length > 0 || actual.size !== expectedFired.length) {
        console.log(
          `SKIP ${runId}: reconstruction's per-rule breakdown differs from the record ` +
            `(${JSON.stringify(Array.from(actual.entries()))} vs ${JSON.stringify(expectedFired.map((f) => [f.patternId, f.instances]))}). ${title}`,
        )
        continue
      }
    }
    console.log(`── ${runId}  ${title}\n   reconstruction OK (${rescan.length} violations, matches the record)`)

    const originalSets = {
      attributions: judgedAttributions(text),
      quotations: judgedQuotations(text),
      figures: judgedFigures(text),
    }

    for (let trial = 1; trial <= TRIALS; trial++) {
      const spent = (await usage()) - baseline
      if (spent >= CEILING_USD) {
        stopped = true
        console.log(`\nSPEND CEILING REACHED: $${spent.toFixed(2)} >= $${CEILING_USD} — stopping.`)
        break
      }
      const trialCaptures: Capture[] = []
      const result = await enforceConstraints({
        text,
        constraints,
        seam: 'pipeline-text',
        workspaceId: WORKSPACE,
        // ENG-269 — every replayed body is a real pipeline ARTICLE: each was generated through the
        // article path and shipped `original-kept`, which is why its persisted body IS the
        // writer's original. So the veto is a stated `true` rather than a default, per the field's
        // own docblock. Without it this file stops compiling the moment ENG-269 lands, and because
        // `tsconfig.json` includes `scripts/**`, that failure is repo-wide rather than local.
        articleText: true,
        disclaimerTexts: [],
        outletNames,
        declaration,
        onRejected: (pass, candidate, reasons, raw) => {
          const afterSets = candidate
            ? {
                attributions: judgedAttributions(candidate),
                quotations: judgedQuotations(candidate),
                figures: judgedFigures(candidate),
              }
            : null
          const attr = diff(originalSets.attributions, afterSets?.attributions ?? originalSets.attributions)
          const quot = diff(originalSets.quotations, afterSets?.quotations ?? originalSets.quotations)
          trialCaptures.push({
            runId,
            title,
            trial,
            pass,
            reasons: [...reasons],
            hadCandidate: candidate !== null,
            before: originalSets,
            after: afterSets,
            attributionsAdded: attr.added,
            attributionsDropped: attr.dropped,
            quotationsAdded: quot.added,
            quotationsDropped: quot.dropped,
            original: text,
            candidate,
            raw,
          })
        },
      })
      captures.push(...trialCaptures)
      const reasons = result.record.passes.flatMap((p) => p.rejectedReasons)
      console.log(
        `   trial ${trial}: ${result.record.outcome.padEnd(14)} passes=${result.record.passes.length}` +
          ` best=${result.record.bestAchieved ?? '-'} reasons=[${reasons.join(',')}]`,
      )
      for (const c of trialCaptures) {
        if (c.attributionsDropped.length || c.attributionsAdded.length) {
          console.log(`      pass ${c.pass} attributions  -[${c.attributionsDropped.join(' | ')}]  +[${c.attributionsAdded.join(' | ')}]`)
        }
        if (c.quotationsDropped.length || c.quotationsAdded.length) {
          console.log(
            `      pass ${c.pass} quotations    -[${c.quotationsDropped.map((s) => s.slice(0, 60)).join(' | ')}]` +
              `  +[${c.quotationsAdded.map((s) => s.slice(0, 60)).join(' | ')}]`,
          )
        }
      }
    }
  }

  const out = `${SCRATCH}/eng270-rejection-captures.json`
  writeFileSync(out, JSON.stringify(captures, null, 2))
  const spent = (await usage()) - baseline
  const byReason = captures
    .flatMap((c) => c.reasons)
    .reduce((m: Record<string, number>, r) => ({ ...m, [r]: (m[r] ?? 0) + 1 }), {})
  console.log(`\n── done ──`)
  console.log(`rejections captured: ${captures.length}  ${JSON.stringify(byReason)}`)
  console.log(`spend: $${spent.toFixed(2)} of $${CEILING_USD}`)
  console.log(`captures: ${out}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
