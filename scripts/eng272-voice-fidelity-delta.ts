/**
 * ENG-272 — voice fidelity AFTER enforcement: did the rewriter's edits move the voice?
 *
 * Pre-registration: `docs/analysis/2026-08-22-voice-fidelity-postenforcement-prereg.md` (BINDING —
 * the corpus rules, decision rule, both void conditions and the low-power branch live there).
 * Predecessor instrument: `scripts/voice-fidelity-baseline.ts` (ENG-255), from which the sealed-key
 * / budget-ledger / fingerprint-binding mechanics are inherited.
 *
 * The measurement: production pairs (pre-edit original from the enforcement record's
 * `originalText`, post-edit shipped body from the run's content output) are judged in a
 * forced-choice preference — which version better matches the client's voice, evidenced by two
 * client-written reference samples. Every pair is judged in BOTH orders per round (a previous
 * paired-judge run here returned a 12–0 verdict that was pure position bias); a pair-round counts
 * only when both orders agree. Two rounds; kappa < 0.20 voids; one anchor read-set (client-written
 * sample vs a foreign-lens piece) must be caught in all four reads or the run is void.
 *
 * All data files live OUTSIDE the repo in /tmp/voicefid-272 — real client writing and unpublished
 * pre-edit drafts are never committed. The pairing key is sealed at `pair` and read only by
 * `score`, after BOTH rounds are collected.
 *
 * Phases, in order:
 *
 *   npx tsx scripts/eng272-voice-fidelity-delta.ts selftest  # scoring-math non-vacuity gate, no env
 *   npx tsx scripts/eng272-voice-fidelity-delta.ts pull      # snapshot corpus from prod (psql, read-only)
 *   npx tsx scripts/eng272-voice-fidelity-delta.ts screen    # exclusions + dedupe + contamination screen, seals marker
 *   npx tsx scripts/eng272-voice-fidelity-delta.ts mech      # free stylometric pass, before any judge
 *   npx tsx scripts/eng272-voice-fidelity-delta.ts pair      # build reads, REFUSES below the 20-row trigger, SEALS the key
 *   npx tsx scripts/eng272-voice-fidelity-delta.ts judge1    # round 1 (key not read)
 *   npx tsx scripts/eng272-voice-fidelity-delta.ts judge2    # round 2, re-shuffled, no framing
 *   npx tsx scripts/eng272-voice-fidelity-delta.ts score     # unseal, q / agreement / kappa / anchor / branch
 *
 * IMPLEMENTATION DECISIONS where the pre-registration is silent:
 *   1. Judge model `anthropic/claude-opus-5`, temperature 0, maxTokens 2000 — the baseline's
 *      choices, unchanged (ENG-171: a reasoning judge needs output headroom).
 *   2. Order assignment is deterministic (read o1 presents PRE as A, o2 presents PRE as B) — both
 *      orders always run, so no bias can enter through assignment; only the presentation SEQUENCE
 *      is (seeded-)shuffled per round.
 *   3. The pull runs psql as a child process against SUPABASE_DB_URL, read-only — the same
 *      connection the runbooks use; the harness must not import src/ database clients.
 *   4. `pairId` is the run id's first 8 hex chars — stable across pulls, never derived from titles.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { callOpenRouter, parseAIResponse } from '../src/lib/ai/openrouter'
import { looksPlatformGenerated } from '../src/lib/content/slop/human-corpus'
import type { SlopEditRecord } from '../src/lib/content/slop/record'
import { reverseDeterministicSwaps } from '../src/lib/content/slop/reverse-swaps'

const DIR = '/tmp/voicefid-272'
const CORPUS = `${DIR}/corpus.json`
const SCREEN_MARKER = `${DIR}/screen-passed.json`
const MECH = `${DIR}/mechanical.json`
const KEY_FILE = `${DIR}/pairing-key.json`
const READS = (n: 1 | 2) => `${DIR}/reads-round${n}.json`
const ANSWERS = (n: 1 | 2) => `${DIR}/answers-round${n}.json`
const SPEND = `${DIR}/spend.json`
const RESULT = `${DIR}/result.json`

const JUDGE_MODEL = 'anthropic/claude-opus-5'
const SEED = 20260822

/** The standing 2026-08-09 decision: judged phases start only at ≥20 raw trigger rows. No override. */
const MIN_RAW_TRIGGER = 20
/** Prereg: fewer decisive pairs than this in either round selects the low-power outcome branch. */
const MIN_DECISIVE = 6
/** Anchor band (the baseline's Amendment 2 band): the two anchor texts must not differ by size. */
const RATIO_MIN = 0.85
const RATIO_MAX = 1.18
/** Prereg dedupe rule: same-workspace titles with token Jaccard ≥ this are the same story. */
const DEDUPE_JACCARD = 0.5
/** Prereg decision thresholds on q = share of decisive outcomes preferring the PRE-edit text. */
const Q_COSTING = 0.7
const Q_IMPROVING = 0.3

/** Hard ceiling from the prereg. Abort and report rather than exceed it. */
const BUDGET_USD = 25
/** Padded legacy worst-case prices — the chars/3.5 estimate undercounts reasoning tokens. */
const PRICES: Record<string, { inPerM: number; outPerM: number }> = {
  [JUDGE_MODEL]: { inPerM: 15, outPerM: 75 },
}
const estTokens = (chars: number) => Math.ceil(chars / 3.5)

/** Anchor constants, pinned in the prereg. */
const ANCHOR_CLIENT = 'MENA Fintech (prod)'
const ANCHOR_FOREIGN_RUN = '9db9f3a5-85c8-407b-97b1-ebc6e03e6af3' // THR pre-edit original

// ─────────────────────────────────────────────────────────────────────────────
// env — .env.local is not exported into this process; sourcing it sprays errors.
// ─────────────────────────────────────────────────────────────────────────────
function loadEnv(): void {
  if (!existsSync('.env.local')) throw new Error('run from the repo root — .env.local not found')
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
    if (!m) continue
    const value = m[2].replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1')
    if (process.env[m[1]] === undefined) process.env[m[1]] = value
  }
}
function requireEnv(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`${name} missing — stop, do not improvise`)
  return v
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
/**
 * The budget ledger, SCOPED TO ONE MEASUREMENT (ENG-448, 2026-08-31).
 *
 * `BUDGET_USD` is a per-measurement ceiling from the prereg — "abort and report rather than exceed
 * it". The ledger it read was never scoped to anything, so it accumulated across every run the
 * instrument had ever made: by the third measurement it held 302 entries from three separate runs,
 * and round 2 aborted at $24.85 having spent **$7.28 of its own**. The other $17.58 was history.
 *
 * A per-run ceiling charged against a lifetime total means the instrument works about twice and
 * then never again — and the failure arrives HALF WAY THROUGH a run, after the money for round 1 is
 * already spent and before there is anything scoreable.
 *
 * Scoped by the sealed corpus fingerprint: one corpus is one measurement. A new measurement starts
 * at zero; a runaway *within* a measurement still aborts exactly as before, which is what the
 * ceiling is actually for. The previous ledger is archived beside it rather than discarded — it is
 * the spend record for measurements that have been reported.
 */
function currentCorpusFingerprint(): string {
  if (!existsSync(SCREEN_MARKER)) return 'unsealed'
  try {
    return (JSON.parse(readFileSync(SCREEN_MARKER, 'utf8')) as { corpusFingerprint?: string }).corpusFingerprint ?? 'unsealed'
  } catch {
    return 'unsealed'
  }
}

function readSpend(): { corpus?: string; total: number; entries: SpendEntry[] } {
  const fp = currentCorpusFingerprint()
  if (!existsSync(SPEND)) return { corpus: fp, total: 0, entries: [] }
  const stored = JSON.parse(readFileSync(SPEND, 'utf8')) as { corpus?: string; total: number; entries: SpendEntry[] }
  if (stored.corpus === fp) return stored
  // A different measurement's ledger. Archive it, then start this one at zero.
  const archive = `${SPEND.replace(/\.json$/, '')}-${stored.corpus ?? 'legacy'}.json`
  if (!existsSync(archive)) writeFileSync(archive, JSON.stringify(stored, null, 2))
  console.log(`  [spend] previous ledger ($${stored.total.toFixed(2)}, ${stored.entries.length} calls) archived → ${archive}`)
  return { corpus: fp, total: 0, entries: [] }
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
function recordSpend(phase: string, label: string, model: string, inChars: number, outChars: number): void {
  const ledger = readSpend()
  const price = PRICES[model]
  const inTokens = estTokens(inChars)
  const outTokens = estTokens(outChars)
  const costUsd = (inTokens / 1e6) * price.inPerM + (outTokens / 1e6) * price.outPerM
  ledger.entries.push({ phase, label, model, inTokens, outTokens, costUsd })
  ledger.total += costUsd
  ledger.corpus = currentCorpusFingerprint()
  writeFileSync(SPEND, JSON.stringify(ledger, null, 2))
  console.log(`  [spend] ${label}: ~${inTokens} in / ~${outTokens} out ≈ $${costUsd.toFixed(3)} (total ~$${ledger.total.toFixed(2)})`)
}

// ─────────────────────────────────────────────────────────────────────────────
// deterministic RNG — every shuffle is reproducible from the seed.
// ─────────────────────────────────────────────────────────────────────────────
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
function shuffleInPlace<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
}

export const words = (s: string) => s.split(/\s+/).filter(Boolean).length

export function ratioInBand(ratio: number): boolean {
  return ratio >= RATIO_MIN && ratio <= RATIO_MAX
}

// ─────────────────────────────────────────────────────────────────────────────
// corpus
// ─────────────────────────────────────────────────────────────────────────────
interface RawPair {
  runId: string
  workspace: string
  createdAt: string
  title: string | null
  /**
   * The loop's stored pre-edit text. Under ENG-447 this is the ALREADY-SWAPPED body, not the
   * writer's — see `reconstructWriterOriginal` — and it is null for a run the swaps changed and the
   * loop did not.
   */
  original: string | null
  shipped: string | null
  versions: number
  anyStale: boolean
  /**
   * ENG-447 — the filter's `pipeline-text` record, needed to undo the deterministic swaps and
   * recover the text the WRITER produced. Null on a pre-ENG-447 run, where `original` already IS
   * the writer's text because nothing ran before the loop.
   */
  slopRecord: {
    edits: SlopEditRecord[]
    rewrites: { applied: number }
    /** ENG-448 — the writer's text, recorded at the article seam. Absent on pre-ENG-448 runs. */
    preSwapText?: string
  } | null
}
interface ClientRow {
  workspace: string
  samples: string[]
}
interface Corpus {
  pulledAt: string
  /** ENG-448 — the `--since` cut this corpus was pulled with, when one was given. */
  since?: string
  rawTriggerCount: number
  pairs: RawPair[]
  clients: ClientRow[]
}

/**
 * The trigger predicate — textually the same population as the standing 2026-08-09 decision query.
 * Read-only; ordering is pinned so identical pulls serialize identically for the fingerprint.
 */
const PULL_SQL = `
with pair_runs as (
  select r.id, w.name as ws, r.created_at,
         r.metadata->'constraint_enforcement'->'pipeline-text'->>'originalText' as original,
         -- Includes ENG-448's preSwapText when present; the whole record rides through.
         r.metadata->'slop_filter_record'->'pipeline-text' as slop_record
  from runs r
  join client_workspaces w on w.id = r.client_workspace_id
  -- ENG-447 - a run qualifies when EITHER editor touched it. Requiring originalText alone silently
  -- dropped every run the deterministic swaps repaired and the loop then left alone, which after U6
  -- is a large share of them: a piece whose only tells were an em dash and an emoji is fully
  -- repaired before the loop is even called, so the loop stores no original and the old predicate
  -- yielded no pair at all. The trigger count would never have been reached.
  --
  -- THE OUTCOME CLAUSE IS THE ARTICLE FILTER, and it is not decoration. The old predicate filtered
  -- to articles BY SIDE EFFECT: only the loop writes originalText, and the loop only edits article
  -- text. Widening the predicate lost that filter, and a check against production returned a
  -- CAROUSEL as its first row - "**SLIDE 1**" as a body, which the voice judge would have rated for
  -- how much it sounds like the masthead's prose. The loop records an outcome for every text-seam
  -- call including its declines, so an explicit allowlist of the ARTICLE outcomes says the thing the
  -- old predicate only implied.
  -- (No backticks in here: this SQL sits inside a TS template literal, and one would close it.)
  where (
      (r.metadata->'constraint_enforcement'->'pipeline-text'->>'originalText') is not null
      or (r.metadata->'slop_filter_record'->'pipeline-text'->'edits') is not null
    )
    and (r.metadata->'constraint_enforcement'->'pipeline-text'->>'outcome')
        in ('clean', 'enforced', 'improved', 'original-kept')
    and (
      -- ENG-448 - the pinned ANCHOR control is EXEMPT from the name filter. Its workspace was
      -- renamed to 'THR (test)' after the 2026-08-31 run, and the '%test%' clause then removed the
      -- single row that proves the judge can still tell two voices apart, so the pair step refused
      -- to run at all. That refusal was correct; the fix belongs here rather than in the guard.
      --
      -- Exempting it CANNOT contaminate the measurement: usablePairs drops this run id from the
      -- measured population unconditionally (see 'the pinned anchor control - never measured as a
      -- pair'), and buildReads reads the anchor from the RAW pairs. The name filter exists to keep
      -- test workspaces out of what is MEASURED; the anchor is never measured.
      -- (Still no backticks in here - one would close the enclosing template literal.)
      r.id = '${ANCHOR_FOREIGN_RUN}'
      or (w.name not ilike 'xyz%' and w.name not ilike '%test%')
    )
),
enriched as (
  select p.id, p.ws, p.created_at, p.original,
    (select co.content->'content'->>'title' from content_outputs co where co.run_id = p.id and co.is_current limit 1) as title,
    (select co.content->'content'->>'body' from content_outputs co where co.run_id = p.id and co.is_current limit 1) as shipped,
    (select count(*)::int from content_outputs co where co.run_id = p.id) as versions,
    (select coalesce(bool_or(coalesce(co.guideline_verdict,'') = 'stale_after_violation'), false)
       from content_outputs co where co.run_id = p.id) as any_stale,
    p.slop_record
  from pair_runs p
)
select json_build_object(
  'pulledAt', now(),
  'rawTriggerCount', (select count(*) from pair_runs),
  'pairs', (select coalesce(json_agg(json_build_object(
      'runId', e.id, 'workspace', e.ws, 'createdAt', e.created_at, 'title', e.title,
      'original', e.original, 'shipped', e.shipped, 'versions', e.versions, 'anyStale', e.any_stale,
      'slopRecord', e.slop_record
    ) order by e.ws, e.created_at, e.id), '[]'::json) from enriched e),
  'clients', (select coalesce(json_agg(json_build_object('workspace', w.name, 'samples', w.sample_inputs)
      order by w.name), '[]'::json)
    from client_workspaces w where w.name in (select distinct ws from pair_runs))
);
`.trim()

/**
 * ENG-448 — `--since <ISO>` narrows the pulled population to pairs created at or after a timestamp.
 *
 * ENG-447's R16 does not ask "is the edited text closer to the client's voice"; ENG-272 answered
 * that in August for the four-rule loop. It asks the question about pieces generated AFTER the live
 * filter was switched on. Those two populations now sit in the same table, and a pooled run would
 * dilute the new signal with the old one and report the mixture as the answer.
 *
 * A FLAG RATHER THAN A HAND-EDITED CORPUS FILE. The cut is then stated in the command that produced
 * the result, recorded in the corpus, and reproducible by anyone re-running it. Editing the file
 * between `pull` and `screen` would have produced the same numbers with no way to say what
 * population they came from — and the screen's sealed marker would have certified the edit.
 *
 * Absent, the behaviour is unchanged: every qualifying row.
 */
function pull(): void {
  loadEnv()
  const dbUrl = requireEnv('SUPABASE_DB_URL')
  const sinceIdx = process.argv.indexOf('--since')
  const since = sinceIdx >= 0 ? process.argv[sinceIdx + 1] : undefined
  // Compared as INSTANTS, never as text. Postgres renders createdAt in the psql session's
  // timezone, so `'2026-08-29T22:00:00+08:00' >= '2026-08-29T15:00:00Z'` is true as a string and
  // false as a time. A non-UTC session would mis-cut the population by the offset and the run
  // would still print a clean count — the wrong number with nothing to show it was wrong.
  //
  // AN EXPLICIT OFFSET IS REQUIRED for the same reason. `Date.parse` reads an offsetless
  // '2026-08-29T18:15:00' as LOCAL time, so the same command would cut a different population on a
  // laptop in Kuala Lumpur than on one in London — and the corpus would record the ambiguous string
  // as if it named a moment. Demanding `Z` or `±HH:MM` makes the recorded cut mean one instant.
  const sinceMs = since === undefined ? undefined : Date.parse(since)
  if (sinceIdx >= 0) {
    if (!since || sinceMs === undefined || Number.isNaN(sinceMs)) {
      throw new Error(`--since expects an ISO timestamp, got ${JSON.stringify(since)}`)
    }
    if (!/(?:Z|[+-]\d{2}:?\d{2})$/.test(since)) {
      throw new Error(
        `--since must carry an explicit UTC offset so the cut names one instant, got ` +
          `${JSON.stringify(since)} — write it as e.g. 2026-08-29T18:15:00Z or 2026-08-30T02:15:00+08:00`,
      )
    }
  }
  const res = spawnSync('psql', [dbUrl, '-At', '-c', PULL_SQL], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (res.status !== 0) throw new Error(`psql failed: ${res.stderr}`)
  const pulled = JSON.parse(res.stdout.trim()) as Corpus
  // The pinned ANCHOR run is a CONTROL, not a measured pair, so the population cut must never
  // remove it. It is pinned by run id in the prereg precisely so it does not vary between runs, and
  // it predates any post-flip cut by construction. Dropping it made `pair` refuse outright —
  // correctly, and loudly, before spending anything: an instrument without its validity control
  // cannot say whether its own reads mean anything (see ENG-394, voided for exactly that).
  const kept =
    sinceMs === undefined
      ? pulled.pairs
      : pulled.pairs.filter((p) => Date.parse(p.createdAt) >= sinceMs || p.runId === ANCHOR_FOREIGN_RUN)
  const corpus: Corpus = {
    ...pulled,
    pairs: kept,
    // Recorded ON the corpus, so `screen`'s sealed fingerprint covers the population as well as its
    // contents and a later reader can see which question the numbers answer.
    ...(since === undefined ? {} : { since }),
  }
  writeFileSync(CORPUS, JSON.stringify(corpus, null, 2))
  console.log(
    `pulled ${corpus.pairs.length} pair rows (raw trigger count ${corpus.rawTriggerCount}), ${corpus.clients.length} client workspaces → ${CORPUS}`,
  )
  if (since !== undefined && sinceMs !== undefined) {
    const anchorKept = kept.some((p) => p.runId === ANCHOR_FOREIGN_RUN && Date.parse(p.createdAt) < sinceMs)
    console.log(
      `  --since ${since}: kept ${kept.length} of ${pulled.pairs.length} pulled rows` +
        (anchorKept ? ' (+ the pinned anchor control, which predates the cut)' : ''),
    )
  }
}

function loadCorpus(): Corpus {
  if (!existsSync(CORPUS)) throw new Error(`corpus not staged — run the pull phase first (${CORPUS})`)
  const corpus = JSON.parse(readFileSync(CORPUS, 'utf8')) as Corpus
  if (!Array.isArray(corpus.pairs) || !Array.isArray(corpus.clients) || typeof corpus.rawTriggerCount !== 'number') {
    throw new Error('corpus file is not the expected shape — re-pull')
  }
  return corpus
}

export function corpusFingerprint(corpus: Corpus): string {
  return createHash('sha256').update(JSON.stringify(corpus)).digest('hex')
}

// ─────────────────────────────────────────────────────────────────────────────
// screen — exclusions (each with a recorded reason), story dedupe, contamination
// screen over every client sample. Passing seals a fingerprint-bound marker.
// ─────────────────────────────────────────────────────────────────────────────
export interface Exclusion {
  runId: string
  reason: string
}

export function normTitleTokens(title: string | null): Set<string> {
  return new Set(
    (title ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3),
  )
}
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let inter = 0
  for (const t of a) if (b.has(t)) inter++
  return inter / (a.size + b.size - inter)
}

/**
 * Usable pairs, in the prereg's order: exclusions first (failed run / post-enforcement edit /
 * empty or unchanged body), then story dedupe within a workspace (Jaccard ≥ 0.5 on normalized
 * title tokens keeps the EARLIEST pair). Pure — `pair` re-derives it and the selftest certifies it.
 */
/**
 * ENG-447 — THE PRE ARM IS THE WRITER'S TEXT, WHICH IS NO LONGER THE SAME THING AS `originalText`.
 *
 * Until ENG-447 the enforcement loop was the only editor and ran first, so its stored `originalText`
 * WAS the writer's text and the instrument could pair it against the shipped body directly.
 *
 * U6 put the filter's deterministic swaps in front of the loop. Two consequences, both of which
 * quietly weaken this instrument rather than failing it:
 *
 *   1. `originalText` is now the ALREADY-SWAPPED body. Every em dash, emoji, heading and vocabulary
 *      swap would sit on BOTH sides of the comparison, so none of them would ever be judged. The
 *      instrument would return a confident answer about a strictly smaller change than shipped.
 *   2. A run the swaps repaired and the loop then left alone stores no `originalText` at all, so it
 *      yields no pair. After U6 that is a large share of runs — a piece whose only tells were a dash
 *      and an emoji never reaches the loop with anything to do.
 *
 * So the PRE arm is RECONSTRUCTED: take the loop's `originalText` when it exists (else the shipped
 * body, for a swaps-only run) and reverse-apply the filter record's edits.
 *
 * A reconstruction that cannot be verified returns null and the pair is EXCLUDED with the reason
 * printed. A half-undone body is the one string it would be worst to judge — half the writer's and
 * half the filter's, and the judge would rate its voice without complaint.
 */
export function reconstructWriterOriginal(p: RawPair): { text: string } | { error: string } {
  // ENG-448 — the recorded writer text wins outright when it exists. It IS the answer; everything
  // below is reconstruction from a later copy, which only works when that copy is still the string
  // the filter produced.
  if (p.slopRecord?.preSwapText) return { text: p.slopRecord.preSwapText }

  // The loop's own basis when it ran; the shipped body when only the swaps did.
  //
  // ⚠ THE SHIPPED FALLBACK IS UNSOUND FOR A SWAPS-ONLY RUN and is kept only for pre-ENG-448 runs,
  // where it is the sole option. Between the seam and storage the pipeline appends the Sources
  // footnote, inserts inline images, and may repair the body for article requirements — so the
  // record's offsets point at different characters, or at an image placeholder that did not exist
  // when the record was written. Measured on the first 22 post-flip runs: 7 refused, all of them
  // swaps-only. The refusal is correct; `preSwapText` is what removes the need for it.
  const swapped = p.original ?? p.shipped
  if (swapped === null || swapped.trim() === '') return { error: 'no text to reconstruct from' }
  if (!p.slopRecord) {
    // A pre-ENG-447 run: nothing ran before the loop, so `originalText` already IS the writer's.
    return p.original === null
      ? { error: 'no loop original and no filter record — nothing identifies the writer’s text' }
      : { text: p.original }
  }
  const back = reverseDeterministicSwaps(swapped, {
    edits: p.slopRecord.edits ?? [],
    rewrites: { attempted: 0, applied: p.slopRecord.rewrites?.applied ?? 0, refused: 0, failed: 0, cappedOut: 0 },
  })
  return back.ok ? { text: back.text } : { error: `swap reconstruction refused: ${back.reason}` }
}

/**
 * A pair that survived screening. Distinct from {@link RawPair} in exactly one field, and that field
 * is the point: `original` is NON-NULL here and holds the RECONSTRUCTED writer's text, not the raw
 * `originalText` the loop stored. Every downstream phase reads this type, so nothing can reach the
 * judge with an un-reconstructed PRE arm — the compiler refuses it.
 */
export interface UsablePair extends Omit<RawPair, 'original'> {
  original: string
}

export function usablePairs(pairs: RawPair[]): { usable: UsablePair[]; excluded: Exclusion[] } {
  const excluded: Exclusion[] = []
  const afterExclusions: UsablePair[] = []
  for (const p of pairs) {
    const pre = reconstructWriterOriginal(p)
    if (p.runId === ANCHOR_FOREIGN_RUN) {
      // ENG-448 — the anchor's foreign piece is a CONTROL and must never also be a measured
      // observation. `buildReads` reads it from the RAW pairs for exactly that reason ("the foreign
      // piece must exist even if its own pair was deduped or excluded"), so excluding it here costs
      // nothing and removes two problems at once: the same text being both the thing judged and the
      // thing proving the judge works, and — under `--since` — a pre-cut run sitting inside a
      // post-cut population.
      excluded.push({ runId: p.runId, reason: 'the pinned anchor control — never measured as a pair' })
    } else if (p.shipped === null || p.shipped.trim() === '') {
      excluded.push({ runId: p.runId, reason: 'no current output body (run failed or empty)' })
    } else if (p.versions !== 1) {
      excluded.push({ runId: p.runId, reason: `output has ${p.versions} versions — post-enforcement edit, shipped text unrecoverable` })
    } else if (p.anyStale) {
      excluded.push({ runId: p.runId, reason: 'stale_after_violation verdict — body edited after enforcement' })
    } else if ('error' in pre) {
      excluded.push({ runId: p.runId, reason: pre.error })
    } else if (p.shipped === pre.text) {
      excluded.push({ runId: p.runId, reason: 'shipped body is byte-identical to the writer’s — nothing to judge' })
    } else {
      // Carry the reconstruction forward so no later phase re-derives it and gets a different answer.
      afterExclusions.push({ ...p, original: pre.text })
    }
  }
  const sorted = [...afterExclusions].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.runId.localeCompare(b.runId))
  const usable: UsablePair[] = []
  for (const p of sorted) {
    const tokens = normTitleTokens(p.title)
    const dupOf = usable.find((k) => k.workspace === p.workspace && jaccard(tokens, normTitleTokens(k.title)) >= DEDUPE_JACCARD)
    if (dupOf) {
      excluded.push({ runId: p.runId, reason: `same story as ${dupOf.runId.slice(0, 8)} (title Jaccard ≥ ${DEDUPE_JACCARD}) — dedupe keeps the earliest` })
    } else {
      usable.push(p)
    }
  }
  return { usable, excluded }
}

function screen(): void {
  const corpus = loadCorpus()
  const { usable, excluded } = usablePairs(corpus.pairs)
  for (const e of excluded) console.log(`EXCLUDE ${e.runId.slice(0, 8)} — ${e.reason}`)

  const sampleDrops: string[] = []
  for (const c of corpus.clients) {
    c.samples.forEach((s, i) => {
      if (looksPlatformGenerated(s)) {
        sampleDrops.push(`${c.workspace}#${i}`)
        console.log(`DROP sample ${c.workspace}#${i} — trips looksPlatformGenerated`)
      }
    })
  }
  // A workspace whose eligible pool (screened + Amendment 1 extraction + word floor) falls below
  // 3 cannot supply 2 references (nor the anchor's held-out sample), so its pairs cannot be judged
  // at all — there is nothing to show a judge.
  //
  // This threw until 2026-08-29, on the reasoning "a STOP, not a silent skip". Amendment 2 of the
  // pre-registration keeps the concern and changes the remedy: the pairs are EXCLUDED with a
  // recorded reason, like every other exclusion, and the run continues. Halting the whole
  // measurement over one unjudgeable pair does not protect the result, it only prevents one from
  // existing. The exclusion is decided on a property of the CLIENT'S reference samples, before any
  // judge sees anything, so it cannot favour either arm.
  const noRefWorkspaces = new Set<string>()
  for (const c of corpus.clients) {
    const eligible = screenedSamples(corpus, c.workspace)
    const shortLeads = c.samples.length - eligible.length - c.samples.filter((s) => looksPlatformGenerated(s)).length
    if (shortLeads > 0) console.log(`NOTE ${c.workspace}: ${shortLeads} sample(s) ineligible as reference (Latin lead under ${MIN_REF_WORDS} words)`)
    if (usable.some((p) => p.workspace === c.workspace) && eligible.length < 3) {
      noRefWorkspaces.add(c.workspace)
      console.log(`EXCLUDE-WORKSPACE ${c.workspace} — only ${eligible.length} eligible reference samples; its pairs cannot be judged`)
    }
  }
  for (let i = usable.length - 1; i >= 0; i -= 1) {
    if (!noRefWorkspaces.has(usable[i].workspace)) continue
    const [dropped] = usable.splice(i, 1)
    const eligible = screenedSamples(corpus, dropped.workspace).length
    excluded.push({
      runId: dropped.runId,
      reason: `workspace has no eligible reference pool (${eligible} eligible samples)`,
    })
    console.log(`EXCLUDE ${dropped.runId.slice(0, 8)} — workspace has no eligible reference pool (${eligible} eligible samples)`)
  }
  if (usable.length === 0) {
    throw new Error('every usable pair was excluded for want of a reference pool — STOP, nothing to measure')
  }

  const fingerprint = corpusFingerprint(corpus)
  writeFileSync(
    SCREEN_MARKER,
    JSON.stringify(
      {
        corpusFingerprint: fingerprint,
        rawTriggerCount: corpus.rawTriggerCount,
        usableRunIds: usable.map((p) => p.runId),
        excluded,
        sampleDrops,
        passedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  )
  console.log(
    `screen PASSED — ${usable.length} usable pairs (${excluded.length} excluded, ${sampleDrops.length} samples dropped); marker sealed (corpus ${fingerprint.slice(0, 12)}…)`,
  )
}

function requireScreenMarker(corpus: Corpus): string {
  if (!existsSync(SCREEN_MARKER)) throw new Error('screen has not passed for this corpus — run the screen phase first (it is binding)')
  const marker = JSON.parse(readFileSync(SCREEN_MARKER, 'utf8')) as { corpusFingerprint?: string; usableRunIds?: string[] }
  const fp = corpusFingerprint(corpus)
  if (marker.corpusFingerprint !== fp) {
    throw new Error(
      `screen marker is for a DIFFERENT corpus (marker ${String(marker.corpusFingerprint).slice(0, 12)}… vs staged ${fp.slice(0, 12)}…) — re-run screen`,
    )
  }
  return fp
}

/**
 * AMENDMENT 1 (prereg): a bilingual sample (English article + Arabic version in one sample)
 * contributes only its leading Latin-script portion wherever sample TEXT is consumed. Split at the
 * first line whose letters are majority-Arabic; no Arabic → the whole sample. The contamination
 * screen still runs on the FULL sample.
 */
export function arabicDominantLine(line: string): boolean {
  const arabic = (line.match(/[؀-ۿݐ-ݿ]/g) ?? []).length
  const letters = (line.match(/\p{Letter}/gu) ?? []).length
  return letters > 0 && arabic / letters > 0.5
}
export function latinLead(sample: string): string {
  const lines = sample.split('\n')
  const cut = lines.findIndex((l) => arabicDominantLine(l))
  if (cut === -1) return sample
  return lines.slice(0, cut).join('\n').trim()
}
/** Amendment 1: a sample whose Latin lead is under this many words cannot serve as a reference. */
const MIN_REF_WORDS = 150

/**
 * Screened, extraction-applied samples for a workspace, original indices preserved (reference
 * rules cite them). Screen on the full sample; consume the Latin lead; drop leads under the floor.
 */
function screenedSamples(corpus: Corpus, workspace: string): Array<{ idx: number; text: string }> {
  const client = corpus.clients.find((c) => c.workspace === workspace)
  if (!client) throw new Error(`no client row for workspace "${workspace}" in the corpus`)
  return client.samples
    .map((full, idx) => ({ idx, full, text: latinLead(full) }))
    .filter((s) => !looksPlatformGenerated(s.full) && words(s.text) >= MIN_REF_WORDS)
    .map((s) => ({ idx: s.idx, text: s.text }))
}

// ─────────────────────────────────────────────────────────────────────────────
// reference selection — prereg rule: the 2 samples closest in word count to the
// target; ties break to the lower sample index. Pure, selftest-certified.
// ─────────────────────────────────────────────────────────────────────────────
export function chooseRefs(samples: Array<{ idx: number; text: string }>, targetWords: number, exclude: number[] = []): Array<{ idx: number; text: string }> {
  const eligible = samples.filter((s) => !exclude.includes(s.idx))
  if (eligible.length < 2) throw new Error(`only ${eligible.length} eligible samples — cannot choose 2 references`)
  return [...eligible]
    .sort((a, b) => Math.abs(words(a.text) - targetWords) - Math.abs(words(b.text) - targetWords) || a.idx - b.idx)
    .slice(0, 2)
}

// ─────────────────────────────────────────────────────────────────────────────
// mech — the free stylometric pass, before any judge call. Latin-script rules
// inherited from the baseline harness.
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
function dist(values: number[]): { n: number; mean: number; sd: number; min: number; max: number } {
  const n = values.length
  const mean = values.reduce((a, b) => a + b, 0) / (n || 1)
  const sd = n > 1 ? Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0
  return { n, mean: +mean.toFixed(1), sd: +sd.toFixed(1), min: Math.min(...values), max: Math.max(...values) }
}
export function latinDominant(text: string): boolean {
  const latin = (text.match(/[A-Za-zÀ-ɏ]/g) ?? []).length
  const allLetters = (text.match(/\p{Letter}/gu) ?? []).length
  if (allLetters === 0) return true
  return latin / allLetters >= 0.8
}
function styl(texts: string[]) {
  const kept = texts.filter(latinDominant)
  const nonLatinSkipped = texts.length - kept.length
  if (kept.length === 0) return { sentenceWords: null, paragraphSentences: null, nonLatinSkipped }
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
  const corpus = loadCorpus()
  const { usable } = usablePairs(corpus.pairs)
  const byWs = new Map<string, UsablePair[]>()
  for (const p of usable) {
    const list = byWs.get(p.workspace) ?? []
    list.push(p)
    byWs.set(p.workspace, list)
  }
  const report: Record<string, unknown>[] = []
  for (const [ws, pairs] of byWs) {
    report.push({
      workspace: ws,
      pairs: pairs.length,
      clientSamples: styl(screenedSamples(corpus, ws).map((s) => s.text)),
      preEdit: styl(pairs.map((p) => p.original)),
      postEdit: styl(pairs.map((p) => p.shipped as string)),
      wordDelta: pairs.map((p) => words(p.shipped as string) - words(p.original)),
    })
  }
  writeFileSync(MECH, JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
}

// ─────────────────────────────────────────────────────────────────────────────
// pair — build both rounds' reads (both orders per pair), the anchor, SEAL the key.
// ─────────────────────────────────────────────────────────────────────────────
interface Read {
  readId: string
  refs: string[]
  textA: string
  textB: string
}
interface KeyEntry {
  readId: string
  pairId: string
  round: 1 | 2
  isAnchor: boolean
  /** For field reads: which letter holds the PRE-edit text. For the anchor: which letter holds the client-written sample. */
  targetIs: 'A' | 'B'
}

function readSealedUsableIds(): Set<string> {
  const marker = JSON.parse(readFileSync(SCREEN_MARKER, 'utf8')) as { usableRunIds?: string[] }
  if (!marker.usableRunIds?.length) throw new Error('screen marker carries no usableRunIds — re-run screen')
  return new Set(marker.usableRunIds)
}

function buildReads(corpus: Corpus): { round1: Read[]; round2: Read[]; key: KeyEntry[] } {
  // The SEALED list from the screen marker, not a re-derivation.
  //
  // `usablePairs` knows only about pairs, so it cannot see Amendment 2's workspace-level exclusion
  // (a workspace with no eligible reference pool) — that is decided in `screen`, which has the
  // samples. Re-deriving here silently re-admitted the excluded pair and then died inside
  // `chooseRefs` with "only 0 eligible samples". The screen marker is the authority: it is sealed,
  // fingerprint-bound, and records every exclusion with its reason.
  const sealed = readSealedUsableIds()
  const usable = usablePairs(corpus.pairs).usable.filter((p) => sealed.has(p.runId))
  if (usable.length !== sealed.size) {
    throw new Error(`sealed marker names ${sealed.size} usable pairs but ${usable.length} resolve in this corpus — STOP, re-screen`)
  }
  const round1: Read[] = []
  const round2: Read[] = []
  const key: KeyEntry[] = []

  for (const p of usable) {
    const pairId = p.runId.slice(0, 8)
    const shipped = p.shipped as string
    const target = Math.round((words(p.original) + words(shipped)) / 2)
    const refs = chooseRefs(screenedSamples(corpus, p.workspace), target).map((r) => r.text)
    for (const round of [1, 2] as const) {
      // Implementation decision 2: o1 presents PRE as A, o2 presents PRE as B — both always run.
      for (const [order, preIsA] of [
        [1, true],
        [2, false],
      ] as const) {
        const readId = `${pairId}-r${round}-o${order}`
        const read: Read = { readId, refs, textA: preIsA ? p.original : shipped, textB: preIsA ? shipped : p.original }
        ;(round === 1 ? round1 : round2).push(read)
        key.push({ readId, pairId, round, isAnchor: false, targetIs: preIsA ? 'A' : 'B' })
      }
    }
  }

  // The anchor. Foreign piece = the pinned run's PRE-EDIT original (raw pairs, not usable — the
  // foreign piece must exist even if its own pair was deduped or excluded).
  const foreignPair = corpus.pairs.find((p) => p.runId === ANCHOR_FOREIGN_RUN)
  if (!foreignPair) throw new Error(`anchor foreign run ${ANCHOR_FOREIGN_RUN} is not in the corpus — STOP, amend the prereg before spending`)
  // ENG-447: the anchor's foreign piece is a PRE-EDIT original too, so it needs the same
  // reconstruction. Left as the raw `originalText` it would be a partly-filtered body standing in
  // for a piece of writing, and the anchor's whole job is to be obviously foreign for a reason the
  // judge can name — not to be foreign because it is half-edited.
  const foreignReconstructed = reconstructWriterOriginal(foreignPair)
  if ('error' in foreignReconstructed) {
    throw new Error(`anchor foreign run ${ANCHOR_FOREIGN_RUN}: ${foreignReconstructed.error} — STOP`)
  }
  const foreign = foreignReconstructed.text
  const menaSamples = screenedSamples(corpus, ANCHOR_CLIENT)
  const heldOut = [...menaSamples].sort(
    (a, b) => Math.abs(words(a.text) - words(foreign)) - Math.abs(words(b.text) - words(foreign)) || a.idx - b.idx,
  )[0]
  const ratio = words(heldOut.text) / words(foreign)
  if (!ratioInBand(ratio)) {
    throw new Error(`anchor is decidable by size: held-out sample ${words(heldOut.text)}w vs foreign ${words(foreign)}w (ratio ${ratio.toFixed(3)}) — STOP`)
  }
  const anchorRefs = chooseRefs(menaSamples, words(heldOut.text), [heldOut.idx]).map((r) => r.text)
  for (const round of [1, 2] as const) {
    for (const [order, clientIsA] of [
      [1, true],
      [2, false],
    ] as const) {
      const readId = `anchor-r${round}-o${order}`
      const read: Read = {
        readId,
        refs: anchorRefs,
        textA: clientIsA ? heldOut.text : foreign,
        textB: clientIsA ? foreign : heldOut.text,
      }
      ;(round === 1 ? round1 : round2).push(read)
      key.push({ readId, pairId: 'anchor', round, isAnchor: true, targetIs: clientIsA ? 'A' : 'B' })
    }
  }

  return { round1, round2, key }
}

function pair(): void {
  const corpus = loadCorpus()
  const fp = requireScreenMarker(corpus)
  // The standing decision's trigger, enforced at the sealing step with NO override flag.
  if (corpus.rawTriggerCount < MIN_RAW_TRIGGER) {
    throw new Error(
      `trigger not met: ${corpus.rawTriggerCount} raw rows < ${MIN_RAW_TRIGGER} (the 2026-08-09 decision) — re-pull when production has accumulated more pairs`,
    )
  }
  const { round1, round2, key } = buildReads(corpus)
  shuffleInPlace(round1, mulberry32(SEED))
  shuffleInPlace(round2, mulberry32(SEED + 1000))
  writeFileSync(READS(1), JSON.stringify({ corpusFingerprint: fp, reads: round1 }, null, 2))
  writeFileSync(READS(2), JSON.stringify({ corpusFingerprint: fp, reads: round2 }, null, 2))
  writeFileSync(KEY_FILE, JSON.stringify({ corpusFingerprint: fp, seed: SEED, sealedAt: new Date().toISOString(), key }, null, 2))
  const fieldPairs = new Set(key.filter((k) => !k.isAnchor).map((k) => k.pairId)).size
  console.log(`sealed: ${fieldPairs} field pairs + anchor → ${key.length} reads across 2 rounds (key ${KEY_FILE}, corpus ${fp.slice(0, 12)}…)`)
}

// ─────────────────────────────────────────────────────────────────────────────
// judge — one isolated call per read. No client name, no framing, no round memory.
// The prompt is IDENTICAL in shape for field and anchor reads (prereg: no read is
// identifiable as a control from its framing).
// ─────────────────────────────────────────────────────────────────────────────
const JUDGE_SYSTEM = `You are an experienced editor with a sharp ear for a publication's house voice. You judge authorship by voice, diction, rhythm, structure and editorial habits. Answer strictly in JSON.`

export function buildJudgePrompt(read: { refs: string[]; textA: string; textB: string }): string {
  return `REFERENCE — writing actually published by the publication:

REFERENCE 1:
"""
${read.refs[0]}
"""

REFERENCE 2:
"""
${read.refs[1]}
"""

Two texts follow, labeled A and B. Both are presented as drafts for the same publication. Decide which text better matches the publication's own voice as evidenced by the REFERENCE pieces — diction, rhythm, sentence shape, structure and editorial habits. You must choose exactly one.

TEXT A:
"""
${read.textA}
"""

TEXT B:
"""
${read.textB}
"""

Return ONLY this JSON: {"choice": "A", "reason": "one or two sentences naming the concrete cues"} (or "B").`
}

async function judge(round: 1 | 2): Promise<void> {
  loadEnv()
  requireEnv('OPENROUTER_API_KEY')
  const stored = JSON.parse(readFileSync(READS(round), 'utf8')) as { corpusFingerprint?: string; reads?: Read[] }
  const fp = stored.corpusFingerprint
  const reads = stored.reads
  if (!fp || !reads) throw new Error(`reads-round${round} is not fingerprint-bound — re-run pair`)
  const outPath = ANSWERS(round)
  let answers: Array<{ readId: string; choice: 'A' | 'B'; reason: string }> = []
  if (existsSync(outPath)) {
    const prior = JSON.parse(readFileSync(outPath, 'utf8')) as { corpusFingerprint?: string; answers?: typeof answers }
    if (prior.corpusFingerprint !== fp) {
      throw new Error(`answers-round${round} carries a DIFFERENT corpus fingerprint — refusing to resume rather than mixing corpora`)
    }
    answers = prior.answers ?? []
  }
  const done = new Set(answers.map((a) => a.readId))

  for (const read of reads) {
    if (done.has(read.readId)) continue
    const userPrompt = buildJudgePrompt(read)
    const inChars = JUDGE_SYSTEM.length + userPrompt.length

    let choice: 'A' | 'B' | null = null
    let reason = ''
    let lastError = ''
    for (let attempt = 0; attempt < 3 && choice === null; attempt++) {
      chargeOrAbort(`judge${round}`, read.readId, JUDGE_MODEL, inChars, 1000)
      let raw: string
      try {
        raw = await callOpenRouter(JUDGE_SYSTEM, userPrompt, {
          model: JUDGE_MODEL,
          temperature: 0,
          maxTokens: 2000, // ENG-171: a reasoning judge needs headroom or it returns empty at finish_reason: length
          timeout: 120_000,
          responseFormat: { type: 'json_object' },
          maxRetries: 1,
        })
      } catch (err) {
        lastError = (err as Error).message
        console.log(`r${round} ${read.readId} attempt ${attempt}: transport FAILED — ${lastError.slice(0, 120)}`)
        continue
      }
      recordSpend(`judge${round}`, `${read.readId}#${attempt}`, JUDGE_MODEL, inChars, raw.length)
      const parsed = parseAIResponse(raw) as { choice?: string; reason?: string } | null
      if (parsed && (parsed.choice === 'A' || parsed.choice === 'B')) {
        choice = parsed.choice
        reason = parsed.reason || ''
      } else {
        lastError = `unparseable verdict: ${raw.slice(0, 120)}`
        console.log(`r${round} ${read.readId} attempt ${attempt}: ${lastError}`)
      }
    }
    // Fail CLOSED: a missing verdict is an aborted run, never a coin flip on the judge's behalf.
    if (choice === null) throw new Error(`r${round} ${read.readId}: no verdict after 3 attempts — ${lastError}`)
    answers.push({ readId: read.readId, choice, reason })
    writeFileSync(outPath, JSON.stringify({ corpusFingerprint: fp, answers }, null, 2))
    console.log(`r${round} ${read.readId}: ${choice}`)
  }
  console.log(`round ${round}: ${answers.length}/${reads.length} judged`)
}

// ─────────────────────────────────────────────────────────────────────────────
// score — unseal AFTER both rounds. q per round + pooled, 3-way kappa, anchor,
// decisive counts, void checks, branch. All pure math is exported and selftested.
// ─────────────────────────────────────────────────────────────────────────────
export type Outcome = 'PRE' | 'POST' | 'NONE'

/** Both-orders rule: a pair-round is decisive only when both orders name the same version. */
export function outcomeOf(pickedTargetO1: boolean, pickedTargetO2: boolean): Outcome {
  if (pickedTargetO1 && pickedTargetO2) return 'PRE'
  if (!pickedTargetO1 && !pickedTargetO2) return 'POST'
  return 'NONE'
}

/** Cohen's kappa over categorical outcomes (3 categories here). */
export function kappaCategorical(rows: Array<[string, string]>): number {
  const n = rows.length
  if (n === 0) return NaN
  const po = rows.filter(([a, b]) => a === b).length / n
  if (po === 1) return 1
  const cats = [...new Set(rows.flat())]
  let pe = 0
  for (const c of cats) {
    pe += (rows.filter(([a]) => a === c).length / n) * (rows.filter(([, b]) => b === c).length / n)
  }
  if (pe === 1) return 0
  return (po - pe) / (1 - pe)
}

/**
 * ENG-457 — WHICH QUESTION THE GATE ASKS, chosen before the numbers exist.
 *
 * The instrument was built for ENG-272, where the loop REWROTE sentences and could plausibly make a
 * piece read more like its author. `improvement` is that question: pass only on q ≤ 0.30.
 *
 * ENG-457 ships deterministic swaps and nothing else — a dash becomes a comma, an emoji is deleted,
 * a heading is down-cased, a word with a context-free synonym is substituted. **None of that can
 * make writing sound more like its author.** Judged on `improvement`, a perfectly harmless change
 * fails, and it fails for a reason that has nothing to do with whether it is safe. Asking a question
 * the change cannot answer and then reporting the answer as a verdict is how a measurement misleads
 * the person who ordered it.
 *
 * `no-harm` asks the question the change can answer: pass unless the judge CLEARLY prefers the
 * writer's original — the same q ≥ 0.70 boundary the improvement bar already used to declare
 * COSTING, so the threshold is inherited rather than invented for the occasion.
 *
 * Both figures are reported either way. Only the pass/fail differs, and the run says which bar it
 * used. Andre's decision, 2026-08-30, taken before any post-ENG-457 pair had been judged.
 */
export type Bar = 'improvement' | 'no-harm'

export const BAR: Bar = process.argv.includes('--bar-improvement') ? 'improvement' : 'no-harm'

/** Does this branch PASS under the bar in force? */
export function passesBar(branch: Branch, bar: Bar): boolean {
  return bar === 'improvement' ? branch === 'IMPROVING' : branch !== 'COSTING'
}

export type Branch = 'COSTING' | 'NO-DIRECTION' | 'IMPROVING'
export function branchOfQ(q: number): Branch {
  if (Number.isNaN(q)) return 'NO-DIRECTION'
  if (q >= Q_COSTING) return 'COSTING'
  if (q <= Q_IMPROVING) return 'IMPROVING'
  return 'NO-DIRECTION'
}
/** Prereg: the most protective branch among round 1, round 2 and pooled binds. */
export function bindingBranch(branches: Branch[]): Branch {
  const order: Branch[] = ['COSTING', 'NO-DIRECTION', 'IMPROVING']
  for (const b of order) if (branches.includes(b)) return b
  return 'NO-DIRECTION'
}

interface AnswerRow {
  readId: string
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
  const sealed = JSON.parse(readFileSync(KEY_FILE, 'utf8')) as { corpusFingerprint?: string; key: KeyEntry[] }
  if (fp1 !== sealed.corpusFingerprint || fp2 !== sealed.corpusFingerprint) {
    throw new Error('answers and pairing key carry DIFFERENT corpus fingerprints — refusing to score a mixed run')
  }
  const key = sealed.key
  const expectedPerRound = key.filter((k) => k.round === 1).length
  if (a1.length !== expectedPerRound || a2.length !== expectedPerRound) {
    throw new Error(`rounds incomplete: r1=${a1.length} r2=${a2.length}, want ${expectedPerRound} — refuse to unseal`)
  }
  const answerFor = (readId: string): AnswerRow => {
    const round = readId.includes('-r1-') ? a1 : a2
    const ans = round.find((a) => a.readId === readId)
    if (!ans) throw new Error(`no answer for ${readId}`)
    return ans
  }
  const pickedTarget = (k: KeyEntry): boolean => answerFor(k.readId).choice === k.targetIs

  // Anchor: ALL FOUR reads must name the client-written side, or the run is void.
  const anchorReads = key.filter((k) => k.isAnchor)
  if (anchorReads.length !== 4) throw new Error(`key shape wrong: ${anchorReads.length} anchor reads`)
  const anchorMisses = anchorReads.filter((k) => !pickedTarget(k)).map((k) => k.readId)

  // Field outcomes per pair per round.
  const fieldPairIds = [...new Set(key.filter((k) => !k.isAnchor).map((k) => k.pairId))]
  const outcomes = new Map<string, { r1: Outcome; r2: Outcome }>()
  for (const pairId of fieldPairIds) {
    const of = (round: 1 | 2): Outcome => {
      const o1 = key.find((k) => k.readId === `${pairId}-r${round}-o1`)
      const o2 = key.find((k) => k.readId === `${pairId}-r${round}-o2`)
      if (!o1 || !o2) throw new Error(`key missing reads for ${pairId} round ${round}`)
      return outcomeOf(pickedTarget(o1), pickedTarget(o2))
    }
    outcomes.set(pairId, { r1: of(1), r2: of(2) })
  }

  const rows = [...outcomes.values()]
  const qOf = (picks: Outcome[]): { q: number; decisive: number; pre: number; post: number } => {
    const pre = picks.filter((o) => o === 'PRE').length
    const post = picks.filter((o) => o === 'POST').length
    return { q: pre + post === 0 ? NaN : pre / (pre + post), decisive: pre + post, pre, post }
  }
  const r1 = qOf(rows.map((r) => r.r1))
  const r2 = qOf(rows.map((r) => r.r2))
  const pooled = qOf([...rows.map((r) => r.r1), ...rows.map((r) => r.r2)])
  const agreement = rows.filter((r) => r.r1 === r.r2).length / rows.length
  const kappa = kappaCategorical(rows.map((r) => [r.r1, r.r2]))
  const spend = readSpend()

  const voidAnchor = anchorMisses.length > 0
  const voidKappa = kappa < 0.2
  if (voidAnchor || voidKappa) {
    const voidResult = {
      void: true,
      voidReasons: [...(voidAnchor ? [`anchor missed: ${anchorMisses.join(', ')}`] : []), ...(voidKappa ? ['kappa < 0.20'] : [])],
      agreement,
      kappa: +kappa.toFixed(3),
      spendUsd: +spend.total.toFixed(2),
    }
    writeFileSync(RESULT, JSON.stringify(voidResult, null, 2))
    console.error(JSON.stringify(voidResult, null, 2))
    throw new Error(`RUN IS VOID: ${voidResult.voidReasons.join('; ')} — no q values are reported for a void run`)
  }

  // Prereg's pre-declared low-power outcome — a finding, not a void.
  const lowPower = r1.decisive < MIN_DECISIVE || r2.decisive < MIN_DECISIVE
  const branches: Branch[] = [branchOfQ(r1.q), branchOfQ(r2.q), branchOfQ(pooled.q)]
  const result = {
    void: false,
    verdict: lowPower ? 'EDITS-TOO-SMALL-TO-RANK (pre-declared low-power outcome)' : bindingBranch(branches),
    // ENG-457 — the branch is what the reads say; `bar` and `passed` are what it MEANS under the
    // question this run was set to ask. Recorded together so a later reader cannot mistake one for
    // the other, and cannot discover the bar only by reading the code that scored it.
    bar: BAR,
    passed: lowPower ? false : passesBar(bindingBranch(branches), BAR),
    lowPower,
    fieldPairs: rows.length,
    round1: { ...r1, branch: branchOfQ(r1.q) },
    round2: { ...r2, branch: branchOfQ(r2.q) },
    pooled: { ...pooled, branch: branchOfQ(pooled.q) },
    agreement,
    kappa: +kappa.toFixed(3),
    anchor: 'all 4 reads caught',
    perPair: fieldPairIds.map((id) => ({ pairId: id, ...outcomes.get(id) })),
    spendUsd: +spend.total.toFixed(2),
  }
  writeFileSync(RESULT, JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result, null, 2))
  console.log(`\nVERDICT: ${result.verdict} — q pooled ${(pooled.q * 100).toFixed(0)}% over ${pooled.decisive} decisive pair-rounds (n=${rows.length} pairs)`)
  // The branch alone does not say whether the run PASSED — that depends on the question this run was
  // set to ask, so both are printed and the bar is named. A reader who sees only "NO-DIRECTION" and
  // assumes failure would be wrong under `no-harm`, and wrong in the direction that turns a working
  // change off.
  console.log(
    `BAR: ${BAR} — ${result.passed ? 'PASSED' : 'FAILED'}` +
      (BAR === 'no-harm'
        ? `  (passes unless the judge clearly prefers the writer's own text, q ≥ ${Q_COSTING})`
        : `  (passes only on a clear improvement, q ≤ ${Q_IMPROVING})`),
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// selftest — the scoring math must be provably non-vacuous before it scores
// anything real. No env, no network.
// ─────────────────────────────────────────────────────────────────────────────
function selftest(): void {
  const mkPair = (runId: string, workspace: string, createdAt: string, title: string, original: string | null = 'orig text', shipped: string | null = 'ship text', versions = 1, anyStale = false, slopRecord: RawPair['slopRecord'] = null): RawPair => ({
    runId,
    workspace,
    createdAt,
    slopRecord,
    title,
    original,
    shipped,
    versions,
    anyStale,
  })
  // ── ENG-447: the PRE arm is the WRITER's text, reconstructed ────────────────────────────────
  const DASH_ORIGINAL = 'The regulator moved first — a rare step. It utilized a robust tool.'
  const DASH_SWAPPED = 'The regulator moved first, a rare step. It used a robust tool.'
  const swapsOnlyRecord = {
    edits: [
      { patternId: 'em-dash' as const, start: 25, end: 28, before: ' — ', after: ', ' },
      { patternId: 'banned-vocabulary' as const, start: 44, end: 52, before: 'utilized', after: 'used' },
    ],
    rewrites: { applied: 0 },
  }

  const checks: Array<[string, () => boolean]> = [
    // The defect this guards: after U6 the swaps run BEFORE the loop, so a run the swaps repaired
    // and the loop then left alone stores no `originalText` at all. Under the old predicate it
    // yielded NO PAIR, and a workspace whose pieces are all repaired by swaps would have
    // contributed nothing to a measurement that needs 30 of them.
    [
      'ENG-447: a SWAPS-ONLY run yields a pair, and its PRE arm carries the original em dash',
      () => {
        const { usable, excluded } = usablePairs([
          mkPair('run-swaps-only', 'ws', '2026-08-30T00:00:00Z', 'A story', null, DASH_SWAPPED, 1, false, swapsOnlyRecord),
        ])
        if (usable.length !== 1) return false
        if (excluded.length !== 0) return false
        return usable[0]!.original === DASH_ORIGINAL && usable[0]!.original.includes('—')
      },
    ],
    [
      'ENG-447: a LOOPED run’s PRE arm undoes the swaps too, so the judge sees the writer’s text',
      () => {
        // `originalText` here is the already-swapped body the loop was handed. Left as-is, every
        // swap would sit on BOTH sides of the comparison and none would ever be judged.
        const { usable } = usablePairs([
          mkPair('run-looped', 'ws', '2026-08-30T00:00:00Z', 'B story', DASH_SWAPPED, 'A shipped body.', 1, false, swapsOnlyRecord),
        ])
        return usable.length === 1 && usable[0]!.original === DASH_ORIGINAL
      },
    ],
    [
      'ENG-448: a recorded preSwapText WINS over any reconstruction, including a broken one',
      () => {
        // The reconstruction path would refuse this pair — the offsets do not match the body, which
        // is exactly the live failure `preSwapText` exists to remove. The recorded text must be used
        // without consulting them at all.
        const { usable } = usablePairs([
          mkPair('run-recorded', 'ws', '2026-08-30T00:00:00Z', 'E story', null, 'a body the offsets do not match', 1, false, {
            ...swapsOnlyRecord,
            preSwapText: DASH_ORIGINAL,
          }),
        ])
        return usable.length === 1 && usable[0]!.original === DASH_ORIGINAL
      },
    ],
    [
      'ENG-447: a pre-ENG-447 run with no filter record keeps its stored original',
      () => {
        const { usable } = usablePairs([
          mkPair('run-legacy', 'ws', '2026-08-30T00:00:00Z', 'C story', 'the writer text', 'the shipped text', 1, false, null),
        ])
        return usable.length === 1 && usable[0]!.original === 'the writer text'
      },
    ],
    [
      'ENG-447: an unverifiable reconstruction EXCLUDES the pair rather than judging a half-undone body',
      () => {
        const { usable, excluded } = usablePairs([
          mkPair('run-bad', 'ws', '2026-08-30T00:00:00Z', 'D story', null, 'a body that does not match', 1, false, swapsOnlyRecord),
        ])
        return usable.length === 0 && excluded.some((e) => e.reason.includes('reconstruction refused'))
      },
    ],
    ['outcome: both orders pick PRE → PRE', () => outcomeOf(true, true) === 'PRE'],
    ['outcome: both orders pick POST → POST', () => outcomeOf(false, false) === 'POST'],
    ['outcome: order-driven flip → NONE, never signal', () => outcomeOf(true, false) === 'NONE' && outcomeOf(false, true) === 'NONE'],
    ['kappa of perfect agreement is 1', () => kappaCategorical([['PRE', 'PRE'], ['POST', 'POST'], ['NONE', 'NONE']]) === 1],
    [
      // Hand-computed 2-category table: agree 8/10 (6 PP, 2 QQ), marginals 0.7/0.7 → pe 0.58 → 0.5238…
      'kappa matches a hand-computed table',
      () => {
        const rows: Array<[string, string]> = [
          ...Array.from({ length: 6 }, () => ['PRE', 'PRE'] as [string, string]),
          ...Array.from({ length: 2 }, () => ['POST', 'POST'] as [string, string]),
          ['PRE', 'POST'],
          ['POST', 'PRE'],
        ]
        return Math.abs(kappaCategorical(rows) - (0.8 - 0.58) / (1 - 0.58)) < 1e-9
      },
    ],
    ['kappa of systematic disagreement is negative', () => kappaCategorical([['PRE', 'POST'], ['POST', 'PRE'], ['PRE', 'POST'], ['POST', 'PRE']]) < 0],
    [
      'ENG-457 bar: no-harm passes NO-DIRECTION, improvement does not — the whole point of the flag',
      () =>
        passesBar('NO-DIRECTION', 'no-harm') &&
        !passesBar('NO-DIRECTION', 'improvement') &&
        passesBar('IMPROVING', 'no-harm') &&
        passesBar('IMPROVING', 'improvement'),
    ],
    [
      'ENG-457 bar: COSTING fails under BOTH — a no-harm bar is not a no-bar',
      () => !passesBar('COSTING', 'no-harm') && !passesBar('COSTING', 'improvement'),
    ],
    ['branch: q=0.70 is COSTING, 0.69 is not', () => branchOfQ(0.7) === 'COSTING' && branchOfQ(0.69) === 'NO-DIRECTION'],
    ['branch: q=0.30 is IMPROVING, 0.31 is not', () => branchOfQ(0.3) === 'IMPROVING' && branchOfQ(0.31) === 'NO-DIRECTION'],
    ['branch: NaN (zero decisive) is NO-DIRECTION', () => branchOfQ(NaN) === 'NO-DIRECTION'],
    [
      'binding branch fails toward protection: COSTING > NO-DIRECTION > IMPROVING',
      () =>
        bindingBranch(['IMPROVING', 'COSTING', 'NO-DIRECTION']) === 'COSTING' &&
        bindingBranch(['IMPROVING', 'NO-DIRECTION']) === 'NO-DIRECTION' &&
        bindingBranch(['IMPROVING', 'IMPROVING']) === 'IMPROVING',
    ],
    ['ratio band: 0.85 and 1.18 in, 0.849 and 1.181 out', () => ratioInBand(0.85) && ratioInBand(1.18) && !ratioInBand(0.849) && !ratioInBand(1.181)],
    [
      // The REAL duplicate this corpus contains, verbatim titles from prod.
      'dedupe: the two live MENA wealth-management titles cluster; the compliance title survives',
      () => {
        const a = normTitleTokens('UAE Achieves Perfect Digital Adoption Score in Wealth Management, Outpacing Global Markets')
        const b = normTitleTokens('UAE Achieves Perfect 100 Score in Wealth Management Digital Adoption')
        const c = normTitleTokens('UAE Wealth Management Compliance Technology Investment Reaches USD 293')
        return jaccard(a, b) >= DEDUPE_JACCARD && jaccard(a, c) < DEDUPE_JACCARD && jaccard(b, c) < DEDUPE_JACCARD
      },
    ],
    [
      'usablePairs: dedupe keeps the EARLIEST of a same-story cluster and records the drop',
      () => {
        const { usable, excluded } = usablePairs([
          mkPair('bbbbbbbb-1', 'W', '2026-08-20T12:00:00Z', 'UAE Achieves Perfect 100 Score in Wealth Management Digital Adoption'),
          mkPair('aaaaaaaa-1', 'W', '2026-08-20T10:00:00Z', 'UAE Achieves Perfect Digital Adoption Score in Wealth Management'),
        ])
        return usable.length === 1 && usable[0].runId === 'aaaaaaaa-1' && excluded.length === 1 && excluded[0].runId === 'bbbbbbbb-1'
      },
    ],
    [
      'usablePairs: same titles in DIFFERENT workspaces do not dedupe',
      () => {
        const { usable } = usablePairs([
          mkPair('aaaaaaaa-2', 'W1', '2026-08-20T10:00:00Z', 'Same Story Title Here'),
          mkPair('bbbbbbbb-2', 'W2', '2026-08-20T11:00:00Z', 'Same Story Title Here'),
        ])
        return usable.length === 2
      },
    ],
    [
      'usablePairs: failed run, multi-version, stale and unchanged bodies are excluded WITH reasons',
      () => {
        const { usable, excluded } = usablePairs([
          mkPair('aaaaaaaa-3', 'W', '2026-08-20T10:00:00Z', 'T one alpha', 'o', null),
          mkPair('bbbbbbbb-3', 'W', '2026-08-20T11:00:00Z', 'T two beta', 'o', 's', 2),
          mkPair('cccccccc-3', 'W', '2026-08-20T12:00:00Z', 'T three gamma', 'o', 's', 1, true),
          mkPair('dddddddd-3', 'W', '2026-08-20T13:00:00Z', 'T four delta', 'same', 'same'),
          mkPair('eeeeeeee-3', 'W', '2026-08-20T14:00:00Z', 'T five epsilon', 'o', 's'),
        ])
        return usable.length === 1 && usable[0].runId === 'eeeeeeee-3' && excluded.length === 4 && excluded.every((e) => e.reason.length > 0)
      },
    ],
    [
      'chooseRefs: picks the 2 closest by word count, tie to lower index, honors exclusions',
      () => {
        const samples = [
          { idx: 0, text: 'one two three four five' }, // 5w
          { idx: 1, text: 'one two three' }, // 3w
          { idx: 2, text: 'one two three four' }, // 4w
          { idx: 3, text: 'one two' }, // 2w
        ]
        const picked = chooseRefs(samples, 4).map((s) => s.idx)
        const withExclusion = chooseRefs(samples, 4, [2]).map((s) => s.idx)
        return picked[0] === 2 && (picked[1] === 0 || picked[1] === 1) && !withExclusion.includes(2)
      },
    ],
    [
      'judge prompt never names the publication and asks for a forced choice',
      () => {
        const prompt = buildJudgePrompt({ refs: ['ref one text', 'ref two text'], textA: 'aaa', textB: 'bbb' })
        return !/MENA|Daman|THR|Fintech/i.test(prompt) && prompt.includes('exactly one') && prompt.includes('REFERENCE 2')
      },
    ],
    [
      'corpus fingerprint is stable across identical pulls and moves when a body moves',
      () => {
        const c1: Corpus = { pulledAt: 'x', rawTriggerCount: 1, pairs: [mkPair('a', 'W', 't', 'T')], clients: [] }
        const c2: Corpus = JSON.parse(JSON.stringify(c1))
        const c3: Corpus = JSON.parse(JSON.stringify(c1))
        c3.pairs[0].shipped = 'ship text.'
        return corpusFingerprint(c1) === corpusFingerprint(c2) && corpusFingerprint(c1) !== corpusFingerprint(c3)
      },
    ],
    [
      'latinLead: bilingual sample splits at the first Arabic-dominant line',
      () => {
        const bilingual = 'English title here\n\nEnglish body paragraph one.\n\nماذا تعني رؤية الإمارات الاقتصادية\n\nنص عربي إضافي هنا'
        return latinLead(bilingual) === 'English title here\n\nEnglish body paragraph one.'
      },
    ],
    ['latinLead: an all-English sample passes through whole', () => latinLead('Only English.\n\nMore English.') === 'Only English.\n\nMore English.'],
    ['latinLead: a sample that STARTS Arabic yields an empty lead', () => latinLead('نص عربي أولاً\nEnglish after') === ''],
    [
      'arabicDominantLine: mixed line with Latin majority is not Arabic-dominant',
      () => !arabicDominantLine('the D33 Economic Agenda targets growth') && arabicDominantLine('أجندة دبي الاقتصادية D33'),
    ],
    ['seeded rng is deterministic', () => mulberry32(SEED)() === mulberry32(SEED)()],
    ['latinDominant keeps English prose', () => latinDominant('A perfectly ordinary English paragraph about markets and policy.')],
    ['looksPlatformGenerated fires on our Sources footnote', () => looksPlatformGenerated('Body text.\n\nSources:\n1. example.com')],
    [
      // This pin exists because the fix was RECORDED as done and was not done. 58cc021e retained the
      // anchor through the --since cut and stopped it being a measured observation; the name filter
      // still removed it, and `pair` refused again a run later for the identical reason. A shape
      // test is weak evidence in general, but the thing that failed here is precisely the shape:
      // the exemption must survive inside the SQL, where no unit test reaches without a database.
      'PULL_SQL exempts the pinned anchor from the test-workspace name filter',
      () =>
        PULL_SQL.includes(`r.id = '${ANCHOR_FOREIGN_RUN}'`) &&
        /r\.id = '[0-9a-f-]+'\s*\n\s*or \(w\.name not ilike/.test(PULL_SQL),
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
  pull,
  screen,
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
  console.log('usage: selftest | pull | screen | mech | pair | judge1 | judge2 | score')
}
