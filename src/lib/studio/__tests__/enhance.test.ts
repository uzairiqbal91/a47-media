/**
 * ENG-829 — "Enhance my prompt" sees the pictures, knows every setting, and says what it understood.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const openrouter = vi.hoisted(() => ({ callOpenRouterVisionWithFinishReason: vi.fn() }))
vi.mock('@/lib/ai/openrouter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouterVisionWithFinishReason: openrouter.callOpenRouterVisionWithFinishReason,
}))

import { buildEnhanceSystemPrompt, enhancePrompt, fitToLimit, pictureLabels, plainAnswerText, settingsGuidance } from '../enhance'
import {
  GROK_IMAGINE_20,
  KLING_30,
  SEEDANCE_25,
  GROK_VIDEO_15,
  defaultOptions,
  KLING_30_MOTION,
} from '../models'

describe('buildEnhanceSystemPrompt', () => {
  it('turns the Seedance chat guide into a one-shot rewrite and asks for JSON last', () => {
    const system = buildEnhanceSystemPrompt(SEEDANCE_25, { aspect_ratio: '9:16', duration: 8, generate_audio: true }, [])
    expect(system).toContain('NOT an interactive chat')
    expect(system).toContain('SEEDANCE 2.5 OVERRIDE')
    expect(system).toContain('never ask questions')
    // The last word on output is Studio's JSON, over the wrapper's "return ONLY the prompt text".
    const tail = system.slice(system.lastIndexOf('## OUTPUT FORMAT'))
    expect(tail).toContain('{"prompt": string, "note": string}')
    expect(system.indexOf('## OUTPUT FORMAT')).toBeGreaterThan(system.indexOf('CRITICAL OVERRIDE'))
  })

  it('forbids writing settings or resolution words into the prompt', () => {
    const system = buildEnhanceSystemPrompt(SEEDANCE_25, { aspect_ratio: '16:9', duration: 5 }, [])
    expect(system).toMatch(/no resolutions or quality words like "4K"/)
  })

  it('keeps every camera move the person asked for, in order, and says when asked-for cuts became moves', () => {
    // Measured on Andre's Cima prompt ("shift between fast zoom ins and slow close up pans"):
    // the fast zoom survived 3 of 5 Kling rewrites without these rules.
    for (const model of [KLING_30, SEEDANCE_25]) {
      const system = buildEnhanceSystemPrompt(model, { duration: 5 }, [])
      expect(system).toContain('each camera move at the speed they asked for')
      expect(system).toContain('make each shot they asked for a move inside the take, and say so in the note')
      // Inside the rules, after the settings rule it defers to, before the answer format.
      expect(system.indexOf('each camera move')).toBeGreaterThan(system.indexOf('Settings are chosen in the interface'))
      expect(system.indexOf('each camera move')).toBeLessThan(system.indexOf('## OUTPUT FORMAT'))
    }
    // A still picture has no camera moves to keep.
    expect(buildEnhanceSystemPrompt(GROK_IMAGINE_20, { aspect_ratio: '1:1' }, [])).not.toContain('camera move')
  })

  it('tells Kling’s writer what a reference video is for, and does not call it a picture (ENG-833)', () => {
    const video = buildEnhanceSystemPrompt(KLING_30, { duration: 5, sound: 'on' }, [{ role: 'reference', kind: 'video', durationSeconds: 6, url: 'frame' }])
    expect(video).toContain('A reference VIDEO is attached (you see its first frame; the model sees all of it)')
    expect(video).toContain('Based on the reference video, generate the next shot')
    expect(video).not.toContain('Reference pictures are attached')
    const withPicture = buildEnhanceSystemPrompt(KLING_30, { duration: 5 }, [
      { role: 'reference', kind: 'video', durationSeconds: 6, url: '' },
      { role: 'reference', kind: 'image', url: 'p' },
    ])
    expect(withPicture).toContain('it is not shown to you: work from the idea')
    expect(withPicture).toContain('Reference pictures are attached')
  })

  it('tells the writer what each attached picture is for', () => {
    const withFrames = buildEnhanceSystemPrompt(SEEDANCE_25, {}, [
      { role: 'start', url: 'https://x/s.png' },
      { role: 'end', url: 'https://x/e.png' },
    ])
    expect(withFrames).toContain('describe how the scene moves from the first to the last')

    const edit = buildEnhanceSystemPrompt(GROK_IMAGINE_20, { aspect_ratio: '1:1' }, [{ role: 'reference', url: 'https://x/r.png' }])
    expect(edit).toContain('this is an EDIT')
    expect(edit).toContain('name what must stay exactly as it is')
  })
})

describe('settingsGuidance', () => {
  it('turns the shape into framing', () => {
    expect(settingsGuidance(GROK_IMAGINE_20, { aspect_ratio: '9:16' })[0]).toMatch(/tall .*compose vertically/)
    expect(settingsGuidance(GROK_IMAGINE_20, { aspect_ratio: 'auto' })[0]).toMatch(/follows the first picture/)
  })

  it('writes no new sound for Kling beside a reference video, whatever the sound setting (ENG-833)', () => {
    const lines = settingsGuidance(KLING_30, { sound: 'on', duration: 5 }, [{ role: 'reference', kind: 'video' }]).join(' ')
    expect(lines).toMatch(/Sound: no new sound\. Beside a reference video the model makes none \(the clip’s own sound is kept or removed by the Sound setting\)\. Write no dialogue/)
    expect(lines).not.toMatch(/Sound: ON/)
  })

  it('forbids dialogue when sound is off, for both ways a model spells it', () => {
    expect(settingsGuidance(KLING_30, { sound: 'off', duration: 5 }).join(' ')).toMatch(/Sound: OFF\. Write no dialogue/)
    expect(settingsGuidance(SEEDANCE_25, { generate_audio: false, duration: 5 }).join(' ')).toMatch(/Sound: OFF/)
    expect(settingsGuidance(SEEDANCE_25, { generate_audio: true, duration: 5 }).join(' ')).toMatch(/Sound: ON/)
  })

  it('paces the writing to the length, per model', () => {
    expect(settingsGuidance(SEEDANCE_25, { duration: 4 }).join(' ')).toMatch(/one continuous action, no cuts/)
    expect(settingsGuidance(SEEDANCE_25, { duration: 20 }).join(' ')).toMatch(/whole-second slots/)
    expect(settingsGuidance(KLING_30, { duration: 12 }).join(' ')).toMatch(/one continuous take; place beats with time cues/)
  })

  it('never writes for a shape the model will not get: a start picture sets the shape', () => {
    const start = [{ role: 'start' as const }]
    expect(settingsGuidance(SEEDANCE_25, { aspect_ratio: '9:16', duration: 5 }, start)[0]).toMatch(/takes the start picture’s own shape/)
    expect(settingsGuidance(KLING_30, { aspect_ratio: '9:16', duration: 5 }, start).join(' ')).not.toMatch(/tall/)
    // Kling's reference mode does send the chosen shape.
    expect(settingsGuidance(KLING_30, { aspect_ratio: '9:16', duration: 5 }, [{ role: 'reference' }])[0]).toMatch(/tall/)
  })

  it('says nothing about length or sound for a picture', () => {
    expect(settingsGuidance(GROK_IMAGINE_20, { aspect_ratio: '1:1', resolution: '2k' })).toHaveLength(1)
  })
})

describe('pictureLabels', () => {
  it('names Seedance references @Image, @Video and @Audio, numbered within each kind (ENG-831)', () => {
    const inputs = [
      { role: 'reference' as const, kind: 'image' as const, url: 'a' },
      { role: 'reference' as const, kind: 'video' as const, durationSeconds: 6.2, url: 'frame' },
      { role: 'reference' as const, kind: 'audio' as const, durationSeconds: 12, url: '' },
      { role: 'reference' as const, kind: 'image' as const, url: 'b' },
    ]
    const labels = pictureLabels(SEEDANCE_25, inputs)
    expect(labels[0]).toBe('@Image 1 — REFERENCE PICTURE:')
    expect(labels[1]).toBe('@Video 1 — REFERENCE VIDEO, the first frame of a 6 s clip:')
    expect(labels[2]).toBe('@Audio 1: a 12 s sound clip')
    expect(labels[3]).toBe('@Image 2 — REFERENCE PICTURE:')

    const system = buildEnhanceSystemPrompt(SEEDANCE_25, { duration: 5 }, inputs)
    expect(system).toContain('@Image 1, @Video 1, @Audio 1')
    expect(system).toContain('Also attached, but not shown to you: @Audio 1: a 12 s sound clip')
    // The note names references as the composer's chips do.
    expect(system).toContain('Name references as they are labelled (@Image 1, @Video 1, @Audio 1)')
  })

  it('writes an edit or extension of @Video 1 in the words Seedance needs (ENG-832)', () => {
    const edit = [{ role: 'edit' as const, kind: 'video' as const, durationSeconds: 6, url: 'frame' }]
    expect(pictureLabels(SEEDANCE_25, edit)).toEqual(['@Video 1 — THE VIDEO TO EDIT, its first frame (a 6 s clip):'])
    const editSystem = buildEnhanceSystemPrompt(SEEDANCE_25, { aspect_ratio: '16:9', duration: 5 }, edit)
    expect(editSystem).toContain('This EDITS @Video 1')
    expect(editSystem).toContain('replace, add, remove')
    // The video keeps its shape and length: those settings are not handed to the writer.
    expect(editSystem).not.toMatch(/Shape: wide/)
    const extend = buildEnhanceSystemPrompt(SEEDANCE_25, { duration: 8 }, [{ role: 'extend', kind: 'video', durationSeconds: 6, url: 'frame' }])
    expect(extend).toContain('Begin with "Extend @Video 1"')
    // A video without its frame is not claimed as shown.
    const frameless = buildEnhanceSystemPrompt(SEEDANCE_25, { duration: 8 }, [{ role: 'extend', kind: 'video', durationSeconds: 6, url: '' }])
    expect(frameless).toContain('This EXTENDS @Video 1 (it is not shown to you: work from the idea)')
  })

  it('names a video clip without a frame in words, so the rewrite still addresses it', () => {
    const inputs = [{ role: 'reference' as const, kind: 'video' as const, durationSeconds: 4, url: '' }]
    expect(pictureLabels(SEEDANCE_25, inputs)).toEqual(['@Video 1: a 4 s video clip'])
    expect(buildEnhanceSystemPrompt(SEEDANCE_25, { duration: 5 }, inputs)).toContain('Also attached, but not shown to you: @Video 1: a 4 s video clip')
  })

  it('names Grok references <IMAGE_n> from 0, in the order they are sent', () => {
    const labels = pictureLabels(GROK_IMAGINE_20, [
      { role: 'reference', url: 'a' },
      { role: 'reference', url: 'b' },
    ])
    expect(labels[0]).toContain('<IMAGE_0>')
    expect(labels[1]).toContain('<IMAGE_1>')
  })

  it('says which site a link picture came from and what the page said about it', () => {
    const labels = pictureLabels(GROK_IMAGINE_20, [
      { role: 'reference', url: 'a' },
      { role: 'reference', url: 'b', link: { site: 'amazon.com', title: 'Linen Midi Dress', details: ['Colour: Beige'] } },
    ])
    expect(labels[1]).toBe('Picture 2 — REFERENCE 2 — refer to it as <IMAGE_1> plus a plain description — the item from the amazon.com link ("Linen Midi Dress"; Colour: Beige):')
    const system = buildEnhanceSystemPrompt(GROK_IMAGINE_20, {}, [{ role: 'reference', url: 'b', link: { site: 'amazon.com', title: null, details: [] } }])
    expect(system).toContain('Never put a web address in the prompt')
  })

  it('labels frames by their job and numbers Kling references in words', () => {
    expect(pictureLabels(SEEDANCE_25, [{ role: 'start', url: 'a' }, { role: 'end', url: 'b' }])).toEqual([
      'Picture 1 — START FRAME (the video opens on exactly this):',
      'Picture 2 — END FRAME (the video ends on exactly this):',
    ])
    expect(pictureLabels(KLING_30, [{ role: 'reference', url: 'a' }])[0]).toContain('"the first reference picture"')
  })

  it('names a Kling reference video in words, and numbers pictures among pictures (ENG-833)', () => {
    const labels = pictureLabels(KLING_30, [
      { role: 'reference', kind: 'video', durationSeconds: 6, url: 'frame' },
      { role: 'reference', kind: 'image', url: 'p' },
    ])
    expect(labels[0]).toBe('THE REFERENCE VIDEO — the first frame of a 6 s clip; call it "the reference video", not a picture:')
    // The first picture is picture 1, with the clip before it or not.
    expect(labels[1]).toMatch(/^Picture 1 — REFERENCE 1/)
    expect(labels[1]).toContain('"the first reference picture"')
  })
})

describe('plainAnswerText', () => {
  it('takes marks off picture tags, paired or not, quotes other code spans, and drops stray marks and bold', () => {
    expect(plainAnswerText('the woman in `<IMAGE_0>` and `@Image 2`')).toBe('the woman in <IMAGE_0> and @Image 2')
    expect(plainAnswerText('The woman in `<IMAGE_0> wears the jacket from `<IMAGE_2>` in purple.')).toBe('The woman in <IMAGE_0> wears the jacket from <IMAGE_2> in purple.')
    expect(plainAnswerText('`the dress in <IMAGE_1>` on a chair')).toBe('the dress in <IMAGE_1> on a chair')
    expect(plainAnswerText('a neon sign reading `OPEN 24/7` above the door')).toBe('a neon sign reading "OPEN 24/7" above the door')
    expect(plainAnswerText('**Subject:** the bottle from <IMAGE_1>')).toBe('Subject: the bottle from <IMAGE_1>')
  })
})

describe('fitToLimit', () => {
  it('cuts an over-long prompt at a sentence end, never mid-word', () => {
    const text = 'A red kite rises over the dunes. The camera follows it slowly upward. Wind hisses across the sand.'
    expect(fitToLimit(text, 80)).toBe('A red kite rises over the dunes. The camera follows it slowly upward.')
    expect(fitToLimit('short', 80)).toBe('short')
    expect(fitToLimit('onelongword anotherlongword', 15)).toBe('onelongword')
  })

  it('keeps a sentence that ends exactly at the limit', () => {
    expect(fitToLimit('One two three. Four five six.', 14)).toBe('One two three.')
  })

  it('never leaves half a picture tag behind when it has to cut at a word', () => {
    expect(fitToLimit('the woman from <IMAGE_0> wearing the dress from <IMAGE_1> in a courtyard', 52)).toBe('the woman from <IMAGE_0> wearing the dress from')
    expect(fitToLimit('the apple spins on the counter next to @Image 2 slowly', 45)).toBe('the apple spins on the counter next to')
    expect(fitToLimit('the apple spins beside @Image 2 (the red apple on the left)', 36)).toBe('the apple spins beside')
  })
})

describe('enhancePrompt', () => {
  beforeEach(() => openrouter.callOpenRouterVisionWithFinishReason.mockReset())

  it('shows the model each picture with its label and returns the prompt and note', async () => {
    openrouter.callOpenRouterVisionWithFinishReason.mockResolvedValue({
      content: JSON.stringify({ prompt: 'Keep the dress in <IMAGE_0> exactly; change only its colour to deep purple.', note: 'Dress = picture 1, now purple.' }),
      finishReason: 'stop',
      model: null,
      usage: null,
    })

    const out = await enhancePrompt({
      model: GROK_IMAGINE_20,
      prompt: 'this dress but purple',
      options: { aspect_ratio: '3:4', resolution: '1k' },
      inputs: [{ role: 'reference', url: 'https://signed/dress.png' }],
    })

    expect(out).toEqual({ prompt: 'Keep the dress in <IMAGE_0> exactly; change only its colour to deep purple.', note: 'Dress = picture 1, now purple.' })
    const [, images, userText, options] = openrouter.callOpenRouterVisionWithFinishReason.mock.calls[0]
    expect(images).toEqual([{ url: 'https://signed/dress.png', label: expect.stringContaining('<IMAGE_0>') }])
    expect(userText).toContain('this dress but purple')
    expect(options).toMatchObject({ responseFormat: { type: 'json_object' }, tag: 'studio.enhance-prompt' })
  })

  it('refuses a rewrite that was cut off, rather than hand back half a prompt', async () => {
    openrouter.callOpenRouterVisionWithFinishReason.mockResolvedValue({ content: '{"prompt": "A red kite', finishReason: 'length', model: null, usage: null })
    await expect(enhancePrompt({ model: KLING_30, prompt: 'a kite', options: {}, inputs: [] })).rejects.toThrow(/ran out of room/)
  })

  it('keeps a good prompt when the note comes back null', async () => {
    openrouter.callOpenRouterVisionWithFinishReason.mockResolvedValue({ content: '{"prompt": "A red kite rises over the dunes.", "note": null}', finishReason: 'stop', model: null, usage: null })
    expect(await enhancePrompt({ model: KLING_30, prompt: 'a kite', options: {}, inputs: [] })).toEqual({ prompt: 'A red kite rises over the dunes.', note: '' })
  })

  it('reads an answer the model wrapped in a one-item list, and cleans the note too', async () => {
    // Seen on staging with two uploads and an Amazon link picture (the list: 1 run in 4).
    openrouter.callOpenRouterVisionWithFinishReason.mockResolvedValue({
      content: '[{"prompt": "The woman in `<IMAGE_0>` wears the jacket from `<IMAGE_2>` in purple.", "note": "Jacket = `picture 3`."}]',
      finishReason: 'stop',
      model: null,
      usage: null,
    })
    expect(await enhancePrompt({ model: GROK_IMAGINE_20, prompt: 'a jacket', options: {}, inputs: [] })).toEqual({
      prompt: 'The woman in <IMAGE_0> wears the jacket from <IMAGE_2> in purple.',
      note: 'Jacket = "picture 3".',
    })
  })

  it.each([
    ['a list of two answers', '[{"prompt": "A red kite."}, {"prompt": "A blue kite."}]'],
    ['a prompt that is only code marks', '{"prompt": "`   `"}'],
  ])('still refuses %s', async (_label, content) => {
    openrouter.callOpenRouterVisionWithFinishReason.mockResolvedValue({ content, finishReason: 'stop', model: null, usage: null })
    await expect(enhancePrompt({ model: KLING_30, prompt: 'a kite', options: {}, inputs: [] })).rejects.toThrow(/shape Studio could not read/)
  })

  it('refuses an answer with no prompt in it', async () => {
    openrouter.callOpenRouterVisionWithFinishReason.mockResolvedValue({ content: '{"note": "hi"}', finishReason: 'stop', model: null, usage: null })
    await expect(enhancePrompt({ model: KLING_30, prompt: 'a kite', options: {}, inputs: [] })).rejects.toThrow(/could not read/)
  })
})

describe('Grok Imagine Video Enhance (ENG-834)', () => {
  it('names its pictures in words, never tags', () => {
    const inputs = [
      { role: 'reference' as const, kind: 'image' as const, url: 'p' },
      { role: 'reference' as const, kind: 'image' as const, url: 'q' },
    ]
    const labels = pictureLabels(GROK_VIDEO_15, inputs)
    expect(labels[0]).toContain('"the first reference picture"')
    expect(labels[1]).toContain('"the second reference picture"')
    const system = buildEnhanceSystemPrompt(GROK_VIDEO_15, defaultOptions(GROK_VIDEO_15), inputs)
    expect(system).toContain('Reference pictures are attached')
    // Words, not tags: no tag form is confirmed for Grok video.
    expect(labels.join(' ')).not.toMatch(/<IMAGE_\d>|@Image/)
  })

  it('writes for the start picture’s own shape', () => {
    expect(settingsGuidance(GROK_VIDEO_15, { aspect_ratio: '9:16', duration: 5 }, [{ role: 'start' }])[0]).toMatch(/takes the start picture’s own shape/)
  })
})

describe('Motion Control Enhance (ENG-834)', () => {
  const inputs = [
    { role: 'start' as const, kind: 'image' as const, url: 'p' },
    { role: 'reference' as const, kind: 'video' as const, durationSeconds: 5, url: 'frame' },
  ]

  it('names the person and the motion video, not a start frame or an O3 reference', () => {
    const labels = pictureLabels(KLING_30_MOTION, inputs)
    expect(labels[0]).toBe('Picture 1 — THE PERSON (they take on every move of the motion video):')
    expect(labels[1]).toBe('THE MOTION VIDEO — its first frame (a 5 s clip); the person copies its movement:')
  })

  it('writes wardrobe and scene only, with camera words only facing like the picture', () => {
    const system = buildEnhanceSystemPrompt(KLING_30_MOTION, defaultOptions(KLING_30_MOTION), inputs)
    expect(system).toContain('Kling Motion Control')
    expect(system).toContain('Never describe the movement')
    expect(system).toContain('The camera follows the motion video: write no camera words.')
    expect(system).toContain('The motion video’s own sound is kept')
    // Not the rules for other video models.
    expect(system).not.toContain('Based on the reference video')
    expect(system).not.toContain('A start frame is attached')
    expect(system).not.toContain('Several camera moves run one after another')
    const facing = buildEnhanceSystemPrompt(KLING_30_MOTION, { ...defaultOptions(KLING_30_MOTION), character_orientation: 'image', keep_original_sound: 'no' }, inputs)
    expect(facing).toContain('simple camera words (zoom in or out, camera up or down, still) are allowed')
    expect(facing).toContain('The video is silent')
  })
})
