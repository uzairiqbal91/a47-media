---
title: "`git checkout -b` branches from HEAD, not from the branch your session banner says you are on"
date: "2026-08-22"
category: "workflow-issues"
module: "git branching workflow (concurrent Claude Code sessions, one working directory); PR #650, PR #649"
problem_type: workflow_issue
component: development_workflow
severity: high
applies_when:
  - "two or more Claude Code sessions, agents, or terminals share one working directory"
  - "cutting a new branch after acting on a session-start environment snapshot rather than a live read"
  - "a merge's diffstat lists more files than the session authored"
  - "a PR body describes work that the merge commit's file list does not match"
  - "deciding whether an inherited commit left anything unmerged behind it"
  - "a session has run long enough that the start-of-session git banner predates work you did not do"
symptoms:
  - "The squash-merge diffstat reports more files than the branch's own commit touched"
  - "`git show --stat <merge>` lists files this session never opened"
  - "`git reflog` shows `checkout: moving from <another-branch> to <new-branch>` where you expected `moving from main`"
  - "A second, unrelated PR for the same content becomes redundant without anyone merging it"
  - "`gh pr view <n> --json files` returns more paths than the branch was meant to carry"
  - "`git checkout -b` printed no warning, because from git's point of view nothing was wrong"
tags:
  - "git-branching"
  - "concurrent-sessions"
  - "stale-snapshot"
  - "checkout-b"
  - "squash-merge"
  - "shared-working-directory"
  - "diffstat-audit"
  - "multi-session"
related_components:
  - "tooling"
  - "documentation"
---

# `git checkout -b` branches from HEAD, not from the branch your session banner says you are on

## Context

On 2026-08-22 a branch cut for ENG-272 was created from another concurrent session's branch tip
instead of from `main`, and the resulting PR carried that other session's commit into `main` without
anyone reviewing it under that PR's title.

The session had a fact in hand and the fact was true when it was captured. The Claude Code
session-start environment block reported:

```
Current branch: main
```

That was accurate at the moment the harness read it. What made it dangerous is what happened next:
**a parallel Claude Code session, running in the same working directory, moved `HEAD` out from under
it.** The other session did nothing wrong — it branched from `main` correctly, did its work, and
committed. But a git working directory has exactly one `HEAD`, and two sessions sharing that
directory share that `HEAD`.

The reflog is the whole story. Run `git reflog --date=iso` and the relevant window reads (all
timestamps 2026-08-22, `+0800`):

```
87cbe3b8 HEAD@{2026-08-22 06:02:21 +0800}: checkout: moving from main to main
87cbe3b8 HEAD@{2026-08-22 06:02:20 +0800}: pull --ff-only origin main: Fast-forward
78da3c94 HEAD@{2026-08-22 06:02:19 +0800}: checkout: moving from andreteow01/eng-272-… to main
e158962c HEAD@{2026-08-22 05:56:10 +0800}: commit: feat(analysis): pre-register the post-enforcement voice-fidelity measurement (ENG-272)
51e4f16f HEAD@{2026-08-22 05:56:10 +0800}: checkout: moving from docs/refresh-section-15-verdict-learnings to andreteow01/eng-272-…
51e4f16f HEAD@{2026-08-22 05:49:38 +0800}: commit: docs: capture the severity-vs-presence learning, refresh 4 stale §15 docs
78da3c94 HEAD@{2026-08-22 05:49:24 +0800}: checkout: moving from main to docs/refresh-section-15-verdict-learnings
```

Read from the bottom up, that is:

1. At `05:49:24` the parallel session left `main` (`78da3c94`) for a new branch,
   `docs/refresh-section-15-verdict-learnings`.
2. At `05:49:38` it committed `51e4f16f` — a documentation commit touching 6 files
   (`314 insertions(+), 39 deletions(-)`). `HEAD` now points at that commit.
3. At `05:56:10` this session ran
   `git checkout -b andreteow01/eng-272-voice-fidelity-has-not-been-measured-since-the-rewriter`,
   believing it was on `main`. The reflog records the truth in plain text: **"moving from
   docs/refresh-section-15-verdict-learnings"**. The new branch was created at `51e4f16f`, not at
   `78da3c94`.
4. Immediately after, `e158962c` was committed on top — 2 files, `1174 insertions(+)`.

This is not a git bug and there is nothing to file. **`git checkout -b <name>` creates the new
branch at wherever `HEAD` points right now.** It has no notion of the branch you believe you are on,
and it prints no warning, because from git's point of view nothing is wrong — you asked for a branch
at `HEAD` and you got one.

The branch was pushed and opened as PR
[#650](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/650), which squash-merged at
`2026-08-21T22:02:18Z` into the commit `87cbe3b8` on `main`. That squash carried **both** commits.
The arithmetic is exact and reproducible:

| Commit | Files | Insertions | Deletions |
|---|---|---|---|
| `51e4f16f` (the other session's, inherited) | 6 | 314 | 39 |
| `e158962c` (this session's, authored) | 2 | 1174 | 0 |
| `87cbe3b8` (the squash on `main`, PR #650) | **8** | **1488** | **39** |

Note carefully how each SHA may be cited. `87cbe3b8` is the squash commit on `main` and is safe to
name as such. `51e4f16f` and `e158962c` exist only in the reflog and in local branch history — the
squash rewrote them, and `git merge-base --is-ancestor 51e4f16f main` returns non-zero. Their
*content* is on `main`; the commit objects are not. Never write "`51e4f16f` is on `main`."

### How it was caught

Nothing alerted. The catch was an arithmetic inconsistency noticed while reading the merge result:
**the merge diffstat said 8 files changed; the commit this session authored touched 2.** Six files
were unaccounted for.

That single mismatch triggered `git show --stat 87cbe3b8`, which listed six files the session had
never written — `CONCEPTS.md`, four refreshed §15 docs, and one brand-new §15 doc — and then the
reflog check above, which proved where they came from.

### Why this instance was benign, and why that is luck

The piggybacked commit was documentation — `CONCEPTS.md` plus files under `docs/solutions/` and one
file under `scripts/` — authored by the same user, and already destined for `main` under its own PR.
`git show --name-only --format='' 87cbe3b8 | grep -c '^src/'` returns **0**, so no product code and
no product behaviour was affected. That was checked, not assumed.

Change any one of those facts and the identical mechanical slip ships unreviewed application code
into `main` under a PR title that describes something else entirely, or merges a branch its author
had deliberately not finished. The mechanism does not know or care what is riding on it.

### The precondition was created deliberately, hours earlier (session history)

This repo had the defence in active use the previous morning and then removed it.

On 2026-08-21 (09:00–11:28Z) a session working in this same checkout cut its branches as
`git worktree add -b <name> <dir> origin/main` — a named start point, in a private directory — and
ran all that day's feature work in per-ticket worktrees. That form is immune to this failure twice
over: the start point is stated rather than inherited from `HEAD`, and no parallel session can move
that worktree's `HEAD`.

That evening (19:08–19:24Z) a housekeeping session removed every worktree — `.wt-eng344`,
`.wt-eng366`, `.wt-eng371`, `.wt-pr621` — freeing ~5.5 GB and leaving only the main checkout.
`git worktree list` today returns one entry. **Every session after that point was back to one shared
checkout with a single `HEAD`**, which is exactly the condition this incident required. The incident
followed roughly two and a half hours later (`2026-08-21T21:56Z`, i.e. `05:56 +0800`).

The isolation was not a permanent property of the repo, and nothing announced that removing it had
re-armed this hazard. Cleanup that reduces disk usage can silently restore a failure mode.

### It recurred while this document was being written

Not as a hypothetical. During the validation pass on this very doc, a check that had returned
`2 files changed, 1174 deletions(-)` against `main` began returning `5 files changed, 1475
deletions(-)` — because a parallel session had committed to the shared checkout mid-run. Local
`main` had moved from `87cbe3b8` to `8301032c`, two commits on, one of them **unpushed and not
authored by this session**. `git rev-list --count origin/main..main` returned `1`.

Any `git checkout -b` run at that moment would have inherited a stranger's unpushed commit — the
same failure, one shared checkout, a few hours later, while the write-up of the first occurrence was
still open. This doc's own branch was therefore cut with `git checkout -b <name> origin/main`, which
is the only reason it did not happen twice in the same day.

## Guidance

### 1. The one-line guard, and the stronger form that removes the need for it

The minimal guard is to verify `HEAD` **immediately before** branching, not at session start:

```bash
git rev-parse --abbrev-ref HEAD    # verify, immediately before branching
```

The stronger form does not verify anything — it names the base explicitly, which makes `HEAD`
irrelevant to the outcome:

```bash
git checkout -b <new-branch> origin/main    # or: git switch -c <new-branch> origin/main
```

**The trade-off.** `git rev-parse --abbrev-ref HEAD` is a check, and every check has a window
between the observation and the action it authorises. It is a much smaller window than a
session-start banner's — microseconds instead of minutes — but in a directory another session can
touch it is not zero, and the check only helps if you actually read the output and stop when it
surprises you. It also still leaves you branching from a *local* ref whose freshness depends on your
last `pull`.

The explicit-base form has no window at all, because there is no observation to go stale: the
start-point is an argument, so a concurrent `HEAD` move cannot change what you get. Its cost is that
`origin/main` is only as current as your last fetch, so pair it with a fetch, and that git will set
the new branch's upstream to `origin/main` by default (verified on git 2.50.1: after
`git checkout -b feat/x origin/main`, `git rev-parse --abbrev-ref feat/x@{upstream}` returns
`origin/main`; adding `--no-track` leaves no upstream configured). That default is harmless as long
as you push with `git push -u origin <new-branch>`, which is what this repo's flow does anyway.

**Recommendation: use the explicit base.** Prefer

```bash
git fetch origin main
git checkout -b <new-branch> origin/main
```

over verify-then-branch. A guard that makes the failure *impossible* beats a guard that makes it
*detectable*, and this one costs the same number of keystrokes you were already typing. Keep
`git rev-parse --abbrev-ref HEAD` in your pocket for the moments when you genuinely mean "branch
from whatever I am on now" and want to confirm what that is.

Note that the repo's existing habit — visible all over the reflog as `git pull --ff-only origin main`
followed by `git checkout -b …` — expresses the right *intent* but keeps the `HEAD`-dependence. It
works only when nothing moves `HEAD` between the two commands, which is precisely the assumption
that failed here.

**This rule already exists in this repo, twice, both times scoped too narrowly.**
[`git-merged-branch-reuse-cherry-pick-recovery.md`](../code-review/git-merged-branch-reuse-cherry-pick-recovery.md)
line 114 says *"Sync before new work: Always `git fetch upstream && git checkout -b new-branch
upstream/main` before starting"* — but justifies it purely as divergence avoidance, never as the
structural defence against a wrong `HEAD`.
[`deduct-first-deadline-composition-and-refund-idempotency.md`](../best-practices/deduct-first-deadline-composition-and-refund-idempotency.md)
line 97 says *"Always `git rev-parse --abbrev-ref HEAD`"* — but scopes it to worktree detach, to the
read side only, and buries it in a credits-and-refunds document where nobody grepping for git will
find it. The rules were right and the reasons were incomplete, which is why neither prevented this.

### 2. The detection signal, generalized

**After any merge you initiate, compare the merge's diffstat against the number of files you
authored. A mismatch means the branch carried commits you did not write.**

```bash
git show --stat <merge-sha>     # what actually landed
# compare its file count against the commits you authored on that branch
```

This is the check that caught the incident, and it generalises past this one cause. It fires on a
branch cut from the wrong base, on an unintended merge commit pulled in during a rebase, on a
force-push that resurrected someone else's work, and on a stray `git add -A` that swept in a
concurrent agent's edit. It costs one command and one subtraction, it needs no tooling, and it works
after the fact when nothing prevented the problem up front. Make it the last step of shipping, not
an investigation you launch only once something already looks wrong.

The same signal is available before you ever look at git:
`gh pr view <n> --json files` returns 8 paths for PR #650 against the 2 the PR body describes.

A sibling failure in this repo produced almost the same tell. The write-up at
[`git-add-a-commits-another-agents-in-flight-worktree-mutation.md`](git-add-a-commits-another-agents-in-flight-worktree-mutation.md)
lists among its symptoms *"A commit's --stat lists a file its subject and body never mention"* — a
different mechanism (the index, swept by `git add -A`, during a multi-agent review) reaching the
identical surface signal. When two unrelated causes share a symptom, the symptom is worth checking
routinely.

**One caution on how far `--stat` can be trusted.** It answers "did more arrive than I wrote", not
"is this the same change". A branch cut from a different base produces a patch that matches at stat
level while differing in blob hashes and hunk offsets — a session on 2026-08-21 (19:15Z) used a
`--stat` comparison to call a branch redundant and had to correct itself after diffing content
(session history; also captured in memory as `stat-parity-is-not-patch-parity`). Use `--stat` for
the count, content lines for equivalence.

### 3. The recovery procedure

This is what was actually run, in order, and it is reusable as-is:

```bash
# 1. What actually landed? Check specifically for product-code paths.
git show --stat <merge-sha>
git show --name-only --format='' <merge-sha> | grep '^src/'   # must be empty, or escalate

# 2. What was the real branch parent?
git reflog --date=iso        # look for "checkout: moving from <X> to <your-branch>"

# 3. Does the piggybacked branch still have anything unmerged?
git diff --stat main origin/<other-branch>

# 4. Close the now-redundant PR with an explanation.
gh pr close <n> --comment "..."
```

Step 1 is the blast-radius question, and `src/**` is the line that decides whether this is an
annoyance or an incident. Here the grep returned nothing and the landed paths were `CONCEPTS.md`,
`docs/**`, and `scripts/**` only.

Step 3 is the one people skip, and it is what converts "probably fine" into a fact. Running
`git diff --stat 87cbe3b8 origin/docs/refresh-section-15-verdict-learnings` returned only this
session's own two files (`1174 deletions(-)`, meaning present on `main` and absent from that
branch). Nothing that lived on the other branch was missing from `main` — its content had merged in
full, by proxy.

**Pin that comparison to a SHA, not to `main`.** The bareword `main` is itself a moving reference of
exactly the kind this doc is about, and in a shared checkout it moves while you are reading. Re-run
with `main` a few commits later and the same command reports 5 files and 1475 deletions — a
different answer to a question you thought you had settled. Name the commit you actually audited.

Step 4 matters because the fix is bookkeeping, not history surgery. PR
[#649](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/649) — the parallel session's own
PR for that branch — was closed at `2026-08-21T22:04:59Z` with a comment recording that its content
had merged inside #650, naming the squash commit and the diff that proved nothing was lost.
**Nothing was force-pushed, reverted, or deleted.** The content on `main` was correct and wanted; the
only defect was that it arrived under the wrong PR. Rewriting `main` to make the provenance tidier
would have created a genuine problem in order to clean up a cosmetic one. Leave a paper trail
instead.

### 4. The generalizable rule

**A session-start environment snapshot describes a point in time. In a working directory that other
sessions can touch, it is not a live fact.**

State that rule without the git specifics and it covers far more ground. Anything the harness, a
tool, or your own earlier command told you about the environment can be mutated by a concurrent
agent between the snapshot and the moment you act on it:

- the current branch, and whether `HEAD` is attached at all
- whether the working tree is clean, and what is staged in the index
- which files exist, and what is in them
- installed dependencies and lockfile state
- which dev servers or watchers are running, and on which ports
- `.env` files and other local configuration

The remedy is the same in every case, and it is the same choice as above: either re-read the fact at
the instant you depend on it, or restructure the command so it does not depend on the fact at all.
The second is always better where it is available, because it converts a race into a constant.

**On worktrees.** `git worktree` is the structural remedy for concurrent sessions — give each session
its own checkout and its own `HEAD` and this entire class disappears, along with the shared-index and
shared-working-tree variants of it. This repo has done it, in the exact form that would have
prevented this (`git worktree add -b <name> <dir> origin/main`), and then dismantled it for disk
space. But be honest about what it is: a **workspace-setup change**, made before the work starts,
that costs disk and setup and has its own sharp edges — see
[`worktree-node-modules-symlink-dual-react-instance.md`](../test-failures/worktree-node-modules-symlink-dual-react-instance.md),
which exists because a worktree's `node_modules` symlink produced dual React instances and a false
test failure. It is not the one-line guard. Adopt both — the explicit branch base protects you today,
in whatever directory you happen to be standing in.

### 5. The specific trap for AI coding agents

This doc's audience is future agents working in this repo, so name the trap directly.

The Claude Code harness opens a session with a `gitStatus` block containing `Current branch: main`,
the working-tree status, and recent commits. It is authoritative in tone, it is formatted as
established fact rather than as an observation, and it is **re-shown across a long session**, which
makes it feel continuously refreshed when it is not. It is exactly the kind of fact an agent will act
on without re-checking — there is no prompt to verify something that is already sitting in context
looking correct.

So, as a standing rule for this repo:

> Treat the session-start `gitStatus` block as a timestamped observation, never as current state.
> Before any branch, commit, or push, either re-read the state you depend on, or write the command so
> it does not depend on that state.

And treat "am I the only session in this directory?" as unknown unless you have checked. You cannot
see the other session's context, it cannot see yours, and neither of you gets a notification when the
other moves `HEAD`.

The corollary for staging is already settled practice here and is worth repeating in the same breath:
**never `git add -A` in this checkout.** A session on 2026-08-21 found `CONCEPTS.md` modified twice by
a peer session and committed by explicit pathspec each time, closing with *"I never staged it"*
(session history). That discipline is what kept a shared checkout survivable on the staging side; the
explicit branch base is its equivalent on the branching side.

## Why This Matters

The failure is silent at every step, which is what makes it worth writing down. `git checkout -b`
does not warn. The commit succeeds. The push succeeds. CI passes, because the inherited commit was
itself fine. The PR review shows a diff against the merge base, which is the *inherited* commit, so
the extra work is invisible in the PR view — a reviewer reading #650 would have seen exactly the two
files it claimed. `main` ends up with content nobody approved under that PR, and the only trace is a
diffstat that is bigger than it should be.

There is also no automated backstop in this repo that would have caught it. The four workflows under
`.github/workflows/` (`integration`, `migrations-fresh-replay`, `static-guards`, `unit`) contain no
`tsc`, no `npm run build`, and there is no `.husky/` — the first automated signal for anything landing
on `main` is the Vercel deploy, *after* the merge. A wrongly-based commit gets no pre-merge signal at
all, so the diffstat comparison in §2 is not a redundant check on top of tooling; for this class it is
the only check there is.

Here the payload was documentation by the same author, already headed for `main`, so the real cost
was one confusing PR history and a redundant PR to close. The same slip with `src/` in the payload is
an unreviewed production change landing under an unrelated title — and given this repo's gate stack
(source fidelity, constraint enforcement, the publish surfaces), an unreviewed `src/` change is not a
paperwork problem.

The cost of prevention is naming a start-point you were already thinking of. The cost of detection is
one `git show --stat` and one subtraction. Neither is a process; both are habits.

## When to Apply

- **Always, when cutting a branch.** Pass the explicit base. There is no situation where
  `git checkout -b <name> origin/main` is worse than the bare form when `main` is what you meant.
- **Always, after a merge you initiated.** Compare the merge diffstat to what you authored.
- **Especially when more than one Claude Code session, agent, or terminal shares the working
  directory** — the parallel-session case here, and the multi-agent review case in the sibling doc.
- **Whenever a PR's file list surprises you**, in either direction. Run the recovery sequence before
  theorising.
- **Before trusting any cached environment fact late in a long session** — branch, tree cleanliness,
  installed deps, running servers, env files.
- **Immediately after any cleanup that removes worktrees or otherwise re-shares a checkout.** That
  change silently re-arms this hazard for every session that follows.

## Examples

**The slip, and the two fixes:**

```bash
# ✗ What happened. HEAD had moved; the banner still said "main".
git checkout -b andreteow01/eng-272-…
# → branch created at 51e4f16f (another session's commit), silently

# ✓ Minimal guard — verify immediately before branching, and stop if it surprises you.
git rev-parse --abbrev-ref HEAD
# docs/refresh-section-15-verdict-learnings   ← would have caught it

# ✓✓ Preferred — name the base, so HEAD cannot matter.
git fetch origin main
git checkout -b andreteow01/eng-272-… origin/main
# or: git switch -c andreteow01/eng-272-… origin/main
```

**The detection, as it actually ran:**

```bash
git show --stat 87cbe3b8
#  8 files changed, 1488 insertions(+), 39 deletions(-)
#  ↑ but the commit this session authored was:
#  2 files changed, 1174 insertions(+)
#  → 6 files and 314 insertions unaccounted for. Investigate.
```

**The full recovery, with the real outputs:**

```bash
# 1. Blast radius — is any product code involved?
git show --name-only --format='' 87cbe3b8 | grep -c '^src/'
# 0        ← docs/, scripts/, CONCEPTS.md only. Not an incident.

# 2. Real parent.
git reflog --date=iso | grep 'moving from .* to andreteow01/eng-272'
# 51e4f16f … checkout: moving from docs/refresh-section-15-verdict-learnings to andreteow01/eng-272-…
#            ↑ not "from main". There is the cause, in one line.

# 3. Anything left behind on the other branch? Pin to the SHA you audited — `main` moves.
git diff --stat 87cbe3b8 origin/docs/refresh-section-15-verdict-learnings
#  2 files changed, 1174 deletions(-)
#  ↑ only THIS session's own files differ, and only because they are on main
#    and not on that branch. Nothing from that branch is missing from main.

# 4. Close the redundant PR with the evidence. Do not force-push, do not revert.
gh pr close 649 --comment "Content already merged … #650's squash (87cbe3b8) …"
```

**The rule, compressed to something you can carry:**

> The banner told you where you were. It did not promise to tell you where you are.

## Related

- [A shared worktree is mutable state during a multi-agent review — `git add -A` commits another agent's probe as if it were yours](git-add-a-commits-another-agents-in-flight-worktree-mutation.md)
  — the sibling hazard at the other end of the same shared directory: the *dirty tree* escaping into
  a commit via the index, where this doc is *committed history* escaping into `main` via the branch
  base. Both audit with `git show --stat <sha>`. Note its closing thesis calls the shared resource
  "unversioned state" — this incident extends the family to versioned state, `HEAD` and branch
  pointers, which are equally shared and equally silent.
- [A mutation probe must vouch for the tree it measured](../conventions/a-mutation-probe-must-vouch-for-the-tree-it-measured.md)
  — the third shared-tree incident (`git checkout --` overwriting another actor's uncommitted work).
  Together these establish that no git command announces when it crosses an actor boundary.
- [PR #197 rebase dropped rules and missing files](../build-errors/pr197-rebase-dropped-rules-missing-files.md)
  — the other cross-*session* (not cross-subagent) contamination case. Its multi-session safeguard is
  `git status --short | grep "^??"`, which catches another session's untracked files and cannot see
  another session's committed work arriving through the branch base.
- [Merge conflict "accept mine" silently reverted a feature](../code-review/merge-conflict-accept-mine-silent-feature-reversion.md)
  — the origin of this repo's post-merge `git diff HEAD~1 HEAD --stat` habit and the CLAUDE.md
  "Git / merge safety" rule. The detection signal above is that same instrument read at finer
  resolution: not just *what changed*, but *how many files versus how many you wrote*.
- [Git merged-branch reuse and cherry-pick recovery](../code-review/git-merged-branch-reuse-cherry-pick-recovery.md)
  — already prescribes the explicit-base form (line 114), justified only as staleness avoidance.
- [Landing a read-only fork PR to main](fork-pr-read-only-no-ff-merge-landing.md)
  — a positive example of the explicit-base form in live use
  (`git checkout -b review/pr-291 refs/review/pr-291-head`).
