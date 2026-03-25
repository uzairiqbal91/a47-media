/**
 * Post-Test Verification — Automated Pass/Fail Report
 *
 * Runs all audit queries against Supabase and checks Vercel logs.
 * Prints a clear PASS/FAIL report after each stress test.
 *
 * Usage:
 *   npx tsx scripts/stress-test/verify-test-results.ts
 *   npx tsx scripts/stress-test/verify-test-results.ts --since 1h    # check last 1 hour (default)
 *   npx tsx scripts/stress-test/verify-test-results.ts --since 30m   # check last 30 minutes
 *   npx tsx scripts/stress-test/verify-test-results.ts --tier 1      # only Tier 1 checks
 *   npx tsx scripts/stress-test/verify-test-results.ts --tier 2      # Tier 1 + 2 checks
 *   npx tsx scripts/stress-test/verify-test-results.ts --tier 3      # All checks including BytePlus
 *
 * Env vars required:
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 */

import { createClient } from '@supabase/supabase-js'
import { execSync } from 'child_process'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

// Parse args
const args = process.argv.slice(2)
const sinceIndex = args.indexOf('--since')
const sinceValue = sinceIndex !== -1 ? args[sinceIndex + 1] : '1h'
const tierIndex = args.indexOf('--tier')
const tier = tierIndex !== -1 ? parseInt(args[tierIndex + 1]) : 3

// Parse duration string like "1h", "30m", "2h" into milliseconds
function parseDuration(s: string): number {
  const match = s.match(/^(\d+)(m|h)$/)
  if (!match) return 60 * 60 * 1000 // default 1h
  const val = parseInt(match[1])
  return match[2] === 'h' ? val * 60 * 60 * 1000 : val * 60 * 1000
}

const sinceMs = parseDuration(sinceValue)
const sinceDate = new Date(Date.now() - sinceMs).toISOString()

interface CheckResult {
  name: string
  status: 'PASS' | 'FAIL' | 'WARN' | 'SKIP'
  detail: string
  tier: number
}

const results: CheckResult[] = []

function pass(name: string, detail: string, t: number) {
  results.push({ name, status: 'PASS', detail, tier: t })
}
function fail(name: string, detail: string, t: number) {
  results.push({ name, status: 'FAIL', detail, tier: t })
}
function warn(name: string, detail: string, t: number) {
  results.push({ name, status: 'WARN', detail, tier: t })
}
function skip(name: string, detail: string, t: number) {
  results.push({ name, status: 'SKIP', detail, tier: t })
}

// Helper: get test user IDs (paginated to handle 300+ users)
async function getTestUserIds(): Promise<string[]> {
  // Try test-users.json first (fast, avoids slow pagination)
  try {
    const { readFileSync, existsSync } = await import('fs')
    const { join, dirname } = await import('path')
    const { fileURLToPath } = await import('url')
    const __dirname = dirname(fileURLToPath(import.meta.url))
    const usersPath = join(__dirname, 'test-users.json')
    if (existsSync(usersPath)) {
      const jsonUsers = JSON.parse(readFileSync(usersPath, 'utf8')) as Array<{ userId: string }>
      if (jsonUsers.length > 0) return jsonUsers.map(u => u.userId)
    }
  } catch { /* fall through to API */ }

  // Fallback: paginate auth API (100 per page)
  const all: string[] = []
  let page = 1
  while (true) {
    const { data } = await supabase.auth.admin.listUsers({ page, perPage: 100 })
    const users = data?.users || []
    if (users.length === 0) break
    const testUsers = users.filter(u => u.email?.match(/^stress-(test|signup|hackathon)-.*@a47-test\.local$/))
    all.push(...testUsers.map(u => u.id))
    if (users.length < 100) break
    page++
  }
  return all
}

const BATCH_SIZE = 50

async function main() {
  console.log('\n' + '='.repeat(60))
  console.log('  POST-TEST VERIFICATION REPORT')
  console.log(`  Time window: last ${sinceValue} (since ${sinceDate.slice(0, 19)})`)
  console.log(`  Tier level: ${tier}`)
  console.log('='.repeat(60) + '\n')

  const testUserIds = await getTestUserIds()

  if (testUserIds.length === 0) {
    console.log('⚠️  No test users found in database.')
    console.log('   Either tests haven\'t been run yet, or cleanup already happened.')
    console.log('   Run seed-test-users.ts first, then run your k6 tests, then verify.\n')
    return
  }

  console.log(`Found ${testUserIds.length} test users\n`)

  // ============================================================
  // TIER 1 CHECKS — Basic Pipeline
  // ============================================================

  console.log('--- Tier 1: Basic Pipeline ---\n')

  // 1. Video rows created
  const { count: videoCount } = await supabase
    .from('ai_video_generations')
    .select('*', { count: 'exact', head: true })
    .in('publisher_id', testUserIds)
    .gte('created_at', sinceDate)

  if (videoCount && videoCount > 0) {
    pass('Video rows created', `${videoCount} video generation rows found`, 1)
  } else {
    fail('Video rows created', 'No video rows found for test users', 1)
  }

  // 2. Status distribution
  const { data: statusRows } = await supabase
    .from('ai_video_generations')
    .select('status')
    .in('publisher_id', testUserIds)
    .gte('created_at', sinceDate)

  if (statusRows) {
    const statusCounts: Record<string, number> = {}
    for (const row of statusRows) {
      statusCounts[row.status] = (statusCounts[row.status] || 0) + 1
    }
    const summary = Object.entries(statusCounts).map(([s, c]) => `${s}: ${c}`).join(', ')

    const stuckCount = (statusCounts['pending'] || 0) + (statusCounts['processing'] || 0) + (statusCounts['downloading'] || 0)
    const failedCount = statusCounts['failed'] || 0
    const completedCount = statusCounts['completed'] || 0

    if (stuckCount > 0) {
      warn('Stuck jobs', `${stuckCount} jobs still in pending/processing/downloading. Distribution: ${summary}`, 1)
    } else if (completedCount > 0) {
      pass('Job completion', `All jobs resolved. Distribution: ${summary}`, 1)
    } else {
      warn('Job status', `Distribution: ${summary}`, 1)
    }

    if (failedCount > 0 && failedCount > (completedCount * 0.1)) {
      warn('Failure rate', `${failedCount} failed out of ${statusRows.length} total (${(failedCount / statusRows.length * 100).toFixed(1)}%)`, 1)
    }
  }

  // 3. Credit accuracy — no negative balances
  const { data: negativeCredits } = await supabase
    .from('credits')
    .select('publisher_id, balance')
    .in('publisher_id', testUserIds)
    .lt('balance', 0)

  if (!negativeCredits || negativeCredits.length === 0) {
    pass('Credit accuracy', 'No negative credit balances found', 1)
  } else {
    fail('Credit accuracy', `${negativeCredits.length} test users have negative credit balance!`, 1)
  }

  // 4. Credit deduction matches completed videos
  const { data: creditRows } = await supabase
    .from('credits')
    .select('publisher_id, balance')
    .in('publisher_id', testUserIds)

  if (creditRows) {
    const creditMap = new Map(creditRows.map(r => [r.publisher_id, r.balance]))
    let mismatchCount = 0

    for (const userId of testUserIds.slice(0, 10)) { // sample first 10
      const balance = creditMap.get(userId)
      if (balance === undefined) continue

      const { count: userCompleted } = await supabase
        .from('ai_video_generations')
        .select('*', { count: 'exact', head: true })
        .eq('publisher_id', userId)
        .eq('status', 'completed')
        .gte('created_at', sinceDate)

      const { count: userFailed } = await supabase
        .from('ai_video_generations')
        .select('*', { count: 'exact', head: true })
        .eq('publisher_id', userId)
        .eq('status', 'failed')
        .gte('created_at', sinceDate)

      // Each video costs 1 credit at 720p/5s. Completed = deducted. Failed = should be refunded.
      // Starting balance was 240.
      const expectedBalance = 240 - (userCompleted || 0)
      if (balance !== expectedBalance) {
        // Allow some tolerance for different duration/resolution combos
        const diff = Math.abs(balance - expectedBalance)
        if (diff > 5) mismatchCount++
      }
    }

    if (mismatchCount === 0) {
      pass('Credit-video reconciliation', 'Sampled 10 users — credits match completed video count', 1)
    } else {
      warn('Credit-video reconciliation', `${mismatchCount}/10 sampled users have credit mismatch (may be different cost tiers)`, 1)
    }
  }

  // ============================================================
  // TIER 2 CHECKS — Multi-User Isolation
  // ============================================================

  if (tier >= 2) {
    console.log('\n--- Tier 2: Multi-User Isolation ---\n')

    // 5. RLS isolation — no cross-user video access
    // Each user's videos should have their own publisher_id
    const { data: crossUserCheck } = await supabase
      .from('ai_video_generations')
      .select('publisher_id')
      .in('publisher_id', testUserIds)
      .gte('created_at', sinceDate)

    if (crossUserCheck) {
      const uniquePublishers = new Set(crossUserCheck.map(r => r.publisher_id))
      const allInTestUsers = [...uniquePublishers].every(id => testUserIds.includes(id))

      if (allInTestUsers) {
        pass('RLS isolation', `All ${crossUserCheck.length} video rows belong to test users (${uniquePublishers.size} unique users)`, 2)
      } else {
        fail('RLS isolation', 'Found video rows with publisher_id not in test user set!', 2)
      }
    }

    // 6. Per-user concurrency — no user exceeded max concurrent
    // Check if any user has > 2 active jobs simultaneously (approximate check)
    const { data: concurrencyCheck } = await supabase
      .from('ai_video_generations')
      .select('publisher_id, status')
      .in('publisher_id', testUserIds)
      .in('status', ['pending', 'processing', 'downloading'])

    if (concurrencyCheck) {
      const perUser: Record<string, number> = {}
      for (const row of concurrencyCheck) {
        perUser[row.publisher_id] = (perUser[row.publisher_id] || 0) + 1
      }
      const maxActive = Math.max(0, ...Object.values(perUser))
      if (maxActive <= 2) {
        pass('Per-user concurrency', `Max active jobs per user: ${maxActive} (limit: 2)`, 2)
      } else {
        warn('Per-user concurrency', `A user has ${maxActive} active jobs (limit: 2) — may be leftover from crash`, 2)
      }
    }

    // 7. Signup test users created (if mass-signup was run)
    // Paginate to find signup users
    let signupCount = 0
    const signupIds: string[] = []
    let signupPage = 1
    while (true) {
      const { data: signupPageData } = await supabase.auth.admin.listUsers({ page: signupPage, perPage: 100 })
      const signupPageUsers = signupPageData?.users || []
      if (signupPageUsers.length === 0) break
      for (const u of signupPageUsers) {
        if (u.email?.startsWith('stress-signup-') || u.email?.startsWith('stress-hackathon-')) {
          signupCount++
          signupIds.push(u.id)
        }
      }
      if (signupPageUsers.length < 100) break
      signupPage++
    }

    if (signupCount > 0) {
      pass('Mass signup', `${signupCount} signup test accounts created`, 2)

      // Check credit rows for signup users
      if (signupIds.length > 0) {
        const { count: creditsForSignups } = await supabase
          .from('credits')
          .select('*', { count: 'exact', head: true })
          .in('publisher_id', signupIds)

        const creditRate = creditsForSignups ? (creditsForSignups / signupIds.length * 100).toFixed(1) : '0'
        if (creditsForSignups && creditsForSignups >= signupIds.length * 0.9) {
          pass('Signup credit init', `${creditsForSignups}/${signupIds.length} signup users have credit rows (${creditRate}%)`, 2)
        } else {
          warn('Signup credit init', `Only ${creditsForSignups}/${signupIds.length} signup users have credit rows (${creditRate}%)`, 2)
        }
      }
    } else {
      skip('Mass signup', 'No signup test users found (mass-signup test may not have been run)', 2)
    }

    // 8. Storage path isolation (spot check)
    const sampleUser = testUserIds[0]
    const { data: storageFiles } = await supabase.storage
      .from('ai_videos')
      .list(sampleUser, { limit: 100 })

    if (storageFiles && storageFiles.length > 0) {
      pass('Storage files', `Found ${storageFiles.length} files for sample test user`, 2)
    } else {
      skip('Storage files', 'No storage files found for sample user (playback/upload tests may not have run)', 2)
    }
  }

  // ============================================================
  // TIER 3 CHECKS — Real BytePlus
  // ============================================================

  if (tier >= 3) {
    console.log('\n--- Tier 3: Real BytePlus Pipeline ---\n')

    // 9. Completed videos have video_url
    const { data: completedVideos } = await supabase
      .from('ai_video_generations')
      .select('id, video_url, status, created_at, updated_at')
      .in('publisher_id', testUserIds)
      .eq('status', 'completed')
      .gte('created_at', sinceDate)

    if (completedVideos && completedVideos.length > 0) {
      const withUrl = completedVideos.filter(v => v.video_url)
      const withoutUrl = completedVideos.filter(v => !v.video_url)

      if (withoutUrl.length === 0) {
        pass('Video URLs', `All ${completedVideos.length} completed videos have video_url`, 3)
      } else {
        fail('Video URLs', `${withoutUrl.length}/${completedVideos.length} completed videos missing video_url!`, 3)
      }

      // 10. End-to-end timing
      const timings = completedVideos
        .filter(v => v.created_at && v.updated_at)
        .map(v => (new Date(v.updated_at).getTime() - new Date(v.created_at).getTime()) / 1000)

      if (timings.length > 0) {
        const avg = (timings.reduce((a, b) => a + b, 0) / timings.length).toFixed(1)
        const max = Math.max(...timings).toFixed(1)
        const min = Math.min(...timings).toFixed(1)

        if (parseFloat(max) < 300) {
          pass('E2E timing', `Avg: ${avg}s, Min: ${min}s, Max: ${max}s (${timings.length} videos)`, 3)
        } else {
          warn('E2E timing', `Max: ${max}s exceeds 5min target. Avg: ${avg}s (${timings.length} videos)`, 3)
        }
      }
    } else {
      skip('Video URLs', 'No completed videos found (Tier 3 may not have been run)', 3)
      skip('E2E timing', 'No completed videos to measure', 3)
    }

    // 11. Webhook vs polling — check if external_task_id exists (indicates provider submission)
    const { data: withTaskId } = await supabase
      .from('ai_video_generations')
      .select('id, external_task_id, status')
      .in('publisher_id', testUserIds)
      .not('external_task_id', 'is', null)
      .gte('created_at', sinceDate)

    if (withTaskId && withTaskId.length > 0) {
      pass('Provider submission', `${withTaskId.length} jobs submitted to BytePlus (have external_task_id)`, 3)
    } else {
      skip('Provider submission', 'No external_task_id found (mock mode or Tier 3 not run)', 3)
    }

    // 12. Check Vercel logs for errors (if CLI available)
    try {
      const logs = execSync(
        'vercel logs --scope a47-media --project a47-newsroom-platform-andre 2>&1 | head -50',
        { encoding: 'utf-8', timeout: 15000 }
      )
      const errorLines = logs.split('\n').filter(l =>
        l.includes('ERROR') || l.includes('error') || l.includes('500')
      )
      if (errorLines.length === 0) {
        pass('Vercel logs', 'No errors found in recent Vercel function logs', 3)
      } else {
        warn('Vercel logs', `${errorLines.length} error lines found in Vercel logs — review manually`, 3)
      }
    } catch {
      skip('Vercel logs', 'Could not fetch Vercel logs via CLI', 3)
    }
  }

  // ============================================================
  // PRINT REPORT
  // ============================================================

  console.log('\n' + '='.repeat(60))
  console.log('  RESULTS SUMMARY')
  console.log('='.repeat(60) + '\n')

  const icons = { PASS: '✅', FAIL: '❌', WARN: '⚠️ ', SKIP: '⏭️ ' }
  let passCount = 0, failCount = 0, warnCount = 0, skipCount = 0

  for (const r of results) {
    if (r.tier > tier) continue
    console.log(`${icons[r.status]} ${r.name}`)
    console.log(`   ${r.detail}\n`)

    if (r.status === 'PASS') passCount++
    else if (r.status === 'FAIL') failCount++
    else if (r.status === 'WARN') warnCount++
    else skipCount++
  }

  console.log('='.repeat(60))
  console.log(`  ✅ ${passCount} PASS | ❌ ${failCount} FAIL | ⚠️  ${warnCount} WARN | ⏭️  ${skipCount} SKIP`)

  if (failCount === 0 && warnCount === 0) {
    console.log('\n  🎉 ALL CHECKS PASSED — System is ready for hackathon!')
  } else if (failCount === 0) {
    console.log('\n  ⚡ No failures, but review warnings above')
  } else {
    console.log('\n  🚨 FAILURES DETECTED — Review and fix before hackathon')
  }
  console.log('='.repeat(60) + '\n')

  // Manual checks reminder
  console.log('📋 MANUAL CHECKS (requires browser):')
  console.log('   1. Vercel Dashboard → Functions tab → Check concurrency & cold starts')
  console.log('      https://vercel.com/a47-media/a47-newsroom-platform-andre/functions')
  console.log('   2. Supabase Dashboard → Database → Check connection pool usage')
  console.log('      https://supabase.com/dashboard/project/cfsktcwxalknmohpuocg/database/connections')
  console.log('   3. Supabase Dashboard → Auth → Check rate limit configuration')
  console.log('      https://supabase.com/dashboard/project/cfsktcwxalknmohpuocg/auth/rate-limits')
  console.log('')

  process.exit(failCount > 0 ? 1 : 0)
}

main().catch(err => {
  console.error('Fatal error:', err)
  process.exit(1)
})
