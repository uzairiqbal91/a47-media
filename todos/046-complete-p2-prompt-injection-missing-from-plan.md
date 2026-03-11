---
status: pending
priority: p2
issue_id: "046"
tags: [code-review, wizard-overhaul, security, prompt-injection]
dependencies: []
---

# Prompt Injection via User Content Not Addressed in Plan

## Problem Statement

The plan adds user-controlled content (article titles, search keywords, custom angles) into AI prompts but never addresses prompt injection. A malicious user could craft an article title or angle text containing prompt injection instructions that override the system prompt, potentially extracting sensitive data or generating harmful content.

## Findings

- **Source**: Security Sentinel
- User content flows into: angle generation prompts, storyboard prompts, content generation prompts
- Search keywords are user-controlled and flow into Grok search → article content → AI prompts
- No input sanitization or prompt injection defenses mentioned anywhere in the plan
- This is in OWASP LLM Top 10 (LLM01: Prompt Injection)
- Risk is medium — OpenRouter/Claude has some built-in resistance, but not foolproof

## Proposed Solutions

1. **Add input sanitization layer.** Strip or escape common injection patterns from user-provided text before embedding in prompts. Create a `sanitizeForPrompt()` utility.
2. **Use structured prompts with clear delimiters.** Wrap user content in XML tags or triple backticks with explicit instructions to treat content as data, not instructions.
3. **Content length limits.** Cap article titles, angle text, and search keywords to reasonable lengths to limit injection surface.
- **Effort**: Small-Medium (utility function + prompt template updates)

## Acceptance Criteria

- [ ] User-provided content is sanitized before AI prompt inclusion
- [ ] Prompts use clear delimiters for user content sections
- [ ] Input length limits enforced on all user-controlled fields
- [ ] Plan mentions prompt injection defense in security section

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Any user content flowing into AI prompts needs injection defense |
