import { describe, expect, it } from 'vitest'
import { auditSummary, latestMarks, markKey, parseCheckVerdictForm } from '../ad-review-audit'

const RUN_ID = '0f3c1a52-2b6e-4f1e-9a51-6f1f0c9b1d2a'

const form = (fields: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) f.set(k, v)
  return f
}

const result = (v: number, checks: Record<string, { pass: boolean; status?: string }>, mode?: 'reel') => ({
  v,
  ...(mode ? { mode } : {}),
  overall: Object.values(checks).every((c) => c.pass) ? 'pass' : 'fail',
  checks: Object.fromEntries(Object.entries(checks).map(([id, c]) => [id, { ...c, reason: 'r' }])),
})
const ok = { pass: true }
const warn = { pass: true, status: 'warn' }
const fail = { pass: false }
const v2 = (over: Record<string, { pass: boolean; status?: string }> = {}) =>
  result(2, { brand: ok, hook: ok, offer: ok, cta: ok, length: ok, captions: ok, payoff: ok, audio: ok, ...over })

describe('parseCheckVerdictForm (ENG-2265)', () => {
  it('takes the run, the check, Right or Wrong, and a note only on Wrong', () => {
    expect(parseCheckVerdictForm(form({ runId: RUN_ID, checkId: 'payoff', verdict: 'wrong', note: '  hand at 0:04 ' }))).toEqual({
      ok: true,
      value: { runId: RUN_ID, checkId: 'payoff', verdict: 'wrong', note: 'hand at 0:04' },
    })
    expect(parseCheckVerdictForm(form({ runId: RUN_ID, checkId: 'payoff', verdict: 'right', note: 'ignored' }))).toMatchObject({
      ok: true,
      value: { verdict: 'right', note: null },
    })
  })

  it('refuses a bad run id, check id, verdict or a long note', () => {
    expect(parseCheckVerdictForm(form({ runId: 'nope', checkId: 'payoff', verdict: 'right' }))).toEqual({ ok: false, error: 'This check could not be found.' })
    expect(parseCheckVerdictForm(form({ runId: RUN_ID, checkId: 'Payoff!', verdict: 'right' })).ok).toBe(false)
    expect(parseCheckVerdictForm(form({ runId: RUN_ID, checkId: 'payoff', verdict: 'maybe' }))).toEqual({ ok: false, error: 'Pick Right or Wrong.' })
    expect(parseCheckVerdictForm(form({ runId: RUN_ID, checkId: 'payoff', verdict: 'wrong', note: 'x'.repeat(301) })).ok).toBe(false)
  })
})

describe('latestMarks (ENG-2265)', () => {
  it('keeps the newest mark per run and check (rows come newest first)', () => {
    const marks = latestMarks([
      { ad_check_run_id: 'r1', check_id: 'payoff', verdict: 'wrong', note: 'at 0:06', reviewerName: 'Andre', created_at: '2026-11-23T10:00:00Z' },
      { ad_check_run_id: 'r1', check_id: 'payoff', verdict: 'right', note: null, reviewerName: 'Andre', created_at: '2026-11-23T09:00:00Z' },
      { ad_check_run_id: 'r1', check_id: 'audio', verdict: 'bogus', note: null, reviewerName: null, created_at: '2026-11-23T09:00:00Z' },
    ])
    expect(marks.get(markKey('r1', 'payoff'))).toMatchObject({ verdict: 'wrong', note: 'at 0:06' })
    expect(marks.has(markKey('r1', 'audio'))).toBe(false)
  })
})

describe('auditSummary (ENG-2265)', () => {
  const runs = [
    { id: 'a', checkVersion: 2, result: v2({ payoff: warn }) },
    { id: 'b', checkVersion: 2, result: v2({ captions: fail }) },
    { id: 'c', checkVersion: 1, result: result(1, { brand: ok, hook: ok, offer: ok, cta: ok, length: ok, captions: fail }) },
    { id: 'd', checkVersion: 8, result: result(8, { hook: fail }, 'reel') },
  ]
  const mark = (verdict: 'right' | 'wrong') => ({ verdict, note: null, reviewerName: null, createdAt: '2026-11-23T10:00:00Z' })

  it('counts right, missed and false alarm per check, for the newest version by default', () => {
    const marks = new Map([
      [markKey('a', 'payoff'), mark('right')], // flagged and right
      [markKey('b', 'payoff'), mark('wrong')], // passed but wrong: missed
      [markKey('b', 'captions'), mark('wrong')], // failed but wrong: false alarm
    ])
    const s = auditSummary(runs, marks)
    expect(s.version).toBe(2)
    expect(s.versions).toEqual([2, 1])
    expect(s.modes).toEqual(['ad', 'reel'])
    expect(s.runs).toBe(2)
    expect(s.rows.find((r) => r.id === 'payoff')).toMatchObject({ runs: 2, flagged: 1, judged: 2, right: 1, missed: 1, falseAlarm: 0 })
    expect(s.rows.find((r) => r.id === 'captions')).toMatchObject({ runs: 2, flagged: 1, judged: 1, right: 0, missed: 0, falseAlarm: 1 })
    expect(s.rows.find((r) => r.id === 'brand')).toMatchObject({ runs: 2, flagged: 0, judged: 0 })
  })

  it('switches version and mode; an unknown version falls back to the newest', () => {
    const v1 = auditSummary(runs, new Map(), { version: 1 })
    expect(v1.version).toBe(1)
    expect(v1.rows.map((r) => r.id)).toEqual(['brand', 'hook', 'offer', 'cta', 'length', 'captions'])
    expect(auditSummary(runs, new Map(), { version: 99 }).version).toBe(2)
    const reel = auditSummary(runs, new Map(), { mode: 'reel' })
    expect(reel).toMatchObject({ version: 8, mode: 'reel', runs: 1 })
    expect(reel.rows.find((r) => r.id === 'hook')).toMatchObject({ flagged: 1 })
  })

  it('reads no runs as no version and no rows', () => {
    expect(auditSummary([], new Map())).toMatchObject({ version: null, runs: 0, rows: [], versions: [] })
  })
})
