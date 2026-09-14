import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspace/resolve-workspace-actor', async (original) => {
  const actual = await original<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', () => ({ assertToolEnabled: vi.fn(async () => {}) }))

import { executeAgentTool } from '../agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WORKSPACE_ID = 'workspace-1'
const ACTOR_ID = 'actor-1'
const OUTPUT_ID = 'content-1'
const VARIANT_ID = '11111111-1111-4111-8111-111111111111'
const DECOMPOSITION_ID = '22222222-2222-4222-8222-222222222222'

function makeClient(options?: { variant?: unknown; status?: string }) {
  const eqCalls: Array<[string, unknown]> = []
  const from = vi.fn((table: string) => {
    const query: Record<string, unknown> = {}
    query.select = vi.fn(() => query)
    query.eq = vi.fn((column: string, value: unknown) => {
      eqCalls.push([column, value])
      return query
    })
    query.order = vi.fn(() => query)
    query.maybeSingle = vi.fn(async () => ({
      data: table === 'content_render_variants'
        ? (options && 'variant' in options ? options.variant : { id: VARIANT_ID })
        : null,
      error: null,
    }))
    query.limit = vi.fn(async () => ({
      data: table === 'image_layer_decompositions' ? [{
        id: DECOMPOSITION_ID,
        status: options?.status ?? 'ready',
        prompt: 'Separate the presenter',
        size: 'auto',
        expected_asset_count: 3,
        error_message: null,
        created_at: '2026-09-08T00:00:00.000Z',
        completed_at: '2026-09-08T00:01:00.000Z',
        provider_response: { url: 'https://provider.example/private' },
      }] : [],
      error: null,
    }))
    query.in = vi.fn(async () => ({
      data: table === 'image_layer_billing' ? [{
        decomposition_id: DECOMPOSITION_ID,
        status: options?.status === 'provider_unknown' ? 'reconciliation_required' : 'charged',
        credits_charged: options?.status === 'provider_unknown' ? null : 1,
      }] : [],
      error: null,
    }))
    return query
  })
  const client = { from }
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspace: {},
    client,
    actorUserId: ACTOR_ID,
    workspaceId: WORKSPACE_ID,
    via: 'owner',
  } as never)
  return { client: client as never, from, eqCalls }
}

beforeEach(() => vi.clearAllMocks())

describe('get_carousel_layer_decompositions', () => {
  it('reauthorizes the workspace and returns only bounded safe job metadata', async () => {
    const { client, eqCalls } = makeClient()
    const result = await executeAgentTool('get_carousel_layer_decompositions', {
      content_output_id: OUTPUT_ID,
      variant_id: VARIANT_ID,
      slide_number: 1,
      decomposition_id: DECOMPOSITION_ID,
    }, WORKSPACE_ID, ACTOR_ID, client)

    expect(resolveWorkspaceActor).toHaveBeenCalledWith(WORKSPACE_ID, ACTOR_ID, client, undefined)
    expect(eqCalls).toContainEqual(['client_workspace_id', WORKSPACE_ID])
    expect(eqCalls).toContainEqual(['id', DECOMPOSITION_ID])
    expect(result.success).toBe(true)
    expect(result.data).toEqual(expect.objectContaining({
      contentOutputId: OUTPUT_ID,
      sourceVariantId: VARIANT_ID,
      slideNumber: 1,
      note: 'The selected layer bundle is ready in Mission Control.',
    }))
    expect(JSON.stringify(result)).not.toContain('provider.example')
    expect(JSON.stringify(result)).not.toContain('provider_response')
    expect(JSON.stringify(result)).not.toContain('storage_path')
  })

  it('tells the agent not to retry an unknown provider outcome', async () => {
    const { client } = makeClient({ status: 'provider_unknown' })
    const result = await executeAgentTool('get_carousel_layer_decompositions', {
      content_output_id: OUTPUT_ID,
      variant_id: VARIANT_ID,
      slide_number: 1,
    }, WORKSPACE_ID, ACTOR_ID, client)

    expect(result.success).toBe(true)
    expect((result.data as { note: string }).note).toContain('do not retry automatically')
  })

  it('refuses a variant outside the authorized content source', async () => {
    const { client, from } = makeClient({ variant: null })
    const result = await executeAgentTool('get_carousel_layer_decompositions', {
      content_output_id: OUTPUT_ID,
      variant_id: VARIANT_ID,
      slide_number: 1,
    }, WORKSPACE_ID, ACTOR_ID, client)

    expect(result).toEqual({ success: false, error: 'Carousel render not found in this workspace.' })
    expect(from).toHaveBeenCalledTimes(1)
  })
})
