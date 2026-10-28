import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireStudioStaff: vi.fn(),
  getArkAssetStatus: vi.fn(),
}))

vi.mock('@/lib/studio/auth', () => ({ requireStudioStaff: mocks.requireStudioStaff }))
vi.mock('@/lib/ai/byteplus-openapi', () => ({
  BytePlusArkError: class BytePlusArkError extends Error {},
  getArkAssetStatus: mocks.getArkAssetStatus,
}))
vi.mock('@/lib/storage/studio-signed-playback', () => ({
  VIDEO_SIGNED_TTL_SECONDS: 3600,
  studioSignedResponseUrl: vi.fn(async (_service: unknown, _bucket: string, path: string) => `https://signed/${path}`),
  studioPublicObjectUrl: vi.fn(),
}))

import { GET } from './route'

/** Records each chained filter and write. Awaiting a chain answers with that table's data. */
function serviceClient(assets: unknown[]) {
  const calls: Array<{ table: string; op: string; args: unknown[] }> = []
  const from = (table: string) => {
    const builder: Record<string, unknown> = {}
    for (const op of ['select', 'eq', 'in', 'not', 'order', 'update']) {
      builder[op] = (...args: unknown[]) => { calls.push({ table, op, args }); return builder }
    }
    const data = table === 'byteplus_library_people' ? [{ id: 'person-1' }] : assets
    builder.then = (onFulfilled: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(onFulfilled)
    return builder
  }
  return { service: { from }, calls }
}

const asset = {
  id: 'row-1',
  person_id: 'person-1',
  source_path: 'staff-1/uploads/face.png',
  asset_type: 'image',
  status: 'processing',
  created_at: '2026-10-28T00:00:00Z',
  byteplus_asset_id: 'Asset-1',
}

describe('GET /api/byteplus-assets (ENG-1689)', () => {
  beforeEach(() => {
    mocks.getArkAssetStatus.mockReset()
  })

  it('leaves parked rows out of the face library list', async () => {
    const { service, calls } = serviceClient([])
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: 'staff-1' }, service }, error: null })
    const response = await GET()
    expect(response.status).toBe(200)
    expect(calls).toContainEqual({ table: 'byteplus_library_assets', op: 'not', args: ['source_path', 'like', 'parked:%'] })
  })

  it('saves a refreshed status without restamping updated_at', async () => {
    const { service, calls } = serviceClient([asset])
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: 'staff-1' }, service }, error: null })
    mocks.getArkAssetStatus.mockResolvedValue('active')
    const response = await GET()
    const body = await response.json()
    expect(body.assets[0]).toMatchObject({ id: 'row-1', status: 'active' })
    const updates = calls.filter(call => call.op === 'update')
    expect(updates).toEqual([{ table: 'byteplus_library_assets', op: 'update', args: [{ status: 'active' }] }])
  })
})
