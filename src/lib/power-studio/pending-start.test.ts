import { describe, expect, it } from 'vitest'
import { encodePendingStart, pendingStartId, pendingStartIdFor } from './pending-start'

describe('pending start ids (ENG-1984)', () => {
  const saved = encodePendingStart('11111111-1111-4111-8111-111111111111', 'product|standard|{"a":"b|c"}')

  it('gives the saved id back only for the same choice', () => {
    expect(pendingStartIdFor(saved, 'product|standard|{"a":"b|c"}')).toBe('11111111-1111-4111-8111-111111111111')
    expect(pendingStartIdFor(saved, 'person|high|{}')).toBeNull()
  })

  it('reads the id whatever it was for, and ignores anything malformed', () => {
    expect(pendingStartId(saved)).toBe('11111111-1111-4111-8111-111111111111')
    expect(pendingStartId(undefined)).toBeNull()
    expect(pendingStartId('|x')).toBeNull()
    expect(pendingStartIdFor(42, 'x')).toBeNull()
  })
})
