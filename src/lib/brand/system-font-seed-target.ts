export type SystemFontSeedTarget = 'staging' | 'main'

interface SeedEnvironment {
  NEXT_PUBLIC_SUPABASE_URL?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
  SUPABASE_STAGING_URL?: string
  SUPABASE_STAGING_SERVICE_ROLE_KEY?: string
}

export interface SystemFontSeedDestination {
  target: SystemFontSeedTarget
  url: string
  serviceKey: string
}

export function resolveSystemFontSeedDestination(
  args: string[],
  environment: SeedEnvironment,
): SystemFontSeedDestination {
  const targetArguments = args.filter((argument) => argument.startsWith('--target='))
  if (targetArguments.length !== 1) {
    throw new Error('--apply requires exactly one explicit --target=staging or --target=main')
  }

  const target = targetArguments[0].slice('--target='.length)
  if (target !== 'staging' && target !== 'main') {
    throw new Error(`Unsupported font catalog target: ${target || '(empty)'}`)
  }

  const url = target === 'staging'
    ? environment.SUPABASE_STAGING_URL
    : environment.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = target === 'staging'
    ? environment.SUPABASE_STAGING_SERVICE_ROLE_KEY
    : environment.SUPABASE_SERVICE_ROLE_KEY

  if (!url || !serviceKey) {
    throw new Error(`Supabase ${target} URL and service-role credentials are required for --apply`)
  }

  return { target, url, serviceKey }
}
