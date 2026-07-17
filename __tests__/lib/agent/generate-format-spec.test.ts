/**
 * generate_full_pipeline — free-form format resolution (#369) + the original
 * format-spec-lookup regression it grew out of.
 *
 * History: the tool first looked the spec up with `.select('id, name')`, but
 * `format_specs` has no `name` column, so every call errored ("Format not
 * found in database") and the agent could produce nothing. It was then a coarse
 * 5-enum resolved by `.ilike('%text%')`, which collapsed EVERY text request to
 * the 40-220 word "Text Post". #369 makes it free-form: the agent picks a
 * modality and describes the format; TEXT anchors the NOT-NULL FK to the
 * reusable "Custom Text" base spec and carries the real request in
 * `runs.metadata.format_intent`; media resolves to an existing preset with no
 * intent (unchanged pipeline).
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
vi.mock('@/lib/agent/tool-policy', async (orig) => ({
  ...(await orig<typeof import('@/lib/agent/tool-policy')>()),
  assertToolEnabled: vi.fn(async () => {}),
}))
const prepareRunMock = vi.fn(async (..._args: unknown[]) => ({ skipped: true, reason: 'stubbed-in-test' }))
vi.mock('@/lib/automation/orchestrator', () => ({
  prepareRun: (...a: unknown[]) => prepareRunMock(...a),
  routeByFormat: vi.fn(),
}))

import { executeAgentTool } from '@/lib/agent/agent-tools'

const WS = 'ws-1'
const USER = 'user-1'

/**
 * Records the columns + eq filters used on `format_specs` and stubs the reads.
 * `.maybeSingle()` returns a spec id for format_specs and the workspace lens for
 * client_workspaces, so the tool reaches prepareRun.
 */
function serviceClient(rec: { formatSpecSelect?: string; eqs?: Array<[string, unknown]> }) {
  rec.eqs = []
  return {
    from(table: string) {
      const b: Record<string, unknown> = {}
      b.select = (cols: string) => {
        if (table === 'format_specs') rec.formatSpecSelect = cols
        return b
      }
      b.eq = (col: string, val: unknown) => {
        if (table === 'format_specs') rec.eqs!.push([col, val])
        return b
      }
      b.ilike = () => b
      b.limit = () => b
      b.maybeSingle = () =>
        Promise.resolve({ data: table === 'format_specs' ? { id: 'fs-1' } : null, error: null })
      b.single = () =>
        Promise.resolve({
          data: table === 'client_workspaces' ? { lens_id: 'lens-1', agent_config: {} } : null,
          error: null,
        })
      return b
    },
  } as unknown as SupabaseClient
}

function run(args: Record<string, unknown>, rec: { formatSpecSelect?: string; eqs?: Array<[string, unknown]> }) {
  return executeAgentTool('generate_full_pipeline', args, WS, USER, serviceClient(rec), null)
}

describe('generate_full_pipeline — free-form format (#369)', () => {
  beforeEach(() => prepareRunMock.mockClear())

  it('text: anchors the Custom Text base spec and passes the free-form intent', async () => {
    const rec: { formatSpecSelect?: string; eqs?: Array<[string, unknown]> } = {}
    const result = await run(
      { modality: 'text', format_description: 'a Shakespearean sonnet about the news', target_words: 120, article_id: 'a1' },
      rec,
    )

    // Original regression guard: select a real column, never `name`.
    expect(rec.formatSpecSelect).toBe('id')
    expect(rec.formatSpecSelect).not.toContain('name')
    // Resolved by the (format, spec_name) key of the base spec, not a substring match.
    expect(rec.eqs).toEqual(
      expect.arrayContaining([['format', 'text'], ['spec_name', 'Custom Text']]),
    )
    // The free-form intent reaches prepareRun verbatim.
    expect(prepareRunMock).toHaveBeenCalledTimes(1)
    const arg = prepareRunMock.mock.calls[0][0] as { formatSpecId: string; formatIntent?: unknown }
    expect(arg.formatSpecId).toBe('fs-1')
    expect(arg.formatIntent).toEqual({
      modality: 'text',
      description: 'a Shakespearean sonnet about the news',
      words: 120,
    })
    expect(result.error ?? '').not.toMatch(/not found/i)
  })

  it('rejects a text request with no format_description', async () => {
    const rec = {}
    const result = await run({ modality: 'text', article_id: 'a1' }, rec)
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/format_description is required/i)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })

  it('media anchors to a preset AND carries the free-form intent (Stage 2)', async () => {
    const rec: { formatSpecSelect?: string; eqs?: Array<[string, unknown]> } = {}
    await run({ modality: 'carousel', format_description: 'a bold 6-slide explainer', target_slides: 6, article_id: 'a1' }, rec)

    expect(prepareRunMock).toHaveBeenCalledTimes(1)
    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent?: unknown }
    // The FK anchors to the nearest preset (right schema for free), and the
    // free-form request rides in the intent (slide count + description).
    expect(arg.formatIntent).toEqual({
      modality: 'carousel',
      description: 'a bold 6-slide explainer',
      slides: 6,
    })
    // 6 slides → nearest preset is Carousel 7 (schema anchor; exact count from intent).
    expect(rec.eqs).toEqual(expect.arrayContaining([['spec_name', 'Carousel 7']]))
  })

  it('media carries a duration hint for audio/video', async () => {
    const rec = {}
    await run({ modality: 'audio', format_description: 'a calm 90-second reflection', target_seconds: 90, article_id: 'a1' }, rec)
    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent?: { seconds?: number; modality?: string } }
    expect(arg.formatIntent?.modality).toBe('audio')
    expect(arg.formatIntent?.seconds).toBe(90)
  })

  it('maps the legacy "infographic" value to the image modality', async () => {
    const rec: { eqs?: Array<[string, unknown]> } = {}
    const result = await run({ modality: 'infographic', format_description: 'a stat card', article_id: 'a1' }, rec)
    expect(result.error ?? '').not.toMatch(/invalid modality/i)
    expect(rec.eqs).toEqual(expect.arrayContaining([['spec_name', 'Infographic']]))
  })

  it('rejects an unknown modality', async () => {
    const result = await run({ modality: 'hologram', format_description: 'x', article_id: 'a1' }, {})
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/invalid modality/i)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })
})
