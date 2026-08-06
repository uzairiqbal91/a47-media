---
name: codebase-council
description: >-
  Deep codebase exploration and understanding. Use when the user wants to
  understand the codebase deeper, onboard to a project, review architecture,
  trace data flows, or get a comprehensive overview. Delegates to structured
  explore subagents.
---

# Codebase Council

Performs structured, multi-perspective exploration of a codebase to build deep understanding.

## When to Use

- User wants to "understand the codebase deeper"
- Onboarding to a new project or area
- Architecture review or documentation
- Tracing data flow (e.g., "how does a chat message become a published post?")
- Finding key files, conventions, or patterns
- Before making significant changes to unfamiliar code

## How to Invoke

**Option A: Use Task (recommended)** — Launch explore with a detailed prompt:

```
Task with subagent_type="explore", prompt="[User's question or:] Explore this codebase and produce a structured Codebase Council report. Follow: (1) Confirm repo via a47-ecosystem (newsroom vs nextjs vs a47-trigger), (2) Map top-level structure, (3) Identify entry points (app routes, API, agent dispatch), (4) Trace data flow for the primary domain, (5) List key modules with paths and purposes, (6) Document conventions. Output: Executive Summary, Architecture Overview, Entry Points, Data Flow, Key Files table, Conventions, Recommendations."
```

**Option B: Direct agent** — Follow `.cursor/agents/codebase-council.md` methodology in the explore agent prompt.

## What the Council Explores (newsroom)

1. **Architecture** — App Router surfaces, workspace model, agent Workflow runtime
2. **Entry Points** — `/dashboard`, `/w/[id]`, `/mission-control`, `src/app/api/`
3. **Data Flow** — chat → `dispatchAgentTask` → tools/effects → `content_outputs` / media → publish
4. **Key Modules** — `src/lib/agent/`, `ai/`, `social/`, `content/`, `brand/`, `lens/`
5. **Conventions** — `resolveWorkspaceActor`, OpenRouter-only AI, domain-prefixed tables
6. **Dependencies** — Supabase, Vercel Workflow, OpenRouter, media providers

## Output Format

- Executive summary
- Architecture diagram (text/markdown/mermaid)
- Key files by concern
- Data flow description
- Conventions and patterns
- Recommendations or follow-up questions

## Project Context

Load `a47-ecosystem` first. Reference `.cursor/rules/a47-newsroom.mdc` and `CLAUDE.md`. The council goes deeper than the rules — implementation details and non-obvious patterns.
