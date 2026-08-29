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
import { INTENT_BOUNDS, DEFAULT_CAROUSEL_RENDER_METHOD } from '@/lib/content/format-intent'
import { getFreeformTextMaxTokens, FREEFORM_TEXT_MAX_TOKENS_CEILING } from '@/lib/ai/text-prompts'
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
 * By default `.maybeSingle()` returns a spec id for format_specs and the
 * workspace lens for client_workspaces, so the tool reaches prepareRun; pass
 * `opts.resolveSpec` to answer each format_specs lookup by its own eq filters
 * (exercises the preset-miss fallback and the missing-spec error paths).
 */
function serviceClient(
  rec: { formatSpecSelect?: string; eqs?: Array<[string, unknown]> },
  opts: { resolveSpec?: (queryEqs: Array<[string, unknown]>) => { id: string } | null } = {},
) {
  rec.eqs = []
  return {
    from(table: string) {
      const b: Record<string, unknown> = {}
      b.select = (cols: string) => {
        if (table === 'format_specs') rec.formatSpecSelect = cols
        return b
      }
      // Per-query eq filters, so a resolver can answer each format_specs
      // lookup differently (exact-preset miss vs category fallback).
      const queryEqs: Array<[string, unknown]> = []
      b.eq = (col: string, val: unknown) => {
        if (table === 'format_specs') {
          rec.eqs!.push([col, val])
          queryEqs.push([col, val])
        }
        return b
      }
      b.ilike = () => b
      // ENG-334: the executor probes `news` for the supplied article id (editorial / own publisher)
      // before preparing a run, so this stub has to answer that lookup.
      b.or = () => b
      b.is = () => b
      b.limit = () => b
      b.order = () => b
      b.maybeSingle = () =>
        Promise.resolve({
          data:
            table === 'format_specs'
              ? opts.resolveSpec
                ? opts.resolveSpec(queryEqs)
                : { id: 'fs-1' }
              : table === 'lenses'
                ? { id: 'canonical-master' }
              : table === 'news'
                ? { news_id: 'a1' }
              : null,
          error: null,
        })
      b.single = () =>
        Promise.resolve({
          data: table === 'client_workspaces' ? { lens_id: 'stale-pointer', agent_config: {} } : null,
          error: null,
        })
      return b
    },
  } as unknown as SupabaseClient
}

type SpecResolver = (queryEqs: Array<[string, unknown]>) => { id: string } | null

function run(
  args: Record<string, unknown>,
  rec: { formatSpecSelect?: string; eqs?: Array<[string, unknown]> },
  opts: { resolveSpec?: SpecResolver } = {},
) {
  return executeAgentTool('generate_full_pipeline', args, WS, USER, serviceClient(rec, opts), null)
}

describe('generate_full_pipeline — free-form format (#369)', () => {
  beforeEach(() => prepareRunMock.mockClear())

  it('text: anchors the Custom Text base spec and passes the free-form intent', async () => {
    const rec: { formatSpecSelect?: string; eqs?: Array<[string, unknown]> } = {}
    const result = await run(
      { modality: 'text', text_kind: 'non_article', format_description: 'a Shakespearean sonnet about the news', target_words: 120, article_id: 'a1' },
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
    const arg = prepareRunMock.mock.calls[0][0] as { lensId: string; formatSpecId: string; formatIntent?: unknown }
    expect(arg.lensId).toBe('canonical-master')
    expect(arg.formatSpecId).toBe('fs-1')
    expect(arg.formatIntent).toEqual({
      modality: 'text',
      description: 'a Shakespearean sonnet about the news',
      textKind: 'non_article',
      words: 120,
    })
    expect(result.error ?? '').not.toMatch(/not found/i)
  })

  it('rejects a text request with no format_description', async () => {
    const rec = {}
    const result = await run({ modality: 'text', text_kind: 'non_article', article_id: 'a1' }, rec)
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
    //
    // ENG-398 — `carouselRenderMethod` is present although the call supplied none, and that is the
    // point of the 2026-08-20 change: the render method stopped being something the model picks and
    // became something the system decides, so EVERY carousel intent now carries
    // `DEFAULT_CAROUSEL_RENDER_METHOD`. The constant is referenced rather than spelled 'ai_reference'
    // so this test tracks the decision instead of pinning today's answer to it.
    expect(arg.formatIntent).toEqual({
      modality: 'carousel',
      description: 'a bold 6-slide explainer',
      slides: 6,
      carouselRenderMethod: DEFAULT_CAROUSEL_RENDER_METHOD,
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

  // ENG-343 — two tests stood here: "maps the legacy 'infographic' value to the image modality" and
  // "preserves the legacy format alias before registry validation". They passed, and they were
  // proving dead code alive.
  //
  // They called `executeAgentTool` directly, which production never does for this tool: it is
  // `external_effect`, so `agent-tool-adapters.ts` routes it to the durable executor and
  // `isLocalExecutionClass` (read | local_cas | control) never matches. And the model's call is
  // validated by ajv against the serialized schema first, which has `additionalProperties: false`
  // and a closed four-value `modality` enum — so `format: 'infographic'` and
  // `modality: 'infographic'` are both rejected before any executor is reached, by either route.
  //
  // A green test reached through a door production has closed is how a shim outlives its purpose.
  // Deleted with the alias.

  it('rejects an unknown modality', async () => {
    const result = await run({ modality: 'hologram', format_description: 'x', article_id: 'a1' }, {})
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/invalid modality/i)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })

  it('preset miss falls back to a same-category spec — intent still stamped', async () => {
    const rec: { eqs?: Array<[string, unknown]> } = {}
    // Exact 'Carousel 7' lookup misses (renamed/retired); the category fallback hits.
    const resolveSpec = (qs: Array<[string, unknown]>) =>
      qs.some(([col]) => col === 'spec_name') ? null : { id: 'fs-fallback' }
    await run({ modality: 'carousel', format_description: 'a bold explainer', article_id: 'a1' }, rec, { resolveSpec })

    expect(prepareRunMock).toHaveBeenCalledTimes(1)
    const arg = prepareRunMock.mock.calls[0][0] as { formatSpecId: string; formatIntent?: { modality?: string } }
    expect(arg.formatSpecId).toBe('fs-fallback')
    // The fallback anchor must not lose the free-form intent — generateContentForRun
    // routes by intent.modality, keeping the run a carousel whatever spec anchors it.
    expect(arg.formatIntent?.modality).toBe('carousel')
    expect(rec.eqs).toEqual(expect.arrayContaining([['format', 'graphic']]))
  })

  it('returns the no-format-available error when preset AND fallback miss', async () => {
    // NB: 'video' now short-circuits to the generate_video redirect before the
    // preset/fallback lookup, so exercise this path with another media modality.
    const result = await run(
      { modality: 'audio', format_description: 'a 30s teaser', article_id: 'a1' },
      {},
      { resolveSpec: () => null },
    )
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/No audio format is available/i)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })

  it('returns the seed-migration error when the Custom Text base spec is missing', async () => {
    const result = await run(
      { modality: 'text', text_kind: 'non_article', format_description: 'a sonnet', article_id: 'a1' },
      {},
      { resolveSpec: () => null },
    )
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/Custom Text seed migration/i)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })

  it('clamps oversized intake values before they reach metadata or prompts', async () => {
    const rec = {}
    await run(
      {
        modality: 'text',
        text_kind: 'non_article',
        format_description: 'x'.repeat(5000),
        target_words: 50_000,
        article_id: 'a1',
      },
      rec,
    )
    const arg = prepareRunMock.mock.calls[0][0] as {
      formatIntent?: { description: string; words?: number }
    }
    // Description bounded (it is stamped into runs.metadata and replayed into
    // prompts); words capped so the prompt's target never exceeds the token budget.
    expect(arg.formatIntent?.description).toHaveLength(1000)
    expect(arg.formatIntent?.words).toBe(INTENT_BOUNDS.maxWords)

    // The bound is only worth anything if the clamped value is one the writer can actually be
    // PAID to produce. This used to read `toBe(9000)` beside a comment asserting exactly that
    // property, with nothing checking it — and 9,000 was a literal chosen against a token budget
    // that has since been re-derived (ENG-366/ENG-390). Assert the property, not the number.
    expect(getFreeformTextMaxTokens(arg.formatIntent!.words!)).toBeLessThanOrEqual(
      FREEFORM_TEXT_MAX_TOKENS_CEILING,
    )
  })

  it('clamps an absurd slide target at intake', async () => {
    const rec = {}
    await run(
      { modality: 'carousel', format_description: 'mega deck', target_slides: 99, article_id: 'a1' },
      rec,
    )
    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent?: { slides?: number } }
    expect(arg.formatIntent?.slides).toBe(20)
  })
})
