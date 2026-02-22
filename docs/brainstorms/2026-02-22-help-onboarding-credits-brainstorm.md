# Help, Onboarding & Credits System

**Date**: 2026-02-22
**Status**: brainstorm
**Complexity**: medium

---

## What We're Building

Three connected features that improve the new-user experience and introduce usage tracking:

### 1. Fix View Docs Button
Wire the existing sidebar "View Docs" button to `/dashboard/help`. Currently the button exists in `DashboardNav.tsx` but has no link.

### 2. Onboarding Checklist (Dashboard Card)
A card on the main dashboard page for first-time users with two tasks:
- **Create your House Lens** — links to `/dashboard/lens`
- **Generate your first content** — links to `/dashboard/create`

The card auto-hides/dismisses once both tasks are completed. Progress is tracked against real data (does the user have a lens? do they have a completed run?).

### 3. Credits System (Activate & Auto-Deduct)
The database already has `credits` and `credit_transactions` tables. Changes needed:
- **Raise default** from 50 to 1,000 credits for new users
- **Bump existing users** to 1,000 (keep balance if already higher)
- **Auto-deduct 1 credit per content output** — each version of content costs 1 credit (initial generation + each refinement)
- **Soft block at 0 credits** — block content generation with friendly message + upgrade CTA; user can still browse, view history, edit settings
- **Balance display** — already in the header (Zap icon), no additional in-wizard display needed

### 4. AI FAQ Chatbot (Floating Widget)
A floating chat bubble (bottom-right corner) available on every dashboard page:
- Powered by Claude via OpenRouter with help content baked into the system prompt
- Answers questions about platform features, workflow, troubleshooting
- No access to user data — just platform knowledge
- Conversational, natural language interface

---

## Why This Approach

**Onboarding checklist on dashboard** (not help page) because:
- Users see it immediately on login — no need to find the help page first
- Two focused tasks prevent overwhelm — just enough to demonstrate the core loop
- Data-driven completion (check lens existence + run completion) means no manual "mark as done"

**AI-powered chatbot** (not keyword search or RAG) because:
- Existing `callOpenRouter()` infrastructure makes this trivial to build
- Natural language handles phrasing variations that keyword search would miss
- Help content is small (~15 articles) — fits easily in a system prompt, no need for vector search
- Per-message cost is negligible with a fast/cheap model

**Per-content-output credit deduction** because:
- Each refinement creates a new version (real AI cost), so it's fair to charge per output
- Simple mental model: "1 credit = 1 piece of content"
- Header-only balance keeps the wizard flow clean and uncluttered

**Soft block at zero** because:
- Users can still access their existing content and settings
- Creates a natural upgrade moment without locking them out entirely

---

## Key Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Onboarding format | Interactive checklist card on dashboard | Low friction, visible on login, auto-dismisses |
| Checklist tasks | Create House Lens + Generate first content | Core loop only — avoid overwhelm |
| Credit default | 1,000 (up from 50) | Generous starter allowance |
| Existing user handling | Bump to 1,000, keep if higher | Fair to early adopters |
| Credit deduction trigger | Per content_output created | Each version = 1 credit (generation + refinements) |
| Zero-credit behavior | Soft block + upgrade CTA | Browse/view still works, generation blocked |
| Credit visibility in wizard | Header only (already exists) | Keep wizard flow clean |
| Help page changes | Wire View Docs button, keep existing content | Page is already built with FAQs + Getting Started |
| Chatbot approach | AI-powered (OpenRouter + system prompt) | Uses existing infra, handles natural language |
| Chatbot placement | Floating widget (bottom-right, all pages) | Always accessible without navigation |
| Chatbot scope | FAQ-only (no user data access) | Simple, safe, no privacy concerns |

---

## What Exists Today

| Component | Status | Location |
|-----------|--------|----------|
| Sidebar "View Docs" button | Exists, unlinked | `src/components/dashboard/DashboardNav.tsx` (line ~126) |
| Help page | Exists, 5 steps + 10 FAQs | `src/app/dashboard/help/page.tsx` |
| Credits table | Exists, default 50 | `credits` table (publisher_id, balance) |
| Credit transactions table | Exists | `credit_transactions` table (type, amount, related_run_id) |
| Credit balance in header | Exists | `DashboardHeader.tsx` (Zap icon → settings/billing) |
| Credits API | Exists | `GET /api/credits`, `GET /api/credits/transactions` |
| Content output tracking | Exists | `content_outputs` table (run_id, version_number, is_current) |
| Onboarding checklist | Does NOT exist | Needs new component + completion detection |
| FAQ chatbot | Does NOT exist | Needs new component + API route |

---

## Scope Boundaries

**In scope:**
- Wire View Docs button
- Onboarding checklist card (2 tasks, data-driven completion)
- Credit default change (50 → 1,000)
- One-time migration for existing users
- Auto-deduction on content output creation
- Soft block UI when credits = 0
- Floating FAQ chatbot widget
- Chat API route (OpenRouter + system prompt)

**Out of scope (for now):**
- Credit purchase / Stripe integration
- Context-aware assistant (knows user's current page/state)
- Guided tour overlays / tooltips
- Onboarding tasks beyond the two core ones
- Help page content rewrite
- Chat history persistence across sessions

---

## Open Questions

None — all key decisions resolved during brainstorming.
