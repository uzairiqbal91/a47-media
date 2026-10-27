// @vitest-environment node
/**
 * ENG-1666 — a reel story's video carousel offer leaves the Today card once the story's own reel is
 * out (or going out) on Instagram: it could never take the slot. A carousel story's offer is untouched.
 */
import { describe, expect, it } from 'vitest'

import { FakeSupabase, fakeClient } from './fake-supabase'
import { offersStillOpen, todayVideoCarouselOffer } from '../today-view'

const reelOffer = { item_id: 'item-reel', account: '@a', post_url: 'https://x.com/a/status/1', slides: 8 }
const carouselOffer = { item_id: 'item-car', account: '@b', post_url: 'https://x.com/b/status/2' }
const items = [{ id: 'item-reel', content_output_id: 'reel-piece' }, { id: 'item-car', content_output_id: 'car-piece' }]

describe('the Today card\'s video carousel offers (ENG-1666)', () => {
  it('keeps both while the reel has not posted', async () => {
    const db = new FakeSupabase({ content_output_posts: [{ id: 'p-1', content_output_id: 'reel-piece', platform: 'instagram', status: 'failed' }] })
    expect(await offersStillOpen(fakeClient(db), [reelOffer, carouselOffer], items)).toEqual([reelOffer, carouselOffer])
  })

  it('leaves the reel\'s offer off once its reel is out or going out; the carousel\'s stays', async () => {
    for (const status of ['completed', 'uploading']) {
      const db = new FakeSupabase({ content_output_posts: [
        { id: 'p-1', content_output_id: 'reel-piece', platform: 'instagram', status },
        { id: 'p-2', content_output_id: 'car-piece', platform: 'instagram', status: 'completed' },
      ] })
      expect(await offersStillOpen(fakeClient(db), [reelOffer, carouselOffer], items)).toEqual([carouselOffer])
    }
  })

  it('a failed read leaves the reel\'s offer off too', async () => {
    const unread = { from: () => ({ select: () => ({ in: () => ({ eq: () => ({ in: async () => ({ data: null, error: { message: 'connection reset' } }) }) }) }) }) } as never
    expect(await offersStillOpen(unread, [reelOffer, carouselOffer], items)).toEqual([carouselOffer])
  })

  it('ENG-1699: a carousel story\'s offer leaves once its carousel was made with more than 9 slides; the reel\'s offer is unchanged', async () => {
    const slides = (n: number) => Array.from({ length: n }, (_, i) => `https://cdn/s${i + 1}.png`)
    const full = new FakeSupabase({ content_outputs: [{ id: 'car-piece', generated_image_urls: slides(10) }] })
    expect(await offersStillOpen(fakeClient(full), [reelOffer, carouselOffer], items)).toEqual([reelOffer])
    const fits = new FakeSupabase({ content_outputs: [{ id: 'car-piece', generated_image_urls: slides(9) }] })
    expect(await offersStillOpen(fakeClient(fits), [reelOffer, carouselOffer], items)).toEqual([reelOffer, carouselOffer])
    // Not made yet: nothing to count, the offer stays.
    expect(await offersStillOpen(fakeClient(full), [carouselOffer], [{ id: 'item-car', content_output_id: null }])).toEqual([carouselOffer])
  })

  it('ENG-1726: the card names the creator the carousel credits, not the repost', () => {
    const stored = { ...reelOffer, account: '@lovindubai', post_url: 'https://www.instagram.com/p/De8sMH8D5TD/', candidate_id: 'cand-1', credit_account: '@222lava_official', credit_url: 'https://www.instagram.com/222lava_official/' }
    expect(todayVideoCarouselOffer(stored)).toEqual({ itemId: 'item-reel', account: '@222lava_official', postUrl: 'https://www.instagram.com/222lava_official/', slides: 8, candidateId: 'cand-1' })
    // An offer stored before ENG-1726, or with no clean copy: the post's own account.
    expect(todayVideoCarouselOffer(reelOffer)).toEqual({ itemId: 'item-reel', account: '@a', postUrl: 'https://x.com/a/status/1', slides: 8 })
  })
})
