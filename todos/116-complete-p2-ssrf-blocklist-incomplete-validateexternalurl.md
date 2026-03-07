---
status: pending
priority: p2
issue_id: "116"
tags: [code-review, security, ssrf]
dependencies: []
---

# Incomplete SSRF protection in validateExternalURL

## Problem Statement

`validateExternalURL()` in `src/lib/rag/extractors.ts` blocks common private IP ranges but has gaps:
1. Missing IPv6 private ranges (fc00::/7, fe80::/10, ::ffff:127.0.0.1)
2. Missing hex/octal IP notation bypass (0x7f000001 for 127.0.0.1)
3. DNS rebinding not addressed (domain resolving to 127.0.0.1 bypasses hostname check)
4. Only blocks `metadata.google.*`, not general cloud metadata patterns

## Proposed Solutions

### Option A: Expand blocklist patterns
- Add IPv6, hex/octal, and broader cloud metadata patterns
- Pros: Quick improvement, covers most bypass techniques
- Cons: Still no DNS rebinding protection
- Effort: Small
- Risk: Low

### Option B: Resolve DNS and re-validate IP (recommended)
- After hostname validation, resolve to IP and check the resolved IP against blocklist
- Pros: Catches DNS rebinding attacks
- Cons: Adds a DNS lookup, slightly more complex
- Effort: Medium
- Risk: Low

## Acceptance Criteria

- [ ] IPv6 private ranges blocked
- [ ] Hex/octal IP notation blocked
- [ ] Cloud metadata endpoints comprehensively blocked

## Work Log

| Date | Action | Notes |
|------|--------|-------|
| 2026-03-08 | Created | PR #92 code review finding |
