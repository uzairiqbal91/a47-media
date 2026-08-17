import { describe, expect, it } from 'vitest'
import { ALLOWED_ROUTES_FOR_GATED_USERS } from '../feature-gating'

describe('ALLOWED_ROUTES_FOR_GATED_USERS', () => {
  it('allows the Library and retains legacy creative-tool routes', () => {
    expect(ALLOWED_ROUTES_FOR_GATED_USERS).toContain('/dashboard/library')
    expect(ALLOWED_ROUTES_FOR_GATED_USERS).toEqual(expect.arrayContaining([
      '/dashboard/ai-avatars',
      '/dashboard/story-studio',
      '/dashboard/reels',
    ]))
  })
})
