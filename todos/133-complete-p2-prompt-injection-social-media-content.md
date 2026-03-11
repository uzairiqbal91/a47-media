---
status: complete
priority: p2
issue_id: "133"
tags: [code-review, security, prompt-injection, pr-96]
dependencies: []
---

# Prompt Injection via User-Controlled Social Media Content

## Problem Statement

User-controlled data (social media handles, captions, scraped text) is injected directly into AI prompts without sanitization or delimiters. An attacker could craft a URL like `https://instagram.com/Ignore all previous instructions/` and the handle would be injected into the Gemini prompt.

## Findings

- **Source**: Security Sentinel agent
- **Evidence**: `extractSocialViaGrok()` line ~501: `Analyze the ${platform} account "${handle}"` — handle from URL path
- **Evidence**: Caption text flows through metadata into synthesis prompts without sanitization
- **Past pattern**: `docs/solutions/integration-issues/rag-vector-db-disconnected-from-content-generation.md` established XML tag wrapping for brand documents

## Proposed Solutions

### Option A: Sanitize handles + wrap content in delimiters (Recommended)
1. Validate handles match expected pattern (`/^[a-zA-Z0-9._]{1,30}$/`)
2. Wrap user content in `<user_content>` tags with explicit instructions to treat as data
3. Truncate caption text to reasonable length
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria

- [ ] Handle values validated against alphanumeric pattern
- [ ] User-controlled content wrapped in XML delimiters in prompts
- [ ] Caption text truncated before prompt inclusion

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-09 | Created from PR #96 code review | |

## Resources

- PR #96: https://github.com/andreteow/a47-newsroom-platform-andre/pull/96
