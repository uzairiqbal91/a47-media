---
status: complete
priority: p2
issue_id: "055"
tags: [code-review, wizard-overhaul, simplicity, dependencies]
dependencies: []
---

# Drop @solvers-hub/llm-json Dependency — One Fallback Library Enough

## Problem Statement

The plan specifies a four-layer JSON parsing fallback: (1) `JSON.parse`, (2) `jsonrepair`, (3) `@solvers-hub/llm-json`, (4) regex extraction. The Simplicity Reviewer argues that `jsonrepair` alone handles 99% of malformed JSON cases, and adding `@solvers-hub/llm-json` as a third dependency is unnecessary complexity. The `response_format: { type: 'json_object' }` change at the OpenRouter level should prevent most issues at source.

## Findings

- **Source**: Code Simplicity Reviewer
- `jsonrepair` is well-maintained (25k+ GitHub stars) and handles: trailing commas, missing quotes, truncated JSON, extra text
- `@solvers-hub/llm-json` adds another dependency with its own failure modes
- With `response_format: { type: 'json_object' }`, most responses will be valid JSON — fallbacks are rarely needed
- Three fallback layers + regex = over-engineering for a problem being fixed at source

## Proposed Solutions

1. **Use three layers only:** `JSON.parse` → `jsonrepair` → regex extraction. Drop `@solvers-hub/llm-json`.
2. **Keep `response_format`** as the primary fix (prevents the problem, not just recovers from it).
3. One less dependency to install, maintain, and debug.
- **Effort**: Tiny (remove one library from plan, don't install it)

## Acceptance Criteria

- [ ] Plan specifies 3-layer fallback, not 4
- [ ] `@solvers-hub/llm-json` not added as dependency
- [ ] `jsonrepair` + `response_format` covers parsing needs

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Fix problems at source (response_format) rather than adding more recovery layers |
