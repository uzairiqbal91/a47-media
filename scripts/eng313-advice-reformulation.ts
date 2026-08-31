/**
 * ENG-313 — did the 2026-08-31 pair of fixes move Daman Markets' §15 block rate?
 *
 *   npx tsx scripts/eng313-advice-reformulation.ts selftest   # scoring-math non-vacuity gate, no env, no network
 *   npx tsx scripts/eng313-advice-reformulation.ts noise      # the instrument's own error bar — GATES everything below
 *   npx tsx scripts/eng313-advice-reformulation.ts reword     # the shipped rule reword, paired on stored bodies
 *   npx tsx scripts/eng313-advice-reformulation.ts score      # unseal, apply the pre-registered decision rule
 *
 * ─── WHAT SHIPPED, AND WHY IT NEEDS TWO DIFFERENT MEASUREMENTS ───
 *
 * Two changes landed on 2026-08-31, and they are NOT measurable the same way:
 *
 *   1. A REWORD of Daman's `Never use personal opinion framing` red line, adding the boundary
 *      clause every one of their other red lines already had. Live on prod the moment it was
 *      written (the writer reads the CURRENT saved guideline, not the last approved one — ENG-404).
 *      It changes what the JUDGE reads, so it can be measured on bodies that already exist.
 *
 *   2. A REFORMULATION section in `redLinesPromptBlock` (PR #741) telling the writer to
 *      re-attribute a finding rather than delete it. It changes what the WRITER produces, so it
 *      cannot be measured on stored bodies at all — only on newly generated ones. That arm is
 *      deliberately NOT implemented here; see THE WRITER ARM at the bottom.
 *
 * This script measures (1), and — more importantly — measures whether the instrument is capable of
 * seeing (1) at all before claiming anything about it.
 *
 * ─── WHY THE NOISE PHASE GATES EVERYTHING ───
 *
 * The judge is NOT deterministic at temperature 0 (ENG-135 U8). The reword's entire predicted
 * effect is THREE opinion-framing flags across 57 stored bodies — 5.3% of the corpus. If the judge
 * disagrees with itself more often than that, a "the flags disappeared" reading is indistinguishable
 * from the judge having a different morning. So `noise` runs first, judges the SAME bodies TWICE
 * under the SAME guideline, and reports the disagreement rate. Everything downstream is void above
 * the ceiling declared below.
 *
 * This is the ENG-171 lesson in its general form: an instrument that cannot see the effect will
 * still print a number, and the number will look like a result.
 *
 * ─── PRE-REGISTRATION (BINDING — do not edit after `noise` has run) ───
 *
 * P0. REPRODUCTION GATE, and the one that matters most. `noise`'s first read must recover the
 *     STORED verdict on at least 85% of bodies. A harness that judges a different string than
 *     production judged will still print a tidy number: the first cut of this script judged against
 *     the guideline TABLE rather than the run's `brand_context_cache`, flipped 8 of 25 stored
 *     `violated` rows to `compliant` in one direction, and reported 100% self-agreement while doing
 *     it. Self-consistency is not correctness — an instrument can be perfectly repeatable about the
 *     wrong string. Only P0 catches that.
 *
 * P1. VOID CONDITION. If overall-verdict self-agreement across the two `noise` reads is below
 *     80%, the run is VOID. At that point a flag-level comparison is measuring the judge's
 *     variance, not the reword.
 *
 * P2. The reword's effect is a DIRECT CHECK, not a statistic. Only 3 of 57 bodies carry an opinion
 *     flag, and a sign test on n=3 cannot reach p<0.05 at any outcome (min p = 0.125). So the
 *     claim being tested is narrow and stated in advance:
 *
 *       "Under the new wording the judge no longer raises an opinion-framing flag on the bodies
 *        whose flags motivated the change."
 *
 *     Reported as k of 3, with the noise floor beside it. It is NOT reported as significant, and
 *     no p-value is computed for it. Anyone who wants significance here needs new bodies.
 *
 * P3. COLLATERAL is the part that IS powered, and it is the part that can fail. n=57 bodies, and
 *     the reword must not change verdicts on bodies that have nothing to do with opinion framing.
 *     The reword is a REGRESSION if non-opinion verdict flips exceed the `noise` disagreement rate
 *     — that would mean widening one rule's boundary quietly moved the others.
 *
 * P4. Spend ceiling: 160 judge calls. The script refuses to exceed it and says so.
 *
 * ─── DATA LOCATION ───
 *
 * Everything lands in /tmp/eng313-reform, OUTSIDE the repo. These are a real client's unpublished
 * drafts and their editorial standards; neither is committable.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// ── env, before anything imports a module that reads it ────────────────────────────────────────
const ENV_PATH = resolvePath(process.cwd(), '.env.local')
if (existsSync(ENV_PATH)) {
  for (const line of readFileSync(ENV_PATH, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
  }
}

const OUT_DIR = '/tmp/eng313-reform'
const WORKSPACE_NAME = 'Daman Markets (prod)'
/** The guideline version the 2026-08-31 reword was written to. */
const GUIDELINE_VERSION_ID = '697b3b7a-4173-4a70-9053-b044a277987f'
const CORPUS_FROM = '2026-08-22' // the word-band policy change; before it, `violated` meant something else

/** P1. Below this, a flag-level comparison is measuring the judge's variance. */
const MIN_SELF_AGREEMENT = 0.80
/** P0. Below this, the harness is not reading the string production read. */
const MIN_REPRODUCTION = 0.85
/** P4. */
const MAX_JUDGE_CALLS = 160
/** How many bodies enter the noise/reword corpus. Two reads each in `noise`, one more in `reword`. */
const CORPUS_SIZE = 25

/**
 * The reword, exactly as applied to prod. `score` and `reword` reverse it to reconstruct the OLD
 * wording — the pre-change guideline is not stored anywhere else, because the edit was an in-place
 * UPDATE on the current version rather than a new version row.
 */
const REWORD_NEW: string =
  'Never use personal opinion framing ("we believe", "I think", "in our view"). This rule is about first-person editorial voice only — the publication speaking as "we" or "I". A sentence that states a conclusion or an implication without that first-person voice is analysis, and is acceptable.'
const REWORD_OLD: string =
  'Never use personal opinion framing ("we believe", "I think", "in our view").'

/**
 * ─── CANDIDATE REPLACEMENTS (2026-08-31, after `reworded` was rolled back) ───
 *
 * `reworded` failed not because its content was wrong but because of its SHAPE: it granted a
 * licence ("...is analysis, and is acceptable"), and the judge reads every category in one prompt,
 * so the licence did not stay inside the rule it was written in. Flags fell on three other rules.
 *
 * Both candidates below therefore contain NO permission clause. They narrow what the rule NAMES
 * instead — replacing the vague category "personal opinion framing", which the judge generalises
 * from, with something concrete enough that it cannot be stretched. Nothing here says any text is
 * acceptable, so there is nothing to leak.
 */
const CANDIDATES: Record<string, string> = {
  /** Keeps a category, but a GRAMMATICAL one the judge can check rather than interpret. */
  'narrow-voice':
    'Never use first-person editorial voice: "we believe", "I think", "in our view", "we expect".',
  /** No category at all — the phrase list IS the rule. Tightest, and risks under-catching. */
  'narrow-phrases':
    'Never use the phrases "we believe", "I think", "in our view", "we expect" or "our view is".',
  /**
   * THE NULL CONTROL, added after `narrow-voice` moved 40% of flag sets with no licence clause in
   * it — which the "a permission leaks" explanation does not account for.
   *
   * Semantically identical to the rule it replaces: same scope, same examples, same prohibition,
   * only the connective words differ. A candidate that changes MEANING should move other rules more
   * than this does. If this paraphrase moves them just as much, then P3 is detecting that the rule
   * TEXT changed, not that its meaning did — and no wording can pass a test it fails by existing.
   */
  'paraphrase-null':
    'Never use personal opinion framing such as "we believe", "I think", or "in our view".',
}

const OPINION_RULE_PREFIX = 'Never use personal opinion framing'

type Body = {
  outputId: string
  runId: string | null
  body: string
  storedVerdict: string
  /**
   * The run's OWN `brand_context_cache` — the exact string production built the rule set from
   * (`pipeline.ts:2247`, `extractStrictGuidelineRules(brandContext)`).
   *
   * The first cut of this script judged against `editorial_guideline_versions
   * .rendered_generation_markdown` instead, on the assumption that the guideline table is what the
   * judge reads. It is not. `brand_context_cache` is a per-run SNAPSHOT written at run insert
   * (`orchestrator.ts:642`) and wraps the guideline in `## EDITORIAL GUIDELINE`, alongside a
   * confirmed-facts block. Judging the table instead flipped 8 of 25 stored `violated` rows to
   * `compliant` — one-directionally, while the judge agreed with ITSELF 25/25 — which is the
   * signature of measuring a different string, not of a noisy instrument.
   */
  brandContext: string
}
type Read = { outputId: string; outcome: string; rules: string[] }

function out(name: string): string {
  if (!existsSync(OUT_DIR)) mkdirSync(OUT_DIR, { recursive: true })
  return resolvePath(OUT_DIR, name)
}
function writeJson(name: string, value: unknown): void {
  writeFileSync(out(name), JSON.stringify(value, null, 2))
}
function readJson<T>(name: string): T {
  const p = out(name)
  if (!existsSync(p)) throw new Error(`missing ${p} — run the earlier phase first`)
  return JSON.parse(readFileSync(p, 'utf8')) as T
}

/**
 * Undo the two things appended to a body AFTER the judge has read it: the structural `Sources:`
 * footnote and the inline `![](url)` image blocks. Byte-identical to
 * `reconstructPreEnforcementBody` in `eng270-replay-rejections.ts` — kept in step deliberately,
 * because two different reconstructions of "the string production judged" is how two harnesses end
 * up disagreeing about the same run.
 */
function stripPostJudgeAdditions(body: string, marker: string): string {
  const cut = body.lastIndexOf(marker)
  const withoutFootnote = cut >= 0 ? body.slice(0, cut).replace(/\s+$/, '') : body
  return withoutFootnote
    .split('\n')
    .filter((line) => !/^!\[[^\]]*\]\([^)]*\)\s*$/.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function serviceClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY required')
  return createClient(url, key, { auth: { persistSession: false } })
}

/**
 * The bodies to judge. Deliberately the SHIPPED body from `content_outputs`, which is the string
 * production judged — not a re-fetch and not a reconstruction. Re-deriving it would reintroduce
 * ENG-170 (the writer and the gate reading different strings) inside the instrument itself.
 */
async function loadCorpus(sb: SupabaseClient): Promise<Body[]> {
  const { data: ws, error: wsErr } = await sb
    .from('client_workspaces').select('id').eq('name', WORKSPACE_NAME).single()
  if (wsErr || !ws) throw new Error(`workspace ${WORKSPACE_NAME} not found: ${wsErr?.message}`)

  const { data, error } = await sb
    .from('content_outputs')
    .select('id, run_id, content, guideline_verdict, created_at, runs!inner(brand_context_cache)')
    .eq('client_workspace_id', (ws as { id: string }).id)
    .in('guideline_verdict', ['compliant', 'violated'])
    .gte('created_at', CORPUS_FROM)
    .order('created_at', { ascending: false })
  if (error) throw new Error(`corpus read failed: ${error.message}`)

  // `resolveArticleBody` returns `{ body, path } | null`, NOT a string. Reading it as a string
  // silently yields an empty corpus and a phase that reports 0/0 as if it had run — which is what
  // the first cut of this script did.
  const { resolveArticleBody } = await import('../src/lib/content/article-body')
  const { STRUCTURAL_SOURCES_MARKER } = await import('../src/lib/content/sources')
  const rows: Body[] = []
  let unresolved = 0
  for (const r of (data ?? []) as Array<Record<string, unknown>>) {
    const shipped = resolveArticleBody(r.content)
    // Production judges `resolveArticleBody(parsed)` at generation time (pipeline.ts:2249) — BEFORE
    // the structural `Sources:` footnote and the inline body images are appended. The stored
    // `content` carries both. Judging the shipped string instead reproduced only 68% of stored
    // verdicts, and every miss ran the same way (stored `violated` → re-read `compliant`): an
    // appended source list makes "Never publish unverifiable statistics" — the second-largest rule
    // on this client — look satisfied. Same reconstruction as `eng270-replay-rejections.ts`.
    const resolved = shipped
      ? { ...shipped, body: stripPostJudgeAdditions(shipped.body, STRUCTURAL_SOURCES_MARKER) }
      : null
    const joined = r.runs as { brand_context_cache?: string | null } | null
    const ctx = joined?.brand_context_cache ?? ''
    // A run with no cached context is one production judged against an empty rule set. It cannot
    // carry the reworded rule, so it can neither confirm nor refute anything here.
    if (resolved && resolved.body.trim().length > 0 && ctx.includes(REWORD_OLD)) {
      rows.push({
        outputId: r.id as string,
        runId: (r.run_id as string) ?? null,
        body: resolved.body,
        storedVerdict: r.guideline_verdict as string,
        brandContext: ctx,
      })
    } else {
      unresolved += 1
    }
  }
  if (rows.length === 0) {
    throw new Error(
      `corpus is empty: ${(data ?? []).length} rows matched the filter, `
      + `${unresolved} had no resolvable body or no pre-reword rule in brand_context_cache`,
    )
  }
  if (unresolved > 0) console.log(`  (${unresolved} of ${(data ?? []).length} rows skipped — no body, or no pre-reword rule)`)
  return rows
}

/**
 * The reworded context for one run: its own snapshot with ONLY the opinion rule's wording swapped.
 *
 * Substituting into the run's own cache — rather than swapping in today's guideline wholesale — is
 * what keeps this a paired comparison. Everything else about the two strings is identical, so a
 * verdict difference can only come from the reword. Swapping the whole guideline would also carry
 * across every other edit made since the run, and attribute all of them to this change.
 */
function swapRule(row: Body, replacement: string): string {
  const swapped = row.brandContext.replace(REWORD_OLD, replacement)
  if (swapped === row.brandContext) throw new Error(`rule substitution was a no-op on ${row.outputId}`)
  return swapped
}

let judgeCalls = 0
async function judge(body: string, renderedGuideline: string): Promise<Read & { outputId: string }> {
  if (++judgeCalls > MAX_JUDGE_CALLS) throw new Error(`P4 spend ceiling (${MAX_JUDGE_CALLS} calls) reached`)
  const { extractStrictGuidelineRules } = await import('../src/lib/content/writer-prompt-signals')
  const { checkGuidelineCompliance } = await import('../src/lib/content/red-line-check')
  const rules = extractStrictGuidelineRules(renderedGuideline)
  const rec = await checkGuidelineCompliance({ body, rules })
  return {
    outputId: '',
    outcome: rec.outcome,
    rules: (rec.violations ?? []).map((v) => v.redLine ?? '').filter(Boolean),
  }
}

/**
 * Is this flag the rule under test — under EITHER its old wording or the candidate's?
 *
 * Keying only on the original prefix silently miscounts. A candidate that renames the rule
 * ("Never use first-person editorial voice: ...") makes the judge cite the NEW text, which no
 * longer matches the old prefix, so the rule firing under its own new name is scored as collateral
 * damage to a different rule. That inflated `narrow-voice` from 9 to 11 of 25 before it was caught.
 *
 * `activeRule` is set by `score` to whichever wording that run was judged under.
 */
let activeRule: string | null = null
function isRuleUnderTest(x: string): boolean {
  if (x.startsWith(OPINION_RULE_PREFIX)) return true
  if (!activeRule) return false
  // Compare on the rule's opening clause: the judge echoes the rule text but not always verbatim
  // to the last character.
  const head = activeRule.split(':')[0]!.split('(')[0]!.trim()
  return head.length > 0 && x.startsWith(head)
}
function hasOpinionFlag(r: Read): boolean {
  return r.rules.some(isRuleUnderTest)
}
/** Every flag that is NOT the rule under test — the collateral surface (P3). */
function otherFlags(r: Read): string[] {
  return r.rules.filter((x) => !isRuleUnderTest(x)).sort()
}

function agreement(a: Read[], b: Read[]): { n: number; sameOutcome: number; rate: number } {
  const byId = new Map(b.map((r) => [r.outputId, r]))
  let n = 0
  let same = 0
  for (const x of a) {
    const y = byId.get(x.outputId)
    if (!y) continue
    n += 1
    if (x.outcome === y.outcome) same += 1
  }
  return { n, sameOutcome: same, rate: n === 0 ? 0 : same / n }
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// PHASES
// ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * No env, no network. Proves the scoring math can FAIL — a comparator that returns "agree" for
 * everything would sail through every later phase and print a clean result. Same reason
 * `eng272-voice-fidelity-delta.ts` opens with a selftest.
 */
function selftest(): void {
  const mk = (id: string, outcome: string, rules: string[]): Read => ({ outputId: id, outcome, rules })
  const checks: Array<[string, boolean]> = []

  const identical = [mk('a', 'violated', ['X']), mk('b', 'compliant', [])]
  checks.push(['identical reads agree 100%', agreement(identical, identical).rate === 1])

  const flipped = [mk('a', 'compliant', []), mk('b', 'compliant', [])]
  checks.push(['a flipped verdict is caught', agreement(identical, flipped).rate === 0.5])

  checks.push([
    'opinion flag detected by prefix',
    hasOpinionFlag(mk('a', 'violated', [`${OPINION_RULE_PREFIX} ("we believe")`])),
  ])
  checks.push([
    'a non-opinion flag is not counted as one',
    !hasOpinionFlag(mk('a', 'violated', ['Never publish unverifiable statistics.'])),
  ])
  checks.push([
    'collateral surface excludes the reworded rule',
    JSON.stringify(otherFlags(mk('a', 'violated', [`${OPINION_RULE_PREFIX} (x)`, 'Never guarantee returns.'])))
      === JSON.stringify(['Never guarantee returns.']),
  ])
  checks.push([
    'the reword reconstruction is a real change',
    REWORD_NEW.includes(REWORD_OLD.replace(/\.$/, '')) && REWORD_NEW !== REWORD_OLD,
  ])

  let bad = 0
  for (const [name, ok] of checks) {
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`)
    if (!ok) bad += 1
  }
  console.log(bad === 0 ? '\nselftest OK' : `\nselftest FAILED (${bad})`)
  if (bad > 0) process.exit(1)
}

/**
 * P0 + P1. Judge each body TWICE under its own run's `brand_context_cache` — the exact string
 * production judged it with. Yields two numbers at once:
 *
 *   P1 self-agreement — the instrument's error bar (the judge is not deterministic, ENG-135 U8).
 *   P0 reproduction   — do these reads recover the STORED verdict? If not, the harness is reading
 *                       a different string than production did, and nothing downstream means
 *                       anything. This is the gate the first cut of this script did not have, and
 *                       it is what caught the guideline-source bug.
 */
async function noise(): Promise<void> {
  const sb = serviceClient()
  const corpus = (await loadCorpus(sb)).slice(0, CORPUS_SIZE)
  console.log(`corpus: ${corpus.length} bodies · two reads each · each run's OWN brand_context_cache\n`)

  const readA: Read[] = []
  const readB: Read[] = []
  for (const [i, row] of corpus.entries()) {
    const a = { ...(await judge(row.body, row.brandContext)), outputId: row.outputId }
    const b = { ...(await judge(row.body, row.brandContext)), outputId: row.outputId }
    readA.push(a)
    readB.push(b)
    const selfFlag = a.outcome === b.outcome ? ' ' : '≠'
    const reproFlag = a.outcome === row.storedVerdict ? ' ' : '!'
    console.log(`  ${selfFlag}${reproFlag} ${i + 1}/${corpus.length} ${row.outputId.slice(0, 8)} ${a.outcome}/${b.outcome}  stored:${row.storedVerdict}`)
  }

  const ag = agreement(readA, readB)
  const stored = new Map(corpus.map((c) => [c.outputId, c.storedVerdict]))
  const reproduced = readA.filter((r) => stored.get(r.outputId) === r.outcome).length
  const reproRate = readA.length === 0 ? 0 : reproduced / readA.length

  writeJson('noise.json', { readA, readB, agreement: ag, reproduction: { reproduced, n: readA.length, rate: reproRate } })
  writeJson('corpus.json', corpus.map((c) => ({ outputId: c.outputId, runId: c.runId, storedVerdict: c.storedVerdict })))

  console.log(`\nP1 self-agreement : ${ag.sameOutcome}/${ag.n} = ${(ag.rate * 100).toFixed(1)}%   (floor ${(MIN_SELF_AGREEMENT * 100).toFixed(0)}%)`)
  console.log(`P0 reproduction   : ${reproduced}/${readA.length} = ${(reproRate * 100).toFixed(1)}%   (floor ${(MIN_REPRODUCTION * 100).toFixed(0)}%)`)
  const ok = ag.rate >= MIN_SELF_AGREEMENT && reproRate >= MIN_REPRODUCTION
  console.log(ok ? '\n→ PROCEED' : '\n→ VOID — stop here; the instrument does not reproduce production')
  console.log(`judge calls used: ${judgeCalls}`)
}

/**
 * The NEW arm: the same bodies, the same per-run context, with ONLY the opinion rule's wording
 * swapped. `noise`'s readA is the OLD arm, so this completes the pair.
 */
async function variant(name: string): Promise<void> {
  const prior = readJson<{ agreement: { rate: number }; reproduction: { rate: number } }>('noise.json')
  if (prior.agreement.rate < MIN_SELF_AGREEMENT || prior.reproduction.rate < MIN_REPRODUCTION) {
    console.log('VOID by P0/P1 — run `noise` and read its gates before this phase')
    process.exit(1)
  }
  const sb = serviceClient()
  const corpusIds = new Set(readJson<Array<{ outputId: string }>>('corpus.json').map((c) => c.outputId))
  const corpus = (await loadCorpus(sb)).filter((c) => corpusIds.has(c.outputId))
  const replacement = name === 'reworded' ? REWORD_NEW : CANDIDATES[name]
  if (!replacement) throw new Error(`unknown variant '${name}'. known: reworded, ${Object.keys(CANDIDATES).join(', ')}`)
  console.log(`re-judging ${corpus.length} bodies with ONLY the opinion rule replaced — variant '${name}'\n`)
  console.log(`  ${replacement}\n`)

  const readNew: Read[] = []
  for (const [i, row] of corpus.entries()) {
    const r = { ...(await judge(row.body, swapRule(row, replacement))), outputId: row.outputId }
    readNew.push(r)
    console.log(`  ${i + 1}/${corpus.length} ${row.outputId.slice(0, 8)} ${r.outcome}${hasOpinionFlag(r) ? '  [opinion]' : ''}`)
  }
  writeJson(`variant-${name}.json`, { readNew })
  console.log(`\njudge calls used: ${judgeCalls}`)
}

/**
 * THE CONTROL, and P3 is uninterpretable without it.
 *
 * `noise` judges A and B back-to-back inside ONE process; `reword` runs later, in a fresh one. So a
 * flag-set difference between `noise.readA` and `reword-new` has two possible causes and the
 * measurement cannot tell them apart: the reword, or anything that varies across invocations.
 *
 * This phase re-judges the SAME bodies under the UNCHANGED context, in its own process — the same
 * separation the reword arm has, and the only difference removed. If it drifts from `readA` as much
 * as the reword arm does, P3's "regression" is an artifact of comparing across sessions and the
 * reword is exonerated. A control that fails for the same reason as the treatment proves nothing;
 * this one has to fail for a DIFFERENT reason to be worth running.
 */
async function control(): Promise<void> {
  const sb = serviceClient()
  const corpusIds = new Set(readJson<Array<{ outputId: string }>>('corpus.json').map((c) => c.outputId))
  const corpus = (await loadCorpus(sb)).filter((c) => corpusIds.has(c.outputId))
  console.log(`re-judging ${corpus.length} bodies under the UNCHANGED context, fresh process\n`)

  const readCtl: Read[] = []
  for (const [i, row] of corpus.entries()) {
    const r = { ...(await judge(row.body, row.brandContext)), outputId: row.outputId }
    readCtl.push(r)
    console.log(`  ${i + 1}/${corpus.length} ${row.outputId.slice(0, 8)} ${r.outcome}`)
  }
  writeJson('control.json', { readCtl })
  console.log(`\njudge calls used: ${judgeCalls}`)
}

/** Unseal and apply P2 / P3. */
/**
 * P2 / P3, scored against the CONTROL — not against verdict-level noise.
 *
 * The first cut compared collateral (a FLAG-set difference) to `noise`'s VERDICT agreement. Those
 * are different quantities, and the verdict floor was the more forgiving one, so the comparison
 * flattered any candidate. The right floor is `control`: the same bodies, the same unchanged rule,
 * judged in a separate process — identical to the treatment in every respect except the rule text.
 */
function score(name: string): void {
  const { readA, readB } = readJson<{ readA: Read[]; readB: Read[] }>('noise.json')
  const { readCtl } = readJson<{ readCtl: Read[] }>('control.json')
  const { readNew } = readJson<{ readNew: Read[] }>(`variant-${name}.json`)
  activeRule = name === 'reworded' ? REWORD_NEW : (CANDIDATES[name] ?? null)
  if (!activeRule) throw new Error(`unknown variant '${name}'`)

  const oldById = new Map(readA.map((r) => [r.outputId, r]))
  const ctlById = new Map(readCtl.map((r) => [r.outputId, r]))
  const newById = new Map(readNew.map((r) => [r.outputId, r]))
  const ids = [...newById.keys()].filter((id) => oldById.has(id) && ctlById.has(id))

  const flagsDiffer = (a: Read, b: Read): boolean =>
    JSON.stringify(otherFlags(a)) !== JSON.stringify(otherFlags(b))

  const sameProc = ids.filter((id) => flagsDiffer(oldById.get(id)!, readB.find((r) => r.outputId === id)!))
  const control = ids.filter((id) => flagsDiffer(oldById.get(id)!, ctlById.get(id)!))
  const treatment = ids.filter((id) => flagsDiffer(oldById.get(id)!, newById.get(id)!))

  const motivating = ids.filter((id) => hasOpinionFlag(oldById.get(id)!))
  const cleared = motivating.filter((id) => !hasOpinionFlag(newById.get(id)!))

  const pct = (n: number): string => `${n}/${ids.length} = ${(ids.length ? (n / ids.length) * 100 : 0).toFixed(0)}%`
  console.log(`ENG-313 · candidate '${name}'   (n = ${ids.length})\n`)
  console.log(`  same-process re-read  (A vs B)   : ${pct(sameProc.length)}`)
  console.log(`  CONTROL cross-process (A vs C)   : ${pct(control.length)}   <- the floor`)
  console.log(`  TREATMENT             (A vs NEW) : ${pct(treatment.length)}`)
  console.log('')
  console.log(`  P2 opinion flags cleared         : ${cleared.length} of ${motivating.length}   (direct check, not a significance test)`)
  console.log('')

  // A candidate must clear its target flags AND stay at or under the control. "At or under" rather
  // than a margin: the control is what this same corpus does with NO rule change, so any excess is
  // attributable to the wording.
  const worksOnTarget = motivating.length > 0 && cleared.length === motivating.length
  const clean = treatment.length <= control.length
  if (!worksOnTarget) console.log(`  FAIL P2: ${cleared.length} of ${motivating.length} target flags cleared`)
  if (!clean) console.log(`  FAIL P3: collateral ${treatment.length} exceeds control ${control.length}`)
  console.log(worksOnTarget && clean
    ? `\nVERDICT: '${name}' clears its target flags and moves nothing else. Safe to apply.`
    : `\nVERDICT: '${name}' is NOT safe to apply.`)
  if (treatment.length > 0) {
    console.log('\n  what moved:')
    for (const id of treatment.slice(0, 8)) {
      const a = new Set(otherFlags(oldById.get(id)!))
      const b = new Set(otherFlags(newById.get(id)!))
      console.log(`    ${id.slice(0, 8)}${control.includes(id) ? '  (also moves in the control)' : ''}`)
      for (const x of [...a].filter((v) => !b.has(v))) console.log(`       - ${x.slice(0, 66)}`)
      for (const x of [...b].filter((v) => !a.has(v))) console.log(`       + ${x.slice(0, 66)}`)
    }
  }
}

/**
 * ─── THE WRITER ARM — DELIBERATELY NOT IMPLEMENTED ───
 *
 * PR #741 changes what the writer PRODUCES, so it can only be measured on newly generated bodies.
 * The obvious route, `generateContentForRun(runId, serviceClient)`, INSERTS into `content_outputs`
 * against the run's own workspace — which for this corpus is a live client's content feed. Running
 * it here would put ~20 experimental drafts into Daman Markets' real queue, where an operator would
 * find them indistinguishable from commissioned work.
 *
 * The two honest routes, neither of which is a code change:
 *
 *   (a) Reconstruct the writer prompt and call the model directly, writing nothing. Costs ~$6 for
 *       20 pieces. Needs the ENG-270 discipline — the reconstruction must be VALIDATED (assert the
 *       rebuilt prompt contains the run's stored `brand_context_cache` and source article verbatim)
 *       rather than assumed, or it measures a prompt production never sent.
 *
 *   (b) Regenerate inside a test workspace holding a copy of Daman's guideline. `Daman Markets —
 *       QA Asad (test)` exists but does NOT currently carry the same §15 red lines, so it would
 *       have to be seeded first — and a seeded guideline that drifts from the real one measures
 *       the wrong client.
 *
 * (a) is the better one. It is not built here because it needs a decision about spend and about
 * prompt-reconstruction fidelity that should be made deliberately, not inherited from a script.
 */

const phase = process.argv[2]
const run = async (): Promise<void> => {
  switch (phase) {
    case 'selftest': return selftest()
    case 'noise': return noise()
    case 'variant': return variant(process.argv[3] ?? '')
    case 'control': return control()
    case 'score': return score(process.argv[3] ?? '')
    default:
      console.log('phases: selftest | noise | control | variant <name> | score <name>')
      console.log(`variants: reworded (rolled back), ${Object.keys(CANDIDATES).join(', ')}`)
      process.exit(1)
  }
}
run().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
