---
title: Help Assistant Knowledge Rebuild + Header Lens Pill Removal (ENG-123, ENG-124) - Plan
type: fix
date: 2026-07-25
topic: help-assistant-knowledge
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
linear: ENG-123, ENG-124
---

# Help Assistant Knowledge Rebuild + Header Lens Pill Removal - Plan

## Goal Capsule

- **Objective:** Stop the in-app Help Assistant from confidently telling users false things about the product, and make that class of drift a failing test rather than a silent lie. Separately, delete a vestigial header metric that surfaces an internal count to end users.
- **Product authority:** Andre. Scope settled 2026-07-25 across delivery shape, anti-rot architecture, surface coverage, audience tiering, positioning, retired-feature handling, escalation, and price-drift handling.
- **Authority hierarchy:** Product Contract governs behavior. Planning Contract governs how it is built. Where a Key Technical Decision appears to contradict a requirement, the requirement wins and the KTD is wrong.
- **Execution profile:** Two independent PRs off `main`, no ordering dependency between them. **PR A** = U1 (ENG-123, ~15-line deletion). **PR B** = U2–U7 (ENG-124). Within PR B, U2 is a verification step that can block a decision but not the build.
- **Stop conditions:** Stop and surface rather than guess if (a) U2 finds `PRICING_TIERS` disagrees with live Stripe — that is a business decision, not a code fix; (b) a feature area cannot be described accurately without reading generation code beyond this plan's file list; (c) the two-tier context injection would require trusting any client-supplied privilege signal.
- **Tail ownership:** No migrations, no env vars, no deploy ordering. Both PRs land through the normal path.
- **Open blockers:** None.

---

## Problem Frame

The Help Assistant is a single hard-coded 138-line string, `FAQ_CHATBOT_SYSTEM_PROMPT` in `src/lib/ai/help-prompts.ts`, fed verbatim to Haiku 4.5 by `src/app/api/help/chat/route.ts`. Nothing connects it to the app it describes, so every product change since roughly March 2026 has silently invalidated part of it. The result is worse than an unhelpful bot: it answers with confident specificity about flows that no longer exist.

Verified against the current tree on 2026-07-25:

| Prompt claims | Reality |
|---|---|
| Seedance hackathon (28 Mar 2026) is an upcoming event, and is in-scope for the bot | Past event; `seedance-hackathon` is gallery-only. The RULES block and a suggested prompt in the widget still advertise it |
| Content creation is a "6-Step Wizard" at Create | `src/app/dashboard/create/page.tsx` is a **redirect** to `/dashboard/ai-videos` |
| Automations exist with a scheduling wizard | `src/app/dashboard/automations/page.tsx` is a **redirect** |
| "Upload Figma templates via the community plugin" | Figma lens/template wizard retired (PRs #408/#411); figma tables dropped |
| AI Video uses "the Seedance 1.5 model" | `seedance-1-5` is `hidden: true` in `AI_VIDEO_MODELS`; the selectable roster is Seedance 2.0 / 2.0 Fast, Gemini Omni Flash, HappyHorse, Wan 2.7 |
| Images are "BytePlus Seedream 5.0" | `AI_IMAGE_MODELS` also has `seedream-pro` and `gpt-image-2` |
| Standard is the "Most Popular" credit package | `PRICING_TIERS` marks **Pro** as `isPopular` |
| Product is "an AI-powered content automation platform" | Positioning is the agentic newsroom for digital publishers |
| Nothing about Story Studio, Reels, AI Avatars | All three are live top-level nav items |

The last row of that table is the tell: the prompt lists features that are gone and omits features that are in the sidebar. It drifts in both directions because there is no mechanical link between it and the app.

The pricing block is the sharpest example of avoidable drift. `PRICING_TIERS` already exists in `src/lib/credits/constants.ts` and already drives Settings → Billing. The prompt hand-copied it and has already diverged on which tier is popular. That specific bug did not need to be possible.

Separately and unrelated in mechanism: `src/components/dashboard/DashboardHeader.tsx` renders a `39 Lenses` metric pill next to Credits on every dashboard page. Lens count is an internal implementation detail of the House Lens system, not a number a publisher has any use for.

---

## Product Contract

### R1 — The Help Assistant states no fact that is false today
Every model name, credit cost, price, page name, and navigation path the assistant asserts matches the running application.

### R2 — Volatile facts are not hand-copied
Facts that already exist as code constants are rendered from those constants at prompt-assembly time, not transcribed into prose. Concretely: credit-package pricing, content-output credit costs, the AI video model roster, the AI image model roster, avatar credit rates, and the dashboard navigation paths.

### R3 — Drift is a failing test
A regression suite asserts the assembled knowledge stays consistent with its sources and free of known-retired claims. When someone changes the model roster or pricing without updating help content, `npm run test:run` goes red.

### R4 — Retired features are omitted, not documented
Content about the Seedance hackathon, Figma template upload, the 6-step Create wizard, Automations, and Brand RAG is deleted outright. The assistant does not carry a "these were removed" section. Off-knowledge questions fall through to R7's escalation rule.

### R5 — Knowledge is scoped to the user's actual access, in two tiers
Self-serve publishers are told about the surfaces they can reach. Staff additionally get Mission Control, client workspaces, and publishing surfaces. There is no third tier — `full_platform_access` is not consulted.

### R6 — Privilege is never client-asserted
The tier in R5 is derived from a server-side read of the authenticated user's `is_staff`. No client-supplied value can raise a user's tier.

### R7 — The assistant has an honest exit
When it does not know, it says so, points to `/dashboard/help`, and offers `support@a47media.com`. It does not improvise.

### R8 — Positioning matches the company's
The overview describes the agentic newsroom for digital publishers — AI agents running a publisher's content operation in the masthead's voice via the House Lens system — rather than generic content automation.

### R9 — The assistant never discloses internal unit economics
Per-story production cost is investor-facing, not user-facing. The assistant talks about credits and credit packages only.

### R10 — `/dashboard/help` and the assistant cannot disagree
Both surfaces read the same derived facts. A pricing or roster change updates both, or neither.

### R11 — The header shows no lens count
No "N Lenses" indicator appears on any dashboard page. The Credits pill is unaffected, including its link to `/dashboard/settings?tab=billing`.

### R12 — The lens system itself is untouched
House Lens selection, onboarding Master Lens approval, and per-client lens versioning behave exactly as before. R11 is a display change only.

### Acceptance Examples

- **AE1** — A self-serve user asks "what model does AI Video use?" The answer names the selectable roster (Seedance 2.0, Seedance 2.0 Fast, Gemini Omni Flash, HappyHorse, Wan 2.7) and does not mention Seedance 1.5.
- **AE2** — A user asks "tell me about the Seedance hackathon." The assistant does not describe the event; it falls through to R7.
- **AE3** — A user asks "how do I upload a Figma template?" The assistant does not describe a Figma flow.
- **AE4** — A user asks what credit packages exist. Every tier, credit count, and dollar price matches `PRICING_TIERS`, and the tier flagged popular is Pro.
- **AE5** — A self-serve user asks about Mission Control. They are not given operating instructions for a staff surface.
- **AE6** — A staff user asks the same question and gets a useful answer.
- **AE7** — A request forges `isStaff: true` in the POST body. The reply is scoped to self-serve.
- **AE8** — A user asks what an AI Avatar video costs. The answer gives the per-second credit rate from the avatar constants and the refund-on-failure rule, without inventing a flat price.
- **AE9** — Someone adds a video model to `AI_VIDEO_MODELS` without touching help content. Tests stay green — the roster is derived. Someone changes a price in `PRICING_TIERS` without touching help content. Tests stay green for the same reason. Someone reintroduces the literal string "Seedance hackathon" into the narrative. Tests go **red**.
- **AE10** — A user asks about Seedream 5.0 Pro on the AI Images page. They are not told they can select it there; it is studio-only.
- **AE11** — Every dashboard page renders with no "Lenses" text in the header, and the Credits pill still links to billing.

---

## Key Technical Decisions

### KTD1 — Assemble the prompt from derived renderers over a static narrative *(session-settled: user-directed — chosen over hand-rewriting the string: a hand-edited string fixes today's facts and guarantees the same failure in three months)*
`buildHelpSystemPrompt(ctx)` concatenates a hand-written narrative (stable prose: what the product is, how workflows feel, rules of engagement) with rendered blocks generated from existing constants. Prose carries judgment; renderers carry facts. Serves R1, R2.

### KTD2 — Reuse the existing constants; do not build a new registry *(session-settled: user-directed)*
`PRICING_TIERS`, `CONTENT_CREDIT_COSTS`, `AI_VIDEO_MODELS`, `AI_IMAGE_MODELS`, and the avatar credit constants already exist and already drive the UI. The facts module reads them. It introduces no parallel source of truth — that would recreate the bug at one remove. Serves R2, R10.

### KTD3 — The video roster filters `hidden: true`, and the image roster filters by surface
`AI_VIDEO_MODELS` retains hidden legacy entries (`seedance-1-5` among them) so historical rows still render labels. The help roster must show only what a user can select. Likewise `seedream-pro` is studio-only (CLAUDE.md) and must not be presented as an AI Images option. **This is why the guard test cannot simply ban the string "Seedance 1.5"** — it is a legitimate registry entry. The guard asserts the *derived output* excludes hidden models and that the *narrative* names no model at all. Serves R1, AE1, AE10.

### KTD4 — Two tiers, resolved server-side from `is_staff` *(session-settled: user-directed — chosen over a three-tier design including `full_platform_access`, and over one flat prompt)*
The chat route already authenticates. It reads `publishers.is_staff` with `.eq('id', user.id)` — the mandatory pattern, since `publisher_id` is always NULL on that table. `full_platform_access` is deliberately not consulted; it is a dormant legacy flag that no longer gates nav. Serves R5, R6.

### KTD5 — The client may supply the current pathname; nothing else
Pathname is a non-privileged hint that lets the assistant answer "how do I do this here?" It is validated (must start with `/`, length-capped, matched against the known route list) before reaching the prompt, so it cannot become an injection vector. Privilege comes only from KTD4's server read. Serves R6, AE7.

### KTD6 — Costs that are constants get rendered; costs computed at request time get described *(session-settled: user-directed — chosen over a full audit of every credit deduction path, which would pull generation code into a help-content PR)*
Video per-second, image per-image, content-output costs, and the avatar per-audio-second rate are constants and get exact numbers. Where cost depends on runtime inputs, the assistant says the cost is shown on the generate screen before confirming, and states the universal refund-on-failure rule. It never invents a number. Serves R1, AE8.

### KTD7 — Omit retired features entirely *(session-settled: user-directed — chosen over an explicit "retired features" section)*
No tombstones. The narrative simply does not discuss the hackathon, Figma templates, the Create wizard, Automations, or Brand RAG, and R7's escalation handles the resulting questions. Keeps the prompt shorter and avoids a section that itself needs maintenance. Serves R4.

### KTD8 — Verify live Stripe, but stop before changing `PRICING_TIERS` *(session-settled: user-directed)*
`PRICING_TIERS` also renders Settings → Billing, so editing it changes user-facing billing copy. If U2 finds drift, the diff is surfaced for a decision and the constant is not touched in this PR. The direction of truth is not obvious — the constant may be right and Stripe stale. Serves R1.

### KTD9 — Full agentic-newsroom positioning *(session-settled: user-directed — chosen over keeping the "A47 Media Workbench" framing with a lighter touch)*
The overview adopts CLAUDE.md's positioning directly. Paired with R9's economics guardrail so brand language never drags in the investor-only cost figure. Serves R8, R9.

### KTD10 — Delete the lens count query, not just the pill
`src/app/dashboard/layout.tsx` runs a `count: 'exact'` query against `lenses` purely to feed this pill. Removing the pill without removing the query leaves a per-page-load query serving nothing. Serves R11.

---

## High-Level Technical Design

Today, one string faces the model and nothing faces the app:

```mermaid
graph LR
  P["FAQ_CHATBOT_SYSTEM_PROMPT<br/>(138 hand-written lines)"] --> R["/api/help/chat"]
  R --> M["Haiku 4.5"]
  H["/dashboard/help<br/>(separate hardcoded FAQs)"] -.->|"no link"| P
  C["PRICING_TIERS<br/>AI_VIDEO_MODELS<br/>CONTENT_CREDIT_COSTS"] -.->|"no link"| P
  style P fill:#f8d7da,stroke:#b8451e
  style H fill:#f8d7da,stroke:#b8451e
```

After: facts flow from the constants that already drive the UI, and both help surfaces hang off the same module.

```mermaid
graph TD
  subgraph SRC["Existing constants — unchanged, already drive the UI"]
    PT["PRICING_TIERS"]
    CC["CONTENT_CREDIT_COSTS"]
    VM["AI_VIDEO_MODELS"]
    IM["AI_IMAGE_MODELS"]
    AV["avatar credit constants"]
    NAV["navItems"]
  end

  SRC --> F["src/lib/help/knowledge-facts.ts<br/>renderPricing / renderCosts<br/>renderVideoModels (filters hidden)<br/>renderImageModels (per surface)<br/>renderNav"]

  N["Static narrative<br/>positioning · workflows · RULES"] --> B
  F --> B["buildHelpSystemPrompt(ctx)"]
  F --> FE["src/lib/help/faq-entries.ts"]
  FE --> HP["/dashboard/help<br/>(thin renderer)"]

  CTX["ctx = { isStaff, pathname }"] --> B
  B --> RT["/api/help/chat"]
  RT --> M["Haiku 4.5"]

  F -.->|asserted by| T["knowledge-facts.test.ts<br/>+ help-prompts.test.ts"]
  B -.->|asserted by| T

  style F fill:#d4edda,stroke:#2d6a4f
  style T fill:#fff3cd,stroke:#856404
```

Context resolution, showing where trust is established:

```mermaid
sequenceDiagram
  participant W as FAQChatWidget
  participant R as /api/help/chat
  participant DB as Supabase
  participant M as Haiku 4.5

  W->>R: POST { message, history, pathname }
  Note over W,R: pathname only — no privilege claim accepted
  R->>DB: auth.getUser()
  DB-->>R: user (401 if absent)
  R->>DB: publishers.select(is_staff).eq('id', user.id)
  DB-->>R: is_staff
  Note over R: validate pathname against known routes;<br/>tier derived ONLY from is_staff
  R->>R: buildHelpSystemPrompt({ isStaff, pathname })
  R->>M: system + sanitized history + message
  M-->>R: reply
  R-->>W: { reply }
```

Diagrams are authoritative alongside the prose; where they disagree, the prose wins.

---

## Implementation Units

### U1. Remove the "N Lenses" header pill and its plumbing

**Goal:** No lens count reaches the header, and nothing dangles behind it.
**Requirements:** R11, R12 · AE11 · KTD10
**Dependencies:** none
**Ships in:** PR A (ENG-123), independent of everything below

**Files:**
- `src/components/dashboard/DashboardHeader.tsx` — delete the `aria-label={...lenses}` block (~lines 199–206), the `lensCount` prop from `DashboardHeaderProps` (line 24) and the destructure (line 59), and the `Eye` import if it becomes unused
- `src/app/dashboard/layout.tsx` — drop `lensCount={lensesResult.count ?? 0}` (line 70) and the `lenses` count query from the `Promise.all` (line 29), rebinding the remaining destructure
- `src/components/dashboard/__tests__/DashboardHeader.test.tsx` — new or extended

**Approach:** The `Promise.all` at `src/app/dashboard/layout.tsx:27` currently fetches credits, lenses, and publisher in parallel. The lenses arm exists solely for this pill, so it goes with it — leaving it would keep a per-page-load count query feeding nothing. Once Credits is the sole child of the `flex … gap-3 lg:gap-4` metrics wrapper, collapse the wrapper if it no longer earns its place; keep it if it still carries alignment the header depends on. Judgment call at the keyboard — verify visually rather than assuming.

Do not touch anything else lens-related. `lenses` queries elsewhere (House Lens selection, onboarding Master Lens approval, per-client versioning) are unrelated and must keep their `.is('archived_at', null)` filters intact.

**Patterns to follow:** the existing destructure-from-`Promise.all` shape already in `src/app/dashboard/layout.tsx`.

**Test scenarios:**
- Header renders with no "Lenses" text and no element carrying an `aria-label` matching `/lenses/i` (covers AE11)
- Credits pill still renders its balance and still links to `/dashboard/settings?tab=billing` (covers R11)
- Header renders for a staff user and a non-staff user without a `lensCount` prop in scope — a type-level guarantee, but assert the render to catch a stray runtime reference
- `tsc` reports no unused-import or unused-prop error for `Eye` / `lensCount`

**Verification:** `npm run test:run` green; `npm run build` clean; header visually correct on `/dashboard/ai-videos` at both mobile and desktop widths, with Credits sitting where it should.

---

### U2. Reconcile `PRICING_TIERS` against live Stripe — report, do not change

**Goal:** Establish whether the constant the help content will derive from is actually true, before building on it.
**Requirements:** R1 · AE4 · KTD8
**Dependencies:** none — runs first in PR B but blocks only a decision, not U3
**Ships in:** PR B (ENG-124)

**Files:** none modified in this unit. Findings go in the PR description; any correction is a separate decision.

**Approach:** Read the live prices behind `STRIPE_PRICE_STARTER` / `_BASIC` / `_STANDARD` / `_PRO` / `_ENTERPRISE` (mapped in `src/lib/stripe.ts:18-22`) and compare unit amount and credit grant against each entry in `PRICING_TIERS` (`src/lib/credits/constants.ts`).

**Access path:** Use the Stripe read tool available through this session's MCP connection (`stripe_api_read`) as the primary route — it reads live prices without the secret key ever entering the shell or the working tree. Fall back to `vercel env pull` only if that tool is unreachable, and delete the pulled env file immediately after. The live secret key is in Vercel prod, not `.env.local` — the local copy is expired, so reading prices locally without one of these two paths will silently fail or read the wrong account.

**Execution note:** This is a read-only verification step. If any tier disagrees, **stop and surface the exact diff** rather than picking a winner. `PRICING_TIERS` also renders Settings → Billing, so silently "fixing" it changes user-facing billing copy on the strength of an assumption about which side is stale.

**Test expectation:** none — this is a verification step, not a behavior change. The consistency assertion it informs lives in U7.

**Verification:** either "all five tiers match live Stripe" recorded in the PR description, or a surfaced diff with a decision from Andre before U7's assertion is finalized.

---

### U3. Build the derived-facts module

**Goal:** One module renders every volatile fact from the constants that already drive the UI.
**Requirements:** R2, R10 · AE1, AE4, AE8, AE9, AE10 · KTD2, KTD3, KTD6
**Dependencies:** U2 (informationally — the pricing renderer is built regardless; only a correction to the underlying values would wait)
**Ships in:** PR B

**Files:**
- `src/lib/help/knowledge-facts.ts` — new
- `src/lib/help/__tests__/knowledge-facts.test.ts` — new

**Approach:** Pure functions, no I/O, returning markdown-ish plain text blocks for embedding in a prompt and structured values for the FAQ page in U6. Sources are imported, never transcribed:

| Renderer | Source | Notes |
|---|---|---|
| `renderPricingTiers()` | `PRICING_TIERS` | includes the `isPopular` flag — must read Pro, not Standard |
| `renderContentCosts()` | `CONTENT_CREDIT_COSTS` | text/graphic/audio/video |
| `renderVideoModels()` | `AI_VIDEO_MODELS` | **filters `hidden: true`**; emits label + provider + duration/resolution ranges |
| `renderImageModels(surface)` | `AI_IMAGE_MODELS` | `seedream-pro` excluded from the `dashboard` surface (studio-only) |
| `renderAvatarCosts()` | avatar credit constants in `src/lib/ai/ai-avatar-models.ts` | per-audio-second rate + portrait cost |
| `renderNav(tier)` | `navItems` / staff items in `src/components/dashboard/NavSheetContent.tsx` | staff items only for the staff tier |

Per KTD6, the module exposes no renderer for costs it cannot source from a constant. Runtime-computed costs are the narrative's job in U4, phrased as "shown on the generate screen before you confirm."

Note the import direction: the nav array is exported as `navItems` from `src/components/dashboard/NavSheetContent.tsx`, which is a `'use client'` module. Promote the array (and the staff items) into a plain data module both the component and `knowledge-facts.ts` import, rather than pulling a client component into server-side prompt assembly.

**Patterns to follow:** the pure-function-plus-colocated-test shape in `src/lib/ai/__tests__/`.

**Test scenarios:**
- `renderVideoModels()` output contains "Seedance 2.0" and does **not** contain "Seedance 1.5" — asserted via the `hidden` flag, so adding a new hidden model is covered automatically (covers AE1, AE9)
- Every non-hidden entry in `AI_VIDEO_MODELS` appears in the output — a new visible model cannot be silently dropped
- `renderImageModels('dashboard')` includes Seedream 5.0 and GPT Image 2, excludes Seedream 5.0 Pro (covers AE10)
- `renderPricingTiers()` reproduces all five tiers' credits and dollar prices exactly, and marks Pro popular (covers AE4)
- `renderContentCosts()` matches `CONTENT_CREDIT_COSTS` key-for-key, including the graphic=5 / audio=10 / video=30 values
- `renderAvatarCosts()` states the per-audio-second rate from the constant, and asserts no hardcoded flat price appears (covers AE8)
- `renderNav('self-serve')` omits Mission Control; `renderNav('staff')` includes it (covers AE5, AE6)
- Renderers are pure: called twice with the same inputs, byte-identical output

**Verification:** module unit tests green; every assertion above derives from a constant rather than a literal copied into the test, so the tests fail on real drift instead of restating it.

---

### U4. Rewrite the knowledge narrative and assemble the context-aware prompt

**Goal:** Replace the stale string with a narrative that is true, positioned correctly, and tier-aware.
**Requirements:** R1, R4, R5, R7, R8, R9 · AE2, AE3, AE5, AE6 · KTD1, KTD7, KTD9
**Dependencies:** U3
**Ships in:** PR B

**Files:**
- `src/lib/ai/help-prompts.ts` — rewritten
- `src/lib/ai/index.ts` — export surface updated (line 74 currently exports the constant)

**Approach:** Replace the exported constant with `buildHelpSystemPrompt(ctx: HelpPromptContext): string`, where `ctx` is `{ isStaff: boolean; pathname?: string }`. The function composes hand-written narrative with U3's rendered blocks.

Narrative content, written fresh rather than edited:

- **Overview** — the agentic newsroom for digital publishers: AI agents running a publisher's content operation in the masthead's voice via the House Lens system (KTD9)
- **Self-serve surfaces** — AI Videos, AI Images, AI Avatars, Story Studio, Reels, Settings; matching the six live nav items
- **House Lens** — the six-section brand voice profile, creation from Q&A or sample articles, and archiving semantics (soft-delete; blocked while it is a default or in use). This part of the existing prompt is still accurate — carry it forward
- **Credits** — conceptual explanation plus U3's rendered cost and pricing blocks, plus the universal refund-on-failure rule
- **Staff-only appendix** — Mission Control, client workspaces, WordPress publishing and social connectors, source verification. Included only when `ctx.isStaff` (R5). **Bounded to orientation depth:** name what each surface is and where it lives, and stop. No operating procedures, no per-surface workflows, no configuration guidance — those questions route through R7's escalation. This bound is deliberate: writing operational staff content would require reading generation, publishing, and workspace code well outside this unit's file list, and staff have better fallbacks than a chat bubble. If a surface cannot be described in two or three sentences from what is already known, it gets one sentence and an escalation pointer
- **RULES** — scope narrowed to the platform with the hackathon clause removed; refusal string rewritten to drop "and the Seedance hackathon"; the existing prompt-injection resistance lines kept as-is; add R7's escalation (point to `/dashboard/help`, then `support@a47media.com`); add R9's economics guardrail

Deleted outright, with no replacement section (KTD7): the entire hackathon block, the Figma template line, the 6-step Create wizard, Automations, and the 240-credit hackathon grant. New accounts get `DEFAULT_CREDIT_BALANCE` (30) — render it from the constant rather than restating a number.

**Execution note:** The narrative must name no model, price, credit cost, or tier. If a fact belongs in prose, it is either genuinely stable or it belongs in U3. U7 enforces this, so writing it correctly the first time is cheaper than discovering it in test.

**Test scenarios:**
- `buildHelpSystemPrompt({ isStaff: false })` contains no occurrence of "hackathon" (any casing), "Seedance hackathon", "Figma", "6-Step", or "Automations" (covers AE2, AE3)
- Output contains the pricing block byte-identical to `renderPricingTiers()` — proving assembly, not transcription
- `{ isStaff: false }` output omits Mission Control and client-workspace content; `{ isStaff: true }` includes it (covers AE5, AE6)
- Both tiers contain the escalation rule with `/dashboard/help` and `support@a47media.com` (covers R7)
- Output contains no per-story dollar cost figure (covers R9)
- Overview asserts the agentic-newsroom positioning and not "content automation platform" (covers R8)
- New-account balance in the output equals `DEFAULT_CREDIT_BALANCE`, asserted against the constant
- A `pathname` of `/dashboard/story-studio` produces output referencing Story Studio; an unrecognized pathname produces valid output with no injected fragment (covers KTD5's clamping from the builder side)

**Verification:** unit tests green; read the assembled self-serve prompt end to end and confirm every sentence is true of the app as it stands.

---

### U5. Wire server-resolved context into the chat route and update the widget

**Goal:** The tier reaching the prompt is the user's real tier, and the widget stops advertising a dead event.
**Requirements:** R5, R6 · AE7 · KTD4, KTD5
**Dependencies:** U4
**Ships in:** PR B

**Files:**
- `src/app/api/help/chat/route.ts`
- `src/components/help/FAQChatWidget.tsx`
- `src/app/api/help/chat/__tests__/route.test.ts` — new

**Approach:** In the route, after the existing `auth.getUser()` check (line 22), read `publishers.select('is_staff').eq('id', user.id).single()` — the mandatory pattern, since `publisher_id` on `publishers` is always NULL. Handle `PGRST116` as `isStaff: false` rather than erroring; a missing publisher row must degrade to the lower tier, never the higher one. Accept `pathname` from the body, validate it (starts with `/`, length-capped, matched against the known dashboard route list), and drop it silently when invalid. Swap the static system message at line 59 for `buildHelpSystemPrompt({ isStaff, pathname })`.

Any `isStaff` in the request body is ignored. Not read and overridden — never read at all (R6).

In the widget: send `pathname` from `usePathname()` in the POST body, and replace the third suggested prompt (line 131, "Tell me about the Seedance hackathon") with something current — an AI Avatars or Story Studio question fits the live nav.

**Execution note:** Write the privilege test first. AE7 is the one failure here that is a security bug rather than a content bug, and it is the kind that passes review by looking correct.

**Test scenarios:**
- Unauthenticated request still returns 401 before any prompt assembly (existing behavior preserved)
- Request body containing `isStaff: true` from a non-staff user produces a self-serve prompt — assert on the system message handed to the model (covers AE7, R6)
- A genuine staff user gets the staff prompt without sending anything extra (covers AE6)
- Publisher row missing (`PGRST116`) → self-serve tier, request still succeeds
- `pathname: "/dashboard/story-studio"` reaches the builder; `pathname: "https://evil.test"`, a 10KB string, and a non-string are each rejected without reaching the prompt
- Existing history sanitization (role filter, 10-message slice, length cap) is unchanged — regression guard on lines 50–56
- Existing message-length 400 and OpenRouter-failure 502 paths still behave

**Verification:** route tests green; manual check in the running app that the widget's opening suggestions contain no hackathon prompt and that a staff and non-staff account get visibly different answers to "what is Mission Control?"

---

### U6. Put `/dashboard/help` on the same facts module

**Goal:** The FAQ page and the assistant cannot disagree about a price or a model.
**Requirements:** R10 · AE4 · KTD2
**Dependencies:** U3
**Ships in:** PR B

**Files:**
- `src/lib/help/faq-entries.ts` — new
- `src/lib/help/__tests__/faq-entries.test.ts` — new
- `src/app/dashboard/help/page.tsx` — becomes a thin renderer

**Approach:** The page currently hardcodes the same facts inline in its `faqs` array — the five credit packages with prices, the per-format credit costs, the video/image specifics. Extract that array into `src/lib/help/faq-entries.ts`, built from U3's renderers, and leave `page.tsx` mapping over it. The page keeps its existing structure, tone, and question set; this is a fact-sourcing change, not a redesign.

**Why extract rather than edit in place:** there is no server-component page test anywhere in `src/app` — `find src/app -name "*.test.tsx"` returns nothing. Asserting against the rendered page would mean establishing async-server-component rendering in vitest inside a help-content PR. Extracting the data makes the assertions plain unit tests against an exported array, matching the `src/lib/**/__tests__/` precedent this repo uses everywhere. It also upgrades R10 from a shared convention to a shared object: the assistant and the FAQ page import the same module, so they cannot disagree even in principle.

The page's content is in better shape than the prompt (it already covers Story Studio, Reels, and AI Avatars), so most answers survive as written. Correct only what recon proved wrong, and re-source the numbers.

The page is linked from `src/components/dashboard/NavSheetContent.tsx` and `src/components/workspace/WorkspaceSidebar.tsx:134` — workspace users reach it too, so it must stay accurate for a reader with no dashboard nav in front of them. It is not staff-gated; keep it self-serve in tier.

**Execution note:** Extract first and confirm the page renders unchanged, then re-source the facts. Doing both in one pass makes a rendering regression indistinguishable from a content change.

**Test scenarios (against the exported entries, not the rendered page):**
- Entries collectively contain every tier name, credit count, and price from `PRICING_TIERS`, asserted against the constant (covers AE4, R10)
- Per-format credit costs in the entries match `CONTENT_CREDIT_COSTS`
- No entry contains "hackathon" or "Figma" text
- No entry names a model that `renderVideoModels()` excludes as hidden
- Every entry has a non-empty question and answer — guards against a mapping mistake during extraction
- `page.tsx` imports the entries and holds no inline pricing or model literal of its own — a grep-level assertion that the extraction actually removed the duplication rather than adding a third copy

**Verification:** entry tests green; page renders identically to before the extraction (visual diff on `/dashboard/help`); FAQ still reads as prose rather than a data dump.

---

### U7. Anti-rot guard suite

**Goal:** The next person who changes the model roster or pricing without touching help content gets a red test, not a silently lying bot.
**Requirements:** R3 · AE9 · KTD3
**Dependencies:** U3, U4, U5, U6
**Ships in:** PR B

**Files:**
- `src/lib/ai/__tests__/help-prompts.test.ts` — new

**Approach:** A consolidated suite asserting the invariants that let this drift happen. Three families:

**Banned claims** — the assembled prompt and the exported FAQ entries contain none of: `hackathon`, `Figma`, `6-Step`, `Seedance 1.5`, `Brand RAG`, `AI-powered content automation platform`. Per KTD3, the "Seedance 1.5" assertion targets *assembled output*, not the source registry, which legitimately still holds that entry as `hidden`.

**Derivation, not transcription** — for each renderer, assert the assembled prompt contains its exact output. This is the assertion that makes AE9 work: adding a visible model or changing a price flows through with no test edit, because the test compares against the renderer rather than a literal.

**Narrative purity** — the hand-written narrative section, in isolation, contains no model name from any registry, no dollar sign, and no bare credit-cost integer. Facts live in renderers; prose does not get to hold them.

**Execution note:** Prefer assertions that break on real drift over assertions that restate the current values. A test reading `expect(prompt).toContain('$15')` is a second hand-copy of the pricing table and recreates the bug inside the test suite. `expect(prompt).toContain(renderPricingTiers())` does not.

**Test scenarios:**
- Every banned term absent from `buildHelpSystemPrompt({ isStaff: false })` and `{ isStaff: true }` (covers AE2, AE3)
- Every banned term absent from the exported `/dashboard/help` FAQ entries
- Assembled prompt contains the exact output of each U3 renderer (covers AE9)
- Narrative section contains no `Object.values(AI_VIDEO_MODELS).map(m => m.label)` entry, no `$`, and no `PRICING_TIERS` price value
- Meta-test: temporarily injecting a banned string into the narrative fails the suite — run once during development to prove the guard actually bites, then discard

**Verification:** `npm run test:run` fully green; the meta-test confirms the guard is load-bearing rather than vacuous.

---

## Scope Boundaries

**In scope:** the two Linear issues as scoped above — the header pill and its plumbing; the Help Assistant's knowledge, assembly, context, and guards; `/dashboard/help` as a shared consumer of the same facts.

### Deferred to Follow-Up Work
- **Mounting the assistant outside `/dashboard`.** ENG-124 describes the widget as "present across the app"; it is not — `FAQChatWidget` mounts only in `src/app/dashboard/layout.tsx:86`. Extending it to `/w/[workspaceId]` or `/mission-control` needs workspace-surface knowledge and `resolveWorkspaceActor` auth handling, and is a product decision rather than a bug fix. Worth a Linear issue.
- **Correcting `PRICING_TIERS`** if U2 finds drift (KTD8).
- **A full credit-cost audit** across avatars, story shots, reels, and per-model caps (KTD6 took the narrower path).
- **`/dashboard/handbook`**, which is staff-gated and manifest-sourced — a different content pipeline with a different rot profile.

### Not doing
- Any change to the lens system's behavior (R12), to generation code, or to the `anthropic/claude-haiku-4.5` model choice in the chat route.
- Any migration, env var, or deploy-ordering step. This plan introduces none.
- A "retired features" section in the prompt (KTD7 settled against it).

---

## Risks & Dependencies

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| The guard suite bans "Seedance 1.5" naively and fails against the legitimate hidden registry entry | Medium | Confusing red test, likely "fixed" by weakening the guard | KTD3 makes the target explicit: assert assembled output, never the registry. U7's meta-test proves the guard bites for the right reason |
| A forged `isStaff` in the body leaks staff surface knowledge | Low | Security | R6 + KTD4: the field is never read. U5 writes the test first |
| The narrative is written accurately but still drifts, because prose creeps back into holding facts | Medium | Returns us to today's failure over months | U7's narrative-purity family is the specific defense |
| `navItems` lives in a `'use client'` component (confirmed) and dragging that boundary into server-side prompt assembly is undesirable | High | Blocks `renderNav` | U3 anticipates this — promote the array into a plain data module rather than importing the component |
| Live Stripe access is unavailable when U2 runs | Low | U2 cannot complete | U2 is report-only and blocks no build work; record it as unverified and proceed, flagging it in the PR |
| Assembled prompt grows past a comfortable token budget with the staff tier | Low | Cost, latency | The staff appendix is additive and only for staff; the deletions (hackathon block alone is ~35 lines) likely leave the self-serve prompt shorter than today's |

**Dependencies:** none external. No migration, no new env var, no new package.

---

## Verification Contract

- `npm run test:run` green across the full suite (~2750 tests as of the last merge), including every new test in U1 and U3–U7
- `npm run build` clean — this repo's `tsc` runs as part of the build and has caught unused-symbol issues that editors miss
- Vercel preview deploy green on both PRs
- Manual: every dashboard page shows no "Lenses" text; Credits still links to billing
- Manual: the assistant answers AE1–AE4 and AE8 correctly against a self-serve account
- Manual: AE5/AE6 produce visibly different answers for staff and non-staff accounts
- U2's outcome recorded in PR B's description — either "all five tiers match" or a surfaced diff with a decision

## Definition of Done

Both Linear issues' acceptance criteria are met; the Help Assistant states nothing false about the running app; a future change to pricing or the model roster propagates to both help surfaces without a content edit, and a reintroduced retired claim fails `npm run test:run`; ENG-123 and ENG-124 are merged as two PRs with no migration, env-var, or deploy-ordering tail.

---

## Sources & Research

- Linear [ENG-123](https://linear.app/a47-media/issue/ENG-123) (chore, Low) and [ENG-124](https://linear.app/a47-media/issue/ENG-124) (bug, Low), both Backlog, project A47 Newsroom
- Repo recon 2026-07-25 establishing: `create` / `automations` / `history` / `podcasts` / `brand-rag` / `templates` / `video` / `video-templates` are redirects; `seedance-1-5` is `hidden: true`; `PRICING_TIERS` marks Pro popular while the prompt says Standard; `support@a47media.com` is the existing support contact; `FAQChatWidget` mounts only in the dashboard layout
- `CLAUDE.md` — positioning, the `publishers` `.eq('id', user.id)` rule, Seedream 5.0 Pro's studio-only constraint, the Figma retirement and Brand RAG removal
- No external research was run. Every fact above came from the repo or Linear; nothing here turns on a library API or an outside best practice.
