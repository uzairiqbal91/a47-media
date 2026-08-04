/**
 * ENG-126 PILOT — the throwaway deterministic slop scan that decided whether the epic was worth
 * building. Kept for the blind reading sheet it generates and for the two scripts that import its
 * `rules` export.
 *
 * ITS RULE TABLE IS GONE (KTD2). The 12 patterns it carried inline now live in
 * `src/lib/content/slop/rules.ts` alongside the 15 R2 added, and this script consumes that module.
 * A rule, a threshold or a literal that exists in two places drifts; this repo has a worked failure
 * of exactly that shape. `rules` below is a compatibility shim over the shared registry, not a
 * second copy of it.
 *
 * THE FROZEN REPORT IS NOT REWRITTEN BY DEFAULT. `docs/solutions/code-quality/slop-pilot-2026-08.md`
 * holds the 914-id frozen sample that U1's baseline re-runs against, and it is a dated artifact of
 * the 2026-08-03 instrument. Re-running this script with the expanded catalogue would silently
 * replace both the numbers and the id list. Pass `--rewrite-report` if that is genuinely what you
 * want; the baseline script writes its own report and does not touch this one.
 *
 * NO MODEL CALLS. Pure regex over stored text — free, reproducible, re-runnable.
 * READ-ONLY. Never writes to the database.
 *
 *   npx tsx scripts/slop-pilot.ts
 */
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import {
  fromCarousel,
  fromStructured,
  promptPath,
} from '../src/lib/content/slop/baseline-report'
import { patternById } from '../src/lib/content/slop/catalogue'
import { RULES } from '../src/lib/content/slop/rules'

// ── env ───────────────────────────────────────────────────────────────────────
// `.env.local` is untracked, so in a worktree it lives in the main checkout, not here.
const envPath = ['.env.local', '../../../.env.local'].find((p) => { try { readFileSync(p); return true } catch { return false } })
if (!envPath) throw new Error('.env.local not found in the worktree or the main checkout')
for (const line of readFileSync(envPath, 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
)

/**
 * Compatibility shim for `scripts/slop-ab-crosstab.ts` and `scripts/slop-retest.ts`, which count
 * flags per rule. Derived from the shared registry — there is no second rule table here.
 */
export const rules = RULES.map((rule) => ({
  id: rule.patternId,
  repair: patternById(rule.patternId).repair,
  audience: patternById(rule.patternId).audience,
  test: (t: string) => rule.scan(t).length,
}))

export { fromCarousel, fromStructured }

// ── run ───────────────────────────────────────────────────────────────────────
type Row = { id: string; content: unknown; carousel_copy: unknown; created_at: string; runs: unknown }

async function main() {
  const rewriteReport = process.argv.includes('--rewrite-report')

  const { data, error } = await supabase
    .from('content_outputs')
    .select('id, content, carousel_copy, created_at, runs!inner(format_specs!runs_format_spec_id_fkey(spec_name, format))')
    .order('created_at', { ascending: false })
    .limit(2000)
  if (error) throw new Error(error.message)

  const scored: Array<Record<string, unknown>> = []
  for (const r of (data ?? []) as unknown as Row[]) {
    const run = Array.isArray(r.runs) ? r.runs[0] : (r.runs as { format_specs?: unknown } | null)
    const fs = run?.format_specs
    const spec = ((Array.isArray(fs) ? fs[0] : fs) ?? null) as { spec_name?: string; format?: string } | null
    const isCarousel = r.carousel_copy != null || String(r.content).includes('CAROUSEL_FORMAT')
    const text = isCarousel ? fromCarousel(r.carousel_copy) : fromStructured(r.content)
    if (text.trim().length < 200) continue

    const hits: Record<string, number> = {}
    for (const rule of rules) { const n = rule.test(text); if (n > 0) hits[rule.id] = n }
    scored.push({
      id: r.id, created: r.created_at.slice(0, 10),
      format: spec?.format ?? 'unknown', spec: spec?.spec_name ?? 'unknown',
      path: promptPath(spec?.spec_name ?? null, isCarousel),
      words: text.split(/\s+/).length, text, hits,
      anyTell: Object.keys(hits).length > 0,
    })
  }

  const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '—')
  const group = (key: string) => {
    const g: Record<string, Array<Record<string, unknown>>> = {}
    for (const s of scored) (g[String(s[key])] ??= []).push(s)
    return Object.entries(g).sort((a, b) => b[1].length - a[1].length)
  }
  const table = (rows: [string, Array<Record<string, unknown>>][], label: string) => [
    `| ${label} | pieces | any tell |`,
    '|---|---:|---:|',
    ...rows.map(([k, v]) => `| ${k} | ${v.length} | ${pct(v.filter((s) => s.anyTell).length, v.length)} |`),
  ].join('\n')

  if (rewriteReport) {
    const catCounts = rules.map((r) => [r.id, scored.filter((s) => (s.hits as Record<string, number>)[r.id]).length] as const)
      .sort((a, b) => b[1] - a[1])
    const report = `# ENG-126 pilot — deterministic slop scan (RE-RUN)

Run ${new Date().toISOString().slice(0, 10)} · **no model calls** · read-only.
Rules come from \`src/lib/content/slop/rules.ts\` — the expanded 27-pattern catalogue, NOT the
12-pattern draft the original 2026-08-03 report measured. The two numbers are not comparable.

**Scored ${scored.length} pieces** (bodies under 200 chars skipped).

**${pct(scored.filter((s) => s.anyTell).length, scored.length)} of pieces carry at least one flag.**

## By format

${table(group('format'), 'format')}

## By prompt path

${table(group('path'), 'prompt path')}

## Which tells fire

| rule | pieces |
|---|---:|
${catCounts.map(([id, n]) => `| ${id} | ${n} |`).join('\n')}

## Frozen sample

${scored.length} ids, newest first.

\`\`\`
${scored.map((s) => s.id).join('\n')}
\`\`\`
`
    const outReport = 'docs/solutions/code-quality/slop-pilot-rerun.md'
    mkdirSync(dirname(outReport), { recursive: true })
    writeFileSync(outReport, report)
    console.log(`report -> ${outReport}`)
  }

  // Reading sheet — 20 pieces, stratified across paths, NO scores shown.
  const prose = scored.filter((s) => s.format === 'text' || s.format === 'graphic')
  const proseGroups: Record<string, Array<Record<string, unknown>>> = {}
  for (const s2 of prose) (proseGroups[String(s2.path)] ??= []).push(s2)
  const paths = Object.entries(proseGroups).sort((a, b) => b[1].length - a[1].length)
  const sheet: Array<Record<string, unknown>> = []
  let i = 0
  while (sheet.length < 20 && i < 50) {
    for (const [, items] of paths) { const pick = items[i]; if (pick && sheet.length < 20) sheet.push(pick) }
    i++
  }
  const sheetMd = `# ENG-126 pilot — blind reading sheet

**Do not open the report before finishing this.** The scan's number is deliberately withheld: a
number seen first turns a read into confirmation. Mark each piece, then we look at both together.

For each piece tick ONE:

- **M — mechanical**: clunky vocabulary, dash clusters, formatting oddities. The stuff a script catches.
- **S — subtle**: sounds AI-written. Hollow insight, flat rhythm, everything hedged, tidy and empty.
- **V — voiceless**: technically clean, no personality. Reads like nobody in particular wrote it.
- **F — fine**: you would publish this.
- **N — not prose**: this isn't reader-facing writing at all (audio markup, production notes).

---

${sheet.map((s, n) => `## ${n + 1}. \`${String(s.id).slice(0, 8)}\` · ${s.spec} · ${s.created} · ${s.words} words

Your mark: **[ M / S / V / F / N ]**

> ${String(s.text).slice(0, 1400).replace(/\n+/g, '\n> ')}${String(s.text).length > 1400 ? '\n>\n> …(truncated)' : ''}

---`).join('\n\n')}
`
  writeFileSync('/tmp/eng126-reading-sheet.md', sheetMd)

  console.log(`scored ${scored.length} pieces`)
  if (!rewriteReport) {
    console.log('frozen report left untouched (pass --rewrite-report to write a dated re-run alongside it)')
  }
  console.log(`reading sheet -> /tmp/eng126-reading-sheet.md   (${sheet.length} pieces, no scores)`)
}

// Only run the scan when invoked directly; the A/B cross-tab imports `rules` from here.
if (process.argv[1]?.endsWith('slop-pilot.ts')) main().catch((e) => { console.error(e); process.exit(1) })
