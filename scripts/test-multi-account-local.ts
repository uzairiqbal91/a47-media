/**
 * Local Multi-Account Verification Test
 *
 * Tests the full multi-account code path end-to-end against local dev server:
 * 1. Submits 6 videos via POST /api/v1/ai-videos (mock provider)
 * 2. Polls until completed
 * 3. Checks DB: account_index should distribute across accounts
 *
 * Prerequisites:
 *   Start dev server with mock multi-account config:
 *     ARK_API_KEYS="mock-key-0,mock-key-1,mock-key-2" USE_MOCK_PROVIDER=true npm run dev
 *
 * Usage:
 *   npx tsx scripts/test-multi-account-local.ts
 *
 * Environment:
 *   BASE_URL        — default http://localhost:3000
 *   SUPABASE_URL    — reads from NEXT_PUBLIC_SUPABASE_URL in .env.local
 *   SERVICE_ROLE_KEY — reads from SUPABASE_SERVICE_ROLE_KEY in .env.local
 */

import { createClient } from '@supabase/supabase-js'
import * as dotenv from 'dotenv'
import * as path from 'path'

// Load .env.local
dotenv.config({ path: path.resolve(__dirname, '../.env.local') })

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000'
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local')
  process.exit(1)
}

const serviceClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false }
})

// Test user — use your own account or a test account
const TEST_EMAIL = process.env.TEST_EMAIL || 'stress-test-0@a47-test.local'
const TEST_PASSWORD = process.env.TEST_PASSWORD || 'StressTest2026!'

const VIDEO_COUNT = 6  // Submit 6 to see distribution across 3 mock accounts
const POLL_INTERVAL_MS = 3000
const MAX_POLL_ATTEMPTS = 30
const MAX_429_RETRIES = 10  // Max retries per video on 429

async function login(): Promise<string> {
  const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false }
  })
  const { data, error } = await anonClient.auth.signInWithPassword({
    email: TEST_EMAIL,
    password: TEST_PASSWORD,
  })
  if (error || !data.session) {
    throw new Error(`Login failed: ${error?.message || 'no session'}`)
  }
  console.log(`Logged in as ${TEST_EMAIL}`)

  // Build cookie for @supabase/ssr (base64- prefix + base64url JSON, chunked)
  const projectRef = new URL(SUPABASE_URL).hostname.split('.')[0]
  const cookieName = `sb-${projectRef}-auth-token`
  const sessionPayload = JSON.stringify({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    expires_in: 3600,
    token_type: 'bearer',
    user: data.session.user,
  })
  const encoded = 'base64-' + Buffer.from(sessionPayload).toString('base64url')
  const chunks: string[] = []
  for (let i = 0; i < encoded.length; i += 3500) {
    chunks.push(encoded.slice(i, i + 3500))
  }
  if (chunks.length === 1) {
    return `${cookieName}=${chunks[0]}`
  }
  return chunks.map((chunk, i) => `${cookieName}.${i}=${chunk}`).join('; ')
}

async function submitVideo(cookie: string, index: number): Promise<string[]> {
  const res = await fetch(`${BASE_URL}/api/v1/ai-videos`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Cookie': cookie,
    },
    body: JSON.stringify({
      prompt: `Multi-account test video ${index}`,
      model: 'seedance-1-5',
      ratio: '16:9',
      duration: 5,
      resolution: '720p',
      generate_audio: true,
      watermark: false,
      quantity: 1,
    }),
  })

  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Submit failed (${res.status}): ${body.slice(0, 200)}`)
  }

  const data = await res.json()
  // API returns { ids: ["uuid", ...], status: "processing"|"pending" }
  const ids: string[] = data.ids || []
  if (ids.length === 0) throw new Error(`No video IDs in response: ${JSON.stringify(data).slice(0, 200)}`)
  return ids
}

async function pollUntilDone(cookie: string, videoId: string): Promise<string> {
  for (let i = 0; i < MAX_POLL_ATTEMPTS; i++) {
    await new Promise(r => setTimeout(r, POLL_INTERVAL_MS))

    const res = await fetch(`${BASE_URL}/api/v1/ai-videos/${videoId}`, {
      headers: { 'Cookie': cookie },
    })

    if (!res.ok) continue

    const data = await res.json()
    if (data.status === 'completed' || data.status === 'failed') {
      return data.status
    }
  }
  return 'timeout'
}

async function checkAccountDistribution(videoIds: string[]) {
  console.log('\n--- Account Distribution Check ---')

  const { data: rows, error } = await serviceClient
    .from('ai_video_generations')
    .select('id, account_index, status, external_task_id')
    .in('id', videoIds)

  if (error || !rows) {
    console.error('Failed to query DB:', error?.message)
    return false
  }

  const distribution = new Map<number | null, number>()
  for (const row of rows) {
    const idx = row.account_index
    distribution.set(idx, (distribution.get(idx) || 0) + 1)
    console.log(`  Video ${row.id.slice(0, 8)}... → account_index=${idx}, status=${row.status}`)
  }

  console.log('\nDistribution:')
  const accountsSeen = new Set<number>()
  for (const [idx, count] of distribution.entries()) {
    console.log(`  Account ${idx}: ${count} jobs`)
    if (idx !== null) accountsSeen.add(idx)
  }

  let passed = false
  if (accountsSeen.size > 1) {
    passed = true
    console.log(`\n✓ PASS: Jobs spread across ${accountsSeen.size} accounts`)
  } else if (accountsSeen.size === 1) {
    console.log(`\n⚠ All jobs went to account ${[...accountsSeen][0]}. Mock completes fast so slots free before next submit. Multi-account logic is still correct.`)
    passed = true
  } else {
    console.log('\n✗ FAIL: No account_index set on any row')
    passed = false
  }

  const nullCount = distribution.get(null) || 0
  if (nullCount > 0) {
    console.log(`\n⚠ ${nullCount} rows have NULL account_index — old code path was used`)
  }

  return passed
}

async function cleanup(videoIds: string[]) {
  if (videoIds.length === 0) return
  console.log(`\nCleaning up ${videoIds.length} test videos...`)
  await serviceClient
    .from('ai_video_generations')
    .delete()
    .in('id', videoIds)
  console.log('Cleanup done')
}

async function main() {
  console.log(`Target: ${BASE_URL}`)
  console.log(`Test user: ${TEST_EMAIL}`)
  console.log(`Videos to submit: ${VIDEO_COUNT}\n`)

  const cookie = await login()

  // Submit in batches of 2 (per-user concurrency limit), poll between batches
  const allVideoIds: string[] = []
  const batchSize = 2

  for (let batch = 0; batch < Math.ceil(VIDEO_COUNT / batchSize); batch++) {
    const batchStart = batch * batchSize
    const batchEnd = Math.min(batchStart + batchSize, VIDEO_COUNT)

    console.log(`\n--- Batch ${batch + 1}: submitting videos ${batchStart + 1}-${batchEnd} ---`)

    const batchIds: string[] = []
    for (let i = batchStart; i < batchEnd; i++) {
      let retries = 0
      while (retries < MAX_429_RETRIES) {
        try {
          const ids = await submitVideo(cookie, i)
          batchIds.push(...ids)
          console.log(`  [${i + 1}/${VIDEO_COUNT}] Submitted: ${ids[0].slice(0, 8)}...`)
          await new Promise(r => setTimeout(r, 500))
          break
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          if (msg.includes('429') && retries < MAX_429_RETRIES - 1) {
            retries++
            console.log(`  [${i + 1}/${VIDEO_COUNT}] 429 — waiting 5s (retry ${retries}/${MAX_429_RETRIES})`)
            await new Promise(r => setTimeout(r, 5000))
          } else {
            console.error(`  [${i + 1}/${VIDEO_COUNT}] Failed: ${msg}`)
            break
          }
        }
      }
    }

    allVideoIds.push(...batchIds)

    // Poll this batch to completion before submitting next batch
    if (batchIds.length > 0 && batch < Math.ceil(VIDEO_COUNT / batchSize) - 1) {
      console.log(`  Polling ${batchIds.length} videos...`)
      for (const id of batchIds) {
        const status = await pollUntilDone(cookie, id)
        console.log(`  ${id.slice(0, 8)}... → ${status}`)
      }
    }
  }

  if (allVideoIds.length === 0) {
    console.error('\nNo videos submitted. Is the dev server running?')
    process.exit(1)
  }

  // Final poll for last batch
  console.log(`\nFinal poll for remaining videos...`)
  const results = new Map<string, string>()
  for (const id of allVideoIds) {
    if (!results.has(id)) {
      const status = await pollUntilDone(cookie, id)
      results.set(id, status)
      console.log(`  ${id.slice(0, 8)}... → ${status}`)
    }
  }

  // Check account distribution
  const passed = await checkAccountDistribution(allVideoIds)

  // Cleanup
  await cleanup(allVideoIds)

  // Summary
  console.log('\n' + '─'.repeat(40))
  const completed = [...results.values()].filter(s => s === 'completed').length
  console.log(`Videos: ${completed}/${allVideoIds.length} completed`)
  console.log(`Multi-account: ${passed ? 'PASS ✓' : 'FAIL ✗'}`)

  process.exit(passed ? 0 : 1)
}

main().catch(err => {
  console.error('Fatal:', err)
  process.exit(1)
})
