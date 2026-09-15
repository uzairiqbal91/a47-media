import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, expect, it, vi } from 'vitest'
const enqueue = vi.hoisted(() => vi.fn())
vi.mock('@/lib/workflow/enqueue', () => ({ enqueueWorkflowRun: enqueue }))
vi.mock('@/workflows/audio-scene-generation', () => ({ audioSceneGenerationWorkflow: vi.fn() }))
import { dispatchAudioSceneGeneration } from '../audio-scene-dispatch'
const rpc = vi.fn()
const client = { rpc } as unknown as SupabaseClient
beforeEach(() => { vi.clearAllMocks(); enqueue.mockResolvedValue({ started: true, runId: 'run' }); rpc.mockResolvedValue({ data: true, error: null }) })
it('binds the enqueued workflow using the same generation', async () => {
  expect(await dispatchAudioSceneGeneration(client, 'id')).toEqual({ started: true, bound: true, runId: 'run' })
  expect(enqueue).toHaveBeenCalledWith(expect.any(Function), { generationId: 'id' }, expect.objectContaining({ context: { generationId: 'id' } }))
  expect(rpc).toHaveBeenCalledWith('bind_audio_scene_workflow_run', { p_generation_id: 'id', p_workflow_run_id: 'run' })
})
it('retains a durable queued reservation on enqueue failure', async () => {
  enqueue.mockResolvedValue({ started: false })
  expect(await dispatchAudioSceneGeneration(client, 'id')).toEqual({ started: false, bound: null })
  expect(rpc).not.toHaveBeenCalled()
})
it('uses compiler-emitted metadata for a CLI dispatch outside the Next compiler', async () => {
  const metadata = { workflowId: 'workflow//src/workflows/audio-scene-generation.ts//audioSceneGenerationWorkflow' }
  await dispatchAudioSceneGeneration(client, 'id', metadata)
  expect(enqueue.mock.calls[0][0]).toEqual(metadata)
})
it('allows in-workflow binding to recover an uncertain post-enqueue bind', async () => {
  rpc.mockResolvedValue({ data: null, error: { message: 'private value' } })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await dispatchAudioSceneGeneration(client, 'id')).toEqual({ started: true, bound: null, runId: 'run' })
  expect(JSON.stringify(log.mock.calls)).not.toContain('private value')
  log.mockRestore()
})
