import { describe, it, expect } from 'vitest'

import { alsoTrendingLine, feedsFallbackNote, postedByLine, storyFromTag } from '../today-copy'

describe('ENG-1025 — what the card says about a social-first pick', () => {
  it('names who posted it, with the engagement as an approximation', () => {
    expect(postedByLine({ accounts: ['@a', '@b', '@c', '@d'], first_by: '@a', top_engagement: 12400 }))
      .toBe('Posted by 4 accounts you watch: @a, @b, @c and 1 more · about 12,400 likes and comments.')
    expect(postedByLine({ accounts: ['@a'], first_by: '@a', top_engagement: null })).toBe('Posted by @a, an account you watch.')
  })

  it('tags social versus news, and says the boost only when it applied', () => {
    expect(storyFromTag('watch_list')).toBe('From your watch list')
    expect(storyFromTag('feeds')).toBe('From the news')
    expect(storyFromTag(undefined)).toBeNull()
    expect(alsoTrendingLine(['X', 'Reddit'])).toBe('Also trending on X and Reddit.')
    expect(alsoTrendingLine([])).toBeNull()
  })

  it('says why the morning fell back to the feeds, and nothing on a social-first morning', () => {
    expect(feedsFallbackNote({ source_mode: 'social_first' })).toBeNull()
    expect(feedsFallbackNote({ source_mode: 'feeds_fallback', fallback_reason: 'nothing_newsworthy' })).toMatch(/so these come from the news/)
    expect(feedsFallbackNote({ source_mode: 'feeds_fallback', fallback_reason: 'watch_list_unread' })).toMatch(/could not read your watch list/)
    expect(feedsFallbackNote({})).toBeNull()
  })
})
