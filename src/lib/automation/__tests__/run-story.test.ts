import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildStoryPrompt,
  characterNamesFromPhotoTitles,
  executeStoryAutomation,
  STORY_DEFAULT_CAPTION_RULES,
  STORY_NO_BRAND_PHOTOS_MESSAGE,
  STORY_NO_INSTRUCTION_MESSAGE,
  storyCaptionPlan,
} from '@/lib/automation/run-story'

const AUTO = '99999999-9999-4999-8999-999999999999'
const WS = '22222222-2222-4222-8222-222222222222'
const OWNER = '11111111-1111-4111-8111-111111111111'
const PUBLISHER = '33333333-3333-4333-8333-333333333333'
const CLAIMED = '2026-11-26T12:00:00.000Z'
const GEN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const PHOTO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

function client() {
  const updates: unknown[] = []
  const inserts: unknown[] = []
  /** Chain that is awaitable (for `.update().eq()`) and supports a second `.eq()` / `.maybeSingle()`. */
  function awaitableChain(result: unknown = { error: null }) {
    const chain: Record<string, unknown> = {
      eq: () => chain,
      select: () => chain,
      maybeSingle: async () => result,
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve(result).then(resolve, reject),
    }
    return chain
  }
  return {
    updates,
    inserts,
    value: {
      from: (table: string) => ({
        select: () => awaitableChain({ data: { options: { duration: 15 }, updated_at: CLAIMED }, error: null }),
        update: (payload: unknown) => {
          updates.push({ table, payload })
          return awaitableChain({ data: { id: GEN }, error: null })
        },
        insert: async (payload: unknown) => {
          inserts.push({ table, payload })
          return { error: null }
        },
      }),
    } as never,
  }
}

const baseFields = {
  template: null,
  style: null,
  durationSec: 15,
  confirmedRunCents: 450,
  instruction: 'Reed and Mara explore magical places',
}

const sampleEpisode = {
  title: 'The Missing Note',
  summary: 'Reed and Mara find a lost letter in the desk world.',
  beats: ['Reed opens a drawer.', 'Mara finds a note.', 'They read it together.', 'They smile.'],
  characters: ['Reed', 'Mara'],
  lines: ['Look at this!'],
}

beforeEach(() => vi.clearAllMocks())

describe('executeStoryAutomation', () => {
  it('refuses with no instruction and does not start a video', async () => {
    const startVideo = vi.fn()
    const db = client()
    const result = await executeStoryAutomation(db.value, {
      automationId: AUTO,
      ownerUserId: OWNER,
      workspaceId: WS,
      name: 'Tiny Crew',
      publisherId: PUBLISHER,
      claimedAt: CLAIMED,
      fields: { ...baseFields, instruction: '' },
    }, { startVideo })
    expect(result).toMatchObject({ ok: false, message: STORY_NO_INSTRUCTION_MESSAGE })
    expect(startVideo).not.toHaveBeenCalled()
  })

  it('refuses when the brand has no usable photos', async () => {
    const startVideo = vi.fn()
    const db = client()
    const result = await executeStoryAutomation(db.value, {
      automationId: AUTO,
      ownerUserId: OWNER,
      workspaceId: WS,
      name: 'Tiny Crew',
      publisherId: PUBLISHER,
      claimedAt: CLAIMED,
      // No saved length (as on staging's Fern & Flint): the clip is 15 s and the card must say so.
      fields: { ...baseFields, durationSec: null },
    }, {
      startVideo,
      chooseBrand: async () => ({ ok: true, workspaceId: WS, name: 'Wick & Key' }),
      countActive: async () => 0,
      listPhotos: async () => ({
        note: '',
        brandPhotos: [],
        brandPhotoCount: 0,
        fromWebsiteOrSocial: 0,
        chosenStyleSet: null,
        styleSets: [],
      }),
    })
    expect(result).toMatchObject({ ok: false, message: STORY_NO_BRAND_PHOTOS_MESSAGE })
    expect(startVideo).not.toHaveBeenCalled()
  })

  it('invents an episode, puts it in the Seedance prompt, files under the episode title, and captions it', async () => {
    const startVideo = vi.fn(async () => ({
      text: 'ok',
      item: { id: GEN, type: 'video' as const, status: 'processing' as const, title: 'story' },
    }))
    const saveImage = vi.fn(async () => ({ ok: true as const, id: PHOTO }))
    const file = vi.fn(async () => undefined)
    const writePostCaption = vi.fn(async () => ({ saved: true as const }))
    const inventEpisode = vi.fn(async () => sampleEpisode)
    const db = client()

    const result = await executeStoryAutomation(db.value, {
      automationId: AUTO,
      ownerUserId: OWNER,
      workspaceId: WS,
      name: 'Tiny Crew',
      publisherId: PUBLISHER,
      claimedAt: CLAIMED,
      fields: baseFields,
    }, {
      startVideo,
      chooseBrand: async () => ({ ok: true, workspaceId: WS, name: 'Wick & Key' }),
      countActive: async () => 0,
      listPhotos: async () => ({
        note: '',
        brandPhotos: [
          { assetId: 'photo-1', title: 'Reed', previewUrl: 'https://cdn.example/reed.png', usable: true },
          { assetId: 'photo-2', title: 'Mara', previewUrl: 'https://cdn.example/mara.png', usable: true },
        ],
        brandPhotoCount: 2,
        fromWebsiteOrSocial: 0,
        chosenStyleSet: null,
        styleSets: [],
      }),
      saveImage,
      loadConcepts: async () => [{ kind: 'hook', text: 'Old episode about a candle' }],
      inventEpisode,
      loadVoice: async () => ({
        voice: { sound: 'Warm and playful', audience: 'Parents who love stories', avoid: 'Shop now' },
        palette: [],
      }),
      readInstruction: async () => ({
        ok: true,
        brief: {
          person: 'Reed and Mara',
          setting: 'a desk world',
          shots: ['Open on Reed', 'Mara finds a map', 'They run'],
          caption: {
            rules: 'Who it is for, one care line. End with: Save it or send it to someone.',
            ending: 'Save it or send it to someone.',
          },
        },
      }),
      file,
      writePostCaption,
    })

    expect(result).toEqual({ ok: true, generationId: GEN })
    expect(inventEpisode).toHaveBeenCalledWith(expect.objectContaining({
      instruction: baseFields.instruction,
      recentConcepts: [{ kind: 'hook', text: 'Old episode about a candle' }],
      avoid: undefined,
    }))
    expect(saveImage).toHaveBeenCalledWith(
      PUBLISHER,
      'https://cdn.example/reed.png',
      { stableKey: 'photo-1' },
    )
    expect(saveImage).toHaveBeenCalledWith(
      PUBLISHER,
      'https://cdn.example/mara.png',
      { stableKey: 'photo-2' },
    )
    expect(startVideo).toHaveBeenCalledTimes(1)
    const startArg = (startVideo.mock.calls[0] as unknown as [string, Record<string, unknown>])[1]
    expect(startArg.model).toBe('seedance-2-5')
    expect(startArg.ratio).toBe('9:16')
    expect(startArg.duration).toBe(15)
    expect(startArg.confirmedUsageCents).toBe(450)
    expect(String(startArg.prompt)).toContain('Episode title: The Missing Note')
    expect(String(startArg.prompt)).toContain('Reed opens a drawer')
    expect(String(startArg.prompt).toLowerCase()).not.toContain('invent one fresh episode')
    expect(String(startArg.prompt)).toContain('Warm and playful')
    expect(String(startArg.prompt)).toContain('Shop now')
    expect(startArg).not.toHaveProperty('productUrl')

    // ENG-2475: saving the result is not an edit, so a Run now before the slot still takes it.
    const automationWrites = db.updates.filter((row) => (row as { table: string }).table === 'automations')
    expect(automationWrites.length).toBeGreaterThan(0)
    for (const row of automationWrites) expect((row as { payload: object }).payload).not.toHaveProperty('updated_at')

    // Episode stamped onto options for variety.
    expect(db.updates.some((row) => {
      const update = row as { table: string; payload: { options?: { storyEpisode?: { title?: string } } } }
      return update.table === 'ai_video_generations'
        && update.payload.options?.storyEpisode?.title === 'The Missing Note'
    })).toBe(true)

    expect(file).toHaveBeenCalledWith(db.value, expect.objectContaining({
      generationId: GEN,
      workspaceId: WS,
      title: 'The Missing Note',
      durationSec: 15,
    }))
    expect(writePostCaption).toHaveBeenCalledWith(expect.objectContaining({
      generationId: GEN,
      workspaceId: WS,
      brandName: 'Wick & Key',
      product: 'The Missing Note',
      promise: sampleEpisode.summary,
      labelText: 'The Missing Note',
      caption: expect.objectContaining({
        rules: expect.stringContaining('Who it is for'),
        ending: 'Save it or send it to someone.',
      }),
    }))
  })

  it('builds a character-driven prompt from a concrete episode without product-ad language', () => {
    const prompt = buildStoryPrompt({
      instruction: 'Tiny Crew World adventures',
      episode: {
        title: 'Letter Day',
        summary: 'Reed and Mara open a letter together.',
        beats: ['Reed opens a letter', 'Mara gasps', 'They hug'],
        characters: ['Reed', 'Mara'],
        lines: [],
      },
      brandName: 'Wick & Key',
      person: 'Reed and Mara',
      setting: 'a candle shop desk',
      avoid: ['prices', 'faces of real people'],
      voice: { sound: 'Gentle storytime', avoid: 'Buy now' },
    })
    expect(prompt).toContain('No product pitch')
    expect(prompt).toContain('no shop offer')
    expect(prompt).toContain('Episode title: Letter Day')
    expect(prompt).toContain('Reed opens a letter')
    expect(prompt).toContain('Gentle storytime')
    expect(prompt).toContain('Never show or say')
    expect(prompt).toContain('Buy now')
  })

  it('uses named brand photo titles when the episode has no characters', () => {
    const prompt = buildStoryPrompt({
      instruction: 'Daily desk adventures',
      episode: {
        title: 'Desk Day',
        summary: 'A short desk adventure.',
        beats: ['They wake up.', 'They explore.', 'They rest.'],
        characters: [],
        lines: [],
      },
      characters: ['Reed', 'Mara'],
    })
    expect(prompt).toContain('Characters on screen: Reed, Mara')
  })
})

describe('executeStoryAutomation — who pays (ENG-2470)', () => {
  function billing(paidBy: 'a47' | 'client') {
    return {
      workspaceId: WS,
      paidBy,
      a47Reason: paidBy === 'a47' ? 'test_workspace' as const : null,
      billingPublisherId: paidBy === 'a47' ? null : PUBLISHER,
      chargeTo: paidBy === 'a47' ? null : PUBLISHER,
      actorUserId: OWNER,
      actorIsStaff: true,
      actorHasUnlimitedUsage: false,
    }
  }

  async function run(paidBy: 'a47' | 'client') {
    const startVideo = vi.fn(async () => ({
      text: 'ok',
      item: { id: GEN, type: 'video' as const, status: 'processing' as const, title: 'story' },
    }))
    const chargeUsage = vi.fn(async () => ({ status: 'ok' as const, paidBy, a47Reason: null, chargedTo: null, cents: 0, alreadyCharged: false, usageRef: null }))
    const result = await executeStoryAutomation(client().value, {
      automationId: AUTO,
      ownerUserId: OWNER,
      workspaceId: WS,
      name: 'Tiny Crew',
      publisherId: paidBy === 'a47' ? OWNER : PUBLISHER,
      claimedAt: CLAIMED,
      fields: baseFields,
      billing: billing(paidBy),
    }, {
      startVideo,
      chargeUsage,
      chooseBrand: async () => ({ ok: true, workspaceId: WS, name: 'Wick & Key' }),
      countActive: async () => 0,
      listPhotos: async () => ({
        note: '',
        brandPhotos: [{ assetId: 'photo-1', title: 'Reed', previewUrl: 'https://cdn.example/reed.png', usable: true }],
        brandPhotoCount: 1,
        fromWebsiteOrSocial: 0,
        chosenStyleSet: null,
        styleSets: [],
      }),
      saveImage: async () => ({ ok: true as const, id: PHOTO }),
      loadConcepts: async () => [],
      inventEpisode: async () => sampleEpisode,
      loadVoice: async () => null,
      readInstruction: async () => ({ ok: false as const, reason: 'none' }),
      file: async () => undefined,
      writePostCaption: async () => ({ saved: true as const }),
    })
    return { result, startVideo, chargeUsage }
  }

  it('on an A47-paid workspace starts the video with a47Pays (nothing off the owner) and keeps only A47\'s record', async () => {
    const { result, startVideo, chargeUsage } = await run('a47')
    expect(result).toEqual({ ok: true, generationId: GEN })
    expect((startVideo.mock.calls[0] as unknown as unknown[])[2]).toEqual({ a47Pays: true, a47PaysWorkspaceId: WS })
    expect(chargeUsage).toHaveBeenCalledTimes(1)
    expect(chargeUsage).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      billing: expect.objectContaining({ paidBy: 'a47', chargeTo: null }),
      kind: 'media',
      cents: 450,
      dedupeKey: `story-auto.${AUTO}.${CLAIMED}`,
    }))
  })

  it('on a client-paid workspace charges the client through the start and writes no A47 record', async () => {
    const { startVideo, chargeUsage } = await run('client')
    expect((startVideo.mock.calls[0] as unknown as unknown[])[0]).toBe(PUBLISHER)
    expect((startVideo.mock.calls[0] as unknown as unknown[])[2]).toBeUndefined()
    expect(chargeUsage).not.toHaveBeenCalled()
  })
})

describe('story caption + character helpers', () => {
  it('drops generic brand photo titles', () => {
    expect(characterNamesFromPhotoTitles([
      'Brand photo, added 2026-01-01',
      'Reed',
      'reed',
      'Mara',
      '  ',
    ])).toEqual(['Reed', 'Mara'])
  })

  it('uses story-safe default caption rules when the instruction asks for none', () => {
    const plan = storyCaptionPlan({
      instruction: 'Daily adventures. Send line, word for word: "Save it for someone."',
      voice: { sound: 'Warm', audience: 'Families' },
    })
    expect(plan.caption.rules).toBe(STORY_DEFAULT_CAPTION_RULES)
    expect(plan.caption.rules.toLowerCase()).toContain('shop now')
    expect(plan.caption.rules.toLowerCase()).toContain('brackets')
    expect(plan.caption.ending).toBe('Save it for someone.')
  })

  it('keeps the instruction\'s own caption request when present', () => {
    const plan = storyCaptionPlan({
      instruction: 'Daily adventures',
      asked: { rules: 'Who it is for. End with: Save it.', ending: 'Save it.' },
    })
    expect(plan.caption.rules).toContain('Who it is for')
    expect(plan.caption.ending).toBe('Save it.')
  })
})
