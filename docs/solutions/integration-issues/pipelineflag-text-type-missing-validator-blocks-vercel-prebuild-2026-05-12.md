---
title: "pipelineFlag `text` type added upstream without lock-step validator extension hard-failed 17 Vercel deploys"
date: 2026-05-12
category: integration-issues
module: scripts/fetch-manifest.ts
problem_type: integration_issue
component: tooling
symptoms:
  - "Every Vercel deployment since the PR #222 merge failed at prebuild (~17 s) with `[fetch-manifest] FETCH FAILED: template \"weekly-replay\" flag \"ap-q\": unknown type \"text\"`"
  - "17 consecutive ERROR deploys (6 Dependabot dep bumps + 11 hand-pushed commits) until the validator was extended"
  - "Marketing site and dashboard stayed on the 2026-05-08 deploy (commit `74ce3777`) while main moved forward"
  - "Loud-fallback rule (PR #221) called `process.exit(1)` instead of silently shipping the committed snapshot — exactly as designed"
  - "Failure was deterministic and identical across every branch/commit; only the deploy header changed"
root_cause: incomplete_setup
resolution_type: code_fix
severity: high
related_components:
  - service_object
  - documentation
tags:
  - manifest-sync
  - pipelineflag
  - prebuild
  - fetch-manifest
  - schema-evolution
  - vercel-deploy
  - loud-fallback
---

# pipelineFlag `text` type added upstream without lock-step validator extension hard-failed 17 Vercel deploys

## Problem
The plugin repo (`S-W-Leong/a47-10x-team-plugins@master`) added three `type: "text"` pipelineFlags to the `weekly-replay` template (`ap-q`, `ap-geo`, `ap-item-id`) as part of the new AP wire integration. The website's `validatePipelineFlags()` in `scripts/fetch-manifest.ts` only knew four runtime types (`select | slider | toggle | number`), threw `unknown type "text"`, and — because the loud-fallback-in-CI rule shipped in PR #221 was now in place — `process.exit(1)`'d the prebuild instead of silently writing a stale `manifest-data.ts` snapshot. Every deploy from PR #222 onward (17 consecutive) failed at the prebuild stage, including six Dependabot merges that arrived while the breakage was undetected.

## Symptoms
- Build log on every failed deploy ended with:
  ```
  [fetch-manifest] FETCH FAILED: [fetch-manifest] template "weekly-replay" flag "ap-q": unknown type "text"
  [fetch-manifest] In CI/Vercel build — refusing silent fallback. Failing build.
  Error: Command "npm run build" exited with 1
  ```
- Failure mode was identical across all 17 deploys — same line, same exit code, same ~17 s duration.
- Production traffic continued to serve the May 8 build via Vercel alias; the staleness was only discoverable by reading the deployments dashboard.

## What Didn't Work
- **Assuming the failure was the Dependabot dependency bumps.** The chronology made every Dependabot PR a suspect (six of them merged in a tight window), but reverting any single bump would not have fixed prebuild — the manifest fetch happens before any dependency runtime is touched, and the offending input is the upstream JSON, not a package.
- **Treating the CLAUDE.md gotcha as authoritative.** CLAUDE.md said `pipelineFlags` supported four types and that "unknown types are silently skipped." That contradicted PR #221's loud-fallback behavior (which makes unknown types fatal in CI) and made the failure look like an unrelated regression. The doc was just stale — fixed as part of this patch (`Four types` → `Five types`, plus a corrected note that unknown types fail the CI prebuild loudly).

## Solution
Extended the three-layer lock-step that `docs/solutions/integration-issues/manifest-v1-2-readiness-pipelineflag-number-text-prompt-optional-assets.md` established for the `number` flag + `text-prompt` input, applying it now to the new `text` *pipelineFlag* (a sibling flag type, not the same as `text-prompt` input):

1. **Type union** — added `PipelineFlagText` to the discriminated union in `src/lib/templates/types.ts`. Both `default` and `placeholder` are optional because the upstream `text` flags don't carry either field.

   ```ts
   export type PipelineFlagText = {
     key: string
     flag: string
     label: string
     type: 'text'
     default?: string
     placeholder?: string
     description?: string
     showWhen?: { key: string; equals: string | boolean }
     hideWhen?: { key: string; equals: string | boolean }
   }
   ```

2. **Build-time validator** — extended `validatePipelineFlags()` in `scripts/fetch-manifest.ts` to accept `'text'` and shape-check the two optional fields.

   ```ts
   if (runtimeType !== 'select' && runtimeType !== 'slider' &&
       runtimeType !== 'toggle' && runtimeType !== 'number' &&
       runtimeType !== 'text') {
     throw new Error(`[fetch-manifest] ${ctx}: unknown type "${runtimeType}"`)
   }
   // ...later in the per-type validation block:
   } else if (flag.type === 'text') {
     if (flag.default !== undefined && typeof flag.default !== 'string') {
       throw new Error(`[fetch-manifest] ${ctx}: text default must be a string when set`)
     }
     if (flag.placeholder !== undefined && typeof flag.placeholder !== 'string') {
       throw new Error(`[fetch-manifest] ${ctx}: text placeholder must be a string when set`)
     }
   }
   ```

3. **Runtime renderer** — `VideoCommandBuilder.tsx` gained a `case 'text'` block that renders `<Input type="text">`, initializes state to `flag.default ?? ''`, and (in `buildPipelineFlagParts`) emits `--flag "value"` with the same shell-escape pattern used for URLs when the value is non-empty / non-whitespace, omitting the flag entirely otherwise.

   ```tsx
   case 'text': {
     const text = typeof value === 'string' ? value.trim() : ''
     if (text === '') continue
     const safe = text.replace(/\r?\n/g, ' ').replace(/[\\"`$]/g, c => '\\' + c)
     parts.push(`${flag.flag} "${safe}"`)
     break
   }
   ```

4. **CLAUDE.md gotcha** — updated to "Five types supported"; corrected the "unknown types silently skipped" line (which contradicted PR #221's actual behavior) to "unknown types fail the CI prebuild (loud) so the website stays in sync with the manifest contract."

Verified locally with `CI=1 VERCEL=1 GITHUB_TOKEN=… npx tsx scripts/fetch-manifest.ts` (writes 11 templates, 3 `"type":"text"` flags landed) and `tsc --noEmit` (clean). Deployed in commit `385a4a8`.

## Why This Works
The website prebuild has three layers that must move together when the plugin manifest schema evolves: the type union (compile-time exhaustiveness), the validator (build-time gate), and the renderer (runtime UI). Adding a flag type to any one without the other two doesn't fail safe — the validator (when extended alone) would write data that the renderer doesn't understand, and the renderer (when extended alone) would never see the data because the validator rejects it. PR #222 added the upstream `text` flag; the lock-step extension on the website side simply wasn't done. The fix is the same shape as the [v1.2 readiness work for `number`](manifest-v1-2-readiness-pipelineflag-number-text-prompt-optional-assets.md) — six months later, with the loud-fallback rule now actually in place to surface the gap.

The loud-fallback rule (see [`best-practices/loud-fallback-ci-build-time-external-fetches.md`](../best-practices/loud-fallback-ci-build-time-external-fetches.md)) worked exactly as designed here: instead of silently shipping a stale `manifest-data.ts` snapshot to production (where the new `weekly-replay` AP-wire flags would be missing from the dashboard UI and operators would never know), it failed the build loudly and visibly. The 17 failed deploys are the *correct* signal — the wrong outcome would have been a green deploy with degraded UI.

## Prevention
- **Treat manifest schema bumps as a three-layer commit.** When the plugin repo adds a new pipelineFlag type (or any new schema variant), the corresponding website PR must touch `src/lib/templates/types.ts` (union), `scripts/fetch-manifest.ts` (validator), and `src/components/video-templates/VideoCommandBuilder.tsx` (renderer) in the same change. The [v1.2 readiness pattern](manifest-v1-2-readiness-pipelineflag-number-text-prompt-optional-assets.md) documents the exact three files; the rule itself is unchanged.
- **Cross-repo schema coordination.** The plugin repo and website live in separate repos under separate owners. A schema bump that doesn't flag the website maintainer (or vice versa) reliably produces this exact failure mode. Worth adding a `templates/manifest.json` schema header comment in the plugin repo pointing at the three website files that must move in lock-step.
- **Keep CLAUDE.md gotchas synced with shipped behavior.** The "unknown types silently skipped" line was stale by ~6 days when the failure hit — it directly contradicted PR #221's loud-fallback rule. Stale gotchas mislead the human (or agent) doing root-cause investigation. When a behavioral change ships, the gotcha must move with it.
- **Verify the prebuild gate locally before pushing schema changes.** `CI=1 VERCEL=1 GITHUB_TOKEN=$(gh auth token) npx tsx scripts/fetch-manifest.ts` runs the exact same fail-fast logic that Vercel runs — catches unknown-type regressions in <1 second locally.
- **Don't let Dependabot mask a structural failure.** Six Dependabot merges arrived while the breakage was live, each producing an identical failure pattern. The repeat-failure signal should trigger a "what is the actual error" check, not "auto-merge the next one and hope."

## Related Issues
- [`integration-issues/manifest-v1-2-readiness-pipelineflag-number-text-prompt-optional-assets.md`](manifest-v1-2-readiness-pipelineflag-number-text-prompt-optional-assets.md) — established the three-layer lock-step pattern that this fix re-applies for the new `text` *pipelineFlag* (different from that doc's `text-prompt` *input* schema; the names rhyme).
- [`best-practices/loud-fallback-ci-build-time-external-fetches.md`](../best-practices/loud-fallback-ci-build-time-external-fetches.md) — the asymmetric loud-in-CI / silent-in-local rule from PR #221 that fired here exactly as designed.
- [`integration-issues/schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md`](schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md) — established the principle that validators must fail loudly in CI; this incident is the second production-grade confirmation that the principle is load-bearing.
- [`integration-issues/video-command-builder-dynamic-pipeline-flags-from-manifest.md`](video-command-builder-dynamic-pipeline-flags-from-manifest.md) — the original schema-driven pipelineFlag rendering architecture that this fix extends.
- Commit `385a4a8` (fix), `784c1267` (follow-up barrel-hygiene fix exposed once prebuild started passing again — see [`build-errors/turbopack-barrel-reexports-leak-node-fs-into-client-chunks-2026-05-12.md`](../build-errors/turbopack-barrel-reexports-leak-node-fs-into-client-chunks-2026-05-12.md)).
