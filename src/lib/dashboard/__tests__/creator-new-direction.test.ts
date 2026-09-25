import { describe, expect, it } from 'vitest'
import { isCreatorNewDirectionEnabled } from '../creator-new-direction'

describe('isCreatorNewDirectionEnabled', () => {
  it('is on in development when unset', () => {
    expect(isCreatorNewDirectionEnabled({ NODE_ENV: 'development' })).toBe(true)
  })

  it('is off in production and test when unset', () => {
    expect(isCreatorNewDirectionEnabled({ NODE_ENV: 'production' })).toBe(false)
    expect(isCreatorNewDirectionEnabled({ NODE_ENV: 'test' })).toBe(false)
  })

  it('lets an explicit env value win', () => {
    expect(isCreatorNewDirectionEnabled({
      NODE_ENV: 'production',
      CREATOR_NEW_DIRECTION_ENABLED: 'true',
    })).toBe(true)
    expect(isCreatorNewDirectionEnabled({
      NODE_ENV: 'development',
      CREATOR_NEW_DIRECTION_ENABLED: 'false',
    })).toBe(false)
  })
})
