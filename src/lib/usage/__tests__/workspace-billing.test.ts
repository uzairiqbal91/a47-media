import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BillingFakeDb, seedWorkspace } from './billing-fake-db'
import {
  asA47Paid,
  backgroundWorkGate,
  chargeAgentTool,
  chargeBackgroundWork,
  chargeWorkspaceUsage,
  currentWindowStart,
  decideWorkspaceBilling,
  lowerA47AgentToolRecord,
  noteWorkspaceOutOfUsage,
  outOfUsageMessage,
  recordStaffConfirmedTurn,
  resolveWorkspaceBilling,
  staffConfirmedTurnKey,
  workspaceCanPay,
  type WorkspaceBillingRow,
} from '@/lib/usage/workspace-billing'

const DAY = 24 * 60 * 60 * 1000

/** Usage left for a publisher, written both where the read-only check looks and where deduct does. */
function setUsage(db: BillingFakeDb, publisherId: string, input: { limit: number; used: number; extra: number; periodStart?: string }) {
  const periodStart = input.periodStart ?? new Date(Date.now() - DAY).toISOString()
  db.tables.credits = (db.tables.credits ?? []).filter((r) => r.publisher_id !== publisherId)
  db.tables.usage_allowances = (db.tables.usage_allowances ?? []).filter((r) => r.publisher_id !== publisherId)
  db.rows('credits').push({ publisher_id: publisherId, balance: input.extra })
  db.rows('usage_allowances').push({
    publisher_id: publisherId,
    weekly_limit_cents: input.limit,
    used_cents: input.used,
    period_start: periodStart,
    anchor_at: periodStart,
  })
  db.left[publisherId] = Math.max(0, input.limit - input.used) + input.extra
}

const row = (over: Partial<WorkspaceBillingRow> = {}): WorkspaceBillingRow => ({
  id: 'ws-1',
  created_by: 'staff-owner',
  is_test: false,
  is_personal: false,
  workspace_kind: 'standard',
  billing_publisher_id: 'client-1',
  ...over,
})
const STAFF = new Set(['staff-owner', 'staff-actor', 'staff-limited'])
/** Staff with unlimited usage. 'staff-limited' is staff (admin) without it. */
const UNLIMITED = new Set(['staff-owner', 'staff-actor'])

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('who pays — decideWorkspaceBilling', () => {
  it('a picked client account pays, never the acting staff member', () => {
    const billing = decideWorkspaceBilling(row(), STAFF, 'staff-actor')
    expect(billing).toMatchObject({ paidBy: 'client', billingPublisherId: 'client-1', chargeTo: 'client-1', a47Reason: null })
  })

  it('no account picked: A47 pays; the cost stays on an unlimited actor’s ledger (never decremented)', () => {
    const billing = decideWorkspaceBilling(row({ billing_publisher_id: null }), STAFF, 'staff-actor', false, UNLIMITED)
    expect(billing).toMatchObject({ paidBy: 'a47', a47Reason: 'no_billing_account', chargeTo: 'staff-actor' })
  })

  it('A47-paid work never charges a staff member without unlimited usage', () => {
    const billing = decideWorkspaceBilling(row({ billing_publisher_id: null }), STAFF, 'staff-limited', false, UNLIMITED)
    expect(billing).toMatchObject({ paidBy: 'a47', a47Reason: 'no_billing_account', chargeTo: null, actorIsStaff: true, actorHasUnlimitedUsage: false })
    expect(asA47Paid(decideWorkspaceBilling(row(), STAFF, 'staff-limited', false, UNLIMITED), 'staff_confirmed').chargeTo).toBeNull()
    // Without the unlimited set nobody is unlimited: A47 pays and nobody is charged.
    expect(decideWorkspaceBilling(row({ billing_publisher_id: null }), STAFF, 'staff-actor').chargeTo).toBeNull()
  })

  it('no account picked and no staff actor (a cron): A47 pays and nobody is charged', () => {
    const billing = decideWorkspaceBilling(row({ billing_publisher_id: null }), STAFF, null)
    expect(billing).toMatchObject({ paidBy: 'a47', chargeTo: null })
  })

  it('a staff-run test client never charges the client account', () => {
    expect(decideWorkspaceBilling(row({ is_test: true }), STAFF, 'staff-actor').a47Reason).toBe('test_workspace')
  })

  it('is_test is owner-writable, so a NON-staff owner flipping it does not stop their own charges', () => {
    const billing = decideWorkspaceBilling(
      row({ created_by: 'owner-1', is_personal: true, is_test: true, billing_publisher_id: null }),
      new Set(),
      'owner-1',
    )
    expect(billing).toMatchObject({ paidBy: 'client', chargeTo: 'owner-1' })
  })

  it('a staff account picked as the billing account is not charged (A47 pays)', () => {
    const billing = decideWorkspaceBilling(row({ billing_publisher_id: 'staff-owner' }), STAFF, 'staff-actor')
    expect(billing).toMatchObject({ paidBy: 'a47', a47Reason: 'staff_account' })
  })

  it('a Mission Control preview is always on A47', () => {
    expect(decideWorkspaceBilling(row({ workspace_kind: 'mission_control_preview' }), STAFF, null).a47Reason).toBe('preview_workspace')
  })

  it('a personal workspace with no picked account bills its non-staff owner, as before', () => {
    const billing = decideWorkspaceBilling(row({ created_by: 'owner-1', is_personal: true, billing_publisher_id: null }), new Set(), 'owner-1')
    expect(billing).toMatchObject({ paidBy: 'client', billingPublisherId: 'owner-1' })
  })

  it('a recorded "run on A47" moves the turn to A47 whoever the turn runs as (only staff routes write it)', () => {
    expect(decideWorkspaceBilling(row(), STAFF, 'staff-actor', true, UNLIMITED)).toMatchObject({ paidBy: 'a47', a47Reason: 'staff_confirmed', chargeTo: 'staff-actor' })
    // An automation runs as its owner, who may not be staff: still A47, and nothing is charged.
    expect(decideWorkspaceBilling(row(), STAFF, 'someone-else', true)).toMatchObject({ paidBy: 'a47', a47Reason: 'staff_confirmed', chargeTo: null })
    expect(decideWorkspaceBilling(row(), STAFF, 'someone-else', false)).toMatchObject({ paidBy: 'client' })
  })

  it('asA47Paid moves one action off the client', () => {
    const billing = asA47Paid(decideWorkspaceBilling(row(), STAFF, 'staff-actor', false, UNLIMITED), 'first_brand_setup')
    expect(billing).toMatchObject({ paidBy: 'a47', a47Reason: 'first_brand_setup', chargeTo: 'staff-actor' })
  })
})

describe('ENG-2107: a brand a customer created for themselves', () => {
  const customerBrand = (over: Partial<WorkspaceBillingRow> = {}) =>
    row({ created_by: 'customer-1', is_personal: false, billing_publisher_id: null, origin: 'chat', ...over })

  it('is paid by its creator, not A47 (it used to fall through to no_billing_account)', () => {
    expect(decideWorkspaceBilling(customerBrand(), STAFF, 'customer-1')).toMatchObject({
      paidBy: 'client', billingPublisherId: 'customer-1', chargeTo: 'customer-1', a47Reason: null, selfServe: true,
    })
  })

  it('a staff member working in it still charges the customer', () => {
    expect(decideWorkspaceBilling(customerBrand(), STAFF, 'staff-actor', false, UNLIMITED)).toMatchObject({ paidBy: 'client', chargeTo: 'customer-1' })
  })

  it('a staff "run on A47" never moves it to A47', () => {
    expect(decideWorkspaceBilling(customerBrand(), STAFF, 'staff-actor', true, UNLIMITED)).toMatchObject({ paidBy: 'client', chargeTo: 'customer-1' })
    const billing = decideWorkspaceBilling(customerBrand(), STAFF, 'staff-actor', false, UNLIMITED)
    expect(asA47Paid(billing, 'staff_confirmed')).toMatchObject({ paidBy: 'client', chargeTo: 'customer-1' })
  })

  it('free brand setup is still on A47', () => {
    const billing = asA47Paid(decideWorkspaceBilling(customerBrand(), STAFF, 'customer-1'), 'first_brand_setup')
    expect(billing).toMatchObject({ paidBy: 'a47', a47Reason: 'first_brand_setup' })
  })

  it('ignores an owner-set is_test: the creator pays', () => {
    expect(decideWorkspaceBilling(customerBrand({ is_test: true }), STAFF, 'customer-1')).toMatchObject({ paidBy: 'client', chargeTo: 'customer-1', selfServe: true })
  })

  it('a payer staff picked (customers cannot write it) keeps the usual picked-payer rules', () => {
    const picked = decideWorkspaceBilling(customerBrand({ billing_publisher_id: 'client-9' }), STAFF, 'customer-1')
    expect(picked).toMatchObject({ paidBy: 'client', chargeTo: 'client-9' })
    expect(picked.selfServe).toBeUndefined()
  })

  it('ENG-2109: an agency workspace whose creator is not (or no longer) staff keeps the usual rules', () => {
    const agency = decideWorkspaceBilling(customerBrand({ origin: 'mission_control' }), STAFF, 'customer-1')
    expect(agency).toMatchObject({ paidBy: 'a47', a47Reason: 'no_billing_account' })
    expect(agency.selfServe).toBeUndefined()
  })

  it('staff-created brands and personal workspaces are unchanged', () => {
    expect(decideWorkspaceBilling(row({ billing_publisher_id: null }), STAFF, 'staff-actor').a47Reason).toBe('no_billing_account')
    expect(decideWorkspaceBilling(row({ is_test: true, billing_publisher_id: null }), STAFF, 'staff-actor').a47Reason).toBe('test_workspace')
    const personal = decideWorkspaceBilling(customerBrand({ is_personal: true }), STAFF, 'customer-1')
    expect(personal.selfServe).toBeUndefined()
    expect(decideWorkspaceBilling(customerBrand({ is_personal: true }), STAFF, 'staff-actor', true).a47Reason).toBe('staff_confirmed')
  })

  it('out of usage: staff are not offered "Run on A47"', () => {
    const billing = decideWorkspaceBilling(customerBrand(), STAFF, 'staff-actor')
    expect(outOfUsageMessage(billing)).not.toContain('Run on A47')
    expect(outOfUsageMessage(billing)).toContain('A47 does not cover')
    expect(outOfUsageMessage(decideWorkspaceBilling(row(), STAFF, 'staff-actor'))).toContain('Run on A47')
  })
})

describe('resolveWorkspaceBilling reads the workspace and the staff-confirmed turn', () => {
  it('finds a staff "run on A47" confirmation for that turn only', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    await recordStaffConfirmedTurn(db as never, { workspaceId: 'ws-1', taskId: 'task-1', actorUserId: 'staff-actor', billingPublisherId: 'client-1' })

    const confirmed = await resolveWorkspaceBilling(db as never, { workspaceId: 'ws-1', actorUserId: 'staff-actor', taskId: 'task-1' })
    const other = await resolveWorkspaceBilling(db as never, { workspaceId: 'ws-1', actorUserId: 'staff-actor', taskId: 'task-2' })
    expect(confirmed.a47Reason).toBe('staff_confirmed')
    expect(other.paidBy).toBe('client')
    expect(db.rows('workspace_usage_events').map((r) => r.dedupe_key)).toEqual([staffConfirmedTurnKey('task-1')])
  })
})

describe('chargeWorkspaceUsage — routing and idempotency', () => {
  it('charges the client account, records who paid, and charges a repeat of the same key once', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    setUsage(db, 'client-1', { limit: 375, used: 0, extra: 0 })
    const billing = await resolveWorkspaceBilling(db as never, { workspaceId: 'ws-1', actorUserId: 'staff-actor' })

    const first = await chargeWorkspaceUsage(db as never, { billing, kind: 'piece', cents: 54, dedupeKey: 'piece:run-1', description: 'Text piece' })
    const again = await chargeWorkspaceUsage(db as never, { billing, kind: 'piece', cents: 54, dedupeKey: 'piece:run-1', description: 'Text piece' })

    expect(first).toMatchObject({ status: 'ok', paidBy: 'client', chargedTo: 'client-1', cents: 54, alreadyCharged: false })
    expect(again).toMatchObject({ status: 'ok', alreadyCharged: true })
    expect(db.deducts).toHaveLength(1)
    expect(db.deducts[0].publisherId).toBe('client-1')
    expect(db.left['client-1']).toBe(375 - 54)
    expect(db.rows('workspace_usage_events')).toEqual([
      expect.objectContaining({ dedupe_key: 'piece:run-1', paid_by: 'client', billing_publisher_id: 'client-1', cents: 54, a47_reason: null }),
    ])
  })

  it('no billing account: nobody is charged, A47 is recorded as paying', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db, { billing_publisher_id: null })
    const billing = await resolveWorkspaceBilling(db as never, { workspaceId: 'ws-1', actorUserId: null })

    const charge = await chargeWorkspaceUsage(db as never, { billing, kind: 'morning_run', cents: 149, dedupeKey: 'morning:p1', description: 'Morning' })

    expect(charge).toMatchObject({ status: 'ok', paidBy: 'a47', chargedTo: null })
    expect(db.deducts).toHaveLength(0)
    expect(db.rows('workspace_usage_events')[0]).toMatchObject({ paid_by: 'a47', a47_reason: 'no_billing_account' })
  })

  it('out of usage: refuses by default and emails once; "a47" records A47 paying instead', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    setUsage(db, 'client-1', { limit: 375, used: 375, extra: 0 })
    const billing = await resolveWorkspaceBilling(db as never, { workspaceId: 'ws-1', actorUserId: 'staff-actor' })

    const refused = await chargeWorkspaceUsage(db as never, { billing, kind: 'read_image', cents: 2, dedupeKey: 'a', description: 'x' })
    const absorbed = await chargeWorkspaceUsage(db as never, { billing, kind: 'chat_turn', cents: 30, dedupeKey: 'turn:t1', description: 'x', whenOutOfUsage: 'a47' })

    expect(refused).toEqual({ status: 'out_of_usage', billingPublisherId: 'client-1', cents: 2 })
    expect(absorbed).toMatchObject({ status: 'ok', paidBy: 'a47', a47Reason: 'client_out_of_usage', chargedTo: null })
    expect(db.deducts).toHaveLength(0)
    expect(db.rows('workspace_usage_notices')).toHaveLength(1)
  })
})

describe('agent tools bill the workspace, not the acting human', () => {
  it('a tool charge lands on the client account and returns a plain refusal when out', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    setUsage(db, 'client-1', { limit: 375, used: 0, extra: 0 })

    const charged = await chargeAgentTool(db as never, {
      workspaceId: 'ws-1', actorUserId: 'staff-actor', kind: 'watch_video', cents: 34, dedupeId: '00000000-0000-4000-8000-000000000001', description: 'watch',
    })
    expect(charged.ok && charged.charge.chargedTo).toBe('client-1')
    expect(db.deducts.map((d) => d.publisherId)).toEqual(['client-1'])

    setUsage(db, 'client-1', { limit: 375, used: 375, extra: 0 })
    const refused = await chargeAgentTool(db as never, {
      workspaceId: 'ws-1', actorUserId: 'staff-actor', kind: 'watch_video', cents: 34, dedupeId: '00000000-0000-4000-8000-000000000002', description: 'watch',
    })
    expect(refused).toEqual({ ok: false, reason: 'out_of_usage', error: expect.stringMatching(/client's weekly usage is used up[\s\S]*Run on A47/) })
  })

  it('inside a turn staff chose to run on A47, the tool is not charged to the client', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    setUsage(db, 'client-1', { limit: 375, used: 375, extra: 0 })
    await recordStaffConfirmedTurn(db as never, { workspaceId: 'ws-1', taskId: 'task-9', actorUserId: 'staff-actor', billingPublisherId: 'client-1' })

    const charged = await chargeAgentTool(db as never, {
      workspaceId: 'ws-1', actorUserId: 'staff-actor', taskId: 'task-9', kind: 'read_image', cents: 2, dedupeId: '00000000-0000-4000-8000-000000000003', description: 'read',
    })
    expect(charged.ok && charged.charge).toMatchObject({ paidBy: 'a47', a47Reason: 'staff_confirmed', chargedTo: 'staff-actor' })
    expect(db.left['client-1']).toBe(0)
  })

  it('a staff member without unlimited usage running on A47 is not charged either', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    setUsage(db, 'client-1', { limit: 375, used: 375, extra: 0 })
    setUsage(db, 'staff-limited', { limit: 100, used: 0, extra: 500 })
    await recordStaffConfirmedTurn(db as never, { workspaceId: 'ws-1', taskId: 'task-10', actorUserId: 'staff-limited', billingPublisherId: 'client-1' })

    const charged = await chargeAgentTool(db as never, {
      workspaceId: 'ws-1', actorUserId: 'staff-limited', taskId: 'task-10', kind: 'read_image', cents: 2, dedupeId: '00000000-0000-4000-8000-000000000004', description: 'read',
    })
    expect(charged.ok && charged.charge).toMatchObject({ paidBy: 'a47', a47Reason: 'staff_confirmed', chargedTo: null })
    expect(db.left['staff-limited']).toBe(600)
    expect(db.left['client-1']).toBe(0)
  })
})

describe('ENG-2123 — lowering an A47-paid tool record', () => {
  const recorded = (db: BillingFakeDb, dedupeId: string) =>
    db.rows('workspace_usage_events').find((r) => r.dedupe_key === `tool:${dedupeId}`)?.cents

  it('a caption-only watch A47 paid for is recorded at 21¢, not 34¢; never raised', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db, { billing_publisher_id: null })
    const dedupeId = '00000000-0000-4000-8000-000000000021'
    const charged = await chargeAgentTool(db as never, {
      workspaceId: 'ws-1', actorUserId: 'staff-owner', kind: 'watch_video', cents: 34, dedupeId, description: 'watch',
    })
    expect(charged.ok && charged.charge).toMatchObject({ paidBy: 'a47' })
    expect(recorded(db, dedupeId)).toBe(34)
    if (!charged.ok) throw new Error('not charged')

    await lowerA47AgentToolRecord(db as never, { charge: charged.charge, workspaceId: 'ws-1', dedupeId, cents: 21 })
    expect(recorded(db, dedupeId)).toBe(21)
    await lowerA47AgentToolRecord(db as never, { charge: charged.charge, workspaceId: 'ws-1', dedupeId, cents: 30 })
    expect(recorded(db, dedupeId)).toBe(21)
  })

  it('a client-paid watch keeps its record (its credit refund lowers what the client paid)', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    setUsage(db, 'client-1', { limit: 375, used: 0, extra: 0 })
    const dedupeId = '00000000-0000-4000-8000-000000000022'
    const charged = await chargeAgentTool(db as never, {
      workspaceId: 'ws-1', actorUserId: 'staff-actor', kind: 'watch_video', cents: 34, dedupeId, description: 'watch',
    })
    if (!charged.ok) throw new Error('not charged')
    expect(charged.charge.paidBy).toBe('client')
    await lowerA47AgentToolRecord(db as never, { charge: charged.charge, workspaceId: 'ws-1', dedupeId, cents: 21 })
    expect(recorded(db, dedupeId)).toBe(34)
  })
})

describe('background work pauses and resumes by itself', () => {
  it('pauses while the client cannot pay, then runs again after extra usage or the weekly reset', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    setUsage(db, 'client-1', { limit: 375, used: 375, extra: 0 })

    const paused = await backgroundWorkGate(db as never, { workspaceId: 'ws-1', actorUserId: 'staff-owner', cents: 149 })
    expect(paused).toMatchObject({ run: false, reason: 'client_out_of_usage' })

    setUsage(db, 'client-1', { limit: 375, used: 375, extra: 2000 })
    expect((await backgroundWorkGate(db as never, { workspaceId: 'ws-1', cents: 149 })).run).toBe(true)

    // A week later the window has rolled: the read-only check sees the full limit again.
    setUsage(db, 'client-1', { limit: 375, used: 375, extra: 0, periodStart: new Date(Date.now() - 8 * DAY).toISOString() })
    expect((await backgroundWorkGate(db as never, { workspaceId: 'ws-1', cents: 149 })).run).toBe(true)
  })

  it('A47-paid workspaces never pause', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db, { billing_publisher_id: null })
    expect((await backgroundWorkGate(db as never, { workspaceId: 'ws-1', cents: 149 })).run).toBe(true)
  })

  it('a finished background job is charged once; a client who ran out meanwhile means A47 pays', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    setUsage(db, 'client-1', { limit: 375, used: 300, extra: 0 })

    await chargeBackgroundWork(db as never, { workspaceId: 'ws-1', kind: 'morning_run', cents: 149, dedupeKey: 'morning:p1', description: 'Morning' })
    expect(db.deducts).toHaveLength(0)
    expect(db.rows('workspace_usage_events')[0]).toMatchObject({ paid_by: 'a47', a47_reason: 'client_out_of_usage' })
  })

  it('workspaceCanPay compares against the action’s own price', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    setUsage(db, 'client-1', { limit: 375, used: 300, extra: 0 })
    const billing = await resolveWorkspaceBilling(db as never, { workspaceId: 'ws-1' })
    expect(await workspaceCanPay(db as never, billing, 4)).toBe(true)
    expect(await workspaceCanPay(db as never, billing, 149)).toBe(false)
  })
})

describe('the out-of-usage email goes out once per weekly window', () => {
  it('emails the client and the workspace staff, once, and again in the next window', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    const start = new Date(Date.now() - DAY).toISOString()
    setUsage(db, 'client-1', { limit: 375, used: 375, extra: 0, periodStart: start })
    const billing = await resolveWorkspaceBilling(db as never, { workspaceId: 'ws-1' })
    const send = vi.fn(async (_input: { to: string | string[]; subject: string; text: string }) => ({ sent: true }))

    const first = await noteWorkspaceOutOfUsage(db as never, billing, { send })
    const second = await noteWorkspaceOutOfUsage(db as never, billing, { send })

    expect(first.sent).toBe(true)
    expect(second).toMatchObject({ sent: false, reason: 'already sent this week' })
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[0][0]).toMatchObject({ to: 'client@example.com', subject: 'Your A47 weekly usage is used up' })
    expect(send.mock.calls[1][0]).toMatchObject({ to: ['owner@a47.ae', 'am@a47.ae'] })

    // The week resets (the allowance's window moves on): a new notice.
    const nextStart = new Date(Date.parse(start) + 7 * DAY).toISOString()
    db.rows('usage_allowances')[0].period_start = nextStart
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(nextStart) + DAY)
    const nextWeek = await noteWorkspaceOutOfUsage(db as never, billing, { send })
    expect(nextWeek.sent).toBe(true)
    expect(db.rows('workspace_usage_notices')).toHaveLength(2)
  })

  it('one email per billing ACCOUNT per window, however many of its workspaces hit the limit', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    db.rows('client_workspaces').push({ id: 'ws-2', name: 'Second brand', created_by: 'staff-owner', am_user_id: null, is_test: false, is_personal: false, workspace_kind: 'standard', billing_publisher_id: 'client-1' })
    setUsage(db, 'client-1', { limit: 375, used: 375, extra: 0 })
    const send = vi.fn(async (_input: { to: string | string[]; subject: string; text: string }) => ({ sent: true }))

    await noteWorkspaceOutOfUsage(db as never, await resolveWorkspaceBilling(db as never, { workspaceId: 'ws-1' }), { send })
    const second = await noteWorkspaceOutOfUsage(db as never, await resolveWorkspaceBilling(db as never, { workspaceId: 'ws-2' }), { send })

    expect(second).toMatchObject({ sent: false, reason: 'already sent this week' })
    const clientMails = send.mock.calls.filter((call) => call[0].to === 'client@example.com')
    expect(clientMails).toHaveLength(1)
    // The one email names every workspace the account pays for.
    expect(clientMails[0][0].text).toContain('work for Torchlight 10 and Second brand is paused')
  })

  it('says "not enough left to run the morning brief" when some usage remains, "used up" when none does', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    setUsage(db, 'client-1', { limit: 375, used: 300, extra: 0 })
    const send = vi.fn(async (_input: { to: string | string[]; subject: string; text: string }) => ({ sent: true }))
    await noteWorkspaceOutOfUsage(db as never, await resolveWorkspaceBilling(db as never, { workspaceId: 'ws-1' }), { send, action: 'the morning brief' })
    expect(send.mock.calls[0][0]).toMatchObject({
      subject: 'Not enough A47 usage left this week',
      text: expect.stringContaining('not enough usage left this week to run the morning brief'),
    })
  })

  it('never emails a non-staff account manager or anyone when A47 pays', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db, { am_user_id: 'someone-else' })
    db.emails['someone-else'] = 'outsider@example.com'
    setUsage(db, 'client-1', { limit: 375, used: 375, extra: 0 })
    const send = vi.fn(async () => ({ sent: true }))
    await noteWorkspaceOutOfUsage(db as never, await resolveWorkspaceBilling(db as never, { workspaceId: 'ws-1' }), { send })
    expect(send.mock.calls.flatMap((call) => ([] as string[]).concat((call as unknown as [{ to: string | string[] }])[0].to))).not.toContain('outsider@example.com')

    const a47 = new BillingFakeDb()
    seedWorkspace(a47, { billing_publisher_id: null })
    const none = await noteWorkspaceOutOfUsage(a47 as never, await resolveWorkspaceBilling(a47 as never, { workspaceId: 'ws-1' }), { send: vi.fn() })
    expect(none.sent).toBe(false)
  })
})

describe('currentWindowStart', () => {
  it('keeps the stored window inside its week and rolls whole weeks from the anchor after it', () => {
    const anchor = '2026-10-01T00:00:00.000Z'
    expect(currentWindowStart(anchor, anchor, Date.parse('2026-10-03T00:00:00Z'))).toBe(anchor)
    expect(currentWindowStart(anchor, anchor, Date.parse('2026-10-16T00:00:00Z'))).toBe('2026-10-15T00:00:00.000Z')
  })
})
