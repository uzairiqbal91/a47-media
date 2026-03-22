---
title: "Wizard Step Navigation Kills In-Flight Content Generation"
category: ui-bugs
severity: high
components:
  - /src/components/ui/wizard-accordion.tsx
  - /src/components/wizard/ContentWizard.tsx
  - /src/components/wizard/Step6GenerateContent.tsx
symptoms:
  - "Content generation appears to stop when user navigates to previous steps"
  - "Returning to Step 6 triggers new generation creating duplicate versions"
  - "Progress indicators disappear when navigating away from Generate step"
tags:
  - react-lifecycle
  - component-unmount
  - async-operations
  - framer-motion
  - wizard-ux
  - keep-alive
stack: React 18, Framer Motion (motion/react), Next.js 14
date_solved: 2026-02-27
archived_date: 2026-03-22
archive_reason: "Superseded by PR #136. The handleStepClick guard approach described here was replaced by read-only navigation + Change button flow. keepAliveStepIds was extended from ['content'] to ['article', 'angles', 'storyboard', 'content']. Step 5 is incorrect: backward navigation no longer clears downstream data under any circumstances."
superseded_by: docs/solutions/ui-bugs/wizard-back-nav-keepalive-generation-state.md
---

# Wizard Step Navigation Kills In-Flight Content Generation

## Problem

When a user started content generation on Step 6 (Generate) and navigated to a previous step to review their selections, the generation appeared to stop. Returning to Step 6 showed a blank state and triggered a new generation, creating duplicate versions unnecessarily.

Users expected to browse previous steps (read-only) while generation continued in the background.

## Investigation

1. Traced the wizard accordion rendering in `wizard-accordion.tsx` -- uses `AnimatePresence` with conditional rendering: `{isActive && <Component />}`
2. When `isActive` becomes false (user clicks another step), the Step 6 component unmounts entirely
3. Step 6 has a cleanup effect that aborts all in-flight operations on unmount:
   ```typescript
   useEffect(() => {
     return () => {
       generationAbortRef.current?.abort()  // kills API request
     }
   }, [])
   ```
4. Additionally, `handleStepClick` in ContentWizard clears downstream wizard data (including `runId`) when navigating backward, which triggers a second abort effect
5. When user returns to Step 6, it remounts fresh with no content, and the auto-generate effect fires again

## Root Cause

Two interacting issues:

1. **Accordion conditional rendering**: `{isActive && <Step6 />}` destroys Step 6 when the user navigates away, triggering cleanup effects that abort the API request
2. **Back-navigation clears state**: `handleStepClick` always clears downstream data and resets `maxStepReached` when going backward, even during active generation

The wizard was designed assuming linear forward progression. The generation step violates this assumption by running long-lived background work that should survive navigation.

## Solution

### 1. Keep-Alive Rendering in WizardAccordion

Added a `keepAliveStepIds` prop. Steps in this list stay mounted (but hidden via CSS) when navigated away from:

```typescript
// wizard-accordion.tsx
interface WizardAccordionProps {
  // ...existing props
  keepAliveStepIds?: string[]
}

// Track which keep-alive steps have been rendered at least once
const renderedKeepAliveRef = useRef<Set<string>>(new Set())

// For each step in the map:
const isKeepAlive = keepAliveStepIds.includes(step.id)
if (isActive && isKeepAlive) {
  renderedKeepAliveRef.current.add(step.id)
}
const hasBeenRendered = renderedKeepAliveRef.current.has(step.id)

// Rendering logic:
{isKeepAlive && hasBeenRendered ? (
  // Always-mounted content: visible when active, hidden when not
  <div className={isActive ? 'border-t border-border' : 'hidden'}>
    {renderContent(step.id)}
  </div>
) : (
  // Normal steps: mount/unmount on expand/collapse
  <AnimatePresence initial={false}>
    {isActive && (
      <motion.div ...>{renderContent(step.id)}</motion.div>
    )}
  </AnimatePresence>
)}
```

### 2. Read-Only Browsing During Generation in ContentWizard

⚠️ **STALE — this approach was replaced in PR #136.** The `isGenerationInProgress` guard no longer exists. `handleStepClick` is now a pure index setter with no data-clearing logic at all. Clearing only happens via the Change button + confirmation dialog. See `superseded_by` doc.

```typescript
// ContentWizard.tsx — STALE, do not follow this pattern
const isContentStepActive = currentStep?.id === 'content'
const isGenerationInProgress = isContentStepActive &&
  (activeJobs.length > 0 || wizardData.runId)

const handleStepClick = useCallback((targetIndex: number) => {
  // ...existing checks...

  // If generation is in progress, allow read-only browsing
  if (isGenerationInProgress) {
    setCurrentStepIndex(targetIndex)
    return  // skip clearing downstream data
  }

  // Normal backward navigation (clear downstream data)
  // ...existing logic...
}, [steps, currentStepIndex, isGenerationInProgress])
```

Register the content step as keep-alive:

```tsx
<WizardAccordion
  keepAliveStepIds={['content']}
  // ...other props
/>
```

⚠️ **STALE** — `keepAliveStepIds` now includes `['article', 'angles', 'storyboard', 'content']`.

## How It Works Now

1. User starts generation on Step 6
2. Clicks a previous step to browse -- Step 6 stays mounted but hidden
3. Generation continues uninterrupted (no unmount, no abort, no state clearing)
4. User clicks back to Step 6 -- sees generation progress or completed result
5. ~~When no generation is active, backward navigation works as before (clears downstream data)~~ **STALE** — backward navigation never clears data. Use the Change button to intentionally restart a step.

## Prevention

- **Decouple UI visibility from component lifecycle**: For steps with long-running background work, use CSS visibility (`hidden`) instead of conditional rendering
- **Conditional cleanup**: Only abort on unmount if the component is truly being destroyed (e.g., leaving the wizard), not just hidden
- **State management outside components**: Consider moving generation state to a store (Context, Zustand) so it survives component unmounts
- **Code review flag**: Any `{condition && <Component />}` pattern where the component has async effects should be reviewed for unmount safety

## Related

- [Fire-and-forget hero image generation](../architecture-decisions/fire-and-forget-hero-image-generation.md) -- polling hook with proper unmount handling
- [DashScope T2I fire-and-forget polling](../integration-issues/dashscope-t2i-storyboard-images-fire-and-forget-polling.md) -- similar async pattern
- [HeyGen polling false timeout](../ui-bugs/heygen-polling-false-timeout-error.md) -- polling timeout mistakes
- [Worker stale status blocking concurrency](../logic-errors/worker-reporterror-missing-status-update-blocks-concurrency.md) -- background worker status issues
