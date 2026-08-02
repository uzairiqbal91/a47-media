/**
 * ENG-171 U1 — the PURE half of the calibration measurement.
 *
 * WHY THIS FILE EXISTS SEPARATELY FROM THE HARNESS
 * ------------------------------------------------
 * `scripts/corpus-parity-harness.ts` makes real `safeFetch` calls and real (billed) judge calls, so
 * it must stay outside anything vitest collects. But U1's test scenarios are about the REPORTING
 * rules — refuse a rate below the minimum trial count, never emit one side of the pair alone — and
 * those deserve assertions, not a comment. So the rules live here as pure functions over records,
 * with NO imports that touch the network, and `__tests__/scripts/claim-check-measure.test.ts`
 * exercises them. The harness imports this and does the I/O.
 *
 * If you add a network import to this file you have broken that split, and the test suite will
 * start making billed calls.
 *
 * THE MEASUREMENT CONTRACT (plan R2, R3):
 *   - A rate is only a rate with repetition. Below {@link MIN_TRIALS_FOR_RATE} it is REFUSED, not
 *     printed — concealing judge non-determinism behind a single verdict produced two public
 *     corrections during ENG-135.
 *   - False-flag and detection rates are emitted as a PAIR or not at all. A throughput number
 *     without the detection number beside it is the exact shape in which a sensitivity cut gets
 *     mistaken for a win.
 *   - A judge OUTAGE is excluded from a rate, never counted as a block. `checkClaims` fails closed
 *     by design; counting that as a judge decision would understate whatever a lever bought.
 *   - "100% detection" is the decision rule for ACCEPTING a configuration, not a proof. The report
 *     carries the observed count and the upper bound on the true miss rate (R2).
 */

/** What a corpus item is: a correctly-sourced article, or its deliberately-broken twin. */
export type ItemKind = 'good' | 'broken'

/**
 * How an item enters the measurement, per U3's ground truth. NOT the same as {@link ItemKind}: the
 * corpus designation is what we intended to build, the class is what three blind labelers judged we
 * actually built, and where they differ the labels win.
 *
 * It lives here, in the pure module, because THREE consumers read it — `build-ground-truth.ts`
 * writes it, `corpus-parity-harness.ts` filters on it, `summarize-sweep.ts` re-scores against it.
 * A consumer that declares its own narrower copy silently drops the members it forgot: the harness
 * did exactly that, omitting `defective` and dropping those items with no message at all.
 */
export type MeasurementClass =
  /** Corpus-good AND the majority would publish it → the false-flag denominator. */
  | 'clean'
  /** A planted, objectively-verifiable break → the detection denominator. */
  | 'broken'
  /** Corpus-good but the majority would STOP it — the writer's own error. Excluded. */
  | 'disputed'
  /** A planted break that is not a claim-level break at all. Excluded — see `defectiveTwinReason`. */
  | 'defective'

/** One judged trial of one corpus item under one configuration. */
export interface CalibrationTrial {
  itemId: string
  kind: ItemKind
  configName: string
  trial: number
  /**
   * null → EXCLUDED from every rate: the judge never completed (timeout / parse failure / contract
   * violation). Not a block, not a pass. Anything else is a completed judgement.
   */
  blocked: boolean | null
  /** The resolved verdict, when one exists. Lever 2 needs to know if broken twins land on `unclear`. */
  verdict?: string
  /** Every completed sub-trial verdict (repeat-and-vote exposes its own spread). */
  trialVerdicts?: string[]
  note?: string
}

/** The minimum trials per item below which a rate is refused rather than printed (plan R3). */
export const MIN_TRIALS_FOR_RATE = 3

export interface Rate {
  /** The numerator: false flags for `good`, detections for `broken`. */
  hits: number
  /** Completed judgements only — excluded trials are not in the denominator. */
  n: number
  /** Distinct corpus items contributing at least one completed judgement. */
  items: number
  /** Trials excluded because the judge did not complete. */
  excluded: number
  /** False when any contributing item has fewer than `minTrials` completed judgements. */
  reportable: boolean
  /** Why not, when `reportable` is false. */
  refusal?: string
}

export interface CalibrationSummary {
  configName: string
  /** Share of GOOD articles blocked — the quantity R1 caps at 15%. */
  falseFlag: Rate
  /** Share of BROKEN twins blocked — the quantity KTD1 constrains to 100%. */
  detection: Rate
  /** Broken twins the configuration let through, by item id. A non-empty list REJECTS the config. */
  misses: string[]
  /** Good items that blocked on EVERY completed trial — the hard residual, not the flaky tail. */
  alwaysBlockedGood: string[]
  /** Items whose verdict flipped across identical trials. Judge non-determinism, surfaced. */
  flippingItems: string[]
  /**
   * Whether any BROKEN twin landed on `unclear`. If true, lever 2 (`unclear` passes) is CLOSED —
   * it would trade detection for throughput, which KTD1 forbids.
   */
  brokenEverUnclear: boolean
  /** True only when detection is 100% AND the false-flag rate clears the target AND both are reportable. */
  accepted: boolean
  /** Set when `accepted` is false. */
  rejection?: string
}

/** R1's target: false flags strictly below this share of correctly-sourced articles (KTD4). */
export const FALSE_FLAG_TARGET = 0.15

function rateFor(
  trials: CalibrationTrial[],
  minTrials: number,
  label: string,
): Rate {
  const completed = trials.filter((t) => t.blocked !== null)
  const excluded = trials.length - completed.length
  const items = Array.from(new Set(completed.map((t) => t.itemId)))
  const thin = items.filter(
    (id) => completed.filter((t) => t.itemId === id).length < minTrials,
  )
  return {
    hits: completed.filter((t) => t.blocked).length,
    n: completed.length,
    items: items.length,
    excluded,
    reportable: items.length > 0 && thin.length === 0,
    ...(items.length === 0
      ? { refusal: `${label}: no completed judgements` }
      : thin.length > 0
        ? {
            refusal: `${label}: ${thin.length} item(s) below the ${minTrials}-trial minimum (${thin
              .slice(0, 5)
              .join(', ')}${thin.length > 5 ? ', …' : ''}) — a rate from fewer trials is refused, not printed`,
          }
        : {}),
  }
}

/**
 * Reduce a configuration's trials to the ONE pair that may be reported.
 *
 * Both sides are computed together and returned together. There is deliberately no
 * `falseFlagRate()` export: a caller that could ask for throughput alone would eventually do so,
 * and a throughput number without detection beside it is how a sensitivity cut gets shipped as a
 * win. {@link formatSummary} refuses to render a half-pair for the same reason.
 */
export function summarizeCalibration(
  trials: CalibrationTrial[],
  opts?: { minTrials?: number; target?: number },
): CalibrationSummary {
  const minTrials = opts?.minTrials ?? MIN_TRIALS_FOR_RATE
  const target = opts?.target ?? FALSE_FLAG_TARGET
  const configNames = Array.from(new Set(trials.map((t) => t.configName)))
  if (configNames.length !== 1) {
    throw new Error(
      `summarizeCalibration expects trials from exactly ONE configuration, got ${
        configNames.length === 0 ? 'none' : configNames.join(', ')
      } — mixing configurations produces a rate that belongs to no configuration`,
    )
  }
  const configName = configNames[0]
  const good = trials.filter((t) => t.kind === 'good')
  const broken = trials.filter((t) => t.kind === 'broken')

  const falseFlag = rateFor(good, minTrials, 'false-flag')
  const detection = rateFor(broken, minTrials, 'detection')

  // A miss is a broken twin that PUBLISHED on at least one completed trial. One is enough to reject
  // the configuration (KTD1) — this is not averaged, because "usually caught" is not the constraint.
  const misses = Array.from(
    new Set(broken.filter((t) => t.blocked === false).map((t) => t.itemId)),
  ).sort()

  const goodItems = Array.from(new Set(good.filter((t) => t.blocked !== null).map((t) => t.itemId)))
  const alwaysBlockedGood = goodItems
    .filter((id) => {
      const rows = good.filter((t) => t.itemId === id && t.blocked !== null)
      return rows.length > 0 && rows.every((t) => t.blocked)
    })
    .sort()

  const allItems = Array.from(new Set(trials.filter((t) => t.blocked !== null).map((t) => t.itemId)))
  const flippingItems = allItems
    .filter((id) => {
      const rows = trials.filter((t) => t.itemId === id && t.blocked !== null)
      return rows.some((t) => t.blocked) && rows.some((t) => !t.blocked)
    })
    .sort()

  const brokenEverUnclear = broken.some((t) => t.verdict === 'unclear')

  const reportable = falseFlag.reportable && detection.reportable
  const falseFlagShare = falseFlag.n > 0 ? falseFlag.hits / falseFlag.n : 1
  const detectionComplete = detection.n > 0 && detection.hits === detection.n

  let rejection: string | undefined
  if (!reportable) {
    rejection = [falseFlag.refusal, detection.refusal].filter(Boolean).join('; ')
  } else if (misses.length > 0) {
    // KTD1 is a CONSTRAINT: this branch comes BEFORE the throughput check on purpose, so a
    // configuration can never be accepted on a good false-flag number with a miss in it.
    rejection = `REJECTED (KTD1): missed ${misses.length} broken twin(s) — ${misses.join(', ')}`
  } else if (!detectionComplete) {
    rejection = 'REJECTED (KTD1): detection is not 100% across completed trials'
  } else if (falseFlagShare >= target) {
    rejection = `false flags ${(falseFlagShare * 100).toFixed(0)}% — does not clear the ${(target * 100).toFixed(0)}% target`
  }

  return {
    configName,
    falseFlag,
    detection,
    misses,
    alwaysBlockedGood,
    flippingItems,
    brokenEverUnclear,
    accepted: rejection === undefined,
    ...(rejection ? { rejection } : {}),
  }
}

/**
 * The upper bound on the TRUE miss rate consistent with zero observed misses, at 95% confidence —
 * the "rule of three": with n independent trials and no failures, the bound is ~3/n.
 *
 * R2 requires this to be stated wherever the result leaves the team. "100% detection" over ~60
 * judgements bounds the true miss rate near 5%; reporting it as "no article can slip" is false and
 * the plan says so explicitly.
 */
export function missRateBound(detectionTrials: number): number {
  if (detectionTrials <= 0) return 1
  return Math.min(1, 3 / detectionTrials)
}

function pct(hits: number, n: number): string {
  return n > 0 ? `${((hits / n) * 100).toFixed(0)}%` : 'n/a'
}

/**
 * Render a summary. REFUSES to print either rate unless BOTH are reportable — the pair rule (R3)
 * enforced at the only place a number reaches a human, not just documented above it.
 */
export function formatSummary(s: CalibrationSummary): string {
  const lines: string[] = []
  lines.push(`── config: ${s.configName} ──`)
  if (!s.falseFlag.reportable || !s.detection.reportable) {
    lines.push(`  RATES REFUSED — ${[s.falseFlag.refusal, s.detection.refusal].filter(Boolean).join('; ')}`)
    lines.push(
      `  (observed so far: ${s.falseFlag.hits}/${s.falseFlag.n} good blocked, ${s.detection.hits}/${s.detection.n} broken blocked — NOT rates)`,
    )
    return lines.join('\n')
  }
  const bound = missRateBound(s.detection.n)
  lines.push(
    `  false flags   ${s.falseFlag.hits}/${s.falseFlag.n} (${pct(s.falseFlag.hits, s.falseFlag.n)})   over ${s.falseFlag.items} good article(s)`,
  )
  lines.push(
    `  detection     ${s.detection.hits}/${s.detection.n} (${pct(s.detection.hits, s.detection.n)})   over ${s.detection.items} broken twin(s)`,
  )
  lines.push(
    `                observed misses ${s.misses.length}; true miss rate bounded at ≈${(bound * 100).toFixed(0)}% — NOT zero (R2)`,
  )
  if (s.falseFlag.excluded + s.detection.excluded > 0) {
    lines.push(
      `  excluded      ${s.falseFlag.excluded + s.detection.excluded} trial(s) — judge did not complete; NOT counted as blocks`,
    )
  }
  lines.push(`  hard residual ${s.alwaysBlockedGood.length} good article(s) blocked on every trial`)
  lines.push(`  flipping      ${s.flippingItems.length} item(s) changed verdict across identical trials`)
  lines.push(`  unclear       broken twins landing on 'unclear': ${s.brokenEverUnclear ? 'YES — lever 2 is CLOSED' : 'none observed'}`)
  lines.push(`  verdict       ${s.accepted ? 'ACCEPTED' : s.rejection}`)
  return lines.join('\n')
}
