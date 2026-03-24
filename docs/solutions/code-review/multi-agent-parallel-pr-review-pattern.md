---
title: "8-Agent Parallel Code Review Pattern for Large PRs"
date: "2026-03-18"
category: "code-review"
subcategory: "large-pr-multi-agent"
pr_numbers: [123, 124, 125, 126]
severity: "process"
modules: ["mission-control", "workspace", "agent", "content-feed", "video-assembly"]
tags:
  - multi-agent-review
  - security
  - performance
  - agent-native
  - supabase-migration
  - large-pr
  - code-review-pattern
---

# 8-Agent Parallel Code Review Pattern for Large PRs

## Problem

PR #123 "Mission Control UX Redesign" added 51 files and 6,300 lines — an agent-centric workspace system with SSE streaming chat, content review workflow, video assembly, and data migration tooling. A single reviewer pass would miss cross-cutting concerns across security, performance, architecture, TypeScript, agent-native parity, and migration safety.

## Root Cause (Why This Pattern Exists)

Large PRs have overlapping concern domains that individual reviewers are blind to. A security reviewer misses performance issues. A TypeScript reviewer misses migration safety. An architecture reviewer misses agent-native parity gaps. Sequential reviews take 8x longer. Parallel specialized agents solve both coverage and speed.

## Solution: 8-Agent Parallel Review

### Agent Roster

| Agent | Mandate | What It Catches |
|-------|---------|-----------------|
| **security-sentinel** | Auth/authz, injection, IDOR, SSRF, prompt injection | Authz bypass on null workspace_id, admin gate missing, error leaks |
| **performance-oracle** | N+1 queries, SSE lifecycle, React renders, scroll perf | Missing React.memo, scroll listener instead of IntersectionObserver, SSE disconnect waste |
| **architecture-strategist** | Module boundaries, data model, coupling, extraction | Incomplete orchestrator extraction, missing migration SQL files |
| **kieran-typescript-reviewer** | Type safety, `any` casts, Zod patterns, hooks | `as any` hiding brand_kits column mismatch (runtime bug) |
| **code-simplicity-reviewer** | YAGNI, dead code, premature abstractions | Failing RPC every iteration, fake "Live" panel, non-functional buttons |
| **agent-native-reviewer** | UI/agent parity — every UI action needs an agent tool | 7/11 capabilities were UI-only (systemic design gap, not a bug) |
| **learnings-researcher** | Past solutions from docs/solutions/ | Surfaced 14 past solutions, validated/informed current findings |
| **data-migration-expert** | Migration safety, idempotency, rollback, cutover | Orphaned runs blocking cutover, transaction safety, dead RPC |

### Execution Steps

**Step 1: Setup**
```bash
gh pr checkout 123
cat compound-engineering.local.md  # read configured agents
git diff main...HEAD --stat        # confirm scope (51 files)
```

**Step 2: Launch all 8 agents in parallel** with prompts including:
- Full file list from the PR
- PR context (title, description, what changed)
- Agent-specific mandate and focus areas
- Instruction to return findings with P1/P2/P3 severity

**Step 3: Synthesis** — Collect ~60 raw findings, deduplicate into 16 grouped todos:
- Group by affected file/component
- Merge findings describing the same root cause from different angles
- Escalate severity when multiple agents flag the same issue

**Step 4: Fix in priority order**
- P1 fixes first → `npx tsc --noEmit` → P2 fixes → type check again
- Group commits by concern, not by agent

**Step 5: Browser test** — 6 tests (login, new pages, core journey, old pages regression)

**Step 6: Follow-up PRs** — Group remaining items into logical PRs:
- PR A: Code quality (dead code, types, orchestrator dedup)
- PR B: Agent tools Phase 1 (review/list/publish)
- PR C: Agent tools Phase 2 (video assembly)

### Results for PR #123

| Metric | Value |
|--------|-------|
| Raw findings | ~60 |
| After dedup | 16 (5 P1, 8 P2, 3 P3) |
| P1 fixes applied same session | 5/5 |
| P2 fixes applied same session | 5/8 |
| Browser tests | 6/6 pass |
| Follow-up PRs | 3 (#124, #125, #126) |
| Agent-native score | 4/11 → 10/11 |
| Total PRs merged | 4 |

### Key Findings by Category

**P1 — Blocked Merge:**
1. Brand kit column names wrong in workspace-context.ts (`primary_color` vs `colors`) — TypeScript reviewer + learnings researcher
2. No admin gate on `mode: 'all'` migration endpoint — security sentinel + migration expert
3. Review/publish authz bypass when `workspace_id` is NULL — security sentinel
4. Run failure cleanup missing in `executeGenerateFullPipeline` — architecture strategist
5. Runs with NULL `lens_version_id` orphaned, blocking cutover — migration expert

**P2 — Should Fix:**
- SSE disconnect detection (AbortController cancel callback)
- React.memo on ContentFeedItem, IntersectionObserver, auto-scroll fix
- Error message sanitization (generic messages + server-side logging)
- Dead code removal (failing RPC, fake panels, non-functional buttons)
- Cutover SQL transaction wrapping
- Orchestrator duplication with pipeline.ts
- 6 new agent tools (review, list, publish, video assembly)
- TypeScript `any` cleanup across 4 files

## What Made This Effective

1. **Learnings researcher is not optional.** It surfaced 14 past solutions that other agents were unaware of. Caught the brand_kits column mismatch by cross-referencing CLAUDE.md — a pure code reviewer would miss it without project history.

2. **Data migration expert catches a class of bugs no other agent looks for.** The cutover SQL transaction issue and orphaned runs were both blocking and neither was caught by security or architecture agents.

3. **Agent-native reviewer surfaces systemic gaps, not just bugs.** Finding "7 of 11 capabilities are UI-only" is a design gap that requires new files, not patches. Without this dedicated perspective, the gap would have shipped silently.

4. **Parallel execution is the entire point.** 8 agents running simultaneously takes roughly as long as one slow agent. The synthesis step (~15 min) is the only serial bottleneck.

5. **Group findings before fixing.** Jumping from raw agent output to code edits causes thrash. Dedup + grouping produces a clear todo list and prevents fixing the same issue twice.

## Prevention Strategies

### PR Template Checklist (add to `.github/pull_request_template.md`)

```markdown
### Type safety
- [ ] No new `as any` casts without comment + ticket
- [ ] Supabase responses use generated/defined types

### Authorization
- [ ] Ownership check handles null FK case
- [ ] New nullable columns have backfill ticket

### Refactoring completeness
- [ ] Old call sites updated to use new abstractions
- [ ] grep confirms no remaining references to replaced patterns

### Agent-native parity (Mission Control)
- [ ] New UI actions have corresponding agent tool wrappers

### Migrations
- [ ] Multi-statement DDL wrapped in BEGIN/COMMIT
- [ ] Rollback strategy documented

### Error handling
- [ ] No raw database error messages returned to clients
```

### CI Additions (Priority Order)

| Priority | Check | Blocks Merge |
|----------|-------|--------------|
| P0 | `@typescript-eslint/no-explicit-any` on Supabase shapes | Yes |
| P0 | Raw error message leak detection | Yes |
| P1 | TODO without issue number | Yes |
| P1 | Multi-statement migration without transaction | Yes |
| P2 | Unused exports (ts-prune) | Warning |
| P3 | Agent tool registry completeness | Warning |

## Related Documentation

### Direct Code Review Docs (Same Pattern)
- `code-review/pr-122-multi-agent-review-security-and-quality-fixes.md` (PR #122, 7 agents)
- `code-review/clip-acquirer-multi-agent-review.md` (6 agents, 447-line module)
- `code-review/multi-agent-review-fork-pr-security-hardening.md` (PR #93, 6 agents)
- `security-issues/multi-agent-code-review-wizard-overhaul.md` (PR #44, 8 agents, 85 files)

### Security Patterns Referenced
- `security-issues/social-media-posting-idor-cross-platform-hardening.md` — IDOR ownership chain
- `security-issues/inconsistent-error-sanitization-and-auth-guards.md` — Fix applied to one path, missed in siblings

### Migration Safety Referenced
- `database-issues/supabase-check-constraint-missing-cas-status.md` — Schema-first rule for CAS
- `architecture-decisions/mission-control-ux-redesign-agent-centric-platform.md` — Workspace coexistence strategy

### Cross-Cutting Patterns
- **SSRF**: Recurring across PRs #48, #93, #96, #118, #121, #122. New agent tools accepting URLs must inherit `isValidFrameUrl()` guards.
- **CAS status transitions**: Agent loop uses `processing → executing` CAS. Same schema-first rule from the CHECK constraint doc applies.
- **`maxDuration`**: Recurring miss. Agent chat sets 300s, but any new tool-executor routes need explicit exports.

## Staleness Notes

The following existing docs may need updates due to the workspace model introduction:
- `security-issues/social-media-posting-idor-cross-platform-hardening.md` — Ownership checklist doesn't mention workspace-scoped access yet
- `security-issues/multi-agent-code-review-wizard-overhaul.md` — Agent-native "no issues" verdict no longer reflects current surface area
