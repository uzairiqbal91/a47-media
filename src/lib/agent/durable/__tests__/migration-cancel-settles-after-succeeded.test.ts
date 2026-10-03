import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * ENG-1019 — Stop after a step had already succeeded sent the task to `needs_reconciliation` and
 * froze the conversation. A source test because this migration is hand-applied and no CI runs SQL;
 * the behaviour itself was checked on the staging database in a rolled-back transaction.
 *
 * Pins the decision (Andre, 3 Oct): `succeeded` is resolved on Stop, `indeterminate` still
 * escalates, and in-flight effects still hold the task in `cancelling`.
 */
const SQL = fs.readFileSync(
  path.resolve(
    __dirname,
    '../../../../../supabase/migrations/20261003_10_cancel_settles_after_succeeded_effects.sql',
  ),
  'utf8',
)
const BODY = SQL.slice(SQL.indexOf('AS $function$'), SQL.lastIndexOf('$function$;'))

/** The effect states in the last `e.state IN (...)` filter before `marker`. */
function statesIn(marker: string): string[] {
  const at = BODY.indexOf(marker)
  expect(at, `${marker} block is missing`).toBeGreaterThan(-1)
  const filters = [...BODY.slice(0, at).matchAll(/AND e\.state IN \(([^)]*)\)/g)]
  expect(filters.length).toBeGreaterThan(0)
  return filters[filters.length - 1][1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).sort()
}

describe('20261003_10_cancel_settles_after_succeeded_effects.sql', () => {
  it('escalates only indeterminate effects, so a succeeded step lets the task settle cancelled', () => {
    expect(statesIn("'status', 'needs_reconciliation'")).toEqual(['indeterminate'])
    expect(BODY).not.toContain("'succeeded'")
  })

  it('still keeps the task cancelling while an effect is in flight', () => {
    expect(statesIn("'pendingEffectIds'")).toEqual(
      ['cancel_requested', 'claimed', 'pending', 'submitted'],
    )
  })

  it('never refunds: it only sums credits the generation refund paths already wrote', () => {
    expect(BODY).not.toMatch(/refunded_credits\s*=/)
    expect(BODY).not.toMatch(/UPDATE\s+agent_runtime\.effects/i)
  })

  it('stays SECURITY DEFINER and service-role only', () => {
    expect(SQL).toMatch(/SECURITY DEFINER\s+SET search_path = pg_catalog, public, agent_runtime/)
    expect(SQL).toMatch(/REVOKE EXECUTE ON FUNCTION public\.settle_agent_task_cancellation\(uuid\)\s+FROM PUBLIC, anon, authenticated;/)
    expect(SQL).toMatch(/GRANT EXECUTE ON FUNCTION public\.settle_agent_task_cancellation\(uuid\)\s+TO service_role;/)
  })
})
