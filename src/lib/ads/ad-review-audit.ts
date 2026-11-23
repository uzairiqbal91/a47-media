/**
 * ENG-2265 — the Ad review audit: "Was the AI right?" on each check of each AI check run, and the
 * per-check summary. Pure: no database or network here.
 *
 * A staff member marks one check of one `ad_check_runs` run Right or Wrong. The newest mark for a
 * (run, check) counts. Counting against what the AI said in that run:
 *   - Right  → the AI was right (whether it flagged the check or passed it).
 *   - Wrong on a pass or skip → the AI missed a real problem ("missed").
 *   - Wrong on a fail or warning → the AI flagged something that wasn't wrong ("false alarm").
 */
import { z } from 'zod'
import { AD_CHECK_LABELS, type AnyCheckId } from './ad-review-checks'
import { parseAiCheck } from './ad-review-view'

export const CHECK_VERDICTS = ['right', 'wrong'] as const
export type CheckVerdict = (typeof CHECK_VERDICTS)[number]
export const CHECK_VERDICT_NOTE_MAX = 300

/** The newest mark on one check of one run. */
export interface CheckMark {
  verdict: CheckVerdict
  note: string | null
  reviewerName: string | null
  createdAt: string
}

export const markKey = (runId: string, checkId: string) => `${runId}:${checkId}`

/** Rows newest first; the first one for each (run, check) wins. */
export function latestMarks(
  rows: Array<{ ad_check_run_id: string; check_id: string; verdict: string; note: string | null; reviewerName: string | null; created_at: string }>,
): Map<string, CheckMark> {
  const out = new Map<string, CheckMark>()
  for (const r of rows) {
    if (r.verdict !== 'right' && r.verdict !== 'wrong') continue
    const key = markKey(r.ad_check_run_id, r.check_id)
    if (!out.has(key)) out.set(key, { verdict: r.verdict, note: r.note, reviewerName: r.reviewerName, createdAt: r.created_at })
  }
  return out
}

const verdictFormSchema = z.object({
  runId: z.string().uuid(),
  checkId: z.string().regex(/^[a-z_]{1,40}$/),
  verdict: z.enum(CHECK_VERDICTS),
  note: z.string().max(CHECK_VERDICT_NOTE_MAX),
})

export type CheckVerdictFormResult =
  | { ok: true; value: { runId: string; checkId: string; verdict: CheckVerdict; note: string | null } }
  | { ok: false; error: string }

/** Only what the buttons send. The reviewer, and whether the run and check exist, come from the server. */
export function parseCheckVerdictForm(form: FormData): CheckVerdictFormResult {
  const parsed = verdictFormSchema.safeParse({
    runId: String(form.get('runId') ?? ''),
    checkId: String(form.get('checkId') ?? ''),
    verdict: String(form.get('verdict') ?? ''),
    note: String(form.get('note') ?? '').trim(),
  })
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0]
    if (field === 'verdict') return { ok: false, error: 'Pick Right or Wrong.' }
    if (field === 'note') return { ok: false, error: `Keep the note under ${CHECK_VERDICT_NOTE_MAX} characters.` }
    return { ok: false, error: 'This check could not be found.' }
  }
  const { runId, checkId, verdict, note } = parsed.data
  return { ok: true, value: { runId, checkId, verdict, note: verdict === 'wrong' && note ? note : null } }
}

/** One saved run, as the audit reads it. */
export interface AuditRun {
  id: string
  checkVersion: number
  result: unknown
}

export interface AuditRow {
  id: AnyCheckId
  label: string
  /** Runs in this version and mode that have this check. */
  runs: number
  /** Of those, the runs where the AI failed or warned on it. */
  flagged: number
  /** Runs where a staff member marked this check. */
  judged: number
  right: number
  missed: number
  falseAlarm: number
}

export interface AuditSummary {
  version: number | null
  mode: 'ad' | 'reel'
  /** Every version that has runs in this mode, newest first, for the switch. */
  versions: number[]
  /** Whether any run in this mode is a Reel / an ad, for the mode switch. */
  modes: Array<'ad' | 'reel'>
  runs: number
  rows: AuditRow[]
}

/**
 * The per-check counts for one check-list version and mode. With no version asked for (or one with
 * no runs), the newest version that has runs in that mode is used.
 */
export function auditSummary(
  runs: AuditRun[],
  marks: Map<string, CheckMark>,
  want: { version?: number | null; mode?: 'ad' | 'reel' } = {},
): AuditSummary {
  const parsed = runs.flatMap((r) => {
    const check = parseAiCheck(r.result)
    return check ? [{ run: r, check }] : []
  })
  const mode = want.mode ?? 'ad'
  const modes = (['ad', 'reel'] as const).filter((m) => parsed.some((p) => p.check.mode === m))
  const inMode = parsed.filter((p) => p.check.mode === mode)
  const versions = [...new Set(inMode.map((p) => p.check.version))].sort((a, b) => b - a)
  const version = want.version != null && versions.includes(want.version) ? want.version : (versions[0] ?? null)
  const chosen = inMode.filter((p) => p.check.version === version)

  const rows = new Map<AnyCheckId, AuditRow>()
  for (const { run, check } of chosen) {
    for (const c of check.checks) {
      const row =
        rows.get(c.id) ??
        { id: c.id, label: AD_CHECK_LABELS[c.id], runs: 0, flagged: 0, judged: 0, right: 0, missed: 0, falseAlarm: 0 }
      rows.set(c.id, row)
      row.runs += 1
      const flagged = c.status === 'fail' || c.status === 'warn'
      if (flagged) row.flagged += 1
      const mark = marks.get(markKey(run.id, c.id))
      if (!mark) continue
      row.judged += 1
      if (mark.verdict === 'right') row.right += 1
      else if (flagged) row.falseAlarm += 1
      else row.missed += 1
    }
  }
  return { version, mode, versions, modes, runs: chosen.length, rows: [...rows.values()] }
}
