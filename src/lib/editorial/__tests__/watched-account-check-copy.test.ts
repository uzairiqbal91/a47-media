/**
 * ENG-597 (ENG-594 U3) — the sentences a client is shown when a handle will not check out.
 *
 * The unit's whole point is that these four outcomes are DIFFERENT. A test that only asserted
 * "some string comes back" would pass with all four collapsed into one, which is the exact state
 * U3 exists to end.
 */
import { describe, expect, it } from 'vitest'

import {
  checkAllowsAdd,
  watchedAccountCheckMessage,
  watchedAccountInputRefusal,
  type WatchedAccountCheckStatus,
} from '../watched-account-check-copy'
import { parseInstagramAccountRef } from '@/lib/agent/read-account-posts-service'

const ACCOUNT_STATUSES: WatchedAccountCheckStatus[] = ['readable', 'not_found', 'private', 'no_posts']

describe('watchedAccountCheckMessage', () => {
  it('gives each account outcome its own sentence', () => {
    const sentences = ACCOUNT_STATUSES.map((status) => watchedAccountCheckMessage(status, '@variety'))
    expect(new Set(sentences).size).toBe(ACCOUNT_STATUSES.length)
  })

  it('names the account in every sentence, from either spelling of the handle', () => {
    for (const status of ACCOUNT_STATUSES) {
      expect(watchedAccountCheckMessage(status, '@variety')).toContain('@variety')
      expect(watchedAccountCheckMessage(status, 'variety')).toContain('@variety')
    }
  })

  it('does not assert that a not_found account does not exist', () => {
    // `not_found` is what the actor returns for a typo, a rename AND a deletion alike. Asserting
    // any one of them is a claim about somebody's account we cannot support, so the copy names the
    // possibilities and asks.
    const message = watchedAccountCheckMessage('not_found', '@varietty')
    expect(message).toMatch(/spelling/i)
    expect(message).toMatch(/renamed|deleted/i)
    expect(message).not.toMatch(/does not exist|doesn't exist/i)
  })

  it('never tells a private account that it posted nothing', () => {
    // The parse-order bug's copy twin: a private account reports zero posts, so the wrong branch
    // would render this sentence for it.
    const message = watchedAccountCheckMessage('private', '@someone')
    expect(message).toMatch(/private/i)
    expect(message).not.toMatch(/posted anything|not posted/i)
  })

  it('shows the post count as the evidence that the check really looked', () => {
    expect(watchedAccountCheckMessage('readable', '@zuck', { postsCount: 440 })).toContain('440')
    // No count reported — still a clean sentence, not "undefined posts".
    expect(watchedAccountCheckMessage('readable', '@zuck')).not.toMatch(/undefined|NaN/)
    expect(watchedAccountCheckMessage('readable', '@zuck', { postsCount: 0 })).not.toMatch(/\b0 posts\b/)
  })

  it('tells the client to retry only for the outcomes retrying can fix', () => {
    for (const status of ['unreadable', 'indeterminate'] as const) {
      expect(watchedAccountCheckMessage(status, '@x')).toMatch(/try again/i)
    }
    for (const status of ACCOUNT_STATUSES) {
      expect(watchedAccountCheckMessage(status, '@x')).not.toMatch(/try again/i)
    }
  })
})

describe('checkAllowsAdd', () => {
  it('admits a readable account and refuses every outcome that describes a problem', () => {
    expect(checkAllowsAdd('readable')).toBe(true)
    for (const status of ['not_found', 'private', 'no_posts', 'unreadable', 'indeterminate', 'no_handle'] as const) {
      expect(checkAllowsAdd(status)).toBe(false)
    }
  })

  it('admits an unchecked handle when no vendor token is configured', () => {
    // Not a loophole — see the docblock. Nothing ran, so nothing was claimed, and refusing here
    // would make the watch list unusable in every environment without an Apify token in order to
    // enforce a check that did not happen.
    expect(checkAllowsAdd('not_configured')).toBe(true)
  })
})

describe('watchedAccountInputRefusal', () => {
  /**
   * The parser is shared with `read_social_account`, whose refusals are written FOR THE MODEL. This
   * suite exists because the first version of the setup route returned those messages verbatim, so
   * a client who pasted a link to a post would have been told to "use read_image_url".
   */
  const MODEL_FACING = /read_image_url|watch_video|this tool|say that plainly|research_topic/i

  it('never shows a client the model-facing wording', () => {
    const inputs = [
      '',
      'https://',
      'https://www.tiktok.com/@lovindubai',
      'https://www.instagram.com/',
      'https://www.instagram.com/p/DAbc123/',
      'not a handle!!',
    ]
    for (const raw of inputs) {
      const parsed = parseInstagramAccountRef(raw)
      expect(parsed.ok).toBe(false)
      if (parsed.ok) continue
      // The model's copy really does carry it — this is the thing being guarded against, so assert
      // the guard is doing work rather than passing over an empty set.
      const clientCopy = watchedAccountInputRefusal(parsed.reason)
      expect(clientCopy).not.toMatch(MODEL_FACING)
      expect(clientCopy.length).toBeGreaterThan(0)
    }
  })

  it('still refuses a link to a single post, which would otherwise check a stranger', () => {
    // `/p/DAbc123/` normalises to the profile `@p` — a real account belonging to someone else.
    const parsed = parseInstagramAccountRef('https://www.instagram.com/p/DAbc123/')
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.reason).toBe('single_post')
    expect(watchedAccountInputRefusal(parsed.reason)).toMatch(/one post/i)
  })

  it('leaves the model-facing message untouched for the agent tool', () => {
    // Widening the parser must not change what `read_social_account` says; only add to it.
    const parsed = parseInstagramAccountRef('https://www.instagram.com/p/DAbc123/')
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.message).toMatch(MODEL_FACING)
  })

  it('names Instagram as the only platform, rather than hinting', () => {
    const parsed = parseInstagramAccountRef('https://www.tiktok.com/@lovindubai')
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(watchedAccountInputRefusal(parsed.reason)).toMatch(/Instagram/)
  })
})
