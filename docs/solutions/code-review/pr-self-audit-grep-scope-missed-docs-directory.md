---
title: PR self-audit grep scoped to code directory — leaked personal path in docs slipped through
type: code_review
status: solved
date: 2026-04-19
component: pr-review / contributor-workflow
tags:
  - code-review
  - pr-hygiene
  - cross-fork-contribution
  - privacy-leak
  - self-audit-verification
  - fix-forward
---

# PR Self-Audit Grep Scoped to Code Directory — Leaked Personal Path in Docs Slipped Through

## Problem

PR #200 (`feat/a47-internal-templates`, contributor fork) included an explicit written claim in the PR body:

> **Personal data removed**: No hardcoded admin UUID, no absolute `/Users/` paths — uses `NEXT_PUBLIC_ADMIN_USER_IDS` env var reference only.

Verification block in the PR body:

```
Personal data:             0 occurrences
```

Post-merge review found `/Users/kenooimh/Documents/ComfyUI/docs/plans/2026-04-14-video-supabase-contamination-mitigation-plan.md` at line 89 of a newly-added solution doc (`docs/solutions/integration-issues/ae-template-catalog-video-preview-hover-pattern.md`). The leak made it to `main` in commit `2c492f8f` before being cleaned up in follow-up `f93d108c`.

## Root Cause

The author's self-audit ran `grep` scoped to code directories only (e.g., `grep -r '/Users/' src/`) and missed the **new `docs/solutions/` files added in the same PR**. The "0 occurrences" claim was truthful for the subset scanned — but the subset wasn't the full diff. A solution doc generated during the session contained a reference pointing to a file on the author's local filesystem outside the repo. The grep never touched `docs/`, so it reported clean.

Generalization: **Privacy/secret scans must cover the entire changeset — code, docs, fixtures, migration comments, markdown plans, test data** — not just the directory where the "real work" happened. Reviewers should treat author self-audit claims as hypotheses to re-run, not facts to accept.

## Fix Applied

Removed the line from the solution doc in follow-up commit `f93d108c` on main. No history rewrite needed — the leaked reference was a local filesystem path, not a secret or credential.

## Prevention: Full-Tree Grep Checklist

Run from repo root **before pushing**. Scans all tracked files, not just one directory:

```bash
set -e
PATTERNS='(/Users/[a-zA-Z0-9._-]+|/home/[a-zA-Z0-9._-]+|C:\\\\Users\\\\)'

# 1. Staged diff — what you're about to push
git diff --cached -U0 | grep -nE "^\+.*${PATTERNS}" \
  && { echo "LEAK in staged diff"; exit 1; } || true

# 2. All tracked files — catches previously-committed leaks in branch
git ls-files | xargs grep -nE "${PATTERNS}" 2>/dev/null \
  && { echo "LEAK in tracked files"; exit 1; } || true

echo "OK: no personal-path leaks detected"
```

Key change vs. the failed scan: `git ls-files` covers `docs/`, `scripts/`, `.github/`, configs — everything tracked.

## Prevention: CI Gate

Pair the local check with a CI job that blocks merge on regression:

```yaml
# .github/workflows/no-personal-data.yml
name: no-personal-data
on: pull_request
jobs:
  scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Scan for personal paths
        run: |
          ! git ls-files | xargs grep -nE \
            '(/Users/[a-zA-Z0-9._-]+|/home/[a-zA-Z0-9._-]+|C:\\\\Users\\\\)' 2>/dev/null
```

Zero deps, one grep. Extend the pattern as new classes of leakage show up (hardcoded UUIDs, emails, API-key prefixes).

## Related: Merge-Then-Follow-Up Choice

PR #200 came from a contributor fork. When the review caught 4 trivial findings (2× P2, 2× P3: the path leak, a missing `rel="noopener noreferrer"`, a dead early return, a cargo-culted `group/card` Tailwind scope), the repo owner chose to **squash-merge the PR, then commit all fixes directly to `main` as a follow-up** rather than round-trip the author for force-pushes.

Decision rule for fork-PR review findings (**all** must hold to follow-up on main instead of asking author to fix):

- Fixes are ≤20 lines across ≤3 files
- No behavioral / API / schema change (docs, comments, path scrubs, lint fixes)
- No security impact that requires history rewrite (a leaked *secret* ≠ a leaked *path* — secrets need revoke + rotate regardless)
- Owner can commit the follow-up within ~24h

This is already documented in the repo at `docs/solutions/code-review/podcast-audio-wizard-merge-code-review-fixes.md` and `docs/solutions/code-review/multi-agent-parallel-pr-review-pattern.md` — the headline novelty here is the grep-scope gap, not the merge strategy.

## Key Lesson

A self-audit claim is only as trustworthy as the scope of its scan. "0 occurrences" means nothing if the grep didn't touch the directory where the leak lives. Mechanize the check with `git ls-files | xargs grep` in CI and stop relying on reviewer eyeballs to catch regressions across the full tree.

## References

- PR #200: https://github.com/andreteow/a47-newsroom-platform-andre/pull/200
- Merge commit: `2c492f8f`
- Follow-up fix commit: `f93d108c`
- Related — merge-then-follow-up pattern: `docs/solutions/code-review/podcast-audio-wizard-merge-code-review-fixes.md`
- Related — multi-agent PR review methodology: `docs/solutions/code-review/multi-agent-parallel-pr-review-pattern.md`
- Related — prior rebase/staging failure in this branch line: `docs/solutions/build-errors/pr197-rebase-dropped-rules-missing-files.md`
