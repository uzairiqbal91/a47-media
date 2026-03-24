---
status: complete
priority: p2
issue_id: "341"
tags: [code-review, security, prompt-injection, pr-138]
dependencies: []
---

# Indirect Prompt Injection via Web Search Results

## Problem Statement

Perplexity Sonar response is injected verbatim into the user prompt sent to the final enhance LLM call. If Perplexity indexes a web page containing adversarial instructions, those could flow through into the enhancement context.

Attack chain: attacker publishes page with hidden instructions → user prompts about that topic → Haiku says YES → Sonar summarizes page (potentially including adversarial content) → content injected into final LLM call.

## Findings

- **Security Sentinel**: Rated MEDIUM. Mitigating factors: Sonar is itself an LLM that summarizes (partial filter), system prompt constrains to visual descriptions, maxTokens:400 caps attack surface, final LLM has strong system prompt, output is just text (no code execution).
- **Blast radius**: Limited to prompt quality degradation — not confidentiality or privilege escalation.

## Proposed Solutions

### Option A: XML tag wrapping (Recommended)
Wrap web search context in explicit data-boundary markers:
```typescript
webSearchContext = `\n<research_context>\n${context}\n</research_context>\nUse the specific visual details from the research context above to make the prompt authentic.`
```
- **Pros**: Low effort, defense-in-depth, standard practice
- **Cons**: Not a hard guarantee
- **Effort**: Small
- **Risk**: Low

### Option B: Accept current risk
The existing multi-layer mitigations (Sonar as intermediary LLM, constrained system prompt, token cap, final LLM instructions) are adequate for internal use.
- **Pros**: Zero effort
- **Cons**: No defense-in-depth
- **Effort**: None
- **Risk**: Low (for internal tool)

## Recommended Action
Option A — minimal effort, meaningful defense-in-depth.

## Technical Details
- `src/lib/ai/search-topic-context.ts` line 14 — raw prompt passed to Sonar
- `src/app/api/ai-videos/enhance-prompt/route.ts` lines 134-136 — Sonar result injected verbatim

## Acceptance Criteria
- [ ] Web search context wrapped in XML boundary tags before injection into user prompt

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-23 | Created from PR #138 code review | Security Sentinel flagged indirect prompt injection |

## Resources
- PR #138: https://github.com/andreteow/a47-newsroom-platform-andre/pull/138
