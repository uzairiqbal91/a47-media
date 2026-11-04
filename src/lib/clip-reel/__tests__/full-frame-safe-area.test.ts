/**
 * ENG-1906 (Amna, 4 Nov; Andre, 5 Nov: "middle, as the preview shows") — a reel with no story photo
 * (a morning clip reel) folds the style's top photo spot away (ENG-1291), and its words stay where
 * the style puts them: moved to the foot, A47 News's headline sat at 1520–1880 of 1920 px, under
 * Instagram's caption strip.
 */
import { describe, expect, it } from 'vitest'

import { REEL_SAFE_RECT, boxBottom } from '../reel-safe-zone'
import { fullFrameKitPage } from '../video-kit'
import { videoPreset } from '../video-kit-presets'
import { reelHasNoPhotoLook } from '../video-kit-preview'

const a47 = videoPreset('a47_reel').pages.reel!

describe('fullFrameKitPage — a reel keeps its words where the style puts them', () => {
  it('the A47 News reel: the clip fills the page; headline, shade and logo stay in place, inside the safe area', () => {
    const page = fullFrameKitPage(a47, { keepWords: true })
    expect(page.still).toBeUndefined()
    expect(page.media?.box).toEqual({ x: 0, y: 0, width: 1, height: 1 })
    expect(page.texts).toEqual(a47.texts)
    // The shade stays, and fades out below the old photo spot instead of stopping on a hard edge.
    expect(page.scrims.slice(0, a47.scrims.length)).toEqual(a47.scrims)
    const fade = page.scrims[a47.scrims.length]!
    const stillFoot = a47.still!.box.y + a47.still!.box.height
    expect(fade).toMatchObject({ toward: 'top', opacity: a47.scrims[0]!.opacity, colour: a47.scrims[0]!.colour })
    expect(fade.box.y).toBeCloseTo(stillFoot, 6)
    expect(fade.box.height).toBeGreaterThan(0)
    expect(page.rules).toEqual(a47.rules)
    expect(page.logo).toEqual(a47.logo)
    const headline = page.texts.find((text) => text.content === 'headline')!
    expect(headline.box.y + headline.box.height).toBeLessThanOrEqual(boxBottom(REEL_SAFE_RECT) / 1920)
  })

  it('without it (a carousel page) the fold is as before: the words go to the foot of the page', () => {
    const page = fullFrameKitPage(a47)
    const was = a47.texts.find((text) => text.content === 'headline')!
    const headline = page.texts.find((text) => text.content === 'headline')!
    expect(headline.box.y + headline.box.height).toBeCloseTo(was.box.y + was.box.height + (1 - (a47.still!.box.y + a47.still!.box.height)), 5)
  })

  it('a style with one picture box is untouched, and only a photo-box reel style gets a no-photo preview', () => {
    const house = videoPreset('evolving_reel').pages.reel!
    expect(fullFrameKitPage(house, { keepWords: true })).toMatchObject({ media: house.media, texts: house.texts })
    expect(reelHasNoPhotoLook(videoPreset('a47_reel'))).toBe(true)
    expect(reelHasNoPhotoLook(videoPreset('evolving_reel'))).toBe(false)
  })
})
