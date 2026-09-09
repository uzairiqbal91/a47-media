import { describe, expect, it } from 'vitest'

import {
  assertSeedreamLayerRuntimeSafe,
  seedreamLayerOriginEnv,
  seedreamLayerOwnEnvironmentFilter,
  seedreamLayerProviderConcurrency,
  supabaseProjectRef,
} from './seedream-layer-runtime'

describe('Seedream layer runtime isolation', () => {
  it('maps only production to the production database', () => {
    expect(assertSeedreamLayerRuntimeSafe({
      VERCEL_ENV: 'production',
      NEXT_PUBLIC_SUPABASE_URL: 'https://cfsktcwxalknmohpuocg.supabase.co',
    }).originEnv).toBe('production')
    expect(assertSeedreamLayerRuntimeSafe({
      VERCEL_ENV: 'preview',
      NEXT_PUBLIC_SUPABASE_URL: 'https://tizwxetsanhgrwuzldim.supabase.co',
    }).originEnv).toBe('preview')
    expect(seedreamLayerOriginEnv({})).toBe('development')
  })

  it('fails closed on a cross-environment database', () => {
    expect(() => assertSeedreamLayerRuntimeSafe({
      VERCEL_ENV: 'development',
      NEXT_PUBLIC_SUPABASE_URL: 'https://cfsktcwxalknmohpuocg.supabase.co',
    })).toThrow('expected tizwxetsanhgrwuzldim')
    expect(() => assertSeedreamLayerRuntimeSafe({
      VERCEL_ENV: 'production',
      NEXT_PUBLIC_SUPABASE_URL: 'https://tizwxetsanhgrwuzldim.supabase.co',
    })).toThrow('expected cfsktcwxalknmohpuocg')
  })

  it('bounds provider concurrency and builds an own-environment recovery filter', () => {
    expect(seedreamLayerProviderConcurrency({ SEEDREAM_LAYER_PROVIDER_CONCURRENCY: '3' })).toBe(3)
    expect(seedreamLayerProviderConcurrency({ SEEDREAM_LAYER_PROVIDER_CONCURRENCY: '99' })).toBe(1)
    expect(seedreamLayerOwnEnvironmentFilter('preview')).toBe('origin_env.is.null,origin_env.eq.preview')
    expect(supabaseProjectRef('not a URL')).toBeNull()
  })
})
