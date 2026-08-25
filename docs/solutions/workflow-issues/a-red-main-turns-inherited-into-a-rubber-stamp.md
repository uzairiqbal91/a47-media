---
title: "A red main turns \"inherited failure\" into a rubber stamp"
date: "2026-08-03"
category: "workflow-issues"
module: ".github/workflows, __tests__/integration, src/lib/agent/tool-output-contracts.ts, scripts/lint/check-rpc-trycatch.mjs"
problem_type: "workflow_issue"
component: "testing_framework"
severity: "high"
applies_when:
  - "a PR's CI checks are red and you are about to argue the failures are pre-existing"
  - "main itself is red, so every PR inherits the same reds"
  - "adding a path filter to a CI workflow, or relying on one that already exists"
  - "merging a long-lived branch that absorbed several `Merge origin/main` commits"
  - "two branches change the producer and the validator of the same payload"
  - "one branch carries two stacked units, and each was verified with its own focused test selection"
symptoms:
  - "Every PR shows the same red checks, and each PR's author verifies they are 'identical to main' and merges"
  - "A test has been red so long that nobody remembers what it was guarding"
  - "A guard test's prompt-half assertions pass while its data-half assertions fail, so the failure looks cosmetic"
  - "A PR adds an agent tool and no workflow runs the test that guards the tool contract"
  - "git merges two branches cleanly and the merged behavior is broken"
tags:
  - ci
  - pre-existing-failures
  - path-filter
  - semantic-merge-conflict
  - test-rot
  - rubber-stamp
related_components:
  - documentation
  - service_object
---

# A red main turns "inherited failure" into a rubber stamp

**Context:** 2026-08-02, reviewing PR #489 (ENG-171). `main` was red on three of its four
GitHub Actions workflows (`unit`, `static-guards`, `integration`; only `migrations-fresh-replay`
green). I proved rigorously that #489 introduced none of it — and merged. That proof was
correct and the conclusion was still incomplete, because *nobody was proving the other half*:
that the inherited reds were safe to keep inheriting. One of them was a live user-facing bug.

## The number that makes the point

Thirteen failing assertions across `main`. When finally diagnosed:

| Cluster | Count | What it actually was |
|---|---|---|
| `graphic-queued-honesty.test.ts` | 2 | **Live production bug** — the agent tells operators a QUEUED graphic was *created* |
| `agent-workflow-production.test.ts` | 2 | **Real defect** — an RLS staff-read arm that has never worked |
| `src/app/api/internal/agent-effects/__tests__/route.test.ts` | 3 | Stale, but hiding a real observability regression |
| `agent-tool-parity.test.ts` | 2 | Stale hand-written literals (asserts 17 tools; there are 20) |
| `agent-runtime-security.test.ts` | 1 | Stale name-uniqueness assumption (3 legitimate overloads) |
| `agent-effect-ledger.test.ts` | 1 | Stale — asserts a rule ENG-193 deliberately removed |
| `tool-registry.test.ts` | 1 | Stale example missing ENG-186's `decisionId` |
| `rpc-trycatch-guard` | 1 | **False positive** in the guard itself |

So: **4 of 13 were real problems**, 8 were stale, 1 was a bad guard. The ratio is the trap. A
majority of stale reds trains everyone to treat the whole set as noise — and the real ones ride
in on that reputation. ENG-218's own writeup had already said it plainly: *"red tests on `main`
are being carried forward across commits. That is the mechanism by which this class of bug
survives."*

## The one that mattered

`graphic-queued-honesty.test.ts` was red for 7 days. `executeGenerateFullPipeline` sets the
honesty markers (`agent-tools.ts`, `queued: true / queuedWork / status / note`) whenever a
graphic is still rendering; `buildAgentSystemPrompt` emits a GRAPHICS HONESTY rule telling the
model to key off `queued: true`. In between, `tool-output-contracts.ts` declares six fields and
Zod's default object parse **strips everything else**. The prompt half was live; the data half
never arrived. So the agent reported a still-rendering graphic as created — exactly what
ENG-179 U5 exists to prevent.

**Why it read as cosmetic:** the file's *other four* tests pass, including both prompt
assertions. A guard whose failing half is the data and whose passing half is the prose looks
like a text nit. Tracked as ENG-217; fixed in PR #487.

## Three mechanisms that produced this

### 1. A semantic merge conflict — git merged cleanly, the behavior broke

The stripping layer arrived in `0488ee51` (2026-07-23). ENG-179's honesty markers arrived in
`ae5cf7df` (2026-07-26), on a branch where that layer did not exist. They met on `main` at merge
`ac19e649` (2026-07-27). **Disjoint files, zero textual conflict, broken result.**

> When one branch changes a *producer* and another changes the *validator* of the same payload,
> a clean merge is not evidence of compatibility. Grep for the field names across the merge
> result, or let the guard test be the thing that tells you — which only works if the guard test
> is green to begin with.

### 2. A path filter that turned a gate into a silent skip

`.github/workflows/integration.yml` filters on `supabase/**`, `__tests__/integration/**` and
config files — deliberately **not** `src/**`. Its own header explains why, and states the
reversal condition verbatim:

> *"It imports nothing from `src/` … If this suite ever grows an import from `src/`, add
> `src/**` here in the same commit."*

At the time of writing that invariant was violated by two files — `agent-tool-parity.test.ts` and
`agent-workflow-e2e.test.ts` both import modules under `src/` (via the repo's path alias). And
`vitest.config.ts` excludes
`__tests__/integration/**` from the unit suite. Net effect:

**A PR that adds an agent tool runs no workflow that executes the test guarding the tool
contract.** All three new tools landed green. The header's own warning — *"a filter that is too
narrow turns a gate into a silent skip"* — materialised as written.

> **Closed since (ENG-222, `c18c53e6`).** Both files were moved out of `__tests__/integration/`
> into `__tests__/agent/`, which `unit.yml`'s `__tests__/**` filter covers and `vitest.config.ts`
> no longer excludes, so a tool-registry PR is gated again. `.github/workflows/integration.yml`
> now records that second remedy in its own header. The *mechanism* — a path filter narrower than
> the code it gates is a silent skip — is the durable part; this instance is fixed.

### 3. A long-lived branch whose tests and code drifted apart internally

Four of the six integration divergences trace to **one PR (#439)**, a five-day branch that
absorbed four `Merge origin/main` commits. The stranded assertions were written by the same
author on the same branch, days before that branch's *own later commits* invalidated them. It is
not six independent rots; it is one branch that went stale against itself and merged as a unit —
and, because of mechanism 2, was never executed as a unit until it hit `main`.

Two aggravating details from the same branch:

- **An evil merge.** `20260724230000_agent_turn_attachments.sql` is absent from *both* parents of
  `ceb1584b` and present in the merge. `git log --diff-filter=A` finds nothing for it. Two new
  `create_agent_turn` overloads — the exact change that invalidated
  `expect(rows, 'create_agent_turn exists once').toHaveLength(1)` — arrived **with no standalone
  reviewable diff**. A follow-up commit later had to patch a missing `anon` revoke in that same
  SQL, which is evidence the merge-authored SQL was never reviewed as SQL.
- **A contract change labelled `refactor`.** `d1275ceb` *"refactor(agent): split tool registry
  contracts"* took `EXPECTED_AGENT_TOOLS` from 17 to 20 while splitting a file. The stale
  17-assertion and the bump that invalidated it landed in the **same PR**.

## What to do instead

**Proving a failure is inherited is necessary, not sufficient.** It answers *"did I cause this?"*
It does not answer *"is this safe?"* Both need an owner, and on a red main the second question
has none by default.

1. **Compare failing test NAMES, not counts, and run uncontended.** Several suites here are
   `waitFor`-heavy and flake under CPU contention: two runs of *identical* code gave 8 vs 12
   failures. Extract names from CI with
   `gh run view <id> --log-failed`, strip ANSI, regex `×\s+(.+?)\s+\d+ms$`, and `diff` the sets.
2. **When you inherit a red, look up whether it is already tracked.** Both ENG-217 and ENG-218
   existed, with fixes open as PRs #486/#487, throughout the #489 review. Checking costs one
   Linear query and would have surfaced a live bug.
3. **Never let "environmental" become a standing category.** This repo previously had a genuine
   GitHub Actions billing block, and the correct-at-the-time rule was *"red Actions = environmental,
   merge past it."* When billing was restored the jobs began running for 9–10 minutes and failing
   on real assertions — and the old rule, still in circulation, was precisely the reasoning that
   would wave those through. **Re-derive the discriminator every time:** `steps=0` + "log not
   found" is environmental; `steps>0` + assertion text is real.
4. **A guard that has been red longer than a sprint is not a guard.** Either fix it, delete it, or
   file it. Carrying it forward is choosing the third option without writing it down.
5. **Rules 1–4 all start after a red exists — also ask whether your own branch can make one nobody
   will run.** The `EXPECTED_AGENT_TOOLS` 17→20 detail above is filed here as a property of a
   long-lived branch, and it is not: it recurred on a *short* branch off a *green* main in PR #565,
   where two stacked units each ran a focused selection that excluded the other's assertions. When
   a branch carries more than one unit, run `npx vitest run` with no path filter on the merged tip
   before merging, and read "N focused tests passed" as a claim about a subset. Canonical writeup:
   [`../test-failures/focused-runs-miss-a-count-assertion-a-stacked-unit-grew.md`](../test-failures/focused-runs-miss-a-count-assertion-a-stacked-unit-grew.md).

## Related

- `docs/solutions/workflow-issues/adversarially-re-review-the-fixes-not-just-the-original-diff.md`
  — the same failure of attention, one scope smaller.
- `docs/solutions/best-practices/structural-test-guards-that-match-the-import-not-the-call.md`
  — vacuous guards; a red guard is the limiting case of a vacuous one.
- ENG-217 (live queued-graphic bug, PR #487), ENG-218 (effect-settlement contracts, PR #486).
