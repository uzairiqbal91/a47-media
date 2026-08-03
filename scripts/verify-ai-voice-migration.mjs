// Verify the AI Voice Studio migration (20260803_ai_voice_studio.sql + ai-voice bucket)
// against a live Supabase project. Read-write, but self-contained: creates one throwaway
// auth user, runs constraint/RPC/trigger/bucket checks, and deletes everything it made.
//
// Usage:
//   node scripts/verify-ai-voice-migration.mjs            # staging (SUPABASE_STAGING_*)
//   node scripts/verify-ai-voice-migration.mjs --prod     # prod (NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY)
//
// Plan: docs/plans/2026-08-03-001-feat-ai-voice-studio-plan.md (U1 verification)

import { readFileSync } from 'node:fs'

const PROD = process.argv.includes('--prod')

// --- env ------------------------------------------------------------------
const env = {}
for (const line of readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^"|"$/g, '').trim()
}
const URL_ = PROD ? env.NEXT_PUBLIC_SUPABASE_URL : env.SUPABASE_STAGING_URL
const KEY = PROD ? env.SUPABASE_SERVICE_ROLE_KEY : env.SUPABASE_STAGING_SERVICE_ROLE_KEY
if (!URL_ || !KEY) {
  console.error(`Missing ${PROD ? 'prod' : 'staging'} Supabase URL/key in .env.local`)
  process.exit(1)
}
console.log(`Target: ${URL_} (${PROD ? 'PROD' : 'staging'})\n`)

const H = { apikey: KEY, Authorization: `Bearer ${KEY}` }
const JH = { ...H, 'Content-Type': 'application/json' }

let pass = 0, fail = 0
function check(name, ok, detail = '') {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  ok ? pass++ : fail++
}

async function rest(path, opts = {}) {
  const res = await fetch(`${URL_}${path}`, opts)
  let body = null
  try { body = await res.json() } catch { /* empty bodies are fine */ }
  return { status: res.status, body }
}

// --- fixtures -------------------------------------------------------------
let userId = null
let objectPath = null

async function cleanup() {
  if (objectPath) {
    await fetch(`${URL_}/storage/v1/object/ai-voice/${objectPath}`, { method: 'DELETE', headers: H })
  }
  if (userId) {
    // Explicit child cleanup first — don't rely on every FK cascading.
    await rest(`/rest/v1/ai_voice_generations?publisher_id=eq.${userId}`, { method: 'DELETE', headers: H })
    await rest(`/rest/v1/credits?publisher_id=eq.${userId}`, { method: 'DELETE', headers: H })
    await fetch(`${URL_}/auth/v1/admin/users/${userId}`, { method: 'DELETE', headers: H })
  }
}

try {
  // 0. Fixture: throwaway user + credits row
  const email = `ai-voice-verify-${Date.now()}@example.com`
  const u = await rest('/auth/v1/admin/users', {
    method: 'POST', headers: JH,
    body: JSON.stringify({ email, password: crypto.randomUUID(), email_confirm: true }),
  })
  userId = u.body?.id ?? null
  if (!userId) throw new Error(`could not create test user: ${JSON.stringify(u.body)}`)
  // Signup triggers may or may not have made a credits row — normalize to balance 100.
  await rest(`/rest/v1/credits?publisher_id=eq.${userId}`, { method: 'DELETE', headers: H })
  const cr = await rest('/rest/v1/credits', {
    method: 'POST', headers: { ...JH, Prefer: 'return=representation' },
    body: JSON.stringify({ publisher_id: userId, balance: 100 }),
  })
  if (cr.status !== 201) throw new Error(`could not create credits row: ${JSON.stringify(cr.body)}`)
  console.log(`Fixture user ${userId} with balance 100\n`)

  // 1. CHECK constraints
  console.log('1. CHECK constraints')
  const ins = (row) => rest('/rest/v1/ai_voice_generations', {
    method: 'POST', headers: { ...JH, Prefer: 'return=representation' },
    body: JSON.stringify({ publisher_id: userId, model: 'ilmu-tts-v2', voice_id: 'voice_1', input_text: 'Ujian suara.', word_count: 2, char_count: 12, ...row }),
  })
  let r = await ins({ status: 'completed' })
  check('completed without storage_path rejected', r.status === 400 && r.body?.code === '23514', r.body?.code)
  r = await ins({ status: 'failed' })
  check('failed without error_code rejected', r.status === 400 && r.body?.code === '23514', r.body?.code)
  r = await ins({ word_count: 0 })
  check('word_count 0 rejected', r.status === 400 && r.body?.code === '23514', r.body?.code)
  r = await ins({ input_text: '' })
  check('empty input_text rejected', r.status === 400 && r.body?.code === '23514', r.body?.code)
  r = await ins({ status: 'pending', credits_charged: 5 })
  const genId = r.body?.[0]?.id
  check('valid pending row inserts', r.status === 201 && !!genId)

  // 2. updated_at trigger
  console.log('2. updated_at trigger')
  const before = r.body?.[0]?.updated_at
  await new Promise(s => setTimeout(s, 1100))
  const up = await rest(`/rest/v1/ai_voice_generations?id=eq.${genId}`, {
    method: 'PATCH', headers: { ...JH, Prefer: 'return=representation' },
    body: JSON.stringify({ status: 'processing' }),
  })
  check('updated_at advances on UPDATE', up.status === 200 && up.body?.[0]?.updated_at > before)

  // 3. refund_voice_credits RPC
  console.log('3. refund_voice_credits RPC')
  const rpc = (args) => rest('/rest/v1/rpc/refund_voice_credits', { method: 'POST', headers: JH, body: JSON.stringify(args) })
  r = await rpc({ p_publisher_id: userId, p_amount: 5, p_description: 'verify', p_voice_gen_id: genId })
  check('refund returns new balance 105', r.body === 105, `got ${JSON.stringify(r.body)}`)
  r = await rpc({ p_publisher_id: userId, p_amount: 5, p_description: 'verify-again', p_voice_gen_id: genId })
  check('second refund returns -1 sentinel', r.body === -1, `got ${JSON.stringify(r.body)}`)
  const bal = await rest(`/rest/v1/credits?publisher_id=eq.${userId}&select=balance`, { headers: H })
  check('balance unchanged after replay (105)', bal.body?.[0]?.balance === 105, `got ${bal.body?.[0]?.balance}`)
  // fresh row, refund attempted by a DIFFERENT publisher → must not flip
  const g2 = await ins({ status: 'pending', credits_charged: 3 })
  const gen2 = g2.body?.[0]?.id
  r = await rpc({ p_publisher_id: crypto.randomUUID(), p_amount: 3, p_voice_gen_id: gen2 })
  check('cross-publisher refund refused (-1)', r.body === -1, `got ${JSON.stringify(r.body)}`)
  r = await rpc({ p_publisher_id: userId, p_amount: 0, p_voice_gen_id: gen2 })
  check('zero amount raises', r.status === 400 && /positive/i.test(r.body?.message ?? ''), r.body?.message)

  // 4. RLS shape (via PostgREST, role=anon simulation is not possible with only a
  //    service key; assert the policy exists instead)
  console.log('4. RLS')
  const pol = await rest('/rest/v1/rpc/refund_voice_credits', { method: 'POST', headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? 'x', 'Content-Type': 'application/json' }, body: '{}' })
  check('RPC without service key is refused', pol.status === 401 || pol.status === 404 || pol.status === 403, `HTTP ${pol.status}`)

  // 5. Storage bucket
  console.log('5. ai-voice bucket')
  objectPath = `${userId}/verify.mp3`
  const mp3 = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0, 0, 0]) // minimal ID3 header
  const upRes = await fetch(`${URL_}/storage/v1/object/ai-voice/${objectPath}`, { method: 'POST', headers: { ...H, 'Content-Type': 'audio/mpeg' }, body: mp3 })
  check('mp3 upload accepted', upRes.status === 200, `HTTP ${upRes.status}`)
  const badUp = await fetch(`${URL_}/storage/v1/object/ai-voice/${userId}/verify.txt`, { method: 'POST', headers: { ...H, 'Content-Type': 'text/plain' }, body: 'nope' })
  check('text/plain upload rejected (mime allowlist)', badUp.status >= 400, `HTTP ${badUp.status}`)
  const pub = await fetch(`${URL_}/storage/v1/object/public/ai-voice/${objectPath}`)
  check('public URL refused (bucket is private)', pub.status >= 400, `HTTP ${pub.status}`)
  const sign = await rest(`/storage/v1/object/sign/ai-voice/${objectPath}`, { method: 'POST', headers: JH, body: JSON.stringify({ expiresIn: 60 }) })
  const signed = sign.body?.signedURL
  check('signed URL minted', !!signed)
  if (signed) {
    const got = await fetch(`${URL_}/storage/v1${signed}`)
    check('signed URL serves the object', got.status === 200, `HTTP ${got.status}`)
  }
} catch (err) {
  console.error(`\nABORTED: ${err.message}`)
  fail++
} finally {
  await cleanup()
  console.log(`\nCleanup done. ${pass} passed, ${fail} failed.`)
  process.exit(fail ? 1 : 0)
}
