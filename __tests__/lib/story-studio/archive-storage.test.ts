/**
 * collectShotStorageItems() — maps a shot row's media columns to the
 * {bucket, path} list that archive-on-delete moves under `archive/`.
 *
 * Pins the bucket routing: keyframe / end-keyframe / motion-board are images
 * (ai-generated-images), the clip is a video (ai_videos). Null paths are kept
 * here on purpose — `archiveStoryStorage` filters them at move time.
 */
import { describe, it, expect } from 'vitest'
import { collectShotStorageItems } from '@/lib/story-studio/archive-storage'
import { STORAGE_BUCKET } from '@/lib/ai/ai-image-models'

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
