---
title: Client Workspace on a Phone (Release 2) - Plan
type: feat
date: 2026-08-29
origin: docs/brainstorms/2026-08-29-workspace-phone-release-2-brief.md
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Client Workspace on a Phone (Release 2) - Plan

---

## Goal Capsule

**Objective:** An account manager can commission new work inside a client workspace
from a phone, leave, come back later, and approve or reject what the agent produced -
without opening a laptop.

**Means:** Replace the six-tab strip with a two-option `Chat | Feed` pill, serve the
phone the workspace's unscoped feed, and give every content format a pinned decision
bar.

**Authority hierarchy:** the brief's settled decisions outrank this plan; `DESIGN.md`
§14 outranks any styling choice a unit invents; a unit overrides neither.

**Stop conditions:**

- Stop and ask before widening scope to a surface not named in Scope Boundaries.
- Stop and ask before changing `src/app/api/content-feed/[id]/review/route.ts`'s
  request contract - it is shared with desktop.
- **One migration is authorized: U14's `rejected_count` column.** Stop and ask before
  any other schema change.

**Execution profile:** Deep. 15 units, phased. Standalone `ce-work` owns shipping.

---

## Product Contract

### Summary

Make the client workspace usable on a phone: land on Chat, switch to the workspace's
feed through a two-option pill, judge any format against a pinned Approve/Reject bar,
reject through a one-tap bottom sheet, and hit an honest hand-off screen on the five
surfaces that need a wide screen. Repair the database defect that stops a rejection
saving at all.

### Problem Frame

Release 1 (`764e994f`) built the phone *shell* both `/mission-control/*` and `/w/*`
share, and shipped a deliberate stopgap for the workspace chrome: six tabs that scroll
sideways, and a chat panel hidden with `hidden lg:block` while still mounting. The
stopgap works as chrome and fails as a product - the primary surface for commissioning
work is invisible on a phone, and the decision controls that exist are 28px targets
inside a card built for a wide screen.

Planning also uncovered a live defect underneath the release's own reject flow: no
rejection has ever persisted in production. See KTD12.

### Key Decisions

Every entry below was settled with the product owner on 2026-08-29 and is carried
forward from the brief with its rationale. See `origin` for full provenance.

- **Land on Chat, not the feed** (session-settled: user-directed - chosen over
  results-first: the operator opens a client to *say* something, where a studio's
  operator opens it to collect an artefact). Inverts `DESIGN.md` §14's split-pane
  rule, so the amendment ships in the same change. Governs R1, R22.
- **The phone feed is the workspace's whole feed - Feed and Content Library are one
  screen** (session-settled: user-directed - chosen over conversation-scoped parity
  with desktop: a scoped feed is empty for anyone who taps Feed before chatting).
  Removes `All content` from the More group and dissolves the two-Librarys naming
  collision. Governs R5, R6, R7.
- **The Feed count is live** (session-settled: user-directed - chosen over a
  load-time snapshot and over a number-free dot: a frozen count lies immediately
  after the first approval). Governs R3, R4.
- **Previous chats open from the conversation's title** (session-settled:
  user-directed - chosen over burying it in More and over a third pill segment).
  Governs R10, R11.
- **A video unlocks Approve after one play** (session-settled: user-directed -
  chosen over requiring completion, which traps a reviewer on a slow connection,
  and over no enforcement). Governs R16.
- **A carousel never blocks Approve on slides seen** (session-settled:
  user-directed - judged more annoying than useful on a clearing-out day).
  Governs R17.
- **The reject reason stays required, made one-tap** (session-settled:
  user-directed - chosen over making it optional once told that would change a
  live endpoint desktop also uses). Governs R18, R19.
- **Five dense surfaces get a hand-off screen, and stay visible in navigation**
  (session-settled: user-directed - chosen over hiding them: a hidden page reads
  as missing to someone a colleague told about it). Governs R20, R21.
- **The production rejection defect is repaired inside this release** (session-settled:
  user-directed - chosen over shipping it separately as an incident, and over logging
  it and building on top: the one-tap reject sheet this release builds has nothing
  working underneath it otherwise). Governs R26.
- **U12's ADDRESSING half returns; its back-gesture guard stays deferred** (session-settled:
  user-directed - chosen over leaving the excerpt with no desktop link, and over restoring all of
  U12: an open piece with no URL cannot be handed to a laptop or a colleague, and the addressing is
  the half that works). Reinstates R24a as U17 and unblocks R15's real link. Governs R15, R24a.
- **Enter inserts a newline on a phone and still sends on desktop** (session-settled: user-directed
  - chosen over keeping Enter-to-send everywhere, and over a confirm prompt: on a soft keyboard
  Enter IS the newline key, so a two-sentence instruction fires after the first). Governs R25.
- **Six preset rejection reasons, in the client's own failure vocabulary** (session-settled:
  user-directed - chosen over four blunter ones: "too long" and "weak sources" are distinct common
  problems that would otherwise collapse into "something else" and teach the agent nothing).
  Wrong angle / Too long / Off-brand voice / Facts look wrong / Weak sources / Something else.
  Governs R18.
- **"Something else" alone requires a few words; the other five do not** (session-settled:
  user-directed - chosen over letting it through empty, and over dropping the chip: the literal
  string "Something else" teaches the learning step nothing, and removing the escape makes people
  pick the nearest wrong reason, which teaches it something false). Governs R18, R27.

- **The back-gesture unsaved-edit guard is deferred** (session-settled: user-directed -
  chosen over keeping it, once review disproved the argument for inclusion: a desktop
  browser's back button loses the same edit today, so the defect is pre-existing, not
  caused by this release). Removes the former R24 from scope.

### Requirements

**Navigation**

- R1. On a phone, the workspace presents exactly two primary destinations - Chat and
  Feed - as a segmented pill, with Chat selected on arrival.
- R2. The four remaining workspace tabs (Brand Setup, Automations, Connectors,
  Agent Config) are reachable from a control beside the pill, and each is marked as
  needing a desktop before it is tapped.
- R3. The Feed side of the pill carries a count of pieces awaiting review in this
  workspace, or no badge when the count is zero.
- R4. That count rises when new work lands and falls when the viewer approves or
  rejects a piece, without a page reload.
- R5. Desktop behaviour at and above `lg` is unchanged: six tabs, the resizable
  chat split, and a conversation-scoped Chat+Feed tab.

**The feed**

- R6. On a phone, the Feed shows every content output in the workspace, not only
  the active conversation's.
- R7. Feed and Content Library are one phone destination, reached by one control.
- R8. A feed card at phone width presents its title, format, status, and actions
  without horizontal page scroll, with every interactive target at least 44px.
- R9. The feed's status and format filters are usable at phone width, with every
  control at least 44px, without crowding the pill above them.

**Chat**

- R10. The open conversation's title is visible on the phone chat surface and
  opens the conversation switcher.
- R11. The switcher on a phone presents search, the active conversation list, the
  archived list, restore, and New chat - the same capabilities as the desktop
  dropdown.
- R12. The chat surface does not mount below `lg` when the viewer is on any tab
  other than Chat.
- R25. The chat conversation, its composer, and its attachment controls read and
  operate at 390px, with every interactive target at least 44px and the message
  list scrollable independently of the page.

**Judging a piece**

- R13. An open piece awaiting review presents Approve and Reject pinned to the
  bottom of the viewport, above the app's bottom tab bar, for every content
  format, and presents exactly one Approve control.
- R14. A regulated workspace's piece states on screen why it cannot be approved
  here and links to `/dashboard/clients/[workspaceId]/approvals`. The explanation
  is never hover-only.
- R15. A text piece shows its headline, its opening body, and every attention flag,
  followed by a link that opens the full piece on a desktop.
- R16. A video plays inline within the piece, never full-screen, and Approve is
  disabled with a stated, screen-reader-reachable reason until playback has started.
- R17. A carousel is navigable by swipe and by control, and shows its position as
  a count of the form `3 of 5`. Approve is never gated on slides viewed.
- R18. Rejecting opens a bottom sheet offering preset reasons, each selectable in
  one tap, plus optional free text. Opening the sheet does not raise the keyboard.
- R19. A refusal from the review endpoint renders inside the sheet or the piece,
  not only as a toast.
- R26. A rejection persists: the piece's status and reason are saved, and the
  rejection reaches the agent's learning step.
- R27. Choosing "Something else" requires a few words before the rejection can be
  submitted; the five specific reasons submit on one tap.
- R24a. An open piece has its own address, so it can be linked to, opened on
  another device, and returned to. The unsaved-edit guard on the OS back gesture
  stays deferred.

**Hand-offs**

- R20. Brand Setup, Automations, Connectors, Agent Config, and
  `/w/[workspaceId]/video/[id]` each render a hand-off screen below `lg` that
  names why the surface needs a wide screen and offers a copyable link.
- R21. The onboarding wizard at `/mission-control/onboard/*` is readable on a
  phone and offers the same hand-off.

**Shell correctness**

- R22. `DESIGN.md` §14 records chat-first as an explicit exception, with its
  reason, in this change.
- R23. The workspace's scrolling regions size to the visible viewport, so the
  bottom of the feed is reachable in mobile Safari.

### Acceptance Examples

- AE1. *Covers R4.* A workspace has three pieces awaiting review. The viewer opens
  Chat, taps Feed, approves one. The pill reads `Feed · 2` without a reload.
- AE2. *Covers R6, R12.* A viewer opens a client and taps Feed without sending a
  message. The feed lists the workspace's content. It is not empty.
- AE3. *Covers R16.* A viewer opens a video piece. Approve is disabled and labelled.
  They press play. Approve becomes enabled and stays enabled after they pause.
- AE4. *Covers R14.* A viewer opens a piece in a regulated workspace on a phone.
  The screen states that compliance sign-off happens elsewhere and offers the link.
  No explanation is carried only by a `title` attribute.
- AE5. *Covers R18, R26.* A viewer taps Reject, taps `Wrong angle`, taps Reject
  piece. The piece is rejected and the reason is saved. The keyboard never opened.
- AE7. *Covers R13.* A viewer opens a text piece carrying an attention flag. Exactly
  one Approve control is on screen.
- AE8. *Covers R10, R11.* A viewer taps the conversation's title, searches, and opens
  a chat from last week. The sheet closes and that conversation is loaded.

### Scope Boundaries

**In scope:** `/w/[workspaceId]` and its six tab routes, `/w/[workspaceId]/video/[id]`,
the content detail panel, the reject dialog, the chat panel and its switcher, the
phone treatment of `/mission-control/onboard/*`, and the `rejected_count` migration.

**Out of scope:** compliance sign-off itself, which lives outside `/w/*` at
`/dashboard/clients/[id]/approvals`; notifications when a piece finishes; any change
to desktop layout at or above `lg`; any schema change other than U14's.

#### Deferred to Follow-Up Work

- **The back-gesture unsaved-edit guard**, and making the open piece addressable.
  Cut by product-owner decision after review disproved the argument for inclusion:
  `ContentFeed`'s `openId` carries no history entry, so a desktop browser's back
  button already discards an unsaved edit today. The defect is pre-existing and
  affects every device, not one this release creates. Two mechanics a follow-up must
  handle, both surfaced by review: `popstate` is not cancelable, so the dirty flag
  must be lifted out of `ContentDetailPanel` and the entry re-pushed when the viewer
  declines; and `ContentFeed`'s conversation-change reset (ENG-121) would clear a
  URL-supplied `openId` on its mount run.
- Optimistic-concurrency on the review route. `route.ts` updates `review_status` by
  `id` alone, so a piece already decided in another tab can be silently re-decided.
- Threading `agent_tasks.conversation_id` through the active-runs route, so a
  recovered generation can attribute itself to a chat.
- Reading `reasons[]` from a `carousel_qa_blocked` 422. No caller reads it today, on
  any surface. R19 requires the refusal to render in place, not that this array be
  decoded.

### Success Criteria

- The commissioning walk in AE2 completes on a physical phone: open a client, send
  an instruction, background the browser, return, find the piece, approve it.
- A rejection taken on a phone is visible in `content_outputs` afterwards.
- No page in `/w/*` scrolls horizontally at 390px.
- Every interactive control in the phone treatment measures at least 44px.

### Sources

- `origin` brief - every settled product decision, with Mobbin precedents.
- `supabase/baseline/0001_public_schema.sql:1309` (`update_workspace_content_stats`)
  and `:5560` (`content_outputs_stats_trigger`) - the defect KTD12 repairs.
- `src/components/dashboard/DesktopHandoffScreen.tsx` - built for the retired Story
  Studio, zero callers today, exactly the R20 screen.
- `src/components/dashboard/BottomSheet.tsx` - the height-capped sheet primitive R11
  and R18 both render into.
- `src/hooks/useIsPhoneViewport.ts` - `useViewport().isResolved` is the guard a
  must-not-mount branch needs; `isPhone` alone reads `false` for one render.
- `src/app/globals.css` lines 391-438 and 133/148 - the existing bottom-rung
  utilities and `--toaster-offset-bottom`.
- `src/components/workspace/useChatSwitcher.ts` and the switcher markup in
  `ChatPanel.tsx` - the R10/R11 state and row components to reuse.

---

## Planning Contract

### Key Technical Decisions

- KTD11. **The pill's two segments are routes, not views: Chat is
  `/w/[workspaceId]`, Feed is `/w/[workspaceId]/library`.** Both already exist, the
  library route already omits `conversationId` and is therefore already unscoped, and
  the pill stays an ordinary pathname-driven `Link` pair exactly like today's tabs.
  Below `lg` the Chat route renders the chat full-width and does not render its
  desktop feed pane; the desktop Chat+Feed split is untouched. Settling this replaces
  a routing premise the plan previously left in two contradictory states. Governs R1,
  R6, R7.

- KTD1. **The pill and the More sheet replace `WorkspaceTabs`' content below `lg`,
  inside that component, and `WorkspaceTabs` moves inside `WorkspaceProvider`.**
  `src/app/w/[workspaceId]/layout.tsx` renders `<WorkspaceTabs>` at line 146 as a
  sibling *above* `<WorkspaceProvider>` at line 148, so context cannot reach it and a
  server-rendered prop is static per navigation - the badge could never move. The
  provider renders no DOM of its own, so moving the tabs inside it leaves the flex
  column unchanged and lets the pill read the live count through `useWorkspace()`.
  Governs R1, R2, R3.

- KTD2. **The phone feed needs no scoping change: `/library` is already unscoped.**
  `ContentFeed`'s `scoped = conversationId !== undefined` and `library/page.tsx`
  passes no `conversationId`, so KTD11's routing delivers R6 without touching the
  scoping logic. `/w/[workspaceId]`'s own feed stays conversation-scoped for desktop.
  (session-settled: user-directed - instantiates the unscoped Key Decision.)
  Governs R6, R7.

- KTD3. **The live count is corrected by `router.refresh()`, not by a new endpoint,
  and the interval is the mechanism for decisions taken elsewhere - not a backstop.**
  Three facts shape this. First, no client-readable count route exists:
  `/api/workspaces/[id]` and `/api/clients/[workspaceId]` are both staff-gated and
  403 for the non-staff workspace owners the layout admits, and
  `workspace_content_stats` carries owner-only RLS that the layout reaches through a
  service client. `router.refresh()` re-runs the layout's existing fetch and re-seeds
  the provider, adding no surface. Second, the three signals that bump
  `feedRefreshKey` all mean *new work arrived* - the realtime subscription is
  INSERT-only by deliberate design and a review is an UPDATE - so they never observe
  a decision. Third, the viewer's own decision is corrected locally by decrement.
  What remains is a decision taken in another tab, by a colleague, or on desktop, and
  the 60s interval is the only thing that corrects it. Governs R3, R4.

- KTD4. **`ChatPanelWrapper` branches on `useViewport().isResolved`, not on a `lg:`
  class - and unmounting aborts an in-flight turn.** The branch is the codebase's
  documented convention for a component that must not mount. Its cost is real and was
  previously unstated: `ChatPanelWrapper`'s own docblock says CSS-hiding exists "to
  prevent losing conversation state and aborting SSE streams", and
  `useInFlightRunWatcher` adopts only runs already generating at *its* mount, so a run
  started after that is never picked up. On a phone, therefore, leaving Chat mid-turn
  ends the stream. The rule: below `lg` the chat unmounts only when the viewer
  navigates to another route, and U16 gives that path a test. Governs R12.

- KTD5. **The pinned decision bar is a new component rendered by
  `ContentDetailPanel`'s shell, and it is the only decision surface on a phone.**
  `AttentionPanel` returns `null` for an unflagged piece and is called only from the
  text branch, so it cannot be the bar. It does, however, render its own `Approve as
  OK` and `Reject` at `h-7` (28px), which would double the controls on a flagged text
  piece and break the 44px floor - so below `lg` that pair is suppressed and the bar
  owns the decision. Props: `awaitingDecision`, `canApprove`, `canReject`,
  `regulated`, and `approveBlockedReason` - the last carries U15's video gate, whose
  `play` event fires inside a format branch below the shell and must be lifted to it.
  Governs R13, R14, R16.

- KTD6. **The decision bar gets its own rung in `globals.css`, and raises the toaster
  offset from the component, not from CSS.** The bar sits flush above `MobileTabBar`
  at `calc(var(--mobile-tab-bar-h) + var(--safe-bottom))`. `--toaster-offset-bottom`
  is declared once on `:root` and consumed by `AppToaster`, which portals to `<body>`,
  so "while a bar is present" is runtime state: the bar sets the variable on
  `document.documentElement` while mounted and restores it on unmount. `MobileTabBar`
  stays visible - leaving the client must never require dismissing a piece.
  Governs R13.

- KTD7. **Rejection presets are a client-side constant producing an ordinary
  `rejection_reason` string, and they change what the learning loop is fed.** No
  endpoint or schema change: the preset satisfies the route's existing non-empty
  check. The consequence to accept knowingly is semantic, not structural -
  `recordRejectionLearning` runs `distillRejectionToRule` on the reason text, so
  preset-only rejections hand it a small closed set of strings instead of an
  operator's own words. Free text appends to the preset rather than replacing it,
  which is what keeps a distinct objection reaching the distiller. Governs R18.

- KTD9. **`DesktopHandoffScreen` is wired, not rewritten.** It already takes `title`,
  `body`, `resumeHref`, `copyLabel`, and `footer`, already handles a refused
  clipboard, and has zero callers. Six call sites supply six bodies. Governs R20, R21.

- KTD10. **Video gating is shell-owned state keyed on the first `play` event.** Not
  persisted, not per-piece-remembered: reopening a piece re-locks. The rule is "you
  looked at this before deciding", which is a property of the sitting. The state sits
  in the shell rather than the video branch so it can reach the bar through KTD5's
  `approveBlockedReason`. Governs R16.

- KTD12. **`workspace_content_stats` gains a `rejected_count` column, and this is the
  release's one authorized migration.** (session-settled: user-directed - instantiates
  the repair Key Decision.) The defect, verified against production on 2026-08-29:
  `content_outputs_review_status_check` admits `rejected`;
  `update_workspace_content_stats()` builds its target column as `<status> || '_count'`
  and runs it through `EXECUTE format('… SET %I = %I + 1 …')`; the table has only
  `draft_count`, `pending_review_count`, `approved_count`, `published_count`. A
  rejection therefore updates a column that does not exist, which raises inside an
  `AFTER` trigger and aborts the transaction. Production evidence: 2,064 rows across
  four statuses, **zero** `rejected`, **zero** with a `rejection_reason`; the trigger
  is present and enabled. Adding the column is preferred over teaching the function to
  skip unknown statuses, because the count is the thing the release's own pill reads
  and a silently-skipped status would reintroduce a lying number. Governs R26.

### High-Level Technical Design

Navigation on a phone. Chat and Feed are two routes, not two views of one route
(KTD11):

```mermaid
stateDiagram-v2
    [*] --> Chat: open a client
    Chat --> Feed: tap Feed (pill) → /library
    Feed --> Chat: tap Chat (pill) → /w/[id]
    Chat --> History: tap the conversation title
    History --> Chat: pick a chat, or New chat
    Feed --> Piece: tap a card
    Piece --> Feed: back control, or the pill
    Piece --> Reject: tap Reject
    Reject --> Feed: choose a reason, confirm
    Reject --> Piece: dismiss
    Chat --> More: tap the workspace More control
    Feed --> More: tap the workspace More control
    More --> Handoff: tap any of the four
    Handoff --> Chat: back
    Piece --> Handoff: storyboard
```

The live count's inputs, corrected after review. The three existing signals observe
arrivals only; the interval is what corrects a decision taken elsewhere (KTD3):

```mermaid
flowchart LR
    S["layout.tsx server fetch<br/>pending_review_count"] --> P["WorkspaceProvider<br/>awaitingReviewCount"]
    R["chat SSE turn end"] --> K["feedRefreshKey<br/>(arrivals only)"]
    L["realtime INSERT<br/>content_outputs (debounced)"] --> K
    W["useInFlightRunWatcher"] --> K
    K --> RR["router.refresh()<br/>re-runs the layout fetch"]
    RR --> P
    V["viewer approves / rejects<br/>local decrement"] --> P
    I["60s interval<br/>decisions taken elsewhere"] --> RR
    P --> T["WorkspaceTabs pill<br/>Feed · N"]
```

### Assumptions

Both assumptions the previous revision carried have been replaced by verified fact.
`update_workspace_content_stats()` and `content_outputs_stats_trigger` were read from
`supabase/baseline/0001_public_schema.sql` and confirmed live against production; the
trigger does fire on `UPDATE OF review_status`, and the `rejected_count` gap is
KTD12's subject. `pending_review_count` is therefore trustworthy for the three
statuses that have columns, which includes the one the pill reads.

One assumption remains: no new provider, model, or external host is introduced, so no
SSRF allowlist or CSP change is required.

### Sequencing

Phase A (U14, U1, U2, U3) repairs the database defect, then lays the shell and
navigation every later unit renders inside. U14 leads because U11's value depends on
it. Phase B (U4, U5, U6) makes the feed correct. Phase C (U7-U11, U15) is the judging
surface. Phase D (U13, U16) is the hand-offs and the chat surface. Within a phase,
units are independent unless `Dependencies` says otherwise.

---

## Implementation Units

### Unit Index

| U-ID | Title | Primary files | Depends on |
|---|---|---|---|
| U14 | Repair the rejection defect | `supabase/prepared/`, `supabase/migrations/` | - |
| U1 | Shell sizing and the decision-bar rung | `src/app/globals.css`, `src/app/w/[workspaceId]/layout.tsx` | - |
| U2 | The `Chat \| Feed` pill and the More sheet | `src/components/workspace/WorkspaceTabs.tsx`, `src/app/w/[workspaceId]/layout.tsx` | U1 |
| U3 | DESIGN.md §14 chat-first exception | `DESIGN.md` | U2 |
| U4 | Live awaiting-review count | `src/components/workspace/WorkspaceProvider.tsx`, `WorkspaceTabs.tsx`, `ContentFeed.tsx` | U2 |
| U5 | Chat full-width, feed on `/library` | `src/app/w/[workspaceId]/page.tsx`, `ChatPanelWrapper.tsx` | U2 |
| U6 | Feed card and filters at phone width | `src/components/workspace/ContentFeedItem.tsx`, `ContentFeedFilters.tsx` | U1 |
| U7 | The pinned decision bar | `src/components/workspace/ContentDetailPanel.tsx`, `PhoneDecisionBar.tsx` | U1, U6 |
| U8 | Article truncation and the desktop escape | `src/components/workspace/ContentDetailPanel.tsx` | U7 |
| U9 | Inline video and play-to-unlock | `src/components/workspace/ContentDetailPanel.tsx` | U7 |
| U10 | Carousel swipe and the `3 of 5` counter | `src/components/workspace/ContentDetailPanel.tsx` | U7 |
| U11 | Reject as a one-tap bottom sheet | `src/components/workspace/RejectDialog.tsx`, `ContentFeed.tsx` | U1, U14 |
| U13 | Desktop hand-off on five surfaces | `src/app/w/[workspaceId]/{brand,automations,connectors,config,video}/`, `src/app/mission-control/onboard/` | U1 |
| U15 | The phone conversation switcher | `src/components/workspace/ChatPanel.tsx`, `useChatSwitcher.ts` | U5 |
| U16 | The chat surface at phone width | `src/components/workspace/ChatPanel.tsx` | U5 |
| U17 | An addressable open piece | `src/components/workspace/ContentFeed.tsx` | U7 |

U12 is intentionally absent: its unsaved-edit guard stays deferred, while its
addressing half returns as U17 (settled 2026-08-29, mid-implementation). U-IDs are
never renumbered, so the gap stays.

### U17. An addressable open piece

**Goal:** An open piece has its own URL, so U8's excerpt can offer a real "open this on a
desktop" link and a piece can be handed to a colleague.

**Requirements:** R24a, and the half of R15 U8 could not deliver.

**Dependencies:** U7.

**Files:** `src/components/workspace/ContentFeed.tsx`, `src/components/workspace/ContentDetailPanel.tsx`,
`src/components/workspace/__tests__/open-piece-address.test.tsx` (new)

**Approach:**

1. Move `openId` from local `useState` to a search param on the existing route, so opening a
   piece is a navigation and the URL names the piece.
2. Make `ContentFeed`'s conversation-change reset skip its MOUNT run. Today it clears `openId`
   whenever `conversationId` changes, and its own comment relies on that firing once at mount
   against an already-null value — a no-op. Once `openId` comes from the URL, that same mount run
   would clear a deep-linked piece before it renders.
3. U8's excerpt swaps its "Show the rest" note for a link to that URL, keeping the button as the
   in-place option.
4. **Not in scope:** the OS back-gesture unsaved-edit guard. `popstate` is not cancelable, and
   delivering it needs the dirty flag lifted out of the panel and the entry re-pushed on decline.
   That stays deferred.

**Test scenarios:**

- Opening a piece puts its id in the URL; closing removes it.
- A URL naming a piece opens that piece directly, and it survives the mount-run reset.
- Switching conversation still clears an open piece — the reset is skipped only on mount.
- The excerpt's desktop link points at the piece's own URL.
- The existing "Back to feed" unsaved-edit guard still fires.

**Verification:** paste a piece's URL into a second browser and land on that piece.

---

### U14. Repair the rejection defect

**Goal:** A rejection saves. The status, the reason, and the learning step all persist.

**Requirements:** R26. Covers AE5 (persistence half).

**Dependencies:** none. Leads Phase A.

**Files:**

- `supabase/prepared/20260829_01_workspace_content_stats_rejected_count.sql` (new)
- `supabase/migrations/` (graduated after the prod apply)
- `__tests__/integration/rejection-persists.test.ts` (new)

**Approach:**

1. Add `rejected_count integer DEFAULT 0` to `workspace_content_stats`, matching the
   four existing counters. Follow this repo's hand-run convention: stage in
   `supabase/prepared/`, apply to production **before** the code merges, then graduate
   the file into `supabase/migrations/`.
2. Backfill is a no-op by measurement, not by assumption - production holds zero
   `rejected` rows - but write the backfill as a count over `content_outputs` anyway,
   so the column is correct if any row is rejected between the apply and the merge.
3. Do not change `update_workspace_content_stats()`. Its `<status> || '_count'`
   derivation becomes correct once every status the CHECK admits has a column, and
   teaching it to skip unknown statuses would let the pill's number lie silently
   (KTD12).
4. Re-run the census after applying: every value in
   `content_outputs_review_status_check` must have a matching `_count` column.

**Execution note:** prove the defect before fixing it. Reject a piece in a scratch
workspace against the unpatched schema and capture the error, then re-run after the
apply. A migration whose "before" state was never observed cannot be shown to have
fixed anything.

**Test scenarios:**

- Rejecting a piece returns 200 and the row's `review_status` reads `rejected`.
- The rejected piece's `rejection_reason` is stored.
- `workspace_content_stats.pending_review_count` decrements and `rejected_count`
  increments on the same rejection.
- Approving still works - the migration touches a shared trigger path.
- Every status in the `review_status` CHECK has a matching counter column.

**Verification:** a rejection taken through the existing desktop dialog persists and
is visible in `content_outputs`.

**SHIPPED 2026-08-29 as #714 (`8d8fe047`), ahead of the rest of the release.** Migration
applied to prod before the merge; census green across all five statuses. Verified end to end
through the real application by the product owner: the first rejection in the product's
history saved at 18:54:40 UTC, counters moved 93 -> 92 pending and 0 -> 1 rejected, and
`recordRejectionLearning` — code that had never executed in production — ran and wrote one
proposed rule. U11's dependency is satisfied.

---

### U1. Shell sizing and the decision-bar rung

**Goal:** The workspace sizes to the visible viewport on a phone, and the bottom stack
has a declared slot for the decision bar before anything renders into it.

**Requirements:** R23, R13 (partial).

**Dependencies:** none.

**Files:**

- `src/app/w/[workspaceId]/layout.tsx`
- `src/app/globals.css`
- `__tests__/app/workspace-shell-mobile-chrome.test.ts` (new)

**Approach:**

1. Replace the layout's `h-screen` sizing below `lg` with a dvh-aware measure. Do
   **not** reuse `.mobile-shell-height`: it subtracts `--mobile-header-h` (3.75rem,
   "the mobile dashboard header"), and the `/w/*` shell renders no such header - it
   renders `MissionControlHeader` at `h-16` and `WorkspaceTabs` in normal flow, both
   of which flex already subtracts. Reusing it double-counts a header and leaves a
   dead band. Add a sibling utility computing
   `calc(100dvh - var(--mobile-tab-bar-h) - var(--safe-bottom))`, with a comment
   saying why the header term is absent here.
2. Add the decision-bar rung at `calc(var(--mobile-tab-bar-h) + var(--safe-bottom))` -
   flush above `MobileTabBar`, not above rung 1. Nothing else occupies rung 1 on
   `/w/*`.
3. The `--toaster-offset-bottom` raise is **not** in this unit. It is runtime state
   owned by the bar's component (KTD6); U7 performs it. U1 only declares the rung.

**Patterns to follow:** the existing rung definitions at `src/app/globals.css` lines
391-438, and their comment style explaining each rung's arithmetic. Assert these the
way `__tests__/app/dashboard-layout-mobile-chrome.test.ts` does - by reading
`globals.css` as text, because jsdom does not resolve `calc()` over custom properties.

**Test scenarios:**

- The workspace shell's phone height class is present and the `h-screen` pin is not.
- The new height utility does not subtract `--mobile-header-h`.
- The decision-bar rung's `bottom` is `--mobile-tab-bar-h` + `--safe-bottom`.

**Verification:** at 390px in a real browser, the last feed card is reachable by
scrolling, is not obscured by browser chrome, and leaves no dead band above the tab
bar.

---

### U2. The `Chat | Feed` pill and the More sheet

**Goal:** A phone shows two primary destinations and a workspace-level overflow
control; desktop keeps its six tabs.

**Requirements:** R1, R2, R5, R7.

**Dependencies:** U1.

**Files:**

- `src/components/workspace/WorkspaceTabs.tsx`
- `src/app/w/[workspaceId]/layout.tsx`
- `src/components/workspace/__tests__/WorkspaceTabs-phone.test.tsx` (new)

**Approach:**

1. Move `<WorkspaceTabs>` inside `<WorkspaceProvider>` in the layout (KTD1). The
   provider renders no DOM, so the flex column is unchanged. This is what makes U4
   possible at all.
2. Keep the module-private `TABS` list as the single source of tab identity and derive
   both treatments from it. A second hardcoded list is how the two disagree about
   which tab is active.
3. Render the pill's two segments as `Link`s to the KTD11 routes: Chat to
   `/w/[workspaceId]`, Feed to `/w/[workspaceId]/library`. The sheet carries the
   remaining four.
4. **Do not label the overflow control "More."** `MobileTabBar` already renders a
   `More` button opening a sheet titled "More" on every screen in this shell, so two
   controls a thumb apart would open two different sheets under one word - the same
   class of collision the unscoped-feed decision removed. Use a workspace-scoped label.
5. Mark each sheet row as needing a desktop before it is tapped (R2). U13 supplies
   what the row lands on.
6. Read the awaiting-review count from `useWorkspace()` and render it on the Feed
   segment, omitted entirely at zero. Give the segment an accessible name stating what
   the number means.

**Patterns to follow:** `src/components/dashboard/MobileTabBar.tsx` for the active
state and 44px targets; `BottomSheet` for the sheet.

**Test scenarios:**

- Below `lg`, exactly two primary destinations render; Chat is active at `/w/[id]` and
  Feed is active at `/w/[id]/library`.
- The Feed segment links to `/w/[workspaceId]/library`.
- The four remaining tabs are present in the sheet, each labelled as needing a desktop.
- The workspace overflow control's label differs from `MobileTabBar`'s "More".
- At or above `lg`, all six tabs render as today and the pill does not.
- A count of 0 renders no badge; a count of 3 renders `3` with an accessible name
  naming what the 3 counts.
- Every phone control measures at least 44px.
- *Mutation guard:* deleting an entry from `TABS` removes it from both treatments,
  proving neither is hardcoded.

**Verification:** navigating to each of the six routes marks the correct control
active in both treatments.

---

### U3. DESIGN.md §14 chat-first exception

**Goal:** §14 records that the client workspace lands on Chat, and why, so the next
reviewer does not "fix" it back to results-first.

**Requirements:** R22.

**Dependencies:** U2.

**Files:** `DESIGN.md`

**Approach:**

1. Amend §14's split-pane rule to name the exception and its reason: a studio makes
   one artefact on request, a client workspace runs an ongoing relationship, so its
   operator arrives to say something rather than to collect a result.
2. Add U1's decision-bar rung to §14's "Mobile floating stack" table.

**Test expectation:** none - documentation. The behaviour it describes is asserted in
U2 and U7.

**Verification:** §14 read cold explains why this surface differs from the three
studios, without reference to this plan.

---

### U4. Live awaiting-review count

**Goal:** The Feed badge rises when work lands and falls when a piece is decided,
without a page reload.

**Requirements:** R3, R4. Covers AE1.

**Dependencies:** U2.

**Files:**

- `src/components/workspace/WorkspaceProvider.tsx`
- `src/components/workspace/WorkspaceTabs.tsx`
- `src/components/workspace/ContentFeed.tsx`
- `src/components/workspace/__tests__/awaiting-review-count.test.tsx` (new)

**Approach:**

1. Hold `awaitingReviewCount` in `WorkspaceProvider`, seeded from the `stats` prop the
   layout already fetches.
2. Correct it through `router.refresh()` (KTD3), which re-runs the layout's existing
   service-client fetch and re-seeds the provider. No new endpoint: the two candidate
   routes are staff-gated and 403 for workspace owners, and the stats table's RLS is
   owner-only.
3. Decrement when `applyReviewResult` moves a piece out of `pending_review`. Route
   this through the provider rather than recomputing from loaded items - the feed is
   paginated, so a derived count undercounts a long backlog.
4. Refresh on `feedRefreshKey` for arrivals, and on a 60s interval for decisions taken
   elsewhere. Name the interval as the mechanism for that case, not as a backstop, so
   a later reader does not delete it as redundant.

**Execution note:** prove the decrement against the real `applyReviewResult` call, not
a stub - a count wired to a mocked reviewer passes while the production path never
decrements.

**Test scenarios:**

- Seeded from stats, the pill renders that number.
- An approval decrements the count by exactly one.
- A rejection decrements the count by exactly one.
- A failed review request leaves the count unchanged.
- A `feedRefreshKey` bump triggers a refresh.
- The interval triggers a refresh, re-syncing a count changed by another actor.
- The count never renders below zero.

**Verification:** approve a piece on a phone; the badge drops immediately and still
reads correctly after a manual refresh.

---

### U5. Chat full-width, feed on `/library`

**Goal:** The Chat route shows the chat on a phone, and the chat stops mounting when
the viewer is elsewhere.

**Requirements:** R1, R6, R12. Covers AE2.

**Dependencies:** U2.

**Files:**

- `src/app/w/[workspaceId]/page.tsx`
- `src/components/workspace/ChatPanelWrapper.tsx`
- `src/components/workspace/__tests__/phone-chat-route.test.tsx` (new)

**Approach:**

1. Below `lg`, `/w/[workspaceId]` renders the chat full-width and does not render its
   desktop feed pane (KTD11). Today nothing gates `<main>` by viewport, so without this
   the phone would paint chat and feed stacked on one screen - and before it, "land on
   Chat" had no implementation at all.
2. Replace `ChatPanelWrapper`'s `hidden lg:block` with a `useViewport()` branch,
   holding the mount until `isResolved` so the panel does not mount for one render and
   fire its conversation fetch.
3. The chat unmounts when the viewer navigates to another route, not when a CSS class
   hides it. Record KTD4's consequence at the call site: an in-flight turn's stream
   ends, and `useInFlightRunWatcher` will not adopt a run that started after its own
   mount.
4. Delete the release-1 comment deferring this decision and record the ordering
   constraint in its place.
5. `/library` needs no scoping change (KTD2); AE2 is satisfied by the routing, and the
   test below pins that rather than asserting a change that no longer exists.

**Test scenarios:**

- Below `lg` at `/w/[id]`, the chat renders and the feed pane does not.
- At `/w/[id]/library` below `lg`, the feed renders workspace content with no
  conversation set.
- Below `lg` on a non-Chat route, `ChatPanel` is absent from the tree - assert absence
  of the component, not of its painted styles.
- Below `lg` on a non-Chat route, no conversation fetch is issued.
- At or above `lg`, `/w/[id]` renders the chat split and the conversation-scoped feed
  as today.
- The desktop split's persisted width is unaffected.

**Verification:** open a client on a phone; the chat fills the screen. Tap Feed;
content appears without having typed anything.

---

### U6. Feed card and filters at phone width

**Goal:** A feed card and its filters read and operate at 390px.

**Requirements:** R8, R9, R14 (card half).

**Dependencies:** U1.

**Files:**

- `src/components/workspace/ContentFeedItem.tsx`
- `src/components/workspace/ContentFeedFilters.tsx`
- `src/app/w/[workspaceId]/library/page.tsx`
- `src/components/workspace/__tests__/ContentFeedItem-phone.test.tsx` (new)

**Approach:**

1. Restack the card below `lg`: thumbnail and title on one row, status and actions
   below, rather than a single dense row with a right-aligned column.
2. Raise the `h-7` action buttons to the 44px floor - the whole of `ItemActions`,
   including the storyboard link and the publish control.
3. Raise `ContentFeedFilters`' three `<select>` elements to `min-h-[44px]`. They sit
   at `px-3 py-1.5` today and were outside step 2's reach, which would have left three
   controls breaking the plan's own success criterion.
4. Move the filters out of the shared header row into their own horizontally scrolling
   strip, so the page itself never scrolls sideways.
5. Force list view and hide the grid toggle **below `sm` (640px)**, not below `lg`.
   Below `sm` the grid already renders single-column, so removing the toggle there
   costs nothing; between 640px and 1024px two columns render fine and a tablet user
   would lose a working view for no reason.
6. Replace the card's hover-only `title` explanations with visible text below `lg`.
   This is five badges, not two: the regulated "Compliance gate" reason, the automation
   attribution, and `ItemFooterMeta`'s `awaitingGuidelineClearance`, `notCheckedYet`,
   and `requirementsFlagged`. A `title` attribute never fires on touch.

**Patterns to follow:** `ItemActions`' three existing rules (storyboard renders a link,
a regulated workspace renders a gate hint, otherwise approve/reject/publish) are
preserved exactly; only their presentation changes.

**Test scenarios:**

- Every action control on a phone card measures at least 44px.
- All three filter selects measure at least 44px.
- The card's rendered width does not exceed a 390px container.
- Each of the five badges' explanations is present as text content, not only as a
  `title` attribute.
- The storyboard link still renders for a storyboard piece.
- The grid toggle is absent below `sm` and present at 768px.
- *Mutation guard:* reverting one button to `h-7` fails the tap-target assertion.

**Verification:** at 390px, every card action and filter is tappable and no page
scrolls sideways. At 768px the grid toggle still works.

---

### U7. The pinned decision bar

**Goal:** Every format's open piece offers exactly one Approve and one Reject, pinned
above the tab bar, and a regulated piece says why it cannot be approved here.

**Requirements:** R13, R14, R19. Covers AE4, AE7.

**Dependencies:** U1, U6.

**Files:**

- `src/components/workspace/ContentDetailPanel.tsx`
- `src/components/workspace/PhoneDecisionBar.tsx` (new)
- `src/components/workspace/__tests__/phone-decision-bar.test.tsx` (new)

**Approach:**

1. Build the bar as its own component taking `awaitingDecision`, `canApprove`,
   `canReject`, `regulated`, and `approveBlockedReason` (KTD5). It renders nothing
   when the piece is not awaiting a decision.
2. Render it once from `ContentDetailPanel`'s shell, outside the four `DetailBody`
   format branches, so no format can be missed.
3. **Suppress `AttentionPanel`'s own `Approve as OK` and `Reject` below `lg`.** They
   are `h-7` (28px) and would sit in the scrolling body while the bar sits pinned -
   two Approve controls on the common flagged-article case, one of them breaking the
   44px floor. Keep its Edit control, raised to 44px, and keep its flags.
4. The bar sets `--toaster-offset-bottom` on `document.documentElement` while mounted
   and restores the previous value on unmount (KTD6). A CSS-only rule cannot do this;
   sonner portals to `<body>`.
5. Approve calls the same review endpoint the card's button calls, and holds its own
   in-flight disabled state so a double-tap cannot double-post. Reject delegates to the
   feed's existing rejection dialog.
6. A regulated workspace renders the reason as visible text plus a link to
   `/dashboard/clients/[workspaceId]/approvals`, in place of the Approve control.
7. Render a refusal from the endpoint inside the piece, not only as a toast (R19),
   matching §14's existing rule for split-pane studios. A carousel's 422
   (`carousel_qa_required` / `carousel_qa_blocked`) renders its message here too;
   decoding `reasons[]` stays deferred.
8. Constrain the panel's `max-w-[1080px]` regions and `md:grid-cols-2` layouts to
   single-column below `lg`.

**Test scenarios:**

- The bar renders for a text piece awaiting review.
- The bar renders for a carousel, a graphic, and a video piece awaiting review - one
  assertion per branch, since a missed branch is the defect this unit prevents.
- A flagged text piece below `lg` renders exactly one Approve control.
- The bar does not render for an already-approved piece.
- A regulated piece renders the reason as text and the approvals link, and no Approve.
- A 403 and a 422 each render their message inside the piece.
- The bar clears the bottom tab bar - assert the rung class, not a pixel value.
- The toaster offset is raised while the bar is mounted and restored on unmount.
- *Mutation guard:* removing the bar from the shell fails all four format assertions.

**Verification:** open one piece of each format on a phone; exactly one decision bar is
present and reachable without scrolling.

---

### U8. Article truncation and the desktop escape

**Goal:** A text piece shows enough to judge it, and offers a named way to read the rest.

**Requirements:** R15.

**Dependencies:** U7.

**Files:**

- `src/components/workspace/ContentDetailPanel.tsx`
- `src/components/workspace/__tests__/article-phone-truncation.test.tsx` (new)

**Approach:**

1. Below `lg`, render the headline, **the first three paragraphs** of the resolved
   body, and every attention flag; truncate the remainder. The number is stated so two
   implementers build the same cut; adjust it once against real pieces if three reads
   wrong, and change it here rather than leaving it implicit.
2. Flags render above the body. A flag the reviewer must scroll past the article to
   find is not surfaced.
3. Follow the truncated body with a link that opens the same piece on a desktop, using
   U13's hand-off wording so the two escapes read alike.
4. Cut at a paragraph boundary in the resolved body, never mid-sentence.
   `resolveArticleBody` is the body-field resolver; do not add a second one.

**Test scenarios:**

- A six-paragraph article renders three paragraphs on a phone and six at desktop width.
- Every attention flag renders regardless of truncation.
- Flags appear before the body in document order.
- The escape link is present for a truncated piece and absent for a two-paragraph one.
- A three-paragraph article renders in full with no escape.

**Verification:** a 400-word piece reads as an excerpt with a working escape; a 60-word
piece reads in full with none.

---

### U9. Inline video and play-to-unlock

**Goal:** A video plays in place, and Approve unlocks once the reviewer has started it.

**Requirements:** R16. Covers AE3.

**Dependencies:** U7.

**Files:**

- `src/components/workspace/ContentDetailPanel.tsx`
- `src/components/workspace/__tests__/video-phone-gate.test.tsx` (new)

**Approach:**

1. Add `playsInline` to the video element. Its absence is why iOS Safari takes the
   video full-screen today, which the brief explicitly rejects.
2. Render the caption and context above the video.
3. Lift the `play` handler's state to `ContentDetailPanel`'s shell (KTD10) and pass the
   locked reason down as `approveBlockedReason`. Keeping it in the video branch would
   force a second, in-branch Approve control - the per-format duplication KTD5 exists
   to prevent.
4. Associate the reason with the disabled Approve control via `aria-describedby`, so a
   screen-reader user hears why it is disabled rather than only that it is.

**Test scenarios:**

- Approve is disabled before any play event and its reason is present as text.
- The reason is associated with the Approve control by `aria-describedby`.
- Approve is enabled after a `play` event.
- Approve stays enabled after a subsequent `pause`.
- Reject is never gated.
- The video element carries `playsInline`.
- Closing and reopening the piece re-disables Approve.

**Verification:** on a physical iPhone, the video plays within the page and Approve
becomes usable once it starts.

---

### U10. Carousel swipe and the `3 of 5` counter

**Goal:** A carousel is navigable by thumb and states the reviewer's position.

**Requirements:** R17.

**Dependencies:** U7.

**Files:**

- `src/components/workspace/ContentDetailPanel.tsx`
- `src/components/workspace/__tests__/carousel-phone-viewer.test.tsx` (new)

**Approach:**

1. Below `lg`, present slides one at a time with horizontal swipe and visible
   previous/next controls. Dots alone are insufficient - a reviewer needs to know a
   fifth slide exists.
2. Render the position as `N of M`.
3. Approve is never gated on slides viewed.
4. Handle the half-rendered carousel: `carousel-awaiting-images-feed.test.tsx` records
   a measured production window of ~3m49s where some slides carry images and others
   render the "Slide N - no image" placeholder. Indicate in the counter that images are
   still arriving, reusing the feed's existing awaiting-image signal rather than
   building a second detector.

**Execution note:** exercise this against a genuinely in-progress carousel fixture, not
only a complete one. The in-progress state is measured production behaviour.

**Test scenarios:**

- A five-slide carousel renders `1 of 5` initially and `3 of 5` after two advances.
- The next control is disabled on the final slide; previous is disabled on the first.
- Approve is enabled on slide one.
- A carousel whose images are still rendering shows that in the counter.
- A single-slide carousel renders no navigation controls.

**Verification:** swipe through a five-slide carousel on a phone; the counter tracks.

---

### U11. Reject as a one-tap bottom sheet

**Goal:** Rejecting costs one tap on a reason and one on confirm, with no keyboard -
and it saves.

**Requirements:** R18, R19, R26. Covers AE5.

**Dependencies:** U1, U14.

**Files:**

- `src/components/workspace/RejectDialog.tsx`
- `src/components/workspace/ContentFeed.tsx`
- `src/components/workspace/reject-reasons.ts` (new)
- `src/components/workspace/__tests__/reject-sheet-phone.test.tsx` (new)

**Approach:**

1. Present the existing `RejectDialog` as a `BottomSheet` below `lg` and as the current
   modal above it. One component, two presentations - not a second rejection dialog.
2. **Remove `autoFocus` from the textarea below `lg`.** It sits at
   `RejectDialog.tsx:52` and would raise the on-screen keyboard the instant the sheet
   opens, before the preset chips are even reachable - defeating the one-tap design
   this unit exists to deliver. Keep it in the desktop modal.
3. Add preset reasons as a shared constant. Selecting one satisfies the existing
   non-empty check, so the endpoint contract is untouched (KTD7).
4. Keep the free-text field, appending to the chosen preset rather than replacing it.
5. **Keep the sheet open until the request settles.** `ContentFeed`'s
   `handleRejectConfirm` calls `setRejectingId(null)` at line 418, four lines before
   the fetch at 422, and the dialog is mounted `open={!!rejectingId}` - so the sheet is
   already gone when a refusal arrives, which is why refusals are toasts today.
   Change `onConfirm` to return a result carrying its refusal reason (DESIGN.md §14's
   stated rule, never a bare boolean), render that inside the sheet, and clear
   `rejectingId` only on success.
6. Keep submit disabled until a reason exists, matching the endpoint's 400.

**Test scenarios:**

- Tapping a preset then submitting posts a non-empty `rejection_reason`, and the piece
  is rejected in the database.
- The textarea does not hold focus when the phone sheet opens.
- The textarea does hold focus in the desktop modal.
- Submit is disabled with no preset and no free text.
- Free text appends to a selected preset rather than replacing it.
- Free text alone, with no preset, still submits.
- A refusal renders inside the sheet and the sheet stays open.
- A success closes the sheet.
- Every preset chip measures at least 44px.
- `recordRejectionLearning` receives the preset string for a preset-only rejection, and
  preset-plus-free-text when both are given (KTD7's named consequence).

**Verification:** reject a piece on a phone without the keyboard appearing, then
confirm the rejection is stored.

---

### U13. Desktop hand-off on five surfaces

**Goal:** The five wide-screen surfaces state honestly that they need a desktop and
offer a copyable link.

**Requirements:** R20, R21.

**Dependencies:** U1.

**Files:**

- `src/app/w/[workspaceId]/brand/`
- `src/app/w/[workspaceId]/automations/`
- `src/app/w/[workspaceId]/connectors/`
- `src/app/w/[workspaceId]/config/`
- `src/app/w/[workspaceId]/video/[id]/`
- `src/app/mission-control/onboard/`
- `src/components/workspace/__tests__/desktop-handoff-routes.test.tsx` (new)

**Approach:**

1. Wire `DesktopHandoffScreen` at each of the five workspace surfaces (KTD9). It
   already exists with the right API and zero callers.
2. Write a specific body per surface naming what actually needs the width - side-by-side
   colour and font editing for Brand Setup, the shot arrangement for the storyboard. A
   single generic sentence repeated five times tells the reader nothing.
3. Gate on `useViewport().isResolved` so the desktop surface does not mount for one
   render at phone width.
4. The onboarding wizard stays readable and gains the same hand-off, per the brief's
   third scope bucket - it is not replaced by the wall.
5. The feed's storyboard link keeps pointing at `/w/[workspaceId]/video/[id]`. The wall
   is what the link lands on; the link itself does not disappear.

**Test scenarios:**

- Each of the five routes renders the hand-off below `lg`.
- Each renders its own body text, not a shared string.
- Each renders its real surface at or above `lg`.
- The copy control is present and at least 44px.
- The onboarding wizard renders its content below `lg` alongside the hand-off, rather
  than replacing it.
- Below `lg`, the wide-screen component does not mount on any of the five.

**Verification:** tap each of the four overflow rows and a video card's storyboard link
on a phone; each lands on a wall that explains itself.

---

### U15. The phone conversation switcher

**Goal:** Tapping the open conversation's title on a phone opens the full switcher.

**Requirements:** R10, R11. Covers AE8.

**Dependencies:** U5.

**Files:**

- `src/components/workspace/ChatPanel.tsx`
- `src/components/workspace/useChatSwitcher.ts`
- `src/components/workspace/__tests__/chat-switcher-phone.test.tsx` (new)

**Approach:**

1. Render the open conversation's title as a tappable control in the phone chat header,
   with New chat beside it.
2. Below `lg`, present `useChatSwitcher`'s existing state - search, the active list,
   the archived list, restore, New chat - inside `BottomSheet` rather than today's
   `absolute top-full … max-h-[300px]` dropdown, which would clip at 390px. Above `lg`
   the dropdown is unchanged.
3. Reuse the already-factored `SwitcherNote`, `ConversationRow`, and `SearchResultRow`
   components. No second switcher: the hook's header documents why the state lives
   there and the rendering next to the header it hangs off.
4. Every row meets the 44px floor, and shows who started the conversation and when.
5. Do **not** autofocus the search field - the same keyboard trap U11 removes from the
   reject sheet.

**Test scenarios:**

- Below `lg`, tapping the title opens a sheet, not the dropdown.
- The sheet presents search, the active list, the archived tab, restore, and New chat.
- Picking a conversation closes the sheet and loads that conversation.
- An archived conversation stays read-only until restored.
- The search field does not hold focus when the sheet opens.
- Every row measures at least 44px.
- At or above `lg`, the dropdown renders as today and the sheet does not.

**Verification:** on a phone, open a chat from last week via search and reply in it.

---

### U16. The chat surface at phone width

**Goal:** The conversation, the composer, and attachments work at 390px - the surface
the release's own finish-line test depends on.

**Requirements:** R25, R12 (the in-flight rule).

**Dependencies:** U5.

**Files:**

- `src/components/workspace/ChatPanel.tsx`
- `src/components/workspace/ChatMessage.tsx`
- `src/components/workspace/__tests__/chat-panel-phone.test.tsx` (new)

**Approach:**

1. `ChatPanel` has never rendered below `lg` - release 1 shipped it `hidden lg:block` -
   so it has only ever been laid out for a 38%-wide desktop column and carries almost
   no responsive handling. Give the message list, the composer, and the attachment
   controls a phone layout: 44px targets, no sideways scroll, and a message list that
   scrolls independently of the page.
2. Reconsider `handleKeyDown`'s bare-Enter send at phone width. On a soft keyboard
   Enter is the newline key, so a multi-sentence instruction sends after its first
   line. Keep desktop behaviour unchanged.
3. Give the send-then-leave path a test (KTD4): leaving Chat mid-turn ends the stream
   and the run is not adopted. Whatever the chosen behaviour, it must be asserted
   rather than discovered.

**Test scenarios:**

- The message list scrolls independently of the page at 390px.
- The composer and its controls measure at least 44px.
- A long agent message does not force horizontal page scroll.
- At phone width, Enter inserts a newline rather than sending.
- At desktop width, Enter still sends.
- Navigating away mid-turn unmounts the panel and the in-flight run is not adopted.

**Verification:** dictate a two-sentence instruction on a physical phone and send it
deliberately; the conversation is readable and scrollable throughout.

---

## Verification Contract

**Commands** (run from the worktree root):

- `npm run test:run -- --maxWorkers=4` - the full Vitest suite. Default parallelism
  flakes; `--maxWorkers=4` is the documented setting. Never pipe to `tail` - it hides
  the exit code.
- `npx vitest run <path>` - a single file during development.
- `npm run build` - required before calling any branch green. Vitest can pass through a
  deploy-killing type error, and the build type-checks `scripts/` too.

**Test tree coverage:** tests live in BOTH `src/**/__tests__/` and the top-level
`__tests__/`. A run scoped to one tree reports a true but irrelevant pass.

**Migration gates (U14):**

- The prepared statement is applied to production **before** the code merges, then
  graduated into `supabase/migrations/`.
- The census re-runs after the apply: every value in `content_outputs_review_status_check`
  has a matching `_count` column in `workspace_content_stats`.
- A rejection is taken end to end against production and the row is read back.

**Quality gates:**

- Every unit's test scenarios pass.
- `npm run build` succeeds.
- No page in `/w/*` scrolls horizontally at 390px, checked in a real browser.
- Every new interactive control measures at least 44px.
- **The `VoiceCloneSheet` claim was wrong and is withdrawn.** Planning recorded it as a
  known red on `main`. Checked on 2026-08-29: it passes 45/45 on `main`, and 45/45 on
  this branch in isolation. It fails only under full-suite load, on a 10s timeout — a
  flake, not a red. Do not cite it as a known-failing test; compare failing test
  **names** against `main` before treating any red as pre-existing.

**Manual verification, on a physical phone:** the commissioning walk end to end - open
a client, send an instruction, background the browser, return, find the piece in the
Feed, approve it. Then reject one. This is the release's own finish-line test and no
automated assertion substitutes for it.

---

## Definition of Done

**Global:**

- All 15 units complete, each with its test scenarios passing.
- U14's migration applied to production, graduated into `supabase/migrations/`, and its
  census green.
- `npm run build` green; full suite green apart from the documented `main` red.
- `DESIGN.md` §14 carries the chat-first exception and the new rung (U3).
- The brief at `origin` needs no correction to match what shipped.
- No dead-end or experimental code from abandoned approaches remains in the diff.
- Exactly one schema change shipped - U14's. Any second migration stopped and asked.

**Per unit:** the unit's Verification line is satisfied by observation, not by
inference from a passing test.

**Not done until:** the manual commissioning walk *and* a rejection have both been
completed on a physical phone by a person, not simulated by a viewport resize.
