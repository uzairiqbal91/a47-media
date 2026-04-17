---
name: Empty PR description for a release that forcibly disconnects all social connections
description: Migration 20260416 sets connected=false for every row; PR body and release notes give no warning
type: communication
status: pending
priority: p2
issue_id: 371
tags: [code-review, pr-196, release-notes, migration]
dependencies: []
---

# Empty PR description for a release that forcibly disconnects all social connections

## Problem Statement

The PR body is empty. The PR ships:

1. A migration `supabase/migrations/20260416_postforme_migration_prep.sql` that runs `UPDATE social_connections SET connected = false, connected_at = null WHERE connected = true;` — i.e. **every existing Facebook / Instagram / TikTok / YouTube / X / LinkedIn connection across the tenant is wiped** on deploy.
2. Wholesale replacement of per-platform posting APIs with Post for Me.
3. New `postforme_account_id` column.
4. A 25K-line docs/Infra-usage dump (separate todo #368).

With no description, reviewers cannot know:
- Which users need to reconnect, how they'll be notified, and what the rollback plan is.
- Whether Post for Me credentials are provisioned in prod.
- Why LinkedIn and X bypass Post for Me (thread/OAuth issues — documented only in code comments).
- What the release-day runbook is.

## Findings

- PR body: empty (confirmed via `gh pr view 196 --json body`).
- `supabase/migrations/20260416_postforme_migration_prep.sql:16-19` — the bulk disconnect.

## Proposed Solutions

**Option 1 — Fill PR description with release notes (recommended).**
Add: summary, breaking changes (mass disconnect), user-facing message / in-app notice plan, env vars required (`POSTFORME_API_KEY`, `POSTFORME_WEBHOOK_SECRET`, Post for Me dashboard redirect URL), rollback plan, manual test steps.
Effort: S.

**Option 2 — In-app banner on deploy.**
Ship a one-time toast or settings banner: "We've upgraded social posting — please reconnect your accounts." Should be paired with Option 1.
Effort: M.

## Recommended Action

Both.

## Technical Details

- **PR**: #196
- **Migration**: `supabase/migrations/20260416_postforme_migration_prep.sql`

## Acceptance Criteria

- [ ] PR body populated with release notes.
- [ ] Runbook covering: env vars, first-deploy order, monitoring, rollback.
- [ ] Plan for notifying users their connections were reset.

## Work Log

_2026-04-17_ — Finding raised in PR #196 review.

## Resources

- PR: https://github.com/andreteow/a47-newsroom-platform-andre/pull/196
