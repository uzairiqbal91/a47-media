---
status: complete
priority: p2
issue_id: "048"
tags: [code-review, wizard-overhaul, react, polling]
dependencies: ["041"]
---

# Polling Stale Closure + Missing Visibility Listener

## Problem Statement

The plan's polling hook uses `setInterval` but doesn't address stale closures (the interval callback captures state values at mount time) or visibility-gated polling (polling should pause when the browser tab is hidden to save resources and API calls).

## Findings

- **Source**: Races Reviewer, Performance Oracle
- `setInterval` callbacks capture variables from their closure scope — if job state changes, the callback still sees the old value
- Without `document.hidden` check, polling continues when the tab is in the background (wasting API calls)
- Without `visibilitychange` listener, polling doesn't resume immediately when tab becomes visible
- These issues cause: unnecessary API load, stale state in callbacks, delayed status updates when returning to tab

## Proposed Solutions

1. **Use `useRef` for mutable state in polling callbacks** to avoid stale closures. Or use a fresh `setTimeout` chain instead of `setInterval`.
2. **Add visibility-gated polling:**
   ```typescript
   useEffect(() => {
     const handleVisibility = () => {
       if (document.hidden) clearInterval(intervalRef.current);
       else intervalRef.current = setInterval(poll, INTERVAL);
     };
     document.addEventListener('visibilitychange', handleVisibility);
     return () => document.removeEventListener('visibilitychange', handleVisibility);
   }, []);
   ```
3. **Use recursive `setTimeout`** instead of `setInterval` — each poll schedules the next one, avoiding overlap and stale closures.
- **Effort**: Small (pattern change in poller hook)

## Acceptance Criteria

- [ ] Polling callback always reads current state (no stale closures)
- [ ] Polling pauses when browser tab is hidden
- [ ] Polling resumes when tab becomes visible
- [ ] No overlapping poll requests

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Prefer recursive setTimeout over setInterval to avoid stale closures and overlapping polls |
