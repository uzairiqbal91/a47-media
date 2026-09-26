import {
  presentLiveVendorKeys,
  previewWalletSafe,
  resolvePreviewVendorMode,
  stripeSecretMode,
  type PreviewVendorMode,
  type StripeSecretMode,
} from './preview-vendor-safety'

/**
 * Which database is this deployment ACTUALLY talking to?
 *
 * ── Why a probe and not a config review ──
 * Pointing Preview at the staging branch means editing three Vercel variables per environment. The
 * failure that follows a mistake there is silent and expensive: a preview writes to production, and
 * nothing in the UI says so. Reading the settings back proves what was typed, not what the running
 * deployment resolved — so this reports what the deployment sees, from the same `process.env` the
 * service client is built from, and confirms with a real round trip that the database answers.
 *
 * ── The mismatch arm is the point ──
 * A URL and a service-role key are two independent values. Half-finished surgery leaves a
 * deployment whose URL says staging and whose key says production; PostgREST authenticates against
 * whatever the URL resolves to, so the outcome is not a clean failure but an authorisation error at
 * some later, unrelated moment. Comparing the ref in the URL against the `ref` claim inside the key
 * catches that in one look.
 *
 * NOTHING here returns a key, a DSN, or a row. A project ref is not a secret — it is in every
 * browser request the app already makes.
 */

/** The project ref is the first label of a Supabase hostname: `<ref>.supabase.co`. */
export function projectRefFromUrl(url: string | undefined): string | null {
  if (!url) return null
  try {
    const host = new URL(url).hostname
    const [ref] = host.split('.')
    return ref || null
  } catch {
    return null
  }
}

/**
 * The ref a service-role key is scoped to.
 *
 * Legacy Supabase service keys are JWTs carrying a `ref` claim; the newer `sb_secret_…` keys are
 * opaque and carry nothing to read. Returning `'opaque'` rather than `null` for those keeps
 * "we cannot tell" distinguishable from "there is no key", which are very different problems.
 */
export function projectRefFromServiceKey(key: string | undefined): string | null {
  if (!key) return null
  const parts = key.split('.')
  if (parts.length !== 3) return 'opaque'
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { ref?: unknown }
    return typeof payload.ref === 'string' ? payload.ref : 'opaque'
  } catch {
    return 'opaque'
  }
}

export interface EnvHealthReport {
  vercelEnv: string | null
  /** `staging` / `main` stay on live vendors even though stg runs as a Vercel preview. */
  vercelGitCommitRef: string | null
  supabaseRefFromUrl: string | null
  supabaseRefFromKey: string | null
  /** False only when both refs are known AND differ — 'opaque' is unknown, not a mismatch. */
  refsAgree: boolean
  databaseReachable: boolean
  publicBaseUrl: string | null
  /** How Studio generate will treat vendor wallets on this deployment. */
  vendorMode: PreviewVendorMode
  /** Env var names only — never values. */
  liveVendorKeysPresent: string[]
  stripeMode: StripeSecretMode
  /** True when a Studio generate here cannot reach a live vendor wallet. */
  previewWalletSafe: boolean
}

export interface EnvHealthDeps {
  env: Record<string, string | undefined>
  /** Any cheap authenticated round trip. Resolves false rather than throwing. */
  probeDatabase(): Promise<boolean>
}

export async function buildEnvHealth(deps: EnvHealthDeps): Promise<EnvHealthReport> {
  const { env } = deps
  const supabaseRefFromUrl = projectRefFromUrl(env.NEXT_PUBLIC_SUPABASE_URL)
  const supabaseRefFromKey = projectRefFromServiceKey(env.SUPABASE_SERVICE_ROLE_KEY)

  const bothKnown =
    supabaseRefFromUrl !== null && supabaseRefFromKey !== null && supabaseRefFromKey !== 'opaque'

  return {
    vercelEnv: env.VERCEL_ENV ?? null,
    vercelGitCommitRef: env.VERCEL_GIT_COMMIT_REF ?? null,
    supabaseRefFromUrl,
    supabaseRefFromKey,
    refsAgree: bothKnown ? supabaseRefFromUrl === supabaseRefFromKey : true,
    databaseReachable: await deps.probeDatabase(),
    // Reported because a preview whose PUBLIC_BASE_URL still points at the production domain hands
    // production's host to every provider callback it makes.
    publicBaseUrl: env.PUBLIC_BASE_URL ?? null,
    vendorMode: resolvePreviewVendorMode(env),
    liveVendorKeysPresent: presentLiveVendorKeys(env),
    stripeMode: stripeSecretMode(env.STRIPE_SECRET_KEY),
    previewWalletSafe: previewWalletSafe(env),
  }
}
