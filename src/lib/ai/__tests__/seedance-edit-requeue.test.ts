import { describe, expect, it, vi } from 'vitest'
import { requeueSeedanceEditRefusal } from '@/lib/ai/reconcile-generation-failure'
import { SEEDANCE_EDIT_REFUSAL_MESSAGE } from '@/lib/power-studio/video-extend'

function clientReturning(requeued: boolean) {
  const update = vi.fn()
  const query = {
    update: (payload: unknown) => { update(payload); return query },
    eq: () => query,
    select: () => query,
    maybeSingle: async () => ({ data: requeued ? { id: 'row-1' } : null, error: null }),
  }
  return { client: { from: () => query } as never, update }
}

const clip = { type: 'video', role: 'reference_video', url: 'https://x.test/clip.mp4', durationSec: 12 }
const row = (over: Record<string, unknown> = {}) => ({
  id: 'row-1',
  model: 'seedance-2-5',
  seedance_draft_role: null,
  options: { duration: 5, ratio: '9:16', references: [clip] },
  ...over,
})

describe('requeueSeedanceEditRefusal (ENG-1331)', () => {
  it('resends a refused Seedance 2.5 job once as an edit at the clip\'s length, charge kept', async () => {
    const { client, update } = clientReturning(true)
    expect(await requeueSeedanceEditRefusal(client, row(), SEEDANCE_EDIT_REFUSAL_MESSAGE)).toBe(true)
    expect(update).toHaveBeenCalledWith({
      status: 'pending',
      external_task_id: null,
      error_message: null,
      options: { duration: -1, ratio: 'adaptive', references: [clip], omni_reference_task_type: 'edit', seedanceEditRetry: true },
    })
    // Never touches credit_cost or refunds: the hold stays as charged.
    expect(Object.keys(update.mock.calls[0][0])).not.toContain('credit_cost')
  })

  it('also matches BytePlus\'s raw wording', async () => {
    const { client } = clientReturning(true)
    expect(await requeueSeedanceEditRefusal(client, row(), 'The parameter `duration` specified in the request is not valid. Seedance identified your task as video editing based on your prompt.')).toBe(true)
  })

  it.each([
    ['another failure', row(), 'Bad Request'],
    ['a second refusal after the resend', row({ options: { references: [clip], omni_reference_task_type: 'edit', seedanceEditRetry: true } }), SEEDANCE_EDIT_REFUSAL_MESSAGE],
    ['a draft preview', row({ seedance_draft_role: 'preview' }), SEEDANCE_EDIT_REFUSAL_MESSAGE],
    ['Seedance 2.0', row({ model: 'seedance-2-0' }), SEEDANCE_EDIT_REFUSAL_MESSAGE],
    ['no clip', row({ options: { duration: 5, references: [] } }), SEEDANCE_EDIT_REFUSAL_MESSAGE],
    ['two clips', row({ options: { duration: 5, references: [clip, clip] } }), SEEDANCE_EDIT_REFUSAL_MESSAGE],
  ])('leaves %s to fail as before', async (_case, input, message) => {
    const { client, update } = clientReturning(true)
    expect(await requeueSeedanceEditRefusal(client, input, message)).toBe(false)
    expect(update).not.toHaveBeenCalled()
  })

  it('reports false when another handler already moved the row', async () => {
    const { client } = clientReturning(false)
    expect(await requeueSeedanceEditRefusal(client, row(), SEEDANCE_EDIT_REFUSAL_MESSAGE)).toBe(false)
  })
})
