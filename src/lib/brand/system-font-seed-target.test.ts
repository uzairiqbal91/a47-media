import { describe, expect, it } from 'vitest'
import { resolveSystemFontSeedDestination } from './system-font-seed-target'

const environment = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://main.example.test',
  SUPABASE_SERVICE_ROLE_KEY: 'main-key',
  SUPABASE_STAGING_URL: 'https://staging.example.test',
  SUPABASE_STAGING_SERVICE_ROLE_KEY: 'staging-key',
}

describe('resolveSystemFontSeedDestination', () => {
  it('requires an explicit target', () => {
    expect(() => resolveSystemFontSeedDestination([], environment)).toThrow(
      'exactly one explicit --target=staging or --target=main',
    )
  })

  it('rejects duplicate or unsupported targets', () => {
    expect(() => resolveSystemFontSeedDestination(
      ['--target=staging', '--target=main'],
      environment,
    )).toThrow('exactly one explicit')
    expect(() => resolveSystemFontSeedDestination(['--target=production'], environment)).toThrow(
      'Unsupported font catalog target',
    )
  })

  it('resolves staging credentials only for the staging target', () => {
    expect(resolveSystemFontSeedDestination(['--target=staging'], environment)).toEqual({
      target: 'staging',
      url: 'https://staging.example.test',
      serviceKey: 'staging-key',
    })
  })

  it('resolves main credentials only for the main target', () => {
    expect(resolveSystemFontSeedDestination(['--target=main'], environment)).toEqual({
      target: 'main',
      url: 'https://main.example.test',
      serviceKey: 'main-key',
    })
  })

  it('fails closed when the selected target credentials are missing', () => {
    expect(() => resolveSystemFontSeedDestination(['--target=staging'], {
      NEXT_PUBLIC_SUPABASE_URL: environment.NEXT_PUBLIC_SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY: environment.SUPABASE_SERVICE_ROLE_KEY,
    })).toThrow('Supabase staging URL and service-role credentials are required')
  })
})
