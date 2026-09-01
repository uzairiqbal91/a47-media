---
title: "A shared worktree is mutable state during a multi-agent review — `git add -A` commits another agent's probe as if it were yours"
date: "2026-08-06"
category: "workflow-issues"
module: "code review process (multi-agent, shared git worktree)"
problem_type: "workflow_issue"
component: "development_workflow"
severity: "high"
applies_when:
  - "a multi-agent review dispatches several subagents against ONE checkout or worktree"
  - "a reviewer must temporarily mutate source to prove a test is non-vacuous"
  - "the orchestrator commits fixes while subagents are still running"
  - "a test goes red and the first instinct is to blame a concurrent agent"
  - "restoring a probe's edit with `git checkout -- <file>`, which also discards your own uncommitted edits"
symptoms:
  - "A commit's --stat lists a file its subject and body never mention"
  - "A guard silently reverts to a weaker form nobody deliberately wrote"
  - "Tests go red on a file the current work never touched"
  - "A `git checkout -- <file>` restore also discards your own uncommitted edits"
tags:
  - "multi-agent-review"
  - "git-worktree"
  - "mutation-testing"
  - "code-review"
  - "shared-worktree"
  - "git-add-all"
related_components:
  - "testing_framework"
  - "tooling"
---

# A shared worktree is mutable state during a multi-agent review — `git add -A` commits another agent's probe as if it were yours

## Context

The `ce-code-review` skill describes its persona subagents as read-only, in more than one place:
*"You are operationally read-only"*, and *"Persona sub-agents are **read-only** with respect to the
project"*. (Both sentences live in the compound-engineering plugin bundle, in that skill's reference
files — not in this repo, so there is nothing here to grep for.)

That contract is honoured for *durable* writes, and it is still not enough. **Proving a test is
non-vacuous requires temporarily mutating source.** A reviewer who wants to show that a regression
guard actually fails when the code is broken has to break the code, run the suite, watch it go red,
and put the file back. Between the break and the restore the working tree is wrong on disk — and
every other actor sharing that tree sees the wrong version.

During the review of PR [#529](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/529)
(merged as `c14cef65`), roughly a dozen reviewer personas plus a cross-model peer ran against a
single worktree. Concurrently, the orchestrator was committing review fixes with `git add -A`.

This is the third distinct way this repo has been bitten by the same shared tree. The other two are
written up in
[a mutation probe must vouch for the tree it measured](../conventions/a-mutation-probe-must-vouch-for-the-tree-it-measured.md),
which covers a probe reaching a **wrong verdict** — its restore step reverting the code under test,
and a background suite reading another agent's live mutation. This doc covers the case that one does
not: the mutation escaping into a **commit**.

## What happened

A testing reviewer weakened the JSON-body guard in
`src/app/api/clients/[workspaceId]/master-lens/[lensId]/writer-constraints/route.ts` to confirm the
route tests were real. The correct guard — live on `main` today at that file's `POST` handler —
reads:

```ts
const raw: unknown = await request.json().catch(() => null)
if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
  return NextResponse.json({ error: 'Body must be a JSON object' }, { status: 400 })
}
```

The probe replaced the predicate with a form that can essentially never fire:

```ts
const raw: unknown = await request.json().catch(() => null)
if (raw === undefined) {
  return NextResponse.json({ error: 'Body must be a JSON object' }, { status: 400 })
}
```

`.catch(() => null)` yields `null`, never `undefined`, so the weakened branch is unreachable for the
exact inputs it exists to reject.

While that edit was on disk, the orchestrator ran `git add -A` and committed. The resulting commit's
subject and body describe one thing only — an ops-alert fix on the onboarding page — but its
`--stat` lists two files:

```
 .../[lensId]/writer-constraints/route.ts           |  2 +-
 .../mission-control/onboard/[workspaceId]/page.tsx | 24 +++++++++++++++++++---
 2 files changed, 22 insertions(+), 4 deletions(-)
```

That one-line `2 +-` is the reviewer's probe, committed under someone else's intent. Two tests in
`__tests__/api/clients/master-lens/writer-constraints.test.ts` went red on the next full-suite run:
the unparseable-body case and the parameterized `null`-body case.

### The first diagnosis was wrong, and wrong in an instructive way

The orchestrator's first move was to blame a concurrent agent for a transient red *in its own test
run*, and to assert the tree was fine. That was contradicted the moment the failure reproduced
uncontended.

"Another agent is running" is a real cause of flake, which makes it a very comfortable place to stop
looking — it explains the observation without requiring anyone to be at fault. **Reproduce
uncontended before accepting it.**

Attribution came from a line-scoped log, not from reading the diff:

```bash
git log --oneline -L 99,102:'src/app/api/.../writer-constraints/route.ts'
```

which named the orchestrator's own commit as having changed those exact lines.

Recovery was: restore the guard, then walk every commit made during the review window with
`git show --stat <sha>`, comparing each touched file against that commit's stated intent. That audit
found exactly one contaminated file in one commit; the other commits from the same window touched
only their intended files. Note that the restore itself rode inside a larger multi-purpose commit
(six files) — which is how a fix for this class of accident normally lands, and why the audit has to
be by-file rather than by-commit-count.

**On citing this incident later:** PR #529 was squash-merged, so the individual review-round SHAs are
not reachable from `main`. Cite the PR number; `c14cef65` is the merge commit and is reachable.

## Why it is worse than the recovery suggests

The tests caught this only because that particular guard happened to be covered.

**Mutation probes, by construction, target code whose coverage is in question.** A reviewer breaks a
guard precisely because nobody is sure a test watches it. Run the same accident against a guard with
genuinely no test and there is no red — the weakened predicate lands in a commit whose message
describes something else, review of that commit reads the message and the intended hunk, and the
guard ships silently degraded.

So the failure mode selects for exactly the code least able to announce it. The visible incident is
the lucky case.

## Guidance

- **Never `git add -A` (or `git add .`) while anything else may be touching the worktree.** Stage
  explicit paths: `git add <path> <path>`. This is the whole fix for the contamination half.
  *"Anything else" is broader than this incident's subagents:* a peer top-level agent session
  sharing the same directory is invisible to you, gets no notification when you commit, and sends
  none when it does — see
  [`git checkout -b` branches from live HEAD](git-checkout-b-branches-from-live-head-not-the-session-banner.md).
  Scope the rule to the directory, not to the actors you happen to know about.
- **If reviewers must mutate, isolate them** — one worktree per mutating actor — or forbid mutation
  outright and require static analysis instead. A later round in this same session did the latter,
  instructing reviewers: *"DO NOT MUTATE THE WORKING TREE … `git status --porcelain` must be empty
  when you finish."* That instruction is cheap to add and removes the hazard at the source.
- **Audit before trusting a review-window commit**: `git show --stat <sha>` per commit, touched files
  against stated intent. To attribute a specific changed line, `git log -L <a>,<b>:<file>`.
- **Reproduce uncontended before blaming concurrency.** A red that survives an idle tree is not a
  race.

## Why This Matters

`git checkout --` is not a private operation either, and that is the same fact from the other side.
A reviewer's restore does not restore *its own* edit — it restores **the file**, discarding whatever
uncommitted work anyone else had in it. That also happened separately during this session and cost a
fix that had to be re-applied, and it is the failure
[a mutation probe must vouch for the tree it measured](../conventions/a-mutation-probe-must-vouch-for-the-tree-it-measured.md)
was written for.

Both directions are one fact: **a checkout is shared state that several actors write to
concurrently.** `git add -A` reads all of it; `git checkout --` overwrites part of it. Neither
command has any notion of which agent owns which hunk, and neither will ever tell you it crossed a
boundary.

**That fact is not limited to the *unversioned* half, which is how this doc originally stated it.**
A checkout also has exactly one `HEAD`, and `HEAD` is versioned state that any actor in the
directory can move. `git checkout -b` then creates a branch at whatever the last mover left behind —
silently, because nothing is wrong from git's point of view — and the inherited commit rides into
`main` inside your squash merge. That is
[a third command with no notion of actor ownership](git-checkout-b-branches-from-live-head-not-the-session-banner.md),
and it happened here on 2026-08-22. Read this doc's rules as covering the tree; read that one for
the refs.

Per-PR worktree isolation — one worktree per review — is coarser than per-actor isolation. The
orchestrator's own background verification jobs and its dispatched subagents all read and write the
same single tree within one review. Treat that tree as a resource under contention, or give every
mutating actor its own copy.

## Related

- [A mutation probe must vouch for the tree it measured](../conventions/a-mutation-probe-must-vouch-for-the-tree-it-measured.md)
  — the same shared tree producing a wrong *verdict* rather than a wrong *commit*; also the source of
  the "restore from a `cp`, not from git" rule.
- [A gate proven non-vacuous by mutation testing can still be vacuous](../conventions/a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md)
- [Adversarially re-review the fixes, not just the original diff](adversarially-re-review-the-fixes-not-just-the-original-diff.md)
  — the review round that caught this was reviewing its own previous fix commit.
- [Reviewing fix commits finds defects the fixer introduced](reviewing-fix-commits-finds-defects-the-fixer-introduced.md)
- [Multi-agent parallel PR review pattern](../code-review/multi-agent-parallel-pr-review-pattern.md)
  — the dispatch pattern whose scaling made a shared worktree the default.
