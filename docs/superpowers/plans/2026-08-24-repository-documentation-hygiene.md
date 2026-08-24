# Repository Documentation Hygiene Implementation Plan

> **For agentic workers:** Execute this plan inline, task-by-task, with a review checkpoint after each task. Do not dispatch writing agents into the shared checkout. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Establish a small, enforceable source-of-truth catalog for current repository documentation, repair confirmed drift, and prevent new broken links without making historical records block CI.

**Architecture:** Add one machine-readable catalog that declares which documents promise current truth and who owns them. A dependency-free Node guard validates the catalog and local Markdown links for only `canonical` and `runbook` entries; known dated folders remain historical records, while other uncatalogued documents stay explicitly unclassified until a later audit.

**Tech Stack:** Node.js 24, ECMAScript modules, Vitest 4, GitHub Actions, Markdown, JSON.

**Spec:** This is the approved bounded design from the August 24, 2026 repository-hygiene discussion; a separate design document would add the documentation churn this change is intended to reduce.

## Global Constraints

- Do not reorganize, delete, or mass-edit the existing 962 Markdown files in this PR.
- Do not add a dependency; the existing `scripts/lint/*.mjs` guards are dependency-free.
- Block only invalid catalog entries and broken local links in `canonical` and `runbook` documents.
- Report an expired `reviewBy` date as a warning in the first release; do not fail CI on age alone.
- Treat files under `docs/plans/`, `docs/brainstorms/`, `docs/analysis/`, `docs/solutions/`, `docs/reports/`, and `docs/archive/` as historical evidence, not current truth.
- Treat every other uncatalogued document as `unclassified`; agents must verify its claims against code before relying on it.
- Keep retired Story Studio, Reels/Paper Explainer, and AI Avatar material available for incident containment and safe removal, but outside normal current-doc retrieval.
- Do not modify application runtime, database, publishing, credits, authentication, or agent execution behavior.

---

### Task 1: Define the documentation contract and current-doc catalog

**Files:**
- Create: `docs/README.md`
- Create: `docs/catalog.json`

**Interfaces:**
- `docs/catalog.json` is the sole machine-readable list of documents that promise current truth.
- Each entry has exactly `path`, `lifecycle`, `owner`, `reviewBy`, and `purpose`.
- `lifecycle` is one of `canonical`, `runbook`, `decision`, `record`, or `archived`.
- Only `canonical` and `runbook` entries are blocking scan targets in this PR.

- [ ] **Step 1: Add the catalog with the current authority set**

Create `docs/catalog.json` with schema version `1` and entries for:

```json
{
  "schemaVersion": 1,
  "documents": [
    {
      "path": "AGENTS.md",
      "lifecycle": "canonical",
      "owner": "engineering",
      "reviewBy": "2026-11-24",
      "purpose": "Repository routing and agent instructions"
    },
    {
      "path": "CLAUDE.md",
      "lifecycle": "canonical",
      "owner": "engineering",
      "reviewBy": "2026-09-24",
      "purpose": "Non-inferable engineering hazards and operating constraints"
    }
  ]
}
```

Complete the same structure for `README.md`, `CONCEPTS.md`, `DESIGN.md`, `PRODUCT.md`, `docs/README.md`, `docs/ARCHITECTURE.md`, `docs/WORKSPACE-MODEL.md`, `docs/AGENT-ARCHITECTURE.md`, `docs/SOURCE-FIDELITY.md`, `docs/CONSTRAINT-ENFORCEMENT.md`, `docs/AI-VIDEOS.md`, `docs/SOCIAL-POSTING.md`, and `docs/runbooks/agent-workflow-runtime.md`. Use a 30-day review window for `CLAUDE.md` and operational runbooks, and a 90-day window for stable reference documents.

- [ ] **Step 2: Add the human-readable documentation map**

Create `docs/README.md` with:

1. The authority order: code/schema/tests, agent instructions, canonical docs, runbooks, decisions, historical records.
2. Definitions for all five lifecycle values.
3. A concise current-doc table linking every catalog entry.
4. A routing rule: known dated folders are historical evidence, cataloged documents promise current truth, and other uncatalogued documents are unclassified pending verification.
5. The update contract: behavioral changes update the affected canonical doc in the same PR.
6. The command `npm run docs:check` and its exact blocking versus warning behavior.

- [ ] **Step 3: Verify the catalog paths manually before adding automation**

Run:

```bash
node -e "const fs=require('node:fs'); const c=require('./docs/catalog.json'); for (const d of c.documents) if (!fs.existsSync(d.path)) throw new Error(d.path)"
```

Expected: exit `0` with no output.

- [ ] **Step 4: Review the diff for accidental authority expansion**

Run:

```bash
git diff -- docs/README.md docs/catalog.json
```

Expected: no feature plan, brainstorm, solution write-up, retired-product guide, or dated report is classified as current truth.

---

### Task 2: Test-drive the dependency-free documentation guard

**Files:**
- Create: `scripts/lint/check-docs-hygiene.mjs`
- Create: `scripts/lint/check-docs-hygiene.test.ts`
- Modify: `package.json`

**Interfaces:**
- Export `validateCatalog(catalog, rootDir, options?)` returning `{ errors: string[], warnings: string[], scanPaths: string[] }`, where `options.today` accepts an ISO date for deterministic tests.
- Export `findBrokenLocalLinks(markdown, sourcePath, rootDir)` returning `{ line: number, target: string }[]`.
- CLI reads `docs/catalog.json`, prints GitHub annotations when `GITHUB_ACTIONS` is set, and exits `1` only when `errors.length > 0`.

- [ ] **Step 1: Write failing catalog-validation tests**

In `scripts/lint/check-docs-hygiene.test.ts`, use `mkdtempSync()` fixtures and assert:

```ts
expect(validateCatalog(validCatalog, root).errors).toEqual([])
expect(validateCatalog(duplicatePathCatalog, root).errors).toContain(
  'docs/catalog.json: duplicate path docs/ARCHITECTURE.md',
)
expect(validateCatalog(missingOwnerCatalog, root).errors).toContain(
  'docs/ARCHITECTURE.md: owner is required',
)
expect(validateCatalog(expiredReviewCatalog, root, { today: '2026-08-24' }).warnings).toContain(
  'docs/ARCHITECTURE.md: reviewBy 2026-08-01 has expired',
)
```

Also cover an unknown lifecycle, malformed date, missing file, non-array `documents`, and duplicate normalized paths such as `docs/../docs/ARCHITECTURE.md`.

- [ ] **Step 2: Write failing local-link tests**

Cover:

```ts
expect(findBrokenLocalLinks('[ok](child.md)', source, root)).toEqual([])
expect(findBrokenLocalLinks('[bad](missing.md)', source, root)).toEqual([
  { line: 1, target: 'missing.md' },
])
```

Also prove that anchors, `https:`, `mailto:`, query strings, URL-encoded spaces, angle-bracket destinations, links containing optional titles, inline code, and fenced code blocks are handled correctly. A link is resolved relative to the Markdown file containing it, never relative to the repository root.

- [ ] **Step 3: Run the focused test and verify failure**

Run:

```bash
npx vitest run scripts/lint/check-docs-hygiene.test.ts
```

Expected: FAIL because `check-docs-hygiene.mjs` does not exist.

- [ ] **Step 4: Implement the minimal parser and validator**

Use only `node:fs`, `node:path`, and `node:url`. The implementation must:

- reject absolute paths and any catalog path that resolves outside the repository root;
- normalize paths before duplicate detection;
- require all five entry fields;
- use strict `YYYY-MM-DD` parsing rather than JavaScript's permissive date rollover;
- add only `canonical` and `runbook` paths to `scanPaths`;
- parse inline Markdown links, ignoring images and fenced code blocks;
- ignore Markdown-looking text inside inline code spans;
- strip anchors and query strings before filesystem checks;
- accept a local directory only when it exists;
- report line numbers for broken links;
- print expired review dates as warnings without changing the exit code.

Keep CLI execution behind a direct-invocation guard using `pathToFileURL(process.argv[1]).href === import.meta.url`, so importing the module in Vitest never reads the real catalog or calls `process.exit()`.

- [ ] **Step 5: Add the package command and run the test**

Add:

```json
"docs:check": "node scripts/lint/check-docs-hygiene.mjs"
```

Run:

```bash
npx vitest run scripts/lint/check-docs-hygiene.test.ts
```

Expected: PASS.

---

### Task 3: Repair confirmed current-document drift

**Files:**
- Modify: `AGENTS.md`
- Modify: `CLAUDE.md`
- Modify: `docs/AI-VIDEOS.md`
- Modify: `docs/HISTORY.md`

**Interfaces:**
- No application interface changes.
- All repaired links must resolve under the repository checkout.

- [ ] **Step 1: Run the guard and capture the expected failures**

Run:

```bash
npm run docs:check
```

Expected: FAIL for the nonexistent `.cursor/skills/a47-ecosystem/SKILL.md` target and the two incorrectly rooted links in `docs/AI-VIDEOS.md`.

- [ ] **Step 2: Repair the instruction and reference links**

Make these exact corrections:

- `AGENTS.md`: point the repo-pick link to `.claude/skills/a47-ecosystem/SKILL.md` and remove the false statement that this is merely a mirror of a present `.cursor` path.
- `docs/AI-VIDEOS.md`: change `docs/reference/...` to `reference/...` and `docs/solutions/...` to `solutions/...` because the source file already lives under `docs/`.
- `docs/HISTORY.md`: change `../plans/...` to `plans/...` because the source file already lives under `docs/`.

- [ ] **Step 3: Resolve the expired trial statement**

Replace `TRIAL RUNNING until 2026-08-23` in `CLAUDE.md` with a completed-window statement that points to `docs/opus5-trial-log.md`. The log still contains an unfilled verdict, so state only that the collection window ended with no logged entries and that its final disposition remains unrecorded; do not claim that the removed rules were confirmed unnecessary.

- [ ] **Step 4: Re-run the documentation guard**

Run:

```bash
npm run docs:check
```

Expected: PASS, with review-date warnings allowed.

---

### Task 4: Add the current-doc guard to existing static CI

**Files:**
- Modify: `.github/workflows/static-guards.yml`
- Modify: `.github/workflows/unit.yml`

**Interfaces:**
- The existing `static-guards` workflow remains dependency-free and does not run `npm ci`.
- Documentation checks run when the guard, catalog, or a tracked Markdown file changes.
- The new Vitest file runs under the existing dependency-installed unit workflow.

- [ ] **Step 1: Extend both workflow path filters symmetrically**

Add these paths to both `pull_request.paths` and `push.paths`:

```yaml
- "**/*.md"
- "docs/catalog.json"
- "scripts/lint/check-docs-hygiene.mjs"
- "scripts/lint/check-docs-hygiene.test.ts"
- "package.json"
```

Keep `.github/workflows/static-guards.yml` in both lists. The test-file entry only wakes the cheap static guard; it does not attempt to execute Vitest without installed dependencies.

- [ ] **Step 2: Add the zero-dependency guard step**

After Node setup, add:

```yaml
- name: Current documentation catalog and local links
  run: npm run docs:check
```

Do not add `npm ci`; the CLI imports Node built-ins only.

- [ ] **Step 3: Route the guard test through the existing unit workflow**

Add `scripts/lint/check-docs-hygiene.mjs` and `scripts/lint/check-docs-hygiene.test.ts` to both the `pull_request.paths` and `push.paths` lists in `.github/workflows/unit.yml`. Do not broaden the filter to every script in this PR.

- [ ] **Step 4: Run all proportional verification**

Run:

```bash
npm run docs:check
npx vitest run scripts/lint/check-docs-hygiene.test.ts
npm run lint:rpc-guard
git diff --check
```

Expected: all commands exit `0`.

- [ ] **Step 5: Inspect the final scope**

Run:

```bash
git diff --stat
git status --short
```

Expected: only the files named in this plan are changed; no application source, database file, generated artifact, or unrelated plan/progress document is included in the implementation commit.

## Deferred Follow-ups
- Classify or archive the remaining historical documents in batches after measuring retrieval value.
- Add a PR documentation-impact check based on changed paths only after the catalog has real ownership history.
- Add scheduled review reminders only after owners confirm that `reviewBy` dates are actionable.
- Consider generated route, environment-variable, and model reference pages separately; do not mix generation work into this baseline PR.
