---
status: pending
priority: p2
issue_id: 249
tags: [code-review, security, oauth, linkedin]
dependencies: []
---

# PKCE Removed from LinkedIn OAuth Flow

## Problem Statement

PR #117 removes PKCE (code_verifier/code_challenge) from LinkedIn OAuth, relying solely on client_secret + state parameter. While valid for server-side flows, PKCE provides defense-in-depth against authorization code interception.

## Findings

- **Security reviewer**: HIGH (H1) — PKCE and client_secret are not mutually exclusive; both should be used
- **Architecture reviewer**: Architecturally sound for server-side flow, but PKCE is recommended by OAuth 2.1 for all flows
- **Mitigating factors**: State parameter is properly generated (randomBytes(32)), httpOnly cookie, validated on callback

## Proposed Solutions

### Option A: Restore PKCE alongside client_secret (recommended)
Use both PKCE and client_secret. They complement each other.
- **Effort**: Small (revert the PKCE removal, keep client_secret addition)
- **Risk**: Low

### Option B: Accept current flow
Standard auth code flow with client_secret is valid for server-side apps.
- **Effort**: None
- **Risk**: Medium (misses defense-in-depth)

## Acceptance Criteria

- [ ] LinkedIn OAuth uses both PKCE and client_secret
- [ ] State parameter validation remains intact

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #117 code review | OAuth 2.1 recommends PKCE for all flows including confidential clients |
