import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  migrateVoiceCloneSamples,
  parseVoiceCloneSampleMigrationFlags,
} from '../../scripts/migrate-voice-clone-samples'

function storageClient(source: Blob, copied: Blob = source) {
  const upload = vi.fn().mockResolvedValue({ error: null })
  const remove = vi.fn().mockResolvedValue({ error: null })
  const sourceDownload = vi.fn().mockResolvedValue({ data: source, error: null })
  const destinationDownload = vi.fn().mockResolvedValue({ data: copied, error: null })
  const client = {
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockResolvedValue({
        data: [{ id: 'clone-1', ref_audio_path: 'publisher/clone-1/sample.wav' }],
        error: null,
      }),
    }),
    storage: {
      from: vi.fn((bucket: string) => bucket === 'voice-samples'
        ? { download: sourceDownload, remove }
        : { download: destinationDownload, upload }),
    },
  }
  return { client: client as never, upload, remove, sourceDownload, destinationDownload }
}

describe('voice clone sample migration', () => {
  beforeEach(() => vi.clearAllMocks())

  it('requires --apply before source deletion can be requested', () => {
    expect(() => parseVoiceCloneSampleMigrationFlags(['--delete-source']))
      .toThrow('--delete-source requires --apply')
  })

  it('defaults to a non-mutating dry run', async () => {
    const fixture = storageClient(new Blob(['sample'], { type: 'audio/wav' }))
    const log = vi.fn()

    const result = await migrateVoiceCloneSamples(fixture.client, { apply: false, deleteSource: false }, log)

    expect(result).toEqual({ considered: 1, copied: 0, deleted: 0 })
    expect(log).toHaveBeenCalledWith(JSON.stringify({
      cloneId: 'clone-1',
      path: 'publisher/clone-1/sample.wav',
      action: 'copy',
    }))
    expect(fixture.sourceDownload).not.toHaveBeenCalled()
    expect(fixture.upload).not.toHaveBeenCalled()
  })

  it('copies the same path and verifies byte length before optional deletion', async () => {
    const source = new Blob(['sample'], { type: 'audio/wav' })
    const fixture = storageClient(source)

    const result = await migrateVoiceCloneSamples(
      fixture.client,
      { apply: true, deleteSource: true },
      vi.fn(),
    )

    expect(result).toEqual({ considered: 1, copied: 1, deleted: 1 })
    expect(fixture.upload).toHaveBeenCalledWith(
      'publisher/clone-1/sample.wav',
      expect.any(Uint8Array),
      { contentType: 'audio/wav', upsert: true },
    )
    expect(fixture.destinationDownload).toHaveBeenCalledWith('publisher/clone-1/sample.wav')
    expect(fixture.remove).toHaveBeenCalledWith(['publisher/clone-1/sample.wav'])
  })

  it('never deletes the source when destination verification fails', async () => {
    const fixture = storageClient(
      new Blob(['sample'], { type: 'audio/wav' }),
      new Blob(['short'], { type: 'audio/wav' }),
    )

    await expect(migrateVoiceCloneSamples(
      fixture.client,
      { apply: true, deleteSource: true },
      vi.fn(),
    )).rejects.toThrow('verification failed for clone clone-1')
    expect(fixture.remove).not.toHaveBeenCalled()
  })

  it('treats an already-copied object with a deleted source as idempotent success', async () => {
    const fixture = storageClient(new Blob(['sample'], { type: 'audio/wav' }))
    fixture.sourceDownload.mockResolvedValue({
      data: null,
      error: { message: 'Object not found', statusCode: '404' },
    })
    const log = vi.fn()

    const result = await migrateVoiceCloneSamples(
      fixture.client,
      { apply: true, deleteSource: true },
      log,
    )

    expect(result).toEqual({ considered: 1, copied: 0, deleted: 0 })
    expect(fixture.destinationDownload).toHaveBeenCalledWith('publisher/clone-1/sample.wav')
    expect(fixture.upload).not.toHaveBeenCalled()
    expect(fixture.remove).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(JSON.stringify({
      cloneId: 'clone-1',
      path: 'publisher/clone-1/sample.wav',
      action: 'already-copied',
    }))
  })
})
