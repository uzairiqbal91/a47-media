import { beforeEach, describe, expect, it, vi } from 'vitest'

const USER_ID = '11111111-1111-1111-1111-111111111111'
const mockGetUser = vi.fn()
const mockDeleteProvider = vi.fn()
/** Which adapter the route selected for the provider delete — the whole point of ENG fix below. */
const deleteAdapters: string[] = []
const mockDeleteSample = vi.fn()
const rows = new Map<string, Record<string, unknown>>()
const billingRows = new Map<string, Record<string, unknown>>()
const updates: Record<string, unknown>[] = []
let deleteCount = 0

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'clone-1', publisher_id: USER_ID, name: 'Maya', status: 'ready',
    provider_adapter: 'qwen_tts_legacy', provider_status: null,
    dashscope_voice_id: 'provider-1', ref_audio_path: `${USER_ID}/clones/clone-1/original.mp3`,
    ref_audio_bucket: 'voice-clone-samples',
    sample_duration_seconds: 24, credits_charged: 5, credits_refunded: false,
    error_code: null, error_message: null, preferred_name: 'provider-name',
    created_at: '2026-08-18T00:00:00.000Z', updated_at: '2026-08-18T00:00:00.000Z',
    ...overrides,
  }
}

class Query {
  private operation = 'select'
  private patch: Record<string, unknown> = {}
  private filters: Array<[string, unknown]> = []
  constructor(private table: string) {}
  select() { return this }
  eq(column: string, value: unknown) { this.filters.push([column, value]); return this }
  update(patch: Record<string, unknown>) { this.operation = 'update'; this.patch = patch; updates.push(patch); return this }
  delete() { this.operation = 'delete'; return this }
  maybeSingle() { return this.execute(true) }
  single() { return this.execute(true) }
  then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) { return this.execute(false).then(resolve, reject) }
  private async execute(single: boolean) {
    const source = this.table === 'voice_clone_billing' ? billingRows : rows
    const matches = [...source.values()].filter((candidate) => this.filters.every(([key, value]) => candidate[key] === value))
    if (this.operation === 'update') for (const candidate of matches) Object.assign(candidate, this.patch)
    if (this.operation === 'delete') for (const candidate of matches) { rows.delete(String(candidate.id)); deleteCount += 1 }
    return { data: single ? (matches[0] ?? null) : matches, error: null }
  }
}

const serviceClient = {
  from: (table: string) => new Query(table),
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mockGetUser } }),
  createServiceClient: async () => serviceClient,
}))
vi.mock('@/lib/ai/dashscope-tts', () => ({
  // The route MUST go through the adapter factory: the legacy and Qwen-Audio deletes post different
  // payloads, and calling the legacy one at a Qwen-Audio voice strands the row in `deleting` forever.
  getDashScopeVoiceCloneAdapter: (providerAdapter: string) => ({
    deleteVoice: (...args: unknown[]) => {
      deleteAdapters.push(providerAdapter)
      return mockDeleteProvider(...args)
    },
  }),
  isDashScopeVoiceNotFound: (error: unknown) => (error as { code?: string })?.code === 'VOICE_NOT_FOUND',
}))
const mockResolveWorkspaceActor = vi.fn()
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: (...args: unknown[]) => mockResolveWorkspaceActor(...args),
}))
vi.mock('@/lib/ai/voice-clone-storage', () => ({
  deleteVoiceCloneSample: (...args: unknown[]) => mockDeleteSample(...args),
  PRIVATE_VOICE_CLONE_BUCKET: 'voice-clone-samples',
}))

import { DELETE, PATCH } from '../[id]/route'

const context = (id = 'clone-1') => ({ params: Promise.resolve({ id }) })
const request = new Request('http://localhost/api/voices/clone-1')
function jsonRequest(body: unknown) {
  return new Request('http://localhost/api/voices/clone-1', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  rows.clear()
  billingRows.clear()
  updates.length = 0
  deleteCount = 0
  rows.set('clone-1', row())
  mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null })
  mockDeleteProvider.mockResolvedValue('request-1')
  deleteAdapters.length = 0
  mockDeleteSample.mockResolvedValue(undefined)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('PATCH /api/voices/:id', () => {
  it('renames only an owned clone without touching provider or credits', async () => {
    const response = await PATCH(jsonRequest({ name: ' Maya News ' }), context())
    expect(response.status).toBe(200)
    expect(rows.get('clone-1')?.name).toBe('Maya News')
    expect(updates).toContainEqual({ name: 'Maya News', updated_at: expect.any(String) })
    expect(mockDeleteProvider).not.toHaveBeenCalled()
  })

  it.each([' ', 'x'.repeat(101)])('rejects invalid rename %j', async (name) => {
    const response = await PATCH(jsonRequest({ name }), context())
    expect(response.status).toBe(400)
    expect(rows.get('clone-1')?.name).toBe('Maya')
  })

  it('returns 404 for a cross-owner clone', async () => {
    rows.set('clone-1', row({ publisher_id: 'other-user' }))
    expect((await PATCH(jsonRequest({ name: 'Stolen' }), context())).status).toBe(404)
    expect(rows.get('clone-1')?.name).toBe('Maya')
  })

  it.each(['reserved', 'reconciliation_required'])(
    'returns a controlled conflict without cleanup for unresolved %s billing',
    async (status) => {
      rows.set('clone-1', row({
        status: 'failed',
        voice_clone_billing_id: 'billing-1',
        error_code: 'timeout',
      }))
      billingRows.set('billing-1', { id: 'billing-1', publisher_id: USER_ID, status })

      const response = await DELETE(request, context())

      expect(response.status).toBe(409)
      expect((await response.json()).error).toMatch(/reconciliation|progress/i)
      expect(mockDeleteProvider).not.toHaveBeenCalled()
      expect(mockDeleteSample).not.toHaveBeenCalled()
      expect(rows.has('clone-1')).toBe(true)
    },
  )
})

describe('DELETE /api/voices/:id', () => {
  it('returns 401 before cleanup when unauthenticated', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })
    expect((await DELETE(request, context())).status).toBe(401)
    expect(mockDeleteProvider).not.toHaveBeenCalled()
  })

  it('returns 404 for a cross-owner clone', async () => {
    rows.set('clone-1', row({ publisher_id: 'other-user' }))
    expect((await DELETE(request, context())).status).toBe(404)
    expect(mockDeleteProvider).not.toHaveBeenCalled()
  })

  it('moves ready to deleting before provider cleanup and keeps the row when provider cleanup fails', async () => {
    mockDeleteProvider.mockImplementation(async () => {
      expect(rows.get('clone-1')?.status).toBe('deleting')
      throw new Error('provider unavailable')
    })
    const response = await DELETE(request, context())
    expect(response.status).toBe(502)
    expect(deleteCount).toBe(0)
    expect(rows.get('clone-1')?.status).toBe('deleting')
  })

  it('keeps cleanup coordinates when storage cleanup fails', async () => {
    mockDeleteSample.mockRejectedValue(new Error('Clone sample delete failed (404, NoSuchBucket)'))
    const response = await DELETE(request, context())
    expect(response.status).toBe(502)
    expect(deleteCount).toBe(0)
    expect(rows.get('clone-1')).toMatchObject({ status: 'deleting', ref_audio_path: `${USER_ID}/clones/clone-1/original.mp3` })
  })

  it('treats provider not-found as success and deletes the row after storage is absent', async () => {
    mockDeleteProvider.mockRejectedValue(Object.assign(new Error('Voice is absent'), { code: 'VOICE_NOT_FOUND' }))
    const response = await DELETE(request, context())
    expect(response.status).toBe(200)
    expect(mockDeleteSample).toHaveBeenCalledWith(
      'voice-clone-samples',
      `${USER_ID}/clones/clone-1/original.mp3`,
    )
    expect(rows.has('clone-1')).toBe(false)
    expect(deleteCount).toBe(1)
  })

  it('does not swallow an auth failure whose message happens to contain "not found"', async () => {
    mockDeleteProvider.mockRejectedValue(Object.assign(new Error('API key not found in configuration'), { code: 'AUTH' }))
    const response = await DELETE(request, context())
    expect(response.status).toBe(502)
    expect(mockDeleteSample).not.toHaveBeenCalled()
    expect(rows.get('clone-1')?.status).toBe('deleting')
  })

  it('quarantines a legacy sample path outside the owned publisher prefix', async () => {
    rows.set('clone-1', row({ ref_audio_path: 'other-user/stolen.mp3' }))
    const response = await DELETE(request, context())
    expect(response.status).toBe(502)
    expect(mockDeleteProvider).toHaveBeenCalledOnce()
    expect(mockDeleteSample).not.toHaveBeenCalled()
    expect(rows.get('clone-1')).toMatchObject({ status: 'deleting', ref_audio_path: 'other-user/stolen.mp3' })
  })

  it('successful row deletion relies on ON DELETE SET NULL to clear workspace links', async () => {
    const response = await DELETE(request, context())
    expect(response.status).toBe(200)
    expect(rows.has('clone-1')).toBe(false)
  })

  it.each([
    ['qwen_tts_legacy'],
    ['qwen_audio'],
  ])('routes the provider delete through the %s adapter stored on the row', async (adapter) => {
    rows.set('clone-1', row({ provider_adapter: adapter }))

    const response = await DELETE(request, context())

    expect(response.status).toBe(200)
    // Not "an adapter was used" — the one the ROW names. The legacy payload at a Qwen-Audio voice
    // returns a 400 that is not VoiceNotFound, so the route 502s forever and the row never leaves
    // `deleting`: the clone becomes undeletable and the provider voice is never removed.
    expect(deleteAdapters).toEqual([adapter])
  })
})


/**
 * ENG-481 PR 2 round 2 — a client's voice belongs to the client, so anyone who can reach that
 * workspace can remove it. Deleting a voice destroys it at the provider and deletes the recording,
 * so the widening is worth pinning from both sides.
 */
describe('DELETE — a clone owned by a client workspace', () => {
  const COLLEAGUE = '22222222-2222-2222-2222-222222222222'
  const WORKSPACE = '33333333-3333-3333-3333-333333333333'

  /** A voice a COLLEAGUE recorded for this client: their id on it, not the caller's. */
  const workspaceClone = () => row({
    publisher_id: COLLEAGUE,
    client_workspace_id: WORKSPACE,
    ref_audio_path: `${COLLEAGUE}/clones/clone-1/original.mp3`,
  })

  beforeEach(() => {
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null })
    mockResolveWorkspaceActor.mockResolvedValue({ ok: true })
  })

  it('lets a teammate delete it, authorized against the workspace that owns it', async () => {
    rows.set('clone-1', workspaceClone())
    const response = await DELETE(request, context())
    expect(response.status).toBe(200)
    expect(mockResolveWorkspaceActor).toHaveBeenCalledWith(WORKSPACE, USER_ID)
    expect(rows.has('clone-1')).toBe(false)
  })

  it('deletes the recording under the CREATOR’s prefix, not the caller’s', async () => {
    // The quarantine guard compares the path to whoever recorded it. Comparing it to the caller
    // would refuse every workspace clone a colleague made — the delete would 502 forever.
    rows.set('clone-1', workspaceClone())
    await DELETE(request, context())
    expect(mockDeleteSample).toHaveBeenCalledWith('voice-clone-samples', `${COLLEAGUE}/clones/clone-1/original.mp3`)
  })

  it('refuses someone who cannot reach the workspace, and reports it as missing', async () => {
    mockResolveWorkspaceActor.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' })
    rows.set('clone-1', workspaceClone())
    const response = await DELETE(request, context())
    // 404, not 403: confirming the id exists would leak it to anyone who guesses one.
    expect(response.status).toBe(404)
    expect(rows.has('clone-1')).toBe(true)
    expect(mockDeleteProvider).not.toHaveBeenCalled()
    expect(mockDeleteSample).not.toHaveBeenCalled()
  })

  it('never consults the workspace for a clone that has none', async () => {
    rows.set('clone-1', row({ publisher_id: COLLEAGUE, client_workspace_id: null }))
    expect((await DELETE(request, context())).status).toBe(404)
    expect(mockResolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('checks the billing row against the payer, not the person deleting', async () => {
    rows.set('clone-1', row({
      publisher_id: COLLEAGUE,
      client_workspace_id: WORKSPACE,
      ref_audio_path: `${COLLEAGUE}/clones/clone-1/original.mp3`,
      voice_clone_billing_id: 'billing-1',
    }))
    billingRows.set('billing-1', { id: 'billing-1', publisher_id: COLLEAGUE, status: 'reserved' })
    const response = await DELETE(request, context())
    // The colleague's reserved billing must still block the delete; keying the lookup on the
    // caller would have found no row and let it through.
    expect(response.status).toBe(409)
    expect(rows.has('clone-1')).toBe(true)
  })
})
