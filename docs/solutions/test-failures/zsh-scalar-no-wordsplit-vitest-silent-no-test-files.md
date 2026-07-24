---
title: "vitest run $VAR silently runs zero tests under zsh — unquoted scalars are not word-split, and a trailing echo/tail masks the exit as green"
date: 2026-07-23
category: test-failures
module: test infrastructure (vitest invocation under zsh via the Bash tool)
problem_type: test_failure
component: testing_framework
symptoms:
  - "`npx vitest run $TESTFILES` prints `No test files found, exiting with code 1` even though every path in $TESTFILES exists on disk"
  - "The run reads as GREEN because the surrounding command reports exit 0 — it ends with echo/tail, not with vitest"
  - "The exact same paths run fine when passed as quoted literals, via zsh `${=VAR}`, or via an array `\"${FILES[@]}\"`"
root_cause: wrong_api
resolution_type: workflow_improvement
severity: high
related_components: [development_workflow]
tags: [zsh, word-splitting, vitest, test-runner, false-green, exit-code-masking, shell]
---

# vitest run $VAR silently runs zero tests under zsh — unquoted scalars are not word-split

## Problem

Building a space-separated list of test paths into a scalar variable and passing it unquoted to vitest — `npx vitest run $TESTFILES` — runs **zero** tests and prints `No test files found, exiting with code 1`, even though every path exists. Worse, when the command ends with an `echo`/`tail` (or pipes vitest through `tail`), the reported shell exit is `0`, so the zero-tests run looks like a **green pass**. During a PR review this nearly let an unrun test suite be read as "tests pass."

## Symptoms

- `npx vitest run $TESTFILES` → `No test files found, exiting with code 1`, with vitest echoing the whole list back on one `filter:` line.
- The wrapping Bash-tool command reports **exit 0** (a false green), because its last stage was `echo`/`tail`, not vitest.
- Passing the *same* paths quoted, or via `${=VAR}`, or via a real array, runs them normally.

## What Didn't Work

**The first hypothesis — "the `[workspaceId]` dynamic-route brackets are being read as glob character classes" — was wrong.** It's a tempting guess in this repo (App Router paths are full of `[workspaceId]`, `[conversationId]`, `[id]`), but a direct repro disproves it: a **quoted** bracketed path matches fine.

```zsh
# quoted single bracketed path → MATCHES
npx vitest run "src/app/api/w/[workspaceId]/video/[id]/reorder/route.test.ts"
#  Test Files  1 passed (1)
```

Chasing the brackets would have been a dead end. The brackets are incidental; the cause is the shell.

## Solution

The Claude Code **Bash tool runs `/bin/zsh`** on this machine (session env: `Shell: zsh`, `ZSH_VERSION=5.9`). **zsh does not word-split unquoted scalar parameters** (`SH_WORD_SPLIT` is off by default — the opposite of bash/POSIX sh). So `$TESTFILES` (a single string `"a.test.ts b.test.ts …"`) expands to **one** argument containing spaces, and vitest treats that whole blob as a single filter that matches no file → `No test files found`.

Grounded repro (this repo, zsh 5.9):

```zsh
P1=$(find src/app -path '*\[*\]*' -name '*.test.ts' | head -1)
P2=$(find src/app -path '*\[*\]*' -name '*.test.ts' | sed -n '2p')
TESTFILES="$P1 $P2"

npx vitest run $TESTFILES        # ← BROKEN: No test files found, exiting with code 1
npx vitest run ${=TESTFILES}     # ← FIX (zsh forced word-split): Test Files 2 passed (2)
FILES=("$P1" "$P2")
npx vitest run "${FILES[@]}"     # ← FIX (array, portable):        Test Files 2 passed (2)
```

Use any of these instead of `cmd $scalar_list`:

- **Build an array, expand quoted:** `FILES=(...); npx vitest run "${FILES[@]}"` — portable across bash and zsh, the recommended default.
- **zsh forced split:** `npx vitest run ${=TESTFILES}` — terse but zsh-only.
- **Pipe through xargs:** `printf '%s\n' $paths | xargs npx vitest run` — splits on newlines regardless of shell.
- **Or just run the whole suite** (`npx vitest run`) — the config globs enumerate files directly and never hit this.

And read vitest's **own** result, not a piped tail: check the `Test Files N passed` summary line, or capture `$?` immediately after vitest (before any `echo`/`tail`), or set `set -o pipefail` when piping.

## Why This Works

Two independent traps compound into a silent false-green:

1. **zsh scalar word-splitting is OFF by default.** In bash, `cmd $var` where `var="a b c"` passes three args; in zsh it passes **one**. A list joined with `tr '\n' ' '` into a scalar therefore reaches vitest as a single space-containing filter. An array (`"${arr[@]}"`) or `${=var}` restores per-element arguments.
2. **The exit code you see is the last command's, not vitest's.** `vitest … > log 2>&1; echo done; tail log` reports `tail`'s exit (0). vitest's `1` is swallowed. Nothing surfaces the "0 tests ran" fact unless you look at vitest's own summary.

Each alone is survivable; together they turn "I ran the targeted tests and they passed" into "I ran nothing and believed it passed" — which is why the severity is high in a verify-before-merge workflow.

## Prevention

- **Never pass a scalar path-list unquoted** to any tool in a zsh Bash-tool command. Use an array with `"${arr[@]}"`, or `xargs`, or run the full suite. This applies to any `cmd $list` (eslint, tsc, prettier), not just vitest.
- **Verify by vitest's summary, not the wrapper's exit.** Grep the run output for `Test Files \d+ passed` / `Tests \d+ passed`. A run that "passed" with **0** files is a failure, not a pass.
- **`No test files found` is never a success** — treat vitest's exit `1` here as a hard stop, and confirm the filter actually resolved files.
- CLAUDE.md's single-file guidance (`npx vitest run path/to/file.test.ts`) is correct for **one quoted literal** path; the trap is specifically a multi-path **scalar** expanded unquoted.

## Related Issues

- [worktree-node-modules-symlink-dual-react-instance.md](worktree-node-modules-symlink-dual-react-instance.md) — another vitest-under-a-worktree infrastructure gotcha (dual React instances). Same `component: testing_framework`, different root cause.
- CLAUDE.md → Quick Start: `npm run test:run` and the `npx vitest run path/to/file.test.ts` single-file convention.
