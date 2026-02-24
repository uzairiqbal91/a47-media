---
title: "Wizard UX Overhaul - Multi-Agent Code Review Resolution"
category: security-issues
severity: P1+P2
tags: [stale-closures, race-conditions, auth-guards, input-sanitization, polling, toast-management, render-purity, dead-code, centralized-config]
module: Wizard
symptom: "21 findings across security, stability, and code quality from multi-agent review of wizard UX overhaul (85 files, +5294/-841 lines)"
root_cause: "Large-scope refactor introduced subtle bugs: stale closures in async callbacks, missing auth guards on API routes, unsanitized user input, timer leaks, render-phase side effects, and dead code"
date_resolved: 2026-02-23
pr: "#44"
---

# Wizard UX Overhaul - Multi-Agent Code Review Resolution

## Problem

After completing a major wizard UX overhaul (PR #44: 85 files changed, +5294/-841 lines), a multi-agent code review identified 21 findings — 5 P1 (critical) and 16 P2 (important). The changes spanned the entire 6-step content creation wizard including new hooks, format configuration, card slider components, audio/video/image polling, and API routes.

## Investigation Steps

1. Ran parallel review agents: `kieran-typescript-reviewer`, `security-sentinel`, `performance-oracle`, `architecture-strategist`, `code-simplicity-reviewer`, `pattern-recognition-specialist`, `agent-native-reviewer`, `learnings-researcher`
2. Agents produced 21 todo files categorized by severity
3. P1 findings addressed first (security + stability blockers), then P2

## Solutions

### 1. Stale Closures in Async Callbacks (P1)

**Problem**: Zustand store values captured at render time became stale inside `setTimeout`/`setInterval` callbacks, causing polls to use outdated `runId` or `currentVersion`.

**Solution**: Use `getState()` to read Zustand store state directly inside async callbacks.

```typescript
// BAD: stale closure captures render-time value
const pollForVideo = async () => {
  const runId = wizardData.runId // stale after re-render
}

// GOOD: read fresh state at call time
const pollForVideo = async () => {
  const runId = useWizardStore.getState().runId // always current
}
```

**Rule**: Any async callback (setTimeout, setInterval, fetch .then) that reads store state MUST use `getState()` instead of the render-time variable.

### 2. Toast Ownership / Single-Producer Pattern (P1)

**Problem**: Multiple components created/dismissed toasts for the same operation, causing flickering and orphaned toasts.

**Solution**: Assign one component (the poller) as the single toast producer for its lifecycle.

```typescript
// Single producer owns the entire toast lifecycle
const toastId = `video-${runId}`

// Only the poller creates, updates, and dismisses
if (status === 'polling') toast.loading('Generating...', { id: toastId })
if (status === 'ready') toast.success('Done!', { id: toastId })
if (status === 'failed') toast.error('Failed', { id: toastId })
```

**Rule**: For any long-running operation with progress updates, designate ONE component as the toast owner. Other components must not create or dismiss that toast.

### 3. setTimeout Chains for Polling (P1)

**Problem**: `setInterval` for API polling caused overlapping requests when a poll took longer than the interval.

**Solution**: Use `setTimeout` chains — schedule next poll only after current one completes.

```typescript
// BAD: overlapping polls
const interval = setInterval(pollFn, 5000)

// GOOD: sequential chain
const pollFn = async () => {
  await doWork()
  if (!cancelled) {
    timeoutRef.current = setTimeout(pollFn, 5000)
  }
}
pollFn() // start first poll immediately
```

**Applied to**: `useImagePolling.ts`, `useVideoPolling.ts`

### 4. Monotonic Counter for Race Conditions (P1)

**Problem**: Audio preview cleanup ran for a previous instance after a new one started, clearing the new playback state.

**Solution**: Monotonic counter tags each instance; cleanup only acts if counter matches.

```typescript
const audioInstanceIdRef = useRef(0)

const playVoicePreview = useCallback((previewUrl: string, voiceId: string) => {
  const instanceId = ++audioInstanceIdRef.current
  const audio = new Audio(previewUrl)

  const cleanup = () => {
    // Only act if this is still the active instance
    if (audioInstanceIdRef.current !== instanceId) return
    setPreviewingVoice(null)
    previewAudioRef.current = null
  }

  audio.onended = cleanup
  audio.onerror = cleanup
  audio.play().catch(cleanup)
}, [previewingVoice])
```

### 5. Auth + Ownership Guards on API Routes (P1)

**Problem**: API routes for content generation, refinement, and storyboard lacked ownership verification — any authenticated user could operate on any run.

**Solution**: Add auth check + ownership verification at the top of every mutating API route.

```typescript
const { data: { user } } = await supabase.auth.getUser()
if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

const { data: run } = await supabase
  .from('runs')
  .select('publisher_id')
  .eq('id', runId)
  .single()

if (run.publisher_id !== user.id) {
  return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
}
```

**Applied to**: `/api/runs/[id]/content/route.ts`, `/api/runs/[id]/content/refine/route.ts`, `/api/runs/[id]/storyboard/route.ts`

### 6. Input Sanitization (P2)

**Problem**: User-provided text (custom refinement instructions) passed directly to AI prompts without sanitization.

**Solution**: Length limit + control character stripping at API boundary.

```typescript
const sanitized = rawInput
  .slice(0, 500)
  .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
  .trim()
```

### 7. Centralized Format Configuration (P2)

**Problem**: Format-related constants (carousel names, storyboard skip logic, aspect ratios) duplicated across multiple files.

**Solution**: Single source of truth at `/src/lib/wizard/format-config.ts`.

```typescript
export const CAROUSEL_FORMATS: string[] = [
  'Carousel 5', 'Carousel 7', 'Carousel 10', 'Quote Card', 'Single-page carousel',
]

export function isStoryboardExempt(formatCategory: string, specName: string): boolean {
  const f = formatCategory.toLowerCase()
  return f === 'text' || f === 'audio' || SKIP_STORYBOARD_ENTIRELY.includes(specName)
}

export const ASPECT_RATIO_DIMENSIONS: Record<string, { width: number; height: number }> = {
  '9:16': { width: 2160, height: 3840 },
  '1:1':  { width: 2160, height: 2160 },
  // ...
}
```

### 8. Render-Phase Purity (P2)

**Problem**: `CardSlider.tsx` mutated refs during render (setting `directionRef` and `prevIndexRef`), violating React's render purity requirement.

**Solution**: Move ref mutations to `useEffect`.

```typescript
// BAD: mutating refs during render
if (activeIndex !== prevIndexRef.current) {
  directionRef.current = activeIndex > prevIndexRef.current ? 1 : -1
  prevIndexRef.current = activeIndex
}

// GOOD: useEffect for side effects
useEffect(() => {
  if (activeIndex !== prevIndexRef.current) {
    directionRef.current = activeIndex > prevIndexRef.current ? 1 : -1
    prevIndexRef.current = activeIndex
  }
}, [activeIndex])
```

## Dead Code Removal (P2)

- Removed unused `VIDEO_TYPE_MAP` from `Step3SelectFormat.tsx`
- Removed empty refinement preset arrays (`audio: []`, `graphics: []`, `video: []`) — fallback already returns `[]`
- Removed `previewAudioRef` from `useAudioGeneration` return interface (never accessed externally)
- Removed redundant standalone cleanup effects from `useImagePolling` and `useVideoPolling` (main polling effect already handles cleanup via `cancelled` flag + `clearTimeout/clearInterval`)

## Prevention Strategies

### 1. Stale Closure Detection
- **Rule**: Any `useCallback`/`useEffect` with async operations that reads store state must use `getState()` pattern
- **Detection**: Grep for `useState` or store selectors referenced inside `setTimeout`/`setInterval`/`.then` callbacks
- **Test**: Write a test that changes store state between poll cycles and verifies the callback reads the new value

### 2. API Route Auth Checklist
- **Rule**: Every mutating API route must have `getUser()` + ownership check before any business logic
- **Detection**: Grep for `route.ts` files missing `auth.getUser()` calls
- **Test**: Call each API route with a different user's run ID and verify 403

### 3. Single Toast Producer
- **Rule**: One component per operation owns the toast lifecycle
- **Detection**: Search for `toast.` calls across components for the same operation
- **Test**: Trigger and cancel an operation rapidly; verify no orphaned toasts

### 4. Polling Safety
- **Rule**: Use `setTimeout` chains (not `setInterval`) for any polling that involves async I/O
- **Detection**: Grep for `setInterval` in polling code
- **Test**: Simulate slow API response (> poll interval) and verify no overlapping requests

### 5. Render Purity
- **Rule**: Never mutate refs or trigger side effects during React render phase
- **Detection**: Look for ref `.current =` assignments outside `useEffect`/`useCallback`/event handlers
- **Test**: Enable React StrictMode double-render and check for inconsistent behavior

### 6. replace_all Safety
- **Rule**: When using editor `replace_all` on function names, always verify import statements weren't corrupted
- **Symptom**: Build error `has no exported member named 'X'` after a rename
- **Prevention**: Rename in two steps: (1) update the import, (2) update usages — or use targeted edits instead of `replace_all`

## Cross-References

- [Wizard Component Refactoring: Type Safety & Duplication](../code-quality/wizard-component-refactoring-type-safety-duplication.md)
- [Inconsistent Error Sanitization and Auth Guards](./inconsistent-error-sanitization-and-auth-guards.md)
- [Wizard Right Panel Context Redesign](../architecture-decisions/wizard-right-panel-context-redesign.md)
- PR #44: feat/wizard-ux-overhaul (85 files, +5294/-841)

## Deferred Items

12 P2 items deferred for future work (architecture decisions, DB migrations, separate codebase):
- Mobile right-panel visibility (036, 049)
- Back-navigation during generation UX (034)
- Naming consistency for View suffix (035)
- Prompt injection defense depth (046)
- Video type card mapping (050)
- Audio TTS two-step tracking (051)
- AbortSignal in worker (053)
- Automation missing aspect ratio/video type (069, 070)
- Missing DB index on content_outputs.status (072)
- onRightPanelUpdate normalization (033)
