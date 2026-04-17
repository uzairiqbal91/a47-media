---
name: Accidental commit of 283 Supabase dashboard files and billing CSV in docs/Infra-usage
description: A saved-HTML-page dump (~25K lines) and a potentially-sensitive vercel-costs CSV were committed to the repo
type: hygiene
status: pending
priority: p1
issue_id: 368
tags: [code-review, pr-196, repo-hygiene, data-exposure]
dependencies: []
---

# Accidental commit of 283 Supabase dashboard files and billing CSV

## Problem Statement

PR #196 adds 283 files under `docs/Infra-usage/Usage _ a47 projects _ Supabase_files/` — this is a browser "Save Page As…" dump of the Supabase project usage dashboard: minified JS chunks, CSS, HTML fragments, hCaptcha bundles, Stripe SDK, Google Maps shims, etc. None of it is source material. It inflates the repo, clutters code search, and may embed third-party session artefacts.

`docs/Infra-usage/vercel-costs-mar14-apr14.csv` (1040 rows) adds granular Vercel billing data. Depending on contents, this can include project-level spend, which is internal-financial rather than engineering documentation.

Of the 285 files in the PR, only ~45 are actual source/docs changes — the rest is noise.

## Findings

- 283 files under `docs/Infra-usage/Usage _ a47 projects _ Supabase_files/`
- 1 HTML shell at `docs/Infra-usage/Usage _ a47 projects _ Supabase.html`
- 1 CSV at `docs/Infra-usage/vercel-costs-mar14-apr14.csv` (+1040 lines)
- Total: ~25K added lines of non-source content.

## Proposed Solutions

**Option 1 — Remove the whole `docs/Infra-usage/` directory and gitignore it (recommended).**
`git rm -r docs/Infra-usage/` in this branch, then add `docs/Infra-usage/` to `.gitignore`. Keep the two narrative markdown reports (`docs/reports/2026-04-07-*.md`) since those are the actual deliverables.
Effort: S. Risk: none.

**Option 2 — Move the CSV and HTML dump out of the repo.**
Upload to an internal drive/wiki instead. The engineering-head report can link to them externally.
Effort: S. Risk: none.

## Recommended Action

Option 1.

## Technical Details

- **Affected files**: all under `docs/Infra-usage/` (283 files) + the CSV.
- **History**: after removal, consider `git filter-repo` cleanup only if the CSV is confirmed sensitive; a plain PR revert is usually enough.

## Acceptance Criteria

- [ ] `docs/Infra-usage/` no longer appears in `git ls-files`.
- [ ] `.gitignore` updated to prevent re-commit.
- [ ] CSV contents reviewed for sensitive data; if sensitive, history cleanup considered.

## Work Log

_2026-04-17_ — Finding raised in PR #196 review.

## Resources

- PR: https://github.com/andreteow/a47-newsroom-platform-andre/pull/196
