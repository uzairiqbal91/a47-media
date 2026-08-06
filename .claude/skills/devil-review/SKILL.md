---
name: devil-review
description: >-
  Devil's advocate review of development plans using parallel subagents. Weighs
  options, checks for bloat, side effects, and alternative approaches. Use when
  reviewing a development plan, feature spec, or architecture proposal before
  implementation.
---

# Devil Review

Parallel devil's advocate review of a development plan. Four subagents analyze the plan simultaneously from different angles, then findings are synthesized into an actionable improved plan.

## When to Use

- Required gate in `engineering-discipline` before implementing multi-step plans
- Before starting implementation of a multi-step plan
- When evaluating a feature spec or architecture proposal
- When unsure if a plan introduces unnecessary complexity
- When you want to catch side effects before they happen

## Execution — Do This Immediately

When this skill is invoked, execute these steps yourself. Do not describe them — run them.

### Step 1: Capture the Plan

Read the plan from the user's message, a linked file, or previous conversation output.
Identify the plan's **scope**, **affected files/modules**, and **stated goals**.

### Step 2: Gather Codebase Context

Do these in parallel:

1. Confirm repo via `a47-ecosystem` (newsroom vs nextjs vs a47-trigger)
2. Read `.cursor/rules/a47-newsroom.mdc` (and `agent-workflow.mdc` if agent-related)
3. Read or summarize the files the plan touches
4. Run `git log --oneline -10` for recent changes

### Step 3: Launch 4 Parallel Subagents

You MUST launch all 4 agents in a **single message** using 4 Task tool calls. Substitute placeholders with real content from Steps 1–2.

---

#### Agent 1: Scope & Side Effects (subagent_type="explore")

```
You are reviewing a development plan as a Side Effects Analyst.

PLAN:
{full_plan_text}

CODEBASE CONTEXT:
{relevant_file_summaries_and_tech_stack}

Your job:
1. List every file, module, and database table the plan touches
2. For each touched area, identify what ELSE depends on it (imports, consumers, downstream effects)
3. Flag any side effects — things that could break or change behavior unintentionally
4. Check if the plan modifies shared utilities, types, or auth helpers that have wide blast radius
5. Verify the plan doesn't silently change API contracts, content_outputs shapes, or publish gates
6. Flag wrong-repo risk (Trigger.dev / a47-trigger work vs newsroom Workflow agent vs nextjs)

Return a structured report:
## Files & Modules Affected
(table: file | what changes | who depends on it | side effect risk)

## Side Effects Identified
(numbered list with severity: LOW/MEDIUM/HIGH)

## Containment Recommendations
(how to isolate changes and prevent unintended consequences)
```

---

#### Agent 2: Alternatives & Trade-offs (subagent_type="generalPurpose")

```
You are reviewing a development plan as a Trade-offs Analyst.

PLAN:
{full_plan_text}

TECH STACK: {tech_stack_summary}

CRITICAL PRINCIPLE — Stability over novelty:
NEVER recommend upgrading or switching to a newer version/tool just because it exists.
If the current version works, that IS the right choice. "Newer" is not a reason to change.
Only flag a tool/version if the plan specifically needs a capability the current one lacks.

Your job:
1. For each major decision in the plan, identify at least ONE alternative approach
2. Use WebSearch to check if chosen tools have known breaking bugs — but do NOT recommend upgrades for freshness
3. Weigh trade-offs: complexity vs simplicity, build vs buy, custom vs library
4. Flag any decision where the plan picks the MORE complex option when a simpler one exists
5. Check if existing project dependencies already solve what the plan proposes to build

Return a structured report:
## Decision Points
(table: decision | chosen approach | alternative | trade-off analysis)

## Tool/Library Check
(for each tool mentioned: current status, known issues, better alternatives if any)

## Simplification Opportunities
(where the plan can be made simpler without losing capability)
```

---

#### Agent 3: Bloat & Complexity (subagent_type="explore")

```
You are reviewing a development plan as a Bloat Detector.

PLAN:
{full_plan_text}

CODEBASE CONTEXT:
{relevant_file_summaries}

Your job:
1. Identify anything in the plan that is NOT strictly necessary for the stated goals
2. Check for over-engineering: abstractions without clear need, premature optimization, future-proofing
3. Count new files, new dependencies, new abstractions — flag if disproportionate to the goal
4. Check if the plan duplicates existing functionality (search codebase for overlapping patterns)
5. Evaluate if the plan respects current codebase conventions or introduces new patterns unnecessarily

Return a structured report:
## Bloat Inventory
(table: item | why it exists in plan | is it necessary? | recommendation)

## Complexity Score
Rate 1-5 (1=minimal, 5=over-engineered) with justification

## What to Cut
(specific items that can be removed without losing the plan's value)

## What to Defer
(items that are nice-to-have but should be a separate follow-up)
```

---

#### Agent 4: Integration & Regression Risk (subagent_type="explore")

```
You are reviewing a development plan as an Integration Risk Assessor.

PLAN:
{full_plan_text}

CODEBASE CONTEXT:
{relevant_file_summaries_and_recent_changes}

Your job:
1. Check how the plan integrates with the existing codebase — does it follow established patterns?
2. Identify migration risks: database/RLS changes, API changes, credit/deduct paths
3. Flag any breaking changes (publish gates, source verification, workspace auth, media webhooks)
4. Check if the plan accounts for error handling, loading states, and edge cases
5. Assess rollback difficulty — if this goes wrong, how hard is it to undo?

Return a structured report:
## Integration Points
(table: integration point | existing pattern | plan's approach | compatible?)

## Breaking Changes
(list with severity and mitigation)

## Missing Considerations
(error handling, edge cases, credits/refunds, approval gates the plan doesn't address)

## Rollback Assessment
(how easy/hard to revert, what would need manual cleanup)
```

---

### Step 4: Synthesize the Verdict

Once all 4 agents return, merge into one synthesis (do not just paste reports):

```markdown
# Devil Review: {Plan Title}

## Verdict: {PROCEED / PROCEED WITH CHANGES / RETHINK}

## Executive Summary
{2-3 sentences}

## Critical Issues (must address before implementing)
{Merged — only items that would cause real problems}

## Recommended Changes
(table: # | change | why | effort)

## What to Cut
## What to Defer

## Revised Plan
{Original plan with recommended changes applied}
```

### Important Principles

- **Stability over novelty**: NEVER recommend upgrading just because newer exists
- **No nitpicking**: Only raise issues that materially affect success
- **Constructive only**: Every criticism needs a concrete alternative
- **Respect existing patterns**: Don't suggest rewriting things that work
- **Minimize blast radius**: Prefer fewer files
- **Prove it**: Cite specific files/functions
- **Correct repo / runtime**: Flag Trigger.dev in newsroom or request-bound agent loops
