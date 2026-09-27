import { beforeEach, expect, it, vi } from 'vitest'
import { parseMusicReconciliationArgs, reconcileMusic } from './reconcile-music'

const mocks = vi.hoisted(() => ({ inspect: vi.fn() }))
vi.mock('../src/lib/ai/music-media', () => ({ inspectMusicMp3: mocks.inspect }))

const id = '11111111-1111-4111-8111-111111111111'
const owner = '22222222-2222-4222-8222-222222222222'
const staffId = '33333333-3333-4333-8333-333333333333'
const path = `${owner}/music/${id}/output.mp3`
let rpc: ReturnType<typeof vi.fn>
let download: ReturnType<typeof vi.fn>
let client: Record<string, unknown>

beforeEach(() => {
  mocks.inspect.mockReset().mockResolvedValue(30)
  rpc = vi.fn(async (name: string) => ({ data: name === 'is_staff' ? true : true, error: null }))
  download = vi.fn(async () => ({ data: new Blob([Buffer.from('ID3audio')]), error: null }))
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: async () => ({
    data: { id, publisher_id: owner, status: 'indeterminate', interaction_id: 'google-123' }, error: null,
  }) }
  client = { auth: { getUser: async () => ({ data: { user: { id: staffId } }, error: null }) },
    rpc, from: () => query, storage: { from: () => ({ download }) } }
})

it('requires a staff token and evidence from the operator', async () => {
  await expect(reconcileMusic(client as never, {
    generationId: id, resolution: 'refund-confirmed-nondelivery',
    evidenceReference: 'provider log 123', providerOutcome: 'confirmed-nondelivery',
  }, '')).rejects.toThrow('Staff')
  expect(() => parseMusicReconciliationArgs(['--generation', id, '--resolution',
    'refund-confirmed-nondelivery'])).toThrow('evidence')
  expect(rpc).not.toHaveBeenCalledWith('resolve_indeterminate_music', expect.anything())
})

it('derives operator ID from the token and verifies exact private MP3 before completion', async () => {
  await reconcileMusic(client as never, {
    generationId: id, resolution: 'completed-confirmed-delivery',
    evidenceReference: 'storage and Google log 456', providerOutcome: 'unknown',
  }, 'staff-token')
  expect(download).toHaveBeenCalledWith(path)
  expect(mocks.inspect).toHaveBeenCalledWith(Buffer.from('ID3audio'))
  expect(rpc).toHaveBeenCalledWith('resolve_indeterminate_music', expect.objectContaining({
    p_generation_id: id, p_operator_id: staffId, p_output_path: path,
    p_output_byte_size: 8, p_output_duration_sec: 30,
  }))
})

it('refuses refund while provider delivery remains unknown', async () => {
  await expect(reconcileMusic(client as never, {
    generationId: id, resolution: 'refund-confirmed-nondelivery',
    evidenceReference: 'still investigating', providerOutcome: 'unknown',
  }, 'staff-token')).rejects.toThrow('confirmed')
  expect(rpc).not.toHaveBeenCalledWith('resolve_indeterminate_music', expect.anything())
})

it('refuses refund if the exact private MP3 already exists', async () => {
  await expect(reconcileMusic(client as never, {
    generationId: id, resolution: 'refund-confirmed-nondelivery',
    evidenceReference: 'provider log 789', providerOutcome: 'confirmed-nondelivery',
  }, 'staff-token')).rejects.toThrow('stored')
  expect(rpc).not.toHaveBeenCalledWith('resolve_indeterminate_music', expect.anything())
})

it('refunds only after a confirmed non-delivery and absent private output', async () => {
  download.mockResolvedValue({ data: null, error: { statusCode: '404' } })
  await reconcileMusic(client as never, {
    generationId: id, resolution: 'refund-confirmed-nondelivery',
    evidenceReference: 'billing log no output 789', providerOutcome: 'confirmed-nondelivery',
  }, 'staff-token')
  expect(rpc).toHaveBeenCalledWith('resolve_indeterminate_music', expect.objectContaining({
    p_resolution: 'refund-confirmed-nondelivery', p_operator_id: staffId,
    p_output_path: null,
  }))
})
