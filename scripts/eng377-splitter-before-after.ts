/**
 * ENG-377 U2 — what the citation-marker boundary fix changes, COUNTED across production.
 *
 * ── What this is ──
 * A READ-ONLY before/after. It re-measures every current content output twice over the SAME stored
 * bodies — once through the pre-fix splitter (`scripts/eng377-frozen/`, a frozen copy of
 * `sentences.ts` and the counting module that hardwires its import) and once through the fixed one
 * — and reports the difference in both directions, per rule, per workspace, through BOTH production
 * read paths. Zero model calls; nothing is written anywhere.
 *
 * Plan: docs/plans/2026-08-21-2333-fix-eng377-citation-marker-sentence-splitter-plan.md (U2,
 * KTD3–KTD5, KTD7). Recorded results: docs/analysis/2026-08-22-eng377-splitter-before-after.md.
 *
 * ── Usage ──
 *   npx tsx scripts/eng377-splitter-before-after.ts
 *
 * READ-ONLY: every statement below is a `select`. Safe to run against production repeatedly.
 *
 * ── Why two read paths, reported as two columns and never pooled (KTD4 / R6) ──
 * The ENG-371 counter reads the RAW resolved body. The enforcement loop — the thing that actually
 * rewrites client prose — reads a MASKED copy, where `computeProtectedRanges` blanks a paired
 * quotation whole, its terminator included. So a marker that follows a closing quote is reachable
 * by the counter's boundary and unreachable by enforcement's, and the two paths legitimately
 * disagree on the same sentence (AE4). Pooling them would report an enforcement effect that the
 * enforcement path cannot have.
 *
 * ── Why the pass counterfactual is two numbers (KTD5) ──
 * EXACT: rows the fixed splitter takes to ZERO enforceable violations. Every recorded pass on those
 * rows provably would not have run. INFORMATIONAL: rows whose enforceable count shrinks but stays
 * nonzero — phantom-inflated, but re-running the model loop to recover the true pass count is out
 * of scope, so no exact claim is made.
 *
 * ── The three things this cannot say ──
 *  1. Stored bodies carry the `Sources:` footnote, appended AFTER both live scans ran, and the
 *     images the pipeline inlines after the insert. `stripPipelineAdditions` removes both, but the
 *     result is still a reconstruction: absolute counts here are not "what the live loop saw".
 *     DELTAS over the same string are valid regardless, and the deltas are the finding.
 *  2. Confirmations PATCH the lens version in place, so a row created after its version's
 *     `writer_constraints_confirmed_at` is judged by that version's values AS THEY STAND TODAY.
 *  3. The enforcement loop's own stored counts were measured on text this cannot reproduce (it ran
 *     pre-footnote, and on `original-kept` rows the pre-repair string is gone unless `originalText`
 *     was stored). Those comparisons are printed as INFORMATIONAL and are outside the abort.
 *  4. The masked arm calls `computeProtectedRanges` with EMPTY `disclaimerTexts` and `outletNames`;
 *     production supplies the seam context's real values, which mask more text and therefore
 *     suppress more violations. So the masked arm's absolute counts are an upper bound on what the
 *     live loop sees. Both arms mask identically, so this cannot move a DELTA — it is the same
 *     argument as the footnote reconstruction in (1), and the deltas are the finding.
 */

import { readFileSync } from 'node:fs'

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

import { readFormatIntent } from '@/lib/content/format-intent'
import { resolveArticleBody } from '@/lib/content/article-body'
import { stripPipelineAdditions } from '@/lib/content/gate-body-hash'
import { computeProtectedRanges, maskProtected } from '@/lib/content/slop/protected-ranges'
import { loadWorkspaceDeclaration } from '@/lib/content/slop/lens-exemptions'
import {
  CONSTRAINT_ENFORCEMENT_KEY,
  type ConstraintEnforcementRecord,
} from '@/lib/content/slop/enforce-constraints'
import type { LensViolation, LensViolationKind } from '@/lib/content/slop/lens-constraints-rules'
import {
  measureLensViolations as measureNew,
  closingCarveOutStart as closingStartNew,
} from '@/lib/content/slop/lens-constraints-rules'
import {
  measureLensViolations as measureOld,
  closingCarveOutStart as closingStartOld,
} from './eng377-frozen/lens-constraints-rules'
import { scanText as scanTextNew } from '@/lib/content/slop/rules'
import { scanText as scanTextOld } from './eng377-frozen/rules'
import { PATTERN_IDS, type PatternId } from '@/lib/content/slop/catalogue'
import type { WritingRuleCheck } from '@/lib/content/writing-rule-flag'
import type { DerivedConstraints } from '@/lib/lens/writer-constraints'
import {
  WRITER_CONSTRAINT_SELECT,
  resolveWriterConstraints,
} from '@/lib/clients/lens-writer-constraints'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

/**
 * The window, pinned so a re-run reproduces the same table.
 *
 * Chosen to INCLUDE the rows the ENG-371 counter stamped after its 2026-08-21 deploy — those rows
 * are the only independent witness the "before" arm has (KTD7), and a window that ended before
 * them would leave the arm validated against nothing but itself.
 */
const WINDOW_END = '2026-08-22T00:00:00Z'

/** The seam the enforcement loop runs at, and therefore the only record key worth reading. */
const ENFORCEMENT_SEAM = 'pipeline-text'

/** The two COUNTING rules. The forbid rules carry no measurement and belong to the loop, not here. */
const CAP_KINDS: readonly LensViolationKind[] = ['sentence_length', 'paragraph_length']

interface OutputRow {
  id: string
  run_id: string | null
  client_workspace_id: string | null
  created_at: string
  content: unknown
  writing_rule_check: WritingRuleCheck | null
}

interface RunRow {
  id: string
  lens_version_id: string | null
  metadata: unknown
  format_specs: { spec_name: string | null; format: string | null } | null
}

type Measure = (text: string, constraints: DerivedConstraints) => LensViolation[]
type ClosingStart = (text: string) => number | null

/**
 * The counter's read path: cap violations on the RAW body.
 *
 * This is `countWritingRuleViolations` re-derived once here rather than imported, because it must
 * run under BOTH splitters and the production module hardwires the new one. The kind filter is that
 * function's whole carve-out and is copied verbatim in meaning (KTD3).
 */
function rawCaps(measure: Measure, body: string, constraints: DerivedConstraints): LensViolation[] {
  return measure(body, constraints).filter((v) => CAP_KINDS.includes(v.kind))
}

/**
 * The enforcement loop's read path: protected-range masking, the declaration filter, then the
 * closing carve-out partition.
 *
 * `scanPartitioned` in `enforce-constraints.ts` is module-private, so its partition is re-derived
 * here ONCE and shared by both arms (KTD3) — one definition, so an arm cannot be measured under a
 * different rule than the other. The closing window is computed on the SAME masked string the scan
 * measured, exactly as the live function does, because paragraph segmentation drifts between the
 * raw and masked copies.
 */
function maskedScan(
  measure: Measure,
  closingStart: ClosingStart,
  body: string,
  constraints: DerivedConstraints,
  declared: ReadonlySet<string>,
): { all: LensViolation[]; enforceable: LensViolation[] } {
  const ranges = computeProtectedRanges({ text: body, disclaimerTexts: [], outletNames: [] })
  const masked = maskProtected(body, ranges)
  const all = measure(masked, constraints).filter((v) => !declared.has(v.patternId))
  const start = closingStart(masked)
  const enforceable = all.filter(
    (v) => !(CAP_KINDS.includes(v.kind) && start !== null && v.start >= start),
  )
  return { all, enforceable }
}

/** Flags per pattern id, for the whole catalogue scan. */
function byPattern(flags: ReadonlyArray<{ patternId: PatternId }>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const f of flags) out[f.patternId] = (out[f.patternId] ?? 0) + 1
  return out
}

/** Per-kind counts, so a delta can be reported per RULE rather than as one lump. */
function byKind(violations: readonly LensViolation[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const v of violations) out[v.kind] = (out[v.kind] ?? 0) + 1
  return out
}

function rule(title: string) {
  console.log(`\n${'─'.repeat(100)}\n${title}\n${'─'.repeat(100)}`)
}

function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n)
}

interface RowResult {
  id: string
  workspace: string
  /** WHICH NUMBERS were applied: a human's confirmed caps, or the house 20/4 fallback. */
  constraintsFrom: 'confirmed' | 'house'
  /**
   * Was that confirmation already in force when this row was generated? Separate from
   * `constraintsFrom` on purpose: `resolveWriterConstraints` returns a version's confirmed values
   * for EVERY row bound to it, including rows written before anyone confirmed. Conflating the two
   * would label a row "house defaults" while measuring it at a client's confirmed numbers.
   */
  inForceAtGeneration: boolean
  hasMarker: boolean
  rawOld: Record<string, number>
  rawNew: Record<string, number>
  maskedAllOld: Record<string, number>
  maskedAllNew: Record<string, number>
  enforceableOld: number
  enforceableNew: number
  /** Enforceable counts on the PRE-ENFORCEMENT text, for the KTD5 counterfactual. Null with no record. */
  preEnforceOld: number | null
  preEnforceNew: number | null
  /**
   * New enforceable violations OVERLAPPING a span the old splitter already flagged — the same prose
   * re-segmented, not a new editing target.
   */
  freshOverlapping: number
  /** New enforceable violations on prose NO old violation covered. The KD4 number. */
  freshDisjoint: number
  /**
   * R6's other half: EVERY catalogue rule's flag count, old vs new boundaries, both read paths.
   *
   * `measureLensViolations` is only two of the splitter's six consumers. `rules.ts` (dramatic
   * fragmentation, the rhetorical-trope opener, the fake-profound kicker) and `em-dash.ts`
   * classification think in sentences too, and every one of them moves when the boundaries move.
   * Running the whole 31-rule scan rather than the three found by grep is deliberate: a rule whose
   * boundary dependence nobody noticed shows up here by construction.
   */
  slopOldRaw: Record<string, number>
  slopNewRaw: Record<string, number>
  slopOldMasked: Record<string, number>
  slopNewMasked: Record<string, number>
  recordedPasses: number
  outcome: string | null
}

async function main() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be in .env.local')
  }
  const sb: SupabaseClient = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

  /** PostgREST caps a page at 1000 rows; every read below pages through it. */
  async function page<T>(
    build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  ): Promise<T[]> {
    const rows: T[] = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await build(from, from + 999)
      if (error) throw new Error(error.message)
      const batch = (data ?? []) as T[]
      rows.push(...batch)
      if (batch.length < 1000) return rows
    }
  }

  console.log('ENG-377 — citation-marker splitter, before/after over EXISTING outputs (READ-ONLY)')
  console.log(`database: ${supabaseUrl}`)
  console.log(`population: content_outputs where is_current = true and created_at <= ${WINDOW_END}`)

  const outputs = await page<OutputRow>((from, to) =>
    sb
      .from('content_outputs')
      .select('id, run_id, client_workspace_id, created_at, content, writing_rule_check')
      .eq('is_current', true)
      .lte('created_at', WINDOW_END)
      .range(from, to),
  )
  const runs = await page<RunRow>((from, to) =>
    sb.from('runs').select('id, lens_version_id, metadata, format_specs(spec_name, format)').range(from, to),
  )
  const runById = new Map(runs.map((row) => [row.id, row]))
  const lensVersions = await page<Record<string, unknown>>((from, to) =>
    sb.from('lens_versions').select(WRITER_CONSTRAINT_SELECT).range(from, to),
  )
  const lensById = new Map(lensVersions.map((row) => [row.id as string, row]))
  const workspaces = await page<{ id: string; name: string | null }>((from, to) =>
    sb.from('client_workspaces').select('id, name').range(from, to),
  )
  const workspaceName = new Map(workspaces.map((row) => [row.id, row.name ?? row.id]))
  const wsLabel = (id: string | null) => (id ? workspaceName.get(id) ?? id : '(no workspace — self-serve)')

  // The SAME declaration the live scan applies (KTD4): a pattern this masthead declares as house
  // style is not a violation for it, so counting it would report an effect the loop cannot act on.
  const declarationCache = new Map<string, ReadonlySet<string>>()
  async function declaredFor(workspaceId: string | null): Promise<ReadonlySet<string>> {
    if (!workspaceId) return new Set()
    const cached = declarationCache.get(workspaceId)
    if (cached) return cached
    const declaration = await loadWorkspaceDeclaration(sb, workspaceId)
    const set: ReadonlySet<string> = new Set(
      declaration.disabled
        // R27: the whole rule set is off for this workspace, so nothing here is a violation for it.
        ? ['lens-sentence-too-long', 'lens-paragraph-too-long', 'lens-body-question', 'lens-body-exclamation']
        : declaration.declared_patterns ?? [],
    )
    declarationCache.set(workspaceId, set)
    return set
  }

  const results: RowResult[] = []
  const validation: Array<{
    id: string
    stored: number
    recomputed: number
    storedTexts: string[]
    recomputedTexts: string[]
  }> = []
  let skippedNonText = 0
  let skippedUnbindable = 0
  let skippedNoBody = 0

  for (const row of outputs) {
    const run = row.run_id ? runById.get(row.run_id) : undefined
    const intent = readFormatIntent(run?.metadata)
    const modality = intent?.modality
    // The pipeline's own `isTextFormat` expression, re-derived for a stored row.
    const isText = modality ? modality === 'text' : (run?.format_specs?.format || '').toLowerCase() === 'text'
    if (!isText) { skippedNonText += 1; continue }

    const lensRow = run?.lens_version_id ? lensById.get(run.lens_version_id) : undefined
    if (!lensRow) { skippedUnbindable += 1; continue }
    const resolved = resolveWriterConstraints(lensRow)
    const confirmedAt = (lensRow.writer_constraints_confirmed_at as string | null) ?? null
    // The live loop resolves the SAME way, house defaults included — so this measurement covers
    // every workspace enforcement actually runs on. The two populations are reported apart, never
    // pooled: holding a confirmed client to a house number, or diluting its effect with rows nobody
    // confirmed anything for, are the two ways this table could lie.
    const inForceAtGeneration = resolved.provenance === 'confirmed'
      && confirmedAt !== null
      && new Date(row.created_at).getTime() >= new Date(confirmedAt).getTime()
    const constraints = resolved.constraints

    const rawBody = resolveArticleBody(row.content)?.body ?? null
    if (rawBody === null || rawBody.trim() === '') { skippedNoBody += 1; continue }
    const body = stripPipelineAdditions(rawBody)

    const declared = await declaredFor(row.client_workspace_id)
    const maskOld = maskedScan(measureOld, closingStartOld, body, constraints, declared)
    const maskNew = maskedScan(measureNew, closingStartNew, body, constraints, declared)

    // R6: the OTHER four consumers. `scanText` runs every catalogue rule, so a boundary-dependent
    // rule nobody enumerated still shows up. The lens rules inside it run at HOUSE defaults here —
    // their client-resolved numbers are what §2 reports, and re-reporting them would double-count.
    const maskedBody = maskProtected(
      body,
      computeProtectedRanges({ text: body, disclaimerTexts: [], outletNames: [] }),
    )
    const slopOldRaw = byPattern(scanTextOld(body, PATTERN_IDS))
    const slopNewRaw = byPattern(scanTextNew(body, PATTERN_IDS))
    const slopOldMasked = byPattern(scanTextOld(maskedBody, PATTERN_IDS))
    const slopNewMasked = byPattern(scanTextNew(maskedBody, PATTERN_IDS))

    // Split the newly surfaced enforceable violations by whether they land on prose the old
    // splitter had ALREADY flagged. A 71-word merged span becoming six real sentence flags raises
    // the count by five while pointing the rewriter at exactly the same text; a flag on prose no
    // old violation covered is a genuinely new editing target. Only the second kind is what KD4's
    // "the loop would begin editing" gate is about, so they are never added together.
    const oldSpans = maskOld.enforceable.map((v) => ({ start: v.start, end: v.end }))
    const freshOnly = maskNew.enforceable.filter(
      (v) => !maskOld.enforceable.some((o) => o.kind === v.kind && o.start === v.start && o.end === v.end),
    )
    const overlapsOld = (v: LensViolation) =>
      oldSpans.some((o) => v.start < o.end && o.start < v.end)
    const freshOverlapping = freshOnly.filter(overlapsOld).length
    const freshDisjoint = freshOnly.length - freshOverlapping

    // ── The counterfactual's basis text (KTD5): the record's stored pre-edit original when the
    // loop shipped an edit, else the persisted body. `originalText` is populated ONLY when the
    // shipped string differed, so the fallback is not a guess — it is the same string.
    const record = ((run?.metadata as Record<string, unknown> | null)?.[CONSTRAINT_ENFORCEMENT_KEY] as
      Record<string, ConstraintEnforcementRecord> | undefined)?.[ENFORCEMENT_SEAM]
    let preEnforceOld: number | null = null
    let preEnforceNew: number | null = null
    if (record) {
      const basis = record.originalText ?? body
      preEnforceOld = maskedScan(measureOld, closingStartOld, basis, constraints, declared).enforceable.length
      preEnforceNew = maskedScan(measureNew, closingStartNew, basis, constraints, declared).enforceable.length
    }

    results.push({
      id: row.id,
      workspace: wsLabel(row.client_workspace_id),
      constraintsFrom: resolved.provenance === 'confirmed' ? 'confirmed' : 'house',
      inForceAtGeneration,
      hasMarker: /[⁰¹²³⁴-⁹⁽⁾]/.test(body),
      rawOld: byKind(rawCaps(measureOld, body, constraints)),
      rawNew: byKind(rawCaps(measureNew, body, constraints)),
      maskedAllOld: byKind(maskOld.all),
      maskedAllNew: byKind(maskNew.all),
      enforceableOld: maskOld.enforceable.length,
      enforceableNew: maskNew.enforceable.length,
      preEnforceOld,
      preEnforceNew,
      freshOverlapping,
      freshDisjoint,
      slopOldRaw,
      slopNewRaw,
      slopOldMasked,
      slopNewMasked,
      recordedPasses: record?.passes.length ?? 0,
      outcome: record?.outcome ?? null,
    })

    // KTD7's independent witness: the counter's OWN stored count, written by the pre-fix
    // instrument on the raw body. The before arm must reproduce it exactly.
    const check = row.writing_rule_check
    if (check && check.capsCounted && check.describesBody === 'shipping') {
      // Count AND verbatim spans. Counts alone would pass on two different sets of the same size,
      // which on a witness population this small is most of the failure space.
      const recomputed = rawCaps(measureOld, body, constraints)
      const storedTexts = check.violations.map((v) => v.text).sort()
      const recomputedTexts = recomputed.map((v) => v.text).sort()
      const same = storedTexts.length === recomputedTexts.length
        && storedTexts.every((text, index) => text === recomputedTexts[index])
      if (!same) {
        validation.push({
          id: row.id,
          stored: check.violations.length,
          recomputed: recomputed.length,
          storedTexts: storedTexts.map((t) => t.slice(0, 140)),
          recomputedTexts: recomputedTexts.map((t) => t.slice(0, 140)),
        })
      }
    }
  }

  // ── 0 · THE BEFORE ARM IS VALIDATED BEFORE ANY DELTA IS TRUSTED (KTD7) ──────────────────────
  rule('0 · BEFORE-ARM VALIDATION — against the ENG-371 counter\'s own stored rows')
  const witnessed = outputs.filter(
    (row) => row.writing_rule_check?.capsCounted && row.writing_rule_check.describesBody === 'shipping',
  ).length
  console.log(`  stored counter rows with capsCounted and a shipping-body descriptor: ${witnessed}`)
  if (validation.length > 0) {
    for (const entry of validation) {
      console.log(`  MISMATCH ${entry.id}: stored ${entry.stored}, before-arm ${entry.recomputed}`)
      for (const text of entry.storedTexts) console.log(`      stored:     "${text}"`)
      for (const text of entry.recomputedTexts) console.log(`      before-arm: "${text}"`)
    }
    // Hard abort, not a warning. An unvalidated before arm makes every number below a comparison
    // against an instrument nobody checked — the failure this whole ticket is about.
    throw new Error(
      `before-arm validation FAILED on ${validation.length} row(s). No delta below is trustworthy; `
      + 'diagnose the harness (body reconstruction, constraint binding, declaration) before reading further.',
    )
  }
  if (witnessed === 0) {
    console.log('  ⚠ NO witness rows in the window — the before arm is UNVALIDATED. Widen WINDOW_END.')
  } else {
    console.log('  PASSED — the before arm reproduces every stored counter row\'s violations VERBATIM.')
    if (witnessed < 3) {
      // Say it out loud rather than let a green line imply a population. The counter shipped on
      // 2026-08-21 and stamps only caps-confirmed text rows, so this witness set is as large as
      // production can currently make it — which is a limit of the evidence, not a pass.
      console.log(`  ⚠ THIN: ${witnessed} witness row(s) is the entire stored population, not a sample.`)
      console.log('    The validation is real but narrow; the probe table in')
      console.log('    src/lib/content/slop/lens-constraints-rules.test.ts is the other independent check.')
    }
  }

  // ── 1 · Population ──────────────────────────────────────────────────────────────────────────
  rule('1 · POPULATION')
  console.log(`  ${outputs.length} current outputs in the window`)
  console.log(`    ${skippedNonText} non-text (no writing rule applies)`)
  console.log(`    ${skippedUnbindable} unbindable (no run, or no lens version)`)
  console.log(`    ${skippedNoBody} text rows with no resolvable article body`)
  console.log(`    ${results.length} MEASURED`)
  console.log(`      ${results.filter((r) => r.constraintsFrom === 'confirmed').length} measured at a client's CONFIRMED caps`)
  console.log(`        of which ${results.filter((r) => r.inForceAtGeneration).length} were already in force when the row was generated`)
  console.log(`      ${results.filter((r) => r.constraintsFrom === 'house').length} measured at HOUSE DEFAULTS (20 words / 4 sentences)`)
  console.log('        — the live loop resolves exactly the same way, so enforcement runs on these too;')
  console.log('          they are reported apart so a confirmed client\'s effect is never diluted by them')
  console.log(`      ${results.filter((r) => r.hasMarker).length} carry a superscript citation marker anywhere in the body`)

  // ── 2 · Both directions, per rule, per read path, per population ────────────────────────────
  rule('2 · DELTAS — per rule, BOTH directions, the two read paths as SEPARATE columns (R6)')
  const KINDS = ['sentence_length', 'paragraph_length', 'body_question', 'body_exclamation'] as const
  const populations = [
    { label: 'CONFIRMED caps', rows: results.filter((r) => r.constraintsFrom === 'confirmed') },
    { label: 'HOUSE defaults', rows: results.filter((r) => r.constraintsFrom === 'house') },
  ]
  for (const population of populations) {
    console.log(`\n  ${population.label} — ${population.rows.length} rows`)
    console.log('    rule                 | RAW (counter path)              | MASKED (enforcement path)')
    console.log('                         | before  after   gone   new      | before  after   gone   new')
    for (const kind of KINDS) {
      const sum = (pick: (r: RowResult) => Record<string, number>) =>
        population.rows.reduce((n, r) => n + (pick(r)[kind] ?? 0), 0)
      const rawB = sum((r) => r.rawOld)
      const rawA = sum((r) => r.rawNew)
      const maskB = sum((r) => r.maskedAllOld)
      const maskA = sum((r) => r.maskedAllNew)
      // Per-row directions, so a row that loses one violation and gains another is not netted to
      // zero — "gone" and "new" are the two things KD4's gate needs told apart.
      const gone = (pick: (r: RowResult) => Record<string, number>, pick2: (r: RowResult) => Record<string, number>) =>
        population.rows.reduce((n, r) => n + Math.max(0, (pick(r)[kind] ?? 0) - (pick2(r)[kind] ?? 0)), 0)
      console.log(
        `    ${kind.padEnd(20)} | ${String(rawB).padStart(6)} ${String(rawA).padStart(6)} `
        + `${String(gone((r) => r.rawOld, (r) => r.rawNew)).padStart(6)} ${String(gone((r) => r.rawNew, (r) => r.rawOld)).padStart(6)}      `
        + `| ${String(maskB).padStart(6)} ${String(maskA).padStart(6)} `
        + `${String(gone((r) => r.maskedAllOld, (r) => r.maskedAllNew)).padStart(6)} ${String(gone((r) => r.maskedAllNew, (r) => r.maskedAllOld)).padStart(6)}`,
      )
    }
  }

  // ── 2b · R6's other half: every OTHER rule that reads these boundaries ──────────────────────
  rule('2b · THE OTHER SPLITTER CONSUMERS — all 31 catalogue rules, old vs new boundaries')
  console.log('  `measureLensViolations` is two of six consumers. `rules.ts` and `em-dash.ts` think in')
  console.log('  sentences too. This runs the WHOLE catalogue scan under both boundary rules, so a rule')
  console.log('  whose boundary dependence nobody enumerated appears here by construction.')
  console.log('  (These 31 are detect-only in SHIPPED_SLOP_CONFIG, so a change moves RECORDS, not prose.)\n')
  const movedPatterns = PATTERN_IDS.filter((id) =>
    results.some(
      (r) =>
        (r.slopOldRaw[id] ?? 0) !== (r.slopNewRaw[id] ?? 0)
        || (r.slopOldMasked[id] ?? 0) !== (r.slopNewMasked[id] ?? 0),
    ),
  )
  if (movedPatterns.length === 0) {
    console.log('  NO catalogue rule outside the four lens constraints changes on any measured row.')
  } else {
    console.log('    pattern                        | RAW before  after   gone   new | MASKED before  after   gone   new')
    for (const id of movedPatterns) {
      const sum = (pick: (r: RowResult) => Record<string, number>) =>
        results.reduce((n, r) => n + (pick(r)[id] ?? 0), 0)
      const gone = (a: (r: RowResult) => Record<string, number>, b: (r: RowResult) => Record<string, number>) =>
        results.reduce((n, r) => n + Math.max(0, (a(r)[id] ?? 0) - (b(r)[id] ?? 0)), 0)
      console.log(
        `    ${id.padEnd(30)} | ${String(sum((r) => r.slopOldRaw)).padStart(6)} ${String(sum((r) => r.slopNewRaw)).padStart(6)} `
        + `${String(gone((r) => r.slopOldRaw, (r) => r.slopNewRaw)).padStart(6)} ${String(gone((r) => r.slopNewRaw, (r) => r.slopOldRaw)).padStart(6)} `
        + `| ${String(sum((r) => r.slopOldMasked)).padStart(9)} ${String(sum((r) => r.slopNewMasked)).padStart(6)} `
        + `${String(gone((r) => r.slopOldMasked, (r) => r.slopNewMasked)).padStart(6)} ${String(gone((r) => r.slopNewMasked, (r) => r.slopOldMasked)).padStart(6)}`,
      )
    }
    console.log(`\n  ${movedPatterns.length} of ${PATTERN_IDS.length} catalogue rules move.`)
  }

  // ── 3 · Per workspace, where the effect actually lands ──────────────────────────────────────
  rule('3 · PER WORKSPACE — rows the fix moves at all, raw and masked')
  const byWorkspace = new Map<string, RowResult[]>()
  for (const r of results) byWorkspace.set(r.workspace, [...(byWorkspace.get(r.workspace) ?? []), r])
  const total = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0)
  console.log('  workspace                            rows   marker   raw Δ    masked Δ   enforceable Δ')
  for (const [label, rows] of [...byWorkspace.entries()].sort((a, b) => b[1].length - a[1].length)) {
    const rawDelta = rows.reduce((n, r) => n + (total(r.rawNew) - total(r.rawOld)), 0)
    const maskDelta = rows.reduce((n, r) => n + (total(r.maskedAllNew) - total(r.maskedAllOld)), 0)
    const enfDelta = rows.reduce((n, r) => n + (r.enforceableNew - r.enforceableOld), 0)
    console.log(
      `  ${label.slice(0, 34).padEnd(34)} ${String(rows.length).padStart(5)}`
      + `   ${String(rows.filter((r) => r.hasMarker).length).padStart(6)}`
      + `   ${signed(rawDelta).padStart(6)}    ${signed(maskDelta).padStart(8)}   ${signed(enfDelta).padStart(13)}`,
    )
  }

  // ── 4 · The pass counterfactual, as TWO numbers (KTD5) ──────────────────────────────────────
  rule('4 · PASS COUNTERFACTUAL — exact, and informational, never one number')
  const withRecord = results.filter((r) => r.preEnforceOld !== null && r.recordedPasses > 0)
  const exact = withRecord.filter((r) => r.preEnforceOld! > 0 && r.preEnforceNew === 0)
  const informational = withRecord.filter((r) => r.preEnforceNew! > 0 && r.preEnforceNew! < r.preEnforceOld!)
  console.log(`  rows with an enforcement record that ran at least one pass: ${withRecord.length}`)
  console.log(`  EXACT — enforceable count goes to ZERO under the fixed splitter: ${exact.length} row(s), `
    + `${exact.reduce((n, r) => n + r.recordedPasses, 0)} recorded pass(es) that provably would not have run`)
  for (const r of exact) {
    console.log(`      ${r.id}  ${r.workspace}  ${r.preEnforceOld} → 0  passes=${r.recordedPasses}  outcome=${r.outcome}`)
  }
  console.log(`  INFORMATIONAL — enforceable count shrinks but stays nonzero: ${informational.length} row(s), `
    + `${informational.reduce((n, r) => n + r.recordedPasses, 0)} pass(es) run on a phantom-inflated count`)
  for (const r of informational) {
    console.log(`      ${r.id}  ${r.workspace}  ${r.preEnforceOld} → ${r.preEnforceNew}  passes=${r.recordedPasses}  outcome=${r.outcome}`)
  }
  console.log('  (no exact pass claim on the informational bucket: re-running the model loop to recover')
  console.log('   the true counterfactual pass count is out of scope — Scope Boundaries.)')

  // ── 5 · KD4's gate: what the live rewriter would START editing ──────────────────────────────
  rule('5 · KD4 GATE PROJECTION — enforcement-triggering violations NEWLY surfaced by the fix')
  const surfaced = results.filter((r) => r.enforceableNew > r.enforceableOld)
  const cleared = results.filter((r) => r.enforceableNew < r.enforceableOld)
  const untouchedProse = results.reduce((n, r) => n + r.freshDisjoint, 0)
  const resegmented = results.reduce((n, r) => n + r.freshOverlapping, 0)
  console.log(`  rows whose ENFORCEABLE count RISES (the loop starts editing where it did not): ${surfaced.length}`)
  console.log(`  rows whose ENFORCEABLE count FALLS (the loop stops editing where it should not): ${cleared.length}`)
  console.log(`  net enforceable violations across all measured rows: `
    + `${signed(results.reduce((n, r) => n + (r.enforceableNew - r.enforceableOld), 0))}`)
  const risingFromZero = surfaced.filter((r) => r.enforceableOld === 0)
  const fallingToZero = cleared.filter((r) => r.enforceableNew === 0)
  // The two numbers a claim-check exposure argument turns on: whether the MODEL runs at all, not
  // how many violations it is handed. `enforceConstraints` returns 'clean' and makes no call when
  // the enforceable count is zero, so these are the only rows where the fix changes whether a piece
  // reaches the claim check having been rewritten.
  console.log(`  rows going from CLEAN to non-clean (the loop would newly call the model): ${risingFromZero.length}`)
  console.log(`  rows going from non-clean to CLEAN (the loop would no longer call it): ${fallingToZero.length}`)
  console.log(`  NET change in rows the rewriter touches at all: ${signed(risingFromZero.length - fallingToZero.length)}`)
  console.log('')
  console.log('  ⚠ A RISING COUNT IS NOT THE SAME AS NEW PROSE BEING EDITED, and the gate turns on which:')
  console.log(`    ${resegmented} new violation(s) OVERLAP a span the old splitter already annotated — the same`)
  console.log('      prose, re-segmented from one long merged flag into the real sentences inside it. The')
  console.log('      rewriter was already being pointed at that text; it is now told the truth about it.')
  console.log(`    ${untouchedProse} new violation(s) fall on prose NO old violation covered — these are the`)
  console.log('      genuinely new editing targets, and this is the number KD4 gates on.')
  for (const r of surfaced) {
    console.log(
      `      ${r.id}  ${r.workspace.slice(0, 28).padEnd(28)} ${r.enforceableOld} → ${r.enforceableNew}`
      + `  ${r.constraintsFrom}${r.hasMarker ? '  [marker]' : ''}`,
    )
  }
  console.log('\n  ⚠ R9/KD4: a SPIKE here stops the merge and escalates to a human. Record the decision in')
  console.log('    docs/analysis/2026-08-22-eng377-splitter-before-after.md before merging.')

  // ── 6 · The material KD4's "spot-checked genuine" needs ────────────────────────────────────
  rule('6 · SPOT-CHECK — every violation the fix NEWLY surfaces on the enforcement path')
  console.log('  Read these as prose: a paragraph_length flag is genuine when the paragraph really does')
  console.log('  hold more sentences than the cap once the markers stop gluing them together.\n')
  // Every row with ANY new violation, not just the rows whose NET count rose: a row that clears
  // three phantom flags and gains one real one is invisible to `surfaced`, and that one real flag
  // is exactly what the gate is looking for.
  for (const r of results.filter((row) => row.freshOverlapping + row.freshDisjoint > 0)) {
    const row = outputs.find((o) => o.id === r.id)!
    const run = row.run_id ? runById.get(row.run_id) : undefined
    const lensRow = run?.lens_version_id ? lensById.get(run.lens_version_id) : undefined
    const constraints = resolveWriterConstraints(lensRow).constraints
    const body = stripPipelineAdditions(resolveArticleBody(row.content)?.body ?? '')
    const declared = await declaredFor(row.client_workspace_id)
    const before = maskedScan(measureOld, closingStartOld, body, constraints, declared).enforceable
    const after = maskedScan(measureNew, closingStartNew, body, constraints, declared).enforceable
    const key = (v: LensViolation) => `${v.kind}@${v.start}-${v.end}`
    const seen = new Set(before.map(key))
    const fresh = after.filter((v) => !seen.has(key(v)))
    const disjoint = fresh.filter((v) => !before.some((o) => v.start < o.end && o.start < v.end))
    if (fresh.length === 0) continue
    console.log(`  ${r.id}  ${r.workspace}  (cap ${constraints.maxSentenceWords}w / ${constraints.maxParagraphSentences} sentences)`)
    console.log(`    ${fresh.length} new, of which ${disjoint.length} on prose the old splitter never flagged`)
    for (const v of fresh) {
      const isNewProse = disjoint.includes(v)
      console.log(`    ${isNewProse ? 'NEW PROSE  ' : 're-segmented'} ${v.kind}  measured ${v.measured} vs limit ${v.limit}`)
      console.log(`      "${body.slice(v.start, v.end).replace(/\s+/g, ' ').slice(0, 300)}"`)
    }
    console.log('')
  }

  // ── 7 · The ENG-371 headline rate, restated with the fixed instrument (R7) ─────────────────
  rule('7 · RESTATED BREACH RATE — same stored bodies, fixed instrument')
  console.log('  `scripts/eng371-writing-rule-breach-report.ts` re-run with the fixed splitter returns a')
  console.log('  table BYTE-IDENTICAL to the original, and that is a real result rather than a null one:')
  console.log('  its pinned WINDOW_END is 2026-08-21T00:00:00Z, and every caps-in-force row inside that')
  console.log('  window belongs to a workspace with no citation markers at all. The one marker-bearing')
  console.log('  caps-in-force row in production was generated at 2026-08-21T10:22Z — after it.')
  console.log('')
  console.log('  So the rate is restated here instead, over THIS script\'s wider window, both ways:\n')
  const rateOf = (rows: RowResult[], pick: (r: RowResult) => Record<string, number>) => {
    const hits = rows.filter((r) => (pick(r).sentence_length ?? 0) > 0).length
    return `${hits}/${rows.length} = ${rows.length === 0 ? 'n/a' : `${((hits / rows.length) * 100).toFixed(1)}%`}`
  }
  for (const population of [
    { label: 'caps IN FORCE at generation (the ENG-371 report\'s own predicate)', rows: results.filter((r) => r.inForceAtGeneration) },
    { label: 'every row measured at a client\'s confirmed caps', rows: results.filter((r) => r.constraintsFrom === 'confirmed') },
  ]) {
    console.log(`  ${population.label} — ${population.rows.length} rows`)
    console.log(`    sentence_length breach rate BEFORE: ${rateOf(population.rows, (r) => r.rawOld)}`)
    console.log(`    sentence_length breach rate AFTER:  ${rateOf(population.rows, (r) => r.rawNew)}`)
  }
  console.log('\n  numerator:   rows carrying at least one words-per-sentence breach on the raw body')
  console.log('  denominator: the named population — NOT every output')

  rule('DONE — read-only. Nothing was written.')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
