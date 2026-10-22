import { describe, expect, it } from 'vitest'
import {
  allowlistEmail,
  allowlistEmailDomain,
  canShareAllowlistByDomain,
  isPublicAllowlistDomain,
  normalizeAllowlistAddress,
} from '@/lib/workspace/allowlist-email'

describe('allowlistEmailDomain', () => {
  it('reads the host after the last @', () => {
    expect(allowlistEmailDomain('xyz@nike.com')).toBe('nike.com')
    expect(allowlistEmailDomain(' Jane.Doe@Nike.COM ')).toBe('nike.com')
  })

  it('rejects addresses that are not local@host.tld', () => {
    expect(allowlistEmailDomain('nike.com')).toBeNull()
    expect(allowlistEmailDomain('@nike.com')).toBeNull()
    expect(allowlistEmailDomain('user@')).toBeNull()
    expect(allowlistEmailDomain('user@localhost')).toBeNull()
  })
})

describe('canShareAllowlistByDomain (ENG-954)', () => {
  it('shares a company domain and never shares Gmail', () => {
    expect(canShareAllowlistByDomain('jane@nike.com')).toBe(true)
    expect(canShareAllowlistByDomain('xyz@nike.com')).toBe(true)
    expect(canShareAllowlistByDomain('other@gmail.com')).toBe(false)
    expect(canShareAllowlistByDomain('taza@gmail.com')).toBe(false)
    expect(isPublicAllowlistDomain('example.com')).toBe(true)
    expect(canShareAllowlistByDomain('client@example.com')).toBe(false)
  })

  it('does not treat a subdomain as the parent company', () => {
    expect(allowlistEmailDomain('jane@mail.nike.com')).toBe('mail.nike.com')
    expect(allowlistEmailDomain('jane@mail.nike.com')).not.toBe(allowlistEmailDomain('xyz@nike.com'))
  })
})

describe('allowlistEmail', () => {
  it('still requires a confirmed address', () => {
    expect(allowlistEmail({ email: 'jane@nike.com', email_confirmed_at: null })).toBeNull()
    expect(
      allowlistEmail({ email: ' Jane@Nike.com ', email_confirmed_at: '2026-10-01T00:00:00Z' }),
    ).toBe('jane@nike.com')
  })
})

describe('normalizeAllowlistAddress (ENG-1255)', () => {
  it('lowercases and trims a valid address that has not signed up yet', () => {
    expect(normalizeAllowlistAddress(' Jane.Doe@Nike.COM ')).toBe('jane.doe@nike.com')
  })

  it('rejects anything that is not local@host.tld', () => {
    expect(normalizeAllowlistAddress('not-an-email')).toBeNull()
    expect(normalizeAllowlistAddress('user@localhost')).toBeNull()
    expect(normalizeAllowlistAddress('')).toBeNull()
    expect(normalizeAllowlistAddress(null)).toBeNull()
  })
})
