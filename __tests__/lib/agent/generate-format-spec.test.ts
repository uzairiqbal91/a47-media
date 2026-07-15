/**
 * generate_full_pipeline → format-spec lookup (regression).
 *
 * The agent's content generator looked the format spec up with `.select('id, name')`, but
 * `format_specs` has no `name` column (it is id, format, spec_name, spec_details, is_active). So the
 * query errored on EVERY call and the tool returned "Format not found in database" for every format —
 * the agent could never produce anything. This guards the fix: select a real column, and the coarse
 * 'text' format resolves past the gate (a "Text Post" spec exists).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async (workspaceId: string, actorUserId: string) => ({
    ok: true,
    workspaceId,
    actorUserId,
    via: 'owner',
    workspace: { id: workspaceId, created_by: actorUserId },
    client: {},
  })),
}))
// The tool-policy gate is covered elsewhere; here it is a no-op so we exercise the lookup.
vi.mock('@/lib/agent/tool-policy', async (orig) => ({
  ...(await orig<typeof import('@/lib/agent/tool-policy')>()),
  assertToolEnabled: vi.fn(async () => {}),
}))
// Stub the orchestrator so the test stops right after the format-spec lookup rather than running
// a real generation. `skipped` makes executeGenerateFullPipeline return immediately.
const prepareRunMock = vi.fn(async (..._args: unknown[]) => ({ skipped: true, reason: 'stubbed-in-test' }))
vi.mock('@/lib/automation/orchestrator', () => ({
  prepareRun: (...a: unknown[]) => prepareRunMock(...a),
  routeByFormat: vi.fn(),
}))

import { executeAgentTool } from '@/lib/agent/agent-tools'

const WS = 'ws-1'
const USER = 'user-1'

/** Records the column list passed to `format_specs.select(...)` and stubs the two reads the tool does. */
function serviceClient(rec: { formatSpecSelect?: string }) {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {}
      b.select = (cols: string) => {
        if (table === 'format_specs') rec.formatSpecSelect = cols
        return b
      }
      b.eq = () => b
      b.ilike = () => b
      b.limit = () => b
      b.maybeSingle = () =>
        Promise.resolve({ data: table === 'format_specs' ? { id: 'fs-text' } : null, error: null })
      b.single = () =>
        Promise.resolve({
          data: table === 'client_workspaces' ? { lens_id: 'lens-1', agent_config: {} } : null,
          error: null,
        })
      return b
    },
  } as unknown as SupabaseClient
}

describe('generate_full_pipeline — format-spec lookup', () => {
  beforeEach(() => prepareRunMock.mockClear())

  it('selects a real column (id) and clears the format gate for text', async () => {
    const rec: { formatSpecSelect?: string } = {}
    const result = await executeAgentTool(
      'generate_full_pipeline',
      { format: 'text', article_id: 'a1' },
      WS,
      USER,
      serviceClient(rec),
    )

    // The bug: `.select('id, name')` referenced a column that does not exist.
    expect(rec.formatSpecSelect).toBe('id')
    expect(rec.formatSpecSelect).not.toContain('name')
    // Reaching prepareRun proves the format gate passed (no "Format not found").
    expect(prepareRunMock).toHaveBeenCalledTimes(1)
    expect(result.error ?? '').not.toMatch(/not found in database/i)
  })
})
