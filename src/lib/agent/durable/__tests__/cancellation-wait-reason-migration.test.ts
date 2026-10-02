import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * ENG-1018 — Stop on a WAITING chat request 400'd: `request_agent_cancellation` moved the task to
 * `cancelling` and left its `status_reason`, which `agent_tasks_wait_reason_check` allows only while
 * `waiting`.
 *
 * Source test, because this function is hand-applied (staging by psql, production by the Supabase
 * MCP) and the real-Postgres harness (`__tests__/integration/agent-workflow-production.test.ts`,
 * which carries the behavioural version of this) does not build on this machine today. The window
 * in which a regression is catchable is "when someone reads the file", so the file is read here.
 */
const MIGRATIONS = path.resolve(__dirname, '../../../../../supabase/migrations')
const read = (file: string) => fs.readFileSync(path.join(MIGRATIONS, file), 'utf8')

const FOUNDATION = read('20260722090000_agent_workflow_production.sql')
const FIX = read('20261002_03_agent_cancellation_clears_wait_reason.sql')

/** The body of one `CREATE OR REPLACE FUNCTION public.<name>(` … `$function$;` in `sql`. */
function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  expect(start).toBeGreaterThanOrEqual(0)
  const end = sql.indexOf('$function$;', start)
  expect(end).toBeGreaterThan(start)
  return sql.slice(start, end)
}

describe('ENG-1018 request_agent_cancellation clears the wait reason', () => {
  it('the check it has to satisfy still forbids a reason outside waiting', () => {
    expect(FOUNDATION).toMatch(
      /ADD CONSTRAINT agent_tasks_wait_reason_check CHECK \([\s\S]*?\(status = 'waiting' AND status_reason IS NOT NULL[\s\S]*?OR \(status <> 'waiting' AND status_reason IS NULL\)/,
    )
  })

  it('moves to cancelling and clears status_reason in the same UPDATE', () => {
    const body = functionBody(FIX, 'request_agent_cancellation')
    expect(body).toMatch(
      /UPDATE public\.agent_tasks\s+SET status = 'cancelling', status_reason = NULL, current_stage = 'cancelling',/,
    )
  })

  it('changes nothing else: the fix is the foundation function plus one assignment', () => {
    const before = functionBody(FOUNDATION, 'request_agent_cancellation')
    const after = functionBody(FIX, 'request_agent_cancellation')
    expect(after.replace(' status_reason = NULL,', '')).toBe(before)
  })

  it('keeps it service-only, SECURITY DEFINER, with the pinned search_path', () => {
    const body = functionBody(FIX, 'request_agent_cancellation')
    expect(body).toMatch(/SECURITY DEFINER\nSET search_path = pg_catalog, public\n/)
    expect(FIX).toMatch(
      /REVOKE EXECUTE ON FUNCTION public\.request_agent_cancellation\(uuid,uuid,text\) FROM PUBLIC, anon, authenticated;/,
    )
    expect(FIX).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.request_agent_cancellation\(uuid,uuid,text\) TO service_role;/,
    )
    expect(FIX).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.request_agent_cancellation\([^)]*\) TO (anon|authenticated)/)
  })

  it('every other way out of waiting already clears the reason', () => {
    expect(functionBody(FOUNDATION, 'acquire_agent_compute_slot'))
      .toMatch(/SET status = 'running', status_reason = NULL,/)
    expect(functionBody(FOUNDATION, 'mark_agent_task_terminal'))
      .toMatch(/SET status = p_terminal_status,\s+status_reason = NULL,/)
  })
})
