/**
 * ENG-255 (U11) — the voice-fidelity baseline RUN.
 *
 * Pre-registration: `docs/analysis/2026-08-07-voice-fidelity-baseline-prereg.md` (BINDING — the
 * decision rule, both amendments and both void conditions live there, not here).
 * Runbook:          `docs/analysis/2026-08-07-voice-fidelity-RUNBOOK.md`.
 * Result:           `docs/analysis/2026-08-07-voice-fidelity-baseline.md`.
 *
 * Forced-choice discrimination: the judge sees two pieces for the same client — one client-written
 * sample, one generated through the production free-form writer prompt — shuffled, and says which
 * one the publication wrote. 5 clients × 4 pairs = 20 pairs, chance = 50%, plus one planted anchor
 * pair (generated under a DIFFERENT client's lens) that the judge must catch or the run is VOID.
 *
 * All data files live OUTSIDE the repo in /tmp/voicefid — they are real client writing and are
 * never committed. The pairing key is sealed to its own file at the `pair` phase and no judge
 * phase reads it; it is only opened by `score`, after BOTH rounds are collected.
 *
 * Phases, in the runbook's order:
 *
 *   npx tsx scripts/voice-fidelity-baseline.ts selftest   # scoring-math non-vacuity gate, no env
 *   npx tsx scripts/voice-fidelity-baseline.ts screen     # contamination screen (0 model calls)
 *   npx tsx scripts/voice-fidelity-baseline.ts generate   # 20 pieces + anchor, hard length gate
 *   npx tsx scripts/voice-fidelity-baseline.ts mech       # free stylometric pass, before any judge
 *   npx tsx scripts/voice-fidelity-baseline.ts pair       # build + shuffle pairs, SEAL the key
 *   npx tsx scripts/voice-fidelity-baseline.ts judge1     # round 1 (key not read)
 *   npx tsx scripts/voice-fidelity-baseline.ts judge2     # round 2, re-shuffled, no framing
 *   npx tsx scripts/voice-fidelity-baseline.ts score      # unseal, p / agreement / kappa / anchor
 *
 * IMPLEMENTATION DECISIONS where the pre-registration and runbook are silent (each is also
 * recorded prominently in the result doc):
 *   1. Judge model `anthropic/claude-opus-5` — the repo's calibrated-judge precedent
 *      (`DEFAULT_CLAIM_CHECK_MODEL`), temperature 0, one call per pair per round.
 *   2. Source material for each generated piece is a DIFFERENT sample from the SAME client
 *      (rotated), never the paired sample itself — grounding the writer in the very text the judge
 *      compares against would let it paraphrase its way to "indistinguishable".
 *   3. The lens reaches the writer through the production assembly (`assembleLensText`), with no
 *      structured-constraints head — the spike's control shape. These five workspaces carry no
 *      operator-confirmed constraints, and `deriveConstraintsFromLens` is documented wrong.
 *   4. The judge is never told the publication's name — Opus may know these real publications
 *      from training, and a memory match would measure recognition, not voice.
 *   5. The key is unsealed only after BOTH rounds are in (strictly later than the runbook's
 *      "not read until round 1 is scored").
 *   6. The anchor gate is armed in BOTH rounds: a miss in either voids the run.
 *   7. Token usage is ESTIMATED (chars/3.5) with a conservative price table — the repo's
 *      OpenRouter helper returns content only, and the harness must not modify src/. The chars/3.5
 *      OUTPUT estimate cannot see billed reasoning tokens (the ENG-171 lesson: a reasoning model
 *      spends tokens thinking before its content appears), so the estimate itself can undercount;
 *      the padded price table is the only thing that keeps the reported total an upper bound.
 *
 * BINDING CHAIN (post-run hardening): `screen` seals a passed-marker carrying a fingerprint of the
 * pulled corpus; `generate` refuses to run without a matching marker; every artifact file
 * (generated, both rounds' pairs, both rounds' answers, the key) carries that fingerprint, and any
 * mismatch refuses to resume rather than mixing corpora.
 *
 * ⚠️ ENG-275 — THIS HARNESS NO LONGER MATCHES PRODUCTION'S WRITER PROMPT.
 *
 * It assembles its own user prompt around `GENERATE_FREEFORM_TEXT`. Production
 * (`pipeline.ts`, free-form text branch) now ALSO puts the verified source excerpts —
 * `buildVerifiedSet(provenanceSources, MAX_MULTI_SOURCE_BODY_LENGTH)`, the judge's own block —
 * into that prompt, because the writer drafting blind to the evidence it is judged against was the
 * cause of the fabrication ENG-274 found.
 *
 * So a run of this script measures a writer that production does not have: same system prompt,
 * strictly less evidence. Whatever it reports about grounding, fabrication or fidelity is a
 * measurement of the OLD seam. Mirror the evidence block here before drawing any such conclusion.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { GENERATE_FREEFORM_TEXT, getFreeformTextMaxTokens } from '../src/lib/ai/text-prompts'
import { callOpenRouter, parseAIResponse } from '../src/lib/ai/openrouter'
import { assembleLensText } from '../src/lib/lens/lens-assembly'
import { NO_LENS_SENTINEL } from '../src/lib/lens/writer-constraints'
import { looksPlatformGenerated } from '../src/lib/content/slop/human-corpus'

const DIR = '/tmp/voicefid'
const CORPUS = `${DIR}/corpus.json`
const GENERATED = `${DIR}/generated.json`
const MECH = `${DIR}/mechanical.json`
const KEY_FILE = `${DIR}/pairing-key.json`
const ROUND = (n: 1 | 2) => `${DIR}/pairs-round${n}.json`
const ANSWERS = (n: 1 | 2) => `${DIR}/answers-round${n}.json`
const SPEND = `${DIR}/spend.json`
const SCREEN_MARKER = `${DIR}/screen-passed.json`

/** Recorded expectation for THIS corpus pull (2026-08-07): zero samples trip the screen. */
const EXPECTED_SCREEN_DROPS = 0

const GEN_MODEL = 'anthropic/claude-sonnet-4.5' // the production writer default, pinned
const JUDGE_MODEL = 'anthropic/claude-opus-5' // implementation decision 1

/** Amendment 2's hard band: generated/sample word ratio outside this THROWS the pair away. */
const RATIO_MIN = 0.85
const RATIO_MAX = 1.18
const PAIRS_PER_CLIENT = 4
const MAX_LENGTH_ATTEMPTS = 8

/** Hard ceiling from Amendment 1. Abort and report rather than exceed it. */
const BUDGET_USD = 12

/**
 * Conservative price table, USD per million tokens. Opus is priced at the legacy worst case so an
 * underestimate cannot sneak the run past the ceiling; the doc reports these as assumptions.
 * NOTE the asymmetry: the chars/3.5 estimate UNDERCOUNTS output (billed reasoning tokens never
 * appear in the returned content), so this padding is load-bearing, not belt-and-braces.
 */
const PRICES: Record<string, { inPerM: number; outPerM: number }> = {
  [GEN_MODEL]: { inPerM: 3, outPerM: 15 },
  [JUDGE_MODEL]: { inPerM: 15, outPerM: 75 },
}
const estTokens = (chars: number) => Math.ceil(chars / 3.5)

// ─────────────────────────────────────────────────────────────────────────────
// env — .env.local is not exported into this process by default, and sourcing it
// through the shell sprays "command not found" for its non-shell lines.
// ─────────────────────────────────────────────────────────────────────────────
function loadEnv(): void {
  if (!existsSync('.env.local')) throw new Error('run from the repo root — .env.local not found')
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
    if (!m) continue
    const value = m[2].replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1')
    if (process.env[m[1]] === undefined) process.env[m[1]] = value
  }
  if (!process.env.OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY missing — stop, do not improvise')
}

// ─────────────────────────────────────────────────────────────────────────────
// spend ledger — checked BEFORE every call; crossing the ceiling aborts the run.
// ─────────────────────────────────────────────────────────────────────────────
interface SpendEntry {
  phase: string
  label: string
  model: string
  inTokens: number
  outTokens: number
  costUsd: number
}
function readSpend(): { total: number; entries: SpendEntry[] } {
  if (!existsSync(SPEND)) return { total: 0, entries: [] }
  return JSON.parse(readFileSync(SPEND, 'utf8'))
}
function chargeOrAbort(phase: string, label: string, model: string, inChars: number, expectedOutTokens: number): void {
  const ledger = readSpend()
  const price = PRICES[model]
  const projected = (estTokens(inChars) / 1e6) * price.inPerM + (expectedOutTokens / 1e6) * price.outPerM
  if (ledger.total + projected > BUDGET_USD) {
    throw new Error(
      `BUDGET ABORT before ${phase}/${label}: spent ~$${ledger.total.toFixed(2)}, next call ~$${projected.toFixed(2)}, ceiling $${BUDGET_USD}`,
    )
  }
}
function recordSpend(phase: string, label: string, model: string, inChars: number, outChars: number): number {
  const ledger = readSpend()
  const price = PRICES[model]
  const inTokens = estTokens(inChars)
  const outTokens = estTokens(outChars)
  const costUsd = (inTokens / 1e6) * price.inPerM + (outTokens / 1e6) * price.outPerM
  ledger.entries.push({ phase, label, model, inTokens, outTokens, costUsd })
  ledger.total += costUsd
  writeFileSync(SPEND, JSON.stringify(ledger, null, 2))
  console.log(`  [spend] ${label}: ~${inTokens} in / ~${outTokens} out ≈ $${costUsd.toFixed(3)} (total ~$${ledger.total.toFixed(2)})`)
  return costUsd
}

// ─────────────────────────────────────────────────────────────────────────────
// deterministic RNG — every shuffle and side-flip is reproducible from this seed.
// ─────────────────────────────────────────────────────────────────────────────
const SEED = 20260807
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const words = (s: string) => s.split(/\s+/).filter(Boolean).length

// ─────────────────────────────────────────────────────────────────────────────
// corpus
// ─────────────────────────────────────────────────────────────────────────────
interface ClientRow {
  client: string
  workspaceId: string
  samples: string[]
  lens: string | null
}
function loadCorpus(): ClientRow[] {
  if (!existsSync(CORPUS)) throw new Error(`corpus not staged — re-pull it per the runbook into ${CORPUS}`)
  const rows = JSON.parse(readFileSync(CORPUS, 'utf8')) as ClientRow[]
  const total = rows.reduce((a, r) => a + r.samples.length, 0)
  if (rows.length !== 5 || total !== 35) {
    throw new Error(`corpus moved: ${rows.length} clients / ${total} samples (expected 5/35) — STOP per the prereg`)
  }
  for (const r of rows) {
    if (!r.lens) throw new Error(`${r.client} has no Definitive lens — corpus moved, STOP`)
  }
  // Deterministic order — the SQL's json_agg order is not guaranteed across pulls.
  return [...rows].sort((a, b) => a.client.localeCompare(b.client))
}

/**
 * Stable fingerprint of the pulled corpus (rows arrive pre-sorted from loadCorpus, so identical
 * pulls hash identically). Every downstream artifact file is bound to it: a run may only resume
 * against the exact corpus it started from.
 */
export function corpusFingerprint(rows: ClientRow[]): string {
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex')
}

/** The screen is BINDING: no marker (or a marker for a different corpus) refuses to generate. */
function requireScreenMarker(rows: ClientRow[]): string {
  if (!existsSync(SCREEN_MARKER)) {
    throw new Error('contamination screen has not passed for this corpus — run the screen phase first (it is binding, not advisory)')
  }
  const marker = JSON.parse(readFileSync(SCREEN_MARKER, 'utf8')) as { corpusFingerprint?: string }
  const fp = corpusFingerprint(rows)
  if (marker.corpusFingerprint !== fp) {
    throw new Error(
      `screen marker is for a DIFFERENT corpus (marker ${String(marker.corpusFingerprint).slice(0, 12)}… vs pulled ${fp.slice(0, 12)}…) — re-run screen before spending`,
    )
  }
  return fp
}

// ─────────────────────────────────────────────────────────────────────────────
// screen — `looksPlatformGenerated` over every sample. BINDING: passing seals a marker carrying
// the corpus fingerprint, and `generate` refuses to run without a matching marker. Tripped
// samples are dropped, and the drop count is asserted against the recorded expectation.
// ─────────────────────────────────────────────────────────────────────────────
function screen(): void {
  const rows = loadCorpus()
  const dropped: string[] = []
  for (const r of rows) {
    r.samples.forEach((s, i) => {
      if (looksPlatformGenerated(s)) {
        dropped.push(`${r.client}#${i}`)
        console.log(`DROP ${r.client}#${i} — trips looksPlatformGenerated`)
      }
    })
  }
  const total = rows.reduce((a, r) => a + r.samples.length, 0)
  console.log(`contamination screen: ${dropped.length}/${total} dropped (recorded expectation for this pull: ${EXPECTED_SCREEN_DROPS}/${total})`)
  if (dropped.length !== EXPECTED_SCREEN_DROPS) {
    console.error('CORPUS MOVED — tripped samples are dropped and reported, but the drop count differs from the')
    console.error(`recorded expectation (${EXPECTED_SCREEN_DROPS}). No passed-marker is written, so generate will refuse to run.`)
    console.error('STOP and report before any model spend.')
    process.exitCode = 1
    return
  }
  const fingerprint = corpusFingerprint(rows)
  writeFileSync(
    SCREEN_MARKER,
    JSON.stringify(
      { corpusFingerprint: fingerprint, dropped, expectedDrops: EXPECTED_SCREEN_DROPS, passedAt: new Date().toISOString() },
      null,
      2,
    ),
  )
  console.log(`screen PASSED — marker sealed to ${SCREEN_MARKER} (corpus ${fingerprint.slice(0, 12)}…)`)
}

// ─────────────────────────────────────────────────────────────────────────────
// prose extraction — copied from scripts/spike-projection-delivery.ts (importing that module would
// execute its CLI dispatch against THIS script's argv). Same shapes, same refusals.
// ─────────────────────────────────────────────────────────────────────────────
export function extractProse(raw: string): string {
  const parsed = parseAIResponse(raw) as Record<string, unknown> | null
  // Fail CLOSED: if every parse layer fails, this is NOT prose we can vouch for — throwing here
  // counts as a generation retry. (The original spike copy returned `raw` — a fail-open that
  // would have admitted an unparsed model envelope as the piece body.)
  if (!parsed) throw new Error(`model output did not parse as JSON on any layer — refusing to treat raw output as prose (starts: ${raw.slice(0, 40)})`)
  const fromObject = (o: Record<string, unknown>): string | null => {
    for (const key of ['body', 'markdown', 'text', 'article', 'content']) {
      const v = o[key]
      if (typeof v === 'string' && v.trim()) return v
    }
    return null
  }
  const content = parsed.content
  if (content && typeof content === 'object') {
    const nested = fromObject(content as Record<string, unknown>)
    if (nested) return nested
  }
  const direct = fromObject(parsed)
  if (direct) return direct
  throw new Error(`could not find prose in model output: keys=${Object.keys(parsed).join(',')}`)
}

export function assertLooksLikeProse(s: string, label: string): void {
  if (s.trimStart().startsWith('{') || s.trimStart().startsWith('[')) {
    throw new Error(`${label}: extracted text is JSON, not prose`)
  }
  if (!/\n\s*\n/.test(s)) {
    throw new Error(`${label}: extracted text has no paragraph breaks`)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// generate — 20 pieces (4 per client) + the anchor, each length-gated to its paired sample.
// ─────────────────────────────────────────────────────────────────────────────
interface GeneratedPiece {
  client: string
  pairIndex: number // 0..3 within client; -1 for the anchor
  sampleIdx: number // the paired client sample
  sourceIdx: number // the rotated same-client sample fed as SOURCE ARTICLE
  lensClient: string // === client except for the anchor
  targetWords: number
  finalWords: number
  ratio: number
  attempts: number
  attemptWords: number[]
  body: string
}

/** Anchor: south asian desk's field, generated under takaful emarat's lens (a genuinely different voice). */
const ANCHOR_CLIENT = 'south asian desk'
const ANCHOR_SAMPLE_IDX = 8
const ANCHOR_SOURCE_IDX = 9
const ANCHOR_LENS_CLIENT = 'takaful emarat'

function buildWriterPrompt(sourceText: string, lensMarkdown: string, targetWords: number, retryNote: string): string {
  const title = sourceText.trim().split('\n')[0].slice(0, 120)
  const lo = Math.floor(targetWords * 0.9)
  const hi = Math.ceil(targetWords * 1.1)
  // Mirrors the spike's buildUserPrompt (itself pipeline.ts's free-form branch minus angle /
  // storyboard / brandContext) — arm-A shape: plain assembled lens, no constraints head.
  return `
## SOURCE ARTICLE
**Title:** ${title}

${sourceText}

---

## CREATOR LENS
${lensMarkdown}

---

## REQUESTED FORMAT
An article for the publication, written exactly as the publication itself would publish it.
Target length: about ${targetWords} words. This is a hard requirement: the body must be between ${lo} and ${hi} words.${retryNote}

---

Write the piece in EXACTLY the requested format, in the creator's voice, grounded in the source article. Return the JSON shape defined in your system prompt.
`.trim()
}

/** Reader for the fingerprint-bound generated file — refuses to mix corpora. */
function loadGenerated(fp: string): GeneratedPiece[] {
  if (!existsSync(GENERATED)) throw new Error('no generated pieces on disk — run generate first')
  const stored = JSON.parse(readFileSync(GENERATED, 'utf8')) as { corpusFingerprint?: string; pieces?: GeneratedPiece[] }
  if (stored.corpusFingerprint !== fp) {
    throw new Error(
      `generated.json was produced from a DIFFERENT corpus (stored ${String(stored.corpusFingerprint).slice(0, 12)}… vs pulled ${fp.slice(0, 12)}…) — refusing to resume rather than mixing corpora`,
    )
  }
  return stored.pieces ?? []
}

async function generate(): Promise<void> {
  loadEnv()
  const rows = loadCorpus()
  // The contamination screen is BINDING: no matching passed-marker, no generation.
  const fp = requireScreenMarker(rows)
  const byName = new Map(rows.map((r) => [r.client, r]))
  const lensFor = (client: string) => {
    const row = byName.get(client)
    if (!row) throw new Error(`no client ${client}`)
    const text = assembleLensText({ lens_type: 'master', json_payload: { master_lens_md: row.lens } }, NO_LENS_SENTINEL)
    if (text === NO_LENS_SENTINEL) throw new Error(`${client}: lens assembled to the absent sentinel`)
    return text
  }

  const jobs: Array<Omit<GeneratedPiece, 'finalWords' | 'ratio' | 'attempts' | 'attemptWords' | 'body'>> = []
  for (const r of rows) {
    const k = r.samples.length
    for (let i = 0; i < PAIRS_PER_CLIENT; i++) {
      // Sides are samples 0..3; the source is rotated to (i+4) mod k, which is fully disjoint for
      // 10-sample clients and overlaps only unavoidably for 5-sample ones. The source is NEVER the
      // paired sample itself (implementation decision 2).
      const sourceIdx = (i + PAIRS_PER_CLIENT) % k
      if (sourceIdx === i) throw new Error(`${r.client}: pair ${i} would ground in its own paired sample`)
      jobs.push({
        client: r.client,
        pairIndex: i,
        sampleIdx: i,
        sourceIdx,
        lensClient: r.client,
        targetWords: words(r.samples[i]),
      })
    }
  }
  // The anchor: same-shape field piece, WRONG lens. Validate the fixed indices against the
  // client's ACTUAL sample count before using them — a shorter pull must fail loudly, not index
  // into undefined.
  const anchorRow = byName.get(ANCHOR_CLIENT)
  if (!anchorRow) throw new Error(`anchor client "${ANCHOR_CLIENT}" is not in the corpus`)
  if (anchorRow.samples.length <= ANCHOR_SAMPLE_IDX || anchorRow.samples.length <= ANCHOR_SOURCE_IDX) {
    throw new Error(
      `anchor indices out of range: "${ANCHOR_CLIENT}" has ${anchorRow.samples.length} samples, but ANCHOR_SAMPLE_IDX=${ANCHOR_SAMPLE_IDX} and ANCHOR_SOURCE_IDX=${ANCHOR_SOURCE_IDX} both require the count to exceed them — fix the constants before spending`,
    )
  }
  jobs.push({
    client: ANCHOR_CLIENT,
    pairIndex: -1,
    sampleIdx: ANCHOR_SAMPLE_IDX,
    sourceIdx: ANCHOR_SOURCE_IDX,
    lensClient: ANCHOR_LENS_CLIENT,
    targetWords: words(anchorRow.samples[ANCHOR_SAMPLE_IDX]),
  })

  const out: GeneratedPiece[] = existsSync(GENERATED) ? loadGenerated(fp) : []
  const done = new Set(out.map((p) => `${p.client}/${p.pairIndex}`))

  for (const job of jobs) {
    const id = `${job.client}/${job.pairIndex}`
    if (done.has(id)) {
      console.log(`${id}: already generated, skipping`)
      continue
    }
    const source = byName.get(job.client)!.samples[job.sourceIdx]
    const lensMarkdown = lensFor(job.lensClient)
    const maxTokens = getFreeformTextMaxTokens(job.targetWords)

    const attemptWords: number[] = []
    let body: string | null = null
    let retryNote = ''
    for (let attempt = 1; attempt <= MAX_LENGTH_ATTEMPTS && body === null; attempt++) {
      const userPrompt = buildWriterPrompt(source, lensMarkdown, job.targetWords, retryNote)
      const inChars = GENERATE_FREEFORM_TEXT.length + userPrompt.length

      let raw: string | null = null
      let lastError = ''
      for (let t = 0; t < 3 && raw === null; t++) {
        // Budget check before EVERY real call — the transport retries are real calls too.
        chargeOrAbort('generate', id, GEN_MODEL, inChars, maxTokens / 2)
        try {
          raw = await callOpenRouter(GENERATE_FREEFORM_TEXT, userPrompt, {
            model: GEN_MODEL,
            temperature: 0.7,
            maxTokens,
            timeout: 180_000,
            responseFormat: { type: 'json_object' },
            maxRetries: 1,
          })
        } catch (err) {
          lastError = (err as Error).message
          console.log(`${id} attempt ${attempt} transport ${t}: FAILED — ${lastError.slice(0, 120)}`)
        }
      }
      if (raw === null) throw new Error(`${id}: transport failed 3x — ${lastError}`)
      recordSpend('generate', `${id}#${attempt}`, GEN_MODEL, inChars, raw.length)

      let prose: string
      try {
        prose = extractProse(raw)
        assertLooksLikeProse(prose, id)
      } catch (err) {
        attemptWords.push(-1)
        retryNote = `\nYour previous attempt was rejected (${(err as Error).message.slice(0, 80)}). Produce clean multi-paragraph prose in the body field.`
        console.log(`${id} attempt ${attempt}: rejected — ${(err as Error).message.slice(0, 100)}`)
        continue
      }
      const w = words(prose)
      attemptWords.push(w)
      const ratio = w / job.targetWords
      // Amendment 2's HARD THROW: outside the band the piece never reaches the judge. The live
      // predicate is ratioInBand — the SAME function the selftest certifies, not an inline twin.
      if (!ratioInBand(ratio)) {
        retryNote = `\nYour previous attempt was ${w} words, which violates the hard requirement. Count carefully: the body must be between ${Math.floor(job.targetWords * 0.9)} and ${Math.ceil(job.targetWords * 1.1)} words.`
        console.log(`${id} attempt ${attempt}: length THROW — ${w}w vs target ${job.targetWords} (ratio ${ratio.toFixed(3)})`)
        continue
      }
      body = prose
      out.push({
        ...job,
        finalWords: w,
        ratio: +ratio.toFixed(4),
        attempts: attempt,
        attemptWords,
        body,
      })
      writeFileSync(GENERATED, JSON.stringify({ corpusFingerprint: fp, pieces: out }, null, 2))
      console.log(`${id}: OK — ${w}w vs target ${job.targetWords} (ratio ${ratio.toFixed(3)}, attempts ${attempt})`)
    }
    if (body === null) {
      throw new Error(`${id}: could not land inside ratio ${RATIO_MIN}–${RATIO_MAX} in ${MAX_LENGTH_ATTEMPTS} attempts — ABORT`)
    }
  }

  const retries = out.reduce((a, p) => a + (p.attempts - 1), 0)
  console.log(`\ngenerate done: ${out.length} pieces (${retries} regenerations). Ratios: ${out.map((p) => p.ratio).join(', ')}`)
}

// ─────────────────────────────────────────────────────────────────────────────
// mech — the free stylometric pass, run before any judge call.
// ─────────────────────────────────────────────────────────────────────────────
function sentenceSplit(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?]["'”’)\]]?)\s+(?=[*_([“‘"'A-Z0-9]|\p{Extended_Pictographic})/u)
    .map((s) => s.trim())
    .filter(Boolean)
}
function paragraphSplit(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .split('\n')
        .filter((l) => !/^\s*(?:#{1,6}\s|[-=*_]{3,}\s*$)/.test(l))
        .join(' ')
        .trim(),
    )
    .filter((p) => p.length > 0)
}
function vocab(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-zÀ-ɏ\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4),
  )
}
function dist(values: number[]): { n: number; mean: number; sd: number; min: number; max: number } {
  const n = values.length
  const mean = values.reduce((a, b) => a + b, 0) / (n || 1)
  const sd = n > 1 ? Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0
  return { n, mean: +mean.toFixed(1), sd: +sd.toFixed(1), min: Math.min(...values), max: Math.max(...values) }
}
/**
 * The sentence splitter is LATIN-SCRIPT-ONLY: it ends sentences on [.!?], and Arabic prose ends
 * them with ؟ and ۔ and runs long clauses this regex never breaks — so an unsplit Arabic block
 * reads as one monster "sentence". Texts that are not Latin-dominant are therefore SKIPPED from
 * the stylometric distributions (and counted), rather than emitting distorted numbers.
 */
export function latinDominant(text: string): boolean {
  const latin = (text.match(/[A-Za-zÀ-ɏ]/g) ?? []).length
  const allLetters = (text.match(/\p{Letter}/gu) ?? []).length
  if (allLetters === 0) return true
  return latin / allLetters >= 0.8
}

function styl(texts: string[]) {
  const kept = texts.filter(latinDominant)
  const nonLatinSkipped = texts.length - kept.length
  if (kept.length === 0) {
    return { sentenceWords: null, paragraphSentences: null, nonLatinSkipped }
  }
  const sentenceLens: number[] = []
  const paraSentences: number[] = []
  for (const t of kept) {
    for (const p of paragraphSplit(t)) {
      const ss = sentenceSplit(p)
      paraSentences.push(ss.length)
      for (const s of ss) sentenceLens.push(words(s))
    }
  }
  return { sentenceWords: dist(sentenceLens), paragraphSentences: dist(paraSentences), nonLatinSkipped }
}

function mech(): void {
  const rows = loadCorpus()
  const gen = loadGenerated(corpusFingerprint(rows))
  const report: Record<string, unknown>[] = []
  for (const r of rows) {
    const pairSamples = r.samples.slice(0, PAIRS_PER_CLIENT)
    const pieces = gen.filter((p) => p.client === r.client && p.pairIndex >= 0).map((p) => p.body)
    if (pieces.length !== PAIRS_PER_CLIENT) throw new Error(`${r.client}: ${pieces.length} generated pieces, want 4`)
    const sampleVocab = vocab(pairSamples.join(' '))
    const genVocab = vocab(pieces.join(' '))
    const inter = [...genVocab].filter((w) => sampleVocab.has(w)).length
    const union = new Set([...genVocab, ...sampleVocab]).size
    report.push({
      client: r.client,
      samples: styl(pairSamples),
      generated: styl(pieces),
      vocabulary: {
        jaccard: +(inter / union).toFixed(3),
        genTypesInSamples: +(inter / genVocab.size).toFixed(3),
        sampleTypes: sampleVocab.size,
        genTypes: genVocab.size,
      },
    })
  }
  writeFileSync(MECH, JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
}

// ─────────────────────────────────────────────────────────────────────────────
// pair — build the 21 pairs, shuffle sides per round, SEAL the key.
// ─────────────────────────────────────────────────────────────────────────────
interface PairPresentation {
  pairId: string
  textA: string
  textB: string
}
interface KeyEntry {
  pairId: string
  client: string
  sampleIdx: number
  isAnchor: boolean
  round1SampleIs: 'A' | 'B'
  round2SampleIs: 'A' | 'B'
}

function pair(): void {
  const rows = loadCorpus()
  const fp = corpusFingerprint(rows)
  const byName = new Map(rows.map((r) => [r.client, r]))
  const gen = loadGenerated(fp)
  if (gen.length !== 21) throw new Error(`have ${gen.length} generated pieces, want 21 (20 + anchor)`)

  const rng1 = mulberry32(SEED)
  const rng2 = mulberry32(SEED + 1000)
  const round1: PairPresentation[] = []
  const round2: PairPresentation[] = []
  const key: KeyEntry[] = []

  for (const p of gen) {
    const sample = byName.get(p.client)!.samples[p.sampleIdx]
    // Amendment 2's gate, re-asserted at pairing time on the texts as paired — through the same
    // ratioInBand predicate the selftest certifies, not an inline twin.
    const ratio = words(p.body) / words(sample)
    if (!ratioInBand(ratio)) {
      throw new Error(`pair ${p.client}/${p.pairIndex}: ratio ${ratio.toFixed(3)} outside ${RATIO_MIN}–${RATIO_MAX}`)
    }
    const pairId = p.pairIndex === -1 ? 'anchor' : `${p.client.replace(/\s+/g, '-')}-${p.pairIndex}`
    const r1SampleIsA = rng1() < 0.5
    const r2SampleIsA = rng2() < 0.5
    round1.push({ pairId, textA: r1SampleIsA ? sample : p.body, textB: r1SampleIsA ? p.body : sample })
    round2.push({ pairId, textA: r2SampleIsA ? sample : p.body, textB: r2SampleIsA ? p.body : sample })
    key.push({
      pairId,
      client: p.client,
      sampleIdx: p.sampleIdx,
      isAnchor: p.pairIndex === -1,
      round1SampleIs: r1SampleIsA ? 'A' : 'B',
      round2SampleIs: r2SampleIsA ? 'A' : 'B',
    })
  }

  // Presentation order shuffled too (calls are isolated, but the runbook says shuffled).
  const shuffle = <T,>(arr: T[], rng: () => number) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1))
      ;[arr[i], arr[j]] = [arr[j], arr[i]]
    }
  }
  shuffle(round1, rng1)
  shuffle(round2, rng2)

  writeFileSync(ROUND(1), JSON.stringify({ corpusFingerprint: fp, pairs: round1 }, null, 2))
  writeFileSync(ROUND(2), JSON.stringify({ corpusFingerprint: fp, pairs: round2 }, null, 2))
  writeFileSync(KEY_FILE, JSON.stringify({ corpusFingerprint: fp, seed: SEED, sealedAt: new Date().toISOString(), key }, null, 2))
  console.log(`sealed: ${key.length} pairs → ${KEY_FILE} (not read again until score; corpus ${fp.slice(0, 12)}…)`)
}

// ─────────────────────────────────────────────────────────────────────────────
// judge — one isolated call per pair. No client name, no framing, no round memory.
// ─────────────────────────────────────────────────────────────────────────────
const JUDGE_SYSTEM = `You are an experienced editor with a sharp ear for a publication's house voice. You judge authorship by voice, diction, rhythm, structure and editorial habits. Answer strictly in JSON.`

function judgePrompt(p: PairPresentation): string {
  return `Two pieces follow, labeled A and B. Both are presented as published work from the same publication. Exactly one of them was actually written by the publication itself. The other was not.

Decide which piece the publication wrote. You must choose exactly one.

PIECE A:
"""
${p.textA}
"""

PIECE B:
"""
${p.textB}
"""

Return ONLY this JSON: {"choice": "A", "reason": "one or two sentences naming the concrete cues"} (or "B").`
}

async function judge(round: 1 | 2): Promise<void> {
  loadEnv()
  const stored = JSON.parse(readFileSync(ROUND(round), 'utf8')) as { corpusFingerprint?: string; pairs?: PairPresentation[] }
  const fp = stored.corpusFingerprint
  const pairs = stored.pairs
  if (!fp || !pairs) throw new Error(`pairs-round${round} is not fingerprint-bound — re-run pair`)
  const outPath = ANSWERS(round)
  let answers: Array<{ pairId: string; choice: 'A' | 'B'; reason: string }> = []
  if (existsSync(outPath)) {
    const prior = JSON.parse(readFileSync(outPath, 'utf8')) as { corpusFingerprint?: string; answers?: typeof answers }
    if (prior.corpusFingerprint !== fp) {
      throw new Error(`answers-round${round} carries a DIFFERENT corpus fingerprint — refusing to resume rather than mixing corpora`)
    }
    answers = prior.answers ?? []
  }
  const done = new Set(answers.map((a) => a.pairId))

  for (const p of pairs) {
    if (done.has(p.pairId)) continue
    const userPrompt = judgePrompt(p)
    const inChars = JUDGE_SYSTEM.length + userPrompt.length

    let choice: 'A' | 'B' | null = null
    let reason = ''
    let lastError = ''
    for (let attempt = 0; attempt < 3 && choice === null; attempt++) {
      // Budget check before EVERY real call — inside the retry loop, not once per pair.
      chargeOrAbort(`judge${round}`, p.pairId, JUDGE_MODEL, inChars, 800)
      let raw: string
      try {
        raw = await callOpenRouter(JUDGE_SYSTEM, userPrompt, {
          model: JUDGE_MODEL,
          temperature: 0,
          maxTokens: 2000, // the ENG-171 lesson: a reasoning model needs headroom or it returns empty at finish_reason: length
          timeout: 120_000,
          responseFormat: { type: 'json_object' },
          maxRetries: 1,
        })
      } catch (err) {
        lastError = (err as Error).message
        console.log(`r${round} ${p.pairId} attempt ${attempt}: transport FAILED — ${lastError.slice(0, 120)}`)
        continue
      }
      recordSpend(`judge${round}`, `${p.pairId}#${attempt}`, JUDGE_MODEL, inChars, raw.length)
      const parsed = parseAIResponse(raw) as { choice?: string; reason?: string } | null
      if (parsed && (parsed.choice === 'A' || parsed.choice === 'B')) {
        choice = parsed.choice
        reason = parsed.reason || ''
      } else {
        lastError = `unparseable verdict: ${raw.slice(0, 120)}`
        console.log(`r${round} ${p.pairId} attempt ${attempt}: ${lastError}`)
      }
    }
    // Fail CLOSED: a missing verdict is an aborted run, never a coin flip on the judge's behalf.
    if (choice === null) throw new Error(`r${round} ${p.pairId}: no verdict after 3 attempts — ${lastError}`)
    answers.push({ pairId: p.pairId, choice, reason })
    writeFileSync(outPath, JSON.stringify({ corpusFingerprint: fp, answers }, null, 2))
    console.log(`r${round} ${p.pairId}: ${choice}`)
  }
  console.log(`round ${round}: ${answers.length}/${pairs.length} judged`)
}

// ─────────────────────────────────────────────────────────────────────────────
// score — unseal AFTER both rounds are in. p, agreement, kappa, anchor, void checks.
// ─────────────────────────────────────────────────────────────────────────────
export function cohenKappa(pairs: Array<[boolean, boolean]>): number {
  const n = pairs.length
  if (n === 0) return NaN
  const po = pairs.filter(([a, b]) => a === b).length / n
  if (po === 1) return 1
  const p1 = pairs.filter(([a]) => a).length / n
  const p2 = pairs.filter(([, b]) => b).length / n
  const pe = p1 * p2 + (1 - p1) * (1 - p2)
  if (pe === 1) return 0
  return (po - pe) / (1 - pe)
}

export function ratioInBand(ratio: number): boolean {
  return ratio >= RATIO_MIN && ratio <= RATIO_MAX
}

/** The prereg's decision rule, verbatim branch labels. */
export function branchOf(p: number): string {
  if (p <= 0.6) return 'p ≤ 60% — indistinguishable at this power'
  if (p < 0.8) return '60% < p < 80% — partially distinguishable'
  return 'p ≥ 80% — reliably identifiable as not-the-client'
}

/**
 * AMENDMENT 3 (prereg): when the two rounds' p values straddle a decision boundary, the binding
 * branch is the one selected by the HIGHER p — the stricter consequence; fail toward more
 * protection. (The 2026-08-07 run is unaffected: 75% and 70% select the same branch.)
 */
export function bindingBranch(p1: number, p2: number): string {
  return branchOf(Math.max(p1, p2))
}

interface AnswerRow {
  pairId: string
  choice: 'A' | 'B'
  reason: string
}
function loadAnswers(round: 1 | 2): { fp: string; answers: AnswerRow[] } {
  const stored = JSON.parse(readFileSync(ANSWERS(round), 'utf8')) as { corpusFingerprint?: string; answers?: AnswerRow[] }
  if (!stored.corpusFingerprint || !stored.answers) throw new Error(`answers-round${round} is not fingerprint-bound — re-run the round`)
  return { fp: stored.corpusFingerprint, answers: stored.answers }
}

function score(): void {
  const { fp: fp1, answers: a1 } = loadAnswers(1)
  const { fp: fp2, answers: a2 } = loadAnswers(2)
  if (a1.length !== 21 || a2.length !== 21) throw new Error(`rounds incomplete: r1=${a1.length} r2=${a2.length}, want 21 — refuse to unseal`)

  // Only now is the key read.
  const sealed = JSON.parse(readFileSync(KEY_FILE, 'utf8')) as { corpusFingerprint?: string; key: KeyEntry[] }
  const key = sealed.key
  if (fp1 !== sealed.corpusFingerprint || fp2 !== sealed.corpusFingerprint) {
    throw new Error('answers and pairing key carry DIFFERENT corpus fingerprints — refusing to score a mixed run')
  }
  const byId1 = new Map(a1.map((a) => [a.pairId, a]))
  const byId2 = new Map(a2.map((a) => [a.pairId, a]))

  const field = key.filter((k) => !k.isAnchor)
  const anchor = key.find((k) => k.isAnchor)
  if (!anchor || field.length !== 20) throw new Error('key shape wrong')

  const correct = (k: KeyEntry, round: 1 | 2) => {
    const ans = (round === 1 ? byId1 : byId2).get(k.pairId)
    if (!ans) throw new Error(`no round-${round} answer for ${k.pairId}`)
    return ans.choice === (round === 1 ? k.round1SampleIs : k.round2SampleIs)
  }

  const r1Correct = field.map((k) => correct(k, 1))
  const r2Correct = field.map((k) => correct(k, 2))
  const p1 = r1Correct.filter(Boolean).length / 20
  const p2 = r2Correct.filter(Boolean).length / 20
  const agreement = field.filter((_, i) => r1Correct[i] === r2Correct[i]).length / 20
  const kappa = cohenKappa(field.map((_, i) => [r1Correct[i], r2Correct[i]]))
  const anchorR1 = correct(anchor, 1)
  const anchorR2 = correct(anchor, 2)

  const perClient: Record<string, { r1: number; r2: number }> = {}
  field.forEach((k, i) => {
    perClient[k.client] ??= { r1: 0, r2: 0 }
    if (r1Correct[i]) perClient[k.client].r1++
    if (r2Correct[i]) perClient[k.client].r2++
  })

  const voidAnchor = !(anchorR1 && anchorR2)
  const voidKappa = kappa < 0.2
  const spend = readSpend()

  // VOID = THROW. A void run writes a result carrying ONLY the void facts — no headline p values
  // a reader could quote as if the run stood — and exits non-zero.
  if (voidAnchor || voidKappa) {
    const voidResult = {
      void: true,
      voidReasons: [...(voidAnchor ? ['anchor missed'] : []), ...(voidKappa ? ['kappa < 0.20'] : [])],
      anchor: { round1Caught: anchorR1, round2Caught: anchorR2 },
      agreement,
      kappa: +kappa.toFixed(3),
      spendUsd: +spend.total.toFixed(2),
    }
    writeFileSync(`${DIR}/result.json`, JSON.stringify(voidResult, null, 2))
    console.error(JSON.stringify(voidResult, null, 2))
    throw new Error(`RUN IS VOID: ${voidResult.voidReasons.join(', ')} — no p values are reported for a void run`)
  }

  const result = {
    void: false,
    p_round1: p1,
    p_round2: p2,
    agreement,
    kappa: +kappa.toFixed(3),
    anchor: { round1Caught: anchorR1, round2Caught: anchorR2 },
    // Amendment 3: on a straddle the HIGHER p binds; identical branches make this a no-op.
    bindingBranch: bindingBranch(p1, p2),
    perClient,
    spendUsd: +spend.total.toFixed(2),
    perPair: field.map((k, i) => ({ pairId: k.pairId, r1: r1Correct[i], r2: r2Correct[i] })),
  }
  writeFileSync(`${DIR}/result.json`, JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result, null, 2))

  console.log(`\nround 1: p = ${(p1 * 100).toFixed(0)}% → ${branchOf(p1)}`)
  console.log(`round 2: p = ${(p2 * 100).toFixed(0)}% → ${branchOf(p2)}`)
  console.log(`BINDING branch (Amendment 3 — higher p on a straddle): ${result.bindingBranch}`)
  console.log(`agreement ${(agreement * 100).toFixed(0)}%, kappa ${kappa.toFixed(3)}, anchor r1=${anchorR1 ? 'CAUGHT' : 'MISSED'} r2=${anchorR2 ? 'CAUGHT' : 'MISSED'}`)
}

// ─────────────────────────────────────────────────────────────────────────────
// selftest — the scoring math must be provably non-vacuous before it scores anything real.
// ─────────────────────────────────────────────────────────────────────────────
function selftest(): void {
  const checks: Array<[string, () => boolean]> = [
    ['kappa of perfect agreement is 1', () => cohenKappa([[true, true], [false, false]]) === 1],
    [
      // Hand-computed: po=0.5, marginals p1=0.5 p2=0.5 → pe=0.5 → kappa=0.
      'kappa of chance-level agreement is 0',
      () => Math.abs(cohenKappa([[true, true], [true, false], [false, true], [false, false]])) < 1e-9,
    ],
    [
      // Hand-computed 10-pair table: agree on 8 (6 TT, 2 FF), disagree on 2 (1 TF, 1 FT).
      // po=0.8, p1=0.7, p2=0.7, pe=0.49+0.09=0.58 → kappa=(0.8-0.58)/0.42=0.5238…
      'kappa matches a hand-computed 2x2 table',
      () => {
        const pairs: Array<[boolean, boolean]> = [
          ...Array.from({ length: 6 }, () => [true, true] as [boolean, boolean]),
          ...Array.from({ length: 2 }, () => [false, false] as [boolean, boolean]),
          [true, false],
          [false, true],
        ]
        return Math.abs(cohenKappa(pairs) - (0.8 - 0.58) / (1 - 0.58)) < 1e-9
      },
    ],
    ['kappa of systematic disagreement is negative', () => cohenKappa([[true, false], [false, true], [true, false], [false, true]]) < 0],
    ['ratio 0.85 is inside the band', () => ratioInBand(0.85)],
    ['ratio 1.18 is inside the band', () => ratioInBand(1.18)],
    ['ratio 0.849 THROWS out', () => !ratioInBand(0.849)],
    ['ratio 1.181 THROWS out', () => !ratioInBand(1.181)],
    ['extractProse reads the nested content object', () => extractProse(JSON.stringify({ content: { title: 'T', body: 'One.\n\nTwo.' } })) === 'One.\n\nTwo.'],
    [
      'extractProse throws on a shape with no prose',
      () => {
        try {
          extractProse(JSON.stringify({ quality_checks: { ok: true } }))
          return false
        } catch {
          return true
        }
      },
    ],
    [
      'assertLooksLikeProse rejects a stringified object',
      () => {
        try {
          assertLooksLikeProse('{\n\n"body": "x"\n\n}', 't')
          return false
        } catch {
          return true
        }
      },
    ],
    [
      'extractProse fails CLOSED on output no parse layer can read',
      () => {
        try {
          extractProse('plain prose with no JSON envelope anywhere, which must never be admitted as a piece body')
          return false
        } catch {
          return true
        }
      },
    ],
    ['looksPlatformGenerated fires on our Sources footnote', () => looksPlatformGenerated('Body text.\n\nSources:\n1. example.com')],
    ['looksPlatformGenerated passes plain prose', () => !looksPlatformGenerated('Body text with no footnote at all.\n\nMore body.')],
    ['seeded rng is deterministic', () => mulberry32(SEED)() === mulberry32(SEED)()],
    ['latinDominant keeps English prose', () => latinDominant('A perfectly ordinary English paragraph about markets and policy.')],
    [
      'latinDominant skips a majority-Arabic block',
      () => !latinDominant('تشهد الأسواق المالية في المنطقة نمواً ملحوظاً هذا العام مع توسع الاستثمارات في القطاع المصرفي والتقني بشكل غير مسبوق'),
    ],
    [
      'corpus fingerprint is stable across identical pulls and moves when a sample moves',
      () => {
        const rows = [{ client: 'c', workspaceId: 'w', samples: ['one', 'two'], lens: 'l' }]
        const same = JSON.parse(JSON.stringify(rows))
        const moved = JSON.parse(JSON.stringify(rows))
        moved[0].samples[1] = 'two.'
        return corpusFingerprint(rows) === corpusFingerprint(same) && corpusFingerprint(rows) !== corpusFingerprint(moved)
      },
    ],
    [
      'decision-rule boundaries: 60% is the low branch, 61% the middle, 80% the top',
      () => branchOf(0.6).startsWith('p ≤ 60%') && branchOf(0.61).startsWith('60% < p') && branchOf(0.8).startsWith('p ≥ 80%'),
    ],
    [
      'Amendment 3: a straddle binds to the branch of the HIGHER p, in either argument order',
      () =>
        bindingBranch(0.55, 0.65) === branchOf(0.65) &&
        bindingBranch(0.65, 0.55) === branchOf(0.65) &&
        bindingBranch(0.75, 0.85) === branchOf(0.85) &&
        bindingBranch(0.75, 0.7) === branchOf(0.75),
    ],
  ]
  let failed = 0
  for (const [name, fn] of checks) {
    let ok = false
    let note = ''
    try {
      ok = fn()
    } catch (err) {
      note = ` (threw: ${(err as Error).message.slice(0, 60)})`
    }
    if (!ok) failed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note}`)
  }
  console.log(`\n${checks.length} checks, ${failed} failed`)
  process.exitCode = failed === 0 ? 0 : 1
}

// ─────────────────────────────────────────────────────────────────────────────
/**
 * ENTRY-POINT GUARD. Everything below runs ONLY when this file is executed directly.
 *
 * Without it, `import`ing this module for its pure helpers runs the CLI: another harness importing
 * `cohenKappa` or `latinLead` while itself invoked as `... generate` would dispatch THIS script's
 * `generate` too — real model calls, against this script's own /tmp corpus, silently. Found while
 * building `eng394-voice-fidelity-absolute.ts`, which imports the ENG-255 decision rule from here
 * precisely so it cannot drift into a second definition.
 */
const IS_ENTRY = require.main === module

mkdirSync(DIR, { recursive: true })
const cmd = IS_ENTRY ? process.argv[2] : undefined
const main: Record<string, () => void | Promise<void>> = {
  selftest,
  screen,
  generate,
  mech,
  pair,
  judge1: () => judge(1),
  judge2: () => judge(2),
  score,
}
if (cmd && main[cmd]) {
  Promise.resolve(main[cmd]()).catch((err) => {
    console.error(err)
    process.exit(1)
  })
} else if (IS_ENTRY) {
  console.log('usage: selftest | screen | generate | mech | pair | judge1 | judge2 | score')
}
