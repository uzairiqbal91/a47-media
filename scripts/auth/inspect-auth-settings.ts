import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export function publicAuthSettings(settings: Record<string, unknown>) {
  const result: Record<string, boolean | number | string | null> = {}
  for (const name of ['security_captcha_enabled', 'hook_before_user_created_enabled', 'mailer_autoconfirm']) {
    if (typeof settings[name] === 'boolean') result[name] = settings[name]
  }
  if (settings.security_captcha_provider === 'turnstile' || settings.security_captcha_provider === 'hcaptcha') {
    result.security_captcha_provider = settings.security_captcha_provider
  }
  for (const [name, value] of Object.entries(settings)) {
    if ((name.startsWith('rate_limit_') || name === 'smtp_max_frequency') && typeof value === 'number') result[name] = value
  }
  result.custom_smtp_configured = Boolean(settings.smtp_host)
  result.signup_hook_configured = Boolean(settings.hook_before_user_created_uri)
  return result
}

async function main() {
  const projectRef = process.argv[2]
  if (!projectRef || !/^[a-z]{20}$/.test(projectRef)) throw new Error('Usage: inspect-auth-settings.ts <20-letter-project-ref>')
  const token = process.env.SUPABASE_ACCESS_TOKEN
  if (!token) throw new Error('Set SUPABASE_ACCESS_TOKEN locally; never paste management credentials into chat')
  const response = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/config/auth`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`Auth settings request failed (HTTP ${response.status})`)
  console.log(JSON.stringify(publicAuthSettings(await response.json()), null, 2))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : 'Auth inspection failed'); process.exitCode = 1 })
}
