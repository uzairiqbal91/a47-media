---
status: complete
priority: p3
issue_id: "093"
tags: [code-review, typescript, elevenlabs-tts]
dependencies: []
---

# StockVoice.provider typed as string instead of union

## Problem Statement

`StockVoice.provider` in `database.ts` is typed as `string` while `AudioFileMetadata.provider` correctly uses `'dashscope' | 'elevenlabs'`. Also, import at line 266 of dashscope-tts.ts is buried mid-file instead of at the top.

## Findings

- `src/types/database.ts:222` — `provider: string` should be `'dashscope' | 'elevenlabs'`
- `src/lib/ai/dashscope-tts.ts:266` — import statement buried 266 lines into file

## Proposed Solutions

- Change StockVoice.provider to `'dashscope' | 'elevenlabs'`
- Move import to top of dashscope-tts.ts

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-24 | Created from code review | TypeScript reviewer L1, M5 |
