/**
 * ENG-917 (review round 1) — the INLINE `generate_full_pipeline` producer spreads `noPhotoSlides` too
 * (the durable finalize is the first producer): the selected render's text-only slides, asked about
 * only when a chat conversation drives the call, beside the piece and render ids the answer needs.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const prepareRunMock = vi.fn(async (..._a: unknown[]) => ({ runId: 'run-1', article: { title: 'Morocco appoints its first woman prime minister' } }))
const routeByFormatMock = vi.fn(async (..._a: unknown[]) => ({
  format: 'Carousel',
  gatedForApproval: false,
  contentOutputId: 'out-1',
  contentData: { carousel_copy: { slides: [{ position: 1 }, { position: 2 }, { position: 3 }] } },
}))
vi.mock('@/lib/automation/orchestrator', () => ({
  prepareRun: (...a: unknown[]) => prepareRunMock(...a),
  routeByFormat: (...a: unknown[]) => routeByFormatMock(...a),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (orig) => ({
  ...(await orig<typeof import('@/lib/agent/tool-policy')>()),
  assertToolEnabled: vi.fn(async () => {}),
}))

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = 'ws-1'
const USER = 'user-1'
const VARIANT = '00000000-0000-4000-8000-000000000001'
/** Prod df785b88: slides 2 and 3 text-only for want of a real photo. */
const RENDER = {
  id: VARIANT,
  render_metadata: {
    slides: [
      { position: 1, reason_codes: ['photo_window'] },
      { position: 2, reason_codes: ['no_real_photo_text_only'] },
      { position: 3, reason_codes: ['no_real_photo_text_only'] },
    ],
  },
}

function makeClient() {
  const b: Record<string, unknown> = {}
  let table = ''
  b.from = (t: string) => { table = t; return b }
  for (const method of ['select', 'eq', 'is', 'not', 'order', 'limit', 'or', 'in', 'update', 'insert']) b[method] = () => b
  b.then = (resolve: (value: unknown) => unknown) => resolve({ data: null, error: null })
  b.single = async () => (table === 'client_workspaces' ? { data: { lens_id: 'stale-pointer', agent_config: {} }, error: null } : { data: null, error: null })
  b.maybeSingle = async () => (
    table === 'format_specs' ? { data: { id: 'custom-text-id' }, error: null }
      : table === 'lenses' ? { data: { id: 'canonical-master' }, error: null }
        : table === 'news' ? { data: { news_id: 'news-1', source_type: 'user_topic' }, error: null }
          : table === 'agent_tasks' ? { data: { execution_profile: 'workspace' }, error: null }
            : table === 'content_outputs' ? { data: { id: 'out-1', hero_image: null, content_class: null }, error: null }
              : table === 'content_render_variants' ? { data: RENDER, error: null }
                : { data: null, error: null }
  )
  return b as never
}

const ARGS = { modality: 'carousel', format_description: 'A 3-slide carousel, real photos only, no illustrations', target_slides: 3, photo_policy: 'real_photos', no_illustrations: true, article_id: 'news-1' }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: makeClient(), actorUserId: USER, workspaceId: WS } as never)
})

describe('ENG-917 — the inline producer names the text-only slides for a chat', () => {
  it('a chat conversation: the result carries noPhotoSlides, with the piece and render ids the answer needs', async () => {
    const result = await executeAgentTool('generate_full_pipeline', ARGS, WS, USER, makeClient(), 'conversation-1', { agentTaskId: 'task-1' })
    expect(result).toMatchObject({ success: true })
    const data = (result as { data: Record<string, unknown> }).data
    expect(data).toMatchObject({ contentOutputId: 'out-1', variantId: VARIANT })
    expect(data.noPhotoSlides).toMatchObject({ variantId: VARIANT, slides: [2, 3], choices: ['artwork', 'text_only'] })
    expect(String((data.noPhotoSlides as { ask: string }).ask)).toContain('never choose for them')
  })

  it('no conversation (no operator to ask): nothing to ask about', async () => {
    const result = await executeAgentTool('generate_full_pipeline', ARGS, WS, USER, makeClient(), null, { agentTaskId: 'task-1' })
    expect(result).toMatchObject({ success: true })
    expect((result as { data: Record<string, unknown> }).data.noPhotoSlides).toBeUndefined()
  })
})
