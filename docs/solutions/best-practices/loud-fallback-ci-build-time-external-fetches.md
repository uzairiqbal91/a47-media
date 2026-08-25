---
title: "Loud-fallback in CI for build-time external fetches"
date: 2026-05-06
category: best-practices
tags:
  - build-pipeline
  - prebuild
  - silent-failure
  - loud-fallback
  - ci-gate
  - vercel
  - manifest-sync
  - github-api
  - fetch-manifest
  - pattern
severity: medium
components:
  - scripts/fetch-manifest.ts
  - src/components/video-templates/VideoCommandBuilder.tsx
  - src/lib/templates/types.ts
  - src/components/video-templates/a47-internal-templates-types.ts
related_features:
  - template-manifest-sync
  - vercel-deployment
---

# Loud-fallback in CI for build-time external fetches

**Problem type:** Knowledge / pattern. When a build-time script fetches from an external source and falls back to a committed snapshot on failure, the fallback must be asymmetric: silent in local dev (where offline work is valid), loud in CI (where stale data is a ship risk). A single `try/catch` that warns and falls through is invisible in CI logs and ships stale data on every deploy.

**Component:** build pipeline / `scripts/fetch-manifest.ts` / Vercel deployment.

## Context

During a `/compound-engineering:ce-code-review` pass on PR #219 (manifest v1.2 readiness), a silent-fallback risk was identified in `scripts/fetch-manifest.ts`. The script fetches the plugin-repo manifest from GitHub at build time and, on any error, warned to the console and continued using the committed `src/lib/templates/manifest-data.ts` snapshot. The same catch block swallowed validator throws, token failures, and network timeouts — every class of failure that should signal "this build is using stale data."

The specific trigger for this review was a presumed plugin-repo rename. PR #219 changed the URL from `S-W-Leong/a47-10x-team-plugins` to `S-W-Leong/a47-10x-team` based on a brief that called the new URL "corrected." Production prebuild succeeded against the new URL — and reviewers approved it on that evidence. Subsequent `gh api` verification (done as part of the post-merge refresh) showed the API still considers `a47-10x-team-plugins` to be canonical: `a47-10x-team` is an HTTP 301 alias that redirects to canonical. The fetch worked because GitHub follows the redirect transparently, but the URL in the code was technically the alias, not the canonical name. The fix was applied in PR #220 (commit `8c44df63`, merged 2026-05-06); the URL was reverted to canonical in a follow-up commit on the same day.

The deeper lesson: the silent fallback would have hidden a *real* repo rename or token-scope mismatch the same way it hid this perceived one. The same green-build-with-stale-data failure mode applied. The fix below addresses the silent fallback regardless of which way the URL drift goes.

The pattern that was missing has a name: **loud-fallback-in-CI**. It is the correct default for any build-time fetch that has a committed-snapshot fallback. The rest of this document explains when and how to apply it.

## Guidance

### The loud-fallback pattern for build-time external fetches

When a build script fetches from an external source and falls back to a committed snapshot on failure, the fallback must be **asymmetric**: silent in local dev (where offline work is valid), loud in CI (where stale data is a ship risk).

**The pattern:**

```ts
} catch (error) {
  const isCI = process.env.VERCEL === '1' || process.env.CI === '1'
  console.error('[fetch-manifest] FETCH FAILED:', error instanceof Error ? error.message : String(error))
  if (isCI) {
    console.error('[fetch-manifest] In CI/Vercel build — refusing silent fallback. Failing build.')
    process.exit(1)
  }
  console.warn('[fetch-manifest] Local dev — keeping existing manifest-data.ts as fallback')
}
```

**Key design decisions in this implementation:**

1. **Asymmetric behaviour.** `process.exit(1)` only in CI. Local dev keeps soft fallback because developers work offline, on planes, or behind VPNs that block GitHub. Failing their `npm run dev` would be hostile.

2. **One `isCI` gate, hoisted and reused.** In `fetch-manifest.ts` the same `isCI` check applies to three distinct failure paths: the outer catch block, the per-template guides fetch, and the handbook docs fetch. Declare it once at the top of `main()` and pass it down rather than repeating the environment check.

3. **`console.error` on all failure paths, not `console.warn`.** Vercel's build log UI separates stdout from stderr; errors surface in the error tab. `console.warn` blends into hundreds of lines of successful output. Use `warn` only for things that genuinely do not need action.

4. **Validator throw paths also use `console.error`.** Schema validation failures and network glitches are visually distinct in the log: a validator throw says "the data arrived but is malformed"; a network error says "the data never arrived." Distinguish them with different log prefixes, both at `error` level.

**What the original code was protecting against (correctly):**

Silent fallback in local dev is appropriate. Developers who `git clone` and `npm run dev` without a `GITHUB_TOKEN` should get the committed snapshot, not a broken setup experience. The error should be a soft warning: "using cached manifest, run with GITHUB_TOKEN to refresh."

**What the original code got wrong:**

The same catch handler applied in CI. A single `console.warn` line in a multi-thousand-line Vercel build log is invisible in practice. The JSDoc on `validatePipelineFlags` even claimed "build fails fast on shape violations" — it didn't, because the throw was caught by the same handler.

### Failure modes this pattern catches

Applied to `fetch-manifest.ts`, loud-fallback-in-CI prevents silent ships for all of:

| Failure mode | Detection without loud-fallback |
|---|---|
| Repo rename or alias-vs-canonical mix-up (this PR's actual trigger) | Invisible — one `[fetch-manifest] WARNING:` line |
| Wrong or expired `GITHUB_TOKEN` | Invisible |
| New repo without team token access | Invisible |
| Validator throws on schema mismatch | Invisible (claim in JSDoc was false) |
| Network timeout in CI runner | Invisible |
| GitHub API rate limit | Invisible |

With loud-fallback-in-CI, all six failure modes produce a red build.

### Scope: this pattern is specific to build-time fetches with committed snapshots

Do not over-generalise. The trade-offs that make this pattern correct here are:

- The fallback is a **committed file in git** — it is definitionally stale after any plugin-repo change.
- The fetch happens **once per build**, not in a hot path. `process.exit(1)` is not appropriate for a long-running runtime fetch with a Redis fallback cache.
- **Determinism matters** for builds. Two builds against the same commit should produce identical output. A silent fallback violates that property.

For a runtime fetch (e.g., a Next.js API route that falls back to a cached DB value), the trade-offs differ: retrying is cheap, stale data may be acceptable for seconds, and `process.exit(1)` would take down a production server.

## Why This Matters

A silent fallback in a build-time fetch is a **stale-data vector that is indistinguishable from a correct build.** The green checkmark on a CI run is the social proof that operators rely on to ship confidently. When the fallback fires silently, that green checkmark lies.

In this case, the fallback had been firing for an unknown period during the plugin-repo rename. Every Vercel deploy in that window shipped with the committed snapshot rather than live manifest data. The operators had no signal.

The fix costs one `process.exit(1)` call and a two-line `isCI` check. The benefit is that every future failure mode in this category produces a red build with an actionable error message, instead of a green build with invisible stale content.

## When to Apply

Apply the loud-fallback-in-CI pattern when all three conditions hold:

1. A build script fetches from an external source (GitHub API, S3, a third-party CDN, an internal API).
2. The fallback on fetch failure is a **committed snapshot** or any file that can become stale between builds.
3. CI builds are expected to reflect live state (i.e., the committed snapshot is not the canonical source of truth — the external source is).

Do NOT apply it when:

- The committed file IS the canonical source of truth (no external fetch involved).
- The fetch is speculative or additive (e.g., fetching optional enrichment data where absence is acceptable).
- You are in a runtime context, not a build script.

**Detection heuristic:** search for `catch` blocks in `scripts/` or `prebuild` files that contain `console.warn` and a comment about "fallback." Every such block is a candidate for this pattern.

## Examples

### Example 1 (primary): `scripts/fetch-manifest.ts` — before and after

**Before** (all failure modes silently fall through):

```ts
async function main() {
  try {
    // fetch manifest, validate, emit manifest-data.ts
  } catch (error) {
    console.warn('[fetch-manifest] FETCH FAILED:', error)
    console.warn('[fetch-manifest] Keeping existing manifest-data.ts as fallback')
    // build continues with stale data; CI is green; operators have no signal
  }
}
```

**After** (asymmetric — CI gets strict, local dev stays soft):

```ts
async function main() {
  const isCI = process.env.VERCEL === '1' || process.env.CI === '1'

  try {
    // fetch manifest, validate, emit manifest-data.ts
  } catch (error) {
    console.error('[fetch-manifest] FETCH FAILED:', error instanceof Error ? error.message : String(error))
    if (isCI) {
      console.error('[fetch-manifest] In CI/Vercel build — refusing silent fallback. Failing build.')
      process.exit(1)
    }
    console.warn('[fetch-manifest] Local dev — keeping existing manifest-data.ts as fallback')
  }
}
```

The same `isCI` variable is reused by the handbook-docs fetch path and the per-template guides fetch path in the same file. Declare once, share everywhere.

**Verification:** After PR #220 merged, the first Vercel preview build succeeded with the loud-fallback gates active. This independently confirmed that `GITHUB_TOKEN` on Vercel reaches the renamed repo — if it hadn't, the build would have failed with a clear error message rather than silently shipping stale data.

### Example 2: Multi-line text input and shell escaping in `VideoCommandBuilder.tsx`

`VideoCommandBuilder.tsx` exposes a textarea (5 rows) for an optional prompt that is interpolated into a positional bash argument:

```ts
// Original — escapes 4 shell-meaningful chars but not newlines
const safePrompt = promptText.trim().replace(/[\\"`$]/g, c => '\\' + c)
parts.push(`"${safePrompt}"`)
```

This worked for single-line input. With multi-line input, a literal newline ended up inside the double-quoted argument. When an operator pasted the generated command into Claude Code's chat input, the first newline submitted the message early, truncating the prompt the downstream agent received.

**Fix:** collapse newlines to spaces before the existing escape chain.

```ts
const safePrompt = promptText
  .trim()
  .replace(/\r?\n/g, ' ')           // collapse newlines first
  .replace(/[\\"`$]/g, c => '\\' + c)
parts.push(`"${safePrompt}"`)
```

**Why not `\n` (literal backslash-n)?** Bash double-quoted strings do not interpret `\n` as a newline — the downstream script would receive the two characters `\` and `n`. Collapsing to a space is the correct choice for this use case (the prompt is flowing text; newlines are paragraph breaks that the LLM does not need preserved).

**Takeaway:** when building shell commands from multi-line user input, always normalise whitespace before the shell-escape step. The escape step assumes single-line input unless you explicitly handle embedded newlines.

### Example 3: Discriminated-union forward-compat checklist

Adding a new variant `PipelineFlagNumber` to the existing `PipelineFlag = Select | Slider | Toggle` union exposed multiple symmetry gaps in the codebase:

- The barrel re-export in `a47-internal-templates-types.ts` listed `Select | Slider | Toggle` explicitly but omitted `PipelineFlagNumber`.
- `renderFlag` had a `const _exhaustive: never = flag` exhaustiveness assertion that would catch the missing case at compile time.
- `buildPipelineFlagParts` used an `if/else` chain with no exhaustiveness guard — it silently fell through to a default `${flag.flag} ${value}` emission for unrecognised variants.

The problem is not the missed export in isolation; it is the asymmetry between two consumers of the same union. One was protected by a TypeScript exhaustiveness check, the other was not.

**Pattern to apply when adding a union variant:**

1. Search the codebase for every switch/if-else over the union's discriminant field. Grep for the existing variant names.
2. For any consumer that does NOT have `const _exhaustive: never = flag` (or equivalent), add one, or refactor it to delegate to a consumer that does.
3. Barrel re-exports of union member types should be treated as a checklist: if you add a variant, update the barrel. Consider a CI test that enumerates the exported names and asserts count matches expectations.

**Rule:** every consumer of a discriminated union should either be a switch with an exhaustiveness-default, or delegate to one that is. An `if/else` chain without a final `throw`/`assertNever` is an invisible skip for future variants.

This sub-learning extends the throw-vs-warn discipline established in [`schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md`](../integration-issues/schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md) and the original `_exhaustive: never` pattern from [`video-command-builder-dynamic-pipeline-flags-from-manifest.md`](../integration-issues/video-command-builder-dynamic-pipeline-flags-from-manifest.md).

### Example 4: Generated-file determinism via content hash

`manifest-data.ts` is a generated TypeScript file emitted by `fetch-manifest.ts`. The original file included a timestamp comment:

```ts
// Last fetched: 2026-05-06T08:14:22.381Z
```

Two prebuilds against identical plugin-repo input produced different files because the timestamp differed. This made `git diff --exit-code src/lib/templates/manifest-data.ts` useless as a CI guard for detecting stale committed snapshots — every rebuild dirtied the file.

**Fix:** replace the timestamp with a SHA-256 hash of the raw response text (before `JSON.parse`):

```ts
// Manifest SHA-256: a3f1c9d2...
```

The hash is computed on the raw response text, not on the parsed-and-re-serialised object. This matters because JSON serialisation can normalise key order or whitespace differently across Node versions, making the hash drift even when the content is semantically identical. Hashing the raw bytes makes the hash stable across machines.

**Result:** `git diff --exit-code src/lib/templates/manifest-data.ts` now cleanly reports whether the committed snapshot matches what a fresh fetch would produce. A stale snapshot produces a non-zero exit code, which can be surfaced in CI as a warning or error.

**Rule for generated files:** replace any time-varying header (`Last generated`, `Timestamp`, `Date`) with a deterministic content hash. The timestamp adds no information (git history already tracks when a file changed) and breaks diff-based freshness checks.

### Example 5 (operational): Verifying canonical repo name via the GitHub CLI

The PR #219 → PR #220 → PR #221 sequence demonstrates this concretely. PR #219 changed a manifest-fetch URL from `S-W-Leong/a47-10x-team-plugins` to `S-W-Leong/a47-10x-team`. Reviewers (including a 10-persona code review) approved the change on the evidence that production prebuild emitted the expected templates. PR #220 merged that change. Only on a post-merge refresh pass did anyone run the API check that would have caught the directional mistake:

```bash
gh api repos/S-W-Leong/a47-10x-team --jq '.full_name'
# returns: "S-W-Leong/a47-10x-team-plugins"

gh api repos/S-W-Leong/a47-10x-team-plugins --jq '.full_name'
# returns: "S-W-Leong/a47-10x-team-plugins"
```

The first query implicitly follows a 301 redirect; the response body always contains the **canonical** name. The second query hits the canonical URL directly with no redirect. If both responses match the queried URL, you are on canonical. If they disagree (as here), the disagreement names the alias and the canonical.

```bash
# Inspect headers to see the redirect explicitly
curl -sI -H "Authorization: token $(gh auth token)" \
  https://api.github.com/repos/S-W-Leong/a47-10x-team | grep -iE '^(http|location):'
# HTTP/2 301
# location: https://api.github.com/repositories/<id>
```

PR #221 reverted the URL back to canonical so the code doesn't depend on GitHub maintaining the alias redirect.

**Two takeaways:**

1. **`gh api` is the only authoritative source for canonical repo name.** Internal docs, briefs, Slack threads, and README mentions can all drift; the API can't. Run the check before changing a fetch URL — not after.
2. **Working ≠ correct.** A fetch using an alias URL works as long as GitHub keeps the redirect. That's a dependency on GitHub's repo-history retention policy that's invisible from the code. Reviewers (humans or LLM-based) who only check "does it return 200" cannot catch this class of bug. The check has to be at the API-name level, not the HTTP-status level.

### Dead ends from the original review (recorded to save future time)

- **Keep silent fallback in CI but gate by feature flag.** Rejected. The silent ship is the failure mode; adding a feature flag to control it just obscures which environments are at risk without fixing the root problem.
- **Add a manifest-version minimum check (`version >= '1.2.0'`) to fail-fast on stale snapshots.** Deferred. Would conflict with the backward-compat goal for operators running older plugin-repo versions. The loud-fallback-in-CI approach is the correct primary gate.
- **Keep both timestamp AND content hash.** Rejected. Two sources of truth for "when was this generated" invite drift between them. The hash subsumes the timestamp's utility (freshness detection) and adds determinism.

## Related Docs

- [`integration-issues/manifest-v1-2-readiness-pipelineflag-number-text-prompt-optional-assets.md`](../integration-issues/manifest-v1-2-readiness-pipelineflag-number-text-prompt-optional-assets.md) — **Origin doc.** Authored during PR #219; Prevention #3 proposed the loud-fallback-in-CI gate as a future TODO. PR #220 implements that proposal.
- [`integration-issues/manifest-prebuild-generator-schema-drift-strips-fields.md`](../integration-issues/manifest-prebuild-generator-schema-drift-strips-fields.md) — Earlier instance of the same silent-failure class (PR #206). Prevention #3 there proposed distinguishing HTTP 401/403 from missing-token; this pattern generalises that to a CI env-var gate that catches all failure modes.
- [`integration-issues/schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md`](../integration-issues/schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md) — Origin of the throw-vs-warn validator discipline and the `_exhaustive: never` exhaustiveness pattern. Example 3 (discriminated-union forward-compat) directly extends this work.
- [`integration-issues/video-command-builder-dynamic-pipeline-flags-from-manifest.md`](../integration-issues/video-command-builder-dynamic-pipeline-flags-from-manifest.md) — Origin of the `PipelineFlag` discriminated union that PR #219 extended with `PipelineFlagNumber`.
- [`integration-issues/video-template-handbook-build-time-github-fetch.md`](../integration-issues/video-template-handbook-build-time-github-fetch.md) — Documents the adjacent `fetchDoc()` helper in the same script. Now also gated by the same `isCI` check (per Example 1's "declare once, share everywhere" decision).
- [`integration-issues/template-manifest-sync-consolidation-prebuild-pipeline.md`](../integration-issues/template-manifest-sync-consolidation-prebuild-pipeline.md) — Foundational architecture doc for the manifest-driven pipeline. Its "GitHub token expiry" gotcha framed silent fallback as "no outage, just stale data" — a framing this learning revisits.
