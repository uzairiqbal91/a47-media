export const SEEDREAM_LAYER_STAGING_SUPABASE_REF = 'tizwxetsanhgrwuzldim'
export const SEEDREAM_LAYER_PRODUCTION_SUPABASE_REF = 'cfsktcwxalknmohpuocg'

export type SeedreamLayerOriginEnv = 'production' | 'preview' | 'development'

type RuntimeEnvironment = Record<string, string | undefined>

export function seedreamLayerOriginEnv(
  environment: RuntimeEnvironment = process.env,
): SeedreamLayerOriginEnv {
  const value = environment.VERCEL_ENV
  if (value === 'production' || value === 'preview' || value === 'development') return value
  return 'development'
}

export function supabaseProjectRef(url: string | undefined): string | null {
  if (!url) return null
  try {
    const hostname = new URL(url).hostname
    const [projectRef, ...rest] = hostname.split('.')
    if (!projectRef || rest.join('.') !== 'supabase.co') return null
    return projectRef
  } catch {
    return null
  }
}

export function assertSeedreamLayerRuntimeSafe(
  environment: RuntimeEnvironment = process.env,
): { originEnv: SeedreamLayerOriginEnv; projectRef: string } {
  const originEnv = seedreamLayerOriginEnv(environment)
  const projectRef = supabaseProjectRef(environment.NEXT_PUBLIC_SUPABASE_URL)
  const expectedRef = originEnv === 'production'
    ? SEEDREAM_LAYER_PRODUCTION_SUPABASE_REF
    : SEEDREAM_LAYER_STAGING_SUPABASE_REF

  if (projectRef !== expectedRef) {
    throw new Error(
      `Seedream layer worker refused ${originEnv} Supabase project ${projectRef ?? 'unknown'}; expected ${expectedRef}`,
    )
  }
  return { originEnv, projectRef }
}

export function seedreamLayerProviderConcurrency(
  environment: RuntimeEnvironment = process.env,
): number {
  const parsed = Number(environment.SEEDREAM_LAYER_PROVIDER_CONCURRENCY ?? '1')
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) return 1
  return parsed
}

export function seedreamLayerOwnEnvironmentFilter(originEnv: SeedreamLayerOriginEnv): string {
  return `origin_env.is.null,origin_env.eq.${originEnv}`
}
