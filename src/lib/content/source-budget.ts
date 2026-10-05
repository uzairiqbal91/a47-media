/**
 * The evidence budget shared by every side of the source corpus (ENG-176 U4 / KTD17, KTD18).
 *
 * ── Why this module exists at all ──
 * `EXCERPT_MAX_CHARS` used to live in `src/lib/ai/verify-sources.ts` and `MAX_CITED_SOURCES` in
 * `src/lib/ai/research-topic.ts`. Both are server-only modules (`node:crypto`, `node:dns`, undici),
 * and `src/lib/content/sources.ts` — which must now derive its own cap from the same numbers rather
 * than repeating a flat 5 — is reachable from client components. A pure, import-free module is the
 * only shape that lets ONE definition bind persistence, the writer's corpus, and the judge budget.
 * The original homes re-export these names, so every existing import path is unchanged.
 *
 * ── The two constants and the three things derived from them ──
 * The TOTAL evidence budget is `MAX_CITED_SOURCES × EXCERPT_MAX_CHARS` = 20,000 chars. That number was
 * never written down before ENG-176; it was the emergent product of a cited-set cap and a per-source
 * excerpt cap that happened to be multiplied together at exactly two places (the ≈20KB
 * `content_outputs` row (historically shipped through `supabase_realtime`; since ENG-619 live feed
 * bumps use `content_output_feed_signals` and no longer broadcast this jsonb), and the ≈20.2k of
 * U8's 24k two-block judge window). ENG-176 pins operator-pasted URLs into the cited set OUTSIDE the
 * cited-set cap, so the set can now hold more than five sources — and the budget has to come from
 * somewhere. It comes from the per-source share, which shrinks as the set grows.
 *
 * Everything else follows arithmetically and MUST NOT be written as a literal (AE7):
 *   - the per-source allowance is `min(EXCERPT_MAX_CHARS, TOTAL / n)`, floored at
 *     {@link MIN_EXCERPT_CHARS};
 *   - the pinned-URL ceiling is `floor(TOTAL / MIN_EXCERPT_CHARS)` — the largest set whose per-source
 *     share still clears the floor;
 *   - `MAX_CITED_SET_SIZE` is what any downstream normalizer must admit, or it silently drops pinned
 *     sources on the copy into `content_outputs.sources` (the exact silent-drop class ENG-170 closed).
 *
 * At n = 1..5 the allowance is still 4,000, so every case measured in production is byte-identical to
 * pre-ENG-176 behaviour. That equality is asserted explicitly in the U4 tests — a regression there
 * would silently change every existing factual piece.
 */

/**
 * How many SEARCHED survivors are cited — persisted to `news.sources` and therefore judged by U8.
 *
 * Since ENG-176 this bounds the searched half of the cited set ONLY. Operator-pasted URLs are pinned
 * in paste order OUTSIDE this bound (KTD7) and searched corroboration fills whatever slots remain,
 * possibly zero. Without that split an operator pasting six URLs makes KTD2 ("the operator's URL is
 * always cited") unsatisfiable — and one already pasted five.
 *
 * `tavilySearch` asks for 8 results and `verifySources` caps nothing, so the searched survivor list
 * routinely runs longer than this — see `selectCitedSurvivors` for why the writer must be held to the
 * same cut as persistence.
 */
export const MAX_CITED_SOURCES = 5

/**
 * Bounded excerpt of the JUDGED text persisted for the publish-time claim check (R23). The full body
 * is NEVER persisted.
 *
 * WHY 4,000 AND NOT 500 (ENG-135). The original 500 was a blind HEAD slice of the extracted page, and
 * on a mainstream news template the first 500 chars are menus, teasers and bylines — chrome, not
 * claims. U8 (which judges ONLY these persisted excerpts, never a re-fetch — KTD15) therefore asked
 * "is this specific claim supported?" against navigation text and correctly answered no, blocking
 * essentially every real multi-source factual piece. 4,000 is parity with what the WRITER reads per
 * source: the gate judges a window the same size as the material the claims were drafted from.
 * Paired with `selectRelevantExcerpt`, which picks the topic-relevant window rather than the head.
 *
 * Since ENG-170 that parity is EXACT, not merely same-sized: `buildSynthesisInput` in
 * research-topic.ts feeds this very string to the writer as its per-source corpus and sizes its wrap
 * cap as `EXCERPT_MAX_CHARS + measured framing`, so changing this constant changes both sides at
 * once and cannot re-open a writer/verifier gap.
 *
 * Since ENG-176 it is the CEILING on a per-source share rather than the share itself: see
 * {@link perSourceExcerptAllowance}. Changing it moves the total budget, the allowance AND the pinned
 * ceiling together, which is the property AE7 tests.
 */
export const EXCERPT_MAX_CHARS = 4_000

/**
 * The minimum-useful per-source excerpt (ENG-176 KTD12/KTD17). A pinned source whose share fell below
 * this would be evidence too thin for the claim check to ground a specific assertion against, so this
 * is the floor the pinned ceiling is derived FROM rather than a number the ceiling is checked against.
 *
 * Unverified by measurement — the plan's Assumptions say so plainly. It is deliberately ONE constant
 * to move if the ENG-171 corpus shows the claim check's pass rate falling off at a 2,000-char share;
 * moving it automatically moves {@link MAX_PINNED_SOURCES} with it.
 */
export const MIN_EXCERPT_CHARS = 2_000

/**
 * The whole evidence budget, in characters. Derived — do NOT write 20,000 anywhere.
 *
 * Two independent consumers bind against it and both must keep holding:
 *   - PERSISTENCE: excerpts live on `content_outputs` (no longer Realtime-published — ENG-619).
 *     Holding the total constant still bounds storage and the claim-check corpus size.
 *   - THE JUDGE: `buildVerifiedSet` in claim-check.ts water-fills a 24k two-block budget across N
 *     sources shortest-first, so every outlet label survives however many sources there are. Its own
 *     doc comment says it exists to "guard a future cap bump"; ENG-176 is that bump.
 */
export const TOTAL_EXCERPT_BUDGET = MAX_CITED_SOURCES * EXCERPT_MAX_CHARS

/**
 * The largest cited set whose per-source share still clears the floor.
 *
 * Exposed as a FUNCTION of its three inputs, not just as the computed constant, so a test can prove
 * the ceiling actually moves when the caps move (AE7) instead of asserting a literal that would
 * survive the caps changing underneath it. {@link MAX_PINNED_SOURCES} is this function applied to
 * today's constants — never a number typed by hand.
 */
export function derivePinnedCeiling(
  maxCitedSources: number,
  excerptMaxChars: number,
  minExcerptChars: number,
): number {
  if (minExcerptChars <= 0) return 0
  return Math.floor((maxCitedSources * excerptMaxChars) / minExcerptChars)
}

/**
 * How many operator URLs one turn may pin — 10 at today's constants (R8). Beyond this the excess is
 * REFUSED AND NAMED (R17), never silently dropped: an operator who pasted eleven links and got a
 * piece citing ten would have no way to know which one we ignored.
 */
export const MAX_PINNED_SOURCES = derivePinnedCeiling(
  MAX_CITED_SOURCES,
  EXCERPT_MAX_CHARS,
  MIN_EXCERPT_CHARS,
)

/**
 * The largest cited set any downstream consumer must admit — pinned plus searched.
 *
 * `normalizeSources` in `src/lib/content/sources.ts` re-caps the `news.sources → content_outputs.sources`
 * copy hop, and while that cap was a flat 5 a six-source pinned set lost its tail ON THE HOP: the
 * writer drafted from six excerpts and the gate judged five. That is precisely the writer/gate set
 * divergence ENG-170 R2 closed on the other side of the same call, so the cap has to derive from the
 * same budget rather than restate a number.
 */
export const MAX_CITED_SET_SIZE = Math.max(MAX_CITED_SOURCES, MAX_PINNED_SOURCES)

/**
 * The per-source excerpt allowance for a cited set of `citedSetSize` sources (KTD17).
 *
 * `citedSetSize` is the size of the WHOLE cited set — pinned plus searched — not the pinned count
 * alone. A pinned source and a searched one cost the same to persist and to judge, so budgeting only
 * the pinned half would let a two-pinned/three-searched set spend 20,000 while a five-pinned set
 * spent the same 20,000 under a different rule: same cost, two answers.
 *
 * At 1–5 sources this returns `EXCERPT_MAX_CHARS` unchanged, which is what makes every pre-ENG-176
 * case byte-identical. The floor is defensive: the pinned ceiling already guarantees the division
 * cannot fall below it, so a return of exactly {@link MIN_EXCERPT_CHARS} is the boundary case and
 * anything lower means a caller admitted more sources than {@link MAX_CITED_SET_SIZE}.
 */
export function perSourceExcerptAllowance(
  citedSetSize: number,
  caps: { excerptMaxChars?: number; totalBudget?: number; minExcerptChars?: number } = {},
): number {
  const excerptMax = caps.excerptMaxChars ?? EXCERPT_MAX_CHARS
  const total = caps.totalBudget ?? TOTAL_EXCERPT_BUDGET
  const floor = caps.minExcerptChars ?? MIN_EXCERPT_CHARS
  if (citedSetSize <= 0) return excerptMax
  return Math.max(floor, Math.min(excerptMax, Math.floor(total / citedSetSize)))
}

/**
 * The excerpt ceiling a PINNED source is read at (ENG-1023): the whole evidence budget.
 *
 * A pinned source (an operator-pasted link, or the article a Daily Editorial pick names) is often the
 * piece's ONLY source. Reading it at `EXCERPT_MAX_CHARS` cut long guides in half — the 4 Oct Khaleej
 * Times "Dubai to Abu Dhabi by train, bus, car or taxi" page extracts to 7,233 chars and the car and
 * taxi sections started at char 3,984, so the writer never saw them. Reading at the total budget and
 * cutting ONCE in `selectCitedSurvivors` (see {@link pinnedExcerptAllowances}) lets a lone pinned
 * source use the room five searched sources would have. Searched sources keep `EXCERPT_MAX_CHARS`
 * and share whatever the pinned sources leave.
 */
export const PINNED_EXCERPT_MAX_CHARS = TOTAL_EXCERPT_BUDGET

/**
 * Allowances for excerpts of `lengths`, water-filled shortest-first over `budget` (ENG-1023): each
 * gets at most its own length, a short one hands its unused share to the longer ones, and the sum
 * never exceeds `budget`. Returns one allowance per input, in input order.
 */
export function waterFillAllowances(lengths: readonly number[], budget: number): number[] {
  const allowances = new Array<number>(lengths.length).fill(0)
  let remaining = Math.max(0, budget)
  const order = lengths.map((_, i) => i).sort((a, b) => lengths[a] - lengths[b])
  order.forEach((index, position) => {
    const share = Math.floor(remaining / (order.length - position))
    allowances[index] = Math.min(lengths[index], share)
    remaining -= allowances[index]
  })
  return allowances
}

/**
 * Per-pinned-source allowances: {@link waterFillAllowances} over the total budget less what is held
 * back for the searched half (ENG-1023).
 *
 * `selectCitedSurvivors` passes as `searchedChars` only the searched pages' RESERVE (each one's
 * `MIN_EXCERPT_CHARS` or whole text), so the operator's link is read in full first while every
 * corroborating page keeps a usable share. Holds three properties a reviewer should check:
 *   - the cited set never exceeds {@link TOTAL_EXCERPT_BUDGET}, so the claim check's 24k window
 *     (`MAX_MULTI_SOURCE_BODY_LENGTH`) still judges every excerpt whole and writer/gate parity holds;
 *   - six-plus equal pinned sources still get {@link perSourceExcerptAllowance};
 *   - a short excerpt hands its unused share to the longer ones instead of wasting it.
 */
export function pinnedExcerptAllowances(
  pinnedLengths: readonly number[],
  searchedChars: number,
  totalBudget: number = TOTAL_EXCERPT_BUDGET,
): number[] {
  return waterFillAllowances(pinnedLengths, totalBudget - searchedChars)
}
