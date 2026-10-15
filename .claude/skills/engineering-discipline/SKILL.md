---
name: engineering-discipline
description: >-
  Team-wide engineering discipline for AI-assisted development. Enforces
  reuse-first coding, anti-slop habits, concise research output, parallel
  investigation before implementation, and proactive skill routing. Use on
  every coding, research, planning, or review task — especially before writing
  new files or adding dependencies.
---

# Engineering Discipline

Default standard for all AI-assisted work. Repo-specific reuse paths live in that repo's `engineering-discipline.mdc` rule.

## Core principles

1. **Reuse before create** — extend existing services, hooks, lib helpers, and UI patterns.
2. **Minimal diff** — one concern per change; match surrounding style.
3. **Stability over novelty** — use the repo's current library versions; do not upgrade for freshness.
4. **Concise output** — dense, actionable; no preamble or restating the question.
5. **Plan before code** — present a short plan and wait for approval on multi-step or cross-cutting work.

## A47 repo pick (first step)

Load **`a47-ecosystem`** before creating files:

- Agency newsroom / workspace agent / social publish → **a47-newsroom-platform-andre**
- Public News site → **a47news-nextjs**
- Trigger tasks, intel agents, RSS → **a47-trigger**

Wrong repo = wasted deploys and debugging the wrong runtime.

## Reuse-first protocol

Run this **before** creating a file, function, component, or dependency.

### Step 1: Search

| Layer | What to find |
|-------|----------------|
| App routes / components | UI patterns, layouts, domain folders |
| API routes | Thin handlers that delegate to lib |
| Lib | Agent tools, AI clients, social, brand, content, supabase helpers |
| Durable agent | `src/lib/agent/durable/`, effects ledger, tool registrations |
| Migrations / RLS | Existing patterns before new SECURITY DEFINER RPCs |

**Trivial** (one-liner in a known file): inline `Grep`/`SemanticSearch` is fine.

**Everything else**: spawn parallel scouts (see Investigation swarm). Do not run broad search in the main agent when scouts are active — synthesize their handoffs only.

### Step 2: Decide

```
Similar code exists?
├─ Yes, same module     → extend it
├─ Yes, different module → extract shared helper only if 2+ call sites need it
└─ No                   → new file; state why search found nothing
```

**Do not:**
- Inline fetch/DB logic in route handlers when a lib pattern exists
- Copy-paste a function with minor tweaks — parameterize or extend
- Add a dependency the repo already covers
- Create abstractions with only one call site
- Add Trigger.dev or revive `agent-loop.ts` in newsroom
- Guess brand tokens instead of using `brand_kits.visual_identity` through the existing brand helpers

### Step 3: Justify new code

When creating something new, include one line:

> **New because:** [what was searched, why extension failed]

## Research protocol

### Library docs — use Context7

1. Read version from repo `package.json` / lockfile
2. Call `resolve-library-id` then `query-docs` (Context7)
3. Match **repo version**, not "latest"

### Output format

**Investigation findings** (per topic):

```markdown
### [Topic]
- **Finding:** one sentence
- **Evidence:** file path, doc section, or query result
- **Decision:** what to do
```

**Plans:**

```markdown
## Plan
1. [file/path] — change (why)
2. ...
**Reuse:** [existing modules extended]
**New:** [only if unavoidable, with reason]
```

**Final summaries:** 1–3 sentences unless the user asks for detail.

### Token discipline

See `token-efficiency.mdc` for output caps and when not to swarm.

## Investigation swarm

Default research pattern for non-trivial work. Spawn **parallel scouts** in a **single message**.

### When to swarm

| Task | Swarm? |
|------|--------|
| One-liner fix in a file you already know | No |
| Bug fix (any non-trivial repro) | **Yes** — min 2 scouts (repro + reuse) |
| Small change in familiar area | Optional — 1 scout if unsure of blast radius |
| New feature / multi-file change | **Yes** — min 3 scouts (reuse + deps + domain) |
| "How does X work?", architecture questions | **Yes** |
| Library/integration research | **Yes** — add library scout |
| Cross-repo | **Yes** — separate scouts per repo |

### Scout roles

| Role | Mission |
|------|---------|
| **Reuse scout** | Existing code to extend |
| **Dependency map** | Imports, consumers, blast radius |
| **Convention check** | How similar features are structured |
| **Domain scout** | Publish gates, sources, credits, brand, product domain |
| **Repo router** | Confirm newsroom vs nextjs vs a47-trigger |
| **Repro scout** | Bug — repro steps, expected vs actual |

### Scout handoff format

```markdown
## Scout: [Role]
**Status:** complete | partial | blocked

**Summary:** 1–2 sentences

**Evidence:**
- `path/to/file.ts` (L42–58) — what it shows

**Reuse:** extend `path` | none — why

**Risks / gaps:** … (or "none")
```

Target **15–25 lines** per scout. Use path citations, not large paste blocks.

### Parent synthesis

After scouts return, merge into one plan (**≤20 lines**):

```markdown
## Investigation synthesis
**Verdict:** [one sentence]

| Topic | Decision | Evidence |
|-------|----------|----------|
| Repo | newsroom / nextjs / trigger | a47-ecosystem |
| Reuse | extend X | paths |

## Plan
1. [file] — change (why)
```

Do not re-run broad search after scouts — read cited files to resolve conflicts.

## Anti-slop checklist

- [ ] No comments that restate the code
- [ ] No `as any` / `@ts-ignore` without fixing root type
- [ ] No new files when an existing module fits
- [ ] No Trigger.dev / abandoned pipeline patterns in newsroom
- [ ] Imports at top; match local naming
- [ ] Publish/source/credit safety paths unchanged unless intentional

## Proactive skill routing

| Situation | Skill / doc |
|-----------|-------------|
| Which repo? | `a47-ecosystem` |
| Agent runtime | `agent-workflow.mdc` + agent-workflow-runtime runbook |
| Library API | Context7 |
| Unfamiliar area / architecture | `codebase-council` |
| Multi-step plan before coding | `devil-review` |
| Post-implementation AI slop | `deslop-council` |
| Destructive DB ops | `accidental-data-loss-prevention` |

After large implementations, offer **deslop-council** on the diff scope.
For multi-step plans, run **devil-review** before coding.

## Pre-implementation gate

1. Correct repo confirmed (`a47-ecosystem`)
2. Reuse search complete (or justified skip)
3. Plan presented for non-trivial work
4. **devil-review** if multi-step
5. User approval received

## Completion handoff

```markdown
## Completion: [title]
**Status:** done | partial | blocked

**What changed:**
- `path/file.ts` — one line per file

**Verification:**
- [ ] [step] — pass/fail/not run
```
