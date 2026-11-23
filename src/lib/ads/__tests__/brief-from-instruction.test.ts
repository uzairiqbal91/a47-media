import { describe, expect, it, vi } from 'vitest'
import {
  briefFromInstruction,
  instructionBriefSystemPrompt,
  instructionBriefUserPrompt,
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

  it('tells the model to copy the operator, invent nothing, and leave captions and channels out', () => {
    const system = instructionBriefSystemPrompt()
    expect(system).toContain('Copy the operator\'s words. Invent nothing. Leave a field out when the instruction does not say it.')
    expect(system).toMatch(/Ignore anything about the post caption/)
    expect(system).toMatch(/Never an artist or a song/)
    expect(instructionBriefUserPrompt(SLOW_GREEN, 'reel')).toContain('organic Reel')
    expect(instructionBriefUserPrompt(SLOW_GREEN, 'reel')).toContain(SLOW_GREEN)
  })
})
