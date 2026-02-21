---
status: pending
priority: p3
issue_id: "018"
tags: [code-review, agent-native, architecture]
dependencies: []
---

# No API Route for Listing/Querying Articles + Profile/Preferences Gaps

## Problem Statement

Several features rely on client-side Supabase queries with no API routes, preventing programmatic access:
- Article browsing/filtering (dashboard + articles page) -- no `GET /api/articles`
- Profile updates (name, bio, interests) -- direct client Supabase, no `/api/profile`
- Preferences (notifications, automation rules) -- UI-only state, not persisted at all
- Hardcoded interests list (200+ items in `InterestsModal.tsx`)

## Findings

- **Source**: Agent-Native Reviewer (CRITICAL-2, WARNING-3, WARNING-4)
- **Score**: 13 of 20 capabilities have API access, 7 are UI-only

## Proposed Solutions

- Create `GET /api/articles` with query params for search/category/region/pagination
- Create `GET/PATCH /api/profile` wrapping publishers table
- Add preferences persistence (JSONB column on publishers)
- **Effort**: Large (4-6 hrs total)

## Acceptance Criteria

- [ ] `GET /api/articles` endpoint with filtering and pagination
- [ ] `GET/PATCH /api/profile` endpoint
- [ ] Preferences persisted to database

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | Privacy filter must be centralized in API route |
