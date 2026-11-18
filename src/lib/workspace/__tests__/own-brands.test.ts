import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { hasOwnBrands, listOwnBrands, ownBrandLine } from '../own-brands'
import { isOwnBrandClientView } from '../client-view'

/** Every migration that (re)defines add_brand's brand check, newest last. */
function brandCheckMigrations(): Array<{ file: string; sql: string }> {
  const dir = path.join(process.cwd(), 'supabase/migrations')
  return fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
    .map((file) => ({ file, sql: fs.readFileSync(path.join(dir, file), 'utf8') }))
    .filter(({ sql }) => sql.includes("raise exception 'brand_exists'"))
}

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
      { id: 'b1', name: 'Kettle & Co', onboarding_status: 'onboarded', origin: 'chat' },
      { id: 'b2', name: '  ', onboarding_status: 'onboarding', origin: 'chat' },
    ], error: null })
    await expect(listOwnBrands(client, 'user-1')).resolves.toEqual([
      { id: 'b1', name: 'Kettle & Co', live: true, href: '/w/b1/approvals', origin: 'chat' },
      { id: 'b2', name: 'Untitled brand', live: false, href: '/w/b2/approvals', origin: 'chat' },
    ])
    expect(calls).toContainEqual(['eq', ['created_by', 'user-1']])
    expect(calls).toContainEqual(['eq', ['workspace_kind', 'standard']])
    expect(calls).toContainEqual(['is', ['archived_at', null]])
    expect(calls).toContainEqual(['eq', ['is_personal', false]])
  })

  it('ENG-2131: brands made in Mission Control are listed too, and say so', async () => {
    const { client, calls } = db({ data: [
      { id: 'mc1', name: 'Kettle & Co', onboarding_status: 'onboarded', origin: 'mission_control' },
      { id: 'c1', name: 'Vale & Loom', onboarding_status: 'onboarding', origin: 'chat' },
      { id: 'old', name: 'Old row', onboarding_status: 'onboarded', origin: null },
    ], error: null })
    const brands = await listOwnBrands(client, 'fish')
    expect(brands.map((b) => [b.id, b.origin])).toEqual([['mc1', 'mission_control'], ['c1', 'chat'], ['old', 'mission_control']])
    expect(calls.some(([, args]) => args[0] === 'origin')).toBe(false)
    expect(ownBrandLine(brands[0]!)).toBe('- Kettle & Co (mc1), made in Mission Control')
    expect(ownBrandLine(brands[1]!)).toBe('- Vale & Loom (c1), voice not set up yet')
  })

  it('ENG-2131: matches add_brand\'s SQL check (same owner, not personal, not archived, any origin)', async () => {
    const migrations = brandCheckMigrations()
    expect(migrations.length).toBeGreaterThan(0)
    for (const { file, sql } of migrations) {
      // The name check and the brand limit count the same rows: these three conditions, nothing on origin.
      const nameCheck = sql.match(/if exists \(\s*select 1 from public\.client_workspaces\s+where ([\s\S]*?)\) then\s+raise exception 'brand_exists'/)
      expect(nameCheck, file).not.toBeNull()
      const where = nameCheck![1]!
      expect(where, file).toMatch(/created_by = (p_owner|v_ws\.created_by)/)
      expect(where, file).toMatch(/is_personal = false/)
      expect(where, file).toMatch(/archived_at is null/)
      expect(where, file).not.toMatch(/origin|workspace_kind/)
      if (sql.includes("raise exception 'brand_limit'")) {
        expect(sql, file).toMatch(/where created_by = p_owner and is_personal = false and archived_at is null\s*\) >= p_limit/)
      }
    }
    const list = db({ data: [], error: null })
    await listOwnBrands(list.client, 'p_owner')
    const count = db({ data: null, count: 0, error: null } as never)
    await hasOwnBrands(count.client, 'p_owner')
    for (const { calls } of [list, count]) {
      expect(calls).toContainEqual(['eq', ['created_by', 'p_owner']])
      expect(calls).toContainEqual(['eq', ['is_personal', false]])
      expect(calls).toContainEqual(['is', ['archived_at', null]])
      // Nothing narrower than the SQL check except the kind: a preview workspace cannot be opened.
      const filters = calls.filter(([name]) => name === 'eq' || name === 'is').map(([, args]) => args[0])
      expect(filters.sort()).toEqual(['archived_at', 'created_by', 'is_personal', 'workspace_kind'])
    }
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
