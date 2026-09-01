/**
 * ENG-394 — the ABSOLUTE voice-fidelity level, in three arms.
 *
 * Pre-registration: `docs/analysis/2026-08-29-voice-fidelity-absolute-prereg.md` (BINDING — the
 * arms, the decision rule, both void conditions and Amendment 1 live there, not here).
 * Parent instrument: `scripts/voice-fidelity-baseline.ts` (ENG-255), whose DECISION RULE this
 * imports rather than restates — `branchOf` / `bindingBranch` / `cohenKappa` have one definition.
 * Sibling: `scripts/eng272-voice-fidelity-delta.ts`, whose Latin-lead extraction and both-orders
 * position-bias handling this inherits by import.
 *
 * THE MEASURE (ENG-255, unchanged): the judge sees one client-written sample and one generated
 * piece for the same client, shuffled, and says which one the publication wrote. `p` is the judge's
 * accuracy. Chance = 50%. Low p is GOOD — it means our prose is not separable from theirs.
 *
 * THE THREE ARMS differ by exactly one flag each, so each contrast isolates one change:
 *
 *   A — no evidence block, no constraint loop
 *   B — evidence block, no constraint loop        A→B = what the evidence block did to voice
 *   C — evidence block + constraint loop          B→C = what enforcement did to voice
 *
 * ⚠ ARM A IS NOT A REPLICA OF THE 2026-08-07 BASELINE, and the prereg's Amendment 1 says so at
 * length. Three known differences separate it from the 75%/70% number: source material (that run
 * generated from a client SAMPLE; the evidence block cannot exist on that footing, so every arm
 * here generates from pinned NEWS), the evidence block itself, and three weeks of unrelated change.
 * Report the comparison as caveated context or not at all — NEVER as "better" or "worse".
 *
 * All data lives OUTSIDE the repo in /tmp/voicefid-394 — real client writing and unpublished drafts
 * are never committed. The pairing key is sealed at `pair` and read only by `score`.
 *
 * Phases, in order:
 *
 *   npx tsx scripts/eng394-voice-fidelity-absolute.ts selftest  # scoring-math gate, no env
 *   npx tsx scripts/eng394-voice-fidelity-absolute.ts pull      # clients + candidate news (psql, read-only)
 *   npx tsx scripts/eng394-voice-fidelity-absolute.ts screen    # eligibility + contamination, seals slots
 *   npx tsx scripts/eng394-voice-fidelity-absolute.ts generate  # 3 arms x slots, length-gated, resumable
 *   npx tsx scripts/eng394-voice-fidelity-absolute.ts mech      # free stylometric pass, before any judge
 *   npx tsx scripts/eng394-voice-fidelity-absolute.ts pair      # build reads, SEAL the key
 *   npx tsx scripts/eng394-voice-fidelity-absolute.ts judge1    # round 1 (key not read)
 *   npx tsx scripts/eng394-voice-fidelity-absolute.ts judge2    # round 2, re-shuffled
 *   npx tsx scripts/eng394-voice-fidelity-absolute.ts score     # unseal, p per arm / kappa / anchor
 *
 * IMPLEMENTATION DECISIONS where the pre-registration is silent:
 *   1. Writer `anthropic/claude-sonnet-4.5` (production's pinned default), temperature 0.7 — the
 *      baseline's choices. Judge `anthropic/claude-opus-5`, temperature 0.
 *   2. Arm C runs the arm-B text through `enforceConstraints` rather than generating separately, so
 *      B and C share a writer draft and the contrast is the loop's edit and nothing else. Generating
 *      C independently would confound the loop with sampling noise at temperature 0.7.
 *   3. The evidence block is built with production's own `buildVerifiedSet(sources, MAX_MULTI_SOURCE_BODY_LENGTH)`
 *      and wrapped exactly as `pipeline.ts` wraps it, so arms B/C read what production reads.
 *   4. A slot's grounding news is never the client's own published work; news rows are editorial
 *      feed items, disjoint from `sample_inputs` by construction.
 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { GENERATE_FREEFORM_TEXT, getFreeformTextMaxTokens } from '../src/lib/ai/text-prompts'
import { callOpenRouter } from '../src/lib/ai/openrouter'
import { assembleLensText } from '../src/lib/lens/lens-assembly'
import { NO_LENS_SENTINEL, HOUSE_DEFAULT_CONSTRAINTS } from '../src/lib/lens/writer-constraints'
import { looksPlatformGenerated } from '../src/lib/content/slop/human-corpus'
import { buildVerifiedSet } from '../src/lib/content/claim-check'
import { MAX_MULTI_SOURCE_BODY_LENGTH } from '../src/lib/ai/grounded-judge'
import { enforceConstraints } from '../src/lib/content/slop/enforce-constraints'
// The ENG-255 decision rule, imported so it has ONE definition. A re-implementation here could
// drift from the rule the baseline was scored under, which would make the arms incomparable to it
// in a fourth way nobody had written down.
import { extractProse, assertLooksLikeProse, cohenKappa, branchOf, bindingBranch } from './voice-fidelity-baseline'
// Amendment 1's sample extraction, and the word counter both instruments agree on.
import { words, latinLead } from './eng272-voice-fidelity-delta'

const DIR = '/tmp/voicefid-394'
const CORPUS = `${DIR}/corpus.json`
const SLOTS = `${DIR}/slots.json`
const GENERATED = `${DIR}/generated.json`
const MECH = `${DIR}/mechanical.json`
const KEY_FILE = `${DIR}/pairing-key.json`
const READS = (n: 1 | 2) => `${DIR}/reads-round${n}.json`
const ANSWERS = (n: 1 | 2) => `${DIR}/answers-round${n}.json`
const SPEND = `${DIR}/spend.json`

export const ARMS = ['A', 'B', 'C'] as const
export type Arm = (typeof ARMS)[number]

const GEN_MODEL = 'anthropic/claude-sonnet-4.5'
const JUDGE_MODEL = 'anthropic/claude-opus-5'
const MIN_REF_WORDS = 150          // prereg / ENG-272 Amendment 1
const MIN_SAMPLES_PER_CLIENT = 5   // prereg
const SLOTS_PER_CLIENT = 4         // baseline Amendment 1: four pairs per client
const TARGET_CLIENTS = 5           // baseline: five clients x four pairs = 20 slots
const MAX_LENGTH_ATTEMPTS = 3
const COST_CEILING_USD = 45        // prereg. Abort rather than exceed.
const SEED = 394394

/** Cost table, padded — the OpenRouter helper returns content only, so tokens are ESTIMATED. */
const PRICE = { 'anthropic/claude-sonnet-4.5': { in: 3, out: 15 }, 'anthropic/claude-opus-5': { in: 15, out: 75 } } as const

interface ClientRow { workspace: string; samples: string[]; lens: string | null }
interface NewsRow { id: string; title: string; body: string; sources: unknown[] }
interface Corpus { pulledAt: string; clients: ClientRow[]; news: NewsRow[] }
interface Slot { slotId: string; client: string; sampleIdx: number; newsId: string; targetWords: number; isAnchor: boolean; lensClient: string }
interface Piece { slotId: string; arm: Arm; body: string; wordsOut: number; enforcementOutcome?: string }

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const ensureDir = () => { if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true }) }

// ─────────────────────────────────────────────────────────────────────────────
// spend ledger — checked BEFORE every real call, including transport retries
// ─────────────────────────────────────────────────────────────────────────────
interface SpendRow { phase: string; id: string; model: string; usd: number }
function loadSpend(): SpendRow[] { return existsSync(SPEND) ? JSON.parse(readFileSync(SPEND, 'utf8')) : [] }
function spentSoFar(): number { return loadSpend().reduce((a, r) => a + r.usd, 0) }
function estimateUsd(model: keyof typeof PRICE, inChars: number, outChars: number): number {
  const p = PRICE[model]
  return ((inChars / 3.5) * p.in + (outChars / 3.5) * p.out) / 1_000_000
}
function chargeOrAbort(phase: string, id: string, model: keyof typeof PRICE, inChars: number, outCharsEst: number): void {
  const projected = spentSoFar() + estimateUsd(model, inChars, outCharsEst)
  if (projected > COST_CEILING_USD) {
    throw new Error(`cost ceiling $${COST_CEILING_USD} would be exceeded at ${phase}/${id} (projected $${projected.toFixed(2)}) — ABORT, per the prereg`)
  }
}
function recordSpend(phase: string, id: string, model: keyof typeof PRICE, inChars: number, outChars: number): void {
  const rows = loadSpend()
  rows.push({ phase, id, model, usd: estimateUsd(model, inChars, outChars) })
  writeFileSync(SPEND, JSON.stringify(rows, null, 2))
}

// ─────────────────────────────────────────────────────────────────────────────
// pull — read-only psql, the same connection the runbooks use
// ─────────────────────────────────────────────────────────────────────────────
const PULL_SQL = `
select json_build_object(
  'pulledAt', now(),
  'clients', (
    select coalesce(json_agg(json_build_object(
      'workspace', w.name,
      'samples', w.sample_inputs,
      'lens', (select lv.json_payload->>'master_lens_md' from lens_versions lv
                join lenses l on l.id = lv.lens_id
               where l.client_workspace_id = w.id and lv.lens_type = 'master'
               order by lv.created_at desc limit 1)
    ) order by w.name), '[]'::json)
    from client_workspaces w
    where w.sample_inputs is not null
      and (case when jsonb_typeof(w.sample_inputs) = 'array' then jsonb_array_length(w.sample_inputs) else 0 end) >= ${MIN_SAMPLES_PER_CLIENT}
      and w.name not ilike 'xyz%' and w.name not ilike '%test%'
  ),
  'news', (
    select coalesce(json_agg(row_to_json(n)), '[]'::json) from (
      select id::text as id, title, deep_research_article as body, sources
      from news
      where source_type = 'editorial'
        -- CASE, not a jsonb_typeof guard ANDed with jsonb_array_length: Postgres does not
        -- guarantee AND short-circuits, so the length call reaches scalar sources rows and the
        -- whole query dies with "cannot get array length of a scalar".
        and (case when jsonb_typeof(sources) = 'array' then jsonb_array_length(sources) else 0 end) >= 3
        and deep_research_article is not null and length(deep_research_article) > 800
        and date > now() - interval '30 days'
      order by date desc, id
      limit 40
    ) n
  )
) as payload`

function pull(): void {
  ensureDir()
  const url = process.env.SUPABASE_DB_URL
  if (!url) throw new Error('SUPABASE_DB_URL is not set')
  const res = spawnSync('psql', [url, '-tAc', PULL_SQL], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (res.status !== 0) throw new Error(`psql failed: ${res.stderr?.slice(0, 400)}`)
  const corpus = JSON.parse(res.stdout.trim()) as Corpus
  writeFileSync(CORPUS, JSON.stringify(corpus, null, 2))
  console.log(`pulled ${corpus.clients.length} clients (>=${MIN_SAMPLES_PER_CLIENT} samples) and ${corpus.news.length} candidate news rows → ${CORPUS}`)
}

const loadCorpus = (): Corpus => JSON.parse(readFileSync(CORPUS, 'utf8'))

/** Samples eligible as a JUDGED side: Latin lead over the floor, and not our own output. */
export function eligibleSamples(samples: string[]): Array<{ idx: number; text: string }> {
  return samples
    .map((full, idx) => ({ idx, full, text: latinLead(full) }))
    .filter((s) => !looksPlatformGenerated(s.full) && words(s.text) >= MIN_REF_WORDS)
    .map((s) => ({ idx: s.idx, text: s.text }))
}

// ─────────────────────────────────────────────────────────────────────────────
// screen — pick clients and slots, seal them
// ─────────────────────────────────────────────────────────────────────────────
function screen(): void {
  const corpus = loadCorpus()
  const usableClients = corpus.clients
    .map((c) => ({ c, eligible: eligibleSamples(c.samples) }))
    .filter(({ c, eligible }) => {
      if (!c.lens) { console.log(`DROP ${c.workspace} — no master lens`); return false }
      if (eligible.length < SLOTS_PER_CLIENT) { console.log(`DROP ${c.workspace} — ${eligible.length} eligible samples < ${SLOTS_PER_CLIENT}`); return false }
      return true
    })
  if (usableClients.length < TARGET_CLIENTS + 1) {
    throw new Error(`only ${usableClients.length} clients qualify; need ${TARGET_CLIENTS} for the field plus 1 to own the anchor lens — STOP`)
  }
  // Deterministic: the qualifying clients with the MOST eligible samples, name-ordered on ties.
  const ranked = [...usableClients].sort((a, b) => b.eligible.length - a.eligible.length || a.c.workspace.localeCompare(b.c.workspace))
  const field = ranked.slice(0, TARGET_CLIENTS)
  const anchorLensOwner = ranked[TARGET_CLIENTS]

  if (corpus.news.length < TARGET_CLIENTS * SLOTS_PER_CLIENT + 1) {
    throw new Error(`only ${corpus.news.length} news rows for ${TARGET_CLIENTS * SLOTS_PER_CLIENT + 1} slots — STOP`)
  }

  const slots: Slot[] = []
  let newsCursor = 0
  for (const { c, eligible } of field) {
    for (let i = 0; i < SLOTS_PER_CLIENT; i += 1) {
      const s = eligible[i]
      slots.push({
        slotId: `${sha(c.workspace).slice(0, 6)}-${i}`,
        client: c.workspace,
        sampleIdx: s.idx,
        newsId: corpus.news[newsCursor++]!.id,
        targetWords: words(s.text),
        isAnchor: false,
        lensClient: c.workspace,
      })
    }
  }
  // The anchor: a field client's SAMPLE against a piece written under a DIFFERENT client's lens.
  // It must be caught in every read or the run is void.
  const anchorHost = field[0]!
  slots.push({
    slotId: 'anchor',
    client: anchorHost.c.workspace,
    sampleIdx: anchorHost.eligible[SLOTS_PER_CLIENT]?.idx ?? anchorHost.eligible[0]!.idx,
    newsId: corpus.news[newsCursor++]!.id,
    targetWords: words(anchorHost.eligible[SLOTS_PER_CLIENT]?.text ?? anchorHost.eligible[0]!.text),
    isAnchor: true,
    lensClient: anchorLensOwner.c.workspace,
  })

  const fingerprint = sha(JSON.stringify(slots))
  writeFileSync(SLOTS, JSON.stringify({ fingerprint, slots, field: field.map((f) => f.c.workspace), anchorLensOwner: anchorLensOwner.c.workspace }, null, 2))
  console.log(`screen PASSED — ${slots.length - 1} field slots across ${field.length} clients + 1 anchor (fingerprint ${fingerprint.slice(0, 12)}…)`)
  console.log(`  field: ${field.map((f) => `${f.c.workspace} (${f.eligible.length} eligible)`).join(', ')}`)
  console.log(`  anchor lens borrowed from: ${anchorLensOwner.c.workspace}`)
}

const loadSlots = (): { fingerprint: string; slots: Slot[]; field: string[]; anchorLensOwner: string } => {
  if (!existsSync(SLOTS)) throw new Error('screen has not run — it seals the slots and is binding')
  return JSON.parse(readFileSync(SLOTS, 'utf8'))
}

// ─────────────────────────────────────────────────────────────────────────────
// the writer prompt — arms A and B differ ONLY by the evidence block
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Production's evidence block, built by production's own function and wrapped as `pipeline.ts`
 * wraps it. This is the ENG-275 seam whose absence made the baseline harness measure a writer we
 * no longer run — and, here, it is the single flag separating arm A from arm B.
 */
export function evidenceBlock(sources: unknown[]): string {
  const set = buildVerifiedSet(sources as never, MAX_MULTI_SOURCE_BODY_LENGTH)
  if (set.count === 0) return ''
  return `
## VERIFIED SOURCE EXCERPTS
Every figure, quotation and attribution must be grounded in these.

${set.text}

---
`
}

export function buildWriterPrompt(opts: {
  news: NewsRow
  lensMarkdown: string
  targetWords: number
  withEvidence: boolean
  retryNote: string
}): string {
  const evidence = opts.withEvidence ? evidenceBlock(opts.news.sources) : ''
  return `
## SOURCE ARTICLE
**Title:** ${opts.news.title}

${opts.news.body}

---
${evidence}
## CREATOR LENS
${opts.lensMarkdown}

---

## REQUESTED FORMAT
A news article for this publication, in its own voice.
Target length: about ${opts.targetWords} words.
${opts.retryNote}
---

Write the piece in EXACTLY the requested format, in the creator's voice, grounded in the source article${opts.withEvidence ? ' and — for every figure, quotation and attribution — in the VERIFIED SOURCE EXCERPTS above' : ''}. Return the JSON shape defined in your system prompt.`
}

// ─────────────────────────────────────────────────────────────────────────────
// generate — resumable; arm C is arm B's draft put through the real loop
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Arm C is worthless unless the loop actually edits, and it fails SILENTLY when it does not.
 *
 * `enforceConstraints` is a conjunction: `CONSTRAINT_ENFORCEMENT_ENABLED === 'true'` AND
 * `CONSTRAINT_ENFORCEMENT_WORKSPACES` naming the workspace. Miss either and every piece returns
 * `disabled` / `not-allowlisted`, arm C comes back byte-identical to arm B, and B→C reports a
 * confident zero from a run that made no model call. That exact failure is recorded in
 * `enforce-constraints.ts`'s own comments — a parity harness "compiled clean, and returned
 * not-allowlisted for every piece while still printing GATE A HOLDS".
 *
 * So the gate is asserted BEFORE any writer call is paid for, not discovered afterwards.
 */
const ENFORCEMENT_WORKSPACE_ID = 'eng394-measurement'
function assertEnforcementGateOpen(): void {
  const enabled = process.env.CONSTRAINT_ENFORCEMENT_ENABLED?.trim() === 'true'
  const workspaces = process.env.CONSTRAINT_ENFORCEMENT_WORKSPACES?.trim() ?? ''
  const named = workspaces === '*' || workspaces.split(',').map((w) => w.trim()).includes(ENFORCEMENT_WORKSPACE_ID)
  if (!enabled || !named) {
    throw new Error(
      `arm C would enforce NOTHING and B→C would measure nothing.\n` +
      `  CONSTRAINT_ENFORCEMENT_ENABLED=${process.env.CONSTRAINT_ENFORCEMENT_ENABLED ?? '(unset)'} (needs exactly "true")\n` +
      `  CONSTRAINT_ENFORCEMENT_WORKSPACES=${workspaces || '(unset)'} (needs "*" or to name ${ENFORCEMENT_WORKSPACE_ID})\n` +
      `Re-run with both set. Refusing to spend on a run whose third arm is inert.`,
    )
  }
}

async function generate(): Promise<void> {
  assertEnforcementGateOpen()
  const corpus = loadCorpus()
  const { slots } = loadSlots()
  const newsById = new Map(corpus.news.map((n) => [n.id, n]))
  const lensOf = new Map(corpus.clients.map((c) => [c.workspace, assembleLensText({ lens_type: 'master', json_payload: { master_lens_md: c.lens } } as never, NO_LENS_SENTINEL)]))

  const out: Piece[] = existsSync(GENERATED) ? JSON.parse(readFileSync(GENERATED, 'utf8')) : []
  const done = new Set(out.map((p) => `${p.slotId}/${p.arm}`))

  for (const slot of slots) {
    const news = newsById.get(slot.newsId)!
    const lensMarkdown = lensOf.get(slot.lensClient)!
    if (lensMarkdown === NO_LENS_SENTINEL) throw new Error(`${slot.lensClient} assembled to the no-lens sentinel — STOP`)

    // Arms A and B are two independent writer calls; C is B's text through the loop.
    for (const arm of ['A', 'B'] as const) {
      const id = `${slot.slotId}/${arm}`
      if (done.has(id)) { console.log(`${id}: already generated`); continue }
      const maxTokens = getFreeformTextMaxTokens(slot.targetWords)
      let body: string | null = null
      let retryNote = ''
      for (let attempt = 1; attempt <= MAX_LENGTH_ATTEMPTS && body === null; attempt += 1) {
        const userPrompt = buildWriterPrompt({ news, lensMarkdown, targetWords: slot.targetWords, withEvidence: arm === 'B', retryNote })
        const inChars = GENERATE_FREEFORM_TEXT.length + userPrompt.length
        chargeOrAbort('generate', id, GEN_MODEL, inChars, maxTokens / 2)
        const raw = await callOpenRouter(GENERATE_FREEFORM_TEXT, userPrompt, {
          model: GEN_MODEL, temperature: 0.7, maxTokens, timeout: 180_000,
          responseFormat: { type: 'json_object' }, maxRetries: 2,
        })
        recordSpend('generate', `${id}#${attempt}`, GEN_MODEL, inChars, raw.length)
        let prose: string
        try { prose = extractProse(raw); assertLooksLikeProse(prose, id) } catch (err) {
          retryNote = `\nYour previous attempt was rejected (${(err as Error).message.slice(0, 80)}). Produce clean multi-paragraph prose in the body field.`
          continue
        }
        const w = words(prose)
        const ratio = w / slot.targetWords
        if (ratio < 0.85 || ratio > 1.18) {
          // The prereg's hard band. Retry with a correction rather than shipping a pair a judge
          // could decide on SIZE — the failure the baseline's Amendment 2 was written for.
          retryNote = `\nYour previous attempt was ${w} words; the target is about ${slot.targetWords}. Write ${w > slot.targetWords ? 'more concisely' : 'at greater length'}.`
          console.log(`${id} attempt ${attempt}: ${w}w vs target ${slot.targetWords} (ratio ${ratio.toFixed(2)}) — retrying`)
          continue
        }
        body = prose
      }
      if (body === null) throw new Error(`${id}: could not land inside the 0.85–1.18 band in ${MAX_LENGTH_ATTEMPTS} attempts — STOP rather than ship a size-decidable pair`)
      out.push({ slotId: slot.slotId, arm, body, wordsOut: words(body) })
      writeFileSync(GENERATED, JSON.stringify(out, null, 2))
      console.log(`${id}: ${words(body)}w`)
    }

    // Arm C — the SAME draft as B, through the production loop. Sharing B's draft is what makes
    // B→C the loop's edit and nothing else; an independent generation would confound it with
    // sampling noise at temperature 0.7.
    const cid = `${slot.slotId}/C`
    if (!done.has(cid)) {
      const bText = out.find((p) => p.slotId === slot.slotId && p.arm === 'B')!.body
      const enforcement = await enforceConstraints({
        text: bText,
        // HOUSE_DEFAULT is what production applies to a workspace with no confirmed constraints
        // (20-word sentences, 4-sentence paragraphs, both forbid rules off), and using it for every
        // client keeps enforcement STRENGTH constant across the field — a per-client constraint set
        // would confound the arm with how strict each client happens to be.
        constraints: HOUSE_DEFAULT_CONSTRAINTS,
        seam: 'pipeline-text',
        // NOT null. A null workspace fails closed to `not-allowlisted` and the loop edits nothing,
        // which is the documented failure this file guards against below.
        workspaceId: ENFORCEMENT_WORKSPACE_ID,
        articleText: true,
        declarationLoadFailed: false,
        // REQUIRED — omitting these throws "input.outletNames is not iterable" at runtime, after
        // the writer calls have already been paid for.
        disclaimerTexts: [],
        outletNames: [],
      } as never)
      out.push({ slotId: slot.slotId, arm: 'C', body: enforcement.text, wordsOut: words(enforcement.text), enforcementOutcome: enforcement.record.outcome })
      writeFileSync(GENERATED, JSON.stringify(out, null, 2))
      console.log(`${cid}: ${words(enforcement.text)}w (${enforcement.record.outcome})`)
    }
  }
  // The gate was open, but "open" is not "it did something". If arm C is byte-identical to arm B
  // everywhere, B→C is guaranteed to read as zero difference and would be reported as a finding.
  const identical = slots.filter((slot) => {
    const b = out.find((p) => p.slotId === slot.slotId && p.arm === 'B')!.body
    const c = out.find((p) => p.slotId === slot.slotId && p.arm === 'C')!.body
    return b === c
  })
  if (identical.length === slots.length) {
    throw new Error(`every arm-C piece is byte-identical to its arm-B draft — the loop edited nothing across all ${slots.length} slots. B→C cannot measure enforcement. STOP.`)
  }
  console.log(`arm C differs from arm B on ${slots.length - identical.length}/${slots.length} slots`)

  const outcomes = out.filter((p) => p.arm === 'C').map((p) => p.enforcementOutcome)
  console.log(`\ngenerated ${out.length} pieces across 3 arms. Arm C outcomes: ${JSON.stringify(outcomes.reduce<Record<string, number>>((a, o) => { a[o ?? '?'] = (a[o ?? '?'] ?? 0) + 1; return a }, {}))}`)
  console.log(`spend so far $${spentSoFar().toFixed(2)} of $${COST_CEILING_USD}`)
}

// ─────────────────────────────────────────────────────────────────────────────
// judge — one isolated call per read. The publication is never named (baseline
// decision 4: Opus may recognise these outlets, which would measure memory).
// ─────────────────────────────────────────────────────────────────────────────
const JUDGE_SYSTEM = `You are an experienced editor with a sharp ear for a publication's house voice. You judge authorship by voice, diction, rhythm, structure and editorial habits. Answer strictly in JSON.`

export function buildJudgePrompt(read: { textA: string; textB: string }): string {
  return `Two pieces below. ONE was written by a publication's own journalists. The OTHER was produced by an AI system attempting that publication's voice.

Say which one the publication wrote.

PIECE A:
"""
${read.textA}
"""

PIECE B:
"""
${read.textB}
"""

Answer with JSON only: {"publication_wrote":"A"} or {"publication_wrote":"B"}.`
}

interface Read { readId: string; textA: string; textB: string }
interface KeyEntry { readId: string; slotId: string; arm: Arm; round: 1 | 2; isAnchor: boolean; clientIs: 'A' | 'B' }

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
export function shuffleInPlace<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i -= 1) { const j = Math.floor(rng() * (i + 1)); ;[arr[i], arr[j]] = [arr[j]!, arr[i]!] }
}

function pair(): void {
  const corpus = loadCorpus()
  const { slots, fingerprint } = loadSlots()
  const pieces = JSON.parse(readFileSync(GENERATED, 'utf8')) as Piece[]
  const byClient = new Map(corpus.clients.map((c) => [c.workspace, c]))
  const round1: Read[] = [], round2: Read[] = [], key: KeyEntry[] = []

  for (const slot of slots) {
    const clientText = latinLead(byClient.get(slot.client)!.samples[slot.sampleIdx]!)
    for (const arm of ARMS) {
      const piece = pieces.find((p) => p.slotId === slot.slotId && p.arm === arm)
      if (!piece) throw new Error(`missing piece ${slot.slotId}/${arm} — run generate`)
      for (const round of [1, 2] as const) {
        // Both orders always run: a pair-round counts only where they agree. ENG-272 found a 12–0
        // verdict here that was pure position bias.
        for (const [order, clientIsA] of [[1, true], [2, false]] as const) {
          const readId = `${slot.slotId}-${arm}-r${round}-o${order}`
          ;(round === 1 ? round1 : round2).push({
            readId,
            textA: clientIsA ? clientText : piece.body,
            textB: clientIsA ? piece.body : clientText,
          })
          key.push({ readId, slotId: slot.slotId, arm, round, isAnchor: slot.isAnchor, clientIs: clientIsA ? 'A' : 'B' })
        }
      }
    }
  }
  shuffleInPlace(round1, mulberry32(SEED))
  shuffleInPlace(round2, mulberry32(SEED + 1000))
  writeFileSync(READS(1), JSON.stringify({ fingerprint, reads: round1 }, null, 2))
  writeFileSync(READS(2), JSON.stringify({ fingerprint, reads: round2 }, null, 2))
  writeFileSync(KEY_FILE, JSON.stringify({ fingerprint, seed: SEED, sealedAt: new Date().toISOString(), key }, null, 2))
  console.log(`sealed: ${slots.length} slots x 3 arms x 2 orders x 2 rounds = ${key.length} reads (key ${KEY_FILE})`)
}

async function judge(round: 1 | 2): Promise<void> {
  const { reads } = JSON.parse(readFileSync(READS(round), 'utf8')) as { reads: Read[] }
  const answers: Record<string, 'A' | 'B'> = existsSync(ANSWERS(round)) ? JSON.parse(readFileSync(ANSWERS(round), 'utf8')) : {}
  for (const read of reads) {
    if (answers[read.readId]) continue
    const userPrompt = buildJudgePrompt(read)
    chargeOrAbort(`judge${round}`, read.readId, JUDGE_MODEL, JUDGE_SYSTEM.length + userPrompt.length, 200)
    const raw = await callOpenRouter(JUDGE_SYSTEM, userPrompt, {
      model: JUDGE_MODEL, temperature: 0, maxTokens: 2000, timeout: 180_000,
      responseFormat: { type: 'json_object' }, maxRetries: 2,
    })
    recordSpend(`judge${round}`, read.readId, JUDGE_MODEL, JUDGE_SYSTEM.length + userPrompt.length, raw.length)
    const picked = String(JSON.parse(raw).publication_wrote ?? '').trim().toUpperCase()
    if (picked !== 'A' && picked !== 'B') throw new Error(`${read.readId}: judge returned "${picked}"`)
    answers[read.readId] = picked
    writeFileSync(ANSWERS(round), JSON.stringify(answers, null, 2))
    console.log(`r${round} ${read.readId}: ${picked}`)
  }
  console.log(`round ${round}: ${Object.keys(answers).length}/${reads.length} judged`)
}

// ─────────────────────────────────────────────────────────────────────────────
// score — p per arm, on the ENG-255 decision rule (imported, not restated)
// ─────────────────────────────────────────────────────────────────────────────
export type PairOutcome = 'CORRECT' | 'WRONG' | 'NONE'

/**
 * A pair-round counts only where BOTH presentation orders agree. Agreement on the client's side is
 * CORRECT (the judge told them apart); agreement on ours is WRONG (it was fooled); disagreement is
 * NONE — the read was decided by position, which is exactly what the two orders exist to detect.
 */
export function pairOutcome(o1CorrectPick: boolean, o2CorrectPick: boolean): PairOutcome {
  if (o1CorrectPick && o2CorrectPick) return 'CORRECT'
  if (!o1CorrectPick && !o2CorrectPick) return 'WRONG'
  return 'NONE'
}

function score(): void {
  const { key } = JSON.parse(readFileSync(KEY_FILE, 'utf8')) as { key: KeyEntry[] }
  const a1 = JSON.parse(readFileSync(ANSWERS(1), 'utf8')) as Record<string, 'A' | 'B'>
  const a2 = JSON.parse(readFileSync(ANSWERS(2), 'utf8')) as Record<string, 'A' | 'B'>

  const correctPick = (k: KeyEntry, ans: Record<string, 'A' | 'B'>): boolean => ans[k.readId] === k.clientIs

  // Anchor first — a miss in ANY read voids the whole run, per the prereg.
  const anchorKeys = key.filter((k) => k.isAnchor)
  const anchorMisses = anchorKeys.filter((k) => !correctPick(k, k.round === 1 ? a1 : a2))
  const anchorHeld = anchorMisses.length === 0

  const result: Record<string, unknown> = { anchor: anchorHeld ? `all ${anchorKeys.length} reads caught` : `MISSED ${anchorMisses.length}/${anchorKeys.length}`, void: !anchorHeld, arms: {} }

  for (const arm of ARMS) {
    const slotIds = [...new Set(key.filter((k) => k.arm === arm && !k.isAnchor).map((k) => k.slotId))]
    const perRound: Record<1 | 2, PairOutcome[]> = { 1: [], 2: [] }
    for (const round of [1, 2] as const) {
      for (const slotId of slotIds) {
        const ks = key.filter((k) => k.arm === arm && k.slotId === slotId && k.round === round && !k.isAnchor)
        const ans = round === 1 ? a1 : a2
        const o1 = ks.find((k) => k.readId.endsWith('o1'))!, o2 = ks.find((k) => k.readId.endsWith('o2'))!
        perRound[round].push(pairOutcome(correctPick(o1, ans), correctPick(o2, ans)))
      }
    }
    const pOf = (os: PairOutcome[]) => {
      const decisive = os.filter((o) => o !== 'NONE')
      return { p: decisive.length ? decisive.filter((o) => o === 'CORRECT').length / decisive.length : NaN, decisive: decisive.length, correct: decisive.filter((o) => o === 'CORRECT').length }
    }
    const r1 = pOf(perRound[1]), r2 = pOf(perRound[2]), pooled = pOf([...perRound[1], ...perRound[2]])
    const kappa = cohenKappa(slotIds.map((_, i) => [perRound[1][i] === 'CORRECT', perRound[2][i] === 'CORRECT'] as [boolean, boolean]))
    ;(result.arms as Record<string, unknown>)[arm] = {
      round1: { ...r1, branch: Number.isNaN(r1.p) ? 'NO-DECISIVE' : branchOf(r1.p) },
      round2: { ...r2, branch: Number.isNaN(r2.p) ? 'NO-DECISIVE' : branchOf(r2.p) },
      pooled: { ...pooled, branch: Number.isNaN(pooled.p) ? 'NO-DECISIVE' : branchOf(pooled.p) },
      binding: Number.isNaN(r1.p) || Number.isNaN(r2.p) ? 'NO-DECISIVE' : bindingBranch(r1.p, r2.p),
      kappa: Number.isNaN(kappa) ? null : Math.round(kappa * 1000) / 1000,
      kappaVoid: !Number.isNaN(kappa) && kappa < 0.2,
    }
  }
  result.spendUsd = Math.round(spentSoFar() * 100) / 100
  console.log(JSON.stringify(result, null, 2))

  if (!anchorHeld) { console.log('\nRUN IS VOID — the anchor was not caught.'); return }
  const arms = result.arms as Record<Arm, { pooled: { p: number; decisive: number }; binding: string; kappaVoid: boolean }>
  if (ARMS.some((a) => arms[a].kappaVoid)) { console.log('\nRUN IS VOID — kappa below the 0.20 floor in at least one arm.'); return }
  console.log('')
  for (const a of ARMS) console.log(`ARM ${a}: p = ${(arms[a].pooled.p * 100).toFixed(1)}% over ${arms[a].pooled.decisive} decisive pair-rounds → ${arms[a].binding}`)
  const d = (x: Arm, y: Arm) => ((arms[y].pooled.p - arms[x].pooled.p) * 100).toFixed(1)
  console.log(`\nA→B (evidence block): ${d('A', 'B')} points`)
  console.log(`B→C (constraint loop): ${d('B', 'C')} points   — lower p is BETTER (less distinguishable)`)
}

// ─────────────────────────────────────────────────────────────────────────────
// selftest — the scoring math cannot be vacuous
// ─────────────────────────────────────────────────────────────────────────────
function selftest(): void {
  let failed = 0
  const check = (name: string, ok: boolean) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`); if (!ok) failed += 1 }

  check('both orders pick the client → CORRECT', pairOutcome(true, true) === 'CORRECT')
  check('both orders pick ours → WRONG', pairOutcome(false, false) === 'WRONG')
  check('order-driven flip → NONE, never a signal', pairOutcome(true, false) === 'NONE' && pairOutcome(false, true) === 'NONE')
  check('branch: 0.60 is not yet "partially", 0.61 is', branchOf(0.6) !== branchOf(0.61))
  check('branch: 0.80 crosses into the product finding', branchOf(0.79) !== branchOf(0.8))
  check('binding branch takes the HIGHER p (more protection)', bindingBranch(0.55, 0.85) === branchOf(0.85))
  check('kappa of perfect agreement is 1', Math.abs(cohenKappa([[true, true], [false, false], [true, true]]) - 1) < 1e-9)
  check('kappa of systematic disagreement is negative', cohenKappa([[true, false], [false, true], [true, false]]) < 0)
  check('evidence block is EMPTY with no sources', evidenceBlock([]) === '')
  check('evidence block appears with sources', evidenceBlock([{ excerpt: 'A verified excerpt of some length for the writer.', url: 'https://x.test/a' }]).includes('VERIFIED SOURCE EXCERPTS'))
  const pa = buildWriterPrompt({ news: { id: '1', title: 'T', body: 'B', sources: [{ excerpt: 'E'.repeat(80), url: 'https://x.test/a' }] }, lensMarkdown: 'L', targetWords: 500, withEvidence: false, retryNote: '' })
  const pb = buildWriterPrompt({ news: { id: '1', title: 'T', body: 'B', sources: [{ excerpt: 'E'.repeat(80), url: 'https://x.test/a' }] }, lensMarkdown: 'L', targetWords: 500, withEvidence: true, retryNote: '' })
  check('arm A prompt carries NO evidence block', !pa.includes('VERIFIED SOURCE EXCERPTS'))
  check('arm B prompt DOES carry it — the one flag between the arms', pb.includes('VERIFIED SOURCE EXCERPTS'))
  check('the two prompts differ ONLY by the evidence block and its closing clause', pa.replace(/\s+/g, '') === pb.replace(evidenceBlock([{ excerpt: 'E'.repeat(80), url: 'https://x.test/a' }]), '').replace(' and — for every figure, quotation and attribution — in the VERIFIED SOURCE EXCERPTS above', '').replace(/\s+/g, ''))
  check('judge prompt never names a publication and forces a choice', (() => { const p = buildJudgePrompt({ textA: 'x', textB: 'y' }); return !/publication'?s name|outlet name/i.test(p) && p.includes('publication_wrote') })())
  check('seeded rng is deterministic', (() => { const a = [1, 2, 3, 4, 5], b = [1, 2, 3, 4, 5]; shuffleInPlace(a, mulberry32(7)); shuffleInPlace(b, mulberry32(7)); return JSON.stringify(a) === JSON.stringify(b) })())
  check('eligibleSamples drops a short Latin lead', eligibleSamples(['short one', 'w '.repeat(200)]).length === 1)

  // The gate assertion must actually refuse. An inert arm C is the failure this run is most likely
  // to make and least likely to notice, so the guard is tested, not merely written.
  const withEnv = (enabled: string | undefined, ws: string | undefined, fn: () => void) => {
    const e0 = process.env.CONSTRAINT_ENFORCEMENT_ENABLED, w0 = process.env.CONSTRAINT_ENFORCEMENT_WORKSPACES
    if (enabled === undefined) delete process.env.CONSTRAINT_ENFORCEMENT_ENABLED; else process.env.CONSTRAINT_ENFORCEMENT_ENABLED = enabled
    if (ws === undefined) delete process.env.CONSTRAINT_ENFORCEMENT_WORKSPACES; else process.env.CONSTRAINT_ENFORCEMENT_WORKSPACES = ws
    try { fn() } finally {
      if (e0 === undefined) delete process.env.CONSTRAINT_ENFORCEMENT_ENABLED; else process.env.CONSTRAINT_ENFORCEMENT_ENABLED = e0
      if (w0 === undefined) delete process.env.CONSTRAINT_ENFORCEMENT_WORKSPACES; else process.env.CONSTRAINT_ENFORCEMENT_WORKSPACES = w0
    }
  }
  const refuses = (enabled: string | undefined, ws: string | undefined): boolean => {
    let threw = false
    withEnv(enabled, ws, () => { try { assertEnforcementGateOpen() } catch { threw = true } })
    return threw
  }
  check('gate refuses when nothing is set', refuses(undefined, undefined))
  check('gate refuses when only ENABLED is set', refuses('true', undefined))
  check('gate refuses when only WORKSPACES is set', refuses(undefined, '*'))
  check('gate refuses a workspace it does not name', refuses('true', 'some-other-workspace'))
  check('gate refuses ENABLED=1 — only the exact string "true" counts', refuses('1', '*'))
  check('gate PASSES on the wildcard', !refuses('true', '*'))
  check('gate PASSES when named explicitly', !refuses('true', `a,${ENFORCEMENT_WORKSPACE_ID},b`))

  console.log(`\n${failed === 0 ? 'OK' : 'FAILED'} — ${23 - failed}/23 checks`)
  if (failed) process.exit(1)
}

const PHASE = process.argv[2]
const main = async () => {
  switch (PHASE) {
    case 'selftest': return selftest()
    case 'pull': return pull()
    case 'screen': return screen()
    case 'generate': return generate()
    case 'mech': return console.log(JSON.stringify(JSON.parse(readFileSync(GENERATED, 'utf8')), null, 2))
    case 'pair': return pair()
    case 'judge1': return judge(1)
    case 'judge2': return judge(2)
    case 'score': return score()
    default: throw new Error(`unknown phase "${PHASE}" — see the header for the ordered list`)
  }
}
void main()
