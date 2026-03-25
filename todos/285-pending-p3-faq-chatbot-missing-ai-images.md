---
name: FAQ chatbot system prompt missing AI Images
description: Help chatbot unaware of new AI Images feature — agents/users get no guidance
type: code-review
status: pending
priority: p3
issue_id: "285"
tags: [code-review, agent-native, documentation, pr-121]
dependencies: []
---

## Problem Statement

The FAQ chatbot system prompt in `help-prompts.ts` documents all features except AI Images. Users and agents asking "How do I generate images?" will not get useful answers.

## Findings

- **Source**: Agent-Native Reviewer
- **File**: `src/lib/ai/help-prompts.ts` (FAQ_CHATBOT_SYSTEM_PROMPT)

## Acceptance Criteria

- [ ] Add AI Images section to FAQ chatbot prompt (daily limit, batch sizes, sizes, reference images, URL)
