/**
 * Seed Test Users — Stress Test Data Setup
 *
 * Creates N test users with credits, dummy video rows, and test assets.
 * Uses Supabase admin API (service role key).
 *
 * Usage:
 *   npx tsx scripts/stress-test/seed-test-users.ts
 *   npx tsx scripts/stress-test/seed-test-users.ts --count 100
 *
 * Env vars required:
 *   NEXT_PUBLIC_SUPABASE_URL — Supabase project URL
 *   SUPABASE_SERVICE_ROLE_KEY — Service role key (admin access)
 *
 * Output: scripts/stress-test/test-users.json
 */

import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, existsSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))

// Parse args
const args = process.argv.slice(2)
const countIndex = args.indexOf('--count')
const USER_COUNT = countIndex !== -1 ? parseInt(args[countIndex + 1]) : 600
const CREDITS_PER_USER = 30
const SIGNUP_BATCH_SIZE = 250  // Supabase rate limit: 300 signups per 5 min — stay under
const BATCH_PAUSE_MS = 5 * 60 * 1000 + 10_000  // 5 min + 10s buffer between batches
const PASSWORD = 'StressTest2026!'
const EMAIL_PATTERN = (i: number) => `stress-test-${i}@a47-test.local`

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

interface TestUser {
  email: string
  password: string
  userId: string
}

async function main() {
  console.log(`\n🔧 Seeding ${USER_COUNT} test users...`)
  console.log(`   Supabase: ${supabaseUrl}`)
  console.log(`   Credits per user: ${CREDITS_PER_USER}`)
  console.log('')

  const outputPath = join(__dirname, 'test-users.json')
  const existingUsers: TestUser[] = existsSync(outputPath)
    ? JSON.parse(readFileSync(outputPath, 'utf-8'))
    : []

  const existingEmails = new Set(existingUsers.map(u => u.email))
  const allUsers: TestUser[] = [...existingUsers]
  let created = 0
  let skipped = 0

  let batchCreated = 0  // Track creations within current batch (for rate limit pausing)

  for (let i = 0; i < USER_COUNT; i++) {
    const email = EMAIL_PATTERN(i)

    if (existingEmails.has(email)) {
      skipped++
      continue
    }

    // Pause between batches to respect Supabase signup rate limit (300/5min)
    if (batchCreated > 0 && batchCreated % SIGNUP_BATCH_SIZE === 0) {
      console.log(`\n⏸️  Pausing ${BATCH_PAUSE_MS / 1000}s for Supabase rate limit (${batchCreated} created so far)...`)
      // Save progress before pausing
      writeFileSync(outputPath, JSON.stringify(allUsers, null, 2))
      await new Promise(r => setTimeout(r, BATCH_PAUSE_MS))
      console.log('▶️  Resuming...\n')
    }

    try {
      // Create auth user (confirmed, no email verification)
      const { data: authData, error: authError } = await supabase.auth.admin.createUser({
        email,
        password: PASSWORD,
        email_confirm: true,
        user_metadata: { name: `Stress Test User ${i}` },
      })

      if (authError) {
        if (authError.message?.includes('already been registered')) {
          skipped++
          continue
        }
        throw authError
      }

      const userId = authData.user.id

      // Insert credit row
      const { error: creditError } = await supabase
        .from('credits')
        .upsert({
          publisher_id: userId,
          balance: CREDITS_PER_USER,
        }, { onConflict: 'publisher_id' })

      if (creditError) {
        console.warn(`  ⚠️  Credit insert for ${email}: ${creditError.message}`)
      }

      allUsers.push({ email, password: PASSWORD, userId })
      created++
      batchCreated++

      if (created % 50 === 0) {
        console.log(`  ✅ Created ${created} users (batch ${Math.ceil(batchCreated / SIGNUP_BATCH_SIZE)})...`)
      }
    } catch (err) {
      console.error(`  ❌ Failed to create ${email}:`, err)
    }
  }

  // Save user list
  writeFileSync(outputPath, JSON.stringify(allUsers, null, 2))
  console.log(`\n📝 Saved ${allUsers.length} users to test-users.json`)

  // Seed test videos (5 dummy completed video rows for playback tests)
  if (allUsers.length > 0) {
    console.log('\n📹 Seeding test video rows...')
    const firstUser = allUsers[0]

    for (let v = 0; v < 5; v++) {
      const { error } = await supabase
        .from('ai_video_generations')
        .upsert({
          publisher_id: firstUser.userId,
          prompt: `Test video ${v} for stress testing`,
          model: 'seedance-1-5',
          status: 'completed',
          credit_cost: 1,
          options: { ratio: '16:9', duration: 5, resolution: '720p', generate_audio: false, watermark: false },
          video_url: `${supabaseUrl}/storage/v1/object/public/ai_videos/${firstUser.userId}/test-video-${v}.mp4`,
        }, { onConflict: 'id' })

      if (error) {
        console.warn(`  ⚠️  Video row ${v}: ${error.message}`)
      }
    }

    // Upload test video file to storage (if asset exists)
    const videoAssetPath = join(__dirname, 'assets', 'test-video.mp4')
    if (existsSync(videoAssetPath)) {
      console.log('\n📤 Uploading test video assets to storage...')
      const videoBuffer = readFileSync(videoAssetPath)

      for (let v = 0; v < 5; v++) {
        const storagePath = `${firstUser.userId}/test-video-${v}.mp4`
        const { error } = await supabase.storage
          .from('ai_videos')
          .upload(storagePath, videoBuffer, {
            contentType: 'video/mp4',
            upsert: true,
          })
        if (error) {
          console.warn(`  ⚠️  Upload test-video-${v}: ${error.message}`)
        }
      }
      console.log('  ✅ Uploaded 5 test videos')
    } else {
      console.log('\n⚠️  No test-video.mp4 in assets/ — skipping storage upload')
      console.log('   Generate it: ffmpeg -f lavfi -i testsrc=duration=5:size=1280x720:rate=30 -c:v libx264 -pix_fmt yuv420p scripts/stress-test/assets/test-video.mp4')
    }

    // Upload test frame image for frame-upload tests
    const frameAssetPath = join(__dirname, 'assets', 'test-frame.png')
    if (existsSync(frameAssetPath)) {
      console.log('\n📤 Uploading test frame images...')
      const frameBuffer = readFileSync(frameAssetPath)

      // Upload one test frame per user (for frame upload scenario validation)
      for (const user of allUsers.slice(0, 5)) {
        const storagePath = `${user.userId}/uploads/seed-test-frame.png`
        const { error } = await supabase.storage
          .from('ai_videos')
          .upload(storagePath, frameBuffer, {
            contentType: 'image/png',
            upsert: true,
          })
        if (error && !error.message?.includes('already exists')) {
          console.warn(`  ⚠️  Frame upload for ${user.email}: ${error.message}`)
        }
      }
      console.log('  ✅ Uploaded test frames for first 5 users')
    } else {
      console.log('\n⚠️  No test-frame.png in assets/ — skipping')
      console.log('   Generate it: ffmpeg -f lavfi -i color=c=blue:s=1920x1080:d=1 -frames:v 1 scripts/stress-test/assets/test-frame.png')
    }
  }

  console.log('\n' + '='.repeat(50))
  console.log(`✅ Done! Created: ${created}, Skipped: ${skipped}, Total: ${allUsers.length}`)
  console.log('='.repeat(50))
}

main().catch(err => {
  console.error('Fatal error:', err)
  process.exit(1)
})
