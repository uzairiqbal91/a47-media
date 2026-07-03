/**
 * One-time upload for UGC Reel Generator background music (H2).
 *
 * Download ~5 instrumental, no-lyrics, royalty-free tracks from Pixabay Music
 * (https://pixabay.com/music/ — commercial + ad use, no attribution), name them
 * to match the filenames below, drop them in a folder, and run this to upload them
 * to the public `reel-music` bucket. The filenames MUST match `MUSIC_TRACKS[].path`
 * in src/lib/ai/reel/reel-models.ts (kept in sync by hand).
 *
 * Usage:  node scripts/upload-reel-music.mjs [folder]   (default: ./reel-music-files)
 * Requires NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in .env.local.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'

const BUCKET = 'reel-music'

// Must match MUSIC_TRACKS[].path in src/lib/ai/reel/reel-models.ts
const EXPECTED = [
  'focused-minimal.mp3',
  'clean-corporate.mp3',
  'lofi-productivity.mp3',
  'calm-ambient.mp3',
  'upbeat-drive.mp3',
]

function envVar(name) {
  const raw = fs.readFileSync('.env.local', 'utf8').match(new RegExp(`^${name}=(.*)$`, 'm'))?.[1] ?? ''
  return raw.trim().replace(/^["']|["']$/g, '')
}

async function main() {
  const url = envVar('NEXT_PUBLIC_SUPABASE_URL')
  const serviceKey = envVar('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !serviceKey) {
    console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local')
    process.exit(1)
  }

  const folder = process.argv[2] ?? './reel-music-files'
  if (!fs.existsSync(folder)) {
    console.error(`Folder not found: ${folder}\nDownload the tracks there and name them: ${EXPECTED.join(', ')}`)
    process.exit(1)
  }

  const supabase = createClient(url, serviceKey)

  let uploaded = 0
  for (const filename of EXPECTED) {
    const local = path.join(folder, filename)
    if (!fs.existsSync(local)) {
      console.warn(`- SKIP  ${filename} (not found in ${folder})`)
      continue
    }
    const body = fs.readFileSync(local)
    const { error } = await supabase.storage.from(BUCKET).upload(filename, body, {
      contentType: 'audio/mpeg',
      upsert: true,
    })
    if (error) {
      console.error(`- FAIL  ${filename}: ${error.message}`)
      continue
    }
    const { data } = supabase.storage.from(BUCKET).getPublicUrl(filename)
    console.log(`- OK    ${filename} -> ${data.publicUrl}`)
    uploaded++
  }

  console.log(`\nDone: ${uploaded}/${EXPECTED.length} tracks uploaded to '${BUCKET}'.`)
  if (uploaded < EXPECTED.length) {
    console.log('Missing tracks are fine — MUSIC_TRACKS entries without a file just wont resolve until uploaded.')
  }
}

main().catch(e => { console.error(e); process.exit(1) })
