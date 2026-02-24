---
status: pending
priority: p1
issue_id: "001"
tags: [code-review, security]
dependencies: []
---

# n8n Image Webhook Route Missing Authentication

## Problem Statement

The `POST /api/webhook/n8n-images` endpoint accepts arbitrary JSON payloads with no authentication, no rate limiting, and no input validation. An attacker can trigger unlimited n8n webhook calls (cost abuse), inject arbitrary data, or forward payloads to the hardcoded n8n webhook URL.

The companion `/api/webhook/n8n-callback` route correctly validates a bearer token, but the outbound trigger route has no protection.

## Findings

- **Source**: Security Sentinel (CRITICAL-02)
- **File**: `src/app/api/webhook/n8n-images/route.ts` (lines 11-53)
- **Evidence**: No `getUser()` call, no payload schema validation, no ownership check on `runId`

## Proposed Solutions

### Option A: Add Supabase auth + ownership check
- Add `supabase.auth.getUser()` check
- Validate `runId` and `newsId` are present and typed correctly
- Verify the user owns the referenced `run_id` before triggering
- **Pros**: Complete protection, consistent with other auth'd routes
- **Cons**: Requires additional DB query for ownership check
- **Effort**: Small (30 min)
- **Risk**: Low

### Option B: Shared secret header
- Require a pre-shared secret in the request header
- **Pros**: Simple to implement
- **Cons**: Less secure than user-scoped auth, doesn't prevent abuse by authenticated users
- **Effort**: Small (15 min)
- **Risk**: Medium

## Recommended Action

Option A

## Technical Details

- **Affected files**: `src/app/api/webhook/n8n-images/route.ts`
- **Also noted**: Hardcoded n8n webhook URL as fallback (line 9) should be removed -- fail explicitly if env var missing

## Acceptance Criteria

- [ ] Endpoint requires valid Supabase auth token
- [ ] Payload validated: `runId` and `newsId` must be present strings
- [ ] User ownership of run verified before webhook trigger
- [ ] Hardcoded webhook URL fallback removed

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | n8n callback route has auth but trigger route does not |

## Resources

- PR: #24
- Related: `src/app/api/webhook/n8n-callback/route.ts` (has proper auth)
