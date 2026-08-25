---
title: "Vercel CLI 54.7.1: `env add … preview` loops a git_branch_required prompt without a TTY; `redeploy` needs --scope"
category: developer-experience
date: 2026-07-22
module: Vercel env management / release mechanics
problem_type: developer_experience
component: tooling
severity: low
root_cause: missing_tooling
resolution_type: workflow_improvement
applies_when:
  - "Changing Vercel env vars or redeploying from an agent/automation context with no TTY (Claude Code, CI scripts)"
  - "Any env flip that must be followed by a redeploy (NEXT_PUBLIC_* vars are build-time inlined)"
tags:
  - vercel-cli
  - env-vars
  - redeploy
  - non-interactive
  - rest-api-workaround
---

# Vercel CLI 54.7.1: `env add … preview` loops a git_branch_required prompt without a TTY; `redeploy` needs --scope

## Context

Flipping `NEXT_PUBLIC_SITE_URL` / `PUBLIC_BASE_URL` from www to apex (the ENG-28 release follow-through, see [stripe-checkout-www-apex-cookie-host-mismatch.md](../integration-issues/stripe-checkout-www-apex-cookie-host-mismatch.md)) had to run from an agent shell with no TTY. Two CLI commands that look scriptable are not, and one of them fails in a way that looks like it should work but doesn't.

## Guidance

What works non-interactively in CLI 54.7.1 (verified 2026-07-22):

```bash
vercel env ls production                          # fine
vercel env rm NAME production --yes               # fine
printf 'https://a47media.com' | vercel env add NAME production   # fine (stdin value)
```

What breaks, and the workaround for each:

**1. `vercel env add NAME preview` loops `git_branch_required`.** Every non-TTY form fails with the same `action_required` JSON: stdin value, `--value … --yes` (the CLI's own hint), and feeding the interactive prompt answers via stdin. The message suggests omitting the branch means "all Preview branches," but without a TTY it cannot ask, so it errors instead. Workaround — the REST API with the CLI's own stored token:

```bash
TOKEN=$(python3 -c "import json,os; print(json.load(open(os.path.expanduser('~/Library/Application Support/com.vercel.cli/auth.json')))['token'])")
curl -sS -X POST "https://api.vercel.com/v10/projects/<projectId>/env?teamId=<teamId>" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"key":"NAME","value":"https://a47media.com","type":"encrypted","target":["preview"]}'
# success envelope is {"created": {...}, "failed": []} — check "created", not the top level
```

(`projectId`/`orgId` live in `.vercel/project.json` of a linked checkout.) This is a targeted single-var write — preferable to `vercel env pull`, which dumps every production secret to disk just to read or change one value.

**2. `vercel redeploy <url>` resolves the wrong team context.** It defaults to the personal-account scope and reports `Can't find the deployment "<url>" under the context "<personal>"`. Pass the team explicitly:

```bash
vercel redeploy <deployment-url> --scope a47-media
```

(`vercel ls` works without `--scope` because it reads the linked project's org; `redeploy` does not.) Note `--yes` is *not* a valid flag for `redeploy` in this version.

**3. Consider upgrading first.** CLI 54.7.1 is well behind (56.5.0 current at time of writing) and the prompt-loop may already be fixed upstream — `npm i -g vercel@latest`.

## Why This Matters

Env-var flips followed by a redeploy are this repo's recurring release mechanics (`NEXT_PUBLIC_*` values are build-time inlined, so no env change takes effect without a new deployment — see the ENG-28 doc's Prevention (d)). Hitting the TTY loop mid-automation burns a session guessing which flag permutation the CLI wants, and a wrong-scope redeploy error reads like a permissions problem when it is really a context problem.

## When to Apply

- Any scripted/agent-driven Vercel env change targeting the **Preview** environment (Production adds work fine via stdin).
- Any `vercel redeploy` on a project whose team differs from your personal default scope.
- Whenever tempted to `vercel env pull` to inspect one variable — prefer the targeted REST read/write instead.

## Examples

The ENG-28 apex flip (2026-07-22) used exactly this sequence: `env rm` + stdin `env add` for both Production vars, REST API `POST …/env` for the Preview var, then `vercel redeploy <url> --scope a47-media` (which aliased `https://a47media.com` and completed in ~1m).

## Related

- [stripe-checkout-www-apex-cookie-host-mismatch.md](../integration-issues/stripe-checkout-www-apex-cookie-host-mismatch.md) — the change these commands shipped (Prevention (d): `NEXT_PUBLIC_*` changes need a redeploy)
- [env-var-naming-mismatch-vercel-drift.md](../integration-issues/env-var-naming-mismatch-vercel-drift.md) — Vercel env drift catalog
