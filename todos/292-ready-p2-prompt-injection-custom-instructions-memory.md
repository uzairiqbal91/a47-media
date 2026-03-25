---
status: ready
priority: p2
issue_id: "292"
tags: [code-review, security, plan-review, mission-control]
dependencies: []
---

# Prompt Injection via customInstructions and store_memory

## Problem Statement

Two attack surfaces for prompt injection into the agent's system prompt:

1. **customInstructions** (plan line 118): Operator-editable string fed directly into system prompt. No length limit, no content sanitization, no delimiter. Zod validates as `z.string().optional()` only.

2. **store_memory tool** (plan line 472): Agent can persist "learned preferences" that get injected into all future runs. A single malicious instruction stored as memory poisons all future content generation for that workspace.

**Agents:** Security Sentinel (H1, H2)

## Proposed Solutions

### For customInstructions:
- Add 2000-char limit to Zod schema
- Place AFTER security instructions in system prompt (not before)
- Wrap in delimiters: `<operator-instructions>...</operator-instructions>`
- Log all changes for audit

### For store_memory:
- Tag memories with `source: 'agent' | 'operator'`
- Make memories reviewable/deletable via workspace config UI
- Per-workspace memory count limit (100 entries)
- Delimit memory content in prompts

**Effort:** Medium | **Risk:** Low

## Acceptance Criteria

- [ ] customInstructions has character limit in Zod schema
- [ ] customInstructions placed after security rules in system prompt
- [ ] Memories tagged with source and reviewable in UI
- [ ] Per-workspace memory limit enforced

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Security Sentinel) | Operator-editable prompts need same care as user input |
