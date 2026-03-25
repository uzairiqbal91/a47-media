---
status: complete
priority: p2
issue_id: "310"
tags: [code-review, performance, mission-control, frontend]
dependencies: []
---

# React Performance: Missing memo, Scroll Handler, Auto-Scroll

## Problem Statement

Three frontend performance issues in the workspace UI:
1. ContentFeedItem not wrapped in React.memo — every approve/reject re-renders all items
2. ContentFeed uses scroll event listener instead of IntersectionObserver — fires on every pixel
3. ChatPanel auto-scroll triggers on every RAF text delta, not just new messages

## Findings

- **Source**: Performance Oracle (P1-4, P2-5/6, P1-9)
- ContentFeedItem: `src/components/workspace/ContentFeedItem.tsx:88` — no React.memo
- ContentFeed: `src/components/workspace/ContentFeed.tsx:84-97` — scroll handler, no throttle
- ChatPanel: `src/components/workspace/ChatPanel.tsx:20-22` — scrollIntoView on every `[messages]` change

## Proposed Solutions

### Fix 1: Wrap ContentFeedItem in React.memo, stabilize onPublish callback
### Fix 2: Replace scroll listener with IntersectionObserver on sentinel element
### Fix 3: Only auto-scroll when message count increases (not content updates)

```typescript
// ChatPanel fix
const prevCountRef = useRef(0)
useEffect(() => {
  if (messages.length > prevCountRef.current) {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }
  prevCountRef.current = messages.length
}, [messages])
```

- **Effort**: Small (30 min total for all 3)

## Acceptance Criteria

- [ ] ContentFeedItem wrapped in React.memo
- [ ] onPublish callback stabilized with useCallback
- [ ] Infinite scroll uses IntersectionObserver
- [ ] Auto-scroll only triggers on new messages
