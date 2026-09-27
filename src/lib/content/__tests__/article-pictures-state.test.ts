import { describe, expect, it } from 'vitest'
import {
  articlePicturesPending,
  articlePicturesPhase,
  articlePicturesRefusal,
} from '../article-pictures-state'

describe('article pictures state (ENG-859)', () => {
  it.each([
    [null, 'none', false],
    [{ status: 'generating' }, 'cover_pending', true],
    [{ status: 'generating', paint_claim: 't', paint_started_at: 'x' }, 'cover_pending', true],
    [{ status: 'completed', image_url: 'u', body_images: 'pending' }, 'body_pending', true],
    [{ status: 'failed', error: 'e', body_images: 'pending' }, 'body_pending', true],
    [{ status: 'completed', image_url: 'u', body_images: 'done' }, 'done', false],
    [{ status: 'completed', image_url: 'u' }, 'done', false],
    [{ status: 'failed', error: 'e' }, 'cover_failed', false],
    [{ status: 'failed', body_images: 'failed' }, 'cover_failed', false],
    // A legacy row carrying a picture under an unknown status still reads as a finished cover.
    [{ status: 'ready', image_url: 'u' }, 'done', false],
  ])('%j → %s (pending: %s)', (hero, phase, pending) => {
    expect(articlePicturesPhase(hero)).toBe(phase)
    expect(articlePicturesPending(hero)).toBe(pending)
  })

  it('a failed cover never holds approval — the piece is finished without one', () => {
    expect(articlePicturesRefusal({ status: 'failed', error: 'x' }, 'approve')).toBeNull()
  })

  it('says, per verb, what to do while the pictures are coming', () => {
    expect(articlePicturesRefusal({ status: 'generating' }, 'approve')).toMatch(/still being made\. Approve it once they are in/)
    expect(articlePicturesRefusal({ status: 'generating' }, 'publish')).toMatch(/Publish it once they are in/)
    expect(articlePicturesRefusal({ status: 'generating' }, 'submit')).toMatch(/Send it for approval once they are in/)
  })
})
