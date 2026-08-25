---
title: "Turbopack barrel re-exports leak `node:fs` into client chunks — ContentWizard chunk codegen fails on Next.js 16.2.6"
date: 2026-05-12
category: build-errors
module: src/lib/ai/index.ts
problem_type: build_error
component: tooling
symptoms:
  - "Vercel Turbopack build fails at chunk codegen with `Error: Turbopack build failed with 1 errors: ./src/components/wizard/ContentWizard.tsx — Code generation for chunk item errored`"
  - "Caused-by message reads `the chunking context (unknown) does not support external modules (request: node:fs)`"
  - "Import trace points at `./src/components/wizard/ContentWizard.tsx` → `./src/app/dashboard/create/page.tsx` even though ContentWizard itself never imports `node:fs`"
  - "Failure is deterministic and reproduces locally on `npm run build` (Turbopack default) — does not reproduce on `next dev --webpack`"
  - "Build dies in ~15 s after starting `Creating an optimized production build...`; the prebuild stage passes cleanly"
root_cause: config_error
resolution_type: code_fix
severity: high
related_components:
  - service_object
  - frontend_stimulus
tags:
  - turbopack
  - nextjs-16
  - barrel
  - node-fs
  - server-component
  - chunking
  - vercel-deploy
---

# Turbopack barrel re-exports leak `node:fs` into client chunks — ContentWizard chunk codegen fails on Next.js 16.2.6

## Problem
After the prebuild fix in commit `385a4a8` let the build advance past `npm run prebuild`, Vercel's next deploy attempt failed in Turbopack's chunk-codegen phase with `the chunking context (unknown) does not support external modules (request: node:fs)`, pointing at `src/components/wizard/ContentWizard.tsx`. The actual offender was three levels removed: PR #222 added two prompt loaders (`src/lib/ai/master-lens-prompt-loader.ts`, `src/lib/ai/config-seeder-prompt-loader.ts`) that do `import fs from 'node:fs'` at module top, and `src/lib/ai/index.ts` (the AI barrel imported by client components) re-exported them. Webpack tolerated this via `serverExternalPackages` in `next.config.js`; Next.js 16.2.6 + Turbopack does not — Turbopack chunks the entire barrel module into client bundles whenever any client component reads a single export from it, dragging `node:fs` along and failing codegen.

## Symptoms
- Vercel build log error block:
  ```
  > Build error occurred
  Error: Turbopack build failed with 1 errors:
  ./src/components/wizard/ContentWizard.tsx
  Code generation for chunk item errored
  An error occurred while generating the chunk item
    [project]/src/components/wizard/ContentWizard.tsx [app-client] (ecmascript)
  Caused by:
  - the chunking context (unknown) does not support external modules (request: node:fs)
  Import trace:
    Server Component:
      ./src/components/wizard/ContentWizard.tsx
      ./src/app/dashboard/create/page.tsx
  ```
- `grep -rn "from ['\"]node:" src/lib/ai/` returned the two PR #222 loaders and nothing else — the leak is narrow.
- `grep -rln "MASTER_LENS_SYNTHESIS_PROMPT\|CONFIG_SEEDER_PROMPT" src/` confirmed only 2 consumers, both in `src/lib/clients/` (server-only API-route business logic).
- Reproduces locally on `NODE_OPTIONS='--max-old-space-size=8192' npm run build` (which defaults to Turbopack in Next 16). Webpack-mode `next dev --webpack` runs the same code without complaint — masking the issue during local development.

## What Didn't Work
- **Looking at ContentWizard.tsx for a stray `node:fs` import.** The Turbopack error names ContentWizard, but the file's import block is purely React + animations + Step1–6 sub-components. Direct grep for `node:fs`/`node:path`/`fs/promises` in `src/components/wizard/` and `src/lib/wizard/` returned zero hits. The offending import is two-to-four hops deep in the dep graph.
- **Suspecting the Next 16.2.4 → 16.2.6 Dependabot bump.** The Dependabot Next bump landed in the same broken window as PR #222, so the regression looked like a possible Turbopack chunker change between patch versions. It wasn't — the same Turbopack-stricter-than-Webpack behavior applies on 16.2.4. The prior successful build (commit `74ce3777`, May 8) just happened to land *before* PR #222 introduced the two server-only modules into the AI barrel.
- **Assuming `serverExternalPackages: ['jszip', 'mammoth', '@volcengine/tos-sdk']` in `next.config.js` would cover this.** It doesn't — that option marks specific npm packages as server-external to the bundler; it does nothing for *project-local* modules that import Node built-ins. Adding `'node:fs'` to the list is also not the right fix (it's not a package).

## Solution
Remove the two prompt loaders from the AI barrel; have the (server-only) consumers import them directly. The loader files stay where they are — the issue was barrel hygiene, not loader placement.

**Before** (`src/lib/ai/index.ts`):
```ts
// Master Lens synthesis prompt (loaded from docs/master-lens-sysprompt.md)
export { MASTER_LENS_SYNTHESIS_PROMPT } from './master-lens-prompt-loader'

// Config Seeder prompt (loaded from docs/config_seeder_prompt.md + runtime OUTPUT_OVERRIDE)
export { CONFIG_SEEDER_PROMPT } from './config-seeder-prompt-loader'
```

**After**:
```ts
// NOTE: MASTER_LENS_SYNTHESIS_PROMPT and CONFIG_SEEDER_PROMPT are intentionally
// NOT re-exported here. Both loaders read from disk at module-evaluation time
// (`import fs from 'node:fs'`), and re-exporting them caused Turbopack to drag
// `node:fs` into client chunks via this barrel (e.g. ContentWizard pulled it
// transitively and failed chunk codegen in Next 16.2.6). Import directly from
// the server-only loader paths instead:
//   import { MASTER_LENS_SYNTHESIS_PROMPT } from '@/lib/ai/master-lens-prompt-loader'
//   import { CONFIG_SEEDER_PROMPT } from '@/lib/ai/config-seeder-prompt-loader'
```

**Consumer change 1** (`src/lib/clients/master-lens-generator.ts`):
```ts
// Before
import { callOpenRouter, MASTER_LENS_SYNTHESIS_PROMPT } from '@/lib/ai'
// After
import { callOpenRouter } from '@/lib/ai'
import { MASTER_LENS_SYNTHESIS_PROMPT } from '@/lib/ai/master-lens-prompt-loader'
```

**Consumer change 2** (`src/lib/clients/editorial-guideline-seeder.ts`):
```ts
// Before
import {
  callOpenRouter,
  parseAIResponse,
  CONFIG_SEEDER_PROMPT,
  wrapUserContent,
} from '@/lib/ai'
// After
import {
  callOpenRouter,
  parseAIResponse,
  wrapUserContent,
} from '@/lib/ai'
import { CONFIG_SEEDER_PROMPT } from '@/lib/ai/config-seeder-prompt-loader'
```

Verified locally with `NODE_OPTIONS='--max-old-space-size=8192' GITHUB_TOKEN=$(gh auth token) npm run build` — full route table emitted, zero chunking errors, zero `node:fs` warnings. Vercel rebuild on the resulting commit (`784c1267`) went green in 90 s.

## Why This Works
Turbopack's chunking model treats a barrel file as a single chunked module: when a client component imports *any* export from the barrel, Turbopack pulls the barrel's full module graph into the client chunk, including top-level side-effect imports of unused re-exports. Tree-shaking happens *after* chunking, not before. So `MASTER_LENS_SYNTHESIS_PROMPT`'s loader file — which `import fs from 'node:fs'` at module top — is hoisted into every client chunk that touches `@/lib/ai`, even when the client component never uses that export.

Webpack avoided this by special-casing Node built-ins under `serverExternalPackages` and by being more permissive about chunking unused re-exports. Turbopack is stricter and faster, but the speed gain comes from doing less work to disambiguate server/client boundaries — it relies on the project to be hygienic instead.

The fix doesn't restructure or relocate anything; it just removes the two server-only re-exports from a barrel that's reachable from client code. The loaders themselves are now only importable by code that names them explicitly — which is exactly what a `node:fs` import means anyway. (auto memory [claude]: the `src/lib/ai/index.ts` barrel originated from the Feb 2025 AI module refactor that consolidated prompts under `src/lib/ai/`; the loaders added in PR #222 were the first server-only side-effect modules ever placed into that barrel.)

## Prevention
- **Never put server-side-effect modules into a barrel that client code can reach.** "Server-side-effect" here means any module whose top-level imports include Node built-ins (`node:fs`, `node:path`, `node:crypto` in server contexts), file-system reads, environment-variable reads with no fallback, or DB/secret-store clients. Either route the export through a dedicated `index.server.ts` barrel, or force consumers to import the loader path directly.
- **Audit before barrel additions.** When adding a new file to `src/lib/<area>/`, grep its imports for `node:` before deciding whether to add it to the area's `index.ts`. The five-second `grep -n "from ['\"]node:" path/to/new-file.ts` check would have prevented this entire incident.
- **Use `npm run build` (Turbopack) before pushing barrel changes**, not just `next dev --webpack`. The dev command is explicitly webpack-gated in `package.json` because Turbopack OOMs on Figma/Konva deps, but `next build` (Vercel's actual entry point) defaults to Turbopack and enforces stricter chunking. A working dev server is not evidence that the production build will compile.
- **Audit other barrels** before the next major Next.js upgrade. Likely candidates with mixed server/client exports: `src/lib/supabase/*`, `src/lib/templates/index.*`, `src/lib/workspace/*`. Any barrel with a server-side-effect module is a latent failure waiting for a client component to pull it.
- **Treat `serverExternalPackages` as a Webpack-only escape hatch, not a fix.** It does nothing for Turbopack chunking of project-local modules. The fix for client-side leakage is always "stop importing it from the client side," never "configure the bundler to ignore it."

## Related Issues
- [`build-errors/next-dynamic-ssr-false-server-component.md`](next-dynamic-ssr-false-server-component.md) — sibling Next.js 16 Turbopack regression with the same root-cause family ("Turbopack enforces server/client module boundaries that Webpack tolerated"). Different symptom (`next/dynamic({ssr: false})` rejected in Server Components vs. barrel leakage of `node:fs` into client chunks), same fix shape (remove the indirection, use direct imports). (auto memory [claude]: this prior incident from 2026-02-23 is recorded in user memory as a Next.js 16 Turbopack constraint — the codebase has now hit two distinct manifestations of the same architectural shift.)
- [`integration-issues/pipelineflag-text-type-missing-validator-blocks-vercel-prebuild-2026-05-12.md`](../integration-issues/pipelineflag-text-type-missing-validator-blocks-vercel-prebuild-2026-05-12.md) — the *first* prebuild failure that the May 12 unblock-deploys session uncovered; fixing it (commit `385a4a8`) is what let the build advance to the chunking phase and expose this barrel-hygiene issue. Both originated from PR #222.
- Commit `784c1267` (fix), commit `27dc5d8a` (the PR #222 merge that introduced the two prompt loaders into the AI barrel).
- CLAUDE.md's "Next.js 16 build error" entry under `### TypeScript` was updated by this session to reflect the new gotcha.
