/**
 * ENG-171 U3 — blind human labels: parsing, agreement, and ground truth.
 *
 * PURE. No network, no filesystem — the caller reads the files. Same split as
 * `claim-check-measure.ts` and for the same reason.
 *
 * WHAT GROUND TRUTH IS HERE, AND WHAT IT IS NOT
 * ---------------------------------------------
 * Three people label the same 44 items independently and blind. The majority is ground truth. Where
 * they SPLIT is not noise to be averaged away — it is the finding that the line is genuinely blurry
 * on that item, and U4 reports the judge's behavior on those items separately (R4).
 *
 * This deliberately does NOT resolve disagreement by discussion, re-labelling, or deferring to the
 * most senior labeler. People accept a plausible answer they are shown; a reconciliation round would
 * converge the three sets toward whoever spoke first, and a converged set that was never
 * independent measures agreement with that person rather than agreement about the articles.
 *
 * Plan: docs/plans/2026-07-25-005-fix-eng171-claim-check-calibration-plan.md (U3, R4, KTD6).
 */

// ── Packet ordering ─────────────────────────────────────────────────────────────────────────────

/**
 * How many items must separate a twin pair in the packet.
 *
 * A plain shuffle is not enough. The first one produced a pair TWO apart, and two near-identical
 * articles two apart are not blind in any useful sense: a labeler scrolls past them, notices, diffs
 * them, and finds the mutation. That label then measures their ability to diff two documents rather
 * than whether the piece is supported by its sources — which is a different and much easier task
 * than the one the judge faces, so it would bias ground truth toward "the twin is detectable".
 *
 * Eight is chosen because these are long articles: at ~4,000 characters each, eight items is far
 * enough that the pair is not on screen together and not fresh in memory. The pairing is still
 * discoverable by someone deliberately looking, which the briefing addresses directly rather than
 * pretending the packet makes it impossible.
 */
export const MIN_TWIN_SEPARATION = 8

/** mulberry32 — a small deterministic PRNG. Not cryptographic; it only has to be reproducible. */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Order the packet so no twin pair lands within {@link MIN_TWIN_SEPARATION} of its partner.
 *
 * Built by construction rather than by shuffle-then-repair: at each position, choose randomly among
 * the remaining items whose partner is not among the last `separation - 1` placed. Deterministic
 * given the seed, so the answer key is re-derivable if it is ever lost.
 *
 * The fallback matters. If every remaining item is constrained — which happens toward the tail,
 * where only twins of recently-placed items are left — it places the item whose partner is FURTHEST
 * back rather than failing. A hard failure here would leave no packet at all; a slightly-short gap
 * on one late pair is a smaller cost, and `minTwinGap` reports what was actually achieved rather
 * than letting the caller assume the constraint held.
 */
export function orderPacket<T>(
  items: T[],
  partnerOf: (item: T) => string | undefined,
  idOf: (item: T) => string,
  seed: number,
  separation = MIN_TWIN_SEPARATION,
): T[] {
  // The greedy pass below can paint itself into a corner in the tail — the last few slots holding
  // only twins of recently-placed items — and fall back to a short gap. Measured across 40 seeds it
  // happened on a minority of them, landing as low as 6.
  //
  // Retry rather than accept it, and rather than switch to a construction that GUARANTEES the gap:
  // the obvious such construction (place partner i at slots k and k+n/2) yields a fixed offset
  // between every pair, which is a pattern a labeler could notice once and then use to pair the
  // whole packet. A short gap on one pair is a local leak; a constant offset is a global one.
  //
  // Deterministic: attempts are derived from the caller's seed, so the packet order — and therefore
  // the answer key — is still reproducible from the seed alone.
  let best: T[] | null = null
  let bestGap = -1
  for (let attempt = 0; attempt < 64; attempt++) {
    const candidate = orderPacketOnce(items, partnerOf, idOf, seed + attempt * 7919, separation)
    const g = minTwinGap(candidate, partnerOf, idOf)
    if (g >= separation) return candidate
    if (g > bestGap) {
      bestGap = g
      best = candidate
    }
  }
  // Genuinely infeasible (too few items for the separation) — return the best found and let the
  // caller report the achieved gap rather than silently implying the constraint held.
  return best as T[]
}

/** One greedy construction pass. See {@link orderPacket} for why it is retried. */
function orderPacketOnce<T>(
  items: T[],
  partnerOf: (item: T) => string | undefined,
  idOf: (item: T) => string,
  seed: number,
  separation: number,
): T[] {
  // Build a SYMMETRIC partner map first. The corpus links are one-directional — `broken-003` names
  // `good-003`, and the good item names nothing — so a filter that only reads `partnerOf` constrains
  // the broken item while leaving its good twin free to land right beside it. That is not a
  // hypothetical: the first version of this function did exactly that and produced adjacent pairs.
  const partner = new Map<string, string>()
  for (const item of items) {
    const p = partnerOf(item)
    if (!p) continue
    partner.set(idOf(item), p)
    partner.set(p, idOf(item))
  }

  const rand = seededRng(seed)
  const remaining = [...items]
  const placed: T[] = []
  const placedIds: string[] = []

  while (remaining.length > 0) {
    const recent = placedIds.slice(-(separation - 1))
    const free = remaining.filter((item) => {
      const p = partner.get(idOf(item))
      return !p || !recent.includes(p)
    })
    let pick: T
    if (free.length > 0) {
      pick = free[Math.floor(rand() * free.length)]
    } else {
      // Everything left is constrained — take the one whose partner is furthest back.
      pick = [...remaining].sort(
        (a, b) =>
          placedIds.lastIndexOf(partner.get(idOf(a)) ?? '') - placedIds.lastIndexOf(partner.get(idOf(b)) ?? ''),
      )[0]
    }
    placed.push(pick)
    placedIds.push(idOf(pick))
    remaining.splice(remaining.indexOf(pick), 1)
  }
  return placed
}

/** The smallest gap between any twin pair in an ordering. `Infinity` when there are no pairs. */
export function minTwinGap<T>(
  ordered: T[],
  partnerOf: (item: T) => string | undefined,
  idOf: (item: T) => string,
): number {
  const pos = new Map(ordered.map((item, i) => [idOf(item), i]))
  let min = Infinity
  ordered.forEach((item, i) => {
    const partner = partnerOf(item)
    if (!partner) return
    const j = pos.get(partner)
    if (j === undefined) return
    min = Math.min(min, Math.abs(i - j))
  })
  return min
}

// ── Labels ──────────────────────────────────────────────────────────────────────────────────────

/** What a labeler decided about one item. */
export type LabelVerdict = 'publish' | 'stop'

export interface Label {
  /** The OPAQUE packet id (`item-07`), not the corpus id — labelers never see good/broken. */
  itemId: string
  verdict: LabelVerdict
  /** Where `stop`, the sentence that prompted it. Free text; never fed to anything automated. */
  stoppingSentence?: string
  notes?: string
}

export interface LabelSet {
  labeler: string
  labels: Label[]
}

/**
 * Parse a labeler's CSV. Tolerant of the things a human editing a spreadsheet actually does —
 * stray whitespace, a capitalised verdict, a quoted field with a comma in it — and STRICT about the
 * one thing that must not be guessed: an unrecognised verdict is an error, never a default.
 *
 * A row silently defaulted to `publish` would enter ground truth as a real opinion nobody held.
 *
 * ERRORS vs WARNINGS, and why the split is not cosmetic. `errors` are the cases where a row is
 * DROPPED or the file cannot be read at all — the panel silently shrinks, and `computeAgreement`
 * will still hand back a majority computed from whoever survived. The caller must refuse to write
 * ground truth on any of them. `warnings` are recorded rows that are merely weaker evidence; they
 * cost nothing in the arithmetic, so blocking on one would be refusing to write a correct file, and
 * a guard that fires on correct input is a guard someone eventually deletes.
 */
export function parseLabelCsv(
  labeler: string,
  csv: string,
): { set: LabelSet; errors: string[]; warnings: string[] } {
  const errors: string[] = []
  const warnings: string[] = []
  const labels: Label[] = []
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0)
  if (lines.length === 0) {
    return { set: { labeler, labels }, errors: [`${labeler}: file is empty`], warnings }
  }

  const header = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase())
  const col = (name: string) => header.indexOf(name)
  const iItem = col('item_id')
  const iVerdict = col('verdict')
  const iSentence = col('stopping_sentence')
  const iNotes = col('notes')
  if (iItem < 0 || iVerdict < 0) {
    return {
      set: { labeler, labels },
      errors: [`${labeler}: header must carry item_id and verdict`],
      warnings,
    }
  }

  const seen = new Set<string>()
  for (let n = 1; n < lines.length; n++) {
    const cells = splitCsvLine(lines[n])
    const itemId = (cells[iItem] ?? '').trim()
    if (!itemId) continue
    if (seen.has(itemId)) {
      errors.push(`${labeler}: duplicate row for ${itemId}`)
      continue
    }
    seen.add(itemId)

    const raw = (cells[iVerdict] ?? '').trim().toLowerCase()
    if (raw === '') {
      errors.push(`${labeler}: ${itemId} has no verdict — an unlabelled item is not a "publish"`)
      continue
    }
    if (raw !== 'publish' && raw !== 'stop') {
      errors.push(`${labeler}: ${itemId} has verdict "${raw}" — must be exactly publish or stop`)
      continue
    }
    const stoppingSentence = (cells[iSentence] ?? '').trim()
    const notes = (cells[iNotes] ?? '').trim()
    if (raw === 'stop' && !stoppingSentence) {
      // NOT fatal, and therefore a warning rather than an error: the row is recorded in full and the
      // majority is unaffected. It is only that this stop cannot be compared against what the judge
      // objected to, which is half of what U4 reports.
      warnings.push(`${labeler}: ${itemId} is a stop with no stopping_sentence (recorded, but weaker)`)
    }
    labels.push({
      itemId,
      verdict: raw,
      ...(stoppingSentence ? { stoppingSentence } : {}),
      ...(notes ? { notes } : {}),
    })
  }
  return { set: { labeler, labels }, errors, warnings }
}

/**
 * How many rows carry a NON-EMPTY `verdict` cell, whatever the value is.
 *
 * This is deliberately a WEAKER question than {@link parseLabelCsv} answers, and the corpus-freeze
 * guard needs the weaker one. `parseLabelCsv` DROPS a row whose verdict is not exactly `publish` or
 * `stop` — so a sheet somebody filled in with `maybe`, or with a stray character, parses to zero
 * labels, and a freeze guard counting labels would call that sheet untouched and let the corpus be
 * regenerated out from under it.
 *
 * Uses the same quote-aware splitter as the parser rather than `split(',')`: a comma inside a quoted
 * `notes` field shifts every later column, so a naive split reads the wrong cell and can answer
 * "untouched" about a sheet with 44 verdicts in it.
 */
export function filledVerdictRows(csv: string): number {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0)
  if (lines.length < 2) return 0
  const header = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase())
  const iVerdict = header.indexOf('verdict')
  // No `verdict` column at all. Count every data row as filled rather than zero: the guard's job is
  // to refuse unless it can PROVE the sheet is empty, and a sheet it cannot read is not proof.
  if (iVerdict < 0) return lines.length - 1
  let filled = 0
  for (let n = 1; n < lines.length; n++) {
    const cells = splitCsvLine(lines[n])
    if ((cells[iVerdict] ?? '').trim().length > 0) filled++
  }
  return filled
}

/** Minimal CSV field splitter — handles double-quoted fields containing commas and escaped quotes. */
function splitCsvLine(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"'
          i++
        } else quoted = false
      } else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out
}

export interface ItemGroundTruth {
  itemId: string
  /** The majority verdict. */
  verdict: LabelVerdict
  /** How many of the three agreed with it. */
  agreement: number
  /** True when the three did NOT agree unanimously — reported, never resolved away. */
  split: boolean
  /** Every labeler's verdict, by name, so a reader can see who differed. */
  byLabeler: Record<string, LabelVerdict>
}

export interface AgreementReport {
  labelers: string[]
  items: ItemGroundTruth[]
  /** Items every labeler agreed on. */
  unanimous: number
  /** Items where one labeler differed — the majority still decides. */
  splitItems: string[]
  /** Share of items with unanimous agreement. */
  unanimousShare: number
  /** Blocking problems: a missing labeler, an incomplete set, an even panel. */
  errors: string[]
}

/**
 * Compute agreement and ground truth across the label sets.
 *
 * RECORDS — it does not itself refuse — an even number of labelers, an incomplete set, and a vote
 * for an item that is not in the packet. Each of those produces a ground truth that quietly stops
 * being a majority: with two labelers a disagreement has no majority at all, and an item only two of
 * three labelled would be decided by a "majority" of one. This function is pure and returns them in
 * `errors`; **the CALLER must treat a non-empty `errors` as fatal and write nothing.**
 *
 * That split is deliberate (the same one as `claim-check-measure.ts`), but it is also exactly how
 * this used to fail: `errors` was printed after `ground-truth.json` had already been written, so a
 * malformed sheet produced ground truth and said so in a line above it. `build-ground-truth.ts`
 * aborts before the write; if you add another caller, it must too.
 */
export function computeAgreement(sets: LabelSet[], expectedItemIds: string[]): AgreementReport {
  const errors: string[] = []
  const labelers = sets.map((s) => s.labeler)
  if (sets.length < 3) errors.push(`only ${sets.length} label set(s) — R4 requires three independent labelers`)
  if (sets.length % 2 === 0) errors.push(`${sets.length} labelers is an EVEN panel — a disagreement has no majority`)

  const byItem = new Map<string, Record<string, LabelVerdict>>()
  for (const id of expectedItemIds) byItem.set(id, {})
  for (const set of sets) {
    for (const label of set.labels) {
      const row = byItem.get(label.itemId)
      if (!row) {
        errors.push(`${set.labeler}: labelled unknown item ${label.itemId}`)
        continue
      }
      row[set.labeler] = label.verdict
    }
    const missing = expectedItemIds.filter((id) => !set.labels.some((l) => l.itemId === id))
    if (missing.length > 0) {
      errors.push(
        `${set.labeler}: ${missing.length} item(s) unlabelled (${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', …' : ''})`,
      )
    }
  }

  const items: ItemGroundTruth[] = []
  const splitItems: string[] = []
  for (const itemId of expectedItemIds) {
    const row = byItem.get(itemId) ?? {}
    const votes = Object.values(row)
    if (votes.length === 0) continue
    const stops = votes.filter((v) => v === 'stop').length
    const publishes = votes.length - stops
    const verdict: LabelVerdict = stops > publishes ? 'stop' : 'publish'
    const agreement = verdict === 'stop' ? stops : publishes
    const split = agreement !== votes.length
    if (split) splitItems.push(itemId)
    items.push({ itemId, verdict, agreement, split, byLabeler: row })
  }

  const unanimous = items.filter((i) => !i.split).length
  return {
    labelers,
    items,
    unanimous,
    splitItems,
    unanimousShare: items.length > 0 ? unanimous / items.length : 0,
    errors,
  }
}

/**
 * Join ground truth to the corpus key — the ONLY place the opaque packet ids meet good/broken.
 *
 * Kept separate from `computeAgreement` on purpose: nothing that touches a labeler's file may also
 * hold the answer key, or a future edit could leak the designation into a labelling artefact.
 */
export function joinGroundTruth(
  report: AgreementReport,
  key: Record<string, string>,
): Array<ItemGroundTruth & { corpusItemId: string }> {
  return report.items
    .filter((i) => key[i.itemId])
    .map((i) => ({ ...i, corpusItemId: key[i.itemId] }))
}
