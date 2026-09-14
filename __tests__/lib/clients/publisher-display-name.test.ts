import { describe, expect, it } from 'vitest'
import {
  accountDisplayName,
  formatPublisherDisplayName,
} from '@/lib/clients/publisher-display-name'
import { initials } from '@/lib/format/initials'

describe('formatPublisherDisplayName', () => {
  it('prefers display_name over name — the same field both shells use', () => {
    expect(formatPublisherDisplayName({ display_name: 'Pengu', name: 'Andre Teow' })).toBe('Pengu')
    expect(formatPublisherDisplayName({ display_name: null, name: 'Andre Teow' })).toBe('Andre Teow')
  })
})

describe('accountDisplayName + initials', () => {
  it('gives dashboard and Mission Control the same fallbacks and initials', () => {
    const user = {
      email: 'andre@a47media.com',
      user_metadata: { display_name: 'Andre Teow' },
    }
    const name = accountDisplayName('Pengu Extra', user)
    expect(name).toBe('Pengu Extra')
    expect(initials(name)).toBe('PE')

    const fromMetadata = accountDisplayName(null, user)
    expect(fromMetadata).toBe('Andre Teow')
    expect(initials(fromMetadata)).toBe('AT')

    const fromEmail = accountDisplayName(null, { email: 'andre@a47media.com' })
    expect(fromEmail).toBe('andre')
    expect(initials(fromEmail)).toBe('A')
  })
})
