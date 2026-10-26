// @vitest-environment node
/**
 * ENG-1666 — a reel story's video carousel offer leaves the Today card once the story's own reel is
 * out (or going out) on Instagram: it could never take the slot. A carousel story's offer is untouched.
 */
import { describe, expect, it } from 'vitest'

import { FakeSupabase, fakeClient } from './fake-supabase'
import { offersStillOpen } from '../today-view'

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
})
