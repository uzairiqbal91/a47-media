/**
 * ENG-2049 items 4–6: the automatic check on make_ad ads and the remake loop, run against a fake
 * database that has the same limits as the migration (attempt 1 or 2 only, one row per attempt,
 * remakes 0..2, spend 0..2000, claim-token writes). No paid model or video call is made.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  AUTO_CHECK_ALERT,
  AUTO_CHECK_CLAIM_STALE_MS,
  AUTO_REMAKE_SPEND_CAP_CENTS,
  BRIEF_FIX_CHECKS,
  FIX_ROUTES,
  MAX_REBURNS,
  MAX_REMAKES,
  PERSON_CHECKS,
  SAME_INPUT_CHECKS,
  autoCheckLine,
  autoCheckMode,
  autoCheckLineFor,
  enqueueAutoCheck,
  failingChecks,
  inputWithFix,
  remakeIdempotencyKey,
  runAutoCheck,
  runDueAutoChecks,
  type AutoCheckDeps,
  type AutoCheckPatch,
  type AutoCheckRow,
  type AutoCheckStore,
  type RemakeRow,
} from '@/lib/ads/auto-check-ad'
import { AD_CHECK_IDS, type AdCheckId, type AdReview } from '@/lib/ads/ad-review'
import { usageCents } from '@/lib/usage/prices'

const AD = '11111111-1111-4111-8111-111111111111'
const OWNER = '22222222-2222-4222-8222-222222222222'
const T0 = Date.parse('2026-11-13T10:00:00.000Z')

function review(fails: AdCheckId[] = [], warns: AdCheckId[] = [], costUsd: number | null = 0.006): AdReview {
  const checks = Object.fromEntries(AD_CHECK_IDS.map((id) => {
    if (fails.includes(id)) return [id, { pass: false, reason: `fix the ${id}` }]
    if (warns.includes(id)) return [id, { pass: true, status: 'warn', reason: `weak ${id}` }]
    return [id, { pass: true, reason: 'ok' }]
  })) as AdReview['checks']
  return {
    v: 6,
    promptHash: 'h',
    checks,
    overall: fails.length > 0 ? 'fail' : 'pass',
    reason: '',
    durationSeconds: 15,
    hasAudio: true,
    platform: 'tiktok',
    costUsd,
    model: 'm',
    attempts: 1,
  }
}

class FakeDb implements AutoCheckStore {
  rows = new Map<string, AutoCheckRow>()
  remakeRows: RemakeRow[] = []
  /** A crash leaves the claim in place, as a killed function would. */
  crashed = false

  add(overrides: Partial<AutoCheckRow> = {}): AutoCheckRow {
    const row: AutoCheckRow = {
      generation_id: AD,
      publisher_id: OWNER,
      status: 'waiting',
      current_generation_id: AD,
      start_input: { prompt: 'A coffee ad.', model: 'seedance-2-5', duration: 15 },
      caption_beats: [{ role: 'hook', startSec: 0, endSec: 2, text: 'Wake up' }],
      platform: 'tiktok',
      result: null,
      results: [],
      remakes: 0,
      reburns: 0,
      check_errors: 0,
      spent_cents: 0,
      flag_reason: null,
      claim_token: null,
      claimed_at: null,
      next_run_at: new Date(T0).toISOString(),
      created_at: new Date(T0).toISOString(),
      updated_at: new Date(T0).toISOString(),
      ...overrides,
    }
    this.rows.set(row.generation_id, row)
    return row
  }

  async due(nowIso: string, staleBeforeIso: string, limit: number) {
    return [...this.rows.values()]
      .filter((row) => row.status === 'waiting' && row.next_run_at <= nowIso)
      .filter((row) => !row.claim_token || (row.claimed_at ?? '') < staleBeforeIso)
      .slice(0, limit)
      .map((row) => ({ ...row }))
  }

  async claim(id: string, token: string, nowIso: string, staleBeforeIso: string) {
    const row = this.rows.get(id)
    if (!row) return null
    if (row.claim_token && (row.claimed_at ?? '') >= staleBeforeIso) return null
    row.claim_token = token
    row.claimed_at = nowIso
    return { ...row, results: [...row.results] }
  }

  /** Set to make every write fail, as a database that does not answer would. */
  down = false

  async update(id: string, token: string, patch: AutoCheckPatch) {
    const row = this.rows.get(id)
    if (this.down) return 'refused' as const
    if (!row || row.claim_token !== token) return 'lost' as const
    const next = { ...row, ...patch }
    // The migration's check constraints: the real store answers 'refused' for these.
    if (next.remakes < 0 || next.remakes > 2) return 'refused' as const
    if (next.reburns < 0 || next.reburns > 1) return 'refused' as const
    if (next.spent_cents < 0 || next.spent_cents > 2000) return 'refused' as const
    if (next.check_errors < 0 || next.check_errors > 3) return 'refused' as const
    this.rows.set(id, next)
    return 'ok' as const
  }

  async release(id: string, token: string) {
    if (this.crashed) return
    const row = this.rows.get(id)
    if (row && row.claim_token === token) {
      row.claim_token = null
      row.claimed_at = null
    }
  }

  async remakes(id: string) {
    return this.remakeRows.filter((row) => row.original_generation_id === id).map((row) => ({ ...row }))
  }

  async insertRemake(row: Omit<RemakeRow, 'created_at' | 'remake_generation_id'>) {
    if (row.attempt !== 1 && row.attempt !== 2) return 'refused' as const
    if (this.remakeRows.some((r) => r.original_generation_id === row.original_generation_id && r.attempt === row.attempt)) {
      return 'exists' as const
    }
    this.remakeRows.push({ ...row, remake_generation_id: null, created_at: new Date(T0).toISOString() })
    return 'ok' as const
  }

  async setRemakeGeneration(id: string, attempt: number, generationId: string) {
    const row = this.remakeRows.find((r) => r.original_generation_id === id && r.attempt === attempt)
    if (!row || row.remake_generation_id) return false
    row.remake_generation_id = generationId
    return true
  }
}

type Harness = {
  db: FakeDb
  deps: AutoCheckDeps
  clock: { now: number }
  starts: string[]
  alerts: { kind: string; message: string }[]
  reviews: string[]
}

function harness(options: {
  reviews?: (generationId: string, call: number) => AdReview | Promise<AdReview>
  staff?: boolean
  quote?: number | null
  clip?: AutoCheckDeps['readClip']
  mode?: AutoCheckDeps['mode']
  reburn?: AutoCheckDeps['reburnCaptions']
  proposeLessons?: AutoCheckDeps['proposeLessons']
} = {}): Harness {
  const db = new FakeDb()
  const clock = { now: T0 }
  const starts: string[] = []
  const alerts: { kind: string; message: string }[] = []
  const reviews: string[] = []
  const startedByKey = new Map<string, string>()
  let tokens = 0
  const deps: AutoCheckDeps = {
    mode: options.mode ?? 'remake',
    store: db,
    readClip: options.clip ?? (async () => ({ state: 'ready' })),
    review: async (_publisher, generationId) => {
      reviews.push(generationId)
      return (options.reviews ?? (() => review(['hook'])))(generationId, reviews.length)
    },
    format: (r) => ({
      text: r.overall === 'pass' ? 'This ad passed.' : 'This ad did not pass.',
      data: { overall: r.overall, platform: r.platform, durationSeconds: r.durationSeconds, usageCents: 0, checks: [] },
    }),
    isStaff: async () => options.staff ?? true,
    quoteRemake: () => (options.quote === undefined ? 844 : options.quote),
    // Same key twice replays the first start, like startVideo's idempotency claim.
    startRemake: async (_publisher, _input, _cents, key) => {
      starts.push(key)
      const id = startedByKey.get(key) ?? `remake-${startedByKey.size + 1}`
      startedByKey.set(key, id)
      return { ok: true, generationId: id }
    },
    saveCaptions: async () => undefined,
    ...(options.reburn ? { reburnCaptions: options.reburn } : {}),
    ...(options.proposeLessons ? { proposeLessons: options.proposeLessons } : {}),
    alert: async (alert) => {
      alerts.push({ kind: alert.kind, message: alert.message })
    },
    now: () => clock.now,
    newToken: () => `token-${(tokens += 1)}`,
  }
  return { db, deps, clock, starts, alerts, reviews }
}

/** Runs the job until the ad stops waiting, moving the clock past each wait. */
async function runToEnd(h: Harness, maxSteps = 20): Promise<string[]> {
  const outcomes: string[] = []
  for (let step = 0; step < maxSteps; step += 1) {
    const row = h.db.rows.get(AD)
    if (!row || row.status !== 'waiting') break
    h.clock.now = Math.max(h.clock.now, Date.parse(row.next_run_at)) + 1
    outcomes.push(await runAutoCheck(h.deps, AD))
  }
  return outcomes
}

describe('the automatic check', () => {
  it('a passing ad is saved as passed, with no remake and no charge', async () => {
    const h = harness({ reviews: () => review([], ['payoff']) })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['passed'])
    const row = h.db.rows.get(AD)!
    expect(row.status).toBe('passed')
    expect(row.result?.text).toBe('This ad passed.')
    expect(h.starts).toEqual([])
  })

  it('waits for the file and its captions before checking', async () => {
    let ready = false
    const h = harness({ clip: async () => ({ state: ready ? 'ready' : 'waiting' }), reviews: () => review() })
    h.db.add()
    expect(await runAutoCheck(h.deps, AD)).toBe('waiting')
    expect(h.reviews).toEqual([])
    ready = true
    expect(await runToEnd(h)).toEqual(['passed'])
  })

  it('an ad whose video failed is not checked', async () => {
    const h = harness({ clip: async () => ({ state: 'failed' }) })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['video_failed'])
    expect(h.reviews).toEqual([])
    expect(h.alerts).toEqual([])
  })
})

describe('the remake loop (Tests required, ENG-2049)', () => {
  it('a check that always fails gives exactly 2 remakes, then a flag. Never a 3rd', async () => {
    const h = harness()
    h.db.add()
    const outcomes = await runToEnd(h)
    expect(outcomes).toEqual(['remade', 'remade', 'flagged'])
    expect(h.starts).toEqual([remakeIdempotencyKey(AD, 1), remakeIdempotencyKey(AD, 2)])
    expect(h.db.remakeRows.map((r) => r.attempt)).toEqual([1, 2])
    const row = h.db.rows.get(AD)!
    expect(row.remakes).toBe(MAX_REMAKES)
    expect(row.status).toBe('flagged')
    expect(row.results).toHaveLength(3)
    expect(h.alerts).toEqual([expect.objectContaining({ kind: AUTO_CHECK_ALERT })])
    // Each remake was checked in full, on its own file.
    expect(h.reviews).toEqual([AD, 'remake-1', 'remake-2'])
    // Running again does nothing more.
    expect(await runAutoCheck(h.deps, AD)).toBe('flagged')
    expect(h.starts).toHaveLength(2)
  })

  it('a restart in the middle of the loop still stops at 2', async () => {
    const h = harness()
    h.db.add()
    const realStart = h.deps.startRemake
    let crashOnce = true
    h.deps.startRemake = async (publisher, input, cents, key, original) => {
      const started = await realStart(publisher, input, cents, key, original)
      if (crashOnce && key === remakeIdempotencyKey(AD, 2)) {
        // The function dies after the video started but before it was linked to the ad.
        crashOnce = false
        h.db.crashed = true
        throw new Error('function killed')
      }
      return started
    }
    await expect(runToEnd(h)).rejects.toThrow('function killed')
    // The claim is still held: nothing can run until it is stale.
    h.db.crashed = false
    expect(await runAutoCheck(h.deps, AD)).toBe('busy')
    h.clock.now += AUTO_CHECK_CLAIM_STALE_MS + 1
    const outcomes = await runToEnd(h)
    expect(outcomes).toEqual(['remade', 'flagged'])
    // Remake 2 was resent with the same key (a replay, never a second video or charge).
    expect(h.starts).toEqual([remakeIdempotencyKey(AD, 1), remakeIdempotencyKey(AD, 2), remakeIdempotencyKey(AD, 2)])
    expect(h.db.remakeRows.map((r) => [r.attempt, r.remake_generation_id])).toEqual([[1, 'remake-1'], [2, 'remake-2']])
    expect(h.db.rows.get(AD)!.remakes).toBe(2)
  })

  it('a check error causes no remake: it is retried, then flagged', async () => {
    const h = harness({
      reviews: () => {
        throw new Error('the model gave no answer')
      },
    })
    h.db.add()
    const outcomes = await runToEnd(h)
    expect(outcomes).toEqual(['retry', 'retry', 'flagged'])
    expect(h.starts).toEqual([])
    expect(h.db.remakeRows).toEqual([])
    expect(h.db.rows.get(AD)!.flag_reason).toMatch(/could not run 3 times/)
    expect(h.alerts).toHaveLength(1)
  })

  it('a check error after a fail retries the same file, never a remake', async () => {
    const h = harness({
      reviews: (_id, call) => {
        if (call === 2) throw new Error('network')
        return review(['hook'])
      },
    })
    h.db.add()
    const outcomes = await runToEnd(h)
    expect(outcomes).toEqual(['remade', 'retry', 'remade', 'flagged'])
    expect(h.starts).toHaveLength(2)
  })

  it('the same ad picked up twice at the same time is remade only once', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const h = harness({
      reviews: async () => {
        await gate
        return review(['hook'])
      },
    })
    h.db.add()
    const first = runAutoCheck(h.deps, AD)
    const second = runAutoCheck(h.deps, AD)
    release()
    expect((await Promise.all([first, second])).sort()).toEqual(['busy', 'remade'])
    expect(h.starts).toEqual([remakeIdempotencyKey(AD, 1)])
    expect(h.reviews).toHaveLength(1)
  })

  it("a customer's ad is never remade: it is delivered with the result and its fixes", async () => {
    const h = harness({ staff: false, reviews: () => review(['hook', 'cta']) })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['failed'])
    expect(h.starts).toEqual([])
    expect(h.db.remakeRows).toEqual([])
    expect(h.alerts).toEqual([])
    expect(h.db.rows.get(AD)!.result?.text).toBe('This ad did not pass.')
  })

  it('an unreadable staff answer is treated as a customer: no remake', async () => {
    const h = harness()
    h.deps.isStaff = async () => {
      throw new Error('publishers unreadable')
    }
    h.db.add()
    expect(await runToEnd(h)).toEqual(['failed'])
    expect(h.starts).toEqual([])
  })

  it('a fail on a different check during a remake counts toward the same limit', async () => {
    const order: AdCheckId[][] = [['hook'], ['visual'], ['length']]
    const h = harness({ reviews: (_id, call) => review(order[call - 1] ?? ['offer']) })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['remade', 'remade', 'flagged'])
    expect(h.db.remakeRows.map((r) => r.reason.map((item) => item.check))).toEqual([['hook'], ['visual']])
    expect(h.db.rows.get(AD)!.remakes).toBe(2)
  })

  it('a remake that passes stops the loop', async () => {
    const h = harness({ reviews: (_id, call) => review(call === 1 ? ['hook'] : []) })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['remade', 'passed'])
    expect(h.db.rows.get(AD)!.current_generation_id).toBe('remake-1')
  })
})

describe('the re-check rules', () => {
  it('only a fail starts a remake, never a warning', async () => {
    const h = harness({ reviews: () => review([], ['payoff', 'audio', 'visual']) })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['passed'])
    expect(h.starts).toEqual([])
    expect(failingChecks(review([], ['payoff']))).toEqual([])
    expect(failingChecks(review(['hook'], ['payoff']))).toEqual(['hook'])
  })

  it('the fix is written into the inputs before the remake starts, and earlier fixes stay', async () => {
    const order: AdCheckId[][] = [['hook'], ['visual'], ['visual']]
    const h = harness({ reviews: (_id, call) => review(order[call - 1]) })
    const inputs: string[] = []
    const realStart = h.deps.startRemake
    h.deps.startRemake = async (publisher, input, cents, key, original) => {
      // The row with the fix was written before the start.
      expect(h.db.remakeRows.at(-1)?.input.prompt).toBe(input.prompt)
      inputs.push(String(input.prompt))
      return realStart(publisher, input, cents, key, original)
    }
    h.db.add()
    await runToEnd(h)
    expect(inputs[0]).toContain('Fix from the ad check (remake 1): hook: fix the hook')
    expect(inputs[1]).toContain('remake 1): hook: fix the hook')
    expect(inputs[1]).toContain('Fix from the ad check (remake 2): visual: fix the visual')
  })

  it('a captions fail next to a hook fail is flagged, not remade: the remake would fail captions again (ENG-2267)', async () => {
    const reburns: string[] = []
    const h = harness({
      reviews: () => review(['captions', 'hook']),
      reburn: async (_p, id) => { reburns.push(id); return { state: 'queued', added: 1 } },
    })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['flagged'])
    expect(h.starts).toEqual([])
    expect(reburns).toEqual([])
    expect(h.db.rows.get(AD)!.flag_reason).toMatch(/captions and hook failed/)
  })

  it('an ad that fails only on offer is flagged at once: no remake, A47 spends only the check (ENG-2095)', async () => {
    const h = harness({ reviews: () => review(['offer'], ['payoff']) })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['flagged'])
    expect(h.starts).toEqual([])
    expect(h.db.remakeRows).toEqual([])
    const row = h.db.rows.get(AD)!
    expect(row.remakes).toBe(0)
    expect(row.spent_cents).toBe(usageCents(0.006))
    expect(row.flag_reason).toMatch(/offer failed: a remake can't add an offer the brief does not give/)
    expect(h.alerts.map((alert) => alert.kind)).toEqual([AUTO_CHECK_ALERT])
    expect(BRIEF_FIX_CHECKS).toEqual(['offer'])
  })

  it('offer plus a fixable fail is remade for the fixable one, then flagged once only offer is left (ENG-2095)', async () => {
    const order: AdCheckId[][] = [['offer', 'hook'], ['offer']]
    const h = harness({ reviews: (_id, call) => review(order[call - 1] ?? ['offer']) })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['remade', 'flagged'])
    expect(h.starts).toHaveLength(1)
    // Only the fixable fail goes into the remake: an offer fix would ask the video model to invent one.
    expect(h.db.remakeRows.map((r) => r.reason.map((item) => item.check))).toEqual([['hook']])
    expect(String(h.db.remakeRows[0].input.prompt)).not.toContain('offer:')
    expect(h.db.rows.get(AD)!.remakes).toBe(1)
    expect(h.db.rows.get(AD)!.flag_reason).toMatch(/offer failed/)
  })

  it('a 6 second staff ad that fails only on length is flagged with 0 remakes (ENG-2228)', async () => {
    const short = (): AdReview => ({
      ...review(['length']),
      durationSeconds: 6,
      checks: { ...review(['length']).checks, length: { pass: false, reason: '6s is shorter than 9–60s for tiktok.' } },
    })
    const h = harness({ reviews: () => short() })
    h.db.add({ start_input: { prompt: 'A coffee ad.', model: 'seedance-2-5', duration: 6 } })
    expect(await runToEnd(h)).toEqual(['flagged'])
    expect(h.starts).toEqual([])
    expect(h.db.remakeRows).toEqual([])
    const row = h.db.rows.get(AD)!
    expect(row.remakes).toBe(0)
    expect(row.spent_cents).toBe(usageCents(0.006))
    expect(row.flag_reason).toMatch(/length failed: a remake keeps the same length/)
    expect(h.alerts.map((alert) => alert.kind)).toEqual([AUTO_CHECK_ALERT])
    expect(SAME_INPUT_CHECKS).toEqual(['length'])
  })

  it('length next to a fixable fail is still flagged with 0 remakes: the remake would fail length again (ENG-2228)', async () => {
    const h = harness({ reviews: () => review(['length', 'hook']) })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['flagged'])
    expect(h.starts).toEqual([])
    expect(h.db.rows.get(AD)!.remakes).toBe(0)
    expect(h.db.rows.get(AD)!.flag_reason).toMatch(/length failed/)
  })

  it('a product match fail is handed to a person, with no reburn and no remake, even next to a captions fail and a hook fail (ENG-2260)', async () => {
    const queued: string[] = []
    const h = harness({
      reviews: () => review(['product_match', 'captions', 'hook']),
      reburn: async (_publisher, id) => {
        queued.push(id)
        return { state: 'queued', added: 1 }
      },
    })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['flagged'])
    expect(h.starts).toEqual([])
    expect(queued).toEqual([])
    expect(h.db.remakeRows).toEqual([])
    const row = h.db.rows.get(AD)!
    expect(row.remakes).toBe(0)
    expect(row.reburns).toBe(0)
    expect(row.flag_reason).toMatch(/product_match failed: a person checks it before anything is remade/)
    expect(row.result?.failed).toEqual(expect.arrayContaining(['product_match', 'captions', 'hook']))
    expect(row.result?.action).toBe('flagged')
    expect(PERSON_CHECKS).toContain('product_match')
    expect(FIX_ROUTES.product_match).toBe('person')
    expect(FIX_ROUTES.on_plan).toBe('person')
    expect(FIX_ROUTES.native).toBe('person')
  })

  it('a claims agree fail (a wrong price) blocks the ad for a person: no reburn, no paid remake, even next to a hook fail (ENG-2226)', async () => {
    const queued: string[] = []
    const h = harness({
      reviews: () => review(['claims', 'hook']),
      reburn: async (_publisher, id) => {
        queued.push(id)
        return { state: 'queued', added: 1 }
      },
    })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['flagged'])
    expect(h.starts).toEqual([])
    expect(queued).toEqual([])
    expect(h.db.remakeRows).toEqual([])
    const row = h.db.rows.get(AD)!
    expect(row.status).toBe('flagged')
    expect(row.remakes).toBe(0)
    expect(row.flag_reason).toMatch(/claims failed: a person checks it before anything is remade/)
    expect(row.result?.failed).toEqual(expect.arrayContaining(['claims', 'hook']))
    expect(row.result?.action).toBe('flagged')
    expect(h.alerts.map((alert) => alert.kind)).toEqual([AUTO_CHECK_ALERT])
  })

  it("a customer's ad with a claims agree fail is delivered failed, never remade (ENG-2226)", async () => {
    const h = harness({ staff: false, reviews: () => review(['claims']) })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['failed'])
    expect(h.starts).toEqual([])
    expect(h.db.remakeRows).toEqual([])
    expect(h.db.rows.get(AD)!.result?.failed).toEqual(['claims'])
  })

  it('keeps the prompt within the 5000-character limit', () => {
    const long = { prompt: 'x'.repeat(5000) }
    const fixed = inputWithFix(long, 1, [{ check: 'hook', fix: 'Open on the product.' }])
    expect(String(fixed.prompt).length).toBeLessThanOrEqual(5000)
    expect(String(fixed.prompt)).toContain('Open on the product.')
  })
})

describe('the guards', () => {
  it('stops at the spend cap with a flag and a staff alert', async () => {
    const h = harness({ quote: 1200 })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['remade', 'flagged'])
    expect(h.starts).toHaveLength(1)
    const row = h.db.rows.get(AD)!
    expect(row.spent_cents).toBeLessThanOrEqual(AUTO_REMAKE_SPEND_CAP_CENTS)
    expect(row.flag_reason).toMatch(/spend cap/)
    expect(h.alerts).toHaveLength(1)
  })

  it('an unpriced remake is flagged, not started', async () => {
    const h = harness({ quote: null })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['flagged'])
    expect(h.starts).toEqual([])
  })

  it('the database refuses a 3rd remake even when the count read is stale', async () => {
    const h = harness()
    h.db.add()
    await runToEnd(h)
    expect(await h.db.insertRemake({ original_generation_id: AD, attempt: 3, input: {}, reason: [], cost_cents: 0 })).toBe('refused')
    // A row that says 1 remake while 2 are written still cannot start another.
    const row = h.db.rows.get(AD)!
    h.db.rows.set(AD, { ...row, status: 'waiting', remakes: 1, current_generation_id: 'remake-2', next_run_at: new Date(h.clock.now).toISOString() })
    h.clock.now += 1
    const outcome = await runAutoCheck(h.deps, AD)
    expect(outcome).toBe('flagged')
    expect(h.db.remakeRows).toHaveLength(2)
    expect(h.db.rows.get(AD)!.remakes).toBe(2)
    expect(h.starts).toHaveLength(2)
    // The remake count column itself refuses 3.
    const claimed = await h.db.claim(AD, 'mine', new Date(h.clock.now).toISOString(), new Date(h.clock.now).toISOString())
    expect(claimed).not.toBeNull()
    expect(await h.db.update(AD, 'mine', { remakes: 3 })).toBe('refused')
  })

  it('a write after the claim was lost changes nothing', async () => {
    const h = harness()
    const row = h.db.add()
    expect(await h.db.update(row.generation_id, 'not-mine', { status: 'passed' })).toBe('lost')
    expect(h.db.rows.get(AD)!.status).toBe('waiting')
  })

  it('a remake whose start result is unknown is flagged, never retried blindly', async () => {
    const h = harness()
    h.deps.startRemake = async (_p, _i, _c, key) => {
      h.starts.push(key)
      return { ok: false, unknown: true, message: 'network drop' }
    }
    h.db.add()
    expect(await runToEnd(h)).toEqual(['flagged'])
    // Flagged: a later run does not start it again.
    h.clock.now += AUTO_CHECK_CLAIM_STALE_MS * 10
    expect(await runAutoCheck(h.deps, AD)).toBe('flagged')
    expect(h.starts).toEqual([remakeIdempotencyKey(AD, 1)])
  })

  it('a remake that does not start is flagged, never retried blindly', async () => {
    const h = harness()
    h.deps.startRemake = async () => ({ ok: false, unknown: true, message: 'timeout' })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['flagged'])
    expect(h.db.rows.get(AD)!.flag_reason).toMatch(/may or may not have started/)
  })

  it('a remake never gets its own loop: the job only reads original rows', async () => {
    const h = harness({ reviews: (_id, call) => review(call === 1 ? ['hook'] : []) })
    h.db.add()
    await runToEnd(h)
    expect([...h.db.rows.keys()]).toEqual([AD])
  })

  it('the job reads nothing when the table is missing', async () => {
    const h = harness()
    h.db.due = async () => 'missing' as never
    expect(await runDueAutoChecks(h.deps)).toBe('missing')
  })
})

describe('readers', () => {
  const base = { generation_id: AD, current_generation_id: AD, remakes: 0, flag_reason: null }
  const result = { text: 'This ad did not pass.\nHook: fix the hook', data: { overall: 'fail' as const, platform: 'tiktok' as const, durationSeconds: 15, usageCents: 0, checks: [] }, generationId: AD, attempt: 0, checkedAt: '' }

  it('says the check is waiting, or shows the result with its fixes', () => {
    expect(autoCheckLine({ ...base, status: 'waiting', result: null }, AD, false)).toMatch(/runs once the ad is ready/)
    expect(autoCheckLine({ ...base, status: 'failed', result }, AD, false)).toContain('Hook: fix the hook')
    expect(autoCheckLine({ ...base, status: 'flagged', result }, AD, false)).toContain('A person at A47 will look at this ad.')
    expect(autoCheckLine({ ...base, status: 'video_failed', result: null }, AD, false)).toBeNull()
  })

  it('a resize_ad copy carries the original result over, and says it was not checked again', () => {
    const line = autoCheckLine({ ...base, status: 'passed', result: { ...result, text: 'This ad passed.' } }, 'copy-id', true)
    expect(line).toContain('carried over from the original ad')
    expect(line).toContain('This ad passed.')
  })

  it('finds the original through parent_video_id for a resize copy', async () => {
    const tables: Record<string, unknown[]> = {
      ad_auto_checks: [{ generation_id: AD, status: 'passed', current_generation_id: AD, result: { ...result, text: 'This ad passed.' }, remakes: 0, flag_reason: null }],
      ad_auto_check_remakes: [],
      ai_video_generations: [{ id: 'copy-id', parent_video_id: AD, publisher_id: OWNER }],
    }
    const client = fakeReadClient(tables)
    const line = await autoCheckLineFor(client, OWNER, 'copy-id')
    expect(line).toContain('carried over from the original ad')
  })

  it('works while the table is missing: no line, no crash', async () => {
    const client = fakeReadClient({}, { code: 'PGRST205', message: 'Could not find the table' })
    await expect(autoCheckLineFor(client, OWNER, AD)).resolves.toBeNull()
  })

  it('make_ad queueing works while the table is missing: logged, never thrown', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const client = {
      from: () => ({ upsert: async () => ({ error: { code: '42P01', message: 'relation "ad_auto_checks" does not exist' } }) }),
    } as never
    await expect(enqueueAutoCheck(client, { generationId: AD, publisherId: OWNER, startInput: {}, beats: [] })).resolves.toBe(false)
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })
})

/** A tiny read-only Supabase stand-in for the reader: eq / or / maybeSingle over plain rows. */
function fakeReadClient(tables: Record<string, unknown[]>, missing?: { code: string; message: string }) {
  return {
    from(table: string) {
      const filters: ((row: Record<string, unknown>) => boolean)[] = []
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          filters.push((row) => row[column] === value)
          return query
        },
        or: (expr: string) => {
          const parts = expr.split(',').map((part) => part.split('.eq.'))
          filters.push((row) => parts.some(([column, value]) => row[column] === value))
          return query
        },
        limit: () => query,
        maybeSingle: async () => {
          if (missing) return { data: null, error: missing }
          const rows = (tables[table] ?? []) as Record<string, unknown>[]
          return { data: rows.find((row) => filters.every((filter) => filter(row))) ?? null, error: null }
        },
      }
      return query
    },
  } as never
}

describe('the off switch (Ken, 13 Nov)', () => {
  it('reads AD_AUTO_CHECK_ENABLED: off unless it says check or remake', () => {
    expect(autoCheckMode(undefined)).toBe('off')
    expect(autoCheckMode('')).toBe('off')
    expect(autoCheckMode('true')).toBe('off')
    expect(autoCheckMode('yes')).toBe('off')
    expect(autoCheckMode('check')).toBe('check')
    expect(autoCheckMode(' Remake ')).toBe('remake')
  })

  it('off: the job reads nothing, checks nothing and starts nothing', async () => {
    const h = harness({ mode: 'off' })
    h.db.add()
    const due = vi.spyOn(h.db, 'due')
    const claim = vi.spyOn(h.db, 'claim')
    expect(await runDueAutoChecks(h.deps)).toBe('off')
    expect(await runAutoCheck(h.deps, AD)).toBe('off')
    expect(due).not.toHaveBeenCalled()
    expect(claim).not.toHaveBeenCalled()
    expect(h.reviews).toEqual([])
    expect(h.starts).toEqual([])
  })

  it('a missing mode is off', async () => {
    const h = harness()
    h.deps.mode = undefined
    h.db.add()
    expect(await runAutoCheck(h.deps, AD)).toBe('off')
    expect(h.reviews).toEqual([])
  })

  it("check: every ad is checked, a staff brand's fail is flagged for a person, nothing is remade", async () => {
    const h = harness({ mode: 'check' })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['flagged'])
    expect(h.reviews).toEqual([AD])
    expect(h.starts).toEqual([])
    expect(h.db.remakeRows).toEqual([])
    expect(h.db.rows.get(AD)!.flag_reason).toMatch(/remakes are switched off/)
    expect(h.alerts).toHaveLength(1)
  })

  it('check: a passing ad and a customer fail are saved as usual', async () => {
    const pass = harness({ mode: 'check', reviews: () => review() })
    pass.db.add()
    expect(await runToEnd(pass)).toEqual(['passed'])
    const customer = harness({ mode: 'check', staff: false })
    customer.db.add()
    expect(await runToEnd(customer)).toEqual(['failed'])
  })

  it('check: a remake written while it was on is not started after it is switched to check', async () => {
    const h = harness({ mode: 'check' })
    h.db.add({ remakes: 1 })
    await h.db.insertRemake({ original_generation_id: AD, attempt: 1, input: { prompt: 'x' }, reason: [], cost_cents: 844 })
    expect(await runAutoCheck(h.deps, AD)).toBe('flagged')
    expect(h.starts).toEqual([])
  })

  it("remake: a staff brand's fail is remade", async () => {
    const h = harness({ mode: 'remake' })
    h.db.add()
    expect((await runToEnd(h))[0]).toBe('remade')
  })
})

describe('a refused database write (Ken, 13 Nov)', () => {
  /** After the run: flagged, alerted, no retry, no video, no more spend. */
  async function expectStopped(h: Harness, startsBefore: number, reviewsBefore: number) {
    const row = h.db.rows.get(AD)!
    expect(row.status).toBe('flagged')
    expect(row.flag_reason).toBeTruthy()
    expect(h.alerts.length).toBeGreaterThanOrEqual(1)
    expect(h.alerts.every((alert) => alert.kind === AUTO_CHECK_ALERT)).toBe(true)
    // The next minutes do nothing: not due, not checked, not started.
    for (let minute = 1; minute <= 10; minute += 1) {
      h.clock.now += 60_000
      expect(await runDueAutoChecks(h.deps)).toEqual([])
    }
    h.clock.now += AUTO_CHECK_CLAIM_STALE_MS * 2
    expect(await runDueAutoChecks(h.deps)).toEqual([])
    expect(h.starts).toHaveLength(startsBefore)
    expect(h.reviews).toHaveLength(reviewsBefore)
  }

  it('spent_cents over 2000: flagged and alerted, no remake, no more spend', async () => {
    const h = harness()
    h.db.add({ spent_cents: 1999 })
    const realUpdate = h.db.update.bind(h.db)
    // The database refuses the spend write (as if the code had let it pass 2000).
    h.db.update = async (id, token, patch) => realUpdate(id, token, patch.spent_cents !== undefined ? { ...patch, spent_cents: 2001 } : patch)
    expect(await runAutoCheck(h.deps, AD)).toBe('flagged')
    expect(h.db.rows.get(AD)!.flag_reason).toMatch(/database refused a write/)
    await expectStopped(h, 0, 1)
  })

  it('remakes over 2: flagged and alerted, no further video', async () => {
    const h = harness()
    h.db.add()
    const realUpdate = h.db.update.bind(h.db)
    h.db.update = async (id, token, patch) => realUpdate(id, token, patch.remakes !== undefined ? { ...patch, remakes: 3 } : patch)
    expect(await runAutoCheck(h.deps, AD)).toBe('flagged')
    // The remake row was written first, but its video never started.
    expect(h.db.remakeRows.map((r) => [r.attempt, r.remake_generation_id])).toEqual([[1, null]])
    await expectStopped(h, 0, 1)
  })

  it('check_errors over 3: flagged and alerted, the check is not run again', async () => {
    const h = harness({
      reviews: () => {
        throw new Error('model down')
      },
    })
    h.db.add({ check_errors: 2 })
    const realUpdate = h.db.update.bind(h.db)
    h.db.update = async (id, token, patch) => realUpdate(id, token, patch.check_errors !== undefined ? { ...patch, check_errors: 4 } : patch)
    expect(await runAutoCheck(h.deps, AD)).toBe('flagged')
    await expectStopped(h, 0, 1)
  })

  it('the (original, attempt) key already taken: flagged, nothing started', async () => {
    const h = harness()
    h.db.add()
    const insert = vi.spyOn(h.db, 'insertRemake').mockResolvedValue('exists')
    expect(await runAutoCheck(h.deps, AD)).toBe('flagged')
    expect(insert).toHaveBeenCalledOnce()
    expect(h.db.rows.get(AD)!.flag_reason).toMatch(/already written/)
    await expectStopped(h, 0, 1)
  })

  it('the database refusing remake 3 (check constraint): flagged, nothing started', async () => {
    const h = harness()
    h.db.add()
    vi.spyOn(h.db, 'insertRemake').mockResolvedValue('refused')
    expect(await runAutoCheck(h.deps, AD)).toBe('flagged')
    expect(h.db.rows.get(AD)!.flag_reason).toMatch(/database refused remake/)
    await expectStopped(h, 0, 1)
  })

  it('a remake can never be queued as its own ad: the refused insert is logged, make_ad goes on', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const client = {
      from: () => ({ upsert: async () => ({ error: { code: 'P0001', message: 'a remake is checked on its original ad, not as a new ad' } }) }),
    } as never
    await expect(enqueueAutoCheck(client, { generationId: 'remake-1', publisherId: OWNER, startInput: {}, beats: [] })).resolves.toBe(false)
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  it('a database that does not answer: alerted, claim kept, not retried every minute', async () => {
    const h = harness()
    h.db.add()
    h.db.down = true
    expect(await runAutoCheck(h.deps, AD)).toBe('flagged')
    expect(h.alerts).toHaveLength(1)
    h.db.down = false
    // The flag could not land, so the row still says waiting, but the claim is kept: nothing for 6 minutes.
    for (let minute = 1; minute <= 5; minute += 1) {
      h.clock.now += 60_000
      expect(await runDueAutoChecks(h.deps)).toEqual([])
    }
    expect(h.reviews).toHaveLength(1)
    expect(h.starts).toEqual([])
  })

  it('a run that dies after the remake row is written resumes with the same key: one video, one charge', async () => {
    const h = harness()
    h.db.add()
    let die = true
    const realStart = h.deps.startRemake
    h.deps.startRemake = async (publisher, input, cents, key, original) => {
      if (die) {
        // Killed during the start call.
        die = false
        h.db.crashed = true
        throw new Error('function killed')
      }
      return realStart(publisher, input, cents, key, original)
    }
    await expect(runAutoCheck(h.deps, AD)).rejects.toThrow('function killed')
    h.db.crashed = false
    expect(h.db.remakeRows.map((r) => [r.attempt, r.remake_generation_id])).toEqual([[1, null]])
    // While the claim is fresh, nothing runs.
    h.clock.now += 60_000
    expect(await runDueAutoChecks(h.deps)).toEqual([])
    // Once it is stale, the written remake is resumed with the same key, not a new attempt.
    h.clock.now += AUTO_CHECK_CLAIM_STALE_MS
    expect(await runAutoCheck(h.deps, AD)).toBe('remade')
    expect(h.starts).toEqual([remakeIdempotencyKey(AD, 1)])
    expect(h.db.remakeRows).toHaveLength(1)
    const row = h.db.rows.get(AD)!
    expect(row.remakes).toBe(1)
    // One check (2 cents) and one remake (844 cents) counted once.
    expect(row.spent_cents).toBe(2 + 844)
  })
})

describe('ENG-2267: a captions fail re-burns the same video, then checks it again', () => {
  /** A caption job that burns the queued file at once, as the caption cron would. */
  function captionJob() {
    const state = { reburns: 0, failed: false, queued: [] as string[] }
    return {
      state,
      reburn: async (_publisher: string, id: string) => {
        state.queued.push(id)
        state.reburns += 1
        return { state: 'queued' as const, added: 2 }
      },
      clip: async () => ({ state: 'ready' as const, captionReburns: state.reburns, ...(state.failed ? { captionsFailed: true } : {}) }),
    }
  }

  it('a video that fails only on captions is re-burned and checked again, with no new video', async () => {
    const job = captionJob()
    const h = harness({
      reviews: (_id, call) => (call === 1 ? review(['captions']) : review()),
      reburn: job.reburn,
      clip: job.clip,
    })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['reburned', 'passed'])
    expect(h.starts).toEqual([])
    expect(job.state.queued).toEqual([AD])
    expect(h.reviews).toEqual([AD, AD])
    const row = h.db.rows.get(AD)!
    expect(row.reburns).toBe(1)
    expect(row.remakes).toBe(0)
    expect(row.status).toBe('passed')
    expect(row.results.map((r) => [r.failed ?? [], r.action ?? null])).toEqual([[['captions'], 'reburn'], [[], null]])
    // Two checks, A47 pays them; no remake cost.
    expect(row.spent_cents).toBe(usageCents(0.006) * 2)
  })

  it('an offer fail next to the captions fail still re-burns (the offer is the brief, not the video)', async () => {
    const job = captionJob()
    const h = harness({ reviews: (_id, call) => (call === 1 ? review(['captions', 'offer']) : review(['offer'])), reburn: job.reburn, clip: job.clip })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['reburned', 'flagged'])
    expect(h.starts).toEqual([])
    expect(h.db.rows.get(AD)!.flag_reason).toMatch(/offer failed/)
  })

  it('captions still failing after one re-burn are flagged: never a 2nd re-burn, never a remake', async () => {
    const job = captionJob()
    const h = harness({ reviews: () => review(['captions']), reburn: job.reburn, clip: job.clip })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['reburned', 'flagged'])
    expect(job.state.queued).toHaveLength(1)
    expect(h.starts).toEqual([])
    const row = h.db.rows.get(AD)!
    expect(row.flag_reason).toMatch(/still failing after the captions were burned again/)
    expect(row.results.map((r) => r.action)).toEqual(['reburn', 'flagged'])
  })

  it('the database refuses a 2nd re-burn even if the count in hand is stale', async () => {
    const job = captionJob()
    const h = harness({ reviews: () => review(['captions']), reburn: job.reburn, clip: job.clip })
    h.db.add({ reburns: 1 })
    const row = h.db.rows.get(AD)!
    // The loop reads 1, so it flags without asking; the fake would refuse 2 as well.
    expect(await runAutoCheck(h.deps, AD)).toBe('flagged')
    expect(job.state.queued).toEqual([])
    expect(await h.db.update(AD, 'x', { reburns: 2 })).not.toBe('ok')
    expect(row.reburns).toBe(1)
  })

  it('a re-burn that failed is flagged without paying for another check', async () => {
    const job = captionJob()
    const h = harness({ reviews: () => review(['captions']), reburn: async (p, id) => { const r = await job.reburn(p, id); job.state.failed = true; return r }, clip: job.clip })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['reburned', 'flagged'])
    expect(h.reviews).toEqual([AD])
    expect(h.db.rows.get(AD)!.flag_reason).toMatch(/re-burn failed; the video keeps its first captions/)
  })

  it('a crash after the count but before the re-burn was queued flags without another check', async () => {
    const h = harness({
      reviews: () => review(['captions']),
      reburn: async () => { throw new Error('connection reset') },
      clip: async () => ({ state: 'ready' }),
    })
    h.db.add()
    // An unknown answer is never retried: flagged at once.
    expect(await runAutoCheck(h.deps, AD)).toBe('flagged')
    expect(h.db.rows.get(AD)!.flag_reason).toMatch(/may or may not have been queued/)

    // A row left counted but waiting (the function died before the queue) is flagged, not checked.
    const h2 = harness({ reviews: () => review(['captions']), clip: async () => ({ state: 'ready' }) })
    h2.db.add({ reburns: 1, result: { text: 'x', data: {} as never, generationId: AD, attempt: 0, checkedAt: new Date(T0).toISOString(), failed: ['captions'] } })
    expect(await runAutoCheck(h2.deps, AD)).toBe('flagged')
    expect(h2.reviews).toEqual([])
    expect(h2.db.rows.get(AD)!.flag_reason).toMatch(/counted but never queued/)
  })

  it('nothing to add to the captions, or a clip that cannot be burned again, flags the ad', async () => {
    for (const answer of [{ state: 'unchanged' as const }, { state: 'not_possible' as const, reason: 'the clip is not 9:16' }, { state: 'busy' as const }]) {
      const h = harness({ reviews: () => review(['captions']), reburn: async () => answer })
      h.db.add()
      expect(await runToEnd(h)).toEqual(['flagged'])
      expect(h.reviews).toHaveLength(1)
      expect(h.starts).toEqual([])
    }
  })

  it('a customer ad is never re-burned or remade: it is delivered with its fixes', async () => {
    const job = captionJob()
    const lessons = vi.fn(async () => undefined)
    const h = harness({ staff: false, reviews: () => review(['captions']), reburn: job.reburn, clip: job.clip, proposeLessons: lessons })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['failed'])
    expect(job.state.queued).toEqual([])
    expect(h.db.rows.get(AD)!.result?.action).toBe('delivered')
    expect(lessons).not.toHaveBeenCalled()
  })

  it('check mode never re-burns', async () => {
    const job = captionJob()
    const h = harness({ mode: 'check', reviews: () => review(['captions']), reburn: job.reburn, clip: job.clip })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['flagged'])
    expect(job.state.queued).toEqual([])
  })

  it('caption accuracy is handed to a person, not re-burned', async () => {
    const job = captionJob()
    const h = harness({ reviews: () => review(['caption_match']), reburn: job.reburn, clip: job.clip })
    h.db.add()
    expect(await runToEnd(h)).toEqual(['flagged'])
    expect(job.state.queued).toEqual([])
    expect(h.db.rows.get(AD)!.flag_reason).toMatch(/caption accuracy failed/)
  })

  it('a staff brand fail asks for a lesson with the checks that failed; a lesson error changes nothing', async () => {
    const lessons = vi.fn(async () => { throw new Error('db down') })
    const h = harness({ reviews: () => review(['hook']), quote: 844, proposeLessons: lessons })
    h.db.add()
    expect(await runAutoCheck(h.deps, AD)).toBe('remade')
    expect(lessons).toHaveBeenCalledWith({ generationId: AD, publisherId: OWNER, failed: ['hook'] })
    expect(h.db.rows.get(AD)!.result?.action).toBe('remake')
  })

  it('the get_generation_link line says the captions are being burned again', () => {
    const line = autoCheckLine({
      generation_id: AD,
      status: 'waiting',
      current_generation_id: AD,
      remakes: 0,
      flag_reason: null,
      result: { text: 'This ad did not pass.', data: {} as never, generationId: AD, attempt: 0, checkedAt: '' },
    }, AD, false)
    expect(line).toMatch(/being burned again on the same video/)
    expect(line).not.toMatch(/remake/)
  })

  it('every check has a route, and only captions go to a re-burn', () => {
    for (const id of AD_CHECK_IDS) expect(FIX_ROUTES[id]).toBeDefined()
    expect(AD_CHECK_IDS.filter((id) => FIX_ROUTES[id] === 'caption')).toEqual(['captions'])
    expect(MAX_REBURNS).toBe(1)
  })
})

describe('ENG-2349: a start_video ad from a plan_ad plan runs the same loop', () => {
  // What start_video stores: the exact input it started (plan prompt, product photo, never list), no charge or key.
  const startVideoInput = {
    prompt: 'Lumen Dew serum on a bathroom shelf. @Image 1 is the product.',
    model: 'seedance-2-5',
    duration: 15,
    aspectRatio: '9:16',
    references: [{ id: 'photo-1', role: 'reference_image' }],
    negativePrompt: 'warped hands, a melting product',
  }

  it("a staff brand's remake starts from the stored start_video input with the fix written in, and its captions come from the original ad", async () => {
    const h = harness({ reviews: (_id, call) => (call === 1 ? review(['hook']) : review()) })
    const inputs: Record<string, unknown>[] = []
    const realStart = h.deps.startRemake
    h.deps.startRemake = async (publisher, input, cents, key, original) => {
      inputs.push(input)
      return realStart(publisher, input, cents, key, original)
    }
    const captions = vi.fn(async () => undefined)
    h.deps.saveCaptions = captions
    h.db.add({ start_input: startVideoInput })
    expect(await runToEnd(h)).toEqual(['remade', 'passed'])
    expect(inputs).toHaveLength(1)
    expect(inputs[0]).toMatchObject({ ...startVideoInput, prompt: expect.stringMatching(/^Lumen Dew serum on a bathroom shelf\. @Image 1 is the product\.\n\nFix from the ad check \(remake 1\): hook: /) })
    // The plan's captions are re-read for the remake, keyed by the original ad (saveRemakeCaptions).
    expect(captions).toHaveBeenCalledWith(OWNER, 'remake-1', h.db.rows.get(AD)!.caption_beats, AD)
  })

  it("a customer's failed start_video ad is delivered with the result, never remade", async () => {
    const h = harness({ staff: false, reviews: () => review(['captions', 'offer', 'brand']) })
    h.db.add({ start_input: startVideoInput })
    expect(await runToEnd(h)).toEqual(['failed'])
    expect(h.starts).toEqual([])
    expect(h.db.remakeRows).toEqual([])
    expect(h.db.rows.get(AD)!.status).toBe('failed')
  })
})
