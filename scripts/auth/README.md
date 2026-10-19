# Consumer signup protection (ENG-1448)

The browser code is rollout-compatible, but it is **not protection until the matching Supabase settings are enabled**. Turnstile and hosted probes are pending until an operator creates the widgets. Keep fingerprinting and phone verification out of this rollout.

## 1. Prepare staging

Use the existing staging Supabase project/branch and deploy the compatible auth forms before enabling server enforcement. Other apps sharing that project must also support CAPTCHA on password signup/login/recovery. Existing sessions and Google sign-in do not need an extra app-level CAPTCHA. New Google accounts still go through the signup email hook; this does not guarantee native CAPTCHA covers OAuth itself.

Create a **Managed** Turnstile widget in Cloudflare with explicit staging hostnames. Use separate production keys and hostnames. Use official dummy keys only locally; never use dummy secrets in staging acceptance or production.

Set the public build-time variables in the app's environment, then rebuild/deploy:

```dotenv
NEXT_PUBLIC_TURNSTILE_ENABLED=true
NEXT_PUBLIC_TURNSTILE_SITE_KEY=<public site key for this environment>
```

The widget is initially hidden and runs during form filling; it appears if interaction is needed. A disabled/missing client flag is only a staged deployment state, not a server security control. The challenge fails closed if enabled without a usable site key or script.

## 2. Install and seed the signup policy

Apply `supabase/migrations/20261019121425_consumer_signup_email_policy.sql` using the repo's established migration process. Do not use `supabase db push`: this repository's hosted migration history is managed separately. This migration creates rules/functions; it does **not** activate the hook.

Then apply `supabase/migrations/20261019135319_signup_mailbox_uniqueness.sql`. It rejects new `+` addresses, and treats personal `gmail.com`/`googlemail.com` addresses with different dots/case as one mailbox. Company-domain dots remain significant. The private mailbox registry backfills existing addresses (including legacy aliases) without changing logins or merging accounts. Its database trigger enforces uniqueness even when two creation requests race or bypass the website, and covers email changes and deletion. Existing aliases continue to log in. This is a signup eligibility key, never an account lookup or workspace authorization rule.

The hook returns the same neutral confirmation wording to the website when a mailbox is occupied; it does not send another verification email. Exact existing-email responses remain handled through Supabase's usual duplicate-account flow. The hook's rejection still has a different HTTP status from an accepted new signup, so neutral website copy is not a claim of identical responses at the direct Auth API. Do not add a public email-availability endpoint.

Before rollout, inspect duplicate mailbox **counts** using `cardinality(user_ids) > 1` in `signup_private.mailboxes`; investigate account records privately and do not delete/merge them automatically. Apply with a short database lock timeout in the deployment session so a busy `auth.users` table causes a retryable migration failure rather than a prolonged auth outage. The migration takes a write lock during its backfill and trigger installation. This migration does not modify billing.

The committed offline snapshot has its upstream revision, SHA-256 and license under `supabase/data/signup-disposable-domains/`. No signup request downloads a list or calls a reputation service. Preview the import without credentials:

```sh
node --import tsx scripts/auth/import-signup-domains.ts
```

Apply only to the intended target, with credentials loaded locally (never paste them into chat):

```sh
node --env-file=.env.local --import tsx scripts/auth/import-signup-domains.ts --target=staging --apply
```

Staging reads `SUPABASE_STAGING_URL` and `SUPABASE_STAGING_SERVICE_ROLE_KEY`; production reads `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Staging is refused when it points to the configured production URL. An import atomically replaces only upstream-owned block rules and preserves operator exceptions. If a request times out, inspect persisted rules before deciding whether another apply is needed.

To correct a false positive, an operator may upsert a `kind='domain', decision='allow', source='operator'` row for the **exact** legitimate domain, then test it. An explicitly blocked email takes precedence. Keep user addresses out of console logs and tickets. Clients cannot read or edit these rules. Existing accounts are not disabled by this new-account hook.

For future list updates, select an upstream commit, download its list/license, update `source.json`'s revision/checksum/date, review the diff and run importer tests before applying. The importer excludes known permanent providers and privacy relays; review additions for mixed-use providers rather than trusting upstream classifications blindly.

## 3. Activate native enforcement and limits

After the widget works in the deployed forms, configure its **secret** directly in Supabase Auth → Bot and Abuse Protection, select Turnstile and enable CAPTCHA. Never set the secret in `NEXT_PUBLIC_*`. Keep email confirmation required.

In Auth Hooks, first inspect any existing Before User Created hook. Compose its policy instead of overwriting it. Once rules are seeded, register the Postgres function `public.before_user_created_signup_policy` (URI `pg-functions://postgres/public/before_user_created_signup_policy`) and enable it.

Use native Auth limits, which are shared across app instances. Initial targets from current Supabase documentation are 30 signup/recovery/resend requests per IP per five minutes, 60 seconds between same-address confirmation/recovery emails, and the existing password/token endpoint quota (documented default 150 per IP per five minutes). Confirm the deployed version's units and exposed controls in the Dashboard before changing values; not every limit is exposed by every Management API schema. Do not guess a `rate_limit_signups` field, reuse the OTP quota for password signup, or mistake a token-refresh quota for a signup quota. Do not lower refresh/verification limits as a workaround.

Native quotas may already meet these targets. Preserve existing effective protection, check shared-office/mobile traffic, and record exact before/after values in ENG-1448. Keep project-wide email throughput high enough for actual traffic and SMTP capacity; it is separate from per-address cooldowns. Do not impose permanent IP bans.

Optional redacted settings inspection, using a locally configured Management API token:

```sh
node --import tsx scripts/auth/inspect-auth-settings.ts <project-ref>
```

This reports status and numeric limits only and never changes settings. Service-role credentials cannot substitute for a Management API token. This repository's CLI config is local-only, so editing it is not evidence of hosted enforcement.

## 4. Verify auth and free usage

Test normal email signup/confirmation, Google new-account signup and existing login, password login, recovery/reset and Settings password changes. Verify return URLs still work. Include mobile browsers, a slow connection, form filling longer than five minutes, a blocked script, invalid credentials followed by retry, and multiple legitimate people sharing one IP.

For mailbox protection, test a first dotted Gmail signup, a second undotted/alternate-dot/`googlemail.com` signup, new plus-address signup on a company domain (including an allowlisted domain), two concurrent Gmail variants, and an attempted email change into an occupied mailbox. The website must keep its neutral confirmation and reset-password link for duplicates. Existing alias accounts and existing Google login must still work. Probe the deployed Supabase Auth password and OAuth paths too: SQL integration tests prove the database guard, not GoTrue's hosted error mapping or hook activation. An insert race may return a generic Auth database error; confirm it discloses no address/account details. A rejected database write must roll back all new-user side effects.

Send direct requests to Supabase Auth (skipping the app) to prove missing/invalid/expired/replayed real tokens fail and disposable-email creation is rejected. Use valid real staging tokens when isolating the email policy or quota: a CAPTCHA failure must not be mistaken for a domain/rate-limit rejection. Never reuse one token for every request in a burst. Test same-IP/different-email, same-email cooldown and an independent IP. Confirm public-key requests cannot spoof a forwarded IP to reset the quota. OAuth requires its own burst/callback test; do not claim coverage from the password flow. If native limits leave an observed gap, stop activation and specify a shared hook-level creation limit with concurrency tests.

The separate billing migration `20261019122543_require_verified_free_usage.sql` closes a proven stale-row gap: an unverified account could retain an existing free grant. It revokes only free allowance eligibility on the next allowance read/charge, preserves purchased usage and paid plans, and does not reset used counters. **Andre must explicitly approve this production billing migration in writing, even if staging passed.** Prepare its staging evidence before requesting that approval.

Run the focused checks:

```sh
npm run test:run -- src/app/auth src/components/auth src/components/settings/__tests__/AccountSecurityTab.test.tsx scripts/auth
npm run test:integration -- __tests__/integration/signup-email-policy.test.ts __tests__/integration/usage-allowances.test.ts
npm run build
git diff --check
```

The initial integration replay on the inspected base failed before these tests: a timestamped Sound Scene alteration sorts before its table creation. Record this baseline failure explicitly; a focused scratch-DB run does not certify the standard fresh-replay suite.

## 5. Promote and monitor

Repeat the verified staging sequence for production with its own keys, credentials and explicit hostnames. Any app-client compatibility or OAuth quota gap blocks activation. Record config/probe results in ENG-1448; code deployment alone is not completion.

Compare signup completion and verification-error rates before/after with similar traffic, alongside native Auth rejection/429 logs. Investigate a completion drop above five percentage points or a login/recovery error spike; small samples are inconclusive. Use existing consent-aware analytics and never record tokens, passwords, full IP addresses or email addresses there. No new monitoring automation is installed.

For rollback, turn off server CAPTCHA enforcement **before** reverting token-capable clients. Restore native limits independently. Correct a false-positive rule or disable the signup hook during an incident. Keep verification/free-usage protection; do not drop tables or roll back billing data as an emergency response.

References: [Supabase CAPTCHA](https://supabase.com/docs/guides/auth/auth-captcha), [Auth limits](https://supabase.com/docs/guides/auth/rate-limits), [signup hook](https://supabase.com/docs/guides/auth/auth-hooks/before-user-created-hook), [Turnstile CSP](https://developers.cloudflare.com/turnstile/reference/content-security-policy/).
