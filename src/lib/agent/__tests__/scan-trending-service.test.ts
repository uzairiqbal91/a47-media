import { readFileSync } from 'node:fs'

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TEST_BILLING_ACCOUNT_ID } from '@/lib/usage/__tests__/payer-test-double'

// ENG-1144 — charges go to the workspace's billing account, never the acting human.
vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
  (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))

const scanTrending = vi.fn()
const loadWorkspaceBeat = vi.fn()

vi.mock('../scan-trending', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../scan-trending')>()
  return { ...actual, scanTrending: (...args: unknown[]) => scanTrending(...args) }
})
vi.mock('../workspace-beat-loader', () => ({
  loadWorkspaceBeat: (...args: unknown[]) => loadWorkspaceBeat(...args),
}))

const { scanFailedText, scanTrendingForWorkspace } = await import('../scan-trending-service')
const { SCAN_TRENDING_CREDIT_COST } = await import('../tool-costs')

/**
 * ENG-532 — the charged scan, now shared by the agent tool and the editorial routine's morning run.
 *
 * ── What these tests are actually protecting ──
 * The sequence has three places where a mistake costs a client money and one where it costs them
 * the truth: charging before a refusal that needed no vendor call; not refunding a scan that threw;
 * charging twice for one search; and reporting "nothing to search" as "the platform was quiet".
 * Every one of them gets a test, because this function now has two callers and a regression in it
 * is a regression in both.
 */

const WS = 'ws-1'
const PUBLISHER = '11111111-1111-4111-8111-111111111111'

interface RpcCall {
  fn: string
  args: Record<string, unknown>
}

function client(over: { deductError?: { message: string }; refundError?: { message: string } } = {}) {
  const calls: RpcCall[] = []
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    calls.push({ fn, args })
    if (fn === 'deduct_credits' && over.deductError) return { data: null, error: over.deductError }
    if (fn === 'refund_credits' && over.refundError) return { data: null, error: over.refundError }
    return { data: 1, error: null }
  }
  return { client: { rpc } as never, calls }
}

function found(platform = 'x') {
  return {
    status: 'found',
    platform,
    platform_label: platform.toUpperCase(),
    window_hours: 48,
    window_enforced: true,
    subject_scanned: 'UAE business',
    topics: [{ rank: 1, topic: 'a topic', why_trending: 'why', traction: 'lots', discussion_links: [] }],
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  loadWorkspaceBeat.mockResolvedValue('UAE business and daily life')
  scanTrending.mockResolvedValue(found())
})

describe('scanTrendingForWorkspace — the charge lands exactly once, before the vendor call', () => {
  it('charges once per call, billed to the publisher, and returns the result', async () => {
    const { client: db, calls } = client()

    const outcome = await scanTrendingForWorkspace(db, {
      workspaceId: WS,
      publisherUserId: PUBLISHER,
      platform: 'x',
    })

    expect(outcome.ok).toBe(true)
    const deductions = calls.filter((call) => call.fn === 'deduct_credits')
    expect(deductions).toHaveLength(1)
    // ENG-1144 — billed to the workspace's billing account, never the acting human.
    expect(deductions[0].args.p_publisher_id).toBe(TEST_BILLING_ACCOUNT_ID)
    expect(deductions[0].args.p_amount).toBe(SCAN_TRENDING_CREDIT_COST)
    expect(calls.some((call) => call.fn === 'refund_credits')).toBe(false)
  })

  it('charges once PER PLATFORM when a morning run scans two', async () => {
    const { client: db, calls } = client()

    for (const platform of ['x', 'reddit']) {
      await scanTrendingForWorkspace(db, {
        workspaceId: WS,
        publisherUserId: PUBLISHER,
        platform,
        idempotencyKey: `editorial-morning:plan-1:1:${platform}`,
      })
    }

    const deductions = calls.filter((call) => call.fn === 'deduct_credits')
    expect(deductions).toHaveLength(2)
    // Two searches, two different dedupe ids — a shared one would make the second scan free and
    // then make a genuine retry of the first one silently un-metered.
    expect(deductions[0].args.p_dedupe_id).not.toBe(deductions[1].args.p_dedupe_id)
    expect(deductions.map((call) => call.args.p_description)).toEqual([
      'Agent trend scan (scan_trending, x)',
      'Agent trend scan (scan_trending, reddit)',
    ])
  })

  it('turns a non-uuid idempotency key into a uuid, because the dedupe column is a uuid', async () => {
    const { client: db, calls } = client()

    await scanTrendingForWorkspace(db, {
      workspaceId: WS,
      publisherUserId: PUBLISHER,
      platform: 'x',
      idempotencyKey: 'editorial-morning:plan-1:1:x',
    })

    expect(String(calls[0].args.p_dedupe_id)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    )
  })

  it('the SAME key deduplicates and a different one does not', async () => {
    const { client: db, calls } = client()
    const key = 'editorial-morning:plan-1:1:x'

    await scanTrendingForWorkspace(db, { workspaceId: WS, publisherUserId: PUBLISHER, platform: 'x', idempotencyKey: key })
    await scanTrendingForWorkspace(db, { workspaceId: WS, publisherUserId: PUBLISHER, platform: 'x', idempotencyKey: key })
    await scanTrendingForWorkspace(db, { workspaceId: WS, publisherUserId: PUBLISHER, platform: 'x', idempotencyKey: 'editorial-morning:plan-1:2:x' })

    const dedupeIds = calls.filter((call) => call.fn === 'deduct_credits').map((call) => call.args.p_dedupe_id)
    // `deduct_credits` returns -1 without charging for a dedupe id it has seen, so the guarantee is
    // "the same attempt sends the same id"; attempt 2 is a new vendor call and pays for itself.
    expect(dedupeIds[0]).toBe(dedupeIds[1])
    expect(dedupeIds[2]).not.toBe(dedupeIds[0])
  })
})

describe('scanTrendingForWorkspace — nothing is charged for work that never happened', () => {
  it('an unknown platform is refused with no charge and no vendor call', async () => {
    const { client: db, calls } = client()

    const outcome = await scanTrendingForWorkspace(db, {
      workspaceId: WS,
      publisherUserId: PUBLISHER,
      platform: 'myspace',
    })

    expect(outcome).toMatchObject({ ok: false, reason: 'invalid_platform', charged: false })
    expect(calls).toHaveLength(0)
    expect(scanTrending).not.toHaveBeenCalled()
  })

  it('a KNOWN-UNREADABLE platform is answered from the table, free', async () => {
    const { client: db, calls } = client()
    scanTrending.mockResolvedValue({ ...found('linkedin'), status: 'platform_unreadable', topics: [] })

    const outcome = await scanTrendingForWorkspace(db, {
      workspaceId: WS,
      publisherUserId: PUBLISHER,
      platform: 'linkedin',
    })

    expect(outcome).toMatchObject({ ok: true, charged: false })
    expect(calls).toHaveLength(0)
    // Answered BEFORE the beat is loaded — a refusal from a table needs no workspace read either.
    expect(loadWorkspaceBeat).not.toHaveBeenCalled()
  })

  it('no subject AND no beat is refused before any charge', async () => {
    // Charging first and discovering this inside `scanTrending` billed a credit for a search that
    // never ran AND reported it as `nothing_found` — a false claim that the platform was quiet.
    const { client: db, calls } = client()
    loadWorkspaceBeat.mockResolvedValue(null)
    scanTrending.mockResolvedValue({ ...found(), status: 'no_subject', topics: [] })

    const outcome = await scanTrendingForWorkspace(db, {
      workspaceId: WS,
      publisherUserId: PUBLISHER,
      platform: 'x',
    })

    expect(outcome).toMatchObject({ ok: true, charged: false })
    expect(calls).toHaveLength(0)
    expect(outcome.ok && outcome.result.status).toBe('no_subject')
  })

  it('an EMPTY result is still charged and is not an error', async () => {
    // The measured worst case was a full live search that correctly found nothing and cost the most
    // of any call in the probe. Refunding it would make "found nothing" free.
    const { client: db, calls } = client()
    scanTrending.mockResolvedValue({ ...found(), status: 'nothing_found', topics: [] })

    const outcome = await scanTrendingForWorkspace(db, {
      workspaceId: WS,
      publisherUserId: PUBLISHER,
      platform: 'x',
    })

    expect(outcome).toMatchObject({ ok: true, charged: true })
    expect(calls.filter((call) => call.fn === 'refund_credits')).toHaveLength(0)
  })
})

describe('scanTrendingForWorkspace — a failed scan gives the credit back', () => {
  it('refunds when the scan throws, and says so', async () => {
    const { client: db, calls } = client()
    scanTrending.mockRejectedValue(new Error('grok timed out'))

    const outcome = await scanTrendingForWorkspace(db, {
      workspaceId: WS,
      publisherUserId: PUBLISHER,
      platform: 'x',
    })

    expect(outcome).toMatchObject({ ok: false, reason: 'scan_failed', charged: true, refunded: true })
    const refunds = calls.filter((call) => call.fn === 'refund_credits')
    expect(refunds).toHaveLength(1)
    expect(refunds[0].args.p_amount).toBe(SCAN_TRENDING_CREDIT_COST)
    expect(outcome.ok === false && outcome.message).toMatch(
      /^The X scan did not finish: grok timed out\. The usage was refunded, so nothing was charged\./,
    )
  })

  it('reports refunded:false when the refund itself failed, rather than claiming it worked', async () => {
    const { client: db } = client({ refundError: { message: 'rpc down' } })
    scanTrending.mockRejectedValue(new Error('grok timed out'))

    const outcome = await scanTrendingForWorkspace(db, {
      workspaceId: WS,
      publisherUserId: PUBLISHER,
      platform: 'x',
    })

    expect(outcome).toMatchObject({ ok: false, reason: 'scan_failed', refunded: false })
  })

  it('a failed CHARGE runs no vendor call and needs no refund', async () => {
    const { client: db, calls } = client({ deductError: { message: 'Insufficient credits' } })

    const outcome = await scanTrendingForWorkspace(db, {
      workspaceId: WS,
      publisherUserId: PUBLISHER,
      platform: 'x',
    })

    expect(outcome).toMatchObject({ ok: false, reason: 'insufficient_credits', charged: false })
    // `deduct_credits` is atomic: an error means NO charge landed.
    expect(calls.filter((call) => call.fn === 'refund_credits')).toHaveLength(0)
    expect(scanTrending).not.toHaveBeenCalled()
    expect(outcome.ok === false && outcome.message).toMatch(/weekly usage is used up/)
  })

  it('distinguishes a broken charge from an empty wallet', async () => {
    const { client: db } = client({ deductError: { message: 'connection reset' } })

    const outcome = await scanTrendingForWorkspace(db, {
      workspaceId: WS,
      publisherUserId: PUBLISHER,
      platform: 'x',
    })

    expect(outcome).toMatchObject({ ok: false, reason: 'charge_failed' })
    expect(outcome.ok === false && outcome.message).toBe('The usage charge failed — try again.')
  })
})

describe('scanTrendingForWorkspace — the beat is loaded server-side', () => {
  it('passes the workspace beat, never a caller-supplied one', async () => {
    const { client: db } = client()

    await scanTrendingForWorkspace(db, { workspaceId: WS, publisherUserId: PUBLISHER, platform: 'x' })

    expect(loadWorkspaceBeat).toHaveBeenCalledWith(WS, db)
    expect(scanTrending).toHaveBeenCalledWith({
      platform: 'x',
      subject: null,
      beat: 'UAE business and daily life',
      // ENG-1369 — only TikTok's search takes a region.
      region: null,
      // ENG-1141 — the live search's cost is charged to the workspace and the paying publisher.
      attribution: { workspaceId: WS, publisherId: PUBLISHER },
    })
  })

  it('ENG-1369 — a TikTok scan searches the region the morning passes; a chat scan reads the routine\'s', async () => {
    const { client: db } = client()
    await scanTrendingForWorkspace(db, { workspaceId: WS, publisherUserId: PUBLISHER, platform: 'tiktok', region: 'MY' })
    expect(scanTrending).toHaveBeenLastCalledWith(expect.objectContaining({ platform: 'tiktok', region: 'MY' }))
  })

  it('ENG-2138 — a brand made in chat is scanned as a brand on Instagram; others, and unreadable, as a newsroom', async () => {
    const rpc = async () => ({ data: 1, error: null })
    const withOrigin = (origin: string | null) => ({
      rpc,
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { origin }, error: null }) }) }) }),
    }) as never
    await scanTrendingForWorkspace(withOrigin('chat'), { workspaceId: WS, publisherUserId: PUBLISHER, platform: 'instagram' })
    expect(scanTrending).toHaveBeenLastCalledWith(expect.objectContaining({ platform: 'instagram', audience: 'brand' }))
    await scanTrendingForWorkspace(withOrigin('mission_control'), { workspaceId: WS, publisherUserId: PUBLISHER, platform: 'instagram' })
    expect(scanTrending).toHaveBeenLastCalledWith(expect.objectContaining({ audience: 'newsroom' }))
    const { client: noTable } = client()
    await scanTrendingForWorkspace(noTable, { workspaceId: WS, publisherUserId: PUBLISHER, platform: 'instagram' })
    expect(scanTrending).toHaveBeenLastCalledWith(expect.objectContaining({ audience: 'newsroom' }))
  })

  it('ENG-2138 — a shorter social clock reaches the Instagram scan; X never gets one', async () => {
    const { client: db } = client()
    await scanTrendingForWorkspace(db, { workspaceId: WS, publisherUserId: PUBLISHER, platform: 'instagram', socialScanMaxMs: 75_000 })
    expect(scanTrending).toHaveBeenLastCalledWith(expect.objectContaining({ socialDeps: { maxMs: 75_000 } }))
    await scanTrendingForWorkspace(db, { workspaceId: WS, publisherUserId: PUBLISHER, platform: 'x', socialScanMaxMs: 75_000 })
    expect(scanTrending).toHaveBeenLastCalledWith(expect.not.objectContaining({ socialDeps: expect.anything() }))
  })

  it('ENG-2138 — a failure says why in plain words, and only says refunded when it was', () => {
    expect(scanFailedText('Instagram', 'Instagram did not answer the search', false)).toBe('The Instagram scan did not finish: Instagram did not answer the search. Try again in a minute.')
  })

  it('a subject shorter than three characters is treated as absent', async () => {
    const { client: db } = client()

    await scanTrendingForWorkspace(db, {
      workspaceId: WS,
      publisherUserId: PUBLISHER,
      platform: 'x',
      subject: 'ab',
    })

    expect(scanTrending).toHaveBeenCalledWith(
      expect.objectContaining({ subject: null }),
    )
  })
})

describe('the scan_trending agent tool stays headless-forbidden (ENG-529 revisited it)', () => {
  const source = readFileSync('src/lib/agent/tool-registrations.ts', 'utf8')

  it('the registration still carries headless: \'forbidden\'', () => {
    // The whole branch, not a substring: `toContain("headless:")` would pass against
    // `headless: 'allowed'`, which is exactly the change this test exists to catch.
    const registration = source.slice(source.indexOf("name: 'scan_trending'"))
    expect(registration.slice(0, 4000)).toMatch(/headless:\s*'forbidden',/)
  })

  it('the docblock records WHY the ban survived the morning run', () => {
    // The morning run scans unattended and does NOT lift this flag, because the ban is about a
    // paused agent with nobody to answer it. If someone flips the flag, this reminder must go too.
    expect(source).toMatch(/ENG-529 REVISITED THIS AND THE BAN STAYS/)
    expect(source).toMatch(/scanTrendingForWorkspace/)
  })

  it('the workflow-safe registry does not import the Node-only scan service', () => {
    // `scan-trending-service.ts` imports `node:crypto` and reaches `undici` through the beat
    // loader. A static edge from this module breaks the deploy, invisibly to tsc and vitest.
    expect(source).not.toMatch(/from ['"].*scan-trending-service['"]/)
  })
})
