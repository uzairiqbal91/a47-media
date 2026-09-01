/**
 * ENG-339 — a one-shot check that the declared-outlet reader behaves against LIVE guidelines.
 *
 * Two questions, both answered from production rather than a fixture:
 *   1. How many current guidelines yield tokens TODAY? (Expected: zero — all lists are INFERRED.)
 *   2. If a real list were confirmed, would it match the hosts it names?
 *
 * The second is asked by flipping the marker on an in-memory COPY. Nothing is written.
 *
 * Static imports only, and no top-level await: tsx emits cjs here, which supports neither.
 */
import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

import {
  confirmedTier1TokensFromPayload,
  isClientDeclaredOutlet,
} from '@/lib/ai/client-tier1-outlets'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
)

const FIELD = 'section_9.region_specific_tier1_sources'

async function main() {
  const { data, error } = await db
    .from('editorial_guideline_versions')
    .select('json_payload')
    .eq('is_current', true)
    .is('archived_at', null)

  if (error) throw new Error(error.message)

  const rows = (data ?? []) as Array<{ json_payload: unknown }>
  const yielding = rows.filter((r) => confirmedTier1TokensFromPayload(r.json_payload).size > 0)
  console.log(`LIVE: ${rows.length} current guidelines, ${yielding.length} yield tokens today`)

  const withKhaleej = rows.find((r) => {
    const v = (r.json_payload as Record<string, any>)?.sections?.section_9?.fields?.[FIELD]?.value
    return typeof v === 'string' && v.includes('Khaleej')
  })
  if (!withKhaleej) {
    console.log('no production list mentions Khaleej Times; nothing to simulate')
    return
  }

  const copy = JSON.parse(JSON.stringify(withKhaleej.json_payload))
  copy.sections.section_9.fields[FIELD].marker = 'confirmed by AM'
  const tokens = confirmedTier1TokensFromPayload(copy)
  console.log(`SIMULATED confirm on that real list -> ${tokens.size} tokens`)
  for (const url of [
    'https://www.khaleejtimes.com/business/x',
    'https://gulfnews.com/uae/x',
    'https://www.thenationalnews.com/uae/x',
    'https://www.wam.ae/en/x',
    'https://economictimes.indiatimes.com/x',
    'https://some-random-blog.example/x',
  ]) {
    console.log(`  ${isClientDeclaredOutlet(url, tokens) ? 'MATCH ' : 'no    '} ${url}`)
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
