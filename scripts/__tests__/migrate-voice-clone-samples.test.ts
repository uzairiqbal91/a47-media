import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  migrateVoiceCloneSamples,
  parseVoiceCloneSampleMigrationFlags,
} from '../migrate-voice-clone-samples'

function storageClient(source: Blob, copied: Blob = source) {
  const upload = vi.fn().mockResolvedValue({ error: null })
  const remove = vi.fn().mockResolvedValue({ error: null })
  const sourceDownload = vi.fn().mockResolvedValue({ data: source, error: null })
  const destinationDownload = vi.fn().mockResolvedValue({ data: copied, error: null })
  const range = vi.fn().mockResolvedValue({
    data: [{ id: 'clone-1', ref_audio_path: 'publisher/clone-1/sample.wav' }],
    error: null,
  })
  const order = vi.fn().mockReturnValue({ range })
  const not = vi.fn().mockReturnValue({ order })
  const client = {
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({ not }),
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

  it('queries every non-null sample path in stable paginated order', async () => {
    const firstPage = Array.from({ length: 1000 }, (_, index) => ({
      id: `clone-${String(index).padStart(4, '0')}`,
      ref_audio_path: `publisher/clone-${index}/sample.wav`,
    }))
    const secondPage = [{
      id: 'clone-1000',
      ref_audio_path: 'publisher/clone-1000/sample.wav',
    }]
    const range = vi.fn()
      .mockResolvedValueOnce({ data: firstPage, error: null })
      .mockResolvedValueOnce({ data: secondPage, error: null })
    const order = vi.fn().mockReturnValue({ range })
    const not = vi.fn().mockReturnValue({ order })
    const select = vi.fn().mockReturnValue({ not })
    const client = {
      from: vi.fn().mockReturnValue({ select }),
      storage: { from: vi.fn() },
    }

    const result = await migrateVoiceCloneSamples(
      client as never,
      { apply: false, deleteSource: false },
      vi.fn(),
    )

    expect(result).toEqual({ considered: 1001, copied: 0, deleted: 0 })
    expect(select).toHaveBeenCalledWith('id, ref_audio_path')
    expect(not).toHaveBeenCalledWith('ref_audio_path', 'is', null)
    expect(order).toHaveBeenCalledWith('id', { ascending: true })
    expect(range).toHaveBeenNthCalledWith(1, 0, 999)
    expect(range).toHaveBeenNthCalledWith(2, 1000, 1999)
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
