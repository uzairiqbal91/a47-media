---
title: Atomic Credit System with Postgres Functions
date: 2026-02-22
category: architecture-decisions
tags:
  - credits
  - supabase
  - postgres-functions
  - race-conditions
  - atomic-operations
  - cte-migrations
  - next-dynamic-import
  - router-refresh
  - openrouter
  - onboarding
severity: high
component: credits, content-generation, content-refinement, dashboard, help-chatbot
symptoms:
  - No mechanism to track or limit content generation usage
  - Sidebar View Docs button non-functional
  - New users had no guided onboarding
  - No interactive help system
status: resolved
related_files:
  - src/app/api/runs/[id]/content/route.ts
  - src/app/api/runs/[id]/content/refine/route.ts
  - src/app/api/credits/route.ts
  - src/app/api/help/chat/route.ts
  - src/app/dashboard/layout.tsx
  - src/app/dashboard/page.tsx
  - src/components/wizard/Step7GenerateContent.tsx
  - src/components/dashboard/OnboardingChecklist.tsx
  - src/components/dashboard/DashboardNav.tsx
  - src/components/help/FAQChatWidget.tsx
  - src/lib/ai/help-prompts.ts
  - src/app/dashboard/help/page.tsx
---

# Atomic Credit System with Postgres Functions

> **Superseded implementation — read this first.** The core decision here (do credit
> arithmetic inside Postgres functions, never read-then-write in application code) is still how
> this codebase works. The *specific functions* this doc documents are not.
>
> This doc describes `deduct_credit` / `refund_credit` — the **singular**, flat one-credit pair
> (`supabase/baseline/0001_public_schema.sql:308` and `:853`). They take no amount, no
> `p_dedupe_id`, and no `p_video_gen_id`, and **no code calls them any more**. Every live credit
> call site uses the **plural** `deduct_credits` / `refund_credits` (`:338` and `:876`), which
> carry a variable amount plus the dedupe/idempotency keys the singular pair lacks. The
> near-identical names are a genuine trap — absorbing the singular pair's behaviour and applying
> it to the plural one will mislead you in both directions.
>
> The run-based generation flow this doc was written against (`runs/[id]/content`, the wizard
> steps in `related_files`) has since been removed in favour of the agent pipeline, so those
> paths no longer resolve.
>
> For the current pattern:
> [`credit-based-billing-ai-video-generation`](../architecture-issues/credit-based-billing-ai-video-generation.md)
> (mechanism), and
> [`a-one-shot-refund-guard-cannot-serve-two-mutually-exclusive-refunds`](../conventions/a-one-shot-refund-guard-cannot-serve-two-mutually-exclusive-refunds.md)
> (the plural refund guard's one-shot limit). Kept for the architectural rationale, not as an
> implementation reference.

## Problem

The platform had three interconnected gaps:

1. **No credit-based access control**: Content generation had no cost model, allowing unbounded consumption with no business model enforcement.
2. **Poor onboarding & discoverability**: New users had no guided introduction. The sidebar "View Docs" button was non-functional.
3. **No interactive help**: Only static documentation existed; no conversational support.

## Root Cause

Credits infrastructure existed in the database (`credits` and `credit_transactions` tables) but was never wired into the content generation flow. The default balance was 50 (too low), no deduction logic existed, and the header balance display was cosmetic. The onboarding and help systems simply hadn't been built.

## Solution

### 1. Atomic Credit Deduction via Postgres Functions

Created `SECURITY DEFINER` Postgres functions for race-condition-safe credit operations:

```sql
CREATE OR REPLACE FUNCTION deduct_credit(
  p_publisher_id UUID,
  p_run_id UUID DEFAULT NULL,
  p_description TEXT DEFAULT 'Content generation'
) RETURNS INTEGER AS $$
DECLARE
  v_new_balance INTEGER;
BEGIN
  UPDATE credits
  SET balance = balance - 1, updated_at = now()
  WHERE publisher_id = p_publisher_id AND balance > 0
  RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Insufficient credits' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'deduction', -1, p_description, p_run_id, v_new_balance);

  RETURN v_new_balance;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
```

**Why Postgres functions over application middleware**: Atomic guarantees are impossible at the application layer. Two concurrent requests can both check balance, both see sufficient credits, and both deduct. The `UPDATE...WHERE balance > 0` with row-level locking prevents this natively.

**Calling from API routes** (requires `createServiceClient()` for PostgREST access):

```typescript
const serviceClient = await createServiceClient()
const { data, error } = await serviceClient.rpc('deduct_credit', {
  p_publisher_id: run.publisher_id,
  p_run_id: runId,
  p_description: `Content generation: ${format.spec_name}`
})

if (error) {
  return NextResponse.json(
    { error: 'Insufficient credits. You need at least 1 credit to generate content.' },
    { status: 402 }
  )
}
```

### 2. CTE-Based Migration for Bumping Existing Users

Bumping existing users requires capturing pre-update balances for the transaction audit trail. A naive `UPDATE` then `INSERT...WHERE balance < 1000` fails because the UPDATE already changed the values.

```sql
WITH bumped AS (
  UPDATE credits
  SET balance = 1000, updated_at = now()
  WHERE balance < 1000
  RETURNING publisher_id, balance AS new_balance,
    (1000 - (balance + 1)) AS bonus_amount  -- pre-bump delta
)
INSERT INTO credit_transactions (publisher_id, type, amount, description, balance_after)
SELECT publisher_id, 'bonus', bonus_amount,
  'Welcome bonus: credits increased to 1000', new_balance
FROM bumped;
```

**Key pattern**: The CTE captures pre-mutation state in a single atomic transaction. Both operations commit or neither does.

### 3. Deduct-Before-Call + Refund-On-Failure Pattern

Credits are deducted BEFORE the expensive AI call, with a refund in the catch block:

```typescript
// Deduct first
const { error: deductError } = await serviceClient.rpc('deduct_credit', { ... })
if (deductError) return NextResponse.json({ error: 'Insufficient credits' }, { status: 402 })

try {
  const aiResponse = await callOpenRouter(systemPrompt, userPrompt, { ... })
  // ... save content ...
  return NextResponse.json({ success: true, data: refined })
} catch (error) {
  // Refund on failure
  await serviceClient.rpc('refund_credit', {
    p_publisher_id: run.publisher_id,
    p_run_id: runId,
    p_description: 'Generation failed - refund'
  })
  throw error
}
```

This prevents both free usage (deduct after) and permanent credit loss (no refund).

### 4. 402 Status + Soft Block UI

The API returns HTTP 402 for insufficient credits. The frontend detects this distinctly from generic errors:

```typescript
// Step7GenerateContent.tsx
const [insufficientCredits, setInsufficientCredits] = useState(false)

if (!response.ok) {
  const errorData = await response.json().catch(() => ({}))
  if (response.status === 402) {
    setInsufficientCredits(true)
  }
  throw new Error(errorData.error || 'Failed to generate content')
}
```

When `insufficientCredits` is true: branded banner shown, generate/regenerate/refinement buttons disabled, user can still view existing content.

### 5. router.refresh() for Header Balance Sync

After successful generation or refinement, `router.refresh()` re-runs the server layout component to re-fetch the credit balance:

```typescript
updateWizardData({ content: contentData })
router.refresh() // Re-triggers layout server fetch, updates header balance
```

This keeps server and client state synchronized without custom sync logic or full page reload.

### 6. Multi-Turn Chatbot via Direct OpenRouter Call

The shared `callOpenRouter()` only supports single system+user prompts. The chatbot route builds the full messages array directly:

```typescript
// /api/help/chat/route.ts
const messages = [
  { role: 'system', content: FAQ_CHATBOT_SYSTEM_PROMPT },
  ...history.slice(-10).map((msg) => ({
    role: msg.role,
    content: msg.content,
  })),
  { role: 'user', content: message.trim() },
]

const response = await fetch(OPENROUTER_API_URL, {
  method: 'POST',
  headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, ... },
  body: JSON.stringify({ model: 'anthropic/claude-haiku-4-5-20251001', messages, ... }),
})
```

### 7. Dynamic Import for Layout-Persistent Widget

The FAQChatWidget is loaded via `next/dynamic` with `ssr: false` in the server component layout, ensuring it persists across page navigations without being in the initial bundle:

```typescript
// dashboard/layout.tsx (server component)
const FAQChatWidget = dynamic(
  () => import('@/components/help/FAQChatWidget').then(mod => mod.FAQChatWidget),
  { ssr: false }
)
```

## Key Decisions

| Decision | Why | Tradeoff |
|----------|-----|----------|
| Postgres `SECURITY DEFINER` functions for credits | Atomic guarantees impossible at app layer | Business logic in SQL (harder to test) |
| 402 status for insufficient credits | Distinct from 400/500, enables specific UI | Not all clients expect 402 |
| CTE for migration | Prevents cascading UPDATE/INSERT bug | More complex SQL syntax |
| `router.refresh()` over manual re-fetch | Keeps server layout as source of truth | Full layout re-render (minor perf cost) |
| Separate chat route vs extending `callOpenRouter()` | Different contract (messages array vs single prompt) | Minor code duplication |
| `next/dynamic` in server layout | Widget persists across navigations + client-only | Unusual pattern, requires understanding |

## Prevention Strategies

### For Future Credit-Consuming Features

1. **Always use Postgres functions** for deduction/refund. Never check-then-update at app layer.
2. **Always deduct before expensive calls**, refund in catch block.
3. **Always return 402** for insufficient credits, not 400 or 500.
4. **Always call `router.refresh()`** after mutations that affect server-fetched layout data.
5. **Always use CTEs** when an INSERT depends on pre-UPDATE state in the same transaction.

### Common Pitfalls

| Pitfall | Why It Fails | Correct Approach |
|---------|-------------|-----------------|
| SELECT balance, then UPDATE if sufficient | Race condition under concurrent load | Single atomic `UPDATE...WHERE balance > 0 RETURNING` |
| UPDATE then INSERT...WHERE old_condition | UPDATE already changed the condition | CTE captures pre-update state |
| Deduct after AI call | Timeout = free usage | Deduct before, refund on failure |
| Generic 500 for credit errors | Frontend can't show specific UI | Use 402 Payment Required |
| Direct import of client component in server layout | Hydration error | `next/dynamic` with `ssr: false` |

## Related Documentation

- **Origin brainstorm**: [docs/brainstorms/2026-02-22-help-onboarding-credits-brainstorm.md](../../brainstorms/2026-02-22-help-onboarding-credits-brainstorm.md)
- **Implementation plan**: [docs/plans/2026-02-22-feat-help-onboarding-credits-plan.md](../../plans/2026-02-22-feat-help-onboarding-credits-plan.md)
- **Prior credits issue**: [docs/solutions/ui-bugs/settings-command-center-cosmetic-ui-without-persistence.md](../ui-bugs/settings-command-center-cosmetic-ui-without-persistence.md) - documented the hardcoded "50" balance issue this feature resolves
- **Auth guard patterns**: [docs/solutions/security-issues/video-studio-monolith-security-refactor.md](../security-issues/video-studio-monolith-security-refactor.md) - session-based identity verification pattern reused here
