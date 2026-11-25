# OAuth tokens bucket migration (videos → oauth_tokens)

**Migration:** `20260314_oauth_tokens_bucket_and_drop_social_columns.sql`

## What changed

1. **New bucket** `oauth_tokens` (private) — OAuth token files are now stored here instead of in the `videos` bucket.
2. **Path pattern** unchanged: `{publisher_id}/{platform}/token.json` (e.g. `uuid/youtube/token.json`).
3. **`social_connections`** — dropped unused columns `access_token` and `refresh_token` (tokens were never written there; they live in storage only).

## One-time: migrate existing token files

If you had tokens in the `videos` bucket before applying this migration, copy them into `oauth_tokens` so existing connections keep working.

**Option A — Supabase Dashboard**

1. Storage → `videos` bucket.
2. For each path matching `*/youtube/token.json`, `*/tiktok/token.json`, `*/x/token.json`, `*/facebook/token.json`, `*/instagram/token.json`, `*/linkedin/token.json`:
   - Download the file.
   - Open Storage → `oauth_tokens` bucket.
   - Create the same path (e.g. `{uuid}/youtube/token.json`) and upload the file.
3. Optionally remove the copied files from `videos` after verifying posting works.

**Option B — Script (service role)**

Using the Supabase service role client, list objects in `videos` whose name ends with `/token.json`, then for each: download, upload to `oauth_tokens` with the same path, then optionally remove from `videos`. Run once (e.g. a one-off API route or local script).

**After migration** (done: ENG-2378 removed the read from `videos`, and 0 token files were left there on 25 Nov 2026)

- New connections will write only to `oauth_tokens`.
- Existing token files in `videos` can be deleted once you’ve confirmed all connections work from `oauth_tokens`.
