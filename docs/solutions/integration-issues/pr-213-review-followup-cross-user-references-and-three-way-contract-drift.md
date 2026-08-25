---
title: PR #213 review follow-up — cross-user reference URLs, three-way contract drift, and CHECK migration atomicity
date: 2026-04-29
category: integration-issues
tags:
  - code-review
  - ssrf
  - cross-user-access
  - supabase-storage
  - public-bucket
  - typescript
  - type-runtime-drift
  - check-constraint
  - migration-atomicity
  - openrouter
  - gpt-image-2
severity: high
component:
  - src/app/api/ai-images/route.ts
  - src/lib/ai/ai-image-models.ts
  - src/lib/ai/gpt-image.ts
  - src/components/ai-images/AiImageStudio.tsx
  - supabase/migrations/20260428_gpt_image_aspect_ratio_sizes.sql
related_features:
  - ai-images
  - openrouter-image-generation
  - supabase-storage-public-bucket
related_solutions:
  - integration-issues/openrouter-gpt-image-2-size-param-aspect-ratio-fix.md
  - integration-issues/openrouter-gpt-image-2-timeout-and-db-migration.md
  - integration-issues/seedream-5-0-reference-image-parameter-format-silent-ignore.md
  - database-issues/supabase-migration-manual-application-not-tracked-in-schema-migrations.md
symptoms:
  - "Reference image URL validator only checked the Supabase host, not the user-scoped path — any authenticated user could pass a URL pointing at another user's folder in the public ai-generated-images bucket and feed that image to OpenAI as a reference"
  - "ImageSize TypeScript union had 7 members; VALID_SIZES runtime Set had 9; new DB CHECK had 9 — IMAGE_SIZE_LABELS[image.size] returned undefined for legacy rows but the type system reported the lookup as `string`"
  - "CHECK constraint migration committed as a bare DROP IF EXISTS + ADD pair (no BEGIN/COMMIT). If ADD failed because of a violating row, the table would be left without a size CHECK at all — silent integrity hole"
  - "Server-side reference image download path did not enforce MAX_REFERENCE_IMAGE_SIZE; an attacker could chain 10 oversized references into the OpenRouter base64 payload and OOM the function"
  - "Pre-flight `SELECT DISTINCT size FROM ai_image_generations` before applying the migration revealed 3 aspect-ratio rows already in prod — someone had ad-hoc-edited the constraint outside any migration file"
root_cause: |
  PR #213 fixed a real upstream bug (OpenRouter silently dropping `size`) but its supporting changes — public-bucket reference URLs, a widened CHECK constraint, and a TypeScript union mirroring DB values — each had a "passive failure" shape. The validators existed but didn't cover the actual attack/error surface. Three patterns recur: (1) host-only validation on shared public-bucket URLs, (2) type-runtime-DB three-way contract drift, (3) DROP+ADD without transaction wrapping.
---

# PR #213 Review Follow-Up — Cross-User References, Three-Way Contract Drift, and CHECK Migration Atomicity

PR #213 fixed the GPT Image 2 aspect-ratio bug (documented separately in [`openrouter-gpt-image-2-size-param-aspect-ratio-fix.md`](openrouter-gpt-image-2-size-param-aspect-ratio-fix.md)). This doc captures **four supporting issues caught in code review** — each a generalisable pattern that will recur in any feature touching shared storage, schema-driven typing, or CHECK-constraint migrations.

## Root Cause

The pattern across all four findings is **passive failure**: the validator exists but doesn't cover the surface that actually matters.

- A host-equality SSRF check on URLs into a *shared public bucket* doesn't prevent cross-user access — only host-spoofing.
- A `Record<Union, string>` lookup against DB-sourced values doesn't fail-fast when the union is narrower than what the DB stores — it returns `undefined` and the `|| fallback` silently masks it.
- `DROP CONSTRAINT IF EXISTS` followed by `ADD CONSTRAINT` outside a transaction can leave the table *partially mutated* — if `ADD` fails, the `DROP` has already committed.
- `MAX_REFERENCE_IMAGE_SIZE` is enforced on client uploads, but a server-side `fetch(url)` that re-downloads the same image is on a different code path and has no size cap.

Each gap looked safe in isolation. Each broke in combination with one assumption changing (the bucket becomes public, the DB grows a new value, an existing row violates the new constraint, an attacker passes URLs instead of uploads).

## Gap 1 — Host-Only Validation on a Shared Public Bucket (security)

`isAllowedReferenceUrl()` initially only validated that the URL hostname matched `NEXT_PUBLIC_SUPABASE_URL`:

```ts
// BEFORE — host-only, allows any path in the bucket
function isAllowedReferenceUrl(url: string): boolean {
  const hostname = new URL(url).hostname
  return hostname === new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname
}
```

The `ai-generated-images` bucket is **public**. Any authenticated user `A` could POST `/api/ai-images` with `reference_image_urls: ["https://<project>.supabase.co/storage/v1/object/public/ai-generated-images/<userB-id>/<file>.png"]` — the host check passes, the server downloads user B's image, base64-encodes it, and feeds it to OpenAI as a reference for user A's generation. **Cross-user content exfiltration into another user's outputs.**

The fix mirrors the existing `isValidFrameUrl()` pattern in `src/app/api/ai-videos/route.ts:31` — scope by the authenticated user's path prefix:

```ts
// AFTER — scope by user-id path prefix (public + signed paths)
function isAllowedReferenceUrl(url: string, userId: string): boolean {
  const parsed = new URL(url)
  const expectedHost = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname
  if (parsed.hostname !== expectedHost) return false
  const publicPrefix = `/storage/v1/object/public/${STORAGE_BUCKET}/${userId}/`
  const signedPrefix = `/storage/v1/object/sign/${STORAGE_BUCKET}/${userId}/`
  return parsed.pathname.startsWith(publicPrefix) || parsed.pathname.startsWith(signedPrefix)
}
```

**Generalisation:** when a route accepts URLs into a shared bucket, host equality is a necessary but not sufficient guard. The path must encode ownership, and the validator must check that path prefix against the *authenticated* user — not just *any valid* user-id format.

## Gap 2 — Type / Runtime / DB Three-Way Contract Drift (correctness)

PR #213 widened the DB CHECK constraint to allow the new aspect ratios *plus* two undocumented legacy values (`'720x1440'`, `'1440x720'`) discovered when the original constraint-add failed on existing rows. The TypeScript union and `IMAGE_SIZE_LABELS` Record were not updated to match:

```ts
// 7-member type union
type ImageSize = '2K' | '1:1' | '9:16' | '16:9'
              | '1024x1024' | '1024x1536' | '1536x1024'

// 9-member runtime validator
const VALID_SIZES = new Set(['2K', '1:1', '9:16', '16:9',
  '1024x1024', '1024x1536', '1536x1024',
  '720x1440', '1440x720'])

// 9-member DB CHECK constraint (in migration)
CHECK (size IN ('2K', '1:1', '9:16', '16:9',
                '1024x1024', '1024x1536', '1536x1024',
                '720x1440', '1440x720'))
```

`AiImageGeneration.size: ImageSize` was therefore **a lie**. A row with `size = '720x1440'` came back from the DB and got cast through that type. `IMAGE_SIZE_LABELS[image.size]` (typed `Record<ImageSize, string>`) returned `undefined` at runtime; the `|| image.size` fallback at `ImageLightbox.tsx:198` masked the bug visually but no static checker could ever flag it.

**Fix:** the type union must be the *superset* of all DB-valid values; per-model UI restriction belongs in a narrower per-model type (`GptImage2Size`, `IMAGE_SIZES`):

```ts
type ImageSize =
  | '2K'                                    // Seedream
  | '1:1' | '9:16' | '16:9'                 // GPT Image 2 aspect ratios
  | '1024x1024' | '1024x1536' | '1536x1024' // Legacy pixel sizes
  | '720x1440' | '1440x720'                 // Undocumented legacy DB rows

const IMAGE_SIZE_LABELS: Record<ImageSize, string> = {
  /* all 9 keys exhaustive — TS now enforces this */
}
```

**Generalisation:** when a TypeScript union *describes* DB column values, three writers can disagree:

1. The **type union** (compile-time contract for code reading rows)
2. The **runtime validator** Set/Schema (gate for code writing rows)
3. The **DB constraint** (final source of truth for what's actually stored)

The DB is the broadest. Code reading rows must accept everything the DB accepts. Code writing rows can be narrower. The opposite arrangement (type narrower than DB) produces silent `undefined` reads and lying type signatures. Audit by grepping for `Record<SomeUnion, ...>` and asking: "could the DB have a value not in this union?"

## Gap 3 — CHECK Constraint Migration Without Transaction Wrapping (data integrity)

The committed migration was bare DDL:

```sql
-- BEFORE — no transaction, partial-mutation risk
ALTER TABLE ai_image_generations
  DROP CONSTRAINT IF EXISTS ai_image_generations_size_check;

ALTER TABLE ai_image_generations
  ADD CONSTRAINT ai_image_generations_size_check
  CHECK (size IN ('2K', '1:1', '9:16', '16:9', /* ... */));
```

If `ADD CONSTRAINT` fails (because *any* row violates the new shape — a typo, a stray value, a race with a concurrent insert), the `DROP CONSTRAINT IF EXISTS` has **already committed**. The table is left **without a size CHECK at all**. Subsequent inserts of garbage are silently accepted until someone notices the missing constraint.

**Fix:** wrap in a transaction. The neighbour migration `20260422_add_model_to_ai_image_generations.sql` already established this convention.

```sql
BEGIN;
ALTER TABLE ai_image_generations DROP CONSTRAINT IF EXISTS ai_image_generations_size_check;
ALTER TABLE ai_image_generations
  ADD CONSTRAINT ai_image_generations_size_check
  CHECK (size IN ('2K', '1:1', '9:16', '16:9',
                  '1024x1024', '1024x1536', '1536x1024',
                  '720x1440', '1440x720'));
COMMIT;
```

For especially risky cases, use `NOT VALID` + `VALIDATE CONSTRAINT` so the new constraint applies to inserts immediately while existing-row validation runs as a separate (rollback-safe) step.

**Generalisation:** any pattern of "drop the old, add the new" on a single shared piece of metadata must be atomic. Postgres `DROP CONSTRAINT` + `ADD CONSTRAINT` is one example. Same applies to swapping triggers, indexes, or default values that other code paths depend on.

## Gap 4 — Server-Side Re-Download Bypasses the Upload Size Cap (reliability)

The client upload route enforces `MAX_REFERENCE_IMAGE_SIZE` (10 MB, capped at 4.5 MB by Vercel's API limit) when a file is uploaded. But the GPT Image 2 path in `/api/ai-images` re-downloads the same URL from Supabase to base64-encode it for OpenRouter:

```ts
// BEFORE — no size cap on the re-download
const buf = Buffer.from(await res.arrayBuffer())
const ct = res.headers.get('content-type') || 'image/png'
return { base64: buf.toString('base64'), mimeType: ct }
```

Even though the upload route caps each file, an attacker who can write directly to the bucket (or a future where the cap is relaxed) could chain up to 10 references — `~60 MB` of base64 in one OpenRouter payload — and OOM the Vercel function before the OpenAI request even starts.

**Fix:** enforce the cap on the download buffer too:

```ts
const buf = Buffer.from(await res.arrayBuffer())
if (buf.byteLength > MAX_REFERENCE_IMAGE_SIZE) {
  throw new Error(`Reference image exceeds ${MAX_REFERENCE_IMAGE_SIZE} bytes`)
}
```

**Generalisation:** size limits enforced at one boundary don't carry over when data crosses *another* boundary in the same code path. Each consumer that materialises bytes into memory must enforce its own cap.

## Bonus Insight from Pre-Flight — Ad-Hoc Constraint Edits Outside Migrations

Before applying the migration, `SELECT size, COUNT(*) FROM ai_image_generations GROUP BY size` returned:

```
2K          3362 rows
1024x1024     13 rows
720x1440       6 rows
1024x1536      2 rows
1440x720       2 rows
9:16           1 row    ← already in prod before this PR's migration!
16:9           1 row    ← same
```

Three rows with `'9:16'`/`'16:9'` already existed *before* the new constraint was applied. That means the old constraint had been ad-hoc-edited outside any migration file — likely a developer running a one-off `ALTER TABLE` in the SQL Editor while testing the fix locally. The new migration covered those values, so the apply succeeded, but this is the same class of risk documented in [`supabase-migration-manual-application-not-tracked-in-schema-migrations.md`](../database-issues/supabase-migration-manual-application-not-tracked-in-schema-migrations.md).

**Always run the pre-flight `SELECT DISTINCT` query before any CHECK-constraint migration**, even if you "know" what the DB contains. The DB is the source of truth — your migration history is a hopeful approximation.

## Prevention Checklist

When adding a feature that uses a public Supabase bucket for user uploads:

- [ ] URL validator checks **both** host **and** user-scoped path prefix.
- [ ] Pattern: copy `isValidFrameUrl()` from `src/app/api/ai-videos/route.ts` rather than re-implementing.
- [ ] If the same data is re-fetched server-side, enforce size limits at every materialisation point — not just at the upload boundary.

When adding a value to a TypeScript union that mirrors a DB column:

- [ ] Grep for `Record<TheUnion, ...>` and confirm it stays exhaustive.
- [ ] Run `SELECT DISTINCT <column> FROM <table>` against prod and confirm every value is in the union.
- [ ] If runtime and DB diverge from the type, the type is wrong — widen it. The DB is the broader contract.

When writing a CHECK-constraint migration:

- [ ] Wrap `DROP CONSTRAINT IF EXISTS` + `ADD CONSTRAINT` in `BEGIN; ... COMMIT;`.
- [ ] Embed a `-- Pre-flight: SELECT DISTINCT <col> ...` comment in the migration file itself, not just in the PR description.
- [ ] State the deploy order in a `-- DEPLOY ORDER:` header comment (migration first vs. code first vs. either).
- [ ] State rollback safety in a `-- ROLLBACK:` header comment.
- [ ] For risky cases, use `NOT VALID` + `VALIDATE CONSTRAINT` to separate constraint-on-future-rows from constraint-on-existing-rows.

## Related Documentation

- [`openrouter-gpt-image-2-size-param-aspect-ratio-fix.md`](openrouter-gpt-image-2-size-param-aspect-ratio-fix.md) — the upstream bug PR #213 was fixing
- [`openrouter-gpt-image-2-timeout-and-db-migration.md`](openrouter-gpt-image-2-timeout-and-db-migration.md) — prior GPT Image 2 timeout + migration learnings
- [`seedream-5-0-reference-image-parameter-format-silent-ignore.md`](seedream-5-0-reference-image-parameter-format-silent-ignore.md) — adjacent silent-ignore bug class on BytePlus
- [`../database-issues/supabase-migration-manual-application-not-tracked-in-schema-migrations.md`](../database-issues/supabase-migration-manual-application-not-tracked-in-schema-migrations.md) — ad-hoc DB edits outside migration history
- `src/app/api/ai-videos/route.ts:31` — `isValidFrameUrl()` reference implementation for user-path scoping
- `supabase/migrations/20260422_add_model_to_ai_image_generations.sql` — neighbour migration with the BEGIN/COMMIT pattern
