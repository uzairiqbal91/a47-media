import { describe, expect, it } from 'vitest'
import { isOwner, isOwnerEmail } from '@/lib/auth/owner'

const confirmed = '2026-01-01T00:00:00Z'

describe('isOwner (ENG-1242)', () => {
  it('lets in Andre and Ken', () => {
    expect(isOwner({ email: 'andreteow01@gmail.com', email_confirmed_at: confirmed })).toBe(true)
    expect(isOwner({ email: 'ken@a47.ae', email_confirmed_at: confirmed })).toBe(true)
  })

  it('ignores case and stray spaces in the stored email', () => {
    expect(isOwnerEmail('  Ken@A47.ae ')).toBe(true)
  })

  it('keeps every other staff login out', () => {
    expect(isOwner({ email: 'fahad@a47.ae', email_confirmed_at: confirmed })).toBe(false)
    expect(isOwner({ email: 'haris@a47.ae', email_confirmed_at: confirmed })).toBe(false)
  })

  it('fails closed on lookalikes, a missing email and no user', () => {
    expect(isOwner({ email: 'ken@a47.ae.evil.com', email_confirmed_at: confirmed })).toBe(false)
    expect(isOwner({ email: 'xken@a47.ae', email_confirmed_at: confirmed })).toBe(false)
    expect(isOwner({ email: null, email_confirmed_at: confirmed })).toBe(false)
    expect(isOwner(null)).toBe(false)
    expect(isOwner(undefined)).toBe(false)
  })

  it('refuses an owner email that was never confirmed', () => {
    expect(isOwner({ email: 'ken@a47.ae', email_confirmed_at: null })).toBe(false)
    expect(isOwner({ email: 'andreteow01@gmail.com' })).toBe(false)
  })
})
