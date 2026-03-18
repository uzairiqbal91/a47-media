---
status: pending
priority: p1
issue_id: "304"
tags: [code-review, security, xss, pr-122]
dependencies: []
---

# XSS via `dangerouslySetInnerHTML` in `renderMarkdown()`

## Problem Statement

The `renderMarkdown()` function in `VideoRefinementChat.tsx` (and its duplicate in `FAQChatWidget.tsx`) uses `dangerouslySetInnerHTML` without HTML escaping. The regex replacements for bold/italic/code/bullet do NOT escape `<`, `>`, `&`, or `"` before applying transformations. Any HTML tags that don't match the markdown patterns pass through verbatim.

**Attack chain**: AI assistant response echoes user content → injected HTML/JS executes in the user's browser. Also exploitable via prompt injection causing the LLM to emit HTML.

**Impact**: Full XSS — session hijacking, cookie theft, arbitrary actions as the authenticated user.

## Findings

- **Security Sentinel**: HIGH severity. `dangerouslySetInnerHTML` on line 24 of `VideoRefinementChat.tsx` renders AI responses without HTML entity escaping.
- **TypeScript Reviewer**: Confirmed — no sanitization step before regex replacements.
- **Simplicity Reviewer**: The same function is duplicated in `FAQChatWidget.tsx` lines 13-30.
- **Learnings Researcher**: Solution doc `inconsistent-error-sanitization-and-auth-guards.md` warns about leaking unsanitized content to clients.

## Proposed Solutions

### Option A: Escape HTML before regex (Minimal fix)
Add `escapeHtml()` as the first step in `renderMarkdown()`:
```ts
function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
```
- **Pros**: Minimal code change, fixes both files
- **Cons**: Still uses `dangerouslySetInnerHTML`
- **Effort**: Small
- **Risk**: Low

### Option B: Use `react-markdown` library
Replace the custom `renderMarkdown()` with `react-markdown` which sanitizes by default.
- **Pros**: Eliminates `dangerouslySetInnerHTML` entirely, handles edge cases
- **Cons**: Adds a dependency, slightly different rendering
- **Effort**: Medium
- **Risk**: Low

### Option C: Extract shared utility + escape
Move to `src/lib/render-markdown.tsx`, add escaping, import from both components.
- **Pros**: Fixes XSS, eliminates duplication, single fix location
- **Cons**: Still custom markdown parsing
- **Effort**: Small
- **Risk**: Low

## Recommended Action
Option C (extract + escape) — fixes both XSS and duplication in one change.

## Technical Details

**Affected files:**
- `src/components/ai-videos/VideoRefinementChat.tsx` (lines 14-26)
- `src/components/help/FAQChatWidget.tsx` (lines 13-30)

## Acceptance Criteria
- [ ] HTML entities are escaped before markdown regex processing
- [ ] `<script>`, `<img onerror>`, and similar payloads render as text, not HTML
- [ ] Both `VideoRefinementChat` and `FAQChatWidget` use the shared utility
- [ ] No `dangerouslySetInnerHTML` with unescaped user/AI content

## Work Log
- 2026-03-18: Created from PR #122 code review

## Resources
- PR: #122
- OWASP XSS Prevention: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Scripting_Prevention_Cheat_Sheet.html
