/**
 * ENG-126 U1 — the anti-slop baseline (R20, R21, R28).
 *
 * Three modes, all read-only, none making a model call:
 *
 *   --scan            the before-figure over the FROZEN 914-piece sample, per cohort, plus each
 *                     rule's flags per 1,000 words on the reader-facing generated cohort and the
 *                     repair-class split over classified flag instances.
 *   --filtered        applies the shipped filter to each frozen-sample body OFFLINE and re-scores
 *                     it, producing the residual (R21). Re-scanning unfiltered rows returns the
 *                     same number forever, which is why this mode exists.
 *   --false-positive  scores U10's committed human reference corpus with the same catalogue and
 *                     reports each rule's flags per 1,000 words (R28).
 *
 * Modes are additive; `--scan` is implied because both stop conditions compare against it.
 *
 * AUDIT THE INSTRUMENT BEFORE READING ITS OUTPUT. A harness that mirrors production inherits
 * production's bug and returns a plausible number instead of failing. The scoring logic lives in
 * `src/lib/content/slop/baseline-report.ts` and is unit-tested; this file is I/O.
 *
 * Needs `SUPABASE_SERVICE_ROLE_KEY` to resolve the frozen id list — which stores ids and no text.
 * `scripts/slop-pilot.ts` already reads it the same way.
 *
 *   npx tsx scripts/slop-baseline.ts --scan
 *   npx tsx scripts/slop-baseline.ts --scan --false-positive
 *   npx tsx scripts/slop-baseline.ts --filtered
 */
import { createClient } from '@supabase/supabase-js'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import {
  fromCarousel,
  fromStructured,
  promptPath,
  renderBaselineReport,
  ruleRates,
  scorePiece,
  stripAppendedSourcesFootnote,
  type CorpusPiece,
  type ScoredPiece,
} from '../src/lib/content/slop/baseline-report'
import { CLASSIFYING_PATTERN_IDS } from '../src/lib/content/slop/catalogue'
import { SHIPPED_SLOP_CONFIG } from '../src/lib/content/slop/config'
import type { HumanCorpusFixture } from '../src/lib/content/slop/human-corpus'

// ── env ─────────────────────────────────────────────────────────────────────────────────────────
const envPath = ['.env.local', '../../../.env.local'].find((p) => {
  try {
    readFileSync(p)
    return true
  } catch {
    return false
  }
})
if (!envPath) throw new Error('.env.local not found in the worktree or the main checkout')
for (const line of readFileSync(envPath, 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}
const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
})

const FROZEN_REPORT = 'docs/solutions/code-quality/slop-pilot-2026-08.md'
const HUMAN_CORPUS = 'scripts/corpus/human-reference.json'
const OUT = 'docs/solutions/code-quality/slop-baseline-2026-08.md'

/** The frozen sample is the fenced id block under "## Frozen sample" in the pilot's dated report. */
function frozenIds(): string[] {
  const md = readFileSync(FROZEN_REPORT, 'utf8')
  const block = /## Frozen sample[\s\S]*?```\n([\s\S]*?)```/.exec(md)
  if (!block) throw new Error(`no frozen sample block in ${FROZEN_REPORT}`)
  const ids = block[1]!.split('\n').map((l) => l.trim()).filter(Boolean)
  if (ids.length === 0) throw new Error('frozen sample block is empty')
  return ids
}

type Row = { id: string; content: unknown; carousel_copy: unknown; runs: unknown }

/** `.in()` in chunks — the repo convention, 50 per batch. */
async function fetchFrozen(ids: string[]): Promise<CorpusPiece[]> {
  const pieces: CorpusPiece[] = []
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50)
    const { data, error } = await supabase
      .from('content_outputs')
      .select('id, content, carousel_copy, runs!inner(format_specs!runs_format_spec_id_fkey(spec_name, format))')
      .in('id', batch)
    if (error) throw new Error(error.message)
    for (const r of (data ?? []) as unknown as Row[]) {
      const run = Array.isArray(r.runs) ? r.runs[0] : (r.runs as { format_specs?: unknown } | null)
      const fs = run?.format_specs
      const spec = ((Array.isArray(fs) ? fs[0] : fs) ?? null) as { spec_name?: string; format?: string } | null
      const isCarousel = r.carousel_copy != null || String(r.content).includes('CAROUSEL_FORMAT')
      const raw = isCarousel ? fromCarousel(r.carousel_copy) : fromStructured(r.content)
      const text = stripAppendedSourcesFootnote(raw)
      pieces.push({
        id: r.id,
        format: spec?.format ?? 'unknown',
        spec: spec?.spec_name ?? 'unknown',
        path: promptPath(spec?.spec_name ?? null, isCarousel),
        text,
      })
    }
  }
  return pieces
}

/**
 * The deferred item: three lens-loading generation functions in `src/lib/automation/pipeline.ts`
 * pass `lens_versions.json_payload` straight to `lensDataToMarkdown`, which is typed for a FLAT
 * six-string shape. If the stored payload is nested, every section renders "(Not yet defined)" and
 * the House Lens never reaches the writer. U1 records whether it is live; fixing it is not this
 * plan's diff.
 */
async function probeLensPayload(): Promise<string> {
  const FLAT_KEYS = [
    'brand_voice',
    'target_audience',
    'topics_covered',
    'tone_style',
    'editorial_perspective',
    'content_goals',
  ]
  const { data, error } = await supabase
    .from('lens_versions')
    .select('id, json_payload')
    .not('json_payload', 'is', null)
    .order('created_at', { ascending: false })
    .limit(40)
  if (error) return `lens payload probe FAILED: ${error.message}`
  const rows = (data ?? []) as Array<{ id: string; json_payload: Record<string, unknown> | null }>
  if (rows.length === 0) return 'lens payload probe: no rows with a payload'
  let flat = 0
  let nested = 0
  for (const row of rows) {
    const payload = row.json_payload ?? {}
    const present = FLAT_KEYS.filter((k) => typeof payload[k] === 'string' && (payload[k] as string).trim())
    if (present.length >= 3) flat += 1
    else nested += 1
  }
  return nested === 0
    ? `**Lens payload reaches the writer.** ${flat}/${rows.length} sampled \`lens_versions.json_payload\` rows carry the flat six-string shape \`lensDataToMarkdown\` expects. The deferred type mismatch is NOT live.`
    : `**Lens payload does NOT reach the writer in ${nested}/${rows.length} sampled rows** — those payloads lack the flat six-string keys \`lensDataToMarkdown\` reads, so every section renders "(Not yet defined)". The deferred item is live. Fixing it is not this plan's diff.`
}

function loadHumanCorpus(): { scored: ScoredPiece[]; note: string; meetsFloor: boolean } | undefined {
  if (!existsSync(HUMAN_CORPUS)) return undefined
  const fixture = JSON.parse(readFileSync(HUMAN_CORPUS, 'utf8')) as HumanCorpusFixture
  const scored = fixture.pieces.map((p) =>
    scorePiece({ id: p.id, format: p.workspace, spec: 'human-reference', path: 'client-published', text: p.text }),
  )
  const note = fixture.meetsFloor
    ? `Corpus built ${fixture.builtAt}: ${fixture.pieces.length} client-published pieces across ${fixture.workspaces} workspaces. Floor met.`
    : `**No rate is reported: the corpus is below R28's floor.** ${fixture.floorNote} Printing per-rule rates from ${fixture.pieces.length} pieces across ${fixture.workspaces} workspace(s) would produce numbers that read as a measurement and would decide which rules edit a masthead's voice. Every CLASSIFYING rule therefore ships DETECT-AND-RECORD ONLY (R28) — this report scores those 27 tells, and the filter's detect-only list still holds all 31 patterns, so filterText edits nothing at any seam. That is NOT a statement about the whole system: since ENG-250 the four lens-derived constraints act at the writer text seam through a separate enforcement annotation loop, licensed per seam rather than by the detect-only list. The first stop condition is NOT EVALUABLE — it neither fires nor clears.`
  return { scored, note, meetsFloor: fixture.meetsFloor }
}

async function main() {
  const argv = process.argv.slice(2)
  const wantFiltered = argv.includes('--filtered')
  const wantFalsePositive = argv.includes('--false-positive')

  const ids = frozenIds()
  console.log(`frozen sample: ${ids.length} ids`)
  const pieces = await fetchFrozen(ids)
  console.log(`resolved ${pieces.length} rows`)

  const scored = pieces.map((p) => scorePiece(p, CLASSIFYING_PATTERN_IDS))

  let residual: ScoredPiece[] | undefined
  if (wantFiltered) {
    // Resolved at runtime, from a non-literal path, so `--scan` type-checks before the transform
    // stages exist. The two pre-registered stop conditions are evaluated against `--scan` and
    // `--false-positive`; neither reads this mode, which is why it can be absent.
    const filterModule = ['..', 'src', 'lib', 'content', 'slop', 'filter'].join('/')
    const mod = await import(filterModule).catch(() => undefined)
    if (!mod || typeof (mod as { filterForBaseline?: unknown }).filterForBaseline !== 'function') {
      throw new Error(
        '--filtered needs src/lib/content/slop/filter.ts to export filterForBaseline (U2/U3). Run --scan until it ships.',
      )
    }
    const filterForBaseline = (mod as { filterForBaseline: (t: string) => Promise<string> | string }).filterForBaseline
    residual = []
    for (const piece of pieces) {
      const filtered = await filterForBaseline(piece.text)
      residual.push(scorePiece({ ...piece, text: filtered }, CLASSIFYING_PATTERN_IDS))
    }
  }

  const human = wantFalsePositive ? loadHumanCorpus() : undefined
  if (wantFalsePositive && !human) {
    console.error(`no human reference corpus at ${HUMAN_CORPUS} — run scripts/corpus/build-human-reference.ts first`)
  }

  const notes = [await probeLensPayload()]

  const report = renderBaselineReport({
    runDate: new Date().toISOString().slice(0, 10),
    configName: SHIPPED_SLOP_CONFIG.name,
    scored,
    residual,
    // R28 is literal: below the floor the arm reports NO rate. A rate printed under a "below floor"
    // heading is still a rate someone will quote.
    humanRates: human?.meetsFloor ? ruleRates(human.scored) : undefined,
    humanCorpusNote: human?.note,
    humanCorpusStatus: !human ? 'absent' : human.meetsFloor ? 'measured' : 'below-floor',
    notes,
  })

  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(OUT, report)
  console.log(`report -> ${OUT}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
