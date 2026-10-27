import { describe, expect, it } from 'vitest'

import { postizSettingsFor } from '../postiz-publish'

describe('postizSettingsFor', () => {
  it('maps Instagram stories to post_type story and everything else to post', () => {
    expect(postizSettingsFor('instagram', 'instagram', 'reel', { placement: 'stories' }, 'hi'))
      .toEqual({ post_type: 'story' })
    expect(postizSettingsFor('instagram', 'instagram', 'reel', {}, 'hi'))
      .toEqual({ post_type: 'post' })
  })

  it('builds required YouTube and TikTok settings', () => {
    expect(postizSettingsFor('youtube', 'youtube', 'reel', { payload: { title: 'My film' } }, 'caption')).toMatchObject({
      title: 'My film',
      type: 'public',
      selfDeclaredMadeForKids: 'no',
    })
    expect(postizSettingsFor('tiktok', 'tiktok', 'reel', {}, 'A caption')).toMatchObject({
      content_posting_method: 'DIRECT_POST',
      video_made_with_ai: true,
      privacy_level: 'PUBLIC_TO_EVERYONE',
    })
  })
})
