/**
 * ENG-447 U8 (R17, KTD10) — AI tells per 1,000 words, for the Mission Control tile.
 *
 * WHAT THE OPERATOR IS ASKING, AND WHY THE OBVIOUS NUMBER ANSWERS A DIFFERENT QUESTION.
 * ------------------------------------------------------------------------------------
 * The question is "is the output still full of AI tells?". The filter record's `fired` count cannot
 * answer it. `fired` is what the scan found in the WRITER'S DRAFT, before any repair — and a
 * post-generation filter never lowers it, because the draft is the draft. A tile built on `fired`
 * would print the same number through a completely successful switch-on, and the operator watching
 * for the rate to fall would watch a flat line and conclude the feature did nothing.
 *
 * So this reads `shippedFired`: a re-scan of the text that actually shipped, taken by `filterText`
 * after every edit, through the same mask, with the same resolved rule set. That is the number a
 * reader would arrive at counting by hand.
 *
 * ONLY LIVE-CONFIG RECORDS COUNT, WHICH IS ALSO THE POST-FLIP PARTITION.
 * ---------------------------------------------------------------------
 * A record written under `SHIPPED_SLOP_CONFIG` describes a piece nothing edited. Averaging those in
 * with post-flip pieces would produce a number that means neither thing, and it would drift for
 * seven days after every flip as the window slid — the straddling-window failure this repo has
 * already paid for once. Keying on `configName === 'live'` partitions by construction: a live
 * record exists if and only if the switch was on for that workspace when the piece was made.
 *
 * A FAILED QUERY IS NOT A CLEAN WORKSPACE.
 * ----------------------------------------
 * The loader returns `failed` rather than zeros. Zero tells and no data look identical in a headline
 * figure, and this tile's whole job is to be believed when it says zero.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { CLASSIFYING_PATTERN_IDS, isPatternId, type PatternId } from '@/lib/content/slop/catalogue'
import { SLOP_RECORD_KEY, type SlopChangeRecord } from '@/lib/content/slop/record'
import { ALL_SEAMS, type SeamId } from '@/lib/content/slop/seam-ceilings'
import { CONSTRAINT_ENFORCEMENT_KEY } from '@/lib/content/slop/enforce-constraints'
import { flagsPerThousandWords } from '@/lib/content/slop/rules'

/**
 * The date the live filter was switched on in production, as a FIXED constant.
 *
 * Andre's decision (2026-08-29), and the reason is a failure mode rather than a preference: the
 * alternative was to derive it from the earliest live-config record in the seven-day window, which
 * JUMPS FORWARD every time a workspace is switched off after a complaint and back on later. The
 * label would then quietly claim the feature had been running for two days when it had been running
 * for three weeks, and the operator reading the tile has no way to notice.
 *
 * A tile with no flip date renders "last 7 days" rather than inventing one, so this being wrong
 * costs a label rather than a number — and the tile shows the label only when there are live pieces
 * to count, so a date set before a flip that never happened is never rendered at all.
 */
export const SLOP_LIVE_FLIP_DATE: string | null = '2026-08-30'

/** How far back the tile looks. Trailing, matching the other Mission Control surfaces. */
export const SLOP_TELLS_WINDOW_DAYS = 7

export interface SlopTellsForSeam {
  readonly seam: SeamId
  readonly pieces: number
  readonly words: number
  /** Tells in the text that SHIPPED, summed over pieces. */
  readonly tells: number
  /** The subset of `tells` whose pattern was recorded as unrepairable on this piece. */
  readonly leftIn: number
  readonly per1000: number
}

export interface SlopTellsTotals {
  readonly pieces: number
  readonly words: number
  readonly tells: number
  readonly leftIn: number
  readonly per1000: number
  /** One row per seam that produced at least one live-config record, busiest first. */
  readonly bySeam: readonly SlopTellsForSeam[]
}

export interface SlopTellsModel {
  /** Null only when `failed` — never a zeroed object standing in for an unread query. */
  readonly totals: SlopTellsTotals | null
  readonly failed: boolean
  readonly since: string | null
  readonly windowDays: number
}

/** The metadata bag shape this module reads. Rows come from `runs`. */
export interface SlopTellsRow {
  readonly metadata: unknown
}

function bagOf(metadata: unknown, key: string): Record<string, unknown> | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const bag = (metadata as Record<string, unknown>)[key]
  if (!bag || typeof bag !== 'object' || Array.isArray(bag)) return null
  return bag as Record<string, unknown>
}

const SEAM_SET = new Set<string>(ALL_SEAMS)

/** The documented AI tells, which is every catalogue pattern EXCEPT the four lens measurements. */
const IS_AI_TELL = new Set<PatternId>(CLASSIFYING_PATTERN_IDS)

/**
 * Pattern ids this piece recorded as LEFT IN — present in the shipped text with a stated reason.
 *
 * Three sources, because a tell survives for three different kinds of reason and the operator's
 * question ("what could we not fix?") does not distinguish them:
 *
 *   1. `unfiltered` — the deterministic stage saw it and did not edit: an ambiguous instance, a
 *      protected range, the per-piece rewrite cap, the seam deadline, a non-English piece.
 *   2. `refusals` — a rewrite was attempted and a guard refused it: the fact guard, the piece floor,
 *      the character cap.
 *   3. the enforcement loop's residue — when the loop shipped a piece still carrying violations,
 *      every pattern it had found and could not remove.
 *
 * DE-DUPLICATED BY PATTERN ID PER PIECE, which is the whole reason this returns a Set rather than a
 * count. A sentence both stages saw — the filter recording an ambiguous dash, the loop then failing
 * to repair the same dash — appears in two records, and counting it twice would make the "left in"
 * figure exceed the tells actually in the text.
 */
export function leftInPatternIds(
  record: SlopChangeRecord,
  loopFiredBefore: readonly PatternId[],
  loopShippedViolations: number,
): Set<PatternId> {
  const ids = new Set<PatternId>()
  for (const u of record.unfiltered) ids.add(u.patternId)
  for (const r of record.refusals) if (r.patternId) ids.add(r.patternId)
  // The loop's record carries a COUNT of what shipped, not a breakdown of it. When that count is
  // non-zero, every pattern the loop found is a candidate — narrowed to what the final re-scan
  // actually still sees by the caller, so a pattern the loop DID repair never lands here.
  if (loopShippedViolations > 0) for (const id of loopFiredBefore) ids.add(id)
  return ids
}

/**
 * Fold a set of run rows into the tile's numbers. Pure, so the aggregation is testable without a
 * database and the loader below has nothing in it but the query.
 */
export function aggregateSlopTells(rows: readonly SlopTellsRow[]): SlopTellsTotals {
  const perSeam = new Map<SeamId, { pieces: number; words: number; tells: number; leftIn: number }>()

  for (const row of rows) {
    const records = bagOf(row.metadata, SLOP_RECORD_KEY)
    if (!records) continue
    const loopRecords = bagOf(row.metadata, CONSTRAINT_ENFORCEMENT_KEY)

    for (const [seamKey, raw] of Object.entries(records)) {
      if (!SEAM_SET.has(seamKey)) continue
      if (!raw || typeof raw !== 'object') continue
      const record = raw as SlopChangeRecord
      // The partition. A shipped-config record describes a piece nothing edited.
      if (record.configName !== 'live') continue

      const seam = seamKey as SeamId
      const shipped = record.shippedFired ?? []
      const loop = (loopRecords?.[seamKey] ?? null) as
        | { firedBefore?: Array<{ patternId?: unknown }>; violationsShipped?: unknown }
        | null
      const loopFired = (loop?.firedBefore ?? [])
        .map((f) => f.patternId)
        .filter((id): id is PatternId => isPatternId(id))
      const loopShipped = typeof loop?.violationsShipped === 'number' ? loop.violationsShipped : 0

      const recorded = leftInPatternIds(record, loopFired, loopShipped)

      let tells = 0
      let leftIn = 0
      for (const entry of shipped) {
        // THE FOUR LENS MEASURING RULES ARE NOT AI TELLS, and this tile is labelled "AI tells".
        //
        // `catalogue.ts` states the rule where it defines the split: "a 27-word sentence is a
        // house-style violation, not evidence a machine wrote the piece. Folding them into a
        // residual or a human-vs-generated comparison would move a pre-registered gate." R2 says
        // the same thing from the other side — the four keep their existing mechanism and are
        // unchanged by ENG-447.
        //
        // The filter's `shippedFired` necessarily carries them: it is a scan with the whole
        // resolved rule set, and narrowing it there would make the record a worse record. So the
        // narrowing belongs HERE, at the one consumer whose label promises otherwise. Measured on
        // 12 real live-client articles: 50 of 137 residual flags were lens length violations — a
        // 36% inflation of the headline number, in a tile whose entire job is to be believed.
        if (!IS_AI_TELL.has(entry.patternId)) continue
        tells += entry.instances
        // Only what is STILL in the text counts as left in: `shippedFired` is the re-scan, so a
        // pattern the loop repaired is absent from it however loudly the loop recorded finding it.
        if (recorded.has(entry.patternId)) leftIn += entry.instances
      }

      const bucket = perSeam.get(seam) ?? { pieces: 0, words: 0, tells: 0, leftIn: 0 }
      bucket.pieces += 1
      bucket.words += record.words ?? 0
      bucket.tells += tells
      bucket.leftIn += leftIn
      perSeam.set(seam, bucket)
    }
  }

  const bySeam: SlopTellsForSeam[] = [...perSeam.entries()]
    .map(([seam, b]) => ({
      seam,
      pieces: b.pieces,
      words: b.words,
      tells: b.tells,
      leftIn: b.leftIn,
      per1000: flagsPerThousandWords(b.tells, b.words),
    }))
    .sort((a, b) => b.pieces - a.pieces || a.seam.localeCompare(b.seam))

  const words = bySeam.reduce((n, s) => n + s.words, 0)
  const tells = bySeam.reduce((n, s) => n + s.tells, 0)
  return {
    pieces: bySeam.reduce((n, s) => n + s.pieces, 0),
    words,
    tells,
    leftIn: bySeam.reduce((n, s) => n + s.leftIn, 0),
    // Pooled over all words, not an average of the per-seam rates: a 2,000-word article and a
    // 30-word caption are not two equal observations of the same thing.
    per1000: flagsPerThousandWords(tells, words),
    bySeam,
  }
}

/**
 * Read the trailing window for the given live workspaces.
 *
 * `liveWorkspaceIds` is passed IN rather than derived here, from the same partition the other tiles
 * use — so a test or onboarding workspace's throwaway drafts are excluded by exactly the mechanism
 * that excludes them everywhere else, rather than by a second rule that could drift from it.
 */
export async function loadSlopTells(
  client: SupabaseClient,
  liveWorkspaceIds: readonly string[],
  now: () => Date = () => new Date(),
): Promise<SlopTellsModel> {
  const base: Omit<SlopTellsModel, 'totals' | 'failed'> = {
    since: SLOP_LIVE_FLIP_DATE,
    windowDays: SLOP_TELLS_WINDOW_DAYS,
  }
  // No live clients is a real, knowable answer — not a failure, and not a query worth making.
  if (liveWorkspaceIds.length === 0) {
    return { ...base, totals: aggregateSlopTells([]), failed: false }
  }

  const since = new Date(now().getTime() - SLOP_TELLS_WINDOW_DAYS * 24 * 60 * 60 * 1000)
  const { data, error } = await client
    .from('runs')
    .select('metadata')
    .in('client_workspace_id', [...liveWorkspaceIds])
    .gte('created_at', since.toISOString())

  if (error) {
    // R17's honesty requirement. Zero tells and no data look identical in a headline figure, and
    // this tile's whole job is to be believed when it says zero.
    return { ...base, totals: null, failed: true }
  }

  return { ...base, totals: aggregateSlopTells((data ?? []) as SlopTellsRow[]), failed: false }
}
