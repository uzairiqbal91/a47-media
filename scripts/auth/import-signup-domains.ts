import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

const permanentProviders = [
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com',
  'icloud.com', 'me.com', 'proton.me', 'protonmail.com', 'duck.com', 'mozmail.com',
  'relay.firefox.com', 'privaterelay.appleid.com', 'simplelogin.com', 'simplelogin.co',
  'slmail.me', 'slmails.com', 'aleeas.com', 'anonaddy.me', 'addy.io',
]

export function parseDomains(text: string): string[] {
  const domains = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue
    if (line.length > 253 || !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(line)) {
      throw new Error('Snapshot contains an invalid domain')
    }
    if (!permanentProviders.some((provider) => line === provider || line.endsWith(`.${provider}`))) domains.add(line)
  }
  if (domains.size === 0 || domains.size > 100_000) throw new Error('Snapshot must contain 1–100000 domains')
  return [...domains].sort()
}

export function loadSnapshot() {
  const directory = new URL('../../supabase/data/signup-disposable-domains/', import.meta.url)
  const data = readFileSync(new URL('disposable_email_blocklist.conf', directory))
  const metadata = JSON.parse(readFileSync(new URL('source.json', directory), 'utf8')) as { revision: string; sha256: string }
  if (!/^[a-f0-9]{40}$/.test(metadata.revision) || createHash('sha256').update(data).digest('hex') !== metadata.sha256) {
    throw new Error('Disposable-domain snapshot checksum/revision mismatch')
  }
  return { domains: parseDomains(data.toString('utf8')), revision: metadata.revision }
}

export function targetCredentials(target: string | undefined, env: Record<string, string | undefined>) {
  if (target !== 'staging' && target !== 'production') throw new Error('An explicit --target=staging or --target=production is required')
  const url = target === 'staging' ? env.SUPABASE_STAGING_URL : env.NEXT_PUBLIC_SUPABASE_URL
  const key = target === 'staging' ? env.SUPABASE_STAGING_SERVICE_ROLE_KEY : env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error(`Missing ${target} Supabase credentials`)
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || !/^[a-z0-9-]+\.supabase\.co$/.test(parsed.hostname) || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('Expected a hosted Supabase project URL')
  }
  if (target === 'staging' && env.NEXT_PUBLIC_SUPABASE_URL && new URL(env.NEXT_PUBLIC_SUPABASE_URL).origin === parsed.origin) {
    throw new Error('Refusing staging import against the production project')
  }
  return { url: parsed.origin, key }
}

async function main() {
  const args = process.argv.slice(2)
  if (args.some((arg) => arg !== '--apply' && !/^--target=(staging|production)$/.test(arg))) throw new Error('Usage: import-signup-domains.ts [--target=staging|production] [--apply]')
  const snapshot = loadSnapshot()
  const target = args.find((arg) => arg.startsWith('--target='))?.split('=')[1]
  console.log(JSON.stringify({ mode: args.includes('--apply') ? 'apply' : 'dry-run', target: target ?? 'offline', revision: snapshot.revision, domains: snapshot.domains.length }))
  if (!args.includes('--apply')) return
  const credentials = targetCredentials(target, process.env)
  const client = createClient(credentials.url, credentials.key, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await client.rpc('import_signup_disposable_domains', { p_domains: snapshot.domains })
  if (error) throw new Error(`Domain import failed (${error.code ?? 'unknown'}); check the migration and service credentials`)
  console.log(JSON.stringify({ imported: data }))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : 'Domain import failed'); process.exitCode = 1 })
}
