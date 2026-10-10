/** ENG-1152 — the payer of a workspace's carousel edit / layer split, from ENG-1144's decision. */
import { describe, expect, it } from 'vitest'
import { workspaceMediaPayer } from '@/lib/usage/workspace-media-payer'
import { decideWorkspaceBilling, type WorkspaceBillingRow } from '@/lib/usage/workspace-payer'

const STAFF = new Set(['staff-1', 'staff-owner'])
const row = (over: Partial<WorkspaceBillingRow> = {}): WorkspaceBillingRow => ({
  id: 'ws-1', created_by: 'staff-owner', is_test: false, is_personal: false,
  workspace_kind: 'standard', billing_publisher_id: 'client-1', ...over,
})
const payerFor = (r: WorkspaceBillingRow, actor: string, confirmed = false) =>
  workspaceMediaPayer(decideWorkspaceBilling(r, STAFF, actor, confirmed), actor).billingPublisherId

describe('workspaceMediaPayer', () => {
  it('the picked client account pays for a staff member\'s edit', () => {
    expect(payerFor(row(), 'staff-1')).toBe('client-1')
  })

  it('A47 pays → no payer (the owner is charged as before; staff are never decremented)', () => {
    expect(payerFor(row({ billing_publisher_id: null }), 'staff-1')).toBeNull()
    expect(payerFor(row({ is_test: true }), 'staff-1')).toBeNull()
    expect(payerFor(row({ workspace_kind: 'preview' }), 'staff-1')).toBeNull()
    expect(payerFor(row({ billing_publisher_id: 'staff-owner' }), 'staff-1')).toBeNull()
    expect(payerFor(row(), 'staff-1', true)).toBeNull()
  })

  it('the client acting in their own workspace is the same account → no separate payer', () => {
    expect(payerFor(row(), 'client-1')).toBeNull()
    expect(payerFor(row({ is_personal: true, created_by: 'client-1', billing_publisher_id: null }), 'client-1')).toBeNull()
  })

  it('staff in a client\'s personal workspace bill that client, as every other charge does', () => {
    expect(payerFor(row({ is_personal: true, created_by: 'client-2', billing_publisher_id: null }), 'staff-1')).toBe('client-2')
  })
})
