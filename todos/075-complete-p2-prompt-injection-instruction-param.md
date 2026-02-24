---
status: complete
priority: p2
issue_id: "075"
tags: [code-review, security, prompt-injection]
dependencies: []
---

# Prompt Injection via `instruction` Parameter in Refine Route

## Problem Statement
The `instruction` field from the request body is directly concatenated into AI prompts without validation or sanitization. A malicious user could craft instructions to override system prompts.

## Findings
- **Source**: Security Sentinel
- **File**: `src/app/api/runs/[id]/content/refine/route.ts`
- Infographic path (line 113): `${originalPrompt}\n\nAdditional instruction: ${instruction}`
- Text path (line 248): `${instruction}` directly in user prompt
- Credit description (line 99): `Content refinement: ... (${instruction})`
- No length limit, no allowlist enforcement, no sanitization

## Proposed Solutions

### Option A: Server-side preset allowlist (Recommended)
Validate `instruction` against known preset instructions. If custom instructions are allowed, add length limit (500 chars) and strip control characters.
```typescript
const VALID_INSTRUCTIONS = ['shorter', 'longer', 'more casual', 'more formal', 'add data', 'more story']
if (!VALID_INSTRUCTIONS.includes(instruction)) {
  instruction = instruction.slice(0, 500).replace(/[\x00-\x1F]/g, '')
}
```
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] `instruction` validated or sanitized server-side
- [ ] Length limit enforced
- [ ] Credit description sanitized (truncated, no newlines)

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From security review |
