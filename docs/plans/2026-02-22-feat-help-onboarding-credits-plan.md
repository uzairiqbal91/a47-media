---
title: "feat: Help Page, Onboarding Checklist, Credits Auto-Deduction & FAQ Chatbot"
type: feat
status: active
date: 2026-02-22
origin: docs/brainstorms/2026-02-22-help-onboarding-credits-brainstorm.md
---

# Help Page, Onboarding Checklist, Credits Auto-Deduction & FAQ Chatbot

## Overview

Four connected features that improve the new-user experience and activate usage tracking:

1. **Wire View Docs button** — link sidebar button to existing `/dashboard/help` page
2. **Onboarding checklist** — dashboard card with 2 data-driven tasks for first-time users
3. **Credits system** — raise default to 1,000, auto-deduct per content output, soft block at zero
4. **AI FAQ chatbot** — floating widget on all dashboard pages, powered by OpenRouter

All key decisions were resolved in the brainstorm (see brainstorm: `docs/brainstorms/2026-02-22-help-onboarding-credits-brainstorm.md`).

---

## Problem Statement / Motivation

- The "View Docs" sidebar button does nothing — users who seek help hit a dead end
- New users have no guided path through the platform's core loop (Lens → Content)
- The credits system exists in the database (tables, API, header display) but has no enforcement — content generation is unlimited and untracked
- Users have no quick way to get help without leaving their current context

---

## Proposed Solution

### Phase 1: Foundation (Database + View Docs Fix)

**1a. Wire View Docs Button**

Wrap the button in a `<Link>` in both expanded sidebar and mobile sheet views.

```
src/components/dashboard/DashboardNav.tsx
```

- Expanded desktop: wrap existing `<Button>` in `<Link href="/dashboard/help">`
- Mobile sheet: same treatment, plus close the sheet `onOpenChange(false)` on click
- Collapsed sidebar: add a `HelpCircle` icon link at the bottom (icon already imported but unused at line 18)

**1b. Update Help Page Content**

Fix outdated content in the existing help page before it feeds the chatbot:

```
src/app/dashboard/help/page.tsx
```

- Change "7 steps" → "6 steps" (Step 5 Narrative Style was removed)
- Fix navigation references: "Dashboard → Articles" → "My Library", "Dashboard → History" → "My Library"
- Align product naming with "A47 Media Workbench"

**1c. Database Migration: Credits**

```sql
-- Migration: update_credits_default_and_bump_existing

-- 1. Change column default from 50 to 1000
ALTER TABLE credits ALTER COLUMN balance SET DEFAULT 1000;

-- 2. Record bonus transactions AND bump balances atomically using a CTE
-- The CTE captures pre-bump balances before the UPDATE modifies them
WITH to_bump AS (
  SELECT publisher_id, balance AS old_balance
  FROM credits
  WHERE balance < 1000
),
bumped AS (
  UPDATE credits
  SET balance = 1000, updated_at = now()
  FROM to_bump
  WHERE credits.publisher_id = to_bump.publisher_id
  RETURNING credits.publisher_id, to_bump.old_balance
)
INSERT INTO credit_transactions (publisher_id, type, amount, description, balance_after, created_at)
SELECT publisher_id, 'bonus', 1000 - old_balance, 'Welcome credit upgrade', 1000, now()
FROM bumped;
```

**1d. Atomic Credit Deduction Function**

Create a Postgres function for safe, atomic credit deduction. This prevents race conditions (two tabs generating simultaneously) and ensures the audit trail is always consistent.

```sql
-- Migration: create_deduct_credit_function

CREATE OR REPLACE FUNCTION deduct_credit(
  p_publisher_id UUID,
  p_run_id UUID DEFAULT NULL,
  p_description TEXT DEFAULT 'Content generation'
)
RETURNS INTEGER AS $$
DECLARE
  v_new_balance INTEGER;
BEGIN
  -- Atomic: check + deduct in one statement, row-level lock prevents races
  UPDATE credits
  SET balance = balance - 1, updated_at = now()
  WHERE publisher_id = p_publisher_id AND balance > 0
  RETURNING balance INTO v_new_balance;

  -- If no row updated, balance was 0
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Insufficient credits' USING ERRCODE = 'P0001';
  END IF;

  -- Record the transaction
  INSERT INTO credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'deduction', -1, p_description, p_run_id, v_new_balance);

  RETURN v_new_balance;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
```

Key design choices (see brainstorm):
- **Deduct BEFORE generation**: if AI call fails, issue a refund transaction. This is safer than deducting after (race condition window) (SpecFlow Q1 recommendation)
- **Row-level lock via UPDATE...WHERE**: prevents concurrent deductions from overdrawing
- **SECURITY DEFINER**: function runs with owner privileges, so RLS bypass is handled at the function level

**1e. Credit Refund Function**

For when content generation fails after deduction:

```sql
CREATE OR REPLACE FUNCTION refund_credit(
  p_publisher_id UUID,
  p_run_id UUID DEFAULT NULL,
  p_description TEXT DEFAULT 'Generation failed - refund'
)
RETURNS INTEGER AS $$
DECLARE
  v_new_balance INTEGER;
BEGIN
  UPDATE credits
  SET balance = balance + 1, updated_at = now()
  WHERE publisher_id = p_publisher_id
  RETURNING balance INTO v_new_balance;

  INSERT INTO credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'refund', 1, p_description, p_run_id, v_new_balance);

  RETURN v_new_balance;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
```

**1f. Update Credits API Default**

```
src/app/api/credits/route.ts
```

Change the auto-initialization default from `balance: 50` to `balance: 1000` (line ~25).

---

### Phase 2: Credits Enforcement

**2a. Server-Side Credit Check + Deduction in Content Generation**

```
src/app/api/runs/[id]/content/route.ts
```

Add credit deduction at the top of the POST handler, BEFORE any AI calls:

```typescript
// 1. Deduct credit atomically
const serviceClient = await createServiceClient()
const { data: deductResult, error: deductError } = await serviceClient.rpc('deduct_credit', {
  p_publisher_id: user.id,
  p_run_id: id,
  p_description: `Content generation: ${formatSpec?.name || 'Unknown format'}`
})

if (deductError) {
  // Insufficient credits or DB error
  return NextResponse.json(
    { error: 'Insufficient credits. You need at least 1 credit to generate content.' },
    { status: 402 }
  )
}

// 2. Proceed with AI generation...
// 3. If generation fails, refund:
const { error: refundError } = await serviceClient.rpc('refund_credit', {
  p_publisher_id: user.id,
  p_run_id: id,
  p_description: `Generation failed - refund: ${formatSpec?.name || 'Unknown format'}`
})
```

**2b. Server-Side Credit Check + Deduction in Content Refinement**

```
src/app/api/runs/[id]/content/refine/route.ts
```

Same pattern as 2a. Each refinement creates a new content output version, so it costs 1 credit (see brainstorm: per content_output decision).

Description includes preset name: `"Content refinement: Carousel 10 (Shorter)"`

**2c. Soft Block UI (Frontend)**

When the content generation API returns `402`, the wizard Step 7 component shows a friendly message instead of an error:

```
src/components/wizard/Step7GenerateContent.tsx (or equivalent)
```

- Detect 402 status from the API response
- Show banner: "You've used all your credits. Contact us to get more." with a link to `/dashboard/settings?tab=billing`
- Disable the "Generate" button and all refinement preset buttons
- User can still view previously generated content, navigate the app, etc.

**2d. Header Balance Sync**

After content generation or refinement succeeds, call `router.refresh()` to trigger the layout server component to re-fetch the credit balance. This is the simplest approach and aligns with Next.js patterns (SpecFlow Q3 recommendation).

```
src/components/wizard/Step7GenerateContent.tsx
```

After successful generation: `router.refresh()` — this re-runs the layout's server-side data fetch, updating the header credit balance prop.

---

### Phase 3: Onboarding Checklist

**3a. Onboarding Checklist Component**

```
src/components/dashboard/OnboardingChecklist.tsx (new)
```

A card component with:
- Progress indicator (e.g., "1 of 2 complete")
- Two task rows, each with: checkbox icon (filled/empty), task title, description, and a CTA button linking to the relevant page
- Task 1: "Create your House Lens" → links to `/dashboard/lens`
- Task 2: "Generate your first content" → links to `/dashboard/create`
- Styling matches existing dashboard card pattern: `rounded-lg border p-5` with semantic tokens

Completion detection (data-driven, no manual tracking):
- **Has lens**: `lenses` table `count > 0` where `publisher_id = user.id` (already fetched in layout)
- **Has completed run**: `runs` table `count > 0` where `publisher_id = user.id AND status = 'completed'`

**3b. Dashboard Page Integration**

```
src/app/dashboard/page.tsx
```

- Add a `hasCompletedRun` check (query `runs` with status = 'completed' count)
- Replace the existing "No Lens Prompt" card (lines ~157-176) with the new `<OnboardingChecklist>` component
- The checklist subsumes the old single-task prompt (SpecFlow Q7 recommendation)
- Only render when `!hasLens || !hasCompletedRun` — existing users who already completed both tasks never see it
- No manual dismiss button — auto-hides when both tasks are complete (see brainstorm)

---

### Phase 4: AI FAQ Chatbot

**4a. Chat API Route**

```
src/app/api/help/chat/route.ts (new)
```

POST endpoint:
- Auth check (standard pattern)
- Request body: `{ message: string, history: Array<{ role: 'user' | 'assistant', content: string }> }`
- System prompt: condensed platform knowledge (~1500 tokens) covering the 6-step wizard, House Lens, formats, refinements, templates, automations, and common troubleshooting
- Use `callOpenRouter()` with a fast/cheap model (e.g., `anthropic/claude-haiku-4-5-20251001` for speed and cost)
- Response: `{ reply: string }`
- Guardrail in system prompt: "Only answer questions about the A47 Media Workbench platform. For off-topic questions, politely redirect."

**4b. Chatbot System Prompt**

```
src/lib/ai/help-prompts.ts (new)
```

Export a `FAQ_CHATBOT_SYSTEM_PROMPT` constant containing:
- Platform overview (what A47 Media Workbench does)
- 6-step content wizard explanation
- House Lens concept and setup
- Available formats (text, carousel, infographic, audio, video)
- Refinement presets (Shorter, Longer, Casual, Formal, Add Data, More Story)
- Template system basics
- Automation basics
- Credits system explanation
- Common troubleshooting (generation failures, image loading, etc.)

Keep under ~1500 tokens. Add to barrel export in `src/lib/ai/index.ts`.

**4c. Floating Chat Widget**

```
src/components/help/FAQChatWidget.tsx (new)
```

A floating button (bottom-right, `fixed bottom-6 right-6 z-50`) that toggles a chat panel:

- **Collapsed state**: circular button with `MessageCircle` icon
- **Expanded state**: panel (~400px wide, ~500px tall) with:
  - Header: "Help Assistant" + close button
  - Message list (scrollable, auto-scroll to bottom)
  - Input field + send button
  - Typing indicator (animated dots) while waiting for AI response
- Click-outside to close (same pattern as `NotificationBell.tsx`)
- Non-streaming responses (use standard `callOpenRouter()`)
- `useState` for messages array — session-only, no persistence (see brainstorm)

**4d. Layout Integration**

```
src/app/dashboard/layout.tsx
```

Add `<FAQChatWidget />` inside the layout so it persists across page navigations within the dashboard (SpecFlow Q6 recommendation). Lazy-load the component with `dynamic(() => import(...), { ssr: false })` to avoid bundle size impact on initial page load.

---

## Technical Considerations

### Architecture
- **Postgres functions** (`deduct_credit`, `refund_credit`) handle atomicity at the DB level — no application-level race conditions possible
- **SECURITY DEFINER** on functions bypasses RLS internally, but `.rpc()` calls still go through PostgREST — use `createServiceClient()` to ensure execution permission
- **Chatbot in layout** ensures state persists across dashboard navigation without needing a state management library

### Performance
- Chatbot component lazy-loaded (`next/dynamic` with `ssr: false`) — zero impact on initial bundle
- Credit deduction adds one Postgres function call (~5ms) to the content generation flow — negligible
- Chatbot uses a fast model (Haiku) to minimize latency and cost per message
- Onboarding checklist adds one additional count query to the dashboard page load — negligible

### Security
- Credit checks enforced **server-side** in both `/api/runs/[id]/content` and `/api/runs/[id]/content/refine` — cannot be bypassed from the client (SpecFlow Gap 12)
- Chatbot system prompt instructs the model to only answer platform questions — mitigates prompt injection attempts (SpecFlow Gap 13)
- No user data passed to chatbot — only platform knowledge in the system prompt

---

## System-Wide Impact

- **Content generation routes** (`/api/runs/[id]/content/route.ts`, `/api/runs/[id]/content/refine/route.ts`): Modified to add credit deduction + refund on failure
- **Dashboard page** (`/app/dashboard/page.tsx`): Onboarding card replaces existing "No Lens Prompt"
- **Dashboard layout** (`/app/dashboard/layout.tsx`): Chatbot widget added
- **Sidebar** (`DashboardNav.tsx`): View Docs button wired + collapsed-mode help icon
- **Credits API** (`/api/credits/route.ts`): Default changed from 50 to 1000
- **Help page** (`/app/dashboard/help/page.tsx`): Content fixes (7→6 steps, navigation labels)
- **New files**: `OnboardingChecklist.tsx`, `FAQChatWidget.tsx`, `help-prompts.ts`, `/api/help/chat/route.ts`
- **New DB objects**: 2 Postgres functions, 1 migration (credit default + existing user bump)

---

## Acceptance Criteria

### Phase 1: Foundation
- [x] "View Docs" button in sidebar navigates to `/dashboard/help` (desktop expanded + collapsed icon + mobile)
- [x] Help page content updated (6 steps, correct navigation labels)
- [x] Credits table default changed to 1000 (both column default and API auto-init)
- [x] Existing users with balance < 1000 bumped to 1000 with `bonus` transaction recorded
- [x] `deduct_credit()` and `refund_credit()` Postgres functions created and tested

### Phase 2: Credits Enforcement
- [x] Content generation deducts 1 credit before AI call, refunds on failure
- [x] Content refinement deducts 1 credit before AI call, refunds on failure
- [x] API returns 402 when credits = 0 (not a generic 500)
- [x] Transaction records include format name and preset name in description
- [x] Wizard Step 7 shows soft block message on 402 with link to billing
- [x] Generate and refinement buttons disabled when 0 credits
- [x] Header credit balance updates after generation/refinement via `router.refresh()`
- [ ] Concurrent generation in two tabs does not overdraw credits (atomic function test)

### Phase 3: Onboarding
- [x] Onboarding checklist card appears on dashboard for users missing lens or completed run
- [x] Checklist shows correct completion state (filled checkbox for completed tasks)
- [x] Task CTAs link to correct pages (`/dashboard/lens`, `/dashboard/create`)
- [x] Card does not appear for users who already have both lens and completed run
- [x] Card disappears after completing both tasks (on next dashboard visit)
- [x] Old "No Lens Prompt" card removed

### Phase 4: Chatbot
- [x] Floating chat bubble visible on all dashboard pages (bottom-right)
- [x] Clicking bubble opens chat panel, clicking outside or X closes it
- [x] User can type a question and receive an AI-generated answer about the platform
- [x] Typing indicator shown while waiting for response
- [x] Chat history preserved across page navigations within the dashboard
- [x] Chat history cleared on browser refresh (session-only)
- [x] Off-topic questions receive polite redirect response
- [x] Chatbot component lazy-loaded (not in initial bundle)

---

## Dependencies & Risks

| Risk | Impact | Mitigation |
|------|--------|------------|
| Credit deduction fails silently | Users generate free content | Atomic Postgres function with explicit error handling |
| AI generation fails after deduction | User loses credit without content | Automatic refund transaction in catch block |
| Chatbot gives inaccurate answers | User confusion, trust erosion | Keep system prompt focused, update when platform changes |
| Chatbot token cost | Unexpected API spend | Use Haiku model (~10x cheaper than Sonnet), monitor usage |
| Header balance out of sync | User sees stale balance | `router.refresh()` after generation; balance updates on next navigation regardless |

---

## Implementation Order

```
Phase 1 (Foundation)     → Phase 2 (Credits)     → Phase 3 (Onboarding) → Phase 4 (Chatbot)
├─ 1a. Wire View Docs    ├─ 2a. Content deduction ├─ 3a. Checklist comp  ├─ 4a. Chat API
├─ 1b. Fix help content  ├─ 2b. Refine deduction  ├─ 3b. Dashboard integ ├─ 4b. System prompt
├─ 1c. DB migration      ├─ 2c. Soft block UI     └────────────────────  ├─ 4c. Chat widget
├─ 1d. deduct_credit()   ├─ 2d. Header sync                              └─ 4d. Layout integ
├─ 1e. refund_credit()   └─────────────────────
└─ 1f. API default
```

Phases 3 and 4 are independent of each other and could be built in parallel.

---

## Sources & References

### Origin
- **Brainstorm document:** [docs/brainstorms/2026-02-22-help-onboarding-credits-brainstorm.md](../brainstorms/2026-02-22-help-onboarding-credits-brainstorm.md) — Key decisions: per-content-output credit deduction, dashboard checklist (2 tasks), AI-powered FAQ chatbot as floating widget, soft block at 0 credits

### Internal References
- Sidebar nav: `src/components/dashboard/DashboardNav.tsx` (View Docs button at line ~126)
- Dashboard page: `src/app/dashboard/page.tsx` (No Lens Prompt at lines ~157-176)
- Dashboard layout: `src/app/dashboard/layout.tsx` (credits fetch at lines 21-24)
- Credits API: `src/app/api/credits/route.ts` (auto-init with default balance)
- Content generation: `src/app/api/runs/[id]/content/route.ts`
- Content refinement: `src/app/api/runs/[id]/content/refine/route.ts`
- Header display: `src/components/dashboard/DashboardHeader.tsx` (Zap icon + balance)
- NotificationBell pattern: `src/components/notifications/NotificationBell.tsx` (floating dropdown reference)
- OpenRouter client: `src/lib/ai/openrouter.ts` (`callOpenRouter()`)
- Help page: `src/app/dashboard/help/page.tsx`

### Institutional Learnings
- Credits implementation gotchas: `docs/solutions/ui-bugs/settings-command-center-cosmetic-ui-without-persistence.md` — must `await createServiceClient()`, handle PGRST116 for missing rows
- Auth guard pattern: `docs/solutions/security-issues/video-studio-monolith-security-refactor.md` — always extract user from session, never from request body
