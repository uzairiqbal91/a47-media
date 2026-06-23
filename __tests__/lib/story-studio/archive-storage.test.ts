/**
 * collectShotStorageItems() — maps a shot row's media columns to the
 * {bucket, path} list that archive-on-delete moves under `archive/`.
 *
 * Pins the bucket routing: keyframe / end-keyframe / motion-board are images
 * (ai-generated-images), the clip is a video (ai_videos). Null paths are kept
 * here on purpose — `archiveStoryStorage` filters them at move time.
 */
import { describe, it, expect, vi } from 'vitest'
import { collectShotStorageItems, archiveStoryStorage } from '@/lib/story-studio/archive-storage'
import { STORAGE_BUCKET } from '@/lib/ai/ai-image-models'

// Minimal storage-client stub: records every move(from,to) and lets a test make
// a specific call fail. `archiveStoryStorage` only ever touches .storage.from().move().
function makeStorageClient(failOn?: (from: string) => boolean) {
  const moves: Array<{ bucket: string; from: string; to: string }> = []
  const client = {
    storage: {
      from(bucket: string) {
        return {
          async move(from: string, to: string) {
            moves.push({ bucket, from, to })
            if (failOn?.(from)) return { error: { message: 'boom' } }
            return { error: null }
          },
        }
      },
    },
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { client: client as any, moves }
}

describe('collectShotStorageItems', () => {
  it('maps each media path to the right bucket', () => {
    const items = collectShotStorageItems({
      keyframe_storage_path: 'u1/kf.png',
      end_keyframe_storage_path: 'u1/end.png',
      motion_board_path: 'u1/mb.png',
      video_storage_path: 'u1/clip.mp4',
    })
    expect(items).toEqual([
      { bucket: STORAGE_BUCKET, path: 'u1/kf.png' },
      { bucket: STORAGE_BUCKET, path: 'u1/end.png' },
      { bucket: STORAGE_BUCKET, path: 'u1/mb.png' },
      { bucket: 'ai_videos', path: 'u1/clip.mp4' },
    ])
  })

  it('keeps missing paths (the move helper filters them) and routes one video bucket', () => {
    const items = collectShotStorageItems({ keyframe_storage_path: 'u1/kf.png' })
    expect(items).toHaveLength(4)
    expect(items[0]).toEqual({ bucket: STORAGE_BUCKET, path: 'u1/kf.png' })
    expect(items[3]).toEqual({ bucket: 'ai_videos', path: undefined })
    expect(items.filter(i => i.bucket === 'ai_videos')).toHaveLength(1)
  })

  it('never points a clip at the image bucket', () => {
    const items = collectShotStorageItems({ video_storage_path: 'u1/clip.mp4' })
    const clip = items.find(i => i.path === 'u1/clip.mp4')
    expect(clip?.bucket).toBe('ai_videos')
  })
})

describe('archiveStoryStorage', () => {
  it('moves each present path to archive/<path> and returns the moved count', async () => {
    const { client, moves } = makeStorageClient()
    const moved = await archiveStoryStorage(client, [
      { bucket: STORAGE_BUCKET, path: 'u1/kf.png' },
      { bucket: 'ai_videos', path: 'u1/clip.mp4' },
    ])
    expect(moved).toBe(2)
    expect(moves).toEqual([
      { bucket: STORAGE_BUCKET, from: 'u1/kf.png', to: 'archive/u1/kf.png' },
      { bucket: 'ai_videos', from: 'u1/clip.mp4', to: 'archive/u1/clip.mp4' },
    ])
  })

  it('skips null/undefined paths and already-archived paths', async () => {
    const { client, moves } = makeStorageClient()
    const moved = await archiveStoryStorage(client, [
      { bucket: STORAGE_BUCKET, path: null },
      { bucket: STORAGE_BUCKET, path: undefined },
      { bucket: 'ai_videos', path: 'archive/u1/already.mp4' }, // already archived → skip
      { bucket: STORAGE_BUCKET, path: 'u1/kf.png' },
    ])
    expect(moved).toBe(1)
    expect(moves).toEqual([{ bucket: STORAGE_BUCKET, from: 'u1/kf.png', to: 'archive/u1/kf.png' }])
  })

  it('never throws on a per-item move error and still moves the rest', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client, moves } = makeStorageClient(from => from === 'u1/bad.png')
    const moved = await archiveStoryStorage(client, [
      { bucket: STORAGE_BUCKET, path: 'u1/bad.png' }, // returns {error}
      { bucket: STORAGE_BUCKET, path: 'u1/good.png' },
    ])
    expect(moved).toBe(1) // only the good one counts
    expect(moves).toHaveLength(2) // both were attempted
    errSpy.mockRestore()
  })
})
