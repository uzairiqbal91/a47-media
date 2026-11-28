/**
 * @vitest-environment node
 *
 * ENG-2303: an ad automation run with a caption request writes the post caption through make_ad, for
 * the started video and the automation's brand. A caption write that fails leaves the run's result and
 * its charge exactly as they are without one.
 */
import { describe, expect, it, vi } from 'vitest'
import type { AdHookRequest } from '@/lib/ads/ad-hook-writer'
import type { AdProductFacts } from '@/lib/ads/ads-from-product-link'
import type { InstructionBriefResult } from '@/lib/ads/brief-from-instruction'
import { executeAdAutomation } from '@/lib/automation/run-ad'
import { makeAd, type MakeAdDeps } from '@/lib/mcp/make-ad'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'
import type { WorkspaceBilling } from '@/lib/usage/workspace-payer'

const WS = '22222222-2222-4222-8222-222222222222'
const PAYER = '33333333-3333-4333-8333-333333333333'
const USER = '11111111-1111-4111-8111-111111111111'
const PRODUCT_URL = 'https://stemandsunday.example/products/sunday-bunch'
const FACTS: AdProductFacts = { product: 'The Sunday Bunch', imageUrl: 'https://www.allbirds.com/matcha.jpg' }
const INSTRUCTION = 'One 15 second ad for the Sunday Bunch. No prices. Write the Instagram caption and save it on the piece: '
  + 'who it is for, the stems, one care line. End with: Save it or send it to someone.'
const CAPTION = { rules: 'Who it is for, the stems, one care line.', ending: 'Save it or send it to someone.' }

const BILLING: WorkspaceBilling = {
  workspaceId: WS,
  paidBy: 'a47',
  a47Reason: 'test_workspace',
  billingPublisherId: null,
  chargeTo: null,
  actorUserId: USER,
  actorIsStaff: true,
  actorHasUnlimitedUsage: false,
}

const writes: { table: string; row: Record<string, unknown> }[] = []

function client() {
  return {
    from: (table: string) => ({
      update: (row: Record<string, unknown>) => {
        writes.push({ table, row })
        const done = { error: null, eq: () => done, then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve({ error: null })) }
        return done
      },
      insert: async (row: Record<string, unknown>) => {
        writes.push({ table, row })
        return { error: null }
      },
    }),
  }
}

function deps(read: InstructionBriefResult, writePostCaption: MakeAdDeps['writePostCaption']) {
  const starts: McpVideoStartInput[] = []
  const makeAdDeps: MakeAdDeps = {
    readFacts: async () => ({ ok: true as const, facts: FACTS }),
    loadBrand: async () => null,
    loadVoice: async () => ({ voice: { sound: 'Warm and plain.' }, palette: [] }),
    loadMusic: async () => null,
    writeHooks: async (request: AdHookRequest) => ({ hooks: request.slots.map(() => null), benefits: request.slots.map(() => []) }),
    startOne: async (_publisher: string, input: McpVideoStartInput) => {
      starts.push(input)
      return { text: 'Video started.', item: { id: 'gen-1', type: 'video', status: 'processing', title: input.prompt } as never }
    },
    saveCaptions: async () => {},
    saveProductImage: async () => ({ ok: true as const, id: '44444444-4444-4444-8444-444444444444' }),
    queueCheck: async () => false,
    autoCheckMode: () => 'off' as const,
    saveWorkspace: async () => {},
    readInstruction: async () => read,
    writePostCaption,
  }
  return { makeAdDeps, starts }
}

async function runOnce(read: InstructionBriefResult, writePostCaption: MakeAdDeps['writePostCaption']) {
  const { makeAdDeps, starts } = deps(read, writePostCaption)
  const brand = { ok: true as const, workspaceId: WS, name: 'Stem & Sunday' }
  // The automation already holds its confirmed price: the quote make_ad gives for this ad.
  const quote = await makeAd(PAYER, { productUrl: PRODUCT_URL, workspaceId: WS, instruction: INSTRUCTION }, {
    ...makeAdDeps,
    chooseBrand: async () => brand,
  })
  const cents = Number(/confirmedUsageCents: (\d+)/.exec(quote.text ?? '')?.[1])
  const chargeUsage = vi.fn(async () => ({ status: 'ok' }) as never)
  const result = await executeAdAutomation(client() as never, {
    automationId: '99999999-9999-4999-8999-999999999999',
    ownerUserId: USER,
    workspaceId: WS,
    name: 'Sunday Bunch ad',
    publisherId: PAYER,
    claimedAt: '2026-11-23T09:00:00.000Z',
    fields: { productUrl: PRODUCT_URL, template: null, style: null, durationSec: null, confirmedRunCents: cents, instruction: INSTRUCTION },
    billing: BILLING,
  }, {
    makeAdDeps,
    chooseBrand: async () => brand,
    countActive: async () => 0,
    chargeUsage,
  })
  return { result, starts, chargeUsage, cents }
}

describe('ENG-2303 ad automation run writes the post caption', () => {
  it('saves the caption for the started video in the automation\'s brand; a failing write changes nothing else', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const saves = vi.fn(async () => ({ saved: true }))
    const withCaption = await runOnce({ ok: true, brief: { caption: CAPTION } }, saves)
    expect(withCaption.result).toEqual({ ok: true, generationId: 'gen-1' })
    expect(saves).toHaveBeenCalledOnce()
    expect(saves).toHaveBeenCalledWith(expect.objectContaining({ generationId: 'gen-1', workspaceId: WS, caption: CAPTION, brandName: 'Stem & Sunday' }))

    const throws = vi.fn(async () => { throw new Error('OpenRouter 502') })
    const failing = await runOnce({ ok: true, brief: { caption: CAPTION } }, throws)
    const none = vi.fn(async () => ({ saved: true }))
    const without = await runOnce({ ok: true, brief: {} }, none)
    expect(throws).toHaveBeenCalledOnce()
    // ENG-2406: a brief with no caption request still gets one, from the brand voice.
    expect(none).toHaveBeenCalledOnce()
    expect(none).toHaveBeenCalledWith(expect.objectContaining({ generationId: 'gen-1', caption: expect.objectContaining({ rules: expect.stringContaining('asks for no particular caption') }) }))
    expect(failing.result).toEqual(without.result)
    expect(failing.starts[0]?.confirmedUsageCents).toBe(without.starts[0]?.confirmedUsageCents)
    expect(failing.chargeUsage.mock.calls.map((call) => (call as unknown[])[1])).toEqual(without.chargeUsage.mock.calls.map((call) => (call as unknown[])[1]))
    expect(failing.chargeUsage).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cents: failing.cents, relatedId: 'gen-1' }))
    quiet.mockRestore()
  })
  it('ENG-2344: a run whose caption was not saved says why on its card and in its notification', async () => {
    writes.length = 0
    const note = 'No post caption was saved: it kept breaking the brief. It says "easy to wear". Write one before posting.'
    const run = await runOnce({ ok: true, brief: { caption: CAPTION } }, vi.fn(async () => ({ saved: false, note })))
    expect(run.result).toEqual({ ok: true, generationId: 'gen-1' })
    expect(writes.filter((write) => 'last_run_note' in write.row).map((write) => write.row.last_run_note)).toEqual([note])
    const bell = writes.find((write) => write.table === 'notifications')?.row
    expect(bell).toMatchObject({ type: 'automation_complete', message: expect.stringContaining(note) })

    writes.length = 0
    await runOnce({ ok: true, brief: { caption: CAPTION } }, vi.fn(async () => ({ saved: true })))
    expect(writes.filter((write) => 'last_run_note' in write.row).map((write) => write.row.last_run_note)).toEqual([null])
  })
})
