/**
 * ENG-1152 — carousel Seedream edits and layer splits bill the workspace's client account.
 *
 * The queue RPC holds the usage; this pins WHO it is asked to charge. The edit / split row stays
 * owned by the acting human (`p_publisher_id`); the client account goes in `p_billing_publisher_id`
 * only when the client is the one paying (ENG-1144). With A47 paying, the call is exactly as before.
 * The refund side (the billing row's account, same charge ref) is pinned by the SQL harness and the
 * migration test.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceBillingRow } from '@/lib/usage/workspace-payer'

vi.mock('@/lib/ai/seedream-layer-runtime', () => ({ assertSeedreamLayerRuntimeSafe: () => undefined }))
vi.mock('@/lib/ai/seedream-targeted-edit', () => ({ requireSeedreamTargetedEditApiKey: () => undefined }))
vi.mock('@/lib/ai/seedream-image-edit-dispatch', () => ({ dispatchSeedreamImageEditSafely: vi.fn(async () => undefined) }))
vi.mock('@/lib/ai/seedream-layer-dispatch', () => ({ dispatchSeedreamLayerJobSafely: vi.fn(async () => undefined) }))

const OWNER = 'staff-actor-1'
const CLIENT = 'client-account-1'
const STAFF_IDS = new Set([OWNER, 'staff-owner-1'])

const state = vi.hoisted(() => ({
  row: null as WorkspaceBillingRow | null,
  lookupFails: false,
  confirmedTask: null as string | null,
  noted: [] as Array<{ billingPublisherId: string | null; action?: string }>,
}))

vi.mock('@/lib/usage/workspace-payer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/usage/workspace-payer')>()
  return {
    ...actual,
    resolveWorkspaceBilling: async (_service: unknown, input: { workspaceId: string; actorUserId?: string | null; taskId?: string | null }) => {
      if (state.lookupFails) throw new actual.WorkspaceBillingLookupError('Workspace billing lookup failed: boom')
      return actual.decideWorkspaceBilling(
        { ...state.row!, id: input.workspaceId },
        STAFF_IDS,
        input.actorUserId ?? null,
        Boolean(input.taskId && input.taskId === state.confirmedTask),
      )
    },
  }
})
vi.mock('@/lib/usage/workspace-billing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/usage/workspace-billing')>()),
  noteWorkspaceOutOfUsageSafely: vi.fn(async (_service: unknown, billing: { billingPublisherId: string | null }, action?: string) => {
    state.noted.push({ billingPublisherId: billing.billingPublisherId, action })
  }),
}))

import { queueCarouselSeedreamImageEdit } from '@/lib/ai/seedream-image-edit-jobs'
import { queueCarouselSlideLayerJob, queueSeedreamLayerJob } from '@/lib/ai/seedream-layer-jobs'

const clientPicked: WorkspaceBillingRow = {
  id: 'ws-1', created_by: 'staff-owner-1', is_test: false, is_personal: false,
  workspace_kind: 'standard', billing_publisher_id: CLIENT,
}
const nothingPicked: WorkspaceBillingRow = { ...clientPicked, billing_publisher_id: null }

function fakeClient(rpcResult: { data: unknown; error: { message: string } | null } = {
  data: [{ id: 'job-1', status: 'queued', size: 'auto', created_at: 'now', reused: false }],
  error: null,
}) {
  const rpc = vi.fn(async () => rpcResult)
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    in: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({
      data: {
        id: 'var-1', content_output_id: 'out-1', client_workspace_id: 'ws-1',
        image_urls: ['https://x/slide-1.png'], status: 'needs_review', method: 'ai_reference',
        render_metadata: { width: 1080, height: 1350 },
      },
      error: null,
    })),
  }
  return { client: { from: vi.fn(() => query), rpc } as never, rpc }
}

const editInput = {
  publisherId: OWNER,
  workspaceId: 'ws-1',
  contentOutputId: 'out-1',
  sourceVariantId: 'var-1',
  slideNumber: 1,
  instruction: 'make the arrow bigger',
  selection: { type: 'bbox' as const, x1: 0, y1: 0, x2: 999, y2: 999 },
  protectedAreas: [],
  requestKey: '11111111-1111-4111-8111-111111111111',
}
const layerInput = {
  publisherId: OWNER,
  workspaceId: 'ws-1',
  contentOutputId: 'out-1',
  sourceVariantId: 'var-1',
  slideNumber: 1,
  size: 'auto' as const,
  requestKey: 'layer-request-key-1',
}

beforeEach(() => {
  state.row = clientPicked
  state.lookupFails = false
  state.confirmedTask = null
  state.noted = []
})

describe('carousel image edit (ENG-1152)', () => {
  it('with a client account picked, the client pays and the acting human still owns the edit', async () => {
    const { client, rpc } = fakeClient()
    await queueCarouselSeedreamImageEdit({ ...editInput, client })
    expect(rpc).toHaveBeenCalledWith('queue_seedream_image_edit', expect.objectContaining({
      p_publisher_id: OWNER,
      p_workspace_id: 'ws-1',
      p_billing_publisher_id: CLIENT,
    }))
  })

  it('with no client account picked (A47 pays), the call is exactly as before: no payer is sent', async () => {
    state.row = nothingPicked
    const { client, rpc } = fakeClient()
    await queueCarouselSeedreamImageEdit({ ...editInput, client })
    const args = (rpc.mock.calls[0] as unknown[])[1] as Record<string, unknown>
    expect(args.p_publisher_id).toBe(OWNER)
    expect(args).not.toHaveProperty('p_billing_publisher_id')
  })

  it('a staff "Run on A47" turn is not charged to the client', async () => {
    state.confirmedTask = 'task-1'
    const { client, rpc } = fakeClient()
    await queueCarouselSeedreamImageEdit({ ...editInput, client, taskId: 'task-1' })
    expect((rpc.mock.calls[0] as unknown[])[1]).not.toHaveProperty('p_billing_publisher_id')
  })

  it('a staff account picked as the billing account means A47 pays: no payer is sent', async () => {
    state.row = { ...clientPicked, billing_publisher_id: 'staff-owner-1' }
    const { client, rpc } = fakeClient()
    await queueCarouselSeedreamImageEdit({ ...editInput, client })
    expect((rpc.mock.calls[0] as unknown[])[1]).not.toHaveProperty('p_billing_publisher_id')
  })

  it('a failed billing read refuses before anything is held', async () => {
    state.lookupFails = true
    const { client, rpc } = fakeClient()
    await expect(queueCarouselSeedreamImageEdit({ ...editInput, client })).rejects.toThrow(/billing lookup failed/)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('a client out of usage is told so (still "Insufficient credits" for the 402 mapping) and noted once', async () => {
    const { client } = fakeClient({ data: null, error: { message: 'Insufficient credits' } })
    await expect(queueCarouselSeedreamImageEdit({ ...editInput, client }))
      .rejects.toThrow(/^Insufficient credits — The client's weekly usage is used up/)
    expect(state.noted).toEqual([{ billingPublisherId: CLIENT, action: 'a carousel image edit' }])
  })

  it('the owner out of usage while A47 pays keeps the old message and sends no client notice', async () => {
    state.row = nothingPicked
    const { client } = fakeClient({ data: null, error: { message: 'Insufficient credits' } })
    await expect(queueCarouselSeedreamImageEdit({ ...editInput, client })).rejects.toThrow(/^Insufficient credits$/)
    expect(state.noted).toEqual([])
  })
})

describe('carousel layer split (ENG-1152)', () => {
  it('with a client account picked, the client pays and the acting human still owns the split', async () => {
    const { client, rpc } = fakeClient()
    await queueCarouselSlideLayerJob({ ...layerInput, client })
    expect(rpc).toHaveBeenCalledWith('queue_image_layer_decomposition', expect.objectContaining({
      p_publisher_id: OWNER,
      p_workspace_id: 'ws-1',
      p_billing_publisher_id: CLIENT,
    }))
  })

  it('with no client account picked, no payer is sent', async () => {
    state.row = nothingPicked
    const { client, rpc } = fakeClient()
    await queueCarouselSlideLayerJob({ ...layerInput, client })
    expect((rpc.mock.calls[0] as unknown[])[1]).not.toHaveProperty('p_billing_publisher_id')
  })

  it('an AI image split (no workspace) never reads workspace billing', async () => {
    state.lookupFails = true
    const { client, rpc } = fakeClient()
    await queueSeedreamLayerJob(client, {
      publisherId: OWNER,
      sourceKind: 'ai_image',
      sourceImageGenerationId: 'image-1',
      sourceImageUrl: 'https://x/image.png',
      size: 'auto',
      requestKey: 'layer-request-key-2',
    })
    expect((rpc.mock.calls[0] as unknown[])[1]).not.toHaveProperty('p_billing_publisher_id')
  })

  it('a client out of usage is told so and noted', async () => {
    const { client } = fakeClient({ data: null, error: { message: 'Insufficient credits' } })
    await expect(queueCarouselSlideLayerJob({ ...layerInput, client }))
      .rejects.toThrow(/^Insufficient credits — The client's weekly usage is used up/)
    expect(state.noted).toEqual([{ billingPublisherId: CLIENT, action: 'a carousel layer split' }])
  })
})
