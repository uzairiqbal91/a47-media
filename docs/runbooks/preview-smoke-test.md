# Smoke-testing a branch on its preview deployment

*Last updated: 2026-09-21*

Before this existed, anything inside the durable agent workflow could only be tested **after** merge,
on production, against live client data. This runbook is the replacement.

> **Wired and verified end to end on 2026-08-20.** A chat turn ran on a preview, generated a
> 5-source article into the staging branch, and production gained zero rows — no tasks, no runs, no
> outputs, no credit transactions. [One-time setup](#one-time-setup) is done; it is kept below as the
> record of what was changed and what to redo if the environment is ever rebuilt.

---

## The 6-step test

1. **Push the branch.** Vercel builds a preview automatically. Copy the deployment URL.
2. **Confirm which database it is talking to** — never skip this, it is the whole safety property:
   ```bash
   curl -s -H "Authorization: Bearer $CRON_SECRET" https://<preview-url>/api/internal/env-health | jq
   ```
   You want `supabaseRefFromUrl` = `tizwxetsanhgrwuzldim` (staging), `refsAgree: true`,
   `databaseReachable: true`, and `publicBaseUrl` **not** `https://a47media.com`.
   If it says `cfsktcwxalknmohpuocg`, stop — that is production.
3. **Log in** at `https://<preview-url>/auth/login` as the seeded operator:
   `preview-smoke@a47media.test` / `preview-smoke-a47`.
4. **Do the thing you changed.** Chat, generate an article, ask for an image or a video.
5. **Tick the scheduler** — Vercel will not do it for you on a preview:
   ```bash
   npm run preview:crons -- https://<preview-url> --watch
   ```
   Leave it running while media work drains. `Ctrl-C` when done.
6. **Read the result from the database, not the screen.** In the staging branch:
   ```sql
   select id, status, current_stage, origin_env, last_error_code, created_at, finished_at
     from agent_tasks order by created_at desc limit 5;
   ```
   `origin_env` should read `preview`. Then check production has nothing from your test:
   ```sql
   select count(*) from agent_tasks where created_at > now() - interval '1 hour';
   ```

---

## B2C stranger path (ENG-725)

Use this after env-health (step 2). Do **not** click Generate until `previewWalletSafe` is `true` and `vendorMode` is `mock`.

Mock applies to **branch previews only**. `stg.a47media.com` is the `staging` branch domain; it reports `vercelEnv: preview` but `vercelGitCommitRef: staging`, so it stays `vendorMode: live` and spends real wallets. Production and `main` do the same.

Localhost proof: run `PREVIEW_FORCE_VENDOR_MOCK=true npm run dev` and confirm `http://localhost:3000/api/internal/env-health` reports `vendorMode: mock` before clicking Generate. The force flag is ignored on production and on the `staging` / `main` branches, and `PREVIEW_ALLOW_LIVE_*` cannot undo it.

1. Open the preview URL `/`. Sign up at `/auth/sign-up` (email/password or Google). Complete `/onboarding`. You should land on `/dashboard` with 30 credits.
2. Generate once each: `/dashboard/ai-images`, `/dashboard/ai-videos`, `/dashboard/ai-voice`. Rows complete with fixture media. Credits deduct. No BytePlus / FAL / DashScope / Gemini / ILMU / ElevenLabs / Seed Audio HTTP leaves the deployment.
3. Confirm Person A cannot open Person B’s media (signed playback + `publisher_id` filters; ENG-691 / ENG-692).
4. Mission Control is staff-only. A stranger hitting `/mission-control` or `/mission-control/preview` is sent to `/dashboard`.
5. Pay / credits:
   - **If Preview has `STRIPE_SECRET_KEY=sk_test_…` plus matching `STRIPE_PRICE_*` and `STRIPE_WEBHOOK_SECRET`:** open `/dashboard/settings?tab=billing`, buy a tier, pay with Stripe's standard Visa test card from [docs.stripe.com/testing](https://docs.stripe.com/testing#cards) / any future expiry / any CVC / any ZIP. Forward the test webhook to `/api/webhook/stripe` (`stripe listen --forward-to https://<preview-url>/api/webhook/stripe` or a Stripe test-mode endpoint for that URL). Credits increment after `checkout.session.completed`.
   - **If those Preview vars are unset (current project state):** checkout returns 503. Do not set a live `sk_live_` key on Preview. Add Preview-scoped test keys, or (operators only) `PREVIEW_ALLOW_LIVE_STRIPE=true` — that charges a real card.

Env-health extras (names only, never values): `vercelGitCommitRef`, `vendorMode`, `liveVendorKeysPresent`, `stripeMode`, `previewWalletSafe`.

Preview env names:

| Name | Preview value |
|---|---|
| `PREVIEW_ALLOW_LIVE_VENDORS` | unset / not `true` |
| `PREVIEW_ALLOW_LIVE_STRIPE` | unset / not `true` |
| `PREVIEW_FORCE_VENDOR_MOCK` | localhost proof only; not needed on Vercel |
| `STRIPE_SECRET_KEY` | `sk_test_…` (Preview-only) |
| `STRIPE_WEBHOOK_SECRET` | test-mode signing secret |
| `STRIPE_PRICE_STARTER` … `STRIPE_PRICE_ENTERPRISE` | test Price IDs |

---

## What preview still cannot prove

Say so out loud rather than assuming a green preview means green production.

| Cannot test on preview | Why | Where it does get tested |
|---|---|---|
| Connecting a **new** LinkedIn or X account | `LINKEDIN_REDIRECT_URI` / `X_REDIRECT_URI` are registered with the providers as fixed production URLs and cannot be per-deployment | production, deliberately |
| **Constraint enforcement** behaviour | `CONSTRAINT_ENFORCEMENT_ENABLED` / `_WORKSPACES` are Production-scoped, so preview runs on `HOUSE_DEFAULT_CONSTRAINTS` | production |
| Anything depending on **real client content** | staging holds one synthetic operator and no client data, by design | production, read-only |
| **Live vendor** image / video / voice | Branch previews mock Studio generate unless `PREVIEW_ALLOW_LIVE_VENDORS=true` | `stg.a47media.com` (staging branch, live), production, or an explicit live-override (do not use for strangers) |
| **Stripe** checkout | No Stripe vars are on this Vercel project today. Preview refuses `sk_live_` and unset keys unless `PREVIEW_ALLOW_LIVE_STRIPE=true` | Preview with `sk_test_` keys, or production |
| A cron's **own schedule** | Vercel activates crons on production deployments only; step 5 pokes them by hand | production |

---

## One-time setup

### 1. Make the staging branch persistent — do this first ✅ done 2026-08-20

Supabase dashboard → Branches → `staging` → ⋯ → make persistent. A non-persistent branch can be
reclaimed, and everything below depends on it surviving.

### 2. Point Preview at staging ✅ done 2026-08-20

Three values, and they must move **together**. A half-finished rescope leaves a deployment whose
browser talks to staging and whose server writes to production with a production service key — which
is worse than not starting. Step 2 of the test exists to catch exactly this (`refsAgree`).

Get the values from the Supabase dashboard → branch `staging` → Project Settings → API.

**Release Preview from the shared entries in the Vercel DASHBOARD, not the CLI.** Each of these is
ONE entry covering several environments, and `vercel env rm <name> preview` does not promise to
remove only that environment — it may delete the whole record. Losing `SUPABASE_SERVICE_ROLE_KEY`
would take production's database access with it, and it cannot be read back to restore because
Vercel marks it Sensitive. Edit each variable and untick `Preview`, leaving Production ticked.

```bash
# Then add the staging values, Preview only.

# Add the staging values, Preview only. printf, never echo — echo appends a newline that ends up
# inside the secret.
# printf, never echo — echo appends a newline that ends up inside the secret.
# --no-sensitive on the two NEXT_PUBLIC_ ones: the CLI marks new variables sensitive by default, and
# a URL and an anon key ship to every browser anyway. Marking them secret only means nobody can read
# them back to debug.
printf '%s' 'https://tizwxetsanhgrwuzldim.supabase.co' | vercel env add NEXT_PUBLIC_SUPABASE_URL preview --no-sensitive
printf '%s' '<staging anon key>'                       | vercel env add NEXT_PUBLIC_SUPABASE_ANON_KEY preview --no-sensitive
printf '%s' '<staging service_role key>'               | vercel env add SUPABASE_SERVICE_ROLE_KEY preview
```

The service-role key stays sensitive, so you cannot verify it from the CLI at all — step 2 of the
test is the only proof, because the deployment reports the ref it actually resolved.

Then redeploy any preview and run step 2 of the test. Nothing is wired until that check passes.

### 3. Local `.env.local`

```
SUPABASE_STAGING_URL=https://tizwxetsanhgrwuzldim.supabase.co
SUPABASE_STAGING_SERVICE_ROLE_KEY=<staging service_role key>
SUPABASE_STAGING_DB_URL=<staging Session-pooler DSN>
```

### 4. Seed the operator

```bash
npm run preview:seed
```
Idempotent — safe to re-run any time, including mid-test, and it converges from its own
half-finished states. It does NOT reset the password (that would revoke your open session); pass
`--reset-password` on the rare occasion it is genuinely lost. It refuses to run against production
twice over: once on the flag, once on the resolved project ref.

It creates the operator (staff, full platform access), the workspace (onboarded, with an account
manager), a brand kit, a promoted House Lens, and credits — every precondition generation needs.

### 5. Create the storage buckets by hand ✅ done 2026-08-30

**`npm run preview:seed` cannot do this, and no migration can either.** `supabase/migrations/` is
public-schema-only, so every bucket is dashboard infrastructure — and staging was stood up without
the ones production had already grown. A missing bucket is invisible until someone tries the
feature: `.upload()` fails and the chat Server Action reports only `Upload failed — try again`,
which reads as a broken build rather than a missing bucket.

Found 2026-08-30 the slow way, on PR #735: chat image attachments had **never** worked on any
preview, because `agent-chat-attachments` existed only on production.

Compare the two and create anything missing (Storage → New bucket, **Public: OFF**):

```bash
# Any bucket listed here is missing from staging.
psql "$SUPABASE_DB_URL"         -At -c "select id from storage.buckets order by id" > /tmp/prod.txt
psql "$SUPABASE_STAGING_DB_URL" -At -c "select id from storage.buckets order by id" > /tmp/stg.txt
comm -23 /tmp/prod.txt /tmp/stg.txt
```

Match the source bucket's settings exactly — `public`, `file_size_limit` and `allowed_mime_types`
all matter, and a bucket created with looser settings passes a smoke test that production would
refuse. For the chat attachment bucket that is: private, 10485760 bytes,
`{image/png,image/jpeg,image/webp,image/gif}`, and **no `storage.objects` policies at all** (every
read and write goes through the service-role client behind a route check; deny-by-default IS the
posture — see `src/lib/workspace/workspace-references.ts`).

Most of production's buckets belong to retired or unrelated surfaces and are not worth copying.
Create the one the feature under test needs.

#### `agent-chat-video` ✅ created on staging AND production 2026-09-07 (ENG-566)

Chat video uploads have their OWN bucket, deliberately: `agent-chat-attachments` is what
`reference_images`, the brand-kit promote route and the image re-host all trust, and every one of
them assumes raster bytes. Applied via the Supabase MCP on both `tizwxetsanhgrwuzldim` (staging) and
`cfsktcwxalknmohpuocg` (production) with exactly this statement:

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('agent-chat-video', 'agent-chat-video', false, 209715200, array['video/mp4','video/webm'])
on conflict (id) do nothing;
```

Verified on both afterwards: `public=false`, 209715200 bytes (200 MB), `{video/mp4,video/webm}`, and
**zero `storage.objects` policies naming it** — the same deny-by-default posture as the image bucket.
Check that last part rather than assuming it, because it is the access control:

```sql
select count(*) from pg_policies
 where schemaname='storage' and tablename='objects'
   and (coalesce(qual,'') like '%agent-chat-video%' or coalesce(with_check,'') like '%agent-chat-video%');
-- expect 0
```

If the bucket is missing on an environment, uploads fail with a sentence that says so
(`uploadFailureMessage` names a missing bucket as a deployment problem and does NOT tell the
operator to retry), and the `chat-attachments-cleanup` cron skips that bucket and still sweeps the
other rather than failing the whole run.

---

---

## Keeping staging honest

Staging drifts, because this repo hand-runs DDL. Before trusting a preview result after a gap:

```bash
npm run staging:drift
```

Non-zero exit means the agent path will misbehave on preview for reasons that have nothing to do
with your branch. It compares columns, functions **and triggers** — triggers because on 2026-08-20
staging was found running a trigger on `agent_tasks` that production had already dropped, and a
column-and-function comparison showed that only as a spare function name.

---

## If generation fails but chat works

The agent will say it hit "a failure from the generation system" with an unknown cause. It is not
being evasive — `prepareRun` throws **before** a `runs` row exists, so there is genuinely no error
row to read. Check these in order; all three are things the seed now sets, so a failure here means
the seed did not run or did not finish:

1. **House Lens promoted?** `prepareRun` needs `client_workspaces.lens_id`, a non-archived `lenses`
   row, AND a version with `is_definitive = true`. Miss any and you get
   *"House Lens has no Definitive version yet"*.
2. **Workspace has an account manager?** `promote_master_to_definitive` refuses with status
   `'no_am'` when `am_user_id` is null — and it reports that in its RESULT SET, not as an error, so
   a caller checking only `error` will believe the promotion succeeded.
3. **Operator is staff?** `is_staff` plus `full_platform_access`. Without the first the workspace
   404s; without the second the route guard bounces you to /dashboard.

Re-running `npm run preview:seed` converges all three and no longer logs you out.

## If a task dies seconds after starting

Look for `last_error_code = 'workflow_run_not_found'`.

That was the original defect: Vercel's Workflow backend isolates run data per environment and runs
crons on production only, so production's reconciler found a preview task, asked its own run store
about the run, got "not found", and settled the task `failed` while the agent was still working.
`agent_tasks.origin_env` now stops that — every settling cron skips tasks it does not own.

If you see it again, check in this order:

1. Is `origin_env` on the row **null**? Then the stamp did not land — look for
   `[dispatch] origin_env stamp failed` in the deployment logs.
2. Is the row in **production** rather than staging? Then step 2's env-health check was skipped and
   Preview is still wired to production.
3. Is it genuinely older than the Workflow store's retention? Then the run really is gone, and
   settling it `failed` is correct.

Background: Linear ENG-188 / git history (`docs/plans/2026-08-20-0634-feat-preview-smoke-test-enablement-plan.md` on the originating branch).
