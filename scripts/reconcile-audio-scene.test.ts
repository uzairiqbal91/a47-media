import { beforeEach, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { parseAudioSceneReconciliationArgs, reconcileAudioScene, audioSceneWorkflowMetadata } from './reconcile-audio-scene'
const id = '11111111-1111-4111-8111-111111111111'
const operator = '22222222-2222-4222-8222-222222222222'
const rpc = vi.fn()
const getUser = vi.fn()
const dispatch = vi.fn()
const client = { rpc, auth: { getUser } } as unknown as SupabaseClient
const input = { generationId: id, providerRequestId: id, evidenceReference: 'provider-ticket-123', resolution: 'retry-confirmed-not-accepted' as const }
it('extracts only this workflow from a compiler-produced manifest, refusing missing metadata', () => {
  const metadata = { workflowId: 'workflow//src/workflows/audio-scene-generation.ts//audioSceneGenerationWorkflow' }
  expect(audioSceneWorkflowMetadata({ workflows: { 'src/workflows/audio-scene-generation.ts': { audioSceneGenerationWorkflow: metadata } } })).toEqual(metadata)
  expect(() => audioSceneWorkflowMetadata({ workflows: { 'src/other.ts': { audioSceneGenerationWorkflow: metadata } } })).toThrow()
})
beforeEach(() => { vi.clearAllMocks(); getUser.mockResolvedValue({ data: { user: { id: operator } }, error: null }); rpc.mockResolvedValue({ data: true, error: null }); dispatch.mockResolvedValue({ started: true, bound: true }) })
it('requires matching UUIDs, evidence, and exactly one supported resolution', () => {
  expect(parseAudioSceneReconciliationArgs(['--generation', id, '--provider-request', id, '--evidence', ' ticket ', '--resolution', input.resolution])).toEqual({ ...input, evidenceReference: 'ticket' })
  for (const args of [[], ['--generation', 'bad'], ['--generation', id, '--provider-request', operator, '--evidence', 'ticket', '--resolution', input.resolution],
    ['--generation', id, '--provider-request', id, '--evidence', ' ', '--resolution', input.resolution],
    ['--generation', id, '--provider-request', id, '--evidence', 'ticket', '--resolution', input.resolution, '--resolution', 'refund-confirmed-nondelivery']]) {
    expect(() => parseAudioSceneReconciliationArgs(args)).toThrow()
  }
})
it('reauthenticates a staff operator, records evidence through the atomic RPC, then dispatches the same ID', async () => {
  await expect(reconcileAudioScene(client, input, 'operator-token', dispatch)).resolves.toEqual({ generationId: id, resolution: input.resolution, dispatched: true })
  expect(getUser).toHaveBeenCalledWith('operator-token')
  expect(rpc).toHaveBeenNthCalledWith(1, 'is_staff', { uid: operator })
  expect(rpc).toHaveBeenNthCalledWith(2, 'resolve_indeterminate_audio_scene', { p_generation_id: id, p_provider_request_id: id, p_resolution: input.resolution, p_evidence_reference: 'provider-ticket-123', p_operator_id: operator })
  expect(dispatch).toHaveBeenCalledWith(client, id)
})
it.each([false, null])('refuses a non-staff or unknown operator before reconciliation', async allowed => {
  rpc.mockResolvedValue({ data: allowed, error: null })
  await expect(reconcileAudioScene(client, input, 'token', dispatch)).rejects.toThrow('Staff operator authorization required')
  expect(rpc).toHaveBeenCalledTimes(1)
  expect(dispatch).not.toHaveBeenCalled()
})
it('does not dispatch if the atomic RPC refuses the current status or pair', async () => {
  rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: null, error: { message: 'private row detail' } })
  await expect(reconcileAudioScene(client, input, 'token', dispatch)).rejects.toThrow('Sound Scene reconciliation was refused')
  expect(dispatch).not.toHaveBeenCalled()
})
it('delegates a one-time nondelivery refund to the reconciliation RPC without another refund or dispatch', async () => {
  await expect(reconcileAudioScene(client, { ...input, resolution: 'refund-confirmed-nondelivery' }, 'token', dispatch)).resolves.toEqual({ generationId: id, resolution: 'refund-confirmed-nondelivery', dispatched: false })
  expect(rpc).toHaveBeenCalledTimes(2)
  expect(dispatch).not.toHaveBeenCalled()
})
it('retains the successfully reconciled queued row if immediate dispatch fails', async () => {
  dispatch.mockRejectedValue(new Error('private error'))
  await expect(reconcileAudioScene(client, input, 'token', dispatch)).resolves.toEqual({ generationId: id, resolution: input.resolution, dispatched: false })
  expect(rpc).toHaveBeenCalledTimes(2)
})
