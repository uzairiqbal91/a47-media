---
status: pending
priority: p2
issue_id: "006"
tags: [code-review, security]
dependencies: []
---

# Missing Content Security Policy (CSP) Header

## Problem Statement

The PR adds X-Frame-Options, X-Content-Type-Options, and Referrer-Policy headers but omits CSP. Without CSP, the application is more vulnerable to XSS attacks -- any injected script can load external resources or exfiltrate data.

## Findings

- **Source**: Security Sentinel (HIGH-02)
- **File**: `next.config.js` (lines 16-27) -- security headers defined but no CSP
- **Evidence**: CSP was planned in the design doc (line 727) but never implemented

## Proposed Solutions

### Option A: Add report-only CSP first, then enforce
- Start with `Content-Security-Policy-Report-Only` to identify violations
- After testing, switch to enforcing `Content-Security-Policy`
- **Effort**: Medium (1 hr)
- **Risk**: Low (report-only mode catches issues before enforcement)

## Acceptance Criteria

- [ ] CSP header added to `next.config.js`
- [ ] Tested with report-only mode first
- [ ] All page functionality works with CSP enforced
- [ ] Also add HSTS header (`Strict-Transport-Security: max-age=31536000; includeSubDomains`)

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | |
