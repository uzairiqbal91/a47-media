/**
 * ENG-2480 — run the weekly TikTok sound check by hand, the same code the daily cron runs
 * (/api/cron/ad-sound-check). Crons run on production only, so this is how staging gets its counts.
 *
 *   npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs --env-file=.env.local scripts/ad-research/sound-check.ts [--production]
 *
 * Staging unless `--production` is passed with SUPABASE_PRODUCTION_SERVICE_ROLE_KEY in the
 * environment (scripts/ad-research/target.mjs). Paid: about $0.005 a sound, under the same $50 a
 * month ceiling and Apify floor as the cron. A sound checked in the last six days is skipped.
 */
import { createClient } from '@supabase/supabase-js'
import { runAdSoundCheck } from '@/lib/ads/ad-sound-check'
import { resolveTarget, targetLine } from './target.mjs'

async function main() {
  const target = resolveTarget(process.argv.slice(2), process.env)
  console.log(targetLine(target))
  const service = createClient(target.url, target.key, { auth: { persistSession: false } })
  const summary = await runAdSoundCheck(service, { budgetMs: 10 * 60 * 1000 })
  console.log(JSON.stringify(summary, null, 2))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
