/**
 * ENG-829 — Generate and Enhance resolve the model and check pictures the same way, so Enhance never
 * writes for pictures Generate would refuse, and never refuses pictures Generate would take.
 */
import { describe, expect, it } from 'vitest'
import {
  checkInputAssets,
  parseStudioInputs,
  pointLinksAtPictures,
  promptForModel,
  promptForPeople,
  referenceVideoSeconds,
  resolveRequestedModel,
  sourceClip,
  type InputAsset,
  jobMedia,
  missingInputs,
} from '../inputs'
import {
  GROK_IMAGINE_20,
  KLING_30,
  SEEDANCE_25,
  GROK_VIDEO_15,
  KLING_30_MOTION,
} from '../models'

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
    const model = resolveRequestedModel({ catalogue: { slug: 'vendor/i2v-model', outputType: 'video', operationTypes: ['image2video'] } })!
    expect(parseStudioInputs([{ ...START, role: 'reference' }], model).error).toMatch(/does not take reference pictures/)
  })

  it('keeps a start picture and references apart on Seedance and Kling (ENG-831)', () => {
    const REF = { assetId: '22222222-2222-2222-2222-222222222222', role: 'reference' }
    expect(parseStudioInputs([START, REF], SEEDANCE_25).error).toMatch(/Seedance takes either a start picture or references/)
    expect(parseStudioInputs([START, REF], KLING_30).error).toMatch(/Kling takes either a start picture or references/)
  })
})

describe('edit and extend inputs (ENG-832)', () => {
  const SRC = { assetId: '55555555-5555-5555-5555-555555555555', role: 'edit' as const }
  const PIC = { assetId: '66666666-6666-6666-6666-666666666666', role: 'reference' as const }
  const CLIP2 = { assetId: '77777777-7777-7777-7777-777777777777', role: 'reference' as const }

  it('takes one video to edit, with pictures, on Seedance only', () => {
    expect(parseStudioInputs([SRC, PIC], SEEDANCE_25).error).toBeNull()
    expect(parseStudioInputs([SRC], KLING_30).error).toBe('Kling 3.0 does not edit or extend videos.')
    expect(parseStudioInputs([SRC, { ...SRC, assetId: '88888888-8888-8888-8888-888888888888', role: 'extend' as const }], SEEDANCE_25).error).toBe('Edit or extend one video at a time.')
    expect(parseStudioInputs([SRC, START], SEEDANCE_25).error).toMatch(/not start or end frames/)
  })

  it('needs the source to be a measured video of up to 30 s, and only pictures beside it', () => {
    const video = (seconds: number | null): InputAsset => ({ kind: 'video', durationSeconds: seconds, width: 1280, height: 720 })
    expect(checkInputAssets([SRC, PIC], SEEDANCE_25, new Map([[SRC.assetId, video(6)], [PIC.assetId, { kind: 'image', durationSeconds: null }]]))).toBeNull()
    expect(checkInputAssets([SRC], SEEDANCE_25, new Map([[SRC.assetId, { kind: 'image', durationSeconds: null }]]))).toBe('The video to edit has to be a video.')
    expect(checkInputAssets([SRC], SEEDANCE_25, new Map([[SRC.assetId, video(42)]]))).toMatch(/42 s long.*up to 30 s/)
    expect(checkInputAssets([SRC, CLIP2], SEEDANCE_25, new Map([[SRC.assetId, video(6)], [CLIP2.assetId, video(4)]]))).toMatch(/takes pictures as references, not other clips/)
    expect(sourceClip([SRC, PIC], new Map([[SRC.assetId, video(6)]]))).toEqual({ task: 'edit', seconds: 6, width: 1280, height: 720 })
  })
})

describe('checkInputAssets (ENG-831)', () => {
  const ids = Array.from({ length: 12 }, (_, i) => `${String(i).padStart(8, '0')}-0000-0000-0000-000000000000`)
  const ref = (i: number) => ({ assetId: ids[i], role: 'reference' as const })
  const assets = (kinds: [string, InputAsset][]) => new Map(kinds)

  it('lets Seedance take pictures, video clips and sound clips together', () => {
    const map = assets([[ids[0], { kind: 'image', durationSeconds: null }], [ids[1], { kind: 'video', durationSeconds: 6 }], [ids[2], { kind: 'audio', durationSeconds: 12 }]])
    expect(checkInputAssets([ref(0), ref(1), ref(2)], SEEDANCE_25, map)).toBeNull()
    expect(referenceVideoSeconds([ref(0), ref(1), ref(2)], map)).toBe(6)
  })

  it('keeps clips away from models that only take pictures', () => {
    const map = assets([[ids[1], { kind: 'video', durationSeconds: 6 }], [ids[2], { kind: 'audio', durationSeconds: 6 }]])
    expect(checkInputAssets([ref(1)], GROK_IMAGINE_20, map)).toBe('Grok Imagine 2.0 does not take video clips.')
    expect(checkInputAssets([ref(2)], KLING_30, map)).toBe('Kling 3.0 does not take sound clips.')
  })

  it('takes one Kling video clip of 3–10 s, with up to four pictures beside it (ENG-833)', () => {
    const pictures = [3, 4, 5, 6, 7].map((i) => [ids[i], { kind: 'image', durationSeconds: null }] as [string, InputAsset])
    const map = assets([[ids[1], { kind: 'video', durationSeconds: 6 }], [ids[2], { kind: 'video', durationSeconds: 15 }], [ids[8], { kind: 'video', durationSeconds: 2 }], ...pictures])
    expect(checkInputAssets([ref(1), ref(3), ref(4), ref(5), ref(6)], KLING_30, map)).toBeNull()
    expect(checkInputAssets([ref(1), ref(3), ref(4), ref(5), ref(6), ref(7)], KLING_30, map)).toBe('Kling 3.0 takes up to 4 pictures beside a video clip.')
    // Without a clip, the usual nine.
    expect(checkInputAssets([ref(3), ref(4), ref(5), ref(6), ref(7)], KLING_30, map)).toBeNull()
    expect(checkInputAssets([ref(2)], KLING_30, map)).toBe('That video clip is 15.0 s. Kling 3.0 takes a clip of 3–10 s.')
    expect(checkInputAssets([ref(8)], KLING_30, map)).toBe('That video clip is 2.0 s. Kling 3.0 takes a clip of 3–10 s.')
    expect(checkInputAssets([ref(1), ref(8)], KLING_30, map)).toMatch(/2\.0 s/)
    // Only a container's rounding is let through: Kling's own 10 s render measures 10.04 s; 10.4 s is refused before queueing.
    const edge = assets([[ids[9], { kind: 'video', durationSeconds: 10.04 }], [ids[10], { kind: 'video', durationSeconds: 10.4 }], [ids[11], { kind: 'video', durationSeconds: 2.6 }]])
    expect(checkInputAssets([ref(9)], KLING_30, edge)).toBeNull()
    expect(checkInputAssets([ref(10)], KLING_30, edge)).toBe('That video clip is 10.4 s. Kling 3.0 takes a clip of 3–10 s.')
    expect(checkInputAssets([ref(11)], KLING_30, edge)).toBe('That video clip is 2.6 s. Kling 3.0 takes a clip of 3–10 s.')
    // Seedance takes a 15 s clip.
    expect(checkInputAssets([ref(2)], SEEDANCE_25, map)).toBeNull()
  })

  it('refuses a clip with no measured length rather than pricing it at nothing', () => {
    const map = assets([[ids[0], { kind: 'video', durationSeconds: null }]])
    expect(checkInputAssets([ref(0)], SEEDANCE_25, map)).toBe('One of the clips has no measured length. Remove it and add it again.')
  })

  it('names every kind of reference when there are too many in all', () => {
    const tooMany = ids.slice(0, 12).concat(['aaaaaaaa-0000-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000000', 'cccccccc-0000-0000-0000-000000000000', 'dddddddd-0000-0000-0000-000000000000']).map((id) => ({ assetId: id, role: 'reference' }))
    expect(parseStudioInputs(tooMany, SEEDANCE_25).error).toBe('Seedance 2.5 takes up to 9 pictures, 3 video clips and 3 sound clips.')
  })

  it('refuses a clip as a start frame, too many of a kind, and more than 30 s of one kind', () => {
    const map = assets([
      [ids[0], { kind: 'video', durationSeconds: 5 }],
      [ids[1], { kind: 'video', durationSeconds: 20 }],
      [ids[2], { kind: 'video', durationSeconds: 15 }],
      [ids[3], { kind: 'video', durationSeconds: 2 }],
    ])
    expect(checkInputAssets([{ assetId: ids[0], role: 'start' }], SEEDANCE_25, map)).toBe('Start and end frames have to be pictures.')
    expect(checkInputAssets([ref(0), ref(1), ref(2), ref(3)], SEEDANCE_25, map)).toBe('Seedance 2.5 takes up to 3 video clips.')
    expect(checkInputAssets([ref(1), ref(2)], SEEDANCE_25, map)).toMatch(/video clips add up to 35 s.*up to 30 s/)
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

  it('points Seedance at the picture as @Image n, counting pictures only (ENG-831)', () => {
    const CLIP = { assetId: 'cccccccc-cccc-cccc-cccc-cccccccccccc', role: 'reference' as const }
    const kindOf = (id: string) => (id === CLIP.assetId ? 'video' : 'image') as 'video' | 'image'
    expect(pointLinksAtPictures('wear https://www.amazon.com/dp/B0TEST', SEEDANCE_25, [CLIP, PERSON, DRESS], links, kindOf).prompt).toBe(
      'wear @Image 2 (Linen Midi Dress)',
    )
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

describe('Grok Imagine Video inputs (ENG-834)', () => {
  const ids = Array.from({ length: 10 }, (_, i) => `${String(i).padStart(8, '0')}-1111-0000-0000-000000000000`)
  const ref = (i: number) => ({ assetId: ids[i], role: 'reference' as const })
  const picture: InputAsset = { kind: 'image', durationSeconds: null }
  const map = new Map<string, InputAsset>([
    ...ids.slice(0, 8).map((id) => [id, picture] as [string, InputAsset]),
    [ids[8], { kind: 'audio', durationSeconds: 6 }],
    [ids[9], { kind: 'video', durationSeconds: 5 }],
  ])

  it('takes up to 7 pictures, and no video or sound clips (a sound clip failed every staging job)', () => {
    const seven = [0, 1, 2, 3, 4, 5, 6].map(ref)
    expect(checkInputAssets(seven, GROK_VIDEO_15, map)).toBeNull()
    expect(checkInputAssets([...seven.slice(0, 2), ref(8)], GROK_VIDEO_15, map)).toBe('Grok Imagine Video does not take sound clips.')
    expect(checkInputAssets([...seven, ref(7)], GROK_VIDEO_15, map)).toBe('Grok Imagine Video takes up to 7 reference pictures.')
    expect(checkInputAssets([ref(9)], GROK_VIDEO_15, map)).toBe('Grok Imagine Video does not take video clips.')
  })

  it('says "1 sound clip", never "1 sound clips"', () => {
    // A model that takes one sound clip (none of the featured ones does today).
    const oneSound = { ...GROK_VIDEO_15, supports: { ...GROK_VIDEO_15.supports, audioReferences: 1 } }
    const second = new Map(map)
    second.set(ids[7], { kind: 'audio', durationSeconds: 4 })
    expect(checkInputAssets([ref(8), ref(7)], oneSound, second)).toBe('Grok Imagine Video takes up to 1 sound clip.')
    const nine = Array.from({ length: 9 }, (_, i) => ({ assetId: `${String(i).padStart(8, '0')}-2222-0000-0000-000000000000`, role: 'reference' }))
    expect(parseStudioInputs(nine, oneSound).error).toBe('Grok Imagine Video takes up to 7 pictures and 1 sound clip.')
  })

  it('keeps a start picture and references apart', () => {
    expect(parseStudioInputs([START, ref(0)], GROK_VIDEO_15).error).toMatch(/Grok takes either a start picture or references/)
  })

  it('counts its pictures for the price', () => {
    expect(jobMedia([ref(0), ref(1)], map)).toMatchObject({ referencePictures: 2, referenceVideos: 0 })
  })
})

describe('Motion Control inputs (ENG-834)', () => {
  const PERSON = { assetId: '12121212-1212-1212-1212-121212121212', role: 'start' as const }
  const MOVES = { assetId: '34343434-3434-3434-3434-343434343434', role: 'reference' as const }
  const PIC = { assetId: '56565656-5656-5656-5656-565656565656', role: 'reference' as const }

  it('needs one picture of the person and one video before Generate, but not before Enhance', () => {
    const error = 'Add a picture of the person and a video of the movement.'
    expect(missingInputs(KLING_30_MOTION, [])).toBe(error)
    expect(missingInputs(KLING_30_MOTION, [PERSON])).toBe(error)
    expect(missingInputs(KLING_30_MOTION, [MOVES])).toBe(error)
    expect(missingInputs(KLING_30_MOTION, [PERSON, MOVES])).toBeNull()
    expect(missingInputs(KLING_30, [])).toBeNull()
    // Enhance can write the look and the place from words alone.
    expect(parseStudioInputs([], KLING_30_MOTION).error).toBeNull()
    // One video, said plainly (never "0 pictures and 1 video clip").
    const second = { assetId: '78787878-7878-7878-7878-787878787878', role: 'reference' as const }
    expect(parseStudioInputs([PERSON, MOVES, second], KLING_30_MOTION).error).toBe('Kling Motion Control takes up to 1 video clip.')
  })

  it('takes a 3–30 s video and no reference pictures', () => {
    const video = (s: number): InputAsset => ({ kind: 'video', durationSeconds: s })
    const picture: InputAsset = { kind: 'image', durationSeconds: null }
    const map = (s: number) => new Map([[PERSON.assetId, picture], [MOVES.assetId, video(s)], [PIC.assetId, picture]])
    expect(checkInputAssets([PERSON, MOVES], KLING_30_MOTION, map(5))).toBeNull()
    expect(checkInputAssets([PERSON, MOVES], KLING_30_MOTION, map(2))).toBe('That video clip is 2.0 s. Kling Motion Control takes a clip of 3–30 s.')
    expect(checkInputAssets([PERSON, MOVES], KLING_30_MOTION, map(31))).toMatch(/31\.0 s\. Kling Motion Control takes a clip of 3–30 s/)
    expect(checkInputAssets([PERSON, PIC], KLING_30_MOTION, map(5))).toBe('Kling Motion Control does not take reference pictures.')
  })
})

describe('Grok picture names (tags are sent, names are shown)', () => {
  const sent = 'Keep the wireless earbuds from <IMAGE_0> (white earbuds) exactly the same, on the desk in <IMAGE_1>.'
  const shown = 'Keep the wireless earbuds from Picture 1 (white earbuds) exactly the same, on the desk in Picture 2.'

  it('shows each Grok tag as the name its chip shows', () => {
    expect(promptForPeople(sent, GROK_IMAGINE_20)).toBe(shown)
  })

  it('sends each name back as its tag, so the round trip loses nothing', () => {
    expect(promptForModel(shown, GROK_IMAGINE_20, 2)).toBe(sent)
    expect(promptForModel(promptForPeople(sent, GROK_IMAGINE_20), GROK_IMAGINE_20, 2)).toBe(sent)
    // Typed by hand, in any case, a name still reaches its picture.
    expect(promptForModel('the logo from picture 2 on the shirt', GROK_IMAGINE_20, 2)).toBe('the logo from <IMAGE_1> on the shirt')
  })

  it('leaves text with no tags or names unchanged', () => {
    expect(promptForPeople('a red kite over the dunes', GROK_IMAGINE_20)).toBe('a red kite over the dunes')
    expect(promptForModel('a red kite over the dunes', GROK_IMAGINE_20, 2)).toBe('a red kite over the dunes')
  })

  it('keeps words that name no attached picture, and other models’ text, as written', () => {
    expect(promptForModel('picture 3 of a sunset', GROK_IMAGINE_20, 2)).toBe('picture 3 of a sunset')
    expect(promptForModel('picture 1 of a sunset', GROK_IMAGINE_20, 0)).toBe('picture 1 of a sunset')
    expect(promptForModel('the dress in Picture 1', KLING_30, 1)).toBe('the dress in Picture 1')
    expect(promptForPeople('she wears @Image 1', SEEDANCE_25)).toBe('she wears @Image 1')
  })
})
