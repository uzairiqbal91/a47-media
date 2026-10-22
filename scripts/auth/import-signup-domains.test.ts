// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { loadSnapshot, parseDomains, targetCredentials } from './import-signup-domains'

describe('disposable domain snapshot importer', () => {
  it('validates and deduplicates domains without rewriting them', () => {
    expect(parseDomains('trash.test\ntrash.test\n# comment\n')).toEqual(['trash.test'])
  })
  it.each(['', 'bad_domain.test', 'TRASH.TEST', 'a@trash.test', 'trash..test', '.test', 'trash.test\ninvalid'])('refuses invalid snapshot %j', (text) => {
    expect(() => parseDomains(text)).toThrow()
  })
  it('does not block common providers or privacy relays from a list import', () => {
    expect(parseDomains('trash.test\ngmail.com\nsub.gmail.com\noutlook.com\nprivaterelay.appleid.com\nmozmail.com\nsimplelogin.com\n')).toEqual(['trash.test'])
  })
  it('loads the pinned, checksummed offline snapshot', () => {
    const snapshot = loadSnapshot()
    expect(snapshot.domains.length).toBeGreaterThan(9000)
    expect(snapshot.revision).toMatch(/^[a-f0-9]{40}$/)
  })
  it('requires an explicit environment and refuses staging pointing at production', () => {
    expect(() => targetCredentials(undefined, {})).toThrow('target')
    expect(() => targetCredentials('staging', { NEXT_PUBLIC_SUPABASE_URL: 'https://same.supabase.co', SUPABASE_STAGING_URL: 'https://same.supabase.co', SUPABASE_STAGING_SERVICE_ROLE_KEY: 'secret' })).toThrow('production')
    expect(targetCredentials('staging', { SUPABASE_STAGING_URL: 'https://stage.supabase.co', SUPABASE_STAGING_SERVICE_ROLE_KEY: 'secret' })).toEqual({ url: 'https://stage.supabase.co', key: 'secret' })
  })
})
