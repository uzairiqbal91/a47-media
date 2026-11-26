/**
 * @vitest-environment node
 *
 * ENG-2158: an ad automation's saved instruction reaches the video. make_ad reads it once into brief
 * fields that win over the product page, puts the never list in the prompt, and starts the ad unchanged
 * when the instruction could not be read. A chat call never reads one. ENG-2302: the instruction's shots
 * are the video's timeline, in place of the template's own.
 */
import { describe, expect, it, vi } from 'vitest'
import type { AdHookRequest } from '@/lib/ads/ad-hook-writer'
import { withInstructionLines, chooseAdBriefs, planAdSet, type AdProductFacts } from '@/lib/ads/ads-from-product-link'
import type { InstructionBriefResult } from '@/lib/ads/brief-from-instruction'
import { defaultCaptionRules } from '@/lib/ads/automation-post-caption'
import { KETTLE_INSTRUCTION } from '@/lib/ads/__tests__/fixtures/kettle-instruction'
import { makeAd, type MakeAdDeps } from '@/lib/mcp/make-ad'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'

const PRODUCT_URL = 'https://slowgreen.example/products/ceremonial-matcha'
const IMAGE = 'https://www.allbirds.com/matcha.jpg'
const INSTRUCTION = 'Instagram only. One 15 second Reel for Slow Green matcha. One shot per step: sift, pour, whisk. '
  + 'End on the finished bowl. Hands only, no faces. No prices, no shop link. End with: Save it or send it to someone.'

const FACTS: AdProductFacts = {
  product: 'Slow Green ceremonial matcha',
  imageUrl: IMAGE,
  person: 'A woman in a linen apron',
}

const READ: InstructionBriefResult = {
  ok: true,
  brief: {
    person: 'Hands only',
    setting: 'A pale wooden kitchen counter',
    music: 'Soft acoustic guitar, slow tempo',
    shots: ['Sift the matcha', 'Pour the water', 'Whisk', 'The finished bowl'],
    avoid: ['faces', 'prices', 'shop link'],
    send: 'Save it or send it to someone.',
  },
}

const staff = async () => ({ role: 'staff' as const })

function harness(read: InstructionBriefResult | null) {
  const starts: McpVideoStartInput[] = []
  const saveCaptions = vi.fn(async (_publisherId: string, _id: string, _beats: { role: string; text: string }[]) => {})
  const readInstruction = vi.fn(async () => read ?? { ok: false as const, reason: 'no_json' })
  const writeHooks = vi.fn(async (request: AdHookRequest) => ({
    hooks: request.slots.map(() => null),
    benefits: request.slots.map(() => []),
  }))
  const deps: MakeAdDeps = {
    readFacts: vi.fn(async () => ({ ok: true as const, facts: FACTS })),
    chooseBrand: async () => ({ ok: true, workspaceId: null, name: null }),
    loadBrand: vi.fn(async () => null),
    loadVoice: vi.fn(async () => ({ voice: { sound: 'Quiet and plain.', avoid: 'No hype.' }, palette: [] })),
    loadMusic: vi.fn(async () => null),
    writeHooks,
    startOne: vi.fn(async (_publisher: string, input: McpVideoStartInput) => {
      starts.push(input)
      return { text: 'Video started.', item: { id: `g-${starts.length}`, type: 'video', status: 'processing', title: input.prompt } as never }
    }),
    saveCaptions,
    saveProductImage: vi.fn(async () => ({ ok: true as const, id: '22222222-2222-4222-8222-222222222222' })),
    queueCheck: vi.fn(async () => true),
    autoCheckMode: () => 'off' as const,
    lookupActor: staff,
    readInstruction,
    // ENG-2359: an automation Reel's line writer calls a model when OPENROUTER_API_KEY is set, so its lines
    // would differ run to run. These tests write none, with or without a key; ENG-2341's tests stub their own.
    writeReelLines: vi.fn(async () => ({})),
  }
  return { deps, starts, saveCaptions, readInstruction, writeHooks }
}

function centsFrom(text: string | undefined): number {
  const match = /confirmedUsageCents: (\d+)/.exec(text ?? '')
  if (!match) throw new Error(`no quote in: ${text}`)
  return Number(match[1])
}

/** Quote, then start with the quoted cents, as an automation run does (it already holds the cents). */
async function run(
  read: InstructionBriefResult | null,
  input: { mode?: 'reel'; instruction?: string; fromChat?: boolean },
  over: Partial<MakeAdDeps> = {},
) {
  const h = harness(read)
  Object.assign(h.deps, over)
  const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL, ...input }, h.deps)
  const quoteRef = /quoteRef: ([0-9a-f]+)\./.exec(quoted.text ?? '')?.[1]
  const started = await makeAd('publisher', {
    productUrl: PRODUCT_URL,
    ...input,
    confirmedUsageCents: centsFrom(quoted.text),
    idempotencyKey: 'ad-auto.test-run',
    // A chat yes carries the quote's ref; an automation confirms its stored price with its run key.
    ...(input.fromChat && quoteRef ? { quoteRef } : {}),
  }, h.deps)
  expect(started.error).toBeUndefined()
  return { ...h, quoted, started, prompt: h.starts[0]?.prompt ?? '' }
}

describe('ENG-2158 make_ad follows an automation instruction', () => {
  it('a Reel takes the instruction\'s person, setting, music and send line, its shots are the timeline, and the prompt carries the never line', async () => {
    const { prompt, saveCaptions, readInstruction, quoted } = await run(READ, { mode: 'reel', instruction: INSTRUCTION })
    expect(readInstruction).toHaveBeenCalledWith(INSTRUCTION, { mode: 'reel', workspaceId: null })
    expect(quoted.text).toMatch(/This Reel would use/)
    expect(prompt).toContain('Setting: A pale wooden kitchen counter.')
    // "Hands only" narrows the Reel's cast: no face, and not the page's woman in a linen apron.
    expect(prompt).toContain('Only hands show. No face.')
    expect(prompt).not.toContain('linen apron')
    expect(prompt.toLowerCase()).toContain('soft acoustic guitar')
    expect(prompt).toContain('0-2s: Shot 1: Sift the matcha. Start mid-action.')
    expect(prompt).toMatch(/Shot 1: Sift the matcha\..*Shot 2: Pour the water\..*Shot 3: Whisk\..*Shot 4: The finished bowl\./)
    expect(prompt).not.toContain('Shot order:')
    expect(prompt).toContain('Ends on the same framing as the opening shot')
    // ENG-2364: the brand's never-say list ("No hype.") joins the instruction's in a Reel's footage.
    expect(prompt).toContain('Never show or say: faces, prices, shop link, hype.')
    const beats = saveCaptions.mock.calls[0]?.[2] ?? []
    expect(beats.at(-1)).toMatchObject({ role: 'send', text: 'Save it or send it to someone.' })
  })

  it('costs the same as the ad without an instruction', async () => {
    const withIt = await run(READ, { mode: 'reel', instruction: INSTRUCTION })
    const without = await run(null, { mode: 'reel' })
    expect(centsFrom(withIt.quoted.text)).toBe(centsFrom(without.quoted.text))
    expect(withIt.starts[0]?.duration).toBe(without.starts[0]?.duration)
  })

  it('an ad keeps its presenter, takes the setting, and its written lines keep to the never list', async () => {
    const { prompt, writeHooks } = await run(READ, { instruction: INSTRUCTION })
    expect(prompt).toContain('Setting: A pale wooden kitchen counter.')
    // An ad does not read "Hands only" as a cast, so the page's person stays rather than "Hands only".
    expect(prompt).not.toMatch(/Hands only\. Same face/)
    expect(prompt).toMatch(/^.*? 0-\d+s: Shot 1: Sift the matcha\..*Shot 2: Pour the water\..*Shot 3: Whisk\..*Shot 4: The finished bowl\./)
    expect(prompt).not.toContain('Shot order:')
    expect(prompt).toContain('Never show or say: faces, prices, shop link.')
    const request = writeHooks.mock.calls[0]?.[0]
    expect(request?.voice?.avoid).toBe('No hype.; faces, prices, shop link')
  })

  it('an instruction that could not be read starts the ad exactly as before', async () => {
    const noLines = { writeReelLines: async () => ({}) }
    const failedRead = await run({ ok: false, reason: 'timeout' }, { mode: 'reel', instruction: INSTRUCTION }, noLines)
    const plain = await run(null, { mode: 'reel' }, noLines)
    // Once per make_ad call: the quote and the start. An automation run makes only the start.
    expect(failedRead.readInstruction).toHaveBeenCalledTimes(2)
    expect(plain.readInstruction).not.toHaveBeenCalled()
    expect(failedRead.prompt).toBe(plain.prompt)
    expect(failedRead.starts[0]?.idempotencyKey).toBe(plain.starts[0]?.idempotencyKey)
    expect(failedRead.started.text).toBe(plain.started.text)
  })

  it('a reader that throws is a miss too, never a failed ad', async () => {
    const h = harness(READ)
    h.readInstruction.mockRejectedValue(new Error('boom'))
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL, instruction: INSTRUCTION }, h.deps)
    expect(quoted.error).toBeUndefined()
    expect(quoted.text).toMatch(/This ad would use/)
  })

  it('a chat call never reads an instruction, even if one is in the input', async () => {
    const chat = await run(READ, { instruction: INSTRUCTION, fromChat: true })
    const plain = await run(null, { fromChat: true })
    expect(chat.readInstruction).not.toHaveBeenCalled()
    expect(chat.prompt).not.toBe('')
    expect(chat.prompt).toBe(plain.prompt)
  })
})

describe('ENG-2341 an automation\'s Reel shows its own lines', () => {
  const OWN = ['Pour it at camp.', 'A press-on lid that stops spills.', 'Keep the cap on and it holds its temperature.']
  const brief = (over: object): InstructionBriefResult => ({ ok: true, brief: { ...(READ.ok ? READ.brief : {}), ...over } })
  const WRITTEN = { hook: 'A bowl begins quietly.', promise: 'Sift, pour, whisk.', rehook: 'The whisk finds its pace.', send: 'Written send line.' }

  async function reel(read: InstructionBriefResult | null, over: Partial<MakeAdDeps> = {}, input: { fromChat?: boolean; instruction?: string } = { instruction: INSTRUCTION }) {
    const h = harness(read)
    const writeReelLines = vi.fn(async () => WRITTEN)
    Object.assign(h.deps, { writeReelLines, ...over })
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL, mode: 'reel', ...input }, h.deps)
    expect(writeReelLines).not.toHaveBeenCalled()
    const quoteRef = /quoteRef: ([0-9a-f]+)\./.exec(quoted.text ?? '')?.[1]
    const started = await makeAd('publisher', {
      productUrl: PRODUCT_URL, mode: 'reel', ...input, confirmedUsageCents: centsFrom(quoted.text), idempotencyKey: 'ad-auto.test-run',
      ...(input.fromChat && quoteRef ? { quoteRef } : {}),
    }, h.deps)
    expect(started.error).toBeUndefined()
    const beats = (h.saveCaptions.mock.calls[0]?.[2] ?? []).map((beat) => beat.text)
    return { ...h, writeReelLines, beats, cents: centsFrom(quoted.text), prompt: h.starts[0]?.prompt ?? '' }
  }

  it('uses the instruction\'s lines word for word, over written ones', async () => {
    const { beats, writeReelLines } = await reel(brief({ onScreen: OWN }))
    expect(beats).toEqual([...OWN, 'Save it or send it to someone.'])
    expect(writeReelLines).toHaveBeenCalledWith(expect.objectContaining({
      instruction: INSTRUCTION,
      given: { hook: OWN[0], promise: OWN[1], rehook: OWN[2], send: 'Save it or send it to someone.' },
    }), null)
  })

  it('shows them exactly as typed: no added capital, and the holding beat keeps the same words', async () => {
    const typed = ['pour it at camp...', 'iPhone. e.g. you', 'matcha, daily']
    const { beats } = await reel(brief({ onScreen: typed }))
    expect(beats).toEqual([...typed, 'Save it or send it to someone.'])
  })

  it('a promise the operator did not write does not replace a written one', async () => {
    expect((await reel(brief({ promise: 'A paraphrase.' }))).beats[1]).toBe(WRITTEN.promise)
    const own = await reel(brief({ promise: 'One shot per step' }))
    expect(own.beats[1]).toBe('One shot per step')
  })

  it('writes the lines the instruction does not give', async () => {
    const { beats } = await reel(READ)
    expect(beats).toEqual([WRITTEN.hook, WRITTEN.promise, WRITTEN.rehook, 'Save it or send it to someone.'])
  })

  it('an instruction that could not be read still gets its lines written, and one with no written hook opens on the product\'s name', async () => {
    expect((await reel({ ok: false, reason: 'timeout' })).beats).toEqual(Object.values(WRITTEN))
    const none = await reel(READ, { writeReelLines: async () => ({}) })
    expect(none.beats[0]).toBe('Slow Green ceremonial matcha.')
    expect(none.beats).not.toContain('Wait, you need to see this.')
  })

  it('a written hook opens the Reel, not the brand\'s saved claim', async () => {
    const loadBrand = async () => ({ claim: 'Stone-ground every day.' }) as never
    expect((await reel(READ, { loadBrand })).beats[0]).toBe(WRITTEN.hook)
    expect((await reel(READ, { loadBrand, writeReelLines: async () => ({}) })).beats[0]).toBe('Stone-ground every day.')
  })

  it('"No on-screen text" burns none, writes none and costs the same, even when the instruction could not be read', async () => {
    const plain = await reel(READ)
    for (const read of [READ, { ok: false as const, reason: 'timeout' }]) {
      const off = await reel(read, {}, { instruction: `${INSTRUCTION} No on-screen text.` })
      expect(off.beats).toEqual([])
      expect(off.cents).toBe(plain.cents)
      expect(off.starts[0]?.duration).toBe(plain.starts[0]?.duration)
    }
    const silent = await reel(READ, {}, { instruction: `${INSTRUCTION} No on-screen text.` })
    expect(silent.writeReelLines).not.toHaveBeenCalled()
  })

  it('quoted lines win over "no on-screen text"', async () => {
    expect((await reel(brief({ onScreen: OWN }), {}, { instruction: `${INSTRUCTION} No on-screen text.` })).beats[0]).toBe(OWN[0])
  })

  it('a replayed start keeps the lines already saved', async () => {
    const start = (replayed: boolean) => vi.fn(async () => ({ text: 'Video started.', replayed, item: { id: 'g-1', type: 'video', status: 'processing', title: 't' } as never }))
    const flag = async (replayed: boolean) => (await reel(READ, { startOne: start(replayed) as never })).saveCaptions.mock.calls[0]?.slice(7)
    expect(await flag(true)).toEqual([true])
    expect(await flag(false)).toEqual([])
  })

  it('an unquoted send line still starts with a capital', async () => {
    expect((await reel(brief({ send: 'save it or send it to someone' }))).beats.at(-1)).toMatch(/^Save it or send it to someone/)
  })

  it('the post caption is told only the lines the Reel shows, and an ad\'s is told what it was before', async () => {
    const WS_ID = '44444444-4444-4444-8444-444444444444'
    const told = async (mode: 'reel' | undefined, instruction: string) => {
      const h = harness(brief({ onScreen: undefined, caption: { rules: 'One line.' } }))
      const writePostCaption = vi.fn(async (_job: unknown) => ({ saved: true }))
      Object.assign(h.deps, {
        writePostCaption, writeReelLines: async () => WRITTEN, saveWorkspace: async () => {},
        chooseBrand: async () => ({ ok: true, workspaceId: WS_ID, name: 'Slow Green' }),
      })
      const base = { productUrl: PRODUCT_URL, ...(mode ? { mode } : {}), instruction }
      const quoted = await makeAd('publisher', base, h.deps)
      await makeAd('publisher', { ...base, confirmedUsageCents: centsFrom(quoted.text), idempotencyKey: 'ad-auto.test-run' }, h.deps)
      return writePostCaption.mock.calls[0]?.[0]
    }
    expect(await told('reel', INSTRUCTION)).toMatchObject({ promise: null, send: 'Save it or send it to someone.' })
    expect(await told('reel', `${INSTRUCTION} No on-screen text.`)).toMatchObject({ promise: null, send: null })
    expect(await told(undefined, INSTRUCTION)).toMatchObject({ promise: null, send: null })
  })

  it('a chat Reel is unchanged', async () => {
    const { writeReelLines, beats } = await reel(null, {}, { fromChat: true })
    expect(writeReelLines).not.toHaveBeenCalled()
    expect(beats[0]).toBe('Wait, you need to see this.')
  })

  it('ENG-2351: a writer direction is not burned as the send line or caption ending', async () => {
    const direction = 'End with a send line and a question.'
    const { beats } = await reel(
      brief({ send: direction, caption: { rules: 'One line.', ending: direction } }),
      { writeReelLines: async () => WRITTEN },
      { instruction: `Tiny characters on a desk. ${direction}` },
    )
    expect(beats.join('\n')).not.toContain(direction)
    expect(beats.at(-1)).toBe(WRITTEN.send)
  })
})

describe('ENG-2364 the brand\'s "Reels: no on-screen text" setting', () => {
  it('an automation Reel for a brand with it on burns no on-screen text, though its instruction does not ask', async () => {
    const loadReelNoText = vi.fn(async () => true)
    const { saveCaptions, starts } = await run(READ, { mode: 'reel', instruction: INSTRUCTION }, { loadReelNoText })
    expect(INSTRUCTION).not.toMatch(/on-screen/i)
    expect(loadReelNoText).toHaveBeenCalled()
    expect(saveCaptions.mock.calls[0]?.[2]).toEqual([])
    expect(starts).toHaveLength(1)
  })

  it('with it off the same Reel keeps its captions', async () => {
    const { saveCaptions } = await run(READ, { mode: 'reel', instruction: INSTRUCTION }, { loadReelNoText: async () => false })
    expect(saveCaptions.mock.calls[0]?.[2]?.length).toBeGreaterThan(0)
  })

  it('a quoted on-screen line in the instruction still wins over the setting', async () => {
    const quotedHook: InstructionBriefResult = { ok: true, brief: { ...READ.brief, onScreen: ['Pour it slowly.'] } }
    const { saveCaptions } = await run(quotedHook, { mode: 'reel', instruction: `${INSTRUCTION} Open with "Pour it slowly."` }, { loadReelNoText: async () => true })
    expect(saveCaptions.mock.calls[0]?.[2]?.length).toBeGreaterThan(0)
  })

  it('an ad never reads it and keeps its captions and its never line as before', async () => {
    const loadReelNoText = vi.fn(async () => true)
    const { prompt, saveCaptions } = await run(READ, { instruction: INSTRUCTION }, { loadReelNoText })
    expect(loadReelNoText).not.toHaveBeenCalled()
    expect(saveCaptions.mock.calls[0]?.[2]?.length).toBeGreaterThan(0)
    expect(prompt).toContain('Never show or say: faces, prices, shop link.')
    expect(prompt).not.toContain('hype')
  })
})

describe('withInstructionLines', () => {
  function plan() {
    const briefs = chooseAdBriefs({ count: 1, durationSec: 15, facts: FACTS })
    if (!Array.isArray(briefs)) throw new Error(briefs.error)
    const planned = planAdSet(briefs)
    if (!planned.ok) throw new Error(planned.error)
    return planned.plans[0]!
  }

  it('leaves a plan alone with nothing to add, and stays inside the prompt cap by cutting the never list from its end', () => {
    const base = plan()
    expect(withInstructionLines(base, {})).toBe(base)
    const roomy = { ...base, prompt: 'x'.repeat(5000 - 60) }
    const cut = withInstructionLines(roomy, { avoid: ['prices', 'shop link', 'faces', 'health claims', 'detox claims'] })
    expect(cut.prompt.length).toBeLessThanOrEqual(5000)
    expect(cut.prompt).toContain('Never show or say: prices, shop link, faces, health claims.')
    expect(cut.prompt).not.toContain('detox claims')
    const full = { ...base, prompt: 'x'.repeat(4999) }
    expect(withInstructionLines(full, { avoid: ['prices'] })).toBe(full)
  })

  it('ENG-2302: the instruction\'s shots reach the planner through the overrides, for an ad and a Reel', () => {
    for (const mode of [undefined, 'reel'] as const) {
      const briefs = chooseAdBriefs({ count: 1, durationSec: 15, mode, facts: FACTS, overrides: { operatorShots: ['Sift the matcha', '  '] } })
      if (!Array.isArray(briefs)) throw new Error(briefs.error)
      expect(briefs[0]?.operatorShots).toEqual(['Sift the matcha'])
      const none = chooseAdBriefs({ count: 1, durationSec: 15, mode, facts: FACTS, overrides: { operatorShots: [] } })
      if (!Array.isArray(none)) throw new Error(none.error)
      expect(none[0]).not.toHaveProperty('operatorShots')
    }
  })
})

describe('ENG-2303 make_ad writes the post caption an automation instruction asks for', () => {
  const WS = '33333333-3333-4333-8333-333333333333'
  const CAPTION = { rules: 'Who it is for, the stems, one care line.', ending: 'Save it or send it to someone.' }
  const WITH_CAPTION: InstructionBriefResult = { ok: true, brief: { ...(READ.ok ? READ.brief : {}), caption: CAPTION } }

  async function branded(read: InstructionBriefResult | null, input: { mode?: 'reel'; instruction?: string; fromChat?: boolean }, over: Partial<MakeAdDeps> = {}) {
    const writePostCaption = vi.fn(async () => ({ saved: true }))
    const saveWorkspace = vi.fn(async () => {})
    const h = harness(read)
    Object.assign(h.deps, {
      chooseBrand: async () => ({ ok: true, workspaceId: WS, name: 'Stem & Sunday' }),
      saveWorkspace,
      writePostCaption,
      ...over,
    })
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL, ...input }, h.deps)
    const quoteRef = /quoteRef: ([0-9a-f]+)\./.exec(quoted.text ?? '')?.[1]
    const started = await makeAd('publisher', {
      productUrl: PRODUCT_URL,
      ...input,
      confirmedUsageCents: centsFrom(quoted.text),
      idempotencyKey: 'ad-auto.test-run',
      ...(input.fromChat && quoteRef ? { quoteRef } : {}),
    }, h.deps)
    expect(started.error).toBeUndefined()
    return { ...h, started, writePostCaption: (over.writePostCaption ?? writePostCaption) as typeof writePostCaption }
  }

  it('with a caption request: written once, after the start, for the new video and its brand, in the brand voice', async () => {
    const { writePostCaption, starts, started } = await branded(WITH_CAPTION, { mode: 'reel', instruction: INSTRUCTION })
    // The quote starts nothing and writes nothing; the start writes once.
    expect(starts).toHaveLength(1)
    expect(writePostCaption).toHaveBeenCalledOnce()
    expect(writePostCaption).toHaveBeenCalledWith({
      generationId: 'g-1',
      workspaceId: WS,
      caption: CAPTION,
      // ENG-2406: the brand's tags, decided by code; this voice gives none.
      hashtags: [],
      product: FACTS.product,
      brandName: 'Stem & Sunday',
      promise: null,
      send: 'Save it or send it to someone.',
      voice: { sound: 'Quiet and plain.', avoid: 'No hype.' },
      avoid: ['faces', 'prices', 'shop link'],
      // ENG-2344: the whole instruction, and what the product page says.
      instruction: INSTRUCTION,
      pageText: null,
      labelText: null,
    })
    expect(started.captionNote).toBeUndefined()
    expect(started.item?.id).toBe('g-1')
  })

  it('ENG-2406: without a caption request, one is still written, from the brand voice and the send line', async () => {
    const { writePostCaption } = await branded(READ, { mode: 'reel', instruction: INSTRUCTION })
    expect(writePostCaption).toHaveBeenCalledOnce()
    expect(writePostCaption).toHaveBeenCalledWith(expect.objectContaining({
      generationId: 'g-1',
      caption: { rules: defaultCaptionRules(false), ending: 'Save it or send it to someone.' },
      hashtags: [],
      voice: { sound: 'Quiet and plain.', avoid: 'No hype.' },
      instruction: INSTRUCTION,
    }))
  })

  it('ENG-2406: Kettle & Co\'s brief, with caption claims and no caption request, writes one with its three claims', async () => {
    const kettle: InstructionBriefResult = { ok: true, brief: { send: 'Save it or send it to someone.', avoid: ['faces'] } }
    const { writePostCaption } = await branded(kettle, { mode: 'reel', instruction: KETTLE_INSTRUCTION })
    expect(writePostCaption).toHaveBeenCalledOnce()
    expect(writePostCaption).toHaveBeenCalledWith(expect.objectContaining({
      caption: { rules: defaultCaptionRules(true), ending: 'Save it or send it to someone.' },
      claims: [
        'Dark chocolate, toasted almond, a little dried cherry.',
        'Specialty-grade beans, roasted medium.',
        'Steeped in cold water for 24 hours.',
      ],
      // Its Reel shows no on-screen text, so the video ends on no line; the caption still does.
      send: null,
    }))
    // The instruction could not be read: the claims and the send line are read by code all the same.
    const unread = await branded({ ok: false, reason: 'timeout' }, { mode: 'reel', instruction: KETTLE_INSTRUCTION })
    expect(unread.writePostCaption).toHaveBeenCalledWith(expect.objectContaining({
      caption: { rules: defaultCaptionRules(true), ending: 'Save it or send it to someone.' },
    }))
  })

  it('a chat call, no instruction, or a video not filed under the brand: no caption written', async () => {
    expect((await branded(null, { mode: 'reel' })).writePostCaption).not.toHaveBeenCalled()
    expect((await branded(WITH_CAPTION, { instruction: INSTRUCTION, fromChat: true })).writePostCaption).not.toHaveBeenCalled()
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const unfiled = await branded(WITH_CAPTION, { mode: 'reel', instruction: INSTRUCTION }, {
      saveWorkspace: vi.fn(async () => { throw new Error('not saved') }),
    })
    expect(unfiled.writePostCaption).not.toHaveBeenCalled()
    quiet.mockRestore()
  })

  it('ENG-2344: says why no caption was saved, on the result of the started video', async () => {
    const note = 'No post caption was saved: it kept breaking the brief.'
    const unsaved = await branded(WITH_CAPTION, { mode: 'reel', instruction: INSTRUCTION }, {
      writePostCaption: vi.fn(async () => ({ saved: false, note })),
    })
    expect(unsaved.started).toMatchObject({ captionNote: note, item: { id: 'g-1' } })
    expect(unsaved.started.error).toBeUndefined()
    // Saved with a sentence cut out: said too.
    const trimmed = await branded(WITH_CAPTION, { mode: 'reel', instruction: INSTRUCTION }, {
      writePostCaption: vi.fn(async () => ({ saved: true, note: 'Post caption: saved without a sentence that broke the brief.' })),
    })
    expect(trimmed.started.captionNote).toBe('Post caption: saved without a sentence that broke the brief.')
  })

  it('a caption write that throws changes neither the video result nor the charge', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = await branded(WITH_CAPTION, { mode: 'reel', instruction: INSTRUCTION }, {
      writePostCaption: vi.fn(async () => { throw new Error('OpenRouter 502') }),
    })
    const plain = await branded(READ, { mode: 'reel', instruction: INSTRUCTION })
    expect(failing.writePostCaption).toHaveBeenCalledOnce()
    expect(failing.started).toEqual(plain.started)
    expect(failing.starts[0]?.confirmedUsageCents).toBe(plain.starts[0]?.confirmedUsageCents)
    expect(failing.starts[0]?.idempotencyKey).toBe(plain.starts[0]?.idempotencyKey)
    quiet.mockRestore()
  })
})
