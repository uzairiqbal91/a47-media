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
  watchedAccountLastCheckLabel,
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
  const MODEL_FACING = /read_image_url|read_social_post|watch_video|this tool|say that plainly|research_topic/i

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

  it('names the platform the CLIENT picked, not the one the parser started life on', () => {
    /**
     * ⚠ The prod bug, 2026-09-10. The picker was set to TikTok, the handle was rejected, and the
     * screen said "That does not look like an Instagram handle." Every sentence that names a
     * platform is checked in both directions here, because one of them being right by accident is
     * how this shipped the first time.
     */
    const reasons = ['not_a_url', 'wrong_host', 'site_root', 'not_a_handle'] as const
    for (const reason of reasons) {
      expect(watchedAccountInputRefusal(reason, 'tiktok')).toMatch(/TikTok|tiktok\.com/)
      expect(watchedAccountInputRefusal(reason, 'tiktok')).not.toMatch(/Instagram|instagram\.com/)
      expect(watchedAccountInputRefusal(reason, 'instagram')).toMatch(/Instagram|instagram\.com/)
      expect(watchedAccountInputRefusal(reason, 'instagram')).not.toMatch(/TikTok|tiktok\.com/)
    }
  })

  it('no longer claims Instagram is the only watchable platform', () => {
    // The `wrong_host` sentence said "Only Instagram accounts can be watched for now" — true when
    // ENG-597 wrote it, false the moment U4 shipped, and still on the screen today.
    for (const platform of ['instagram', 'tiktok'] as const) {
      expect(watchedAccountInputRefusal('wrong_host', platform)).not.toMatch(/only|for now/i)
    }
  })

  it('keeps naming Instagram when no platform is given', () => {
    // The default is what every pre-U4 caller relied on; changing it would silently reword the
    // agent-facing surfaces that never learned about a picker.
    expect(watchedAccountInputRefusal('not_a_handle')).toMatch(/Instagram/)
  })
})

describe('watchedAccountLastCheckLabel (ENG-1008)', () => {
  it('has no label for readable — that one is the Checked badge', () => {
    expect(watchedAccountLastCheckLabel('readable')).toBeNull()
  })

  it('names what each failed check saw, and keeps our own failures apart from the account', () => {
    expect(watchedAccountLastCheckLabel('not_found')).toBe('Not found when checked')
    expect(watchedAccountLastCheckLabel('private')).toBe('Private when checked')
    expect(watchedAccountLastCheckLabel('no_posts')).toBe('No posts when checked')
    expect(watchedAccountLastCheckLabel('unreadable')).toBe('Last check did not finish')
    expect(watchedAccountLastCheckLabel('indeterminate')).toBe('Last check did not finish')
  })
})
