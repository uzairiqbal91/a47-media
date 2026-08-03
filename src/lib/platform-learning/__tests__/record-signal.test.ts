import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: mocks.createServiceClient,
}))

function makeService(result: { data: Array<{ id: string }> | null; error: Error | null }) {
  const select = vi.fn(async () => result)
  const upsert = vi.fn(() => ({ select }))
  const from = vi.fn(() => ({ upsert }))
  return { service: { from }, from, upsert, select }
}

async function loadWriter(enabled: boolean) {
  process.env.PLATFORM_LEARNING_STORE_ENABLED = enabled ? 'true' : 'false'
  vi.resetModules()
  return import('@/lib/platform-learning/record-signal')
}

beforeEach(() => {
  mocks.createServiceClient.mockReset()
})

afterEach(() => {
  delete process.env.PLATFORM_LEARNING_STORE_ENABLED
})

describe('recordPlatformLearningSignal', () => {
  it('returns disabled without creating a database client when the kill switch is false', async () => {
    const { recordPlatformLearningSignal } = await loadWriter(false)

    await expect(
      recordPlatformLearningSignal({
        signalType: 'rejection',
        failureSignature: 'weak_hook',
      }),
    ).resolves.toEqual({ status: 'disabled' })
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('upserts exactly the sanitized signal and returns the inserted id', async () => {
    const db = makeService({ data: [{ id: 'signal-1' }], error: null })
    mocks.createServiceClient.mockResolvedValue(db.service)
    const { recordPlatformLearningSignal } = await loadWriter(true)

    await expect(
      recordPlatformLearningSignal({
        signalType: ' Rejection ',
        failureSignature: 'Weak Hook',
        reasonCodes: ['Tone Issue', 'tone issue'],
      }),
    ).resolves.toEqual({ status: 'recorded', id: 'signal-1' })

    expect(db.from).toHaveBeenCalledWith('platform_learning_signals')
    expect(db.upsert).toHaveBeenCalledWith(
      {
        signal_type: 'rejection',
        failure_signature: 'weak_hook',
        content_format: null,
        reason_codes: ['tone_issue'],
        abstracted_note: null,
        source_workspace_id: null,
        content_output_id: null,
      },
      { onConflict: 'failure_signature', ignoreDuplicates: true },
    )
    expect(db.select).toHaveBeenCalledWith('id')
  })

  it('reports a duplicate when the conflict-ignore upsert returns no row', async () => {
    const db = makeService({ data: [], error: null })
    mocks.createServiceClient.mockResolvedValue(db.service)
    const { recordPlatformLearningSignal } = await loadWriter(true)

    await expect(
      recordPlatformLearningSignal({
        signalType: 'rejection',
        failureSignature: 'weak_hook',
      }),
    ).resolves.toEqual({ status: 'duplicate' })
  })

  it('returns rejected without creating a database client when sanitization fails', async () => {
    const { recordPlatformLearningSignal } = await loadWriter(true)

    await expect(
      recordPlatformLearningSignal({
        signalType: 'rejection',
        failureSignature: 'weak_hook',
        sourceWorkspaceId: 'not-a-uuid',
      }),
    ).resolves.toEqual({
      status: 'rejected',
      reason: 'sourceWorkspaceId must be a UUID',
    })
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('surfaces database errors so a best-effort caller can report the failed write', async () => {
    const db = makeService({ data: null, error: new Error('db unavailable') })
    mocks.createServiceClient.mockResolvedValue(db.service)
    const { recordPlatformLearningSignal } = await loadWriter(true)

    await expect(
      recordPlatformLearningSignal({
        signalType: 'rejection',
        failureSignature: 'weak_hook',
      }),
    ).rejects.toThrow('db unavailable')
  })
})
