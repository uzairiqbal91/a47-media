import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  FIRST_BRAND_FROM_PERSONAL_TEXT,
  NO_BRAND_TEXT,
  PICK_RETRY,
  pickBrandWhenNoneNamed,
  whichBrandText,
  type PickBrandDeps,
} from '../pick-brand'
import { rolesForMcpTool } from '../tool-access'
import type { OwnBrand } from '@/lib/workspace/own-brands'

const USER = '11111111-1111-4111-8111-111111111111'
const service = {} as SupabaseClient
const KETTLE: OwnBrand = { id: 'ws-kettle', name: 'Kettle & Co', live: true, href: '/w/ws-kettle/approvals', origin: 'chat' }
const LOOM: OwnBrand = { id: 'ws-loom', name: 'Vale & Loom', live: false, href: '/w/ws-loom/approvals', origin: 'chat' }

function deps(over: { staff?: boolean | null; brands?: OwnBrand[] | Error; personal?: string | null } = {}): PickBrandDeps {
  return {
    isStaff: vi.fn(async () => (over.staff === undefined ? false : over.staff)),
    listBrands: vi.fn(async () => {
      if (over.brands instanceof Error) throw over.brands
      const brands = over.brands ?? []
      return { brands, total: brands.length }
    }),
    findPersonal: vi.fn(async () => over.personal ?? null),
  }
}

afterEach(() => vi.unstubAllEnvs())

describe('pickBrandWhenNoneNamed (ENG-2119)', () => {
  it('before the launch, a customer keeps their own brand and nothing is read', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
    const d = deps({ brands: [KETTLE] })
    expect(await pickBrandWhenNoneNamed(service, USER, d)).toEqual({ kind: 'own' })
    expect(d.listBrands).not.toHaveBeenCalled()
  })

  it('ENG-2206: a staff check that could not run says try again, never picks the own brand', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
    const d = deps({ staff: null, brands: [KETTLE] })
    expect(await pickBrandWhenNoneNamed(service, USER, d)).toEqual({ kind: 'unread', text: PICK_RETRY })
    expect(d.listBrands).not.toHaveBeenCalled()
  })

  it('staff never fall back to an own brand, even before the launch', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
    expect(await pickBrandWhenNoneNamed(service, USER, deps({ staff: true, brands: [KETTLE] }))).toEqual({
      kind: 'brand', workspaceId: 'ws-kettle', name: 'Kettle & Co',
    })
  })

  describe('with the launch switch on', () => {
    it('one brand: uses it', async () => {
      vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
      expect(await pickBrandWhenNoneNamed(service, USER, deps({ brands: [KETTLE] }))).toEqual({
        kind: 'brand', workspaceId: 'ws-kettle', name: 'Kettle & Co',
      })
    })

    it('several brands: asks which, listing each with its id, and quotes nothing', async () => {
      vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
      const pick = await pickBrandWhenNoneNamed(service, USER, deps({ brands: [KETTLE, LOOM] }))
      expect(pick).toEqual({ kind: 'ask', text: whichBrandText({ brands: [KETTLE, LOOM], total: 2 }), several: true })
      const text = (pick as { text: string }).text
      expect(text).toContain('- Kettle & Co (ws-kettle)')
      expect(text).toContain('- Vale & Loom (ws-loom), voice not set up yet')
      expect(text).toContain('Nothing was quoted or charged.')
    })

    it('ENG-2131: a staff member with Mission Control brands and a chat brand is asked which, not handed the chat one', async () => {
      vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
      const mc = (id: string, name: string): OwnBrand => ({ id, name, live: true, href: `/w/${id}/approvals`, origin: 'mission_control' })
      const brands = [mc('ws-kc', 'Kettle & Co'), mc('ws-pc', 'Proof & Crumb'), LOOM]
      const pick = await pickBrandWhenNoneNamed(service, USER, deps({ staff: true, brands }))
      expect(pick.kind).toBe('ask')
      const text = (pick as { text: string }).text
      expect(text).toContain('- Kettle & Co (ws-kc), made in Mission Control')
      expect(text).toContain('- Proof & Crumb (ws-pc), made in Mission Control')
      expect(text).toContain('- Vale & Loom (ws-loom), voice not set up yet')
    })

    it('ENG-2131 review: a customer is offered only brands they can open; staff get all of theirs', async () => {
      vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
      const customer = deps({ brands: [KETTLE] })
      await pickBrandWhenNoneNamed(service, USER, customer)
      expect(customer.listBrands).toHaveBeenCalledWith(service, USER, { openableOnly: true })
      const staff = deps({ staff: true, brands: [KETTLE] })
      await pickBrandWhenNoneNamed(service, USER, staff)
      expect(staff.listBrands).toHaveBeenCalledWith(service, USER, { openableOnly: false })
    })

    it('ENG-2131 review: a cut-off list asks, and says how to name a brand not shown', async () => {
      vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
      const d: PickBrandDeps = { ...deps({ staff: true }), listBrands: vi.fn(async () => ({ brands: [KETTLE], total: 60 })) }
      const pick = await pickBrandWhenNoneNamed(service, USER, d)
      expect(pick.kind).toBe('ask')
      expect((pick as { text: string }).text).toContain('Showing the newest 1 of 60 brands')
    })

    it('no brand: offers add_brand', async () => {
      vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
      expect(await pickBrandWhenNoneNamed(service, USER, deps())).toEqual({ kind: 'ask', text: NO_BRAND_TEXT })
    })

    it('no brand but an old personal workspace: says their saved look and voice move into the brand they add', async () => {
      vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
      expect(await pickBrandWhenNoneNamed(service, USER, deps({ personal: 'ws-personal' }))).toEqual({
        kind: 'ask', text: FIRST_BRAND_FROM_PERSONAL_TEXT,
      })
    })

    it('a failed brand read says try again and picks nothing', async () => {
      vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
      vi.spyOn(console, 'error').mockImplementation(() => {})
      expect(await pickBrandWhenNoneNamed(service, USER, deps({ brands: new Error('down') }))).toEqual({ kind: 'unread', text: PICK_RETRY })
    })
  })
})

describe('staff with no brand keep their own brand (ENG-2180)', () => {
  it('staff with 0 brands and no personal workspace gives own', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    expect(await pickBrandWhenNoneNamed(service, USER, deps({ staff: true }))).toEqual({ kind: 'own' })
  })

  it('staff with 0 brands and a personal workspace gives FIRST_BRAND_FROM_PERSONAL_TEXT', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    expect(await pickBrandWhenNoneNamed(service, USER, deps({ staff: true, personal: 'ws-personal' }))).toEqual({
      kind: 'ask', text: FIRST_BRAND_FROM_PERSONAL_TEXT,
    })
  })

  it('staff with 1 brand picks that brand', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    expect(await pickBrandWhenNoneNamed(service, USER, deps({ staff: true, brands: [KETTLE] }))).toEqual({
      kind: 'brand', workspaceId: 'ws-kettle', name: 'Kettle & Co',
    })
  })

  it('staff with 2 or more brands gives whichBrandText', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    const brands = [KETTLE, LOOM]
    expect(await pickBrandWhenNoneNamed(service, USER, deps({ staff: true, brands }))).toEqual({
      kind: 'ask', text: whichBrandText({ brands, total: 2 }), several: true,
    })
  })

  it('a customer with the switch on, 0 brands and no personal workspace gives NO_BRAND_TEXT', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    expect(await pickBrandWhenNoneNamed(service, USER, deps())).toEqual({ kind: 'ask', text: NO_BRAND_TEXT })
  })

  it('a customer with the switch off gives own', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
    const d = deps({ brands: [KETTLE] })
    expect(await pickBrandWhenNoneNamed(service, USER, d)).toEqual({ kind: 'own' })
    expect(d.listBrands).not.toHaveBeenCalled()
  })
})

describe('the launch switch opens the brand tools (ENG-2119)', () => {
  it('staff only while it is off, open to customers once it is on', () => {
    for (const tool of ['add_brand', 'set_up_brand_voice', 'archive_brand']) {
      vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
      expect(rolesForMcpTool(tool)).toEqual(['staff'])
      vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
      expect(rolesForMcpTool(tool)).toEqual(['b2c', 'staff'])
    }
  })

  it('opens nothing else', () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    expect(rolesForMcpTool('search_ad_library')).toEqual(['staff'])
    expect(rolesForMcpTool('setup_brand_from_store')).toEqual(['staff'])
  })
})
