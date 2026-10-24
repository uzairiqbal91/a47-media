import { describe, expect, it } from 'vitest'
import {
  falSeedanceOverflowCredits,
  overflowConfirmCopy,
  overflowCreditReturn,
  seedanceFaceVendor,
  staffFaceJobsFirst,
  storedByteplusCreditCost,
} from '@/lib/ai/seedance-face-route'

const open = { activeSeedanceJobs: 3, activeStaffSeedanceJobs: 1 }
const full = { activeSeedanceJobs: 10, activeStaffSeedanceJobs: 4 }
const staffFull = { activeSeedanceJobs: 10, activeStaffSeedanceJobs: 10 }

describe('seedanceFaceVendor', () => {
  it('keeps text and product shots on BytePlus', () => {
    expect(seedanceFaceVendor({ hasFace: false, isStaff: false, ...full })).toBe('byteplus')
  })

  it('keeps a face on BytePlus while a slot is open', () => {
    expect(seedanceFaceVendor({ hasFace: true, isStaff: false, ...open })).toBe('byteplus')
  })

  it('sends a customer face to Higgsfield when BytePlus is full and Higgsfield has room', () => {
    expect(seedanceFaceVendor({ hasFace: true, isStaff: false, ...full, higgsfieldActive: 0 })).toBe('higgsfield')
    expect(seedanceFaceVendor({ hasFace: true, isStaff: false, ...full, higgsfieldActive: 19 })).toBe('higgsfield')
  })

  it('sends a customer face to fal only when Higgsfield is also full', () => {
    expect(seedanceFaceVendor({ hasFace: true, isStaff: false, ...full, higgsfieldActive: 20 })).toBe('fal')
  })

  it('keeps a staff face on BytePlus until all 10 running jobs are staff', () => {
    expect(seedanceFaceVendor({ hasFace: true, isStaff: true, ...full })).toBe('byteplus')
    expect(seedanceFaceVendor({ hasFace: true, isStaff: true, ...staffFull, higgsfieldActive: 0 })).toBe('higgsfield')
    expect(seedanceFaceVendor({ hasFace: true, isStaff: true, ...staffFull, higgsfieldActive: 20 })).toBe('fal')
  })
})

describe('overflowCreditReturn', () => {
  it('returns the extra 8 credits on a 13-credit Seedance 2.0 clip', () => {
    expect(storedByteplusCreditCost({ byteplusCreditCost: 5 })).toBe(5)
    expect(overflowCreditReturn(13, 5)).toBe(8)
    expect(overflowCreditReturn(19, 10)).toBe(9)
  })

  it('returns 0 once the extra credits are already back, and null when the cheap price was not saved', () => {
    expect(overflowCreditReturn(5, 5)).toBe(0)
    expect(overflowCreditReturn(13, null)).toBeNull()
    expect(storedByteplusCreditCost({})).toBeNull()
  })
})

describe('falSeedanceOverflowCredits', () => {
  it('prices a 5-second overflow clip in cents from the price list (ENG-1142)', () => {
    expect(falSeedanceOverflowCredits('seedance-2-0', 5, '720p')).toBe(368)
    // Seedance 2.5 on a full face line: 51.1¢ / $1.258 a second (ENG-1390).
    expect(falSeedanceOverflowCredits('seedance-2-5', 5, '720p')).toBe(575)
    expect(falSeedanceOverflowCredits('seedance-2-5', 5, '1080p')).toBe(1416)
  })

  it('names the overflow price in dollars of usage', () => {
    expect(overflowConfirmCopy(562, 'higgsfield')).toBe('BytePlus is full. This video is $5.62 of usage on Higgsfield. Continue only if that price is OK.')
  })
})

describe('staffFaceJobsFirst', () => {
  it('submits staff face jobs before customer jobs and keeps each group in order', () => {
    const rows = [
      { id: 'c1', staffFace: false },
      { id: 's1', staffFace: true },
      { id: 'c2', staffFace: false },
      { id: 's2', staffFace: true },
    ]
    expect(staffFaceJobsFirst(rows, row => row.staffFace).map(row => row.id)).toEqual(['s1', 's2', 'c1', 'c2'])
  })
})
