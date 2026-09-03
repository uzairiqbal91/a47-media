---
title: "One imported constant dragged `undici` into the workflow bundle — three Vercel deployments failed while `tsc` and the whole test suite stayed green"
date: 2026-09-04
category: build-errors
module: src/lib/agent/tool-registrations.ts
problem_type: build_error
component: tooling
symptoms:
  - "Vercel build fails with `[workflow-node-module-error] You are attempting to use \"undici\" which depends on Node.js modules. Packages that depend on Node.js modules are not available in workflow functions.` then `Command \"npm run build\" exited with 1`"
  - "The offending edge is a single constant import (`BEAT_MAX_CHARS`, a number) five hops from the failure"
  - "`npx tsc --noEmit` is clean and the entire vitest suite (~11,000 tests) passes on the same tree — only `npm run build` reproduces it"
  - "Three consecutive deployments fail while the preview branch alias keeps answering HTTP 200, serving the last commit that actually built"
root_cause: config_error
resolution_type: code_fix
severity: high
framework_version: "workflow 4.7.0, next 16.2.6"
related_components:
  - agent_tooling
  - background_job
  - testing_framework
tags:
  - workflow-devkit
  - workflow-safe-registry
  - static-import-graph
  - node-module-error
  - undici
  - dynamic-import
  - vercel-deploy
  - guard-test
---

# One imported constant dragged `undici` into the workflow bundle — three Vercel deployments failed while `tsc` and the whole test suite stayed green

## Problem

Adding the `scan_trending` agent tool made `src/lib/agent/tool-registrations.ts` — the registry the Vercel Workflow DevKit bundles for a runtime with **no Node.js modules** — statically reach `undici`, `node:dns` and `node:crypto`, because the new tool imported a single numeric constant from a module that also imported `loadBrandIdentity`. Three consecutive Vercel deployments failed, and nobody noticed, because the preview branch alias kept serving the last commit that had actually built.

## Symptoms

The Vercel build log, verbatim:

```
[workflow-node-module-error] You are attempting to use "undici" which depends on Node.js
modules. Packages that depend on Node.js modules are not available in workflow functions.
Learn more: https://useworkflow.dev/err/node-js-module-in-workflow
Error: Command "npm run build" exited with 1
```

Three consecutive deployments on the ENG-482 branch died this way, each shipping real feature work on top of the same broken edge. The fix landed on top and shipped in **PR #794**.

The offending chain, all static edges:

```
src/lib/agent/tool-registrations.ts   import { SCAN_PLATFORMS } from '@/lib/agent/scan-trending'
  → src/lib/agent/scan-trending.ts    import { BEAT_MAX_CHARS } from '@/lib/agent/workspace-beat'
    → src/lib/agent/workspace-beat.ts import { loadBrandIdentity } from '@/lib/brand/brand-identity'  ← the edge that killed it
      → src/lib/content/client-image-branding.ts
        → src/lib/ingest/mirror-images.ts   import { createHash } from 'node:crypto'
          → src/lib/net/safe-fetch.ts       import … from 'node:dns'
          → src/lib/net/safe-fetch.ts       import { Agent } from 'undici'
```

`BEAT_MAX_CHARS` is a number — `export const BEAT_MAX_CHARS = 400` (`src/lib/agent/workspace-beat.ts:42`). The bundler does not care that only a number was wanted; the module-level edge is the unit it follows.

**The worst symptom was the absence of one.** The Vercel preview branch alias still resolved, still answered HTTP 200, and still served a working app — the first, still-good commit. The branch looked deployed. The failures surfaced only when somebody asked whether a workspace was ready to retest.

## What Didn't Work

Three local signals all said the branch was healthy:

- **`npx tsc --noEmit` — clean.** Both modules typecheck perfectly. The import is legal TypeScript; the constraint is a *bundler target* constraint, and the type system has no notion of it.
- **The full vitest suite — green.** Roughly 11,000 tests. Every one ran in a Node environment where `undici` and `node:dns` resolve fine. No test could have failed.
- **Pushing again.** Two further commits each shipped feature work on top of the broken edge and each died with the identical error, because neither touched the import.
- **Trusting the preview URL.** A 200 from the branch alias was read as "deployed". A preview alias points at the most recent **READY** deployment, not at your most recent push — three ERROR deployments in a row leave the alias exactly where it was.

`npm run build` is the only local command that reproduces this, and it had not been run once across the three pushes. This repo has hit the "green tests, red build" asymmetry before — see [next-build-typechecks-remotion-subproject](./next-build-typechecks-remotion-subproject.md), which already records that a clean `tsc --noEmit` is necessary but not sufficient.

## Solution

Split the module along the Node boundary (PR #794).

**Before** — one file, both halves:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'   // ← poisons every importer

export const BEAT_MAX_CHARS = 400
export function beatFromLensPayload(payload) { … }                        // pure
export async function loadWorkspaceBeat(workspaceId, serviceClient) { … } // Node-only
```

**After** — two files:

- `src/lib/agent/workspace-beat.ts` is now **import-free**. It holds `BEAT_MAX_CHARS` (`:42`) and `beatFromLensPayload` (`:132`), and its docblock carries the reason in the file itself: *"⚠ ── THIS MODULE MUST STAY IMPORT-FREE. DO NOT MERGE THE LOADER BACK IN. ──"* (`src/lib/agent/workspace-beat.ts:22`).
- `src/lib/agent/workspace-beat-loader.ts` holds `loadWorkspaceBeat`, imports `loadBrandIdentity`, and is imported by exactly one module: `src/lib/agent/agent-tools.ts`.

The static registry graph now stops at the pure half. The Node-only half is still reached at runtime, through the sanctioned escape hatch.

Neutering the dependency was never an option: `src/lib/net/safe-fetch.ts` needs real DNS resolution and a real HTTP agent to do its job — see [ssrf-validate-then-fetch-dns-redirect-toctou](../security-issues/ssrf-validate-then-fetch-dns-redirect-toctou.md).

## Why This Works

**A dynamic import is the escape hatch; a static one is not.** `src/workflows/agent-turn.ts` deliberately reaches every heavy module through `await import(…)`:

```ts
// src/workflows/agent-turn.ts:458
const { buildAgentSystemPrompt } = await import('@/lib/agent/workspace-context')
// src/workflows/agent-turn.ts:800
const { executeAgentTool } = await import('@/lib/agent/agent-tools')
```

Those are not stylistic. `agent-tools.ts` pulls in Supabase, brand identity, media bridges and `safe-fetch`; a static `import` of it would put all of that in the workflow bundle. The dynamic form keeps it out of the static graph the bundler walks, while the workflow can still call it at runtime on a Node-capable executor.

So the repo already had a working two-tier shape, and one file broke the tier boundary. `tool-costs.ts` states that boundary in one line — *"Pure metadata shared by the workflow-safe registry and Node-only tool executors."* (`src/lib/agent/tool-costs.ts:1`) — which is why constants live there rather than in a module that also does work.

**This is a known shape in this repo.** `src/lib/net/social-hosts.ts` explains the identical split for a different reason: `content-class.ts` is reachable from client components, so the shared home has to be import-free — it cannot be the server-only verifier. Two callers, one shared list, and the shared home must be the *least-privileged* environment either caller runs in.

The general rule: **when a value is shared across an environment boundary, the module holding it must be importable from the most constrained side.** Not "put it where it logically belongs" — put it where the weakest runtime can reach it, and give the privileged half its own file.

This is the same failure as [turbopack barrel re-exports leaking `node:fs` into client chunks](./turbopack-barrel-reexports-leak-node-fs-into-client-chunks-2026-05-12.md), one bundler over. That doc states the rule as "never put server-side-effect modules into a barrel that *client* code can reach"; this incident shows the restricted consumer can equally be a workflow bundle, and the at-risk area can equally be `src/lib/agent/*`. **A shared module is only as bundle-safe as its least-safe transitive import, whichever restricted consumer reaches it.**

## Prevention

`src/lib/agent/__tests__/workflow-safe-registry.test.ts` walks the static import graph from `tool-registrations.ts` and fails on any edge reaching a Node builtin, printing the exact chain to cut. It was verified red against the real regression before being kept — a sequencing claim from the session that wrote it, not something the tree can show, since the guard and the fix landed in one commit.

```ts
const via = new Map([[ENTRY, [path.relative(SRC, ENTRY)]]])   // file → the chain that reached it

while (queue.length) {
  const file = queue.shift()!
  if (seen.has(file)) continue
  seen.add(file)

  const source = fs.readFileSync(file, 'utf8')
  const chain = via.get(file) ?? []

  for (const specifier of staticImports(source)) {
    if (FORBIDDEN.some((re) => re.test(specifier))) {
      violations.push(`${[...chain].join('\n    → ')}\n    → imports "${specifier}"`)
      continue
    }
    const resolved = resolveSpecifier(specifier, file)
    if (!resolved || seen.has(resolved)) continue
    via.set(resolved, [...chain, path.relative(SRC, resolved)])   // carry the chain forward
    queue.push(resolved)
  }
}
```

Carrying `via` forward is what makes a failure actionable: the message names the whole path rather than just the terminal module, so the reader knows which edge to cut.

**⚠ The guard shipped with two holes of its own. Both were found in PR #794's own code review, and they are the reusable part of this writeup — a guard is code, and an unreviewed guard passes vacuously.**

**Hole 1 — it ignored re-export edges.** `export * from './x'` and `export { y } from './x'` are static value edges the bundler follows exactly like an import. The first version only matched `import … from`, so a Node-reaching module behind a barrel re-export would have passed the guard and failed the build identically — the very shape of the sibling Turbopack incident. Fixed with a third pass, skipping `export type { … } from` like its import twin.

**Hole 2 — found only by writing a test for the parser itself.** A side-effect `import 'x'` has no `from` clause. With the clause pattern written as `[\s\S]*?`, the import regex ran past it to the *next* statement's `from` and attributed that specifier to the wrong line — mis-mapping edges in a graph whose whole value is naming the right edge. Fixed by constraining the clause to `[^'"]*?` so it cannot cross a quote, and pinned by a parser test asserting all three edge kinds are seen and the two `type` forms are not.

The lesson generalises past regexes: **a walk that cannot see an edge reports zero violations for free.** The test therefore also asserts that it actually traverses, rather than passing on an empty set. That requirement is this repo's standing rule for structural guards — see [structural test guards that match the import, not the call](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md).

**The forbidden list was widened past the one package that failed.** The first version listed only `undici` plus the obvious builtins; review added `node-fetch`, `pg`, `sharp`, `ioredis`, `nodemailer`, `puppeteer`, `tls`, `os`, `child_process`, `worker_threads`, `stream` and `zlib`, with the reasoning written into the docblock: *"A bare specifier NOT listed here is invisible to this walk, so the list is deliberately wider than 'what has failed so far'."* A denylist that only names past failures catches exactly the bug you already fixed.

**Habits this leaves behind:**

1. **Run `npm run build` before believing a branch is deployable.** A clean `tsc --noEmit` and a green suite tell you nothing about the workflow bundler's constraints. There is no cheaper reproduction.
2. **A preview alias answering 200 proves nothing about your latest push.** Verify the deployment's `githubCommitSha` against `git log` before calling a branch ready to test.
3. **Never import from a module in a more privileged environment just to get a constant.** If you need a number from a Node-only module, the number is in the wrong file — move it to a pure one rather than reaching across the boundary.
4. **When you add a guard, review the guard.** Both holes here were in the detector, not the fix, and neither would have announced itself — a guard with a blind spot is worse than none, because it buys false confidence.

## Related Issues

- [Turbopack barrel re-exports leak `node:fs` into client chunks](./turbopack-barrel-reexports-leak-node-fs-into-client-chunks-2026-05-12.md) — the same failure at a different bundle boundary; its Prevention is scoped to client code and this incident widens it.
- [next dev passes but Vercel next build fails](./next-build-typechecks-remotion-subproject.md) — the repo's earlier record of green tests coexisting with a red build.
- [A raw function cannot cross the durable workflow step boundary](../integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md) — the mirror image on verification: there `npm run build` was clean and production still died, so "the build is the gate" is scoped to this class of failure, not general sufficiency.
- [A tool schema that passes ajv can still take chat down](../integration-issues/tool-schema-passes-ajv-and-still-takes-chat-down.md) — precedent that one bad entry in `tool-registrations.ts` fails the whole registry, closed the same way with a dedicated guard test.
- [Structural test guards that match the import, not the call](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md) — the standing requirement that a structural guard be negative-controlled and bind to the real edge.
- [A module-absence probe needs a runtime specifier and a control](../conventions/a-module-absence-probe-needs-a-runtime-specifier-and-a-control.md) — the Vitest/Vite mechanics for tests that reason about module presence.
