import { describe, expect, it } from 'vitest'
import {
  falSeedanceOverflowCredits,
  seedanceFaceVendor,
  staffFaceJobsFirst,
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

  it('sends a customer face to fal when 10 Seedance jobs are running', () => {
    expect(seedanceFaceVendor({ hasFace: true, isStaff: false, ...full })).toBe('fal')
  })

  it('keeps a staff face on BytePlus until all 10 running jobs are staff', () => {
    expect(seedanceFaceVendor({ hasFace: true, isStaff: true, ...full })).toBe('byteplus')
    expect(seedanceFaceVendor({ hasFace: true, isStaff: true, ...staffFull })).toBe('fal')
  })
})

describe('falSeedanceOverflowCredits', () => {
  it('charges 13 for a 5-second 720p Seedance 2.0 clip and 19 for Seedance 2.5', () => {
    expect(falSeedanceOverflowCredits('seedance-2-0', 5, '720p')).toBe(13)
    expect(falSeedanceOverflowCredits('seedance-2-5', 5, '720p')).toBe(19)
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
