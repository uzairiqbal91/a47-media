---
name: deslop-council
description: >-
  Multi-agent code cleanup. Orchestrates parallel subagents to remove AI slop,
  dead code, and spaghetti across app routes, components, and APIs. Preserves
  logic and passes linters. Use when cleaning up AI-generated code, removing
  excessive comments, or simplifying codebase quality.
---

# Deslop Council

Orchestrates multiple subagents to clean AI-generated code in parallel. Splits work by scope so each agent works independently without conflicts. Cross-checks logic and runs linter/typecheck after edits.

## When to Use

- After implementation per `engineering-discipline` post-implementation self-review
- User wants to "deslop" or "clean up AI-generated code"
- Remove excessive comments without breaking logic
- Identify and remove dead code
- Simplify spaghetti code

## How to Invoke

**Full:** `@deslop-council` or "Run the Deslop Council on the codebase"

**Scoped:** `@deslop-council on src/lib/agent/` or "Deslop Council on the diff against main"

## Workflow

### 1. Determine Scope

- **If branch has diff vs main**: deslop only changed files (partition changed paths)
- **If user specifies path**: deslop that path and its children
- **Else**: deslop `src/app/` (UI), `src/components/`, `src/lib/`, `src/app/api/`

Confirm repo first (`a47-ecosystem`). Do not "clean" a47-trigger or nextjs from this checkout.

### 2. Partition into Chunks

Split scope into 3–4 non-overlapping chunks:

| Chunk | Typical Paths | Purpose |
|-------|---------------|---------|
| **App UI** | `src/app/**` (exclude `api/`) | Route UI |
| **Components** | `src/components/**` | Reusable UI |
| **Lib** | `src/lib/**` (optionally exclude `agent/` if separate) | Domain logic |
| **API Routes** | `src/app/api/**` | Route handlers |

If scope is small, use 1–2 chunks. Never assign the same file to multiple agents.

### 3. Launch Parallel Subagents

Launch one Task per chunk with `subagent_type="generalPurpose"`. Each agent receives:

- Reference to `.cursor/agents/deslop-council.md` for methodology
- Its assigned paths
- Instructions to run linter after edits and return a summary

Launch all chunk agents **in parallel** in a single message.

### 4. Cross-Check (Main Agent)

After all subagents complete:

1. Run `npm run lint` (or project equivalent)
2. Typecheck if available
3. Synthesize a concise report: chunks, files edited, linter/typecheck status
4. Fix remaining issues if lint/typecheck fails

### 5. Output

1–3 sentence summary plus chunks processed, files edited, linter/typecheck status.

## Comment Cleanup

Keep comments only when they explain non-obvious business/domain rules, API quirks, security/integrity reasoning, complex edge cases, or specific actionable TODOs.

Remove comments that restate code, describe obvious JSX/props, look AI-generated/tutorial-like, or are stale.

## Guardrails

- **No behavior changes** unless fixing a clear bug
- **Minimal edits** — prefer focused cleanup over broad rewrites
- **Linter / typecheck clean**
- **Safety-critical paths** (credits, publish gates, source verification, media webhooks) — deslop comments/dead code only; do not "simplify" fail-closed logic
