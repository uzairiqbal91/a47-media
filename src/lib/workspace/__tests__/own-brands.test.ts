import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { hasOwnBrands, listOwnBrands } from '../own-brands'
import { isOwnBrandClientView } from '../client-view'

function db(result: { data: unknown; error: unknown; count?: number }) {
  const calls: Array<[string, unknown[]]> = []
  const q: Record<string, unknown> = {}
  for (const name of ['select', 'eq', 'is', 'or', 'order', 'limit']) {
    q[name] = (...args: unknown[]) => { calls.push([name, args]); return q }
  }
  q.then = (resolve: (v: unknown) => void) => resolve(result)
  return { client: { from: vi.fn(() => q) } as unknown as SupabaseClient, calls }
}

describe('listOwnBrands (ENG-2108)', () => {
  it('reads only the signed-in person\'s own, non-personal, unarchived brands', async () => {
    const { client, calls } = db({ data: [
      { id: 'b1', name: 'Kettle & Co', onboarding_status: 'onboarded' },
      { id: 'b2', name: '  ', onboarding_status: 'onboarding' },
    ], error: null })
    await expect(listOwnBrands(client, 'user-1')).resolves.toEqual([
      { id: 'b1', name: 'Kettle & Co', live: true, href: '/w/b1/approvals' },
      { id: 'b2', name: 'Untitled brand', live: false, href: '/w/b2/approvals' },
    ])
    expect(calls).toContainEqual(['eq', ['created_by', 'user-1']])
    expect(calls).toContainEqual(['eq', ['workspace_kind', 'standard']])
    expect(calls).toContainEqual(['is', ['archived_at', null]])
    expect(calls).toContainEqual(['eq', ['is_personal', false]])
    expect(calls).toContainEqual(['eq', ['origin', 'chat']])
  })

  it('throws on a failed read; hasOwnBrands hides the row instead', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client } = db({ data: null, error: { message: 'down' } })
    await expect(listOwnBrands(client, 'user-1')).rejects.toThrow('Brand list read failed')
    await expect(hasOwnBrands(client, 'user-1')).resolves.toBe(false)
  })

  it('hasOwnBrands counts the person\'s own brands without reading rows', async () => {
    const one = db({ data: null, count: 1, error: null } as never)
    await expect(hasOwnBrands(one.client, 'u')).resolves.toBe(true)
    expect(one.calls).toContainEqual(['select', ['id', { count: 'exact', head: true }]])
    expect(one.calls).toContainEqual(['eq', ['created_by', 'u']])
    await expect(hasOwnBrands(db({ data: null, count: 0, error: null } as never).client, 'u')).resolves.toBe(false)
  })
})

describe('isOwnBrandClientView (ENG-2108)', () => {
  const ws = (createdBy: string, isPersonal: boolean | null = false, origin = 'chat') => ({ created_by: createdBy, is_personal: isPersonal, origin })

  it('a customer on a brand they created gets the client view', () => {
    expect(isOwnBrandClientView({ kind: 'none' }, ws('u1'), 'u1')).toBe(true)
    expect(isOwnBrandClientView({ kind: 'none' }, ws('u1', null), 'u1')).toBe(true)
  })

  it('not their personal workspace, not someone else\'s, not staff, invited clients or an unknown role', () => {
    expect(isOwnBrandClientView({ kind: 'none' }, ws('u1', true), 'u1')).toBe(false)
    expect(isOwnBrandClientView({ kind: 'none' }, ws('u2'), 'u1')).toBe(false)
    expect(isOwnBrandClientView({ kind: 'staff' }, ws('u1'), 'u1')).toBe(false)
    expect(isOwnBrandClientView({ kind: 'external' }, ws('u1'), 'u1')).toBe(false)
    expect(isOwnBrandClientView({ kind: 'unknown' }, ws('u1'), 'u1')).toBe(false)
    // ENG-2109: an agency workspace whose creator is not staff is not a customer brand.
    expect(isOwnBrandClientView({ kind: 'none' }, ws('u1', false, 'mission_control'), 'u1')).toBe(false)
  })
})
