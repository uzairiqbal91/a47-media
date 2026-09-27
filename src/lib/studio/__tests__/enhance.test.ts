/**
 * ENG-829 — "Enhance my prompt" sees the pictures, knows every setting, and says what it understood.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const openrouter = vi.hoisted(() => ({ callOpenRouterVisionWithFinishReason: vi.fn() }))
vi.mock('@/lib/ai/openrouter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouterVisionWithFinishReason: openrouter.callOpenRouterVisionWithFinishReason,
}))

import { buildEnhanceSystemPrompt, enhancePrompt, fitToLimit, pictureLabels, plainAnswerText, settingsGuidance, withoutSettingWords } from '../enhance'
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

  it('takes the shape and length out of the prompt the writer returns, before the length cut (ENG-838)', async () => {
    openrouter.callOpenRouterVisionWithFinishReason.mockResolvedValue({
      content: JSON.stringify({ prompt: 'A continuous 5-second take in a wide 16:9 frame: a red kite rises over the dunes.', note: 'Wide, 5 s.' }),
      finishReason: 'stop',
      model: null,
      usage: null,
    })
    const out = await enhancePrompt({ model: KLING_30, prompt: 'a kite', options: { duration: 5, aspect_ratio: '16:9' }, inputs: [] })
    // The note may name the settings: it is for the person, not the model.
    expect(out).toEqual({ prompt: 'A continuous take in a wide frame: a red kite rises over the dunes.', note: 'Wide, 5 s.' })
  })

  it('cuts the length the writer was told: beside a Kling clip that is 10 s, whatever the slider says', async () => {
    openrouter.callOpenRouterVisionWithFinishReason.mockResolvedValue({
      content: JSON.stringify({ prompt: 'Based on the reference video, a 10-second continuous take: the kite climbs.', note: '' }),
      finishReason: 'stop',
      model: null,
      usage: null,
    })
    const out = await enhancePrompt({
      model: KLING_30,
      prompt: 'the next shot',
      options: { duration: 15, aspect_ratio: '16:9', sound: 'on' },
      inputs: [{ role: 'reference', kind: 'video', durationSeconds: 5, url: '' }],
    })
    expect(out.prompt).toBe('Based on the reference video, a continuous take: the kite climbs.')
  })

  it('refuses a rewrite that was nothing but settings', async () => {
    openrouter.callOpenRouterVisionWithFinishReason.mockResolvedValue({ content: '{"prompt": "Framed in 16:9 format.", "note": ""}', finishReason: 'stop', model: null, usage: null })
    await expect(enhancePrompt({ model: KLING_30, prompt: 'a kite', options: { duration: 5, aspect_ratio: '16:9' }, inputs: [] })).rejects.toThrow(/could not read/)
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

describe('withoutSettingWords (ENG-838)', () => {
  const told = { shape: '16:9', seconds: 5 }
  type Told = { shape?: string | null; seconds?: number | null }
  const clean = (text: string, settings: Told = told) => withoutSettingWords(text, settings)

  it('cuts the forms staging’s rewrites carried, and mends only the words beside them', () => {
    const cases: [string, string][] = [
      ['A wide 16:9 shot in the minimalist studio.', 'A wide shot in the minimalist studio.'],
      ['Continuous 5-second single take in a bright studio.', 'Continuous single take in a bright studio.'],
      [
        'A continuous 5-second, high-action culinary shot framed in wide 16:9 aspect ratio. On a hot grill, a hand smashes a patty.',
        'A continuous, high-action culinary shot. On a hot grill, a hand smashes a patty.',
      ],
      ['In a wide 16:9 horizontal frame, three women stand.', 'In a wide horizontal frame, three women stand.'],
      ['A wide, horizontal 16:9 shot in a dim studio.', 'A wide, horizontal shot in a dim studio.'],
      ['A smash burger assembled in a 16:9 wide frame.', 'A smash burger assembled in a wide frame.'],
      ['The pan tracks her motion across the 16:9 frame.', 'The pan tracks her motion across the frame.'],
      ['Over a 5-second continuous take, the camera pushes in.', 'Over a continuous take, the camera pushes in.'],
      ['The camera sweeps across the class in one continuous 5-second flow.', 'The camera sweeps across the class in one continuous flow.'],
      ['A continuous 5-second dynamic promotional clip for a pilates studio.', 'A continuous dynamic promotional clip for a pilates studio.'],
      ['A slow-burn energy throughout the uninterrupted 5-second movement.', 'A slow-burn energy throughout the uninterrupted movement.'],
      ['She pushes in slowly on her face, framed in a wide 16:9 composition.', 'She pushes in slowly on her face, framed in a wide composition.'],
      ['She turns to the camera over 5 seconds.', 'She turns to the camera.'],
      ['A five-second aerial shot of the bay.', 'An aerial shot of the bay.'],
      ['A 5-second, 16:9 shot.', 'A shot.'],
      ['16:9 wide shot. 5-second take: a burger sizzles.', 'Wide shot. Take: a burger sizzles.'],
      ['Shot in a cinematic 16:9 aspect ratio, a dancer spins.', 'A dancer spins.'],
      ['A 16:9-framed shot of a kite.', 'A shot of a kite.'],
      ['A wide, 16:9 shot of the bay.', 'A wide shot of the bay.'],
      ['A wide shot in 16:9 format of the bay.', 'A wide shot of the bay.'],
      ['Here is a shot in 16:9 format of the harbour.', 'Here is a shot of the harbour.'],
      ['The shot, in 16:9 format, sweeps the bay.', 'The shot sweeps the bay.'],
    ]
    for (const [leaked, mended] of cases) expect(clean(leaked)).toBe(mended)
  })

  it('picks the article by the sound of the word that now follows', () => {
    const cases: [string, string][] = [
      ['A 5-second uninterrupted take of the harbour.', 'An uninterrupted take of the harbour.'],
      ['A 5-second unidentified light shot.', 'An unidentified light shot.'],
      ['A 5-second one-shot take.', 'A one-shot take.'],
      ['A 5-second European montage.', 'A European montage.'],
      ['A 5-second MRI scan video.', 'An MRI scan video.'],
      ['A 5-second 8-bit arcade loop.', 'An 8-bit arcade loop.'],
      ['A 5-second 180-degree orbit shot.', 'A 180-degree orbit shot.'],
      ['A 5-second 800-metre sprint shot.', 'An 800-metre sprint shot.'],
      ['A 5-second NASA launch video.', 'A NASA launch video.'],
      ['A 5-second X-ray style shot.', 'An X-ray style shot.'],
      ['A 5-second ukulele montage.', 'A ukulele montage.'],
      ['A 5-second honest close-up.', 'An honest close-up.'],
    ]
    for (const [leaked, mended] of cases) expect(clean(leaked)).toBe(mended)
  })

  it('keeps what is not the setting: moments, other lengths, scores, one-on-ones, quotes, dialogue', () => {
    const kept: [string, Told?][] = [
      ['At the 3rd second, she laughs. 0–2 s: the pan; 2-5 seconds: the zoom.'],
      ['She holds the pose for 3 seconds, then turns. Shot 2 (3 s): a whip pan.'],
      ['A 10-second take of the pier, then a 2.5-second take of the gulls.'],
      ['At the 5-second mark, the logo appears. A 5-second slow hold on the logo, then a 5-second silent pause.'],
      ['A 5-second-long pause, then a whip pan. At the 5-second-mark, the logo appears. A thirty-five-second sprint.'],
      ['The camera cuts at 5-second intervals. At the 5-second marker, the logo appears.'],
      ['She keeps going for over 5 seconds, then stops.'],
      ['She says: "Try our 5-second video, shot in 16:9 format!" and smiles.'],
      ['Chef (proud): This 5-second video is all it takes.'],
      ['A neon sign reads “16:9 FRAME” above the door.'],
      ['Maya (excited): In 5 seconds we launch!'],
      ['A gritty 90s camcorder look, 2 seconds of silence, then the drop hits.'],
      ['Slow motion, 16:9, a dog runs.'],
      ['Fans gather in the tens of thousands.', { shape: null, seconds: 10 }],
      ['Dancers move in threes across the stage.', { shape: null, seconds: 3 }],
      ['She pauses for one second, then runs.', { shape: null, seconds: 1 }],
      ['@Image 1, @Image 2: 3 friends laugh.', { shape: '2:3', seconds: 5 }],
      ['Two colleagues in a 1:1 meeting. A 1:1 scale replica. A 1:1 video call. A mentoring session (1:1). A Genesis 1:1 verse image.', { shape: '1:1', seconds: 5 }],
      ['A scoreboard reads Arsenal 2:1 Chelsea. The final score (2:1) flashes. A poster of the 2:1 victory image.', { shape: '2:1', seconds: 5 }],
      ['They replay the 3:2 winning shot.', { shape: '3:2', seconds: 5 }],
      ['At 9:16 the video freezes.', { shape: '9:16', seconds: 5 }],
    ]
    for (const [text, settings] of kept) expect(clean(text, settings)).toBe(text)
    expect(clean('Line one.  Double  spaced , kept?  A wide 16:9 shot.')).toBe('Line one.  Double  spaced , kept?  A wide shot.')
  })

  it('cuts only what the writer was told', () => {
    // With the length it cuts "5-second clip"; a picture has no length, so it stays.
    expect(clean('A wide 16:9 poster of a 5-second clip.', { shape: '16:9', seconds: 5 })).toBe('A wide poster of a clip.')
    expect(clean('A wide 16:9 poster of a 5-second clip.', { shape: '16:9', seconds: null })).toBe('A wide poster of a 5-second clip.')
    expect(clean('A wide 16:9 shot, then a 5-second take.', { shape: '9:16', seconds: 10 })).toBe('A wide 16:9 shot, then a 5-second take.')
    expect(clean('A tall 9:16 shot.', { shape: null, seconds: null })).toBe('A tall 9:16 shot.')
    const untouched = 'A red kite  rises; nothing to cut here .'
    expect(clean(untouched)).toBe(untouched)
  })

  it('never hands the writer a ratio to copy, and keeps a mixed pace in the person’s order', () => {
    for (const shape of ['16:9', '9:16', '1:1', '21:9', '4:3', '2:1']) {
      expect(settingsGuidance(KLING_30, { ...defaultOptions(KLING_30), aspect_ratio: shape }).join(' ')).not.toMatch(/\d+:\d+/)
    }
    const system = buildEnhanceSystemPrompt(SEEDANCE_25, defaultOptions(SEEDANCE_25), [])
    expect(system).toMatch(/Pace: keep the speed the person asked for, move by move; where they ask for fast and slow moments, keep each one where they put it\./)
    expect(system).toMatch(/names no slow moment, every camera move and action is quick .*never a slow pan/)
  })
})
