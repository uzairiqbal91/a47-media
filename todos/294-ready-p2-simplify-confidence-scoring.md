---
status: ready
priority: p2
issue_id: "294"
tags: [code-review, simplicity, plan-review, mission-control]
dependencies: []
---

# Simplify Confidence Scoring to Binary Pass/Fail

## Problem Statement

The plan proposes a 4-signal weighted composite score (text limits 25%, format spec 25%, TF-IDF lens overlap 25%, historical approval rate 25%). TF-IDF requires infrastructure that doesn't exist. Historical approval rate requires rejection data that doesn't exist. The plan's own Simplicity Reviewer insight (line 400) recommends binary pass/fail.

**Agents:** Code Simplicity Reviewer (S10)

## Proposed Solutions

### Option A: Binary pass/fail (Recommended)
```typescript
function scoreContent(output: ContentOutput): 'pass' | 'fail' {
  const fieldsPresent = checkRequiredFields(output);
  const withinLimits = checkTextLimits(output);
  return fieldsPresent && withinLimits ? 'pass' : 'fail';
}
```
- Pass = auto-approvable (if workspace has auto-approve enabled)
- Fail = needs review
- ~20 lines of code. Add TF-IDF and historical signals when you have operator rejection data.
- **Effort:** Negative (less work) | **Risk:** Low

## Acceptance Criteria

- [ ] Confidence scorer uses binary pass/fail (required fields + text limits)
- [ ] Plan updated to defer weighted scoring until rejection data exists
- [ ] Auto-approve disabled by default on all workspaces (operators enable when ready)

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Simplicity) | Don't build a tuning system before you have data to tune with |
