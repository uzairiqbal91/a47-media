import { config } from 'dotenv'

import { assertSeedreamLayerRuntimeSafe } from '../src/lib/ai/seedream-layer-runtime'

config({ path: '.env.local' })

async function main(): Promise<void> {
  const secret = process.env.CRON_SECRET
  if (!secret) throw new Error('CRON_SECRET is not set in .env.local')

  // Validate the named staging target even when the developer keeps production credentials in the
  // active aliases for unrelated work. The running server performs the same check independently.
  process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.SUPABASE_STAGING_URL

  const { projectRef } = assertSeedreamLayerRuntimeSafe()
  const response = await fetch('http://localhost:3000/api/cron/image-layer-decompositions', {
    headers: { authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(30_000),
  })
  const body = await response.text()
  if (!response.ok) throw new Error(`Recovery tick failed (${response.status}): ${body.slice(0, 300)}`)
  console.log(`ENG-450 recovery tick completed against staging project ${projectRef}: ${body}`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
