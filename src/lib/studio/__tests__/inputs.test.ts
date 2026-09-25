/**
 * ENG-829 — Generate and Enhance resolve the model and check pictures the same way, so Enhance never
 * writes for pictures Generate would refuse, and never refuses pictures Generate would take.
 */
import { describe, expect, it } from 'vitest'
import { parseStudioInputs, pointLinksAtPictures, resolveRequestedModel } from '../inputs'
import { GROK_IMAGINE_20, KLING_30 } from '../models'

const START = { assetId: '11111111-1111-1111-1111-111111111111', role: 'start' }

describe('resolveRequestedModel', () => {
  it('reads a catalogue entry the way the composer holds it (outputType, operationTypes)', () => {
    const picture = resolveRequestedModel({ catalogue: { slug: 'vendor/image-model', title: 'Image model', outputType: 'image', operationTypes: ['text2image'] } })
    expect(picture?.kind).toBe('image')

    const video = resolveRequestedModel({ catalogue: { slug: 'vendor/i2v-model', title: 'I2V', outputType: 'video', operationTypes: ['image2video'] } })
    expect(video).toMatchObject({ kind: 'video', supports: { startFrame: true } })
  })

  it('refuses a catalogue slug that is not a vendor/model path', () => {
    expect(resolveRequestedModel({ catalogue: { slug: '../etc', outputType: 'video' } })).toBeNull()
  })
})

describe('parseStudioInputs', () => {
  it('lets a catalogue image-to-video model take a start picture, as Generate does', () => {
    const model = resolveRequestedModel({ catalogue: { slug: 'vendor/i2v-model', outputType: 'video', operationTypes: ['image2video'] } })!
    expect(parseStudioInputs([START], model)).toEqual({ inputs: [START], error: null })
  })

  it('refuses a picture role the model cannot take', () => {
    const model = resolveRequestedModel({ modelId: 'seedance-2.5' })!
    expect(parseStudioInputs([{ ...START, role: 'reference' }], model).error).toMatch(/does not take reference pictures/)
  })
})

describe('pointLinksAtPictures (ENG-829)', () => {
  const PERSON = { assetId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', role: 'reference' as const }
  const DRESS = { assetId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', role: 'reference' as const }
  const links = new Map([[DRESS.assetId, { url: 'https://www.amazon.com/dp/B0TEST', title: 'Linen Midi Dress' }]])

  it('turns a read link into the Grok tag of its picture, named', () => {
    expect(pointLinksAtPictures('the woman wearing https://www.amazon.com/dp/B0TEST in purple', GROK_IMAGINE_20, [PERSON, DRESS], links)).toEqual({
      prompt: 'the woman wearing <IMAGE_1> (Linen Midi Dress) in purple',
      error: null,
    })
  })

  it('points other models at the picture in words', () => {
    expect(pointLinksAtPictures('wear https://www.amazon.com/dp/B0TEST.', KLING_30, [PERSON, DRESS], links).prompt).toBe(
      'wear the item in reference picture 2 (Linen Midi Dress).',
    )
  })

  it('refuses a link that was never read, instead of sending its address to the model', () => {
    const out = pointLinksAtPictures('make https://shop.example/bag purple', GROK_IMAGINE_20, [PERSON], links)
    expect(out.prompt).toBeNull()
    expect(out.error).toMatch(/hasn't read the shop.example link/)
  })

  it('replaces a link that starts another link without breaking the longer one', () => {
    const BELT = { assetId: 'cccccccc-cccc-cccc-cccc-cccccccccccc', role: 'reference' as const }
    const both = new Map([
      [DRESS.assetId, { url: 'https://shop.com/dress', title: null }],
      [BELT.assetId, { url: 'https://shop.com/dress-belt', title: null }],
    ])
    expect(pointLinksAtPictures('https://shop.com/dress with the belt from https://shop.com/dress-belt.', GROK_IMAGINE_20, [DRESS, BELT], both).prompt).toBe(
      '<IMAGE_0> with the belt from <IMAGE_1>.',
    )
  })

  it('drops the title before refusing, and refuses a prompt the pointers push over the limit', () => {
    const short = new Map([[DRESS.assetId, { url: 'https://a.co/d/xyz', title: 'Cropped Bomber Jacket' }]])
    // 2,460 + 1 + 18 = 2,479 typed; named pointer (55) is over 2,500, bare (31) fits.
    expect(pointLinksAtPictures(`${'a'.repeat(2460)} https://a.co/d/xyz`, KLING_30, [DRESS], short).prompt).toBe(`${'a'.repeat(2460)} the item in reference picture 1`)
    // 2,475 + 1 + 18 = 2,494 typed; even the bare pointer makes 2,507.
    const over = pointLinksAtPictures(`${'a'.repeat(2475)} https://a.co/d/xyz`, KLING_30, [DRESS], short)
    expect(over).toEqual({ prompt: null, error: expect.stringContaining('7 characters over') })
  })

  it('keeps web addresses in a caption out of the pointer', () => {
    const post = new Map([[DRESS.assetId, { url: 'https://x.com/shop/status/1', title: 'New drop https://t.co/abc now live' }]])
    expect(pointLinksAtPictures('make https://x.com/shop/status/1 purple', GROK_IMAGINE_20, [DRESS], post).prompt).toBe('make <IMAGE_0> (New drop now live) purple')
  })

  it('leaves a prompt with no links alone', () => {
    expect(pointLinksAtPictures('a purple apple', GROK_IMAGINE_20, [], links)).toEqual({ prompt: 'a purple apple', error: null })
  })
})
