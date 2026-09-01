/**
 * §15 U10 (R16, R21) — the figures that make the week-three trigger evaluable.
 *
 * ─── THE ONE THING THIS SURFACE MUST NOT DO ───
 *
 * Report a rate that counts non-events. This repo has published that mistake three times — a skip
 * as a pass, an error as a success, an outage as a block — and every time it flattered the
 * hypothesis. So the denominator is `compliant + violated` and NOTHING else, and every excluded
 * outcome is reported as its OWN share rather than dropped.
 *
 * The specific trap here is arithmetic and quiet: A TOTAL JUDGE OUTAGE DRIVES THE BLOCK RATE TO
 * ZERO. Every piece resolves `judge_failed`, nothing is blocked, and a dashboard reading "0%
 * blocked" says exactly what a perfectly-behaved fleet says. That is why `judgeFailedShare` and
 * `gateDisabledShare` are first-class figures beside the block rate rather than a footnote — the
 * success criterion is "under 2% judge-failed", and it cannot be checked from a block rate at all.
 *
 * ─── WHY THE OPERATOR DISPOSITION IS HERE ───
 *
 * A block rate on its own cannot be acted on. The plan's week-three trigger says a persistently
 * high rate means the RULES are wrong rather than the articles — which is a claim no count can
 * settle. The operator who cleared the piece is the only person who knows, and U7 asks them. A
 * `judge_was_wrong` share is a judge-error rate; a `rule_is_wrong` share names the rule to go and
 * renegotiate with the client.
 */

// NOTE the absence of an import from `gate-override.ts`. This module is read by the GENERATION
// seam (the muted-rule lookup), so an edge to the clearance module would tie the generation landing
// to the publish-block one. The disposition union lives in the vocabulary module for that reason.
import type {
  GuidelineCheckRecord,
  GuidelineVerdict,
  OverrideDisposition,
} from './guideline-verdict'
import type { StrictGuidelineCategory } from './writer-prompt-signals'

/** One `content_outputs` row, as the report reads it. */
/** ENG-372 — the reasons the §15 check records for declining to run. */
export type GuidelineSkipReason = 'not_article_format' | 'body_unresolved' | 'enforcement_disabled'

export interface GuidelineReportRow {
  id: string
  client_workspace_id: string | null
  created_at: string | null
  guideline_verdict: GuidelineVerdict | null
  guideline_check: GuidelineCheckRecord | null
  /**
   * ENG-372. NULL on rows created before 2026-08-23, and on rows where the check RAN (the verdict
   * carries that). Non-null only when the check declined, saying which of the three reasons applied.
   */
  guideline_skip_reason?: GuidelineSkipReason | null
}

/** One clearance, from `client_workspace_audit_log`. */
export interface GuidelineClearanceRow {
  workspaceId: string | null
  disposition: OverrideDisposition | null
}

export interface GuidelineRuleCount {
  rule: string
  category: StrictGuidelineCategory | null
  /** How many pieces this rule blocked in the window. */
  blocked: number
  /**
   * The rule's own block rate over the MEASURED denominator for its workspace — the figure R21's
   * mute threshold is compared against.
   */
  blockRate: number
  /** True when this rule has crossed the mute threshold and is now a warning (R21, KTD16). */
  muted: boolean
}

export interface GuidelineWorkspaceReport {
  workspaceId: string
  /** `compliant + violated`. The ONLY denominator; never a piece count. */
  measured: number
  compliant: number
  violated: number
  /** Blocked ÷ measured, or null when nothing was measured — never 0, never 100%. */
  blockRate: number | null
  /** Excluded from the denominator, reported as their own shares over ALL judged pieces. */
  notApplicable: number
  judgeFailed: number
  /**
   * Pieces where the check did not run at all.
   *
   * ⚠ The name predates ENG-372 and is now WIDER than it reads: this is every unjudged piece, not
   * only the flag-was-off ones. It used to be described as "almost always because KTD6's flag was
   * off" — an inference, and the one ENG-368 spent a three-table join disproving. `skipReasons`
   * below carries the recorded fact; keep reading this as the TOTAL and that as the breakdown.
   */
  gateDisabled: number
  /**
   * ENG-372 — why the unjudged pieces were unjudged, from the row rather than from a guess.
   *
   * `unrecorded` is rows created before the column existed (2026-08-23) — deliberately not
   * backfilled, because inferring per-row history from data that cannot distinguish the four causes
   * is the defect itself. It shrinks to zero on its own as the window rolls forward, and while it is
   * non-zero it is the honest statement that those rows cannot be explained.
   *
   * These four sum to `gateDisabled`.
   */
  skipReasons: {
    notArticleFormat: number
    bodyUnresolved: number
    enforcementDisabled: number
    unrecorded: number
  }
  /** `judgeFailed / total`. The success criterion is under 2%; a block rate cannot show it. */
  judgeFailedShare: number | null
  gateDisabledShare: number | null
  /** Pieces that were repaired and came back clean — distinguishable from never-violated. */
  repairedToCompliant: number
  /** Repairs excluded from the block rate because the repair CALL failed, not the piece. */
  repairTruncated: number
  /**
   * ─── The word band (ENG-327), counted apart from the block rate on purpose ───
   *
   * A band miss WARNS since 2026-08-22; it does not refuse. So it is deliberately absent from
   * `violated`, from `blockRate` and from `rules` — folding an advisory measure into the refusal
   * rate is exactly what made MENA Fintech read 75% blocked on three pieces the judge passed
   * `compliant`, and it is the number ENG-313's enforcement decision turns on.
   *
   * Counted over every judged row, not only blocked ones — a piece can be over the cap with a
   * clean verdict, which is now the ordinary case.
   */
  lengthFlagged: number
  /** Over and under are split: they call for OPPOSITE corrections and cancel out if pooled. */
  lengthOver: number
  lengthUnder: number
  /**
   * The largest single overshoot and undershoot, in words. `null` when nothing missed that way.
   *
   * A count alone cannot tell "three pieces ran 5 words long" from "three ran 350 words long", and
   * those are a rounding error and a broken brief respectively — which is the question ENG-317 asks
   * of this data ("is 600–800 too tight for this client?").
   */
  worstOverBy: number | null
  worstUnderBy: number | null
  rules: GuidelineRuleCount[]
  /** What operators said about the blocks they cleared. Empty when nobody cleared anything. */
  dispositions: Record<OverrideDisposition, number>
  clearances: number
  /**
   * Countable §15 limits this check does not judge and no mechanism enforces (R2).
   *
   * Reported so a limit that fell between the judge and the checker is VISIBLE rather than silently
   * unenforced — which is the exact failure R2 exists to name.
   */
  unenforcedCountable: string[]
}

/**
 * A rule is muted once its block rate crosses this AND it has blocked at least
 * {@link MUTE_MIN_BLOCKS} pieces (R21, KTD16).
 *
 * ─── THE NUMBER IS A PLACEHOLDER AND SAYS SO ───
 *
 * The plan's Open Questions leave the threshold to the week-three measurement, and shipping a
 * GUESSED number that silently mutes rules on no evidence is worse than shipping none. So the
 * default is deliberately high enough that nothing on today's fleet can reach it by accident, the
 * env var is how it gets set once there is a measurement, and {@link MUTE_MIN_BLOCKS} stops a
 * one-of-one workspace muting a rule at 100% on a single article.
 *
 * MUTING IS CONTAINED THREE WAYS (KTD16), because the named risk is a genuinely important red line
 * that the writer genuinely violates often muting itself:
 *   1. a muted rule DOWNGRADES to a recorded warning; it does not go silent;
 *   2. it is reported as muted beside its own block rate, on this surface;
 *   3. re-arming requires a human — nothing here un-mutes a rule whose rate later falls.
 */
export const GUIDELINE_RULE_MUTE_THRESHOLD =
  Number(process.env.GUIDELINE_RULE_MUTE_THRESHOLD ?? '') || 0.9

/**
 * Has an operator actually SET the threshold?
 *
 * The generation seam uses this to skip the muted-rules read entirely when nobody has configured a
 * number — which is the state this ships in, by design. The mechanism is complete; it simply cannot
 * fire on a placeholder, and a query per article for a feature that cannot fire is a cost with no
 * answer behind it. The day the week-three measurement sets the env, the read starts happening and
 * nothing else changes.
 */
export function isRuleMuteConfigured(): boolean {
  const raw = process.env.GUIDELINE_RULE_MUTE_THRESHOLD
  if (raw == null || raw.trim() === '') return false
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 1
}

/**
 * Which rules are currently muted for one workspace (R21) — read at the generation seam.
 *
 * FAILS TOWARD BLOCKING. A read error, a missing threshold, or an empty window all yield an empty
 * set, which means every rule still refuses. That is the correct direction for a switch attached to
 * a refusal: not being able to tell whether a rule should be muted must never quietly stop it
 * protecting anything.
 */
export async function loadMutedGuidelineRules(
  client: { from: (table: string) => never },
  workspaceId: string | null | undefined,
  windowDays = 21,
): Promise<Set<string>> {
  if (!isRuleMuteConfigured() || !workspaceId) return new Set()
  const since = new Date(Date.now() - windowDays * 86_400_000).toISOString()
  try {
    const query = client.from('content_outputs') as unknown as {
      select: (cols: string) => {
        eq: (c: string, v: unknown) => {
          gte: (c: string, v: unknown) => Promise<{ data: GuidelineReportRow[] | null; error: unknown }>
        }
      }
    }
    const { data, error } = await query
      .select('id, client_workspace_id, created_at, guideline_verdict, guideline_check')
      .eq('client_workspace_id', workspaceId)
      .gte('created_at', since)
    if (error || !data) return new Set()
    const report = buildGuidelineReport(data)[0]
    return new Set((report?.rules ?? []).filter((r) => r.muted).map((r) => r.rule))
  } catch (err) {
    console.error('[guideline-report] muted-rule read failed; every rule keeps blocking', {
      workspaceId,
      error: err instanceof Error ? err.message : String(err),
    })
    return new Set()
  }
}

/** A rule cannot mute itself on a handful of pieces. */
export const MUTE_MIN_BLOCKS = 10

/**
 * Rules a human has RE-ARMED, and rules a human has muted by hand.
 *
 * Re-arming is a human action by construction: this list is an env var, so a rule whose rate falls
 * back below the threshold does NOT un-mute itself — somebody has to add it here. That asymmetry is
 * the whole of R21's "re-armed only by a human".
 */
function rearmedRules(): Set<string> {
  return new Set(
    (process.env.GUIDELINE_REARMED_RULES ?? '')
      .split('|')
      .map((r) => r.trim())
      .filter((r) => r !== ''),
  )
}

function emptyDispositions(): Record<OverrideDisposition, number> {
  return { judge_was_right: 0, judge_was_wrong: 0, rule_is_wrong: 0 }
}

/**
 * Build the per-workspace report from persisted verdicts and clearances.
 *
 * PURE. No I/O, no clock — the caller supplies the window's rows, so the same figures can be
 * produced from a test fixture, a script, or the route.
 */
export function buildGuidelineReport(
  rows: readonly GuidelineReportRow[],
  clearances: readonly GuidelineClearanceRow[] = [],
): GuidelineWorkspaceReport[] {
  const rearmed = rearmedRules()
  // NOTHING mutes until an operator has SET the threshold. The 0.9 fallback exists so the constant
  // is always a number; it is NOT a policy, and treating it as one would mute rules on exactly the
  // no-evidence basis the plan's Open Question refuses. Checked here rather than only in the loader
  // because the REPORT is what an operator reads — a rule shown as "muted" that is in fact still
  // blocking is a wrong answer on the surface the whole trigger is evaluated from.
  const muteConfigured = isRuleMuteConfigured()
  const byWorkspace = new Map<string, GuidelineReportRow[]>()
  for (const row of rows) {
    const key = row.client_workspace_id ?? 'self_serve'
    const list = byWorkspace.get(key)
    if (list) list.push(row)
    else byWorkspace.set(key, [row])
  }

  const out: GuidelineWorkspaceReport[] = []
  for (const [workspaceId, workspaceRows] of byWorkspace) {
    let compliant = 0
    let violated = 0
    let notApplicable = 0
    let judgeFailed = 0
    let gateDisabled = 0
    // ENG-372 — the breakdown behind `gateDisabled`. These four always sum to it.
    let skipNotArticleFormat = 0
    let skipBodyUnresolved = 0
    let skipEnforcementDisabled = 0
    let skipUnrecorded = 0
    let repairedToCompliant = 0
    let repairTruncated = 0
    let lengthFlagged = 0
    let lengthOver = 0
    let lengthUnder = 0
    let worstOverBy = 0
    let worstUnderBy = 0
    const ruleBlocks = new Map<string, { category: StrictGuidelineCategory | null; blocked: number }>()
    const unenforced = new Set<string>()

    for (const row of workspaceRows) {
      // A NULL verdict means the check did not run. Counted as its OWN share: a fleet whose gate is
      // disabled looks identical to a fleet with no violations if this is dropped.
      //
      // ENG-372 — the cause is now READ off the row instead of assumed. The old comment here said
      // "almost always because KTD6's flag was off", and ENG-368 spent a three-table join
      // discovering that 135 of them were actually free-form text runs the format check declined.
      // An unrecorded reason is reported as unrecorded, never folded into the flag-was-off count.
      if (row.guideline_verdict == null) {
        gateDisabled += 1
        switch (row.guideline_skip_reason ?? null) {
          case 'not_article_format': skipNotArticleFormat += 1; break
          case 'body_unresolved': skipBodyUnresolved += 1; break
          case 'enforcement_disabled': skipEnforcementDisabled += 1; break
          default: skipUnrecorded += 1
        }
        continue
      }
      for (const line of row.guideline_check?.unenforcedCountable ?? []) unenforced.add(line)

      // ─── The word band, counted on EVERY judged row (ENG-327) ───
      //
      // Outside the verdict switch below on purpose, and this is the load-bearing detail. Since
      // 2026-08-22 a band miss does not block, so counting it only under `case 'violated'` would
      // count almost none of them — and a piece can equally be over the cap with a clean judge
      // verdict, or inside the band and blocked on prose. Those are independent facts and the
      // report has to keep them independent.
      //
      // Over and under are separated because they call for OPPOSITE corrections: a workspace
      // running long wants a tighter target, one running short wants a longer brief. Pooled, they
      // cancel out and read as a band that fits.
      for (const lv of row.guideline_check?.lengthViolations ?? []) {
        lengthFlagged += 1
        if (lv.code === 'article_words_over') {
          lengthOver += 1
          worstOverBy = Math.max(worstOverBy, lv.actual - lv.max)
        } else {
          lengthUnder += 1
          worstUnderBy = Math.max(worstUnderBy, lv.min - lv.actual)
        }
      }

      const repair = row.guideline_check?.repair
      if (repair?.outcome === 'truncated') repairTruncated += 1

      switch (row.guideline_verdict) {
        case 'compliant':
          compliant += 1
          // A piece that was VIOLATED before its repair and compliant after is a different fact
          // from one that never violated, and the pre-repair verdict is what makes them
          // distinguishable (KTD10).
          if (row.guideline_check?.preRepair?.outcome === 'violated') repairedToCompliant += 1
          break
        case 'violated':
        case 'stale_after_violation':
          violated += 1
          for (const v of row.guideline_check?.final.violations ?? []) {
            const existing = ruleBlocks.get(v.redLine)
            if (existing) existing.blocked += 1
            else ruleBlocks.set(v.redLine, { category: v.category, blocked: 1 })
          }
          break
        case 'judge_failed':
          judgeFailed += 1
          break
        case 'not_applicable':
          notApplicable += 1
          break
      }
    }

    const measured = compliant + violated
    const total = workspaceRows.length
    const workspaceClearances = clearances.filter((c) => (c.workspaceId ?? 'self_serve') === workspaceId)
    const dispositions = emptyDispositions()
    for (const c of workspaceClearances) {
      if (c.disposition) dispositions[c.disposition] += 1
    }

    out.push({
      workspaceId,
      measured,
      compliant,
      violated,
      // NULL, never 0. A workspace with no strict rules has NO rate — reporting 0% blocked would
      // read as a perfect score for a client nothing was ever checked against, and reporting 100%
      // compliant would be counting a skip as a pass.
      blockRate: measured === 0 ? null : violated / measured,
      notApplicable,
      judgeFailed,
      gateDisabled,
      skipReasons: {
        notArticleFormat: skipNotArticleFormat,
        bodyUnresolved: skipBodyUnresolved,
        enforcementDisabled: skipEnforcementDisabled,
        unrecorded: skipUnrecorded,
      },
      judgeFailedShare: total === 0 ? null : judgeFailed / total,
      gateDisabledShare: total === 0 ? null : gateDisabled / total,
      repairedToCompliant,
      repairTruncated,
      lengthFlagged,
      lengthOver,
      lengthUnder,
      // NULL, never 0 — "no piece missed the cap" and "the worst miss was 0 words" are different
      // facts, and 0 would read as the second.
      worstOverBy: lengthOver === 0 ? null : worstOverBy,
      worstUnderBy: lengthUnder === 0 ? null : worstUnderBy,
      rules: Array.from(ruleBlocks.entries())
        .map(([rule, { category, blocked }]) => {
          const blockRate = measured === 0 ? 0 : blocked / measured
          return {
            rule,
            category,
            blocked,
            blockRate,
            muted:
              muteConfigured
              && !rearmed.has(rule)
              && blocked >= MUTE_MIN_BLOCKS
              && blockRate >= GUIDELINE_RULE_MUTE_THRESHOLD,
          }
        })
        .sort((a, b) => b.blocked - a.blocked || a.rule.localeCompare(b.rule)),
      dispositions,
      clearances: workspaceClearances.length,
      unenforcedCountable: Array.from(unenforced).sort(),
    })
  }

  return out.sort((a, b) => a.workspaceId.localeCompare(b.workspaceId))
}

/**
 * Is this rule currently muted for this workspace (R21)?
 *
 * Read by the generation seam so a muted rule's violation is RECORDED AS A WARNING rather than
 * turned into a block. It is not silenced: the piece still carries the record, and the rule still
 * appears on the counts surface with its rate beside the word "muted".
 */
export function isRuleMuted(report: GuidelineWorkspaceReport | undefined, rule: string): boolean {
  return report?.rules.some((r) => r.rule === rule && r.muted) ?? false
}
