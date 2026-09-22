import { describe, expect, it } from 'vitest'
import { canShowRetract, isRetractablePieceStatus } from './retract-eligibility'

describe('isRetractablePieceStatus', () => {
  it.each(['published', 'partially_published', 'publish_failed'] as const)(
    'allows %s',
    (status) => {
      expect(isRetractablePieceStatus(status)).toBe(true)
    },
  )

  it.each(['draft', 'approved', 'publishing', 'retracted', 'in_approval_queue', null, undefined])(
    'refuses %s',
    (status) => {
      expect(isRetractablePieceStatus(status)).toBe(false)
    },
  )
})

describe('canShowRetract', () => {
  const eligible = {
    regulated: true,
    compliancePieceId: 'cp-1',
    compliancePieceStatus: 'published',
  }

  it('shows Retract when regulated + published piece + piece id', () => {
    expect(canShowRetract(eligible)).toBe(true)
  })

  it('shows Retract for partially_published and publish_failed', () => {
    expect(canShowRetract({ ...eligible, compliancePieceStatus: 'partially_published' })).toBe(true)
    expect(canShowRetract({ ...eligible, compliancePieceStatus: 'publish_failed' })).toBe(true)
  })

  it('hides Retract without a piece id', () => {
    expect(canShowRetract({ ...eligible, compliancePieceId: null })).toBe(false)
  })

  it('hides Retract when the piece is not in a retractable status', () => {
    expect(canShowRetract({ ...eligible, compliancePieceStatus: 'approved' })).toBe(false)
  })

  it('hides Retract on an unregulated workspace', () => {
    expect(canShowRetract({ ...eligible, regulated: false })).toBe(false)
  })

  it('hides Retract when the viewer would 403', () => {
    expect(canShowRetract({ ...eligible, canRetract: false })).toBe(false)
  })

  it('keeps Retract when canRetract is unknown (API will 403 with a message)', () => {
    expect(canShowRetract({ ...eligible, canRetract: undefined })).toBe(true)
    expect(canShowRetract({ ...eligible, canRetract: null })).toBe(true)
  })
})
