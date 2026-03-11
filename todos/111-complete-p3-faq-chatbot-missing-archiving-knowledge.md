---
status: complete
priority: p3
issue_id: "111"
tags: [code-review, agent-native, help, soft-delete]
dependencies: []
---

# Update FAQ Chatbot System Prompt with Archiving Knowledge

## Problem Statement
The FAQ chatbot (`FAQ_CHATBOT_SYSTEM_PROMPT` in `src/lib/ai/help-prompts.ts`) has no knowledge about the lens archiving feature. Users asking "how do I delete a lens?" or "what happens to my content if I remove a lens?" will get no guidance.

## Findings
- **Sources**: Agent-Native Reviewer
- Help prompt covers lens creation and editing but not archiving
- Archiving is a common user concern (the original brainstorm was triggered by this question)

## Proposed Solution
Add archiving FAQ entries to the system prompt:
- What happens when I archive a lens? (soft-delete, content preserved)
- Can I restore an archived lens? (manual via Supabase for now)
- Why can't I archive this lens? (active automations or default lens)
- **Effort**: Small
- **Risk**: None

## Technical Details
- **Affected files**: `src/lib/ai/help-prompts.ts`

## Acceptance Criteria
- [ ] FAQ system prompt includes archiving knowledge
- [ ] Covers: what happens, why blocked, restoration

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-28 | Created from code review | Agent-native reviewer flagged |

## Resources
- Branch: `feat/soft-delete-lens-protection`
