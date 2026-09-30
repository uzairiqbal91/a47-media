/**
 * Dev-only stand-in for a Settings screen.
 * Prints the raw personal key once and stores only its SHA-256 hash.
 *
 *   node scripts/mint-api-key.mjs <publisher-uuid>
 *
 * Uses NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, the same
 * pair the app uses. Loads .env.local when those are not already set.
 * The key's scopes are media:read and media:write. Older videos:read keys do not open MCP.
 * media:write is what lets a harness spend credits.
 */

import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function loadEnvFile(path) {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return
  }
  for (const line of text.split('\n')) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (!match || process.env[match[1]]) continue
    process.env[match[1]] = match[2].replace(/^["']|["']$/g, '')
  }
}

loadEnvFile('.env.local')

const publisherId = process.argv[2]
if (!publisherId || !UUID.test(publisherId)) {
  console.error('Usage: node scripts/mint-api-key.mjs <publisher-uuid>')
  process.exit(1)
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !serviceKey) {
  console.error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set')
  process.exit(1)
}

const raw = `a47_${randomBytes(32).toString('base64url')}`
const keyHash = createHash('sha256').update(raw).digest('hex')
const prefix = raw.slice(0, 12)

const supabase = createClient(url, serviceKey, { auth: { persistSession: false } })

const { data: publisher, error: publisherError } = await supabase
  .from('publishers')
  .select('id')
  .eq('id', publisherId)
  .maybeSingle()

if (publisherError) {
  console.error('Could not read that publisher')
  process.exit(1)
}
if (!publisher) {
  console.error('No publisher with that id')
  process.exit(1)
}

const { error } = await supabase.from('api_keys').insert({
  publisher_id: publisherId,
  name: 'mcp-dev',
  prefix,
  key_hash: keyHash,
  scopes: ['media:read', 'media:write'],
})

if (error) {
  console.error('Could not store the key')
  process.exit(1)
}

console.log(raw)
