---
topic: Video Refinement Chat — Conversational Planning Mode
date: 2026-03-17
status: decided
---

# Video Refinement Chat — Conversational Planning Mode

## What We're Building

Improve the Video Refinement Chat so the AI asks natural clarifying questions before generating a refined prompt, instead of immediately producing a new prompt on every turn.

**Current problems:**
1. **Forced JSON on every turn** — `responseFormat: { type: 'json_object' }` forces the AI to always output `{ refinedPrompt, explanation }`, even when it should be asking questions
2. **Raw JSON display bug** — when the AI wants to ask a question but is forced into JSON mode, the raw JSON sometimes leaks into the UI
3. **No understanding phase** — the AI rewrites the entire prompt without understanding what specifically went wrong

## Why This Approach

**Conversational planning mode** — the AI naturally decides when to ask questions vs generate a refined prompt. The system prompt is restructured with two phases:

- **Understand phase**: AI asks targeted follow-up questions in plain text. No JSON, no refined prompt yet. It probes what went wrong (motion, camera, subjects, style, etc.)
- **Refine phase**: When the AI has enough context OR user says "just fix it" / "go ahead", it outputs a JSON block with `{ refinedPrompt, explanation }`

The component detects whether the response contains a `refinedPrompt` to show action buttons or just a chat bubble.

**Why not explicit UI phases?** YAGNI — the conversational approach requires minimal UI changes (mostly system prompt + response parsing). It feels natural, like talking to a knowledgeable video editor.

## Key Decisions

1. **Natural conversation over structured options** — AI asks open-ended questions, not checkboxes
2. **User controls pace** — can say "just fix it" anytime to skip clarification and get a prompt
3. **Brief explanation + new prompt** — keep current output style (1-2 sentence explanation + prompt box)
4. **Remove forced JSON mode** — let AI respond in plain text for questions, JSON only when refining
5. **Detection logic** — try to parse response as JSON; if it has `refinedPrompt`, show action buttons; otherwise show as plain chat message

## Resolved Questions

- **Q: How many clarifying turns?** A: User-controlled — AI asks until user says "just fix it" or provides enough detail
- **Q: Structured vs natural questions?** A: Natural conversation
- **Q: Diff-style output?** A: No — brief explanation + new prompt is sufficient
