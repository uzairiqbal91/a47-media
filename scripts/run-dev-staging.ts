import { spawn } from 'node:child_process'
import { config } from 'dotenv'

import { assertSeedreamLayerRuntimeSafe } from '../src/lib/ai/seedream-layer-runtime'

config({ path: '.env.local' })

async function main(): Promise<void> {
  const stagingUrl = process.env.SUPABASE_STAGING_URL
  const stagingAnonKey = process.env.SUPABASE_STAGING_ANON_KEY
  const stagingServiceRoleKey = process.env.SUPABASE_STAGING_SERVICE_ROLE_KEY
  if (!stagingUrl || !stagingAnonKey || !stagingServiceRoleKey) {
    throw new Error('The staging Supabase URL, anon key, and service-role key must be set in .env.local')
  }

  const { projectRef } = assertSeedreamLayerRuntimeSafe({
    VERCEL_ENV: 'development',
    NEXT_PUBLIC_SUPABASE_URL: stagingUrl,
  })
  if (process.argv.includes('--check')) {
    console.log(`Staging development configuration is ready for Supabase project ${projectRef}`)
    return
  }
  console.log(`Starting localhost:3000 against staging Supabase project ${projectRef}`)

  const child = spawn('npm', ['run', 'dev'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      VERCEL_ENV: 'development',
      NEXT_PUBLIC_SUPABASE_URL: stagingUrl,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: stagingAnonKey,
      SUPABASE_SERVICE_ROLE_KEY: stagingServiceRoleKey,
    },
  })

  const forward = (signal: NodeJS.Signals) => child.kill(signal)
  process.once('SIGINT', forward)
  process.once('SIGTERM', forward)
  const exitCode = await new Promise<number>((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', code => resolve(code ?? 1))
  })
  process.exitCode = exitCode
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
