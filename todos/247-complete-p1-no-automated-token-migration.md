---
status: pending
priority: p1
issue_id: 247
tags: [code-review, security, data-migration, social-posting]
dependencies: []
---

# No Automated Token File Migration (videos → oauth_tokens)

## Problem Statement

PR #117 changes all OAuth token reads/writes from the `videos` bucket to a new `oauth_tokens` bucket. The migration SQL creates the bucket and drops unused DB columns, but does NOT copy existing token files. All existing social connections will break silently on deploy because routes read from `oauth_tokens` but tokens still live in `videos`.

## Findings

- **Migration reviewer**: CRITICAL — every connected user's posting breaks immediately after deployment
- **Security reviewer**: HIGH (H3) — broken auth could lead to confusing re-auth flows
- **Architecture reviewer**: P1 — deployment landmine, should split migration into two phases
- **Learnings researcher**: PR #116 documented the same bucket constant pattern; migration gap is new

### Evidence

- All 27+ API routes now use `OAUTH_TOKENS_BUCKET` ("oauth_tokens") for `.download()` and `.upload()`
- `supabase/migrations/20260314_oauth_tokens_bucket_and_drop_social_columns.sql` only creates bucket + drops columns
- `docs/solutions/oauth-tokens-bucket-migration.md` describes manual steps but no automation

## Proposed Solutions

### Option A: Dual-read fallback (safest, recommended)
Add fallback in token download: try `oauth_tokens` first, fall back to `videos`. New writes go to `oauth_tokens` only.
- **Pros**: Zero-downtime migration, no manual steps, self-healing
- **Cons**: Slightly more code, temporary dual-read logic to remove later
- **Effort**: Small
- **Risk**: Low

### Option B: Automated copy script
Create a one-time API route or script that copies all `*/token.json` from `videos` to `oauth_tokens`.
- **Pros**: Clean cutover
- **Cons**: Requires coordination with deploy, could miss tokens created during deploy
- **Effort**: Small
- **Risk**: Medium (timing-sensitive)

### Option C: Split migration
Migration A: Create bucket. Migration B (after verified copy): Drop columns.
- **Pros**: Safest for column drops
- **Cons**: Two deploys
- **Effort**: Medium
- **Risk**: Low

## Recommended Action

Option A (dual-read fallback) + Option B (run copy script). Remove fallback after confirming all tokens migrated.

## Technical Details

- **Affected files**: `src/lib/social/oauth-tokens-storage.ts`, all `src/app/api/{platform}/*/route.ts`
- **Database changes**: `supabase/migrations/20260314_*`

## Acceptance Criteria

- [ ] Existing social connections continue working after deploy
- [ ] New tokens are written to `oauth_tokens` bucket
- [ ] Old tokens in `videos` bucket are copied to `oauth_tokens`
- [ ] Verification query confirms token files exist in `oauth_tokens`

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #117 code review | Multiple agents flagged this as the highest-risk issue |

## Resources

- PR #117
- `docs/solutions/oauth-tokens-bucket-migration.md`
