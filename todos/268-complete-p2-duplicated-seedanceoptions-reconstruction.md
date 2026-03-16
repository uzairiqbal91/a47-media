---
status: pending
priority: p2
issue_id: "268"
tags: [code-review, architecture, pr-119]
dependencies: []
---

# Duplicated SeedanceOptions reconstruction will drift

## Problem Statement

`drain-pending-jobs.ts` (lines 78-93) reconstructs `SeedanceOptions` from stored `options` JSON with its own type guards and defaults. The POST handler in `route.ts` (lines 239-258) builds the same object from request input. These two paths have different validation logic and will silently drift when new options are added. This is in credit-sensitive code — drift could cause incorrect billing.

Additionally, the webhook callback URL construction is duplicated verbatim (drain lines 96-103 vs route.ts lines 252-259).

## Findings

- `src/lib/ai/drain-pending-jobs.ts:78-103` — 25 lines of option reconstruction + 8 lines webhook URL
- `src/app/api/ai-videos/route.ts:239-258` — same options built differently
- POST validates ratio against specific allowlist; drain uses generic `typeof === 'string'` check
- Found by: Architecture Strategist, TypeScript Reviewer, Code Simplicity Reviewer (all flagged independently)

## Proposed Solutions

### Option 1: Store built SeedanceOptions in DB (Recommended)

**Approach:** POST handler already builds `seedanceOpts`. Store that object (including callbackUrl) in the `options` column instead of raw user input. Drain reads it directly.

**Pros:**
- Eliminates ~30 lines from drain-pending-jobs.ts
- Zero drift risk — single source of truth
- Drain becomes trivial: `const opts = row.options as SeedanceOptions`

**Cons:**
- Changes what's stored in `options` JSONB column (existing rows have raw user input)
- Need backward compat for rows inserted before this change

**Effort:** 30 minutes
**Risk:** Low (JSONB column, no migration needed)

---

### Option 2: Extract shared buildSeedanceOptions function

**Approach:** Create `buildSeedanceOptions(opts: Record<string, unknown>): SeedanceOptions` in a shared module.

**Pros:**
- Single function, two callers
- No DB schema change

**Cons:**
- Still two call sites that could diverge in how they prepare input
- More code than Option 1

**Effort:** 20 minutes
**Risk:** Low

## Technical Details

**Affected files:**
- `src/lib/ai/drain-pending-jobs.ts:78-103`
- `src/app/api/ai-videos/route.ts:239-258`

## Acceptance Criteria

- [ ] Single source of truth for SeedanceOptions construction
- [ ] Webhook callback URL not duplicated
- [ ] Drain function works with both old and new row formats

## Work Log

### 2026-03-16 - Initial Discovery

**By:** Claude Code (ce-review)
**Source:** Architecture Strategist, TypeScript Reviewer, Code Simplicity Reviewer — all flagged independently
