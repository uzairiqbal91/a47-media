import { describe, expect, it, vi } from 'vitest'
import {
  asksForNoOnScreenText,
  briefFromInstruction,
  instructionBriefSystemPrompt,
  instructionBriefUserPrompt,
  isWriterDirection,
  INSTRUCTION_AVOID_MAX,
  INSTRUCTION_SHOTS_MAX,
} from '@/lib/ads/brief-from-instruction'

const SLOW_GREEN = 'Instagram only. One 15 second Reel for Slow Green matcha. One shot per step: sift, pour, whisk. '
  + 'End on the finished bowl. Hands only, no faces. No health, energy, or detox claims. '
  + 'No quantities, temperatures, grade, or a named farm. No prices, no shop link. '
  + 'Write the Instagram caption and save it on the piece: Three steps, one bowl. #matcha #slowgreen '
  + 'End with: Save it or send it to someone.'

const REPLY = JSON.stringify({
  person: 'Hands only',
  setting: 'A kitchen counter',
  music: 'Soft acoustic guitar, slow tempo',
  shots: ['Sift the matcha', 'Pour the water', 'Whisk', 'The finished bowl'],
  avoid: ['faces', 'health claims', 'energy claims', 'detox claims', 'quantities', 'temperatures', 'grade', 'a named farm', 'prices', 'shop link'],
  send: 'Save it or send it to someone.',
  caption: 'Three steps, one bowl. #matcha #slowgreen',
})

describe('ENG-2158 briefFromInstruction', () => {
  it('reads a Slow Green instruction into brief fields from one model reply', async () => {
    const call = vi.fn(async () => `Here you go:\n\`\`\`json\n${REPLY}\n\`\`\`\nDone.`)
    const result = await briefFromInstruction(SLOW_GREEN, { mode: 'reel', call })
    expect(call).toHaveBeenCalledOnce()
    expect(result).toEqual({
      ok: true,
      brief: {
        person: 'Hands only',
        setting: 'A kitchen counter',
        music: 'Soft acoustic guitar, slow tempo',
        shots: ['Sift the matcha', 'Pour the water', 'Whisk', 'The finished bowl'],
        avoid: ['faces', 'health claims', 'energy claims', 'detox claims', 'quantities', 'temperatures', 'grade', 'a named farm', 'prices', 'shop link'],
        send: 'Save it or send it to someone.',
      },
    })
  })

  it('never carries caption text, a hashtag, or a send line the operator did not write', async () => {
    const call = async () => JSON.stringify({
      person: 'Hands only',
      shots: ['Sift the matcha', 'Caption: Three steps, one bowl', 'Whisk #matcha'],
      avoid: ['prices', '#slowgreen'],
      setting: 'Write the Instagram caption here',
      send: 'Tag a friend who needs this.',
      caption: 'Three steps, one bowl. #matcha',
    })
    const result = await briefFromInstruction(SLOW_GREEN, { mode: 'reel', call })
    expect(result).toEqual({ ok: true, brief: { person: 'Hands only', shots: ['Sift the matcha'], avoid: ['prices'] } })
    expect(JSON.stringify(result)).not.toMatch(/#|caption|Three steps/i)
  })

  it('caps every field: lengths, six shots and twelve never items', async () => {
    const long = 'x'.repeat(500)
    const call = async () => JSON.stringify({
      person: long,
      music: long,
      shots: Array.from({ length: 10 }, (_, index) => `Shot ${index + 1} ${long}`),
      avoid: Array.from({ length: 20 }, (_, index) => `thing ${index + 1}`),
      promise: 'What you get',
    })
    const result = await briefFromInstruction(SLOW_GREEN, { mode: 'reel', call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.brief.person?.length).toBeLessThanOrEqual(120)
    expect(result.brief.music?.length).toBeLessThanOrEqual(120)
    expect(result.brief.shots).toHaveLength(INSTRUCTION_SHOTS_MAX)
    expect(result.brief.shots?.every((shot) => shot.length <= 80)).toBe(true)
    expect(result.brief.avoid).toHaveLength(INSTRUCTION_AVOID_MAX)
    expect(result.brief.promise).toBe('What you get')
  })

  it('drops a field of the wrong type and keeps the rest; an ad gets no promise', async () => {
    const call = async () => JSON.stringify({ person: 42, setting: 'A florist bench', shots: 'not a list', promise: 'Stay for it' })
    await expect(briefFromInstruction('Florist bench. Stay for it.', { mode: 'ad', call })).resolves.toEqual({
      ok: true,
      brief: { setting: 'A florist bench' },
    })
  })

  it('fails open on invalid JSON, a thrown call, a timeout, or no instruction', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(briefFromInstruction(SLOW_GREEN, { call: async () => 'not json at all' })).resolves.toEqual({ ok: false, reason: 'no_json' })
    await expect(briefFromInstruction(SLOW_GREEN, { call: async () => '{"person": "Hands only",' })).resolves.toEqual({ ok: false, reason: 'no_json' })
    await expect(briefFromInstruction(SLOW_GREEN, { call: async () => '[1, 2]' })).resolves.toMatchObject({ ok: false })
    await expect(briefFromInstruction(SLOW_GREEN, { call: async () => { throw new Error('OpenRouter 502') } })).resolves.toEqual({ ok: false, reason: 'call_failed' })
    const hangs = () => new Promise<string>(() => {})
    await expect(briefFromInstruction(SLOW_GREEN, { call: hangs, timeoutMs: 5 })).resolves.toEqual({ ok: false, reason: 'timeout' })
    const never = vi.fn(async () => REPLY)
    await expect(briefFromInstruction('   ', { call: never })).resolves.toEqual({ ok: false, reason: 'no_instruction' })
    expect(never).not.toHaveBeenCalled()
    quiet.mockRestore()
  })

  it('tells the model to copy the operator, invent nothing, keep captions to the caption key, and leave channels out', () => {
    const system = instructionBriefSystemPrompt()
    expect(system).toContain('Copy the operator\'s words. Invent nothing. Leave a field out when the instruction does not say it.')
    expect(system).toMatch(/Ignore where or when it is posted/)
    expect(system).toMatch(/Only the caption key carries anything about the post caption/)
    expect(system).toMatch(/Leave caption out when the instruction asks for no caption/)
    expect(system).toMatch(/Never an artist or a song/)
    expect(instructionBriefUserPrompt(SLOW_GREEN, 'reel')).toContain('organic Reel')
    expect(instructionBriefUserPrompt(SLOW_GREEN, 'reel')).toContain(SLOW_GREEN)
  })
})

describe('ENG-2342 a place named in a shot is the setting', () => {
  // Low Light, 24 Nov (Reel 3242147d): the model put the room only in the third shot, so the style's backdrop won.
  const LOW_LIGHT = 'Instagram only. One 15 second Reel for Low Light Candle Co, the Last Light candle. Open on the light moving '
    + 'across a mineral surface. Show the wick. Finish on the full ceramic vessel in the room. No faces. Hands only. '
    + 'Write softly, as if the room is already quiet.'
  const settingOf = async (reply: object, instruction = LOW_LIGHT, mode: 'reel' | 'ad' = 'reel') => {
    const result = await briefFromInstruction(instruction, { mode, call: async () => JSON.stringify(reply) })
    if (!result.ok) throw new Error(result.reason)
    return result.brief.setting
  }
  const shots = ['Light moving across a mineral surface', 'Show the wick', 'Full ceramic vessel in the room']

  it('takes the room from the shot when the reply leaves setting out, for a Reel and an ad', async () => {
    expect(await settingOf({ shots })).toBe('in the room')
    expect(await settingOf({ shots }, LOW_LIGHT, 'ad')).toBe('in the room')
    expect(await settingOf({ shots: ['A bar by the bathroom sink', 'Hands lather it'] })).toBe('by the bathroom sink')
    expect(await settingOf({ shots: ['Open on the flame', 'The candle on a porch table at dusk'] })).toBe('on a porch table at dusk')
    expect(await settingOf({ shots: ['Sole touching pavement', 'Pair under straight denim'] })).toBe('on pavement')
    expect(await settingOf({ shots: ['Across the park', 'It hangs in a café'] })).toBe('across the park, in a café')
  })

  it('keeps the reply\'s own setting, and puts the place before one that is only the light', async () => {
    expect(await settingOf({ setting: 'A bedside table', shots })).toBe('A bedside table')
    expect(await settingOf({ setting: 'Side light', shots })).toBe('in the room, Side light')
    expect(await settingOf({ setting: 'Side light', shots: ['One hem moving on a rail'] })).toBe('Side light')
  })

  it('leaves the setting out when no shot names a place', async () => {
    expect(await settingOf({ shots: ['Sift', 'Pour', 'Whisk', 'End on the finished bowl'] })).toBeUndefined()
    expect(await settingOf({ shots: ['An outfit builds piece by piece on a flat lay', 'The seam'] })).toBeUndefined()
    expect(await settingOf({ shots: ['The room spray beside the box', 'A tin in the room temperature water'] })).toBeUndefined()
    expect(await settingOf({ shots: ['Cards in the Garden Rose box'] })).toBeUndefined()
    expect(await settingOf({ shots: ['The mug in the kitchen'], avoid: ['a kitchen'] })).toBeUndefined()
    expect(await settingOf({ person: 'Hands only' })).toBeUndefined()
  })

  it('a place word that describes the product is not a place (review of #2744)', async () => {
    for (const shot of [
      'Folded on a beach towel', 'Slice with a hand on the kitchen knife', 'Coat draped on an office chair', 'Salsa poured on a street taco',
      'A cup by the garden hose', 'Hands on the beach bag', 'The bottle in the park picnic basket', 'Cards in the bathroom cabinet set',
    ]) {
      expect(await settingOf({ shots: [shot] }), shot).toBeUndefined()
    }
    expect(await settingOf({ shots: ['Full ceramic vessel in the room.'] })).toBe('in the room')
    expect(await settingOf({ shots: ['In the kitchen, hands pour'] })).toBe('in the kitchen')
    expect(await settingOf({ shots: ['The mug on the kitchen counter with steam'] })).toBe('on the kitchen counter')
    expect(await settingOf({ shots: ['Walk across the park and sit'] })).toBe('across the park')
    expect(await settingOf({ shots: ['Steps on pavement at dusk while it rains'] })).toBe('on pavement at dusk')
  })

  it('never takes the brand for the place', async () => {
    const stem = 'One 15 second Reel for Stem & Sunday, a weekly florist. A water drop on a petal, ending on the tag.'
    expect(await settingOf({ setting: 'Stem & Sunday', shots: ['A water drop on a petal'] }, stem)).toBeUndefined()
    expect(await settingOf({ setting: 'George Town', shots: ['A drop'] }, 'Reel for Nori Books. Filmed in George Town.')).toBe('George Town')
  })
})

const STEM_AND_SUNDAY = 'One 15 second Reel for Stem & Sunday. Hands only. A stem-by-stem build of the Sunday bunch. '
  + 'No prices, no delivery promises. Write the Instagram caption and save it on the piece: who it is for, the stems, '
  + 'one care line. End with: Save it or send it to someone.'

describe('ENG-2303 the instruction\'s caption request', () => {
  it('is read into caption, from the same one model call, with its ending in the operator\'s words', async () => {
    const call = vi.fn(async () => JSON.stringify({
      person: 'Hands only',
      caption: { rules: 'Who it is for, the stems, one care line.', ending: 'Save it or send it to someone.' },
    }))
    const result = await briefFromInstruction(STEM_AND_SUNDAY, { mode: 'reel', call })
    expect(call).toHaveBeenCalledOnce()
    expect(result).toEqual({
      ok: true,
      brief: {
        person: 'Hands only',
        caption: { rules: 'Who it is for, the stems, one care line.', ending: 'Save it or send it to someone.' },
      },
    })
  })

  it('keeps hashtags the operator asks for in the rules, drops an ending the operator did not write, and caps the rules', async () => {
    const tags = await briefFromInstruction(SLOW_GREEN, {
      mode: 'reel',
      call: async () => JSON.stringify({ caption: { rules: 'Three steps, one bowl. #matcha #slowgreen', ending: 'Tag a friend.' } }),
    })
    expect(tags).toEqual({ ok: true, brief: { caption: { rules: 'Three steps, one bowl. #matcha #slowgreen' } } })
    const long = await briefFromInstruction(SLOW_GREEN, {
      call: async () => JSON.stringify({ caption: { rules: 'x '.repeat(800) } }),
    })
    expect(long.ok && long.brief.caption?.rules.length).toBeLessThanOrEqual(600)
  })

  it('is left out when the instruction asks for none: null, missing, empty rules or the wrong shape', async () => {
    const plain = 'One 15 second Reel. Hands only.'
    for (const caption of [null, undefined, { rules: '' }, { ending: 'Save it.' }, 'Write a caption', 42]) {
      const result = await briefFromInstruction(plain, { mode: 'reel', call: async () => JSON.stringify({ person: 'Hands only', caption }) })
      expect(result).toEqual({ ok: true, brief: { person: 'Hands only' } })
    }
  })

  it('a model failure stays fail-open: no brief, no caption', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(briefFromInstruction(STEM_AND_SUNDAY, { call: async () => { throw new Error('OpenRouter 502') } }))
      .resolves.toEqual({ ok: false, reason: 'call_failed' })
    await expect(briefFromInstruction(STEM_AND_SUNDAY, { call: async () => 'no json' })).resolves.toEqual({ ok: false, reason: 'no_json' })
    quiet.mockRestore()
  })
})

describe('ENG-2341 a Reel\'s on-screen lines', () => {
  const CAMP = 'Organic Reel for the Everflask Trail Bottle. Only gloved hands. '
    + 'On-screen lines: open with "Pour it at camp." Then “A press-on lid that stops spills.” Then "Keep the cap on and it holds its temperature." '
    + 'Send line, word for word: "Save it or send it to someone."'
  const LINES = ['Pour it at camp.', 'A press-on lid that stops spills.', 'Keep the cap on and it holds its temperature.']
  const read = async (reply: unknown, instruction = CAMP, mode: 'reel' | 'ad' = 'reel') => {
    const result = await briefFromInstruction(instruction, { mode, call: async () => JSON.stringify(reply) })
    if (!result.ok) throw new Error(result.reason)
    return result.brief
  }

  it('keeps the operator\'s lines in order, word for word', async () => {
    expect(await read({ onScreen: LINES, send: 'Save it or send it to someone.' })).toEqual({ onScreen: LINES, send: 'Save it or send it to someone.' })
  })

  it('keeps the operator\'s capitals and punctuation, whatever the model does to them', async () => {
    expect((await read({ onScreen: ['Pour it at camp', 'iphone, then ipad'] }, 'On-screen lines: "pour it at camp..." then "iPhone, then iPad."')).onScreen)
      .toEqual(['pour it at camp...', 'iPhone, then iPad.'])
  })

  it('drops a line the operator did not quote, the send line, the caption\'s ending, a never item, a repeat, and one that is too long', async () => {
    const long = `${'A very long line '.repeat(9)}end.`
    const brief = await read({
      onScreen: ['Pour it anywhere.', 'camp', 'Save it or send it to someone.', 'Pour it at camp.', 'pour it at camp', 'A press-on lid that stops spills. Then Keep the cap on and it holds its temperature.'],
      send: 'Save it or send it to someone.',
    })
    expect(brief.onScreen).toEqual(['Pour it at camp.'])
    expect((await read({ onScreen: [long] }, `${CAMP} Then "${long}"`)).onScreen).toBeUndefined()
    expect((await read({ onScreen: ['Caption: pour it'] }, '"Caption: pour it"')).onScreen).toBeUndefined()
    expect((await read({ onScreen: ['Sift the matcha'] }, 'Shots: Sift the matcha, then whisk.')).onScreen).toBeUndefined()
    const caption = { rules: 'One line.', ending: 'See you Sunday.' }
    expect((await read({ onScreen: ['See you Sunday.'], caption }, 'Write the caption: one line. End it with "See you Sunday."')).onScreen).toBeUndefined()
  })

  it('never takes a quote from a sentence that forbids something', async () => {
    const instruction = 'Only hands. On-screen lines: open with "Pour it at camp."\nNever show or say: "unbreakable", "Shop now", or "Brewed slow, drunk fast". Don\'t write "Amazing." Then "Keep it cold."'
    const brief = await read({ onScreen: ['Shop now', 'Brewed slow, drunk fast', 'Amazing.', 'Pour it at camp.', 'Keep it cold.'] }, instruction)
    expect(brief.onScreen).toEqual(['Pour it at camp.', 'Keep it cold.'])
    for (const said of ['Do not open with "Wait for it."', 'Never start with "Wait for it."', 'Avoid hype like "Wait for it."', 'Never claim "Wait for it."', 'Never use the words "Wait for it."']) {
      expect((await read({ onScreen: ['Wait for it.'] }, said)).onScreen, said).toBeUndefined()
    }
  })

  it('keeps the lines of an operator who insists on them, in any quote style', async () => {
    const three = ['A bowl.', 'A whisk.', 'A cup.']
    for (const instruction of [
      'On-screen lines, word for word, do not change them: "A bowl." "A whisk." "A cup."',
      'On-screen lines, no capitals or emoji: "A bowl." "A whisk." "A cup."',
      'Only these lines and no others: "A bowl." "A whisk." "A cup."',
      'Calm, not loud: open with "A bowl." then "A whisk." then "A cup."',
      'On-screen lines (do not reword): "A bowl." "A whisk." "A cup."',
      'Hands only, no faces, open with "A bowl." Then "A whisk." Then "A cup."',
      'Never show prices, open with "A bowl." then "A whisk." then "A cup."',
      'No on-screen text other than "A bowl." then "A whisk." then "A cup."',
      'Put these on screen and do not add emoji: "A bowl." "A whisk." "A cup."',
      'On-screen lines (don\'t add punctuation): "A bowl." "A whisk." "A cup."',
      'Use these lines exactly, never use your own: "A bowl." "A whisk." "A cup."',
      'A 6" pour. On-screen lines: "A bowl." Then "A whisk." Then "A cup."',
      'On-screen lines: \'A bowl.\' Then \'A whisk.\' Then \'A cup.\'',
      'On-screen lines: ‘A bowl.’ Then ‘A whisk.’ Then ‘A cup.’',
    ]) expect((await read({ onScreen: three }, instruction)).onScreen, instruction).toEqual(three)
    expect((await read({ onScreen: ['wait...', 'slow-down', "You can't pick at it."] }, 'Lines: “wait…” then "slow—down" then \'You can\'t pick at it.\'')).onScreen)
      .toEqual(['wait…', 'slow—down', "You can't pick at it."])
  })

  it('an ad has no Reel lines', async () => {
    expect(await read({ onScreen: LINES }, CAMP, 'ad')).toEqual({})
  })

  it('reads "no on-screen text" by code, in the ways people write it', () => {
    for (const said of [
      'No on-screen text.', 'no on screen text', 'No text on screen; the words go in the caption.', 'Do not burn any captions on the video.',
      'Without any on-screen words.', 'No burned-in captions.', 'Do not use on-screen text.', 'Don’t use any on-screen text', 'Don\'t put any text on screen',
      'Never use on-screen text', 'Avoid on-screen text', 'On-screen text: none', 'No text overlays.', 'No overlay text', 'no text at all on screen',
      'no text or captions on screen', 'A text-free Reel.', 'No on-screen text at all.', 'Hands only, no on-screen text, no faces.', 'No on-screen text or captions',
      'No on-screen text and no voiceover.', 'No on-screen text or music.', 'No captions or on-screen text.', 'No people, voice or on-screen text.',
      'No on-screen text - let the visuals speak.', 'No on-screen text: the words go in the caption.', 'No on-screen text (clean look).', 'No on-screen text of any kind',
      'Do not write any text on screen', 'No text or captions in this Reel', 'No subtitles.', 'No on-screen\ntext.', 'A 15 second Reel with no on-screen text.',
      'No on-screen text. Send line: "Save it."', 'No on-screen text. Never show or say: "Shop now".', 'No on-screen text in this Reel.', 'Never show captions on the video',
    ]) expect(asksForNoOnScreenText(`Organic Reel. Hands only. ${said}`), said).toBe(true)
    for (const said of [
      '', 'No faces.', 'No prices. On-screen lines in lower case.', 'Never show readable text on jars or labels.', 'No hashtags in the caption.',
      'No emoji in on-screen text.', 'No more than three on-screen lines.', 'No on-screen text longer than six words.', 'No on-screen text on the first shot.',
      'No on-screen text saying the price.', 'No on-screen text mentioning prices.', 'No on-screen text like "Shop now".', 'No on-screen words such as hype.',
      'Do not use on-screen words like hype.', 'No on-screen text over the product.', 'No text on the video cover.', 'No text on the reel\'s first frame.',
      'No on-screen text other than the hook.', 'No on-screen text besides the hook line.', 'No on-screen text unless it is quoted.',
      'No on-screen captions, only the hook and the send line.', 'No on-screen text (only the hook).', 'Text-free packaging: never show a label.',
      'Open on a text-free frame, then the hook.', 'No title on screen, start mid-pour.', 'On-screen text: no prices.', 'First shot: no on-screen text. Then the hook line.', '0-2 s: no on-screen text; from 2 s show the hook.',
      'Shot 2 (no on-screen text): pour.', 'Opening shot, no on-screen text, then the hook.', 'Keep the last two seconds without on-screen text.',
      'Never leave a shot with no on-screen text.', 'No on-screen text, hook line only.', 'No on-screen text. Only the hook.', 'On-screen text: white.', 'No prices in the on-screen text.', 'On-screen lines: open with "Pour it at camp."',
    ]) expect(asksForNoOnScreenText(said), said).toBe(false)
    expect(asksForNoOnScreenText(undefined)).toBe(false)
  })
})

describe('ENG-2351 instruction directions are not viewer text', () => {
  const LEAK = 'Tiny characters on a desk at night. No human faces. Invent a fresh desk-world episode. '
    + 'End with a send line and a question.'
  const DIRECTION = 'End with a send line and a question.'

  it('drops a how-to sentence the model copies as send, caption ending, or on-screen text', async () => {
    const result = await briefFromInstruction(LEAK, {
      mode: 'reel',
      call: async () => JSON.stringify({
        person: 'No people at all',
        send: DIRECTION,
        onScreen: [DIRECTION, 'Reed finds the missing note'],
        caption: { rules: 'Write the Instagram caption.', ending: DIRECTION },
      }),
    })
    expect(result).toEqual({
      ok: true,
      brief: { person: 'No people at all', caption: { rules: 'Write the Instagram caption.' } },
    })
    expect(result.ok && result.brief.send).toBeUndefined()
    expect(result.ok && result.brief.caption?.ending).toBeUndefined()
    expect(result.ok && result.brief.onScreen).toBeUndefined()
    expect(JSON.stringify(result)).not.toContain(DIRECTION)
  })

  it('still keeps a send line and caption ending the operator actually gave', async () => {
    const result = await briefFromInstruction(STEM_AND_SUNDAY, {
      mode: 'reel',
      call: async () => JSON.stringify({
        send: 'Save it or send it to someone.',
        caption: { rules: 'Who it is for, the stems, one care line.', ending: 'Save it or send it to someone.' },
      }),
    })
    expect(result).toEqual({
      ok: true,
      brief: {
        send: 'Save it or send it to someone.',
        caption: { rules: 'Who it is for, the stems, one care line.', ending: 'Save it or send it to someone.' },
      },
    })
  })

  it('names writer directions in the system prompt', () => {
    expect(instructionBriefSystemPrompt()).toContain('End with a send line and a question.')
    expect(isWriterDirection(DIRECTION)).toBe(true)
    expect(isWriterDirection('Save it or send it to someone.')).toBe(false)
    expect(isWriterDirection('End with: Save it or send it to someone.')).toBe(false)
  })
})
