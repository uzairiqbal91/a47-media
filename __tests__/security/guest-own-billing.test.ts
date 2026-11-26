/**
 * ENG-2323 — a review-only guest and their own billing.
 *
 * Andre, 24 Nov: a guest may buy, for their own account only, and stays blocked from everything else
 * (ENG-925). The real gates, the real capability model and the real routes run against one fake
 * database holding TWO people's billing rows, so a route that read anything but the session user's
 * row would open the other person's Stripe customer here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ME = '55555555-5555-4555-8555-555555555555'
const OTHER = '44444444-4444-4444-8444-444444444444'
const WS = '11111111-1111-4111-8111-111111111111'
const ARCHIVED_WS = '22222222-2222-4222-8222-222222222222'

type Row = Record<string, unknown>
interface Person { staff?: boolean; email?: string; confirmed?: boolean; blocked?: boolean; lookupFails?: boolean }

const h = vi.hoisted(() => ({
  signedIn: true,
  person: {} as Record<string, unknown>,
  allowlist: [] as Array<{ email: string; workspace_id: string }>,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  updates: [] as Array<{ table: string; values: Record<string, unknown>; filters: Record<string, unknown> }>,
  rpcs: [] as Array<{ name: string; args: Record<string, unknown> }>,
  stripe: {} as Record<string, unknown>,
}))

/** A PostgREST stand-in that really applies `eq` / `is`, so a wrong filter returns the wrong row. */
function query(table: string) {
  const filters: Row = {}
  let values: Row | null = null
  const rows = () => {
    if (table === 'external_workspace_allowlist') return h.allowlist as unknown as Row[]
    if (table === 'external_workspace_allowlist_block') return (h.person as Person).blocked ? [{ email: filters.email }] : []
    return (h.tables[table] ?? []).filter((row) => Object.entries(filters).every(([k, v]) => (row[k] ?? null) === v))
  }
  const q: Record<string, unknown> = {}
  for (const name of ['select', 'like', 'gt', 'gte', 'in', 'order', 'limit', 'upsert']) q[name] = () => q
  q.eq = (k: string, v: unknown) => { filters[k] = v; return q }
  q.is = q.eq
  q.update = (next: Row) => { values = next; return q }
  q.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null })
  q.then = (resolve: (v: unknown) => unknown) => {
    if (values) h.updates.push({ table, values, filters: { ...filters } })
    return Promise.resolve({ data: rows(), error: null }).then(resolve)
  }
  return q
}

const service = {
  from: (table: string) => query(table),
  rpc: async (name: string, args: Row) => {
    h.rpcs.push({ name, args })
    const person = h.person as Person
    if (name === 'is_staff') {
      return person.lookupFails ? { data: null, error: { message: 'connection reset' } } : { data: person.staff === true, error: null }
    }
    if (name === 'get_allowlisted_workspaces') {
      return { data: h.allowlist.filter((r) => r.email === args.p_email).map(({ workspace_id }) => ({ workspace_id })), error: null }
    }
    if (name === 'usage_summary') return { data: h.tables.usage_summary!.filter((r) => r.publisher_id === args.p_publisher_id), error: null }
    return { data: null, error: null }
  },
  auth: { admin: { getUserById: async () => ({ data: { user: authUser() }, error: null }) } },
}

function authUser() {
  const person = h.person as Person
  return {
    id: ME,
    email: person.email ?? 'guest@client.co',
    email_confirmed_at: person.confirmed === false ? null : '2026-09-01T00:00:00Z',
  }
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.signedIn ? authUser() : null }, error: null }) },
    rpc: async () => ({ data: (h.person as Person).staff === true, error: null }),
  }),
  createServiceClient: async () => service,
}))
vi.mock('@/lib/stripe', () => ({ getStripe: () => h.stripe }))
vi.mock('@/lib/billing/stripe-catalog', () => ({
  priceIdFor: async (_stripe: unknown, key: string) => `price_${key}`,
  ensureWallOfferCoupon: async () => 'coupon_wall',
  ensurePortalConfiguration: vi.fn(async () => 'bpc_1'),
  ensureStripeCatalog: vi.fn(async () => ({})),
  resetCatalogCache: vi.fn(),
}))

import { EXTERNAL_REVIEW_ONLY_MESSAGE, GUEST_OWN_ACCOUNT_MESSAGE } from '@/lib/workspace/mc-capability-gates'
import { POST as checkout } from '@/app/api/checkout/session/route'
import { POST as portal } from '@/app/api/billing/portal/route'
import { POST as autoReload } from '@/app/api/billing/auto-reload/route'
import { POST as catalog } from '@/app/api/billing/catalog/route'
import { GET as billingStatus } from '@/app/api/billing/route'
import { POST as postToSocial } from '@/app/api/social/post/route'

/** Everything a caller could try to smuggle in to reach another person's account. */
const FORGED = {
  userId: OTHER, user_id: OTHER, publisherId: OTHER, publisher_id: OTHER, p_publisher_id: OTHER,
  customer: 'cus_other', customerId: 'cus_other', stripe_customer_id: 'cus_other',
  subscription: 'sub_other', subscription_id: 'sub_other', workspaceId: WS, workspace_id: WS,
  billing_publisher_id: OTHER, metadata: { publisher_id: OTHER }, client_reference_id: OTHER,
}

function post(body: unknown = {}) {
  return new Request(`http://localhost/x?publisher_id=${OTHER}&customer=cus_other&workspaceId=${WS}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-actor-id': OTHER, 'x-publisher-id': OTHER },
    body: JSON.stringify(body),
  })
}

const createSession = vi.fn()
const createCustomer = vi.fn()
const createPortal = vi.fn()
const retrieveSubscription = vi.fn()
const listSubscriptions = vi.fn()

const buyPlan = () => checkout(post({ kind: 'plan', plan: 'editor', ...FORGED }))
const buyExtra = () => checkout(post({ kind: 'extra_usage', amountUsd: 20, ...FORGED }))
const reloadOn = () => autoReload(post({ enabled: true, monthlyCapUsd: 50, ...FORGED }))
const reloadOff = () => autoReload(post({ enabled: false, ...FORGED }))
const openPortal = () => portal(post(FORGED))

const PURCHASES: Array<[string, () => Promise<Response>]> = [['a plan', buyPlan], ['extra usage', buyExtra], ['auto-reload on', reloadOn]]
const ALWAYS: Array<[string, () => Promise<Response>]> = [['the billing portal', openPortal], ['auto-reload off', reloadOff]]

/** On a plan already (extra usage and auto-reload need one) or not yet (a plan needs none). */
function setMine(onPlan: boolean) {
  h.tables.billing_subscriptions = [
    { publisher_id: OTHER, stripe_customer_id: 'cus_other', subscription_id: 'sub_other', plan: 'publisher', plan_state: 'active' },
    { publisher_id: ME, stripe_customer_id: 'cus_me', subscription_id: onPlan ? 'sub_me' : null, plan: onPlan ? 'editor' : null, plan_state: onPlan ? 'active' : 'none' },
  ]
  h.tables.usage_summary = [
    { publisher_id: OTHER, plan: 'publisher', weekly_limit_cents: 9000, used_cents: 0, resets_at: null, extra_cents: 0, is_staff: false },
    { publisher_id: ME, plan: onPlan ? 'editor' : 'free', weekly_limit_cents: 100, used_cents: 0, resets_at: null, extra_cents: 0, is_staff: false },
  ]
}

function actAs(person: Person, allowlist: Array<{ email: string; workspace_id: string }> = []) {
  h.signedIn = true
  h.person = person as Row
  h.allowlist = allowlist
}

const GUEST: Array<[string, () => void]> = [
  ['an invited guest', () => actAs({}, [{ email: 'guest@client.co', workspace_id: WS }])],
  ['a guest on an archived workspace', () => actAs({}, [{ email: 'guest@client.co', workspace_id: ARCHIVED_WS }])],
  ['a coworker who inherits the guest role by email domain', () => actAs({ email: 'colleague@client.co' }, [{ email: 'guest@client.co', workspace_id: WS }])],
  ['a guest who also owns a workspace', () => {
    actAs({}, [{ email: 'guest@client.co', workspace_id: WS }])
    h.tables.client_workspaces = [{ id: ARCHIVED_WS, created_by: ME, archived_at: null }]
  }],
]
const NOT_GUEST: Array<[string, () => void]> = [
  ['a customer', () => actAs({})],
  ['staff who is also on an allowlist', () => actAs({ staff: true }, [{ email: 'guest@client.co', workspace_id: WS }])],
  ['an invited account whose email is not confirmed', () => actAs({ confirmed: false }, [{ email: 'guest@client.co', workspace_id: WS }])],
  ['a guest whose reviewing was switched off', () => actAs({ blocked: true }, [{ email: 'guest@client.co', workspace_id: WS }])],
]

beforeEach(() => {
  vi.clearAllMocks()
  h.updates = []
  h.rpcs = []
  h.tables = {}
  setMine(true)
  createSession.mockResolvedValue({ id: 'cs_me', url: 'https://checkout.stripe.com/me' })
  createCustomer.mockResolvedValue({ id: 'cus_new' })
  createPortal.mockResolvedValue({ url: 'https://billing.stripe.com/me' })
  retrieveSubscription.mockResolvedValue({ default_payment_method: 'pm_me' })
  listSubscriptions.mockResolvedValue({ data: [] })
  h.stripe = {
    checkout: { sessions: { create: createSession, list: async () => ({ data: [] }), expire: vi.fn() } },
    customers: { create: createCustomer, retrieve: vi.fn() },
    subscriptions: { list: listSubscriptions, retrieve: retrieveSubscription },
    billingPortal: { sessions: { create: createPortal } },
    paymentMethods: { list: vi.fn() },
  }
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
})

afterEach(() => vi.unstubAllEnvs())

function run(name: string, call: () => Promise<Response>) {
  if (name === 'a plan') setMine(false)
  return call()
}

/** Nothing in this request may name the other person, wherever it ended up. */
function expectOnlyMine() {
  const stripeCalls = [createSession, createCustomer, createPortal, retrieveSubscription, listSubscriptions].flatMap((m) => m.mock.calls)
  const sent = JSON.stringify([stripeCalls, h.updates, h.rpcs])
  expect(sent).not.toContain('cus_other')
  expect(sent).not.toContain('sub_other')
  expect(sent).not.toContain(OTHER)
  expect(sent).not.toContain(WS)
  for (const update of h.updates) expect(update.filters.publisher_id).toBe(ME)
}

describe('auto-reload with a body that says nothing', () => {
  const bad = [{}, { enabled: 'yes' }, { enabled: 1 }, { enabled: null }, null, 'x']
  const send = (body: unknown) => autoReload(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }) as never)
  it.each(bad)('switch off: a guest is refused before it is read (%j)', async (body) => {
    actAs({}, [{ email: 'guest@client.co', workspace_id: WS }])
    expect((await send(body)).status).toBe(403)
    expect(h.updates).toEqual([])
  })
  it.each(bad)('a customer, and a guest with the switch on, is told to say which (%j)', async (body) => {
    actAs({})
    expect((await send(body)).status).toBe(400)
    vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', 'true')
    actAs({}, [{ email: 'guest@client.co', workspace_id: WS }])
    expect((await send(body)).status).toBe(400)
    vi.unstubAllEnvs()
  })
})

describe('GUEST_OWN_ACCOUNT_ENABLED off (the default)', () => {
  describe.each(GUEST)('%s', (_who, become) => {
    it.each(PURCHASES)('is refused %s before Stripe is reached, and told why', async (name, call) => {
      become()
      const res = await run(name, call)
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'Forbidden', message: EXTERNAL_REVIEW_ONLY_MESSAGE })
      expect(createSession).not.toHaveBeenCalled()
      expect(createCustomer).not.toHaveBeenCalled()
      expect(h.updates).toEqual([])
    })

    it.each(ALWAYS)('may use %s, on their own account only', async (name, call) => {
      become()
      const res = await run(name, call)
      expect(res.status).toBe(200)
      expectOnlyMine()
    })
  })

  it.each(['', 'false', '1', 'TRUE', ' true', 'true\n'])('%j does not switch it on', async (value) => {
    vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', value)
    GUEST[0]![1]()
    expect((await run('a plan', buyPlan)).status).toBe(403)
  })

  it.each(PURCHASES)('a failed access lookup refuses %s with a retryable 503 (fails closed)', async (name, call) => {
    actAs({ lookupFails: true })
    const res = await run(name, call)
    expect(res.status).toBe(503)
    expect(createSession).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
  })

  it.each(ALWAYS)('a failed access lookup never stops %s', async (name, call) => {
    actAs({ lookupFails: true })
    expect((await run(name, call)).status).toBe(200)
  })
})

describe('GUEST_OWN_ACCOUNT_ENABLED=true', () => {
  beforeEach(() => vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', 'true'))

  describe.each(GUEST)('%s', (_who, become) => {
    it.each([...PURCHASES, ...ALWAYS])('may use %s, on their own account only', async (name, call) => {
      become()
      const res = await run(name, call)
      expect(res.status).toBe(200)
      expectOnlyMine()
    })
  })

  it('a plan and its Stripe customer, metadata and idempotency key are all the guest\'s own', async () => {
    GUEST[0]![1]()
    await run('a plan', buyPlan)
    const [params, options] = createSession.mock.calls[0]!
    expect(params).toMatchObject({
      customer: 'cus_me',
      client_reference_id: ME,
      metadata: { kind: 'plan', publisher_id: ME, plan: 'editor' },
      subscription_data: { metadata: { publisher_id: ME } },
      allow_promotion_codes: true,
    })
    expect(options.idempotencyKey).toMatch(new RegExp(`^a47-plan-checkout-${ME}-editor-\\d+$`))
  })

  it('a guest with no Stripe customer gets a new one, never one found by email or request', async () => {
    GUEST[0]![1]()
    setMine(false)
    h.tables.billing_subscriptions = h.tables.billing_subscriptions!.filter((r) => r.publisher_id !== ME)
    expect((await buyPlan()).status).toBe(200)
    expect(createCustomer).toHaveBeenCalledWith(
      { email: 'guest@client.co', metadata: { publisher_id: ME } },
      { idempotencyKey: `a47-customer-${ME}` },
    )
    expectOnlyMine()
  })

  it('keeps every other checkout rule: no second plan, no extra usage without a plan, no wall offer that is not open', async () => {
    GUEST[0]![1]()
    expect((await buyPlan()).status).toBe(409)
    setMine(false)
    expect((await buyExtra()).status).toBe(403)
    expect((await checkout(post({ kind: 'plan', plan: 'editor', offer: 'wall' }))).status).toBe(410)
    expect((await reloadOn()).status).toBe(403)
    expect(createSession).not.toHaveBeenCalled()
  })

  it.each(PURCHASES)('a failed access lookup still refuses %s with a retryable 503 (fails closed)', async (name, call) => {
    actAs({ lookupFails: true })
    expect((await run(name, call)).status).toBe(503)
    expect(createSession).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
  })

  // The same switch opens creating (guest-own-account.test.ts). Publishing and brand work stay blocked.
  it('a guest on a paid plan still cannot post, and is told what they can do', async () => {
    GUEST[0]![1]()
    const res = await postToSocial(post({ contentOutputId: WS, platform: 'x' }) as never)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Forbidden', message: GUEST_OWN_ACCOUNT_MESSAGE })
  })

  it('the Stripe catalog stays staff only', async () => {
    GUEST[0]![1]()
    expect((await catalog()).status).toBe(403)
  })
})

describe.each(['', 'true'])('GUEST_OWN_ACCOUNT_ENABLED=%j, everyone else is unchanged', (value) => {
  beforeEach(() => vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', value))

  describe.each(NOT_GUEST)('%s', (_who, become) => {
    it.each([...PURCHASES, ...ALWAYS])('may use %s, on their own account only', async (name, call) => {
      become()
      expect((await run(name, call)).status).toBe(200)
      expectOnlyMine()
    })
  })

  it.each([...PURCHASES, ...ALWAYS])('signed out: %s is a 401', async (name, call) => {
    actAs({})
    h.signedIn = false
    expect((await run(name, call)).status).toBe(401)
  })
})

it('GET /api/billing shows a guest their own billing only', async () => {
  GUEST[0]![1]()
  const res = await billingStatus()
  expect(res.status).toBe(200)
  expect(await res.json()).toMatchObject({ plan: 'editor', subscribedPlan: 'editor' })
  expect(JSON.stringify(h.rpcs)).not.toContain(OTHER)
})
