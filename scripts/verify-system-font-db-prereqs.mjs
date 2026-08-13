import { config } from 'dotenv'
import { createClient } from '@supabase/supabase-js'

config({ path: '.env.local' })

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) throw new Error('Supabase service credentials are unavailable')

const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
const checks = []

async function tableCheck(name, columns, expectation = 'exists') {
  const { data, error } = await supabase.from(name).select(columns).limit(1)
  const exists = !error
  checks.push({
    check: `table:${name}`,
    ok: expectation === 'exists' ? exists : !exists,
    detail: exists ? `reachable (${data?.length ?? 0} sampled rows)` : `${error.code ?? 'error'} ${error.message}`,
  })
}

await tableCheck('client_workspaces', 'id, brand_kit_id')
await tableCheck('brand_kits', 'id, client_workspace_id')
await tableCheck(
  'brand_kit_fonts',
  'id, brand_kit_id, client_workspace_id, family_key, storage_path, status',
)
await tableCheck('system_font_catalog', 'id', 'absent')
await tableCheck('brand_kit_font_selections', 'id', 'absent')

const { data: buckets, error: bucketError } = await supabase.storage.listBuckets()
const bucket = buckets?.find((candidate) => candidate.id === 'brand-fonts')
const allowed = bucket?.allowed_mime_types ?? []
checks.push({
  check: 'bucket:brand-fonts',
  ok: !bucketError && Boolean(bucket) && bucket.public === false && allowed.includes('application/octet-stream'),
  detail: bucketError
    ? bucketError.message
    : bucket
      ? `private=${String(!bucket.public)}, limit=${String(bucket.file_size_limit)}, octet-stream=${String(allowed.includes('application/octet-stream'))}`
      : 'missing',
})

for (const check of checks) console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.check} · ${check.detail}`)
if (checks.some((check) => !check.ok)) process.exitCode = 1
