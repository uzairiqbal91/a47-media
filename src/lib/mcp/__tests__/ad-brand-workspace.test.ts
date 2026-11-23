import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AD_WORKSPACE_REFUSAL, chooseAdBrandWorkspace, lockedBrandText } from '../ad-brand-workspace'
import { FIRST_BRAND_FROM_PERSONAL_TEXT } from '../pick-brand'

const USER = '11111111-1111-4111-8111-111111111111'
const A = '22222222-2222-4222-8222-222222222222'

function service() {
  return { rpc: vi.fn(), from: vi.fn() } as unknown as SupabaseClient & { rpc: ReturnType<typeof vi.fn>; from: ReturnType<typeof vi.fn> }
}

function actor(result: Record<string, unknown>) {
  return vi.fn(async () => result) as never
}

const row = (status = 'onboarded') => ({ id: A, name: 'Kettle & Co', onboarding_status: status })

describe('chooseAdBrandWorkspace (ENG-2071)', () => {
  describe('a named workspaceId', () => {
    it('uses a brand the caller owns', async () => {
      const resolveActor = actor({ ok: true, via: 'owner', workspace: row() })
      await expect(chooseAdBrandWorkspace(service(), USER, A, { resolveActor })).resolves.toEqual({ ok: true, workspaceId: A, name: 'Kettle & Co' })
    })

    it('lets staff use any brand', async () => {
      const resolveActor = actor({ ok: true, via: 'staff', workspace: row() })
      await expect(chooseAdBrandWorkspace(service(), USER, A, { resolveActor })).resolves.toMatchObject({ ok: true, workspaceId: A })
    })

    it('refuses a review-only (allowlisted) workspace and one the caller may not use', async () => {
      for (const result of [{ ok: true, via: 'allowlist', workspace: row() }, { ok: false, reason: 'not_authorized' }, { ok: false, reason: 'workspace_not_found' }]) {
        await expect(chooseAdBrandWorkspace(service(), USER, A, { resolveActor: actor(result) }))
          .resolves.toEqual({ ok: false, text: AD_WORKSPACE_REFUSAL, isError: false, reason: 'refused' })
      }
    })

    it('refuses a brand whose voice is not set up yet', async () => {
      const resolveActor = actor({ ok: true, via: 'owner', workspace: row('onboarding') })
      await expect(chooseAdBrandWorkspace(service(), USER, A, { resolveActor }))
        .resolves.toEqual({ ok: false, text: lockedBrandText('Kettle & Co'), isError: false, reason: 'locked', name: 'Kettle & Co' })
    })

    it('says try again when access could not be checked', async () => {
      const resolveActor = actor({ ok: false, reason: 'infra_error', error: 'down' })
      await expect(chooseAdBrandWorkspace(service(), USER, A, { resolveActor })).resolves.toMatchObject({ ok: false, isError: true, reason: 'unread' })
    })
  })

  describe('a personal workspace (ENG-2114 review)', () => {
    const personal = (createdBy: string) => ({ ...row(), is_personal: true, created_by: createdBy })

    it('its owner gets their own brand, untagged, as before (ad automations in a personal workspace)', async () => {
      vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
      const resolveActor = actor({ ok: true, via: 'owner', workspace: personal(USER) })
      await expect(chooseAdBrandWorkspace(service(), USER, A, { resolveActor, isStaff: vi.fn(async () => false) }))
        .resolves.toEqual({ ok: true, workspaceId: null, name: null })
      vi.unstubAllEnvs()
    })

    it('ENG-2206: a staff check that could not run says try again, never files the ad under the personal workspace', async () => {
      vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
      const resolveActor = actor({ ok: true, via: 'owner', workspace: personal(USER) })
      await expect(chooseAdBrandWorkspace(service(), USER, A, { resolveActor, isStaff: vi.fn(async () => null) }))
        .resolves.toMatchObject({ ok: false, isError: true, reason: 'unread' })
      vi.unstubAllEnvs()
    })

    it('ENG-2119: once their own brand is retired, it is refused and add_brand is offered instead', async () => {
      const resolveActor = actor({ ok: true, via: 'owner', workspace: personal(USER) })
      await expect(chooseAdBrandWorkspace(service(), USER, A, { resolveActor, isStaff: vi.fn(async () => true) }))
        .resolves.toEqual({ ok: false, text: FIRST_BRAND_FROM_PERSONAL_TEXT, isError: false, reason: 'ask' })
      vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
      await expect(chooseAdBrandWorkspace(service(), USER, A, { resolveActor, isStaff: vi.fn(async () => false) }))
        .resolves.toMatchObject({ ok: false, reason: 'ask' })
      vi.unstubAllEnvs()
    })

    it('anyone else, staff included, is refused', async () => {
      const resolveActor = actor({ ok: true, via: 'staff', workspace: personal('someone-else') })
      await expect(chooseAdBrandWorkspace(service(), USER, A, { resolveActor }))
        .resolves.toMatchObject({ ok: false, reason: 'refused' })
    })
  })

  it('no workspaceId: the caller\'s own brand, as before, with no database call', async () => {
    const db = service()
    const resolveActor = actor({ ok: true, via: 'owner', workspace: row() })
    await expect(chooseAdBrandWorkspace(db, USER, undefined, { resolveActor })).resolves.toEqual({ ok: true, workspaceId: null, name: null })
    expect(db.rpc).not.toHaveBeenCalled()
    expect(db.from).not.toHaveBeenCalled()
    expect(resolveActor).not.toHaveBeenCalled()
  })
})
