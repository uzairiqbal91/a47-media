---
title: "Mission Control UX Redesign — Agent-Centric Agency Operations Platform"
category: architecture-decisions
date: 2026-03-18
tags:
  - workspace-model
  - agent-loop
  - sse-streaming
  - rls
  - content-feed
  - video-assembly
  - multi-tenant
modules:
  - workspace
  - agent
  - content-feed
  - video-assembly
  - mission-control
related_plan: docs/plans/2026-03-16-002-feat-mission-control-ux-redesign-plan.md
branch: feat/mission-control-ux-redesign
---

# Mission Control UX Redesign — Solution Document

## Problem

The A47 Media Workbench was designed as a single-user SaaS wizard (6-7 manual steps per content piece). For internal agency operators producing 250+ pieces/month across 5 clients, this created: too many manual steps, no client isolation, no autonomous production, no batch operations, and no overview dashboard.

## Solution: Agent-Centric Workspace Architecture

Transformed the platform into a multi-tenant workspace model with per-client AI agents, a content review feed with confidence scoring, and a video assembly editor. Built across 4 phases, 44 files, ~5,800 lines.

### Architecture Decisions

1. **Single-owner workspaces** (TRIAGE #291): `created_by = auth.uid()` instead of RBAC. Simplified from weeks of work to a single RLS policy pattern. Appropriate for <10 trusted internal operators.

2. **Coexistence strategy**: New routes (`/mission-control/`, `/w/[workspaceId]/`) coexist with old `/dashboard/` routes. Nullable `client_workspace_id` FK on 9 existing tables. Zero existing files modified. Three-phase cutover: nullable → backfill + verify → SET NOT NULL.

3. **Agent execution — fast-path inline** (TRIAGE #289): Chat POST runs agent loop inline (`maxDuration=300`) with SSE streaming. CAS status transitions (`processing → executing`) prevent double-execution. Conversation windowing (last 20 messages + 40-message in-loop cap) controls token costs.

4. **Workspace-scoped service client** (TRIAGE #288): `createWorkspaceScopedClient()` verifies ownership then returns the service client + workspaceId. Tool executors never get raw service client without ownership verification first.

5. **ChatPanel stays mounted**: Rendered in workspace layout (not page) via `ChatPanelWrapper` with CSS `hidden` on non-chat tabs. Prevents aborting SSE streams on tab navigation.

6. **Confidence scoring — binary pass/fail V1** (TRIAGE #294): Checks required fields + truncation signals. Returns 92 (pass) or 45 (fail). Auto-approve when workspace has it enabled and score >= threshold. Complexity deferred until operator rejection data exists.

### Key Files

| Area | Key Files |
|------|-----------|
| Workspace model | `src/lib/workspace/workspace-types.ts`, `workspace-scoped-client.ts` |
| Agent loop | `src/lib/agent/agent-loop.ts`, `agent-tools.ts`, `workspace-context.ts` |
| Content feed | `src/app/api/content-feed/route.ts`, `src/components/workspace/ContentFeed.tsx` |
| Video assembly | `src/components/video-assembly/SmartAssembly.tsx` |
| Mission Control | `src/components/mission-control/MissionControlDashboard.tsx` |
| Data migration | `src/lib/workspace/workspace-migration.ts`, `cutover-verification.ts` |

### Security Patterns Applied

- **Cursor pagination**: Validate as ISO timestamp + UUID regex before use (prevents PostgREST injection via `.or()` string interpolation)
- **Chat endpoint**: Explicit `.eq('created_by', user.id)` even though RLS exists (service client bypasses RLS)
- **LLM tool arguments**: Server-side enum validation on `format` (don't trust LLM schema adherence), LIKE metachar escaping on `keywords`
- **Rate limiting**: Max 3 concurrent agent tasks per workspace, 10K char message limit
- **PATCH workspace**: Validate lens_id/brand_kit_id ownership (same as POST)
- **Prompt injection**: Custom instructions delimited + capped at 2000 chars

### Review Findings & Fixes (17 items)

All findings from 5 parallel review agents (security, architecture, TypeScript, performance, simplicity) were addressed in commit `0352dd9`. Key fixes:

- P1: Cursor injection, chat IDOR, conversation history order
- P2: Rate limiting, message length, format validation, ChatPanel persistence, migration batching
- P3: Credit init dedup, scopedFrom removal, RAF-batched streaming, semantic tokens

## Prevention

- **When adding service client operations**: Always verify resource ownership before using `createServiceClient()`. Use `createWorkspaceScopedClient()` for workspace-scoped operations.
- **When building cursor pagination**: Never interpolate user input into PostgREST `.or()` strings. Validate format before use.
- **When building agent tools**: Always validate LLM arguments server-side against known enums. Don't trust schema constraints.
- **When rendering chat/streaming UI**: Keep streaming components mounted across navigation. Use RAF batching for per-chunk updates.

## Deferred Items

- Inline editor for feed items (edit/regenerate)
- Export ZIP backend
- Agent-assisted workspace onboarding from URL
- Supabase Realtime client-side subscription (trigger exists)
- Stale agent task cleanup cron (like video queue pattern)
