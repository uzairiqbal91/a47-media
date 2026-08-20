import { describe, expect, it } from 'vitest'
import { ALLOWED_ROUTES_FOR_GATED_USERS } from '../feature-gating'

describe('ALLOWED_ROUTES_FOR_GATED_USERS', () => {
  it('allows active media routes but excludes retired tools', () => {
    expect(ALLOWED_ROUTES_FOR_GATED_USERS).toContain('/dashboard/library')
    expect(ALLOWED_ROUTES_FOR_GATED_USERS).not.toEqual(expect.arrayContaining([
      '/dashboard/ai-avatars',
      '/dashboard/story-studio',
      '/dashboard/reels',
    ]))
  })
})
