---
status: pending
priority: p2
issue_id: "179"
tags: [code-review, performance, podcast-merge]
---

# Separate topic extraction AI call is unnecessary

## Problem Statement

`discover-articles/route.ts` makes two sequential AI calls: first to Claude to extract a 3-8 word topic, then to Grok to search for that topic. Grok can extract the topic itself from the title/summary passed directly in the search prompt. The intermediate call adds 1-3 seconds latency for minimal value.

## Findings

- **Location**: `src/app/api/runs/[id]/discover-articles/route.ts:59-64`
- Could pass article title + summary directly to Grok: `"Find trending news related to: [title]. Context: [summary]"`

## Proposed Solutions

### Option A: Fold topic into Grok search prompt (Recommended)
Eliminate the Claude call, pass title+summary directly to Grok.

- **Effort**: Small
- **Risk**: Low — Grok understands topics from titles just fine

## Acceptance Criteria

- [ ] Only one AI call in the discovery flow (Grok search)
- [ ] Discovery results are still relevant to the seed article
