import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { internalAppUrl } from './kick-owned-video'

const ENV = ['NEXT_PUBLIC_APP_URL', 'VERCEL_URL', 'PUBLIC_BASE_URL'] as const
const previous = new Map<string, string | undefined>()

beforeEach(() => {
  for (const key of ENV) previous.set(key, process.env[key])
})

afterEach(() => {
  for (const key of ENV) {
    const value = previous.get(key)
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe('internalAppUrl', () => {
  it('uses the public app url when it is set', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://stg.a47media.com/'
    process.env.VERCEL_URL = 'preview.vercel.app'
    process.env.PUBLIC_BASE_URL = 'https://a47media.com'
    expect(internalAppUrl('/api/internal/owned-video')).toBe('https://stg.a47media.com/api/internal/owned-video')
    expect(internalAppUrl('/api/internal/ad-captions')).toBe('https://stg.a47media.com/api/internal/ad-captions')
  })

  it('falls back to the deployment host', () => {
    delete process.env.NEXT_PUBLIC_APP_URL
    process.env.VERCEL_URL = 'a47-newsroom-platform-andre.vercel.app'
    expect(internalAppUrl('/api/internal/owned-video')).toBe('https://a47-newsroom-platform-andre.vercel.app/api/internal/owned-video')
  })

  it('returns nothing when neither host is set', () => {
    delete process.env.NEXT_PUBLIC_APP_URL
    delete process.env.VERCEL_URL
    expect(internalAppUrl('/api/internal/ad-captions')).toBeNull()
  })
})
