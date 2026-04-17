---
name: Cross-tenant account hijacking in /api/social/callback
description: Callback iterates ALL Post for Me accounts and binds them to the current user, enabling cross-tenant account hijacking
type: security
status: pending
priority: p1
issue_id: 365
tags: [code-review, security, pr-196, social-posting, idor]
dependencies: []
---

# Cross-tenant account hijacking in /api/social/callback

## Problem Statement

PR #196 introduces `/api/social/callback` that, after Post for Me OAuth, calls `listAccounts()` (a global list tied to a single tenant-wide API key) and upserts **every** returned account into the currently-authenticated user's `social_connections` row. There is no filter by `external_id` (which the connect route correctly sets to `user.id`), so one user's OAuth callback can bind another user's Post for Me account to their own profile.

Downstream, `/api/social/post` looks up `social_connections` by `(publisher_id, platform)` and calls Post for Me with the stored `postforme_account_id`. That account belongs to whoever happened to be last-iterated in the global list — potentially a different A47 user. Publishing then happens to the wrong user's real YouTube / TikTok / Facebook / Instagram channel.

This is a confidentiality and integrity breach: posts, credentials, and audience exposure can cross tenant boundaries.

## Findings

- `src/app/api/social/callback/route.ts:29` calls `listAccounts()` with no scoping.
- `src/app/api/social/callback/route.ts:40-62` iterates and upserts **all** accounts with `publisher_id: user.id`, overwriting prior (correct) connections on conflict.
- `src/lib/social/postforme-client.ts:132-138` — `SocialAccount` interface does not even include `external_id`, so even if Post for Me returns it, it is silently dropped.
- `src/app/api/social/connect/route.ts:75` correctly passes `external_id: user.id` when generating the auth URL, proving the mapping is available.
- `listAccounts` uses a single API key (`POSTFORME_API_KEY`) shared across all A47 users, so the result set is global.

## Proposed Solutions

**Option 1 — Filter by external_id server-side in callback (recommended).**
Add `external_id` to the `SocialAccount` type, request it from the API if supported (e.g. `GET /v1/social-accounts?external_id=${user.id}`), and in callback: `const mine = accounts.filter(a => a.external_id === user.id)`. Only upsert `mine`. Pros: correct, minimal. Cons: requires verifying Post for Me's list endpoint supports filtering; otherwise filter client-side after fetching all and expose external_id.
Effort: S. Risk: low.

**Option 2 — Pass account ID via callback query params.**
Post for Me's callback includes new account info as query params (per `src/app/api/social/callback/route.ts:12`). Read `accountId` and `platform` from `req.url` search params, fetch that single account via `getAccount(id)`, verify `external_id === user.id`, and upsert only that one. Pros: no reliance on list filter; positive verification each time. Cons: depends on the exact query param shape Post for Me sends — need to confirm.
Effort: S. Risk: low if shape is confirmed.

**Option 3 — Store pending connection in our own state and match on return.**
Before redirecting to OAuth, insert a `pending` row with a short-lived nonce; callback validates the nonce and writes based on that state alone. Pros: defence-in-depth, independent of Post for Me. Cons: more code, duplicates what `external_id` already provides.
Effort: M. Risk: low.

## Recommended Action

_(Filled during triage)_

## Technical Details

- **Affected files**:
  - `src/app/api/social/callback/route.ts`
  - `src/lib/social/postforme-client.ts` (add `external_id` to `SocialAccount`, update `listAccounts` signature to accept filter)
- **Database**: `social_connections` rows may already be corrupted in prod once deployed — a forensic sweep is needed post-fix.

## Acceptance Criteria

- [ ] Callback only writes rows where the Post for Me account's `external_id` equals `user.id`.
- [ ] Manual test: user A connects YouTube, user B completes OAuth for TikTok — user B's `social_connections` has only the TikTok row, not user A's YouTube row.
- [ ] Regression test covering two-user scenario.
- [ ] Audit query written to detect mismatched `postforme_account_id` in existing data (SELECT social_connections JOIN Post for Me account list).

## Work Log

_2026-04-17_ — Finding raised in PR #196 review.

## Resources

- PR: https://github.com/andreteow/a47-newsroom-platform-andre/pull/196
- Post for Me API docs: https://api.postforme.dev/docs
