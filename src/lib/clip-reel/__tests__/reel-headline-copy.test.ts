/**
 * ENG-1038 — headline, caption and credit. The guard is deterministic because prompts alone have not
 * held "don't invent" before; these cases pin what it lets through and what it refuses.
 */
import { describe, expect, it, vi } from 'vitest'

const recordMock = vi.fn(async () => ({ recorded: true as const, costUsd: 0.002 }))
vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: (...a: unknown[]) => recordMock(...(a as [])) }))

import {
  withoutCreditLines,
  REEL_HEADLINE_NOTES,
  onlyCutWords,
  openingFraming,
  REEL_COPY_EXAMPLE,
  checkReelCopy,
  creditLine,
  reelCaption,
  reelCopySystem,
  reelCopyUser,
  writeReelCopy,
  usableContextLine,
  type ReelClipFacts,
} from '../reel-copy'

const FACTS: ReelClipFacts = {
  account: 'lovindubai',
  platform: 'instagram',
  postCaption: 'This Dubai delivery rider stopped to help a stranded driver on Sheikh Zayed Road 🙌',
  spokenWords: 'He just pulled over and pushed the car for ten minutes.',
  onScreenText: 'DELIVERY HERO',
  englishTranslation: '',
  storyPoint: 'A delivery rider helps a driver whose car broke down.',
  language: 'English',
  hasOwnHeadline: false,
}
const BRAND = { brandName: 'Torchlight 10', voiceBrief: 'Warm, plain, local.', guidelines: null }

describe('the credit lives in the caption only', () => {
  it('🎥 @creator on <platform>, the handle as the platform spells it', () => {
    expect(creditLine('@LovinDubai', 'instagram')).toBe('🎥 @LovinDubai on Instagram')
    expect(creditLine('gulfnews', 'tiktok')).toBe('🎥 @gulfnews on TikTok')
    expect(reelCaption('A rider helps a driver.', 'lovindubai', 'instagram')).toBe('A rider helps a driver.\n\n🎥 @lovindubai on Instagram')
    // ENG-1176 — a montage credits every creator, the lead first, each once.
    expect(reelCaption('Rain floods a car park.', 'lead', 'instagram', [{ account: '@second', platform: 'x' }, { account: 'lead', platform: 'instagram' }]))
      .toBe('Rain floods a car park.\n\n🎥 @lead on Instagram\n🎥 @second on X')
  })
})

describe('checkReelCopy — no invented names or numbers', () => {
  const evidence = `${FACTS.postCaption} ${FACTS.spokenWords} ${FACTS.onScreenText} ${FACTS.account}`

  it('lets through what the clip itself says', () => {
    expect(checkReelCopy('Video shows a delivery rider helping a stranded driver on Sheikh Zayed Road in Dubai.', evidence).ok).toBe(true)
  })

  it('refuses a name the clip never mentions', () => {
    const out = checkReelCopy('Video shows Talabat rider Ahmed helping a driver in Dubai.', evidence)
    expect(out.ok).toBe(false)
    expect(out.unsupportedNames).toEqual(expect.arrayContaining(['Talabat', 'Ahmed']))
  })

  it('refuses a number the clip never gives', () => {
    const out = checkReelCopy('Video shows a rider pushing a car for 20 minutes.', evidence)
    expect(out.unsupportedNumbers).toEqual(['20'])
  })

  it('a sentence\'s first word and ordinary capitalised words are not names', () => {
    expect(checkReelCopy('Footage appears to show a rider helping. Crowds cheer.', evidence).ok).toBe(true)
  })

  it('the brand\'s own name is allowed', () => {
    expect(checkReelCopy('Video shows a rider, as spotted by Torchlight readers.', evidence, 'Torchlight 10').ok).toBe(true)
  })

  it('an Arabic clip is checked against its English translation', () => {
    const arabic = 'محمد بن راشد يفتتح المترو Mohammed bin Rashid opens the metro line'
    expect(checkReelCopy('Video shows Mohammed bin Rashid opening the metro line.', arabic).ok).toBe(true)
  })
})

describe('checkReelCopy — review of the first version', () => {
  it('a decimal the clip gives is allowed; a small number the clip never gives is refused', () => {
    expect(checkReelCopy('Video shows a 1.5 million dirham fine.', 'fine of 1.5 million dirhams').ok).toBe(true)
    expect(checkReelCopy('Video shows a 4.5 magnitude tremor.', 'a 4.5 magnitude quake').ok).toBe(true)
    // "2026" and "15k" in the caption no longer let "5" or "20" through as substrings.
    expect(checkReelCopy('Video shows 5 cars.', 'posted 2026 views 15k').unsupportedNumbers).toEqual(['5'])
    expect(checkReelCopy('Video shows 50 bikes.', 'cost 150 dirhams').unsupportedNumbers).toEqual(['50'])
    expect(checkReelCopy('Video shows prices from AED 1,000.', 'prices from AED 1000').ok).toBe(true)
  })

  it('a name opening a sentence is checked too', () => {
    expect(checkReelCopy('Ahmed helps a driver.', 'a rider helps a driver').unsupportedNames).toEqual(['Ahmed'])
    expect(checkReelCopy('Video shows a rider. Ahmed then helps.', 'a rider helps').unsupportedNames).toEqual(['Ahmed'])
    expect(checkReelCopy('Motorists slow down to watch.', 'cars slow').ok).toBe(true)
  })

  it('a name glued on with a dash or slash is checked', () => {
    expect(checkReelCopy('Video shows a rider—Ahmed—helping.', 'a rider helping').unsupportedNames).toEqual(['Ahmed'])
    expect(checkReelCopy('Video shows a rider/Ahmed helping.', 'a rider helping').unsupportedNames).toEqual(['Ahmed'])
  })

  it('a hyphenated word is checked by its parts: "Dubai-based" needs only "Dubai"', () => {
    expect(checkReelCopy('Video shows a Dubai-based rider.', 'dubai rider').ok).toBe(true)
    expect(checkReelCopy('Video shows an Abu Dhabi-bound bus.', 'bus to abu dhabi').ok).toBe(true)
    expect(checkReelCopy('Video shows a Sharjah-based rider.', 'dubai rider').unsupportedNames).toEqual(['Sharjah'])
  })

  it('a place named only in a CamelCase hashtag or handle counts', () => {
    expect(checkReelCopy('Video shows traffic on Sheikh Zayed Road.', 'jam today #SheikhZayedRoad').ok).toBe(true)
  })
})

describe('the prompt', () => {
  it('asks for neutral, English, one complete sentence, and never repeats the on-screen words', () => {
    const system = reelCopySystem(BRAND)
    expect(system).toMatch(/NEUTRAL/)
    expect(system).toMatch(/complete English sentence/)
    expect(system).toMatch(/NEVER repeat the words already shown on screen/)
    expect(system).toContain(JSON.stringify(REEL_COPY_EXAMPLE))
    expect(system).toContain('Warm, plain, local.')
    const user = reelCopyUser(FACTS)
    expect(user).toContain('Already ON SCREEN (do not repeat): DELIVERY HERO')
    expect(reelCopyUser({ ...FACTS, hasOwnHeadline: true })).toMatch(/already shows its own headline, so yours must add context/)
    expect(reelCopyUser({ ...FACTS, showsTitle: true })).toMatch(/already shows its own title/)
    // ENG-1504 — say what happened, never "Video shows…"; a claim stays its speaker's.
    expect(system).toContain('SAY WHAT HAPPENED')
    expect(system).toContain('NEVER start with "Video shows"')
    expect(system).toContain('a claim someone')
    expect(REEL_COPY_EXAMPLE.headline).not.toMatch(/^Video shows/)
  })
})

describe('writeReelCopy', () => {
  const reply = (content: unknown, finishReason = 'stop') => ({ content: JSON.stringify(content), finishReason, model: 'm', usage: null, costUsd: 0.002, requestId: 'gen-c' })
  const params = (callModel: ReturnType<typeof vi.fn>) => ({ service: {} as never, workspaceId: 'ws-1', actorUserId: null, brand: BRAND, facts: FACTS, callModel: callModel as never })

  it('returns the headline and the caption with the credit, charged to the client', async () => {
    recordMock.mockClear()
    const call = vi.fn(async () => reply({ headline: 'A delivery rider stopping to help a stranded driver in Dubai.', summary: 'A rider pulls over on Sheikh Zayed Road to push a broken-down car.' }))
    const out = await writeReelCopy(params(call))
    expect(out.headline).toBe('A delivery rider stopping to help a stranded driver in Dubai.')
    expect(out.caption).toBe('A rider pulls over on Sheikh Zayed Road to push a broken-down car.\n\n🎥 @lovindubai on Instagram')
    expect((call.mock.calls[0] as unknown[])[2]).toMatchObject({ workspaceId: 'ws-1', tag: 'reel.copy' })
    expect(recordMock).toHaveBeenCalledWith({}, expect.objectContaining({ operation: 'reel_copy' }))
    expect(out.costRefs).toHaveLength(1)
  })

  it('ENG-1794 — a repost used as the morning\'s fallback credits the page, then the creator its caption names', async () => {
    const call = vi.fn(async () => reply({ headline: 'A delivery rider stopping to help a stranded driver in Dubai.', summary: 'A rider pulls over on Sheikh Zayed Road to push a broken-down car.' }))
    const out = await writeReelCopy({ ...params(call), facts: { ...FACTS, creditedBy: [{ account: 'realgtmofx', platform: 'instagram' as const }] } })
    expect(out.caption).toBe('A rider pulls over on Sheikh Zayed Road to push a broken-down car.\n\n🎥 @lovindubai on Instagram\n🎥 @realgtmofx on Instagram')
  })

  it('the platform\'s name is allowed; the watcher\'s own summary is NOT evidence', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(reply({ headline: 'Video going viral on Instagram shows a rider helping in Dubai.', summary: 'A rider helps.' }))
    expect((await writeReelCopy(params(call))).headline).toMatch(/Instagram/)
    const invented = vi.fn().mockResolvedValue(reply({ headline: 'Talabat rider helping in Dubai.', summary: 'A rider helps.' }))
    const withStoryName = { ...params(invented), facts: { ...FACTS, storyPoint: 'A Talabat rider helps a driver.' } }
    expect((await writeReelCopy(withStoryName)).headline).toBeNull()
  })

  it('ENG-1153 — a credit line the writer adds to its summary is dropped, not judged as a name', async () => {
    const call = vi.fn(async () => reply({ headline: 'A delivery rider helping a driver in Dubai.', summary: 'A rider pushes a broken-down car.\n\nCredit: @lovindubai' }))
    const out = await writeReelCopy(params(call))
    expect(call).toHaveBeenCalledTimes(1)
    expect(out.headline).toBe('A delivery rider helping a driver in Dubai.')
    expect(out.caption).toBe('A rider pushes a broken-down car.\n\n🎥 @lovindubai on Instagram')
  })

  it('ENG-1153 — a good headline survives a summary that invented a name; the caption takes a summary that passed', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(reply({ headline: 'A delivery rider helping a driver in Dubai.', summary: 'Talabat rider helps.' }))
      .mockResolvedValueOnce(reply({ headline: 'A Talabat rider helping.', summary: 'A rider pushes a broken-down car.' }))
    const out = await writeReelCopy(params(call))
    expect(call).toHaveBeenCalledTimes(2)
    expect(out.headline).toBe('A delivery rider helping a driver in Dubai.')
    expect(out.caption).toBe('A rider pushes a broken-down car.\n\n🎥 @lovindubai on Instagram')
    expect(out.error).toBeUndefined()
  })

  it('ENG-1153 — when no summary passes, the good headline still goes on with the neutral caption line', async () => {
    const call = vi.fn().mockResolvedValue(reply({ headline: 'A delivery rider helping a driver in Dubai.', summary: 'Talabat rider helps.' }))
    const out = await writeReelCopy(params(call))
    expect(out.headline).toBe('A delivery rider helping a driver in Dubai.')
    expect(out.caption).toBe('A video from our watch list.\n\n🎥 @lovindubai on Instagram')
  })

  it('withoutCreditLines keeps the story and drops only credit lines', () => {
    expect(withoutCreditLines('A rider helps.\n\nCredit: @lovindubai')).toBe('A rider helps.')
    expect(withoutCreditLines('A rider helps.\nVia @lovindubai')).toBe('A rider helps.')
    expect(withoutCreditLines('A rider helps.\n@lovindubai')).toBe('A rider helps.')
    expect(withoutCreditLines('Video shows a rider helping a driver.')).toBe('Video shows a rider helping a driver.')
    expect(withoutCreditLines('Source of the delay was a crash.')).toBe('Source of the delay was a crash.')
    expect(withoutCreditLines('A rider helps.\nCredit: Lovin Dubai')).toBe('A rider helps.')
    expect(withoutCreditLines('A rider helps.\n📹 Credit: @lovindubai')).toBe('A rider helps.')
    // The story stays, even when it opens with a word a credit could use.
    for (const story of ['Source: police', 'Video: CCTV', 'Footage: rescue at sea', 'Credits roll.', 'Video shows a rescue.']) {
      expect(withoutCreditLines(story)).toBe(story)
    }
  })

  it('calls the writer with reasoning off', async () => {
    const call = vi.fn(async () => reply({ headline: 'A delivery rider helping a driver in Dubai.', summary: 'A rider helps.' }))
    await writeReelCopy(params(call))
    expect((call.mock.calls[0] as unknown[])[2]).toMatchObject({ reasoning: { effort: 'none' } })
  })

  it('an invented name gets one rewrite, with the offending words named', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(reply({ headline: 'Talabat rider helping a driver in Dubai.', summary: 'A rider helps.' }))
      .mockResolvedValueOnce(reply({ headline: 'A delivery rider helping a driver in Dubai.', summary: 'A rider helps.' }))
    const out = await writeReelCopy(params(call))
    expect(call).toHaveBeenCalledTimes(2)
    expect((call.mock.calls[1] as string[])[1]).toMatch(/REFUSED: it named things the clip does not: Talabat/)
    expect(out.headline).toBe('A delivery rider helping a driver in Dubai.')
  })

  it('two invented answers give NO headline rather than an invented one, and say why', async () => {
    const call = vi.fn().mockResolvedValue(reply({ headline: 'Talabat rider Ahmed in Dubai.', summary: 'Ahmed helps.' }))
    const out = await writeReelCopy(params(call))
    expect(out.headline).toBeNull()
    expect(out.caption).toMatch(/🎥 @lovindubai on Instagram$/)
    expect(out.error).toBe('No headline: every headline written named something the video does not show.')
  })

  it('a headline over 90 characters is sent back once with the count named', async () => {
    const long = 'A delivery rider stopping to help a stranded driver in Dubai on a very busy and very hot day.'
    const call = vi.fn()
      .mockResolvedValueOnce(reply({ headline: long, summary: 'A rider helps.' }))
      .mockResolvedValueOnce(reply({ headline: 'A delivery rider helping a driver in Dubai.', summary: 'A rider helps.' }))
    const out = await writeReelCopy(params(call))
    expect((call.mock.calls[1] as string[])[1]).toMatch(/has 93 characters and 19 words; cut it to under 70 characters by removing words/)
    expect(out.headline).toBe('A delivery rider helping a driver in Dubai.')
  })

  it('emoji in the answer are stripped from the headline', async () => {
    const call = vi.fn(async () => reply({ headline: 'Video shows a rider helping a driver in Dubai 🙌', summary: 'A rider helps.' }))
    expect((await writeReelCopy(params(call))).headline).toBe('Video shows a rider helping a driver in Dubai')
  })

  it('a truncated answer is not used', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(reply({ headline: 'Video shows a rider', summary: 'A' }, 'length'))
      .mockResolvedValueOnce(reply({ headline: 'Video shows a rider helping a driver in Dubai.', summary: 'A rider helps.' }))
    expect((await writeReelCopy(params(call))).headline).toBe('Video shows a rider helping a driver in Dubai.')
  })
})


/* 7 Oct, production: one of three morning videos lost its headline AND its caption to two 90+ answers. */
describe('writeReelCopy — headlines that are too long (7 Oct)', () => {
  const reply = (content: unknown, finishReason = 'stop') => ({ content: JSON.stringify(content), finishReason, model: 'm', usage: null, costUsd: 0.001, requestId: 'gen-s' })
  const params = (callModel: ReturnType<typeof vi.fn>) => ({ service: {} as never, workspaceId: 'ws-1', actorUserId: null, brand: BRAND, facts: FACTS, callModel: callModel as never })
  const LONG = 'A delivery rider stopping on Sheikh Zayed Road to push a stranded driver for ten minutes.'
  const SUMMARY = 'A rider pulls over on Sheikh Zayed Road to push a broken-down car.'

  it('asks the writer to aim for about 70 characters', () => {
    expect(reelCopySystem(BRAND)).toMatch(/Aim for about 70 characters; it must NEVER be over 14 words or 90 characters/)
  })

  it('two answers that were only too long: one shortening pass, by cutting words, keeps the headline and the caption', async () => {
    recordMock.mockClear()
    const call = vi.fn()
      .mockResolvedValueOnce(reply({ headline: LONG, summary: SUMMARY }))
      .mockResolvedValueOnce(reply({ headline: LONG, summary: SUMMARY }))
      .mockResolvedValueOnce(reply({ headline: 'A delivery rider stopping to push a stranded driver.' }))
    const out = await writeReelCopy(params(call))
    expect(call).toHaveBeenCalledTimes(3)
    expect(out.headline).toBe('A delivery rider stopping to push a stranded driver.')
    expect(out.caption).toBe(`${SUMMARY}\n\n🎥 @lovindubai on Instagram`)
    expect(recordMock).toHaveBeenLastCalledWith({}, expect.objectContaining({ operation: 'reel_copy_shorten' }))
    expect(out.costRefs).toHaveLength(3)
  })

  it('a "shortened" headline that adds a word is refused: no headline, but the caption is kept', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(reply({ headline: LONG, summary: SUMMARY }))
      .mockResolvedValueOnce(reply({ headline: LONG, summary: SUMMARY }))
      .mockResolvedValueOnce(reply({ headline: 'Video shows a heroic rider rescuing a driver.' }))
    const out = await writeReelCopy(params(call))
    expect(out.headline).toBeNull()
    expect(out.caption).toBe(`${SUMMARY}\n\n🎥 @lovindubai on Instagram`)
    expect(out.error).toBe(REEL_HEADLINE_NOTES.tooLong)
  })

  it('no shortening pass when the slot has no room for it', async () => {
    const call = vi.fn().mockResolvedValue(reply({ headline: LONG, summary: SUMMARY }))
    let asked = 0
    const out = await writeReelCopy({ ...params(call), mayRetry: () => ++asked < 2 })
    expect(call).toHaveBeenCalledTimes(2)
    expect(out.headline).toBeNull()
  })

  it('a writer call that throws shows a plain sentence on the card, never the raw error', async () => {
    const call = vi.fn().mockRejectedValue(new Error('ECONNRESET socket hang up'))
    const out = await writeReelCopy(params(call))
    expect(out.error).toBe(REEL_HEADLINE_NOTES.unusable)
  })

  it('onlyCutWords: cutting is fine; a new word is not, the old "Video shows" framing included (ENG-1504)', () => {
    expect(onlyCutWords('Video shows a rider pushing a car.', 'Video shows a rider on Sheikh Zayed Road pushing a car for ten minutes.')).toBe(true)
    expect(onlyCutWords('Footage appears to show a rider pushing a car.', 'A rider pushing a car on Sheikh Zayed Road.')).toBe(false)
    expect(onlyCutWords('Video shows a hero rider pushing a car.', 'Video shows a rider pushing a car.')).toBe(false)
  })

  it('onlyCutWords: a cut that changes the claim is refused', () => {
    // Dropping a negation flips the claim.
    expect(onlyCutWords('Video shows police arresting the driver.', 'Video does not show police arresting the driver.')).toBe(false)
    // Dropping the hedge turns "appears to" into a flat claim.
    expect(onlyCutWords('Video shows a man stealing a phone.', 'Footage appears to show a man stealing a phone in a mall.')).toBe(false)
    expect(onlyCutWords('Footage appears to show a man stealing a phone.', 'Footage appears to show a man stealing a phone in a mall.')).toBe(true)
    // A number may not be cut down to part of itself.
    expect(onlyCutWords('Video shows a 5 km queue at the border.', 'Video shows a 1.5 km queue at the border crossing.')).toBe(false)
    expect(onlyCutWords('Video shows a 1.5 km queue.', 'Video shows a 1.5 km queue at the border crossing.')).toBe(true)
    // Reordering the long headline's words is not cutting.
    expect(onlyCutWords('Video shows the car pushing a rider.', 'Video shows a rider pushing the car.')).toBe(false)
    // Connective words are no longer free to add.
    expect(onlyCutWords('Video shows a rider with a car.', 'Video shows a rider pushing a car.')).toBe(false)
  })
})


describe('ENG-1504 (Andre, 21 Oct) — reel headlines say what happened', () => {
  const reply = (content: unknown) => ({ content: JSON.stringify(content), finishReason: 'stop', model: 'm', usage: null, costUsd: 0.002, requestId: 'gen-c' })
  const params = (callModel: ReturnType<typeof vi.fn>, facts = FACTS) => ({ service: {} as never, workspaceId: 'ws-1', actorUserId: null, brand: BRAND, facts, callModel: callModel as never })

  it('openingFraming: how it was filmed, not what happened', () => {
    for (const framed of ['Video shows a rider helping.', 'Footage appears to show a crash.', 'This video captures a rescue.', 'Watch as a rider helps.', 'Clip of a rider helping.', 'Viral video shows a rescue.']) {
      expect(openingFraming(framed)).toBe(true)
    }
    for (const plain of ['A delivery rider pushes a stranded car on Sheikh Zayed Road.', 'Videos of the parade went viral overnight.', 'Watchmakers gather in Dubai.']) {
      expect(openingFraming(plain)).toBe(false)
    }
  })

  it('a headline that opens on "Video shows…" is sent back once, told to start with what happened', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(reply({ headline: 'Video shows a delivery rider helping a driver in Dubai.', summary: 'A rider helps.' }))
      .mockResolvedValueOnce(reply({ headline: 'A delivery rider helps a stranded driver in Dubai.', summary: 'A rider helps.' }))
    const out = await writeReelCopy(params(call))
    expect((call.mock.calls[1] as string[])[1]).toContain('start with what happened')
    expect(out.headline).toBe('A delivery rider helps a stranded driver in Dubai.')
  })

  it('two framed answers: the first is kept rather than no headline at all', async () => {
    const call = vi.fn().mockResolvedValue(reply({ headline: 'Video shows a delivery rider helping a driver in Dubai.', summary: 'A rider helps.' }))
    const out = await writeReelCopy(params(call))
    expect(call).toHaveBeenCalledTimes(2)
    expect(out.headline).toBe('Video shows a delivery rider helping a driver in Dubai.')
  })

  it('a clip that shows its own TITLE gets no headline on top; the caption is still written, in one call', async () => {
    const call = vi.fn(async () => reply({ headline: 'Video shows a delivery rider helping a stranded driver in Dubai on a very busy road.', summary: 'A rider pushes a broken-down car.' }))
    const out = await writeReelCopy(params(call, { ...FACTS, showsTitle: true }))
    expect(out.headline).toBeNull()
    expect(out.error).toBe(REEL_HEADLINE_NOTES.ownHeadline)
    expect(out.caption).toContain('A rider pushes a broken-down car.')
    expect(call).toHaveBeenCalledTimes(1)
  })
})


describe('ENG-1504 review — only a clip\'s own TITLE drops the headline', () => {
  const reply = (content: unknown) => ({ content: JSON.stringify(content), finishReason: 'stop', model: 'm', usage: null, costUsd: 0.002, requestId: 'gen-c' })
  it('a clip with other on-screen text (a lower third, a score bar) still gets a headline', async () => {
    const call = vi.fn(async () => reply({ headline: 'A delivery rider helps a stranded driver in Dubai.', summary: 'A rider pushes a broken-down car.' }))
    const out = await writeReelCopy({ service: {} as never, workspaceId: 'ws-1', actorUserId: null, brand: BRAND, facts: { ...FACTS, hasOwnHeadline: true }, callModel: call as never })
    expect(out.headline).toBe('A delivery rider helps a stranded driver in Dubai.')
  })
})

describe('ENG-1625 — the line of context under the headline', () => {
  const evidence = `${FACTS.postCaption} ${FACTS.spokenWords} ${FACTS.onScreenText} ${FACTS.account}`
  const reply = (content: unknown) => ({ content: JSON.stringify(content), finishReason: 'stop', model: 'm', usage: null, costUsd: 0.002, requestId: 'gen-c' })
  const params = (callModel: ReturnType<typeof vi.fn>, facts: ReelClipFacts = FACTS) => ({ service: {} as never, workspaceId: 'ws-1', actorUserId: null, brand: BRAND, facts, callModel: callModel as never })
  const HEADLINE = 'A delivery rider stops to help a stranded driver in Dubai.'

  it('keeps a short line drawn from the clip\'s own words', () => {
    expect(usableContextLine('He pushed the car for ten minutes on Sheikh Zayed Road.', HEADLINE, evidence)).toBe('He pushed the car for ten minutes on Sheikh Zayed Road.')
  })

  it('drops a line that invents, repeats the headline, runs long, frames the video or tags someone', () => {
    expect(usableContextLine('Talabat says the rider will get a bonus.', HEADLINE, evidence)).toBeNull()
    expect(usableContextLine(HEADLINE.toUpperCase(), HEADLINE, evidence)).toBeNull()
    expect(usableContextLine('He just pulled over and pushed the car for ten minutes while everyone else drove past him.', HEADLINE, evidence)).toBeNull()
    expect(usableContextLine('Video shows the rider pushing the car.', HEADLINE, evidence)).toBeNull()
    expect(usableContextLine('Filmed by @lovindubai.', HEADLINE, evidence)).toBeNull()
    expect(usableContextLine('', HEADLINE, evidence)).toBeNull()
    expect(usableContextLine(42, HEADLINE, evidence)).toBeNull()
  })

  it('the writer is asked for it, and returns it with the headline', async () => {
    expect(reelCopySystem(BRAND)).toContain('CONTEXT')
    expect(REEL_COPY_EXAMPLE).toHaveProperty('context')
    const call = vi.fn(async () => reply({ headline: HEADLINE, context: 'He pushed the car for ten minutes.', summary: 'A rider pushes a broken-down car.' }))
    const out = await writeReelCopy(params(call))
    expect(out.headline).toBe(HEADLINE)
    expect(out.context).toBe('He pushed the car for ten minutes.')
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('a faulty line is dropped without paying for another attempt; the headline stays', async () => {
    const call = vi.fn(async () => reply({ headline: HEADLINE, context: 'Talabat will reward him.', summary: 'A rider pushes a broken-down car.' }))
    const out = await writeReelCopy(params(call))
    expect(out.headline).toBe(HEADLINE)
    expect(out.context).toBeNull()
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('a cut-off answer keeps no line (a repaired half sentence)', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce({ ...reply({ headline: HEADLINE, context: 'He tells them it is his', summary: 'A rider helps.' }), finishReason: 'length' })
      .mockResolvedValueOnce(reply({ headline: HEADLINE, summary: 'A rider pushes a broken-down car.' }))
    const out = await writeReelCopy(params(call))
    expect(out.headline).toBe(HEADLINE)
    expect(out.context).toBeNull()
  })

  it('no headline on the video, no line under it', async () => {
    const call = vi.fn(async () => reply({ headline: HEADLINE, context: 'He pushed the car for ten minutes.', summary: 'A rider pushes a broken-down car.' }))
    const out = await writeReelCopy(params(call, { ...FACTS, showsTitle: true }))
    expect(out.headline).toBeNull()
    expect(out.context).toBeNull()
  })
})

describe('ENG-1628 — a clip with its own title: the writer leaves the headline empty, as told', () => {
  const reply = (content: unknown) => ({ content: JSON.stringify(content), finishReason: 'stop', model: 'm', usage: null, costUsd: 0.002, requestId: 'gen-c' })
  const params = (callModel: ReturnType<typeof vi.fn>, facts: ReelClipFacts) => ({ service: {} as never, workspaceId: 'ws-1', actorUserId: null, brand: BRAND, facts, callModel: callModel as never })

  it('an empty headline keeps the summary as the caption, in one call (production: 9 of 10 fell back to the neutral line)', async () => {
    const call = vi.fn(async () => reply({ headline: '', summary: 'A rider pushes a broken-down car on Sheikh Zayed Road.' }))
    const out = await writeReelCopy(params(call, { ...FACTS, showsTitle: true }))
    expect(out.headline).toBeNull()
    expect(out.caption).toBe('A rider pushes a broken-down car on Sheikh Zayed Road.\n\n🎥 @lovindubai on Instagram')
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('a summary that invents is sent back once, and the rewrite is kept', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(reply({ headline: '', summary: 'Talabat rider Ahmed pushes a car.' }))
      .mockResolvedValueOnce(reply({ headline: '', summary: 'A rider pushes a broken-down car.' }))
    const out = await writeReelCopy(params(call, { ...FACTS, showsTitle: true }))
    expect(call).toHaveBeenCalledTimes(2)
    expect(String(call.mock.calls[1][1])).toMatch(/Talabat/)
    expect(out.summary).toBe('A rider pushes a broken-down car.')
    expect(out.error).toBe(REEL_HEADLINE_NOTES.ownHeadline)
  })

  it('an empty summary is still unusable', async () => {
    const call = vi.fn(async () => reply({ headline: '', summary: '' }))
    const out = await writeReelCopy(params(call, { ...FACTS, showsTitle: true }))
    expect(out.summary).toBe('A video from our watch list.')
  })

  it('a clip WITHOUT its own title still needs a headline', async () => {
    const call = vi.fn(async () => reply({ headline: '', summary: 'A rider pushes a broken-down car.' }))
    const out = await writeReelCopy(params(call, FACTS))
    expect(out.headline).toBeNull()
    expect(out.error).toBe(REEL_HEADLINE_NOTES.unusable)
  })

  it('an audience word opening a sentence is not a name ("Guests can choose…", production 24 Oct)', () => {
    const evidence = 'VOX MOONLIGHT has reopened for the winter season with bean bags, loungers and private cabanas. Where: Galleria Mall'
    expect(checkReelCopy('VOX MOONLIGHT reopens at Galleria Mall. Guests can choose bean bags, loungers or private cabanas.', evidence).ok).toBe(true)
    expect(checkReelCopy('VOX MOONLIGHT reopens at Galleria Mall. Emaar runs it.', evidence).unsupportedNames).toEqual(['Emaar'])
  })
})
