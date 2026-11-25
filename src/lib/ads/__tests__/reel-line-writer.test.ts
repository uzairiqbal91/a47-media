import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AD_VIDEO_TEMPLATES, REEL_DEFAULT_LINES, adReelLines } from '@/lib/ads/ad-templates'
import {
  REEL_LINE_KEYS,
  checkReelLine,
  recentReelHooks,
  reelLineSystemPrompt,
  reelLineUserPrompt,
  writeReelLines,
  type ReelLineRequest,
} from '@/lib/ads/reel-line-writer'

const request = (over: Partial<ReelLineRequest> = {}): ReelLineRequest => ({
  instruction: 'One 15 second Reel for Sole Press sneakers. Nothing loud: no hype and no drop-day talk.',
  product: 'Sole Press sneakers',
  voice: { sound: 'Relaxed, minimal, assured.', audience: 'People in tech roles.', avoid: 'Nothing loud. No exclamation marks.' },
  avoid: ['hype', 'drop-day talk', 'comfort claims'],
  rules: { bans: [], wordsToAvoid: ['must-have'] },
  given: {},
  recentHooks: ['What finishes a simple outfit?'],
  ...over,
})
const GOOD = { hook: 'One pair. Two ways to wear it.', promise: 'Under denim and tailoring.', rehook: 'Clean stitching, up close.', send: 'Save it or send it to someone.' }

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => vi.restoreAllMocks())

describe('ENG-2341 writeReelLines', () => {
  it('writes the four lines from the instruction, the voice and the never lists, in one call', async () => {
    const call = vi.fn(async (_system: string, _user: string) => `\`\`\`json\n${JSON.stringify(GOOD)}\n\`\`\``)
    expect(await writeReelLines(request(), { call })).toEqual(GOOD)
    expect(call).toHaveBeenCalledOnce()
    const [system, user] = call.mock.calls[0]!
    expect(system).toContain('Never invent a fact.')
    for (const part of ['Nothing loud: no hype and no drop-day talk.', 'Relaxed, minimal, assured.', 'hype; drop-day talk; comfort claims; must-have', 'What finishes a simple outfit?']) {
      expect(user).toContain(part)
    }
  })

  it('keeps the given lines, asks only for the rest, and never returns a given key', async () => {
    const call = vi.fn(async (_system: string, _user: string) => JSON.stringify(GOOD))
    const given = { hook: 'Pour it at camp.', send: 'Save it or send it to someone.' }
    expect(await writeReelLines(request({ given }), { call })).toEqual({ promise: GOOD.promise, rehook: GOOD.rehook })
    const user = call.mock.calls[0]![1]
    expect(user).toContain('- hook: Pour it at camp.')
    expect(user.slice(user.indexOf('Write:'))).not.toMatch(/- (hook|send):/)
  })

  it('asks nothing when every line is given', async () => {
    const call = vi.fn(async () => '{}')
    expect(await writeReelLines(request({ given: GOOD }), { call })).toEqual({})
    expect(call).not.toHaveBeenCalled()
  })

  it('asks once more for the refused lines only, saying why, and leaves out one that fails twice', async () => {
    const call = vi.fn(async (_system: string, _user: string) => '')
      .mockResolvedValueOnce(JSON.stringify({ ...GOOD, hook: 'Wait, you need to see this.', rehook: 'The must-have detail.' }))
      .mockResolvedValueOnce(JSON.stringify({ hook: 'The quiet pair.', rehook: 'Still a must-have detail.' }))
    expect(await writeReelLines(request(), { call })).toEqual({ ...GOOD, hook: 'The quiet pair.', rehook: undefined })
    const second = call.mock.calls[1]![1]
    expect(second).toContain('would fit any brand')
    expect(second).toContain('must-have')
    expect(second.slice(second.indexOf('Write:'))).not.toMatch(/- (promise|send):/)
    expect(call).toHaveBeenCalledTimes(2)
  })

  it('both attempts share one deadline', async () => {
    const call = vi.fn(() => new Promise<string>(() => {}))
    const before = Date.now()
    expect(await writeReelLines(request(), { call, timeoutMs: 40 })).toEqual({})
    expect(Date.now() - before).toBeLessThan(1000)
    expect(call).toHaveBeenCalledOnce()
  })

  it('never throws: bad JSON, an error, a timeout or no model key writes nothing', async () => {
    expect(await writeReelLines(request(), { call: async () => 'no json here' })).toEqual({})
    expect(await writeReelLines(request(), { call: async () => { throw new Error('boom') } })).toEqual({})
    expect(await writeReelLines(request(), { call: () => new Promise(() => {}), timeoutMs: 5 })).toEqual({})
    vi.stubEnv('OPENROUTER_API_KEY', '')
    expect(await writeReelLines(request())).toEqual({})
    vi.unstubAllEnvs()
  })
})

describe('checkReelLine', () => {
  const problem = (line: unknown, over: Partial<ReelLineRequest> = {}, key: 'hook' | 'promise' = 'hook', others: string[] = []) => {
    const checked = checkReelLine(line, key, request(over), others)
    return 'problem' in checked ? checked.problem : null
  }

  it('refuses every stock line of every template, and lines that fit any brand', () => {
    const stock = [...Object.values(REEL_DEFAULT_LINES), ...AD_VIDEO_TEMPLATES.flatMap((template) => Object.values(adReelLines(template)))]
    for (const line of stock) expect(problem(line, {}, 'promise'), line).not.toBeNull()
    for (const line of ['Wait, you need to see this.', 'Wait for it.', 'Stay till the end.', 'Keep watching.']) expect(problem(line), line).toMatch(/any brand/)
  })

  it('refuses a recent opening whatever its case or punctuation, a repeated line, and what the brand or instruction rules out', () => {
    expect(problem('what finishes a simple outfit')).toMatch(/recent Reel/)
    expect(problem('What finishes a simple outfit?', {}, 'promise')).toBeNull()
    expect(problem('Under denim.', {}, 'promise', ['Under denim'])).toMatch(/repeats/)
    expect(problem('All the hype, none of the noise.')).toMatch(/rules out/)
    expect(problem('A must-have pair.')).toMatch(/avoids/)
    expect(problem('One quiet pair!')).not.toBeNull()
    expect(problem('One quiet pair!', { voice: null, rules: { bans: ['exclamation_marks'], wordsToAvoid: [] } })).toMatch(/exclamation/)
  })

  it('a ruled-out word inside another word is not a match, its plural is', () => {
    expect(problem('A hyperlocal pair.')).toBeNull()
    expect(problem('One shot of espresso.', { rules: { bans: [], wordsToAvoid: ['hot'] } })).toBeNull()
    expect(problem('The price of a calm hour.', { avoid: ['prices'] })).toMatch(/rules out/)
    expect(problem('A calm hour — at home.', { rules: { bans: [], wordsToAvoid: ['—'] } })).toMatch(/avoids/)
  })

  it('refuses numbers, claims, emoji, hashtags and long lines', () => {
    for (const line of ['24 hours of calm.', 'The best pair.', 'A quiet pair 👟', 'A quiet pair #sole', 'One two three four five six seven eight nine ten eleven.', 7, '']) {
      expect(problem(line), String(line)).not.toBeNull()
    }
  })

  it('ENG-2351: refuses a writer direction copied as a Reel line', () => {
    expect(problem('End with a send line and a question.', {}, 'promise')).toMatch(/direction/)
    expect(checkReelLine('End with a send line and a question.', 'send', request(), [])).toMatchObject({
      problem: expect.stringMatching(/direction/),
    })
    expect(checkReelLine('Save it or send it to someone.', 'send', request(), [])).toEqual({
      line: 'Save it or send it to someone.',
    })
  })
})

describe('recentReelHooks', () => {
  function client(result: { data?: unknown; error?: { message: string } | null }) {
    const eq = vi.fn()
    const chain: Record<string, unknown> = {}
    for (const name of ['select', 'eq', 'not', 'order']) chain[name] = (...args: unknown[]) => { eq(name, ...args); return chain }
    chain.limit = async (...args: unknown[]) => { eq('limit', ...args); return { data: null, error: null, ...result } }
    return { client: { from: () => chain } as unknown as SupabaseClient, eq }
  }

  it('reads the brand\'s own opening lines, once each', async () => {
    const { client: db, eq } = client({ data: [
      { beats: [{ role: 'hook', text: 'One.' }, { role: 'send', text: 'Save it.' }] },
      { beats: [{ role: 'hook', text: 'One.' }] },
      { beats: null },
      { beats: [{ role: 'promise', text: 'No hook here.' }] },
    ] })
    expect(await recentReelHooks(db, 'ws-1')).toEqual(['One.'])
    expect(eq.mock.calls).toEqual([
      ['select', 'beats:options->adCaptions->beats'],
      ['eq', 'client_workspace_id', 'ws-1'],
      ['not', 'options->adCaptions', 'is', null],
      ['order', 'created_at', { ascending: false }],
      ['limit', 12],
    ])
  })

  it('a failed read is none', async () => {
    expect(await recentReelHooks(client({ error: { message: 'down' } }).client, 'ws-1')).toEqual([])
  })
})

it('every key has a job in the prompt', () => {
  const user = reelLineUserPrompt(request(), REEL_LINE_KEYS)
  for (const key of REEL_LINE_KEYS) expect(user).toContain(`- ${key}: `)
  expect(reelLineSystemPrompt()).toContain('10 words and 60 characters')
  expect(reelLineSystemPrompt()).toContain('Never copy a direction onto the screen')
})
