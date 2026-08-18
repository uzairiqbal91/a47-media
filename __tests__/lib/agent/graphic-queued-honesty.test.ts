/**
 * ENG-179 U5 — the turn ends promptly and TRUTHFULLY.
 *
 * Two halves, and both matter. The tool result carries a machine-readable `queued: true` rather than
 * only prose — the ENG-176 round-2 lesson was that a model compresses a two-part result into the
 * shape it already knows ("generated a graphic"), so the honesty rule needs a field to point at.
 * And the prompt carries the rule itself, mirroring the VIDEO HONESTY block that exists because the
 * agent used to report storyboards as finished videos.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({ resolveWorkspaceActor: vi.fn() }))

const prepareRunMock = vi.fn()
const routeByFormatMock = vi.fn()
vi.mock('@/lib/automation/orchestrator', () => ({
  prepareRun: (...a: unknown[]) => prepareRunMock(...a),
  routeByFormat: (...a: unknown[]) => routeByFormatMock(...a),
}))

import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { buildAgentSystemPrompt } from '@/lib/agent/workspace-context'
import { executeAgentTool } from '@/lib/agent/agent-tools'
import { GRAPHIC_QUEUED_HONESTY_NOTE } from '@/lib/agent/graphic-queued-honesty'

const WORKSPACE_ID = 'ws-1'
const USER_ID = 'u1'

const WORKSPACE = {
  id: WORKSPACE_ID,
  name: 'berita ks',
  slug: 'berita-ks',
  agent_config: { enabledTools: ['generate_full_pipeline'] },
  lens_id: 'lens-1',
  brand_kit_id: 'kit-1',
  lenses: null,
  brand_kits: null,
}

const MASTER_LENS = { id: 'lens-master', name: 'House' }

function makeClient(): SupabaseClient {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {}
      const chain = () => b
      b.select = chain
      b.eq = chain
      b.or = chain
      b.order = chain
      b.is = chain
      b.in = chain
      b.update = chain
      b.limit = () => Promise.resolve({ data: [], error: null })
      b.single = () =>
        Promise.resolve({
          data: table === 'client_workspaces'
            ? WORKSPACE
            : table === 'lenses'
              ? MASTER_LENS
              : table === 'format_specs'
                ? { id: 'fs-1' }
                : null,
          error: null,
        })
      b.maybeSingle = () =>
        Promise.resolve({
          data: table === 'client_workspaces'
            ? WORKSPACE
            : table === 'lenses'
              ? MASTER_LENS
              : table === 'format_specs'
                ? { id: 'fs-1' }
                // ENG-334: the executor probes `news` for the supplied article id before
                // preparing a run.
                : table === 'news'
                  ? { news_id: 'news-1' }
                  : null,
          error: null,
        })
      return b
    },
  } as unknown as SupabaseClient
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspace: {
      id: WORKSPACE_ID, name: 'berita ks', slug: 'berita-ks', created_by: USER_ID, lens_id: 'lens-1',
      brand_kit_id: 'kit-1', agent_config: WORKSPACE.agent_config, archived_at: null,
      onboarding_status: 'onboarded', content_language: null,
    },
    client: makeClient() as never,
    workspaceId: WORKSPACE_ID,
    actorUserId: USER_ID,
    via: 'owner',
  } as never)

  prepareRunMock.mockResolvedValue({
    skipped: false,
    runId: 'run-1',
    article: { news_id: 'news-1', title: 'Port fees' },
    lensVersion: { id: 'lv-1', version_number: 1, json_payload: null, lensName: 'House' },
    lensMarkdown: '',
    brandContext: '',
  })
})

async function generate(modality: string, isGraphicQueued: boolean) {
  routeByFormatMock.mockResolvedValue({
    format: modality === 'image' ? 'Infographic' : 'Custom Text',
    isCarousel: false,
    isAudio: false,
    contentData: {},
    storyboardData: {},
    gatedForApproval: false,
    isGraphicQueued,
  })
  return executeAgentTool(
    'generate_full_pipeline',
    {
      article_id: 'news-1',
      modality,
      format_description: 'a bold explainer graphic',
      ...(modality === 'text' ? { text_kind: 'non_article' } : {}),
    },
    WORKSPACE_ID,
    USER_ID,
    makeClient(),
  )
}

describe('the tool result reports a graphic as QUEUED', () => {
  it('carries a machine-readable queued marker, not only prose', async () => {
    const result = await generate('image', true)
    expect(result.success).toBe(true)
    const data = result.data as Record<string, unknown>
    expect(data.queued).toBe(true)
    expect(data.queuedWork).toBe('graphic_image')
  })

  it('tells the model explicitly not to describe it as created', async () => {
    const result = await generate('image', true)
    const note = String((result.data as Record<string, unknown>).note)
    expect(note).toBe(GRAPHIC_QUEUED_HONESTY_NOTE)
    expect(note).toMatch(/QUEUED, not created/)
    expect(note).toMatch(/Do NOT say the graphic has been created/)
  })

  it('returns without waiting on any render — the run is still awaiting its image', async () => {
    const result = await generate('image', true)
    // The executor's only pipeline call is routeByFormat, which returned already-queued. Nothing in
    // this path can block on a 3m41s render.
    expect(routeByFormatMock).toHaveBeenCalledTimes(1)
    expect(result.success).toBe(true)
  })

  it("a TEXT format's result shape is unchanged — no queued marker at all", async () => {
    const result = await generate('text', false)
    const data = result.data as Record<string, unknown>
    expect(data.queued).toBeUndefined()
    expect(data.queuedWork).toBeUndefined()
    expect(data.note).toBeUndefined()
    expect(data.runId).toBe('run-1')
  })
})

describe('the prompt carries the graphics-honesty rule', () => {
  it('names the queued field and forbids claiming the graphic exists', async () => {
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, USER_ID, makeClient())
    expect(prompt).toContain('GRAPHICS HONESTY')
    expect(prompt).toMatch(/queued: true/)
    expect(prompt).toMatch(/NEVER say it has been created/)
    expect(prompt).toMatch(/appear in the operator's feed/)
  })

  it('keeps the VIDEO HONESTY rule it is modelled on', async () => {
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, USER_ID, makeClient())
    expect(prompt).toContain('VIDEO HONESTY')
  })
})
