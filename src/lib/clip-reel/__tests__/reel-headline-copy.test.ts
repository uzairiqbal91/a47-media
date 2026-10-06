/**
 * ENG-1038 — headline, caption and credit. The guard is deterministic because prompts alone have not
 * held "don't invent" before; these cases pin what it lets through and what it refuses.
 */
import { describe, expect, it, vi } from 'vitest'

const recordMock = vi.fn(async () => ({ recorded: true as const, costUsd: 0.002 }))
vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: (...a: unknown[]) => recordMock(...(a as [])) }))

import {
  REEL_COPY_EXAMPLE,
  checkReelCopy,
  creditLine,
  reelCaption,
  reelCopySystem,
  reelCopyUser,
  writeReelCopy,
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
  hasOwnHeadline: true,
}
const BRAND = { brandName: 'Torchlight 10', voiceBrief: 'Warm, plain, local.', guidelines: null }

describe('the credit lives in the caption only', () => {
  it('🎥 @creator on <platform>, the handle as the platform spells it', () => {
    expect(creditLine('@LovinDubai', 'instagram')).toBe('🎥 @LovinDubai on Instagram')
    expect(creditLine('gulfnews', 'tiktok')).toBe('🎥 @gulfnews on TikTok')
    expect(reelCaption('A rider helps a driver.', 'lovindubai', 'instagram')).toBe('A rider helps a driver.\n\n🎥 @lovindubai on Instagram')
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
    expect(user).toMatch(/already shows its own headline/)
  })
})

describe('writeReelCopy', () => {
  const reply = (content: unknown, finishReason = 'stop') => ({ content: JSON.stringify(content), finishReason, model: 'm', usage: null, costUsd: 0.002, requestId: 'gen-c' })
  const params = (callModel: ReturnType<typeof vi.fn>) => ({ service: {} as never, workspaceId: 'ws-1', actorUserId: null, brand: BRAND, facts: FACTS, callModel: callModel as never })

  it('returns the headline and the caption with the credit, charged to the client', async () => {
    recordMock.mockClear()
    const call = vi.fn(async () => reply({ headline: 'Video shows a delivery rider stopping to help a stranded driver in Dubai.', summary: 'A rider pulls over on Sheikh Zayed Road to push a broken-down car.' }))
    const out = await writeReelCopy(params(call))
    expect(out.headline).toBe('Video shows a delivery rider stopping to help a stranded driver in Dubai.')
    expect(out.caption).toBe('A rider pulls over on Sheikh Zayed Road to push a broken-down car.\n\n🎥 @lovindubai on Instagram')
    expect((call.mock.calls[0] as unknown[])[2]).toMatchObject({ workspaceId: 'ws-1', tag: 'reel.copy' })
    expect(recordMock).toHaveBeenCalledWith({}, expect.objectContaining({ operation: 'reel_copy' }))
    expect(out.costRefs).toHaveLength(1)
  })

  it('the platform\'s name is allowed; the watcher\'s own summary is NOT evidence', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(reply({ headline: 'Video going viral on Instagram shows a rider helping in Dubai.', summary: 'A rider helps.' }))
    expect((await writeReelCopy(params(call))).headline).toMatch(/Instagram/)
    const invented = vi.fn().mockResolvedValue(reply({ headline: 'Video shows Talabat rider helping in Dubai.', summary: 'A rider helps.' }))
    const withStoryName = { ...params(invented), facts: { ...FACTS, storyPoint: 'A Talabat rider helps a driver.' } }
    expect((await writeReelCopy(withStoryName)).headline).toBeNull()
  })

  it('calls the writer with reasoning off', async () => {
    const call = vi.fn(async () => reply({ headline: 'Video shows a delivery rider helping a driver in Dubai.', summary: 'A rider helps.' }))
    await writeReelCopy(params(call))
    expect((call.mock.calls[0] as unknown[])[2]).toMatchObject({ reasoning: { effort: 'none' } })
  })

  it('an invented name gets one rewrite, with the offending words named', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(reply({ headline: 'Video shows Talabat rider helping a driver in Dubai.', summary: 'A rider helps.' }))
      .mockResolvedValueOnce(reply({ headline: 'Video shows a delivery rider helping a driver in Dubai.', summary: 'A rider helps.' }))
    const out = await writeReelCopy(params(call))
    expect(call).toHaveBeenCalledTimes(2)
    expect((call.mock.calls[1] as string[])[1]).toMatch(/REFUSED: it named things the clip does not: Talabat/)
    expect(out.headline).toBe('Video shows a delivery rider helping a driver in Dubai.')
  })

  it('two invented answers give NO headline rather than an invented one, and say why', async () => {
    const call = vi.fn().mockResolvedValue(reply({ headline: 'Video shows Talabat rider Ahmed in Dubai.', summary: 'Ahmed helps.' }))
    const out = await writeReelCopy(params(call))
    expect(out.headline).toBeNull()
    expect(out.caption).toMatch(/🎥 @lovindubai on Instagram$/)
    expect(out.error).toMatch(/named something the clip does not show/)
  })

  it('a headline over 90 characters is sent back once with the count named', async () => {
    const long = 'Video shows a delivery rider stopping to help a stranded driver in Dubai on a very busy day.'
    const call = vi.fn()
      .mockResolvedValueOnce(reply({ headline: long, summary: 'A rider helps.' }))
      .mockResolvedValueOnce(reply({ headline: 'Video shows a delivery rider helping a driver in Dubai.', summary: 'A rider helps.' }))
    const out = await writeReelCopy(params(call))
    expect((call.mock.calls[1] as string[])[1]).toMatch(/characters; the most is 90/)
    expect(out.headline).toBe('Video shows a delivery rider helping a driver in Dubai.')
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
