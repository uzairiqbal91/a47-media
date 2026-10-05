import { describe, it, expect } from 'vitest'
import {
  FOR_BUSINESS_MISSION_CONTROL_HREF,
  MISSION_CONTROL_HREF,
  isMissionControlTabActive,
  missionControlHref,
  navItemsForRole,
} from '@/lib/dashboard/nav-items'

describe('missionControlHref (ENG-950)', () => {
  it('sends staff and allowlisted clients to the live workbench', () => {
    expect(missionControlHref(true, false)).toBe(MISSION_CONTROL_HREF)
    expect(missionControlHref(false, true)).toBe(MISSION_CONTROL_HREF)
  })

  it('sends everyone else to Fish preview', () => {
    expect(missionControlHref(false, false)).toBe(FOR_BUSINESS_MISSION_CONTROL_HREF)
  })
})

describe('navItemsForRole', () => {
  it('always includes Mission Control, with the role-correct href', () => {
    expect(navItemsForRole(false, false).at(-1)).toEqual(
      expect.objectContaining({ label: 'Mission Control', href: FOR_BUSINESS_MISSION_CONTROL_HREF }),
    )
    expect(navItemsForRole(true).at(-1)).toEqual(
      expect.objectContaining({ label: 'Mission Control', href: MISSION_CONTROL_HREF }),
    )
  })
})

describe('isMissionControlTabActive', () => {
  it('lights the tab on the Fish preview as well as the workbench', () => {
    expect(isMissionControlTabActive(FOR_BUSINESS_MISSION_CONTROL_HREF)).toBe(true)
    expect(isMissionControlTabActive(MISSION_CONTROL_HREF)).toBe(true)
    expect(isMissionControlTabActive('/dashboard')).toBe(false)
  })
})
