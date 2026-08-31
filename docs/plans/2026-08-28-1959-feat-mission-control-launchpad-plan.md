---
title: Mission Control Launchpad - Plan
type: feat
date: 2026-08-28
topic: mission-control-launchpad
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
deepened: 2026-08-28
---

# Mission Control Launchpad - Plan

## Goal Capsule

- **Objective:** An account manager opening Mission Control — on a desktop or a phone — lands on a launchpad where every live client is one tap away, sees in one line how many things need a human, and can read each client's output at a glance, without the review backlog, test clients, or half-onboarded clients getting in the way.
- **Means:** Rebuild the `/mission-control` front page as a tile grid with fold-away secondary sections and a numbers strip (direction "A + C's summary line"), add a stored test-client switch, and give the shell shared by `/mission-control/*` and `/w/*` a phone treatment that reuses the dashboard's bottom tab bar (KTD1, KTD6).
- **Product authority:** Andre (product owner), decided in the 2026-08-28 brainstorm and the planning scope check. This plan owns release 1 only: the front page, the test-client switch, and the shared phone shell with a stopgap for the workspace chrome. The phone pass on the client-workspace page content and the onboarding wizard is release 2 and is not active scope here.
- **Execution profile:** Three landable slices in dependency order (see Sequencing). The database change lands first and is hand-applied to production before any code that reads the new column merges (KTD3).
- **Stop conditions:** Stop and surface a blocker if the new column cannot be applied to production, if `workspace_content_stats.updated_at` proves not to move on content status changes, or if the shared tab-bar change breaks the `/dashboard` shell's tests in a way the plan did not anticipate.
- **Open blockers:** None. Three questions are deferred to implementation (see Outstanding Questions).
- **Tail ownership:** The implementer runs the Verification Contract gates; Andre runs the real-phone check and the three finish-line tests before release 1 is called done.

**Product Contract preservation:** changed per the confirmed planning scope check: R1 (live = unlocked, not Definitive lens), R22 (release-1 stopgap for the workspace chrome), R23 (non-staff see a staff-only note). Clarified without scope change: R2, R4, R7, R9, R12, R13, R14, R18. Added AE11–AE15. Added R26 and AE16 (query-failure screen) from document review. All original R/A/F/AE IDs kept.

---

## Product Contract

### Summary

Replace the current Mission Control front page with a launchpad: a health-check line, a grid of live-client tiles that open the workspace on tap, four collapsed rows with counts (Needs you, Onboarding, Test clients, Platform alerts), and a by-the-numbers strip. Add a "test client" switch so test workspaces can be filed away reliably. Make the page — and the shell every `/mission-control/*` and `/w/*` page shares — usable on a phone by swapping the fixed sidebar for the dashboard's existing bottom tab bar below the desktop breakpoint, with a stopgap so the workspace pages no longer spill off a phone screen. The implementation widens the page's one existing client query instead of adding reads, reuses the app's accordion, tab bar, and viewport hook, and lands as three slices: the database flag, the launchpad, the phone shell.

### Problem Frame

Mission Control is the staff cockpit: the only page that lists every client workspace. Today it renders the client directory as two columns of cards, then a "Needs you" list of every piece awaiting a human — 224 items, rendered one row per item and capped at the oldest 100 per lane — then platform alerts, then four stat cards and two more lists of the same clients. Ten clients, eight of which are tests or still onboarding, share the same visual weight as the two production clients. An account manager who opens the page to get into their client's workspace scrolls past all of it; the sidebar list or a bookmarked URL is faster than the page.

On a phone the page is unusable. The shell renders a fixed 260px sidebar next to the content, and nothing under `/mission-control` or `/w` knows about the phone treatment the `/dashboard` shell shipped on 2026-08-14 (bottom tab bar, viewport hook, bottom sheet). The August mobile plan excluded Mission Control "by design"; that decision is reversed here.

### Key Decisions

- **The page is a launchpad for account managers, not a scoreboard or a to-do list.** (session-settled: user-directed — chosen over a leadership health scoreboard and a reviewer to-do list: AMs are who open it every day.) Governs R1, R3, R5.
- **All four secondary sections fold away with a count in the header.** (session-settled: user-directed — chosen over keeping "Needs you" at the top as the page's thesis: the per-item list buried the clients; a per-client grouping with a count keeps the signal.) Governs R8, R9, R10, R11, R12.
- **Direction A + C's summary line: tile grid → fold rows → numbers strip, with a one-sentence health check under the title.** (session-settled: user-directed — chosen over direction B "my work list" and direction C "editorial front page" after reviewing rough sketches: it satisfies all three finish-line tests, reuses the existing phone bar, and is the cheapest.) Governs R1, R5, R7, R8, R17.
- **Same editorial style, new layout.** Cream/ink/rust, Fraunces + Inter, hairline borders per `DESIGN.md` §6.2–§6.3 and §7.2–§7.5; no new palette. (session-settled: user-directed — chosen over a new visual style or a denser ops-console look: one product, one look.) Governs R25.
- **A tile shows the AM's name, last activity, and total pieces produced — not an awaiting-review badge and not warning flags.** (session-settled: user-directed — chosen over a per-tile review badge and warnings-only tiles: tiles stay clean; the fold header carries the "needs you" signal.) Governs R2.
- **"Produced" = draft + awaiting review + approved + published.** (session-settled: user-directed — chosen over approved+published and published-only: it is what today's "Total Produced" means.) Governs R2, R7, R17.
- **Test clients are identified by a stored switch, not by their name.** (session-settled: user-directed — chosen over matching "test" in the name and over a per-AM hide toggle: reliable, and one small database change.) Governs R14, R15, R16.
- **The only stats are the four stored per-client counts.** (session-settled: user-directed — chosen over trends over time, publish destinations, and credits per client: cheap now; the rest is later work.) Governs R17.
- **Front page first, then the workspace-pages phone pass.** (session-settled: user-directed — chosen over doing the phone pass first or one combined release: two smaller reviews.) Governs the scope split in How This Work Fits Together.
- **Under 15 clients: a grid, no search.** (session-settled: user-directed — chosen over a searchable list: every client fits on one screen.) Governs R5.
- **The phone shell reuses the dashboard's bottom tab bar and viewport rule, and pins Mission Control as a visible tab for staff.** Today Mission Control lives inside the bar's "More" sheet; an AM on a phone needs one tap back to the launchpad, and the bar is one shared component so the dashboard gains the same pinned tab. Governs R18, R19, R21.
- **"Live" means unlocked — the same rule the workspace's front door enforces — not "Master Lens is Definitive".** A client can be promoted but never unlocked; keying tiles on the door's rule means a tile always opens, and such a client sits under Onboarding. (session-settled: user-approved — chosen over the page's current Definitive-lens gate: the two rules can disagree and the Definitive one produces a tile that bounces.) Governs R1, R10.
- **Release 1 includes a stopgap for the workspace chrome on a phone.** Tabs scroll sideways, the chat panel hides on phones so the feed shows, content clears the bar. (session-settled: user-approved — chosen over shipping `/w/*` visibly broken below the desktop breakpoint until release 2: about a day of work, and it keeps the no-sideways-scroll rule honest.) Governs R22.
- **Non-staff visitors see a plain staff-only note.** (session-settled: user-approved — chosen over today's misleading empty page with a working-looking Add client button.) Governs R23.
- **The one-off database change pre-flags existing clients whose name contains the word "test"; staff can unflag.** (session-settled: user-approved — chosen over flagging five clients by hand.) Governs R16.
- **Rust is reserved for the "needs you" signal.** The Add client button becomes an ink/ghost button so only one thing on the screen is rust (`DESIGN.md` §1.2). Governs R7, R8, R25.
- **A client flagged test that is also still onboarding lives in the Test clients fold only.** One home per client. Governs R11, R15.
- **Test clients' stuck items still appear in Needs you, grouped after real clients.** A failed run on a test workspace still needs a person. Governs R9.
- **Platform alerts hides itself when there is nothing open or acknowledged.** Matches today's behaviour. Governs R12.
- **Personal scratch workspaces never appear on Mission Control.** They are provisioned as unlocked and would otherwise land in a fold. Governs R1, R10, R11.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns **release 1: the Mission Control front page, the test-client switch, and the phone shell shared by `/mission-control/*` and `/w/*` (including the workspace-chrome stopgap)**. The breakdown below is the current understanding, not a committed roadmap.

- **Release 2 — client-workspace pages on a phone.** Every `/w/[workspaceId]/*` tab's content (chat + feed, library, brand, automations, connectors, config, video) and `/mission-control/onboard/*`.
  - Depends on this plan's R18–R22: the sidebar-to-tab-bar swap, the viewport rule, and the chrome stopgap are built once here and inherited.
  - Scope already decided with the product owner: on a phone a person can check the feed, approve or reject, and chat with the agent; brand-book editing, connectors, and agent config show an "open on desktop" note; the onboarding wizard is readable with a "continue on desktop" hand-off.
  - Still to decide: whether chat or feed shows first when a client opens on a phone (release 1's stopgap shows the feed and hides chat); how approve/reject is laid out on a phone; whether the chat panel should stop mounting on phones rather than hide.
- **Later candidates, not planned:** trends over time (needs a daily snapshot), publish-destination stats, credits per client, client search once the roster passes ~15.

### Actors

- A1. **Account manager (staff).** Owns one or more clients; opens Mission Control to get into a client's workspace, on desktop during the day and on a phone otherwise.
- A2. **Leadership (staff).** Opens Mission Control to see how every client is doing.
- A3. **Reviewer (staff).** Clears content and failures waiting on a human; today reaches them through the Needs you list.
- A4. **The platform.** Produces content and raises exceptions and ops alerts; supplies the four per-client counts.

### Requirements

The page reads top to bottom as: header → health-check line → live-client tile grid → four fold rows → by-the-numbers strip. On a phone the same regions stack in one column above the bottom tab bar.

```mermaid
flowchart TB
  H[Header: title · credits · bell · avatar] --> L["Health check: N live · M need you · P produced"]
  L --> G[Live-client tile grid<br/>3 across desktop · 1 column phone · last cell = Add client]
  G --> F1[Fold: Needs you · count]
  F1 --> F2[Fold: Onboarding · count]
  F2 --> F3[Fold: Test clients · count]
  F3 --> F4[Fold: Platform alerts · count, hidden when 0]
  F4 --> N[By the numbers: 4 totals + per-client list]
  N -.phone only.-> B[Bottom tab bar: Home · Library · Mission Control · More]
```

**Launchpad tiles**

- R1. The first content region is a grid with one tile per **live client**: a workspace that is unlocked (the same predicate the workspace layout uses), not archived, not a personal scratch workspace, and not flagged as a test client. Tiles are ordered by most recent activity first, then by name.
- R2. Each tile shows the client's name, the account manager's name (or "No AM" when none is assigned), the last activity as "Active <relative time>", and the total pieces produced, with a four-segment bar of draft / awaiting review / approved / published beneath the number and a visually hidden text label carrying the four counts. Last activity is the client's last content status change when one exists, otherwise the workspace record's last edit; both render with the same label.
- R3. The whole tile is the link to the client's workspace, on desktop and on phone; one tap enters the workspace.
- R4. Brand Book, Rename, and Archive stay available per tile but demoted behind one overflow ("…") control that renders at every width and never intercepts the tile's main tap; on desktop it is quiet until hover or keyboard focus. Archive asks for confirmation in an in-page dialog, not a browser popup.
- R5. The grid is three tiles across on desktop and one column on phone; the last cell is "Add client", opening the existing add-client dialog. Nothing on the page scrolls sideways.
- R6. With zero live clients the grid region shows an empty state that says a client appears here once it goes live, next to the Add client cell; the fold rows below still render.

**Health-check line**

- R7. Directly under the page title, one line reads "N live clients · M need you · P pieces produced". N and P count live clients per R1; M is the true total of Needs you items, not the capped list length. When M is greater than zero the "M need you" segment is rust and is a link that opens the Needs you fold (overriding a remembered closed state) and then scrolls to it; when M is zero it reads "nothing needs you" in the muted colour and is not a link. When any Needs you count could not be loaded, the segment reads "can't count what needs you" in the muted colour and still links to the fold.

**Fold-away sections**

- R8. Below the grid sit four collapsible rows in this order: Needs you, Onboarding, Test clients, Platform alerts. Each header shows the section name and a count and starts collapsed. The Needs you count is rust when greater than zero; the other counts are neutral.
- R9. Needs you, expanded, groups items by client: one row per client with the client name and a breakdown by kind ("5 awaiting review · 1 failed run"), sorted by item count descending, test clients after real clients. Expanding a client row reveals its individual items with the same destination links they have today. Row counts reflect the loaded items; when the list is capped, the fold says how many of the total are shown, as today.
- R10. Onboarding, expanded, lists every client that is not unlocked, not archived, not personal, and not flagged test: name, AM, last updated, the existing compliance warning when present; the row opens the client's onboarding page, and Rename and Archive sit behind the same overflow control the tiles use.
- R11. Test clients, expanded, lists every client flagged test, live or onboarding, in the same row shape as R10; a live test row opens the workspace and its overflow control also offers Brand Book, and an onboarding test row opens the onboarding page.
- R12. Platform alerts, expanded, shows the existing ops-alerts content with its acknowledge and resolve actions unchanged. The header count is open plus acknowledged alerts and updates when an alert is resolved inline; the row is absent when that count is zero.
- R13. Whether each fold is open or closed is remembered per signed-in person on that device between visits.

**Test-client switch**

- R14. A client has a "test client" switch, off by default, that staff can set when adding a client and when editing it (the rename dialog becomes an edit-client dialog carrying name and the switch, saveable when either changed, and full-screen on a phone like the add-client dialog).
- R15. A flagged client is excluded from the tile grid, from the health-check counts, and from the by-the-numbers totals; it appears only under the Test clients fold and, for its stuck items, inside Needs you per R9.
- R16. The database change that adds the switch also flags existing, non-archived, non-personal clients whose name contains the word "test"; staff can unflag any of them through the edit-client dialog.

**By the numbers**

- R17. The last region shows four totals across live clients — Produced, Awaiting review, Approved, Published — followed by a per-client list with the same four counts and the total, sorted by total descending, each row opening the workspace. With zero live clients the four totals read 0 and the list shows the same note as R6.

**Phone shell (shared by `/mission-control/*` and `/w/*`)**

- R18. Below the desktop breakpoint the fixed left sidebar is not rendered; the dashboard's bottom tab bar renders in its place, and the header fits the phone width showing title, credits, notification bell, and avatar.
- R19. For staff, Mission Control is a visible pinned tab on that bar, not only an entry in the More sheet; the dashboard shell shows the same pinned tab because the bar is one shared component. The tab reads as active on `/mission-control/*` and on `/w/*`.
- R20. Every tap target is at least 44px, the page never scrolls sideways, and content and toasts clear the bottom bar and the phone's safe area, using the dashboard's existing clearance rules.
- R21. Phone versus desktop is decided by the same viewport rule the dashboard uses (below 1024px is the phone treatment), so the sidebar and the tab bar never render together.
- R22. The shell change applies to `/w/*` pages as well, with a release-1 stopgap for the workspace chrome: the six workspace tabs scroll sideways inside their own strip, the chat panel is hidden below the desktop breakpoint so the feed fills the screen, and the page area clears the bar. Page content is otherwise unchanged and is release 2's scope.

**Unchanged behaviour and visual language**

- R23. The staff-only gate is unchanged. A non-staff user who opens `/mission-control` sees a plain "Mission Control is for A47 staff" note with a link back to the dashboard, and no tiles, folds, counts, or Add client control; `/mission-control/archived` still redirects non-staff to the dashboard. The "View archived" link stays reachable near the Add client cell.
- R24. The desktop sidebar's client list is unchanged.
- R25. The page follows `DESIGN.md`'s product posture: cream page, white cards with hairline borders, no hover shadows, Fraunces for the title and tile numbers, Inter elsewhere. Rust appears only on the "need you" health-check segment and the Needs you count; the Add client button is ink or ghost.

**Failure state**

- R26. When the client query fails, the page replaces the grid, folds, and numbers strip with one full-width message — "Couldn't load clients" and a Retry button that reloads the page — and keeps the header and page title; nothing renders as an empty grid or as zero counts.

### Key Flows

- F1. AM opens a client from a phone
  - **Trigger:** A1 opens Mission Control on a phone.
  - **Steps:** The page shows the health-check line and the tile grid in one column with the bottom bar beneath; the AM taps their client's tile.
  - **Outcome:** The client's workspace opens in one tap with no scrolling for a client in the first screen of tiles.
  - **Covers R1, R3, R5, R18, R20.**
- F2. Five-second health check
  - **Trigger:** A2 opens Mission Control on a desktop.
  - **Steps:** Reads the health-check line; scans the tiles for AM, last activity, and produced counts; scrolls to the numbers strip if they want detail.
  - **Outcome:** They can say which clients are live, who owns each, and how much each has produced.
  - **Covers R2, R7, R17.**
- F3. Clearing what needs a human
  - **Trigger:** A3 sees "12 need you" in the health-check line.
  - **Steps:** Taps it. The Needs you fold opens and the page scrolls to it. Client groups list counts by kind. The reviewer expands a client and taps an item.
  - **Outcome:** They land on the same review or failure destination they reach today.
  - **Covers R7, R8, R9.**
- F4. Filing a test client
  - **Trigger:** A1 opens Edit client on a workspace named "xyz-2 (test)" and turns on the test switch.
  - **Steps:** The dialog saves; the page refreshes.
  - **Outcome:** The tile disappears from the grid, the client appears under Test clients, and the health-check and numbers totals drop its counts.
  - **Covers R14, R15.**
- F5. A client goes live
  - **Trigger:** A workspace listed under Onboarding is unlocked by its Receipt.
  - **Outcome:** On the next load it leaves the Onboarding fold and appears as a tile.
  - **Covers R1, R10.**

### Acceptance Examples

- AE1. **Covers R11, R15.** Given a workspace flagged test that is not yet unlocked, when Mission Control loads, then it appears only under Test clients — not under Onboarding and not in the grid.
- AE2. **Covers R7.** Given zero Needs you items and every count loaded, when the page loads, then the health-check line reads "nothing needs you" in the muted colour and contains no link.
- AE3. **Covers R7, R9.** Given 224 Needs you items of which 149 are loaded, when the page loads, then the health-check line says "224 need you" and the expanded fold notes that 149 of 224 are shown.
- AE4. **Covers R12.** Given no open or acknowledged ops alerts, when the page loads, then no Platform alerts row renders; given one open alert, then the row renders with count 1; when that alert is resolved inline, the row disappears.
- AE5. **Covers R2.** Given a live client with no account manager assigned, when its tile renders, then it shows "No AM" where the name would be.
- AE6. **Covers R15, R17.** Given two unlocked clients, one flagged test with 30 pieces and one real with 100, when the page loads, then Produced reads 100 and the per-client list has one row.
- AE7. **Covers R4.** Given a phone viewport, when a person taps the centre of a tile, then the workspace opens; when they tap the overflow control, then Brand Book, Rename, and Archive appear without navigating; when they choose Archive, an in-page confirmation appears.
- AE8. **Covers R18, R19, R21, R22.** Given a 390px-wide viewport on `/w/<id>`, when the page renders, then no sidebar renders, the bottom bar renders with Mission Control as the active tab, the tab strip scrolls sideways within itself, the chat panel is not visible, and no element extends past the viewport width.
- AE9. **Covers R23.** Given a non-staff user, when they open `/mission-control`, then they see the staff-only note and a dashboard link, and no tiles, folds, counts, or Add client control.
- AE10. **Covers R13.** Given a person opened the Needs you fold yesterday on their phone, when they return today on the same phone signed in as the same person, then Needs you is open and the other folds are closed.
- AE11. **Covers R7.** Given the failed-runs count query errors while the other counts load, when the page loads, then the line reads "can't count what needs you" and links to the fold, and the fold shows the items that did load.
- AE12. **Covers R1, R10.** Given a client whose Master Lens is Definitive but whose workspace is still locked, when the page loads, then it appears under Onboarding with a row that opens its onboarding page, and no tile renders for it.
- AE13. **Covers R2.** Given a live client with no content yet (no stats row), when its tile renders, then it shows 0 produced, an empty bar, and "Active <time>" from the workspace record's last edit.
- AE14. **Covers R7, R13.** Given Needs you was remembered closed, when a person taps "12 need you", then the fold opens, the page scrolls to it after it has expanded, and the open state is remembered.
- AE16. **Covers R26.** Given the client query returns an error, when the page loads, then the "Couldn't load clients" message and Retry button render, and no tile, fold, count, or Add client control renders.
- AE15. **Covers R16.** Given workspaces named "xyz-2 (test)", "test xxxx", and "Daman Markets_Amna" before the database change, when it is applied, then the first two are flagged test and the third is not.

### Success Criteria

All three must pass on a real phone and on a desktop before release 1 is done:

- **One tap to my client.** An AM opens Mission Control on a phone and is inside their client's workspace in one tap, with no scrolling for a client among the first tiles.
- **Approve from the couch.** From the health-check line, a reviewer reaches a piece awaiting review on their phone without pinching or rotating the phone. (The approve action itself is today's; making it phone-shaped is release 2.)
- **Five-second health check.** Anyone can look at the page for five seconds and say which clients are live, who owns them, and how much they have produced.

Plus: the page adds no new database reads over today's page beyond one `is_staff` check in the layout, and drops the two writer-constraints reads; the test flag and the last-activity time ride on the existing client query.

### Scope Boundaries

- **Deferred for later:**
  - trends over time
  - publish-destination stats
  - credits per client
  - client search and AM filters
  - per-tile review badges or warning flags
  - surfacing the writer-constraints status ("constraints confirmed / house defaults") on Mission Control again if staff miss it; it stays on the onboarding completion banner and the Brand Book
- **Release 2, not this plan:**
  - the content of every `/w/*` tab on a phone
  - the onboarding wizard on a phone
  - whether the chat panel stops mounting on phones
  - the approve/reject layout on a phone
- **Not changing:**
  - what counts as a Needs you item (the ten exception kinds)
  - the ops-alert acknowledge/resolve model
  - the staff gate
  - the desktop sidebar's client list
  - the `/dashboard` shell beyond the pinned Mission Control tab (R19)

#### Deferred to Follow-Up Work

- True per-client Needs you counts (a per-workspace count query) if the loaded-item counts in R9 prove misleading for a client with more than 100 items in one lane.
- A shared `useLocalStorageState` helper; this plan copies the existing chat-width pattern rather than introducing one.
- Deduplicating the `is_staff` RPC between the Mission Control layout and page with React `cache()`.

### Dependencies / Assumptions

- The dashboard's bottom tab bar, bottom sheet, and viewport hook (shipped 2026-08-14) are reused by the Mission Control and workspace layouts without forking them.
- `workspace_content_stats.updated_at` moves on every content status change (create, submit for review, approve, publish, delete) and on nothing else; the row does not exist until a client's first piece lands. This is what the baseline schema's trigger does today.
- The four per-client counts already stored are correct enough to display as-is; this plan does not audit them.
- Migrations are hand-run by an operator against production before the code that reads them merges; a local replay of the repository's migration-replay steps proves the file applies cleanly to a fresh database before production, and CI re-proves the graduated file after.
- Test clients today are the workspaces whose names contain the word "test"; the one-off flag is a starting point staff correct through the edit dialog.

### Outstanding Questions

**Deferred to Implementation**

- Whether the Needs you per-client rows need a per-workspace count query (see Deferred to Follow-Up Work); start with loaded-item counts and the existing "N of M shown" note.
- Whether the header's credits pill needs a compact form below 360px; decide from the real-device check.

### Sources / Research

- Current page and components: `src/app/mission-control/page.tsx` (one client select at lines 41–54; staff gate 33–39; roster normalisation 91–115; parallel loads 132–139), `src/components/mission-control/MissionControlDashboard.tsx`, `ClientRoster.tsx` (stretched-link card rationale at 49–56; actions 266–319), `ExceptionQueue.tsx` (`KIND_META`, "showing N oldest of M" at 107–108), `OpsAlertsPanel.tsx` (panel-local state), `MissionControlHeader.tsx`; shell: `src/app/mission-control/layout.tsx`, `src/app/w/[workspaceId]/layout.tsx` (unlock redirect at 107–108; `isStaffViewer` at 143), `src/components/workspace/WorkspaceSidebar.tsx`, `WorkspaceTabs.tsx`, `ChatPanelWrapper.tsx` (chat width persistence 10–34; visibility 97–101).
- Dashboard mobile toolkit to reuse: `src/components/dashboard/MobileTabBar.tsx`, `BottomSheet.tsx`, `NavSheetContent.tsx`, `src/hooks/useIsPhoneViewport.ts`, `src/lib/dashboard/nav-items.ts` (`PINNED_NAV_HREFS`, `partitionNavItems`), `src/lib/dashboard/routes.ts` (`isDashboardRouteActive`), `src/app/dashboard/layout.tsx` (bar outside the flex row; Toaster offsets), `src/app/globals.css` (`.mobile-nav-clearance`, `.safe-bottom-inset`, `.mobile-sheet-cap`).
- Data: `supabase/baseline/0001_public_schema.sql` (`workspace_content_stats` table; `content_outputs_stats_trigger` and `update_workspace_content_stats()` — `updated_at = now()` on counted transitions only), `src/lib/mission-control/exceptions.ts` (`WorkspaceException` carries `workspaceId`/`workspaceName`; `LANE_LIMIT = 100`; `total` from exact counts; lane failures currently collapse to zero), `src/lib/mission-control/ops-alerts.ts` (`totals.open/acked/resolved`), `src/lib/clients/staff-client-list.ts`, `src/lib/workspace/workspace-types.ts` (`isWorkspaceUnlocked`), `src/lib/workspace/provision-personal-workspace.ts` (personal workspaces are unlocked at creation).
- Client create/edit paths: `src/components/clients/AddClientDialog.tsx` → `src/app/api/workspaces/route.ts` (user-JWT insert); `src/components/mission-control/RenameClientDialog.tsx` (reads `version` on open) → `src/app/api/clients/[workspaceId]/route.ts` (manual `typeof` guards per field; `expected_version`) → `src/lib/clients/client-crud.ts` (`ClientPatchUpdates`, `PATCH_SELECT_COLUMNS`); the `Switch` primitive at `src/components/ui/switch.tsx`; the accordion at `src/components/ui/accordion.tsx`.
- Migration conventions: `supabase/migrations/20260720_client_workspaces_personal_flag.sql` (boolean column + comment shape; also the server-managed trigger the test flag must stay out of), `20260824_01_client_workspaces_languages_website.sql` (current `client_workspaces_block_client_writes()` body and an in-migration backfill), `supabase/prepared/README.md` and `docs/ARCHITECTURE.md` (hand-run rule), `.github/workflows/migrations-fresh-replay.yml`.
- Institutional learnings: `docs/solutions/integration-issues/mission-control-clients-definitive-lens-visibility.md` (a bad column in the client query silently empties Mission Control), `docs/solutions/ui-bugs/mobile-sidebar-blank-column-flex-layout.md` (a phone element inside the flex row eats a column), `docs/solutions/integration-issues/pr-218-review-followup-visibility-symmetry-and-nested-button-hydration.md` (interactive content inside a link crashes hydration), `docs/solutions/security-issues/server-managed-column-guard-must-cover-every-write-verb.md`, `docs/solutions/build-errors/next-dynamic-ssr-false-server-component.md`, `docs/plans/2026-08-14-001-feat-mobile-dashboard-plan.md` (KTD1 fixed bar, KTD2 sheet cap, KTD11 hook vs `lg:` classes, testability rule).
- Tests: `__tests__/components/mission-control/*.test.tsx`, `__tests__/app/mission-control/page-filter.test.ts` (PostgREST builder mock), `__tests__/lib/mission-control/*.test.ts`, `src/components/dashboard/__tests__/MobileTabBar.test.tsx`, `__tests__/app/dashboard-layout-mobile-chrome.test.ts` (asserts layout wiring by reading the source), `__tests__/hooks/useIsPhoneViewport.test.tsx` (`stubMatchMedia`), `vitest.config.ts` (both test trees; `server-only` stub).
- Design rules: `DESIGN.md` §1.2 (one accent), §6.3 (card grid, no hover shadows), §7.3–§7.4 (shell, z-index ladder), §14 (breakpoints, phone treatment).
- Prior plans: `docs/brainstorms/2026-03-16-mission-control-ux-redesign-brainstorm.md`; `docs/solutions/architecture-decisions/mission-control-ux-redesign-agent-centric-platform.md`.
- Design references (Mobbin): Vercel projects overview https://mobbin.com/screens/ee9c9ca1-d199-4d29-8532-eec6ed7b5ca0 (tile launchpad); Mercor home https://mobbin.com/screens/a61d83b2-1972-48be-b400-e11eaeefe61a (collapsible sections with counts); Midday home https://mobbin.com/screens/e96412e9-2ec0-4856-a683-dcfc0fdc29a2 (one-line summary + big-number tiles); Linear Mobile https://mobbin.com/screens/50ce5570-0d23-48b2-84c3-7b28a0e4414b and GitHub Mobile https://mobbin.com/screens/ce0d04a6-0d76-471b-813a-f34247a0c5f1 (the rejected direction B); Plain priorities https://mobbin.com/screens/4b396c6e-917b-4dcf-bea8-0587c3dd4b1e (stacked count bar, adopted for the tile's four-segment bar).

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Widen the page's one client query; add no new reads for the launchpad.** `is_test`, `is_personal`, and `workspace_content_stats.updated_at` join the existing select in `src/app/mission-control/page.tsx`; the roster, grid, folds, health line, and numbers strip all derive from that one result plus the existing `listExceptions` / `listOpsAlerts` loads. The Definitive-lens read on the page is dropped (the sidebar keeps its own, R24). Governs R1, R2, R7, R15, R17.
- KTD2. **One pure "launchpad model" module owns partitioning and grouping.** A new `src/lib/mission-control/launchpad.ts` turns the raw rows into `{ live, onboarding, test }` partitions (predicate: unlocked, not archived, not personal, not test — R1), computes last activity and produced totals, and groups exceptions per client with kind breakdowns (R9). It is pure and unit-tested; the page and components stay thin. Exceptions from personal workspaces are excluded at the source (`listExceptions`' workspace lookup) so the grouping never sees them. Governs R1, R2, R9, R10, R11, R17.
- KTD3. **The test flag ships as a hand-applied migration that lands before the code that selects it.** A select naming a column that does not exist yet returns a PostgREST 400 and silently empties the page (`docs/solutions/integration-issues/mission-control-clients-definitive-lens-visibility.md`). Order: stage in `supabase/prepared/`, apply to production, verify the column, then merge U3–U5; slice C is independent of this gate. The page also checks the query's `error` and renders the R26 error screen instead of an empty grid. Governs R14, R16, R26.
- KTD4. **`is_test` is staff-writable and stays out of the server-managed column guard.** The `is_personal` precedent added its column to `client_workspaces_block_client_writes()`, which rejects non-service writes; the test flag must do the opposite so the JWT-bound Add Client insert can set it (the PATCH path already writes through a verified service-role client in `client-crud.ts`). Validation mirrors the route's manual `typeof` guards. Governs R14.
- KTD5. **Exception loading reports partial failure instead of collapsing to zero.** `listExceptions` gains a `partial` flag — derived from each lane result's `error` field and from the `is_staff` RPC error inside it (the shared `EMPTY` early return becomes `{ ...EMPTY, partial: true }`), never from promise rejection — so the health line can say "can't count what needs you" (R7) rather than "nothing needs you" during an outage. Governs R7.
- KTD6. **The phone shell is the dashboard's pattern, copied verbatim into both layouts.** The sidebar gets `hidden lg:flex`, a visual-only split the viewport-hook rule allows. `MobileTabBar` renders as a sibling **outside** the `flex h-screen` row, per the mobile-dashboard plan's KTD1 and `docs/solutions/ui-bugs/mobile-sidebar-blank-column-flex-layout.md`. `<main>` gets `mobile-nav-clearance`, and the Toaster gets the dashboard's offset and z-index. Governs R18, R20, R21, R22.
- KTD7. **Pinning Mission Control is a one-line change to `PINNED_NAV_HREFS`, plus a route-match rule for `/w/*`.** `partitionNavItems` already drops staff items for non-staff, so non-staff keep today's two pinned tabs. The `/w/` rule lives in a small local matcher in `nav-items.ts` used only by `MobileTabBar` — not in the shared `isDashboardRouteActive`, which stays generic — so the tab lights on a workspace and desktop highlighting is untouched. Governs R19.
- KTD8. **Tiles and fold rows use the existing stretched-link shape, never a link wrapping buttons.** The client-name `<Link>` carries a `before:absolute before:inset-0` overlay; the overflow control sits in a `relative z-10` cluster with `stopPropagation`. `ClientRow` in the Onboarding and Test folds uses the same shape: the name is the link, the actions sit in the overflow control. Interactive content inside an `<a>` crashes hydration in Next 16 (`ClientRoster.tsx:49-56`; PR #218 learning). A real link keeps long-press "open in new tab" on phones. Governs R3, R4, R10, R11.
- KTD9. **Folds are the app's Radix accordion in controlled multiple mode; open state is persisted per user in localStorage.** Key `a47.missionControl.folds.<userId>`; read inside a mount effect so server and first client render use the default (the chat-width pattern in `ChatPanelWrapper.tsx`). The health-check link sets the value programmatically, persists it, and scrolls after the accordion's expand transition. Governs R8, R13, R7.
- KTD10. **Archive confirmation is an in-page dialog built on the app's existing `src/components/ui/dialog.tsx`, with `role="alertdialog"` and an explicit Cancel / Archive pair, at every width.** Replaces `window.confirm`, which blocks browser automation and is unstyled on phones. The shadcn `AlertDialog` primitive and its Radix package are not installed, and a new package means a lockfile change this repo has tripped on before. Governs R4.
- KTD11. **The workspace-chrome stopgap is CSS-only.** `WorkspaceTabs` gets `overflow-x-auto` with nowrap and phone padding; `ChatPanelWrapper` adds `hidden lg:block` to its visible state so chat is hidden below the desktop breakpoint while still mounting (release 2 owns the mount decision). Governs R22.
- KTD12. **The Platform alerts fold count is derived from the panel's live state.** `OpsAlertsPanel` reports its open+acked count upward through a callback; the fold header reads that, so an inline resolve updates the count and hides the row at zero. Governs R12.
- KTD13. **`ClientRoster` is replaced, not extended.** The launchpad is new components under `src/components/mission-control/launchpad/`; `MissionControlDashboard.tsx` becomes the composition root. Extending the roster card with grid, hover, and fold behaviour would leave one component serving two designs. Its only importers are the page, the dashboard, and its own tests, so U4 deletes `ClientRoster.tsx` and `__tests__/components/mission-control/ClientRoster.test.tsx` outright. Governs R1–R12, R17.

### High-Level Technical Design

Data flows from the page's existing loads through one pure model into the new components; nothing new is fetched.

```mermaid
flowchart LR
  subgraph page["src/app/mission-control/page.tsx (server)"]
    Q[client_workspaces select<br/>+ is_test + is_personal<br/>+ stats.updated_at]
    E[listExceptions → exceptions, total, partial]
    O[listOpsAlerts → alerts, totals]
    A[AM names batch]
  end
  Q --> M
  E --> M
  A --> M
  M[launchpad.ts<br/>partition live / onboarding / test<br/>lastActivity · produced · totals<br/>groupExceptionsByClient]
  M --> D[MissionControlDashboard<br/>composition root]
  D --> HL[HealthLine]
  D --> TG[ClientTileGrid → ClientTile ×N + AddClientCell]
  D --> FD[LaunchpadFolds: accordion, persisted]
  FD --> NY[NeedsYouFold: client groups → ExceptionRow]
  FD --> ON[OnboardingFold / TestClientsFold: ClientRow]
  FD --> PA[PlatformAlertsFold → OpsAlertsPanel]
  O --> PA
  D --> BN[ByTheNumbers]
```

The shell change is the same in both layouts:

```mermaid
flowchart TB
  subgraph row["div.flex.h-screen (unchanged row)"]
    S["WorkspaceSidebar<br/>hidden lg:flex"]
    C["column: Header (px-4 lg:px-8) · [WorkspaceTabs: overflow-x-auto] · main.mobile-nav-clearance"]
  end
  T["MobileTabBar isStaff — fixed, sibling OUTSIDE the row"]
  X["Toaster — offset by --toaster-offset-bottom, z 60"]
```

### Assumptions

- The PostgREST builder mock in `__tests__/app/mission-control/page-filter.test.ts` tolerates a wider select string without change.
- No other surface imports `ClientRoster.tsx`; if one does, the file stays and only Mission Control stops using it.
- The `/w` layout's `<main>` padding-bottom is enough to keep the feed's internal scroll region above the bar; if the last feed item hides behind the bar on a real device, release 2 owns the fix.
- The onboarding page and the archived page inherit U6's shell swap automatically. A spot-check found no fixed pixel widths in the onboarding board and intake components, and the archived table already scrolls inside `overflow-x-auto`; their content-level phone pass stays release 2, and U6's viewport sweep includes both pages.

### Sequencing and Landing

Three slices, each a reviewable pull request; all three make up release 1.

1. **Slice A — the flag:** U1 (migration, applied to production first) → U2 (API + dialogs). Ships invisibly: nothing on the page reads the flag yet.
2. **Slice B — the launchpad:** U3 (data model) → U4 (tiles, health line, numbers) → U5 (folds). U4 must land before U5, because U5 wires its open-the-fold call into U4's health line.
3. **Slice C — the phone shell:** U6 (shell + pinned tab) → U7 (workspace-chrome stopgap). Independent of slice B; can proceed in parallel with it.

Slice A must be on production before slice B merges (KTD3). Andre's real-phone check runs after slices B and C are both deployed.

---

## Implementation Units

### U1. Add the `is_test` column and pre-flag existing test workspaces

- **Goal:** `client_workspaces` carries a staff-writable `is_test` boolean, default false, with existing "test"-named workspaces flagged.
- **Requirements:** R14, R16; AE15. Instantiates KTD3, KTD4.
- **Dependencies:** None.
- **Files:** `supabase/prepared/PREPARED_client_workspaces_test_flag.sql` (staged under that directory's naming rule, then graduated as `supabase/migrations/20260828_02_client_workspaces_test_flag.sql`), `supabase/prepared/README.md` (applied-to-prod record), `src/types/database.ts` (`client_workspaces` Row/Insert/Update).
- **Approach:**
  1. `ALTER TABLE public.client_workspaces ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false` with a `COMMENT ON COLUMN` explaining the launchpad exclusion; follow the header-prose and `BEGIN/COMMIT` shape of `20260720_client_workspaces_personal_flag.sql`.
  2. Backfill in the same file: set `is_test = true` where `archived_at IS NULL AND is_personal = false AND is_test = false AND name ~* '(^|[^a-z])test([^a-z]|$)'` (word "test", any case). The `is_test = false` guard makes a second hand-run a no-op. The update bumps `version` and `updated_at` on every flagged row through the table's existing triggers, so an edit dialog open on one of them at apply time sees a stale-version 409 on its next save — a one-time, expected cost.
  3. Do **not** add `is_test` to `client_workspaces_block_client_writes()` (KTD4); say so in the file's comment.
  4. Hand-edit `src/types/database.ts` alongside, as the ENG-404 precedent did.
  5. Stage under `supabase/prepared/` and list it in the README's "still staged" table. Before touching production, replay the workflow's own steps on a fresh local Postgres — baseline, then `supabase/migrations/*.sql`, then the staged file — and confirm the column exists and the backfill count matches the expected test workspaces. Then apply to production, verify via `information_schema.columns`, record the apply date in the README, and graduate the file into `supabase/migrations/`.
  6. Rollback: revert or hold back the U2/U3 code and leave the column and its values in place. `DROP COLUMN` is safe only before U2 merges and before any staff write lands, because dropped flags cannot be recovered.
- **Execution note:** Prove the backfill regex against the five known test names and "Daman Markets_Amna" before applying; the local replay proves the file on a fresh database before production sees it; the CI replay proves the graduated file afterwards.
- **Patterns to follow:** `supabase/migrations/20260720_client_workspaces_personal_flag.sql` (column + comment), `20260824_01_client_workspaces_languages_website.sql` (in-migration backfill).
- **Test scenarios:**
  - Covers AE15. Given the names "xyz-2 (test)", "test xxxx", "Daman markets 2 (test)", "andre-trungphan (test)", "Daman Markets — QA Asad (test)", and "Daman Markets_Amna", the backfill predicate flags the first five and not the sixth (assert with a SQL unit or a small Vitest regex mirror of the pattern).
  - Given an archived workspace named "old (test)", the backfill leaves it unflagged.
  - Given a personal workspace whose name contains "test", the backfill leaves it unflagged.
  - Given the backfill has already run, running the same statement again changes zero rows.
  - The migrations fresh-replay check passes with the new file.
- **Verification:** Column exists on production with default false; the expected workspaces show `is_test = true`; `npm run build` passes with the updated types.

### U2. Test-client switch in the add and edit dialogs and their API routes

- **Goal:** Staff can set and clear the test flag when adding or editing a client.
- **Requirements:** R14, R16; F4. Instantiates KTD4.
- **Dependencies:** U1.
- **Files:** `src/app/api/workspaces/route.ts` (POST accepts `is_test`), `src/app/api/clients/[workspaceId]/route.ts` (PATCH guard; GET returns `is_test`), `src/lib/clients/client-crud.ts` (`ClientPatchUpdates`, `PATCH_SELECT_COLUMNS`), `src/lib/workspace/staff-workspace-client.ts` (`createStaffWorkspaceSession` — ensure `is_test` is in its workspace select), `src/components/clients/AddClientDialog.tsx`, `src/components/mission-control/RenameClientDialog.tsx` → rename to `EditClientDialog.tsx` (name + switch), `src/components/mission-control/ClientRoster.tsx` (only its `RenameClientDialog` import and usage change to `EditClientDialog`; U4 deletes the file later), tests: `__tests__/components/mission-control/EditClientDialog.test.tsx` (moved from `RenameClientDialog.test.tsx`), `__tests__/components/clients/AddClientDialog.test.tsx`, `__tests__/app/api/clients-patch-is-test.test.ts`.
- **Approach:**
  1. PATCH: one guard block mirroring the existing per-field style — reject non-boolean with 400, add to `updates`; extend `ClientPatchUpdates` and `PATCH_SELECT_COLUMNS`; add `is_test` to the `oldRow`/`newRow` diff in `writePatchAuditEntries` (`client-crud.ts:314-329`) so a flip leaves an audit entry, because the flag silently removes a client from tiles and totals.
  2. POST: accept an optional boolean `is_test` and include it in the insert.
  3. Edit dialog: keep the read-version-on-open rule (`RenameClientDialog.tsx:12-19`).
  4. Edit dialog: `canSave` becomes "name changed OR switch changed"; full-screen below `sm` like `AddClientDialog.tsx:156`; label "Test client — hide from the launchpad and totals".
  5. Add dialog: the same `Switch` under the name field.
  6. Optimistic locking, 409 handling, and the archive path are unchanged.
- **Patterns to follow:** `src/components/clients/ComplianceConfigForm.tsx` (`Switch` usage), the PATCH route's `am_user_id` guard block.
- **Test scenarios:**
  - Given a PATCH body `{ expected_version, is_test: true }`, the route returns 200 and the returned workspace has `is_test: true`.
  - Given `is_test: "yes"`, the route returns 400 and writes nothing.
  - Given a PATCH with only `is_test` changed, the edit dialog's Save is enabled and the request body carries no `name` field.
  - Given the dialog opened for a workspace with `is_test: true`, the switch renders on.
  - Given a stale `expected_version`, the dialog surfaces the existing 409 message unchanged.
  - Given the add dialog with the switch on, the POST body includes `is_test: true` and the created workspace opens the onboarding page as before.
  - Given a PATCH that flips `is_test`, one audit entry records the old and new value.
- **Verification:** Both dialogs round-trip the flag against a local database; existing rename and add tests still pass.

### U3. Launchpad data model and widened page loads

- **Goal:** The page produces one typed launchpad model — partitions, per-tile facts, grouped exceptions, totals, error flags — from its existing loads.
- **Requirements:** R1, R2, R7, R9, R10, R11, R15, R17, R23; AE3, AE11, AE12, AE13. Instantiates KTD1, KTD2, KTD5.
- **Dependencies:** U1 applied to production.
- **Files:** `src/lib/mission-control/launchpad.ts` (new), `src/app/mission-control/page.tsx`, `src/lib/mission-control/exceptions.ts` (`partial` flag), tests: `__tests__/lib/mission-control/launchpad.test.ts`, `__tests__/lib/mission-control/exceptions.test.ts`, `__tests__/app/mission-control/page-filter.test.ts`.
- **Approach:**
  1. Widen the select with `is_test`, `is_personal`, and `workspace_content_stats(..., updated_at)`; keep `.is('archived_at', null)`; check `error` and pass a page-level error state through instead of an empty list (KTD3).
  2. Drop the Definitive-lens gate from the page. Partition per R1, R10, R11: live = unlocked, not personal, not test. Onboarding = not unlocked, not personal, not test. Test = `is_test`, regardless of unlock.
  3. `launchpad.ts` exports pure functions: `partitionClients`, `tileFacts` (last activity = stats `updated_at` ?? workspace `updated_at`; produced = sum of four counts; empty stats → zeros), `groupExceptionsByClient` (by `workspaceId`, breakdown by `kind` using the existing kind labels, sorted by count desc, test clients last), `computeTotals` (live clients only).
  4. `listExceptions` returns `partial: true` when any lane query errored or the staff check failed; existing callers ignore the new field. Its workspace lookup adds `.eq('is_personal', false)` so personal workspaces' exceptions never reach the grouping (KTD2).
  5. Keep the compliance load for every row (the Onboarding and Test rows render its badge per R10, R11). Drop `loadRosterWriterConstraintStates`, `liveWorkspaceRefs`, and the `lensPointer` carry from the page: no launchpad surface renders writer-constraints state, because tiles carry no warning flags (Key Decisions). Exceptions and alerts loads are unchanged.
- **Patterns to follow:** the roster normalisation comment at `page.tsx:103-106` (never compare the status literal); `sortExceptions` in `exceptions.ts`.
- **Test scenarios:**
  - Covers AE12. Given an unlocked=false workspace with a Definitive lens, `partitionClients` places it under onboarding and not live.
  - Covers AE1. Given `is_test: true` and unlocked=false, it is under test only.
  - Given `is_personal: true`, it appears in no partition.
  - Covers AE13. Given a live client with `workspace_content_stats: null`, `tileFacts` returns produced 0, an all-zero bar, and last activity from `updated_at`.
  - Given stats `updated_at` later than the workspace `updated_at`, last activity uses the stats value; ordering puts it first.
  - Given exceptions for clients A (5 review, 1 failed run), B (2 review), and test client T (9 review), `groupExceptionsByClient` returns A, B, T in that order with the kind breakdowns.
  - Covers AE3. Given `total: 224` and 149 loaded items, the model reports `shown: 149, total: 224`.
  - Covers AE11. Given one lane query resolving with `{ data: null, error }`, `listExceptions` resolves with `partial: true` and the other lanes' items.
  - Covers AE6. Given a test client with 30 pieces and a live client with 100, `computeTotals` returns produced 100.
  - Given exceptions belonging to a personal workspace, `listExceptions` omits them and `groupExceptionsByClient` has no group for it.
  - Covers AE16. Given the client query returns an `error`, the page passes a query-error model and the dashboard renders the R26 screen and no tiles (page test, PostgREST mock).
- **Verification:** All launchpad model tests pass; the page test passes with the wider select; no new network reads appear in the page beyond today's. Before merge, run the unlocked-without-Definitive census in the Verification Contract and account for every row it returns.

### U4. Launchpad components: health line, tile grid, numbers strip, staff-only note

- **Goal:** The new front page renders from the launchpad model with tiles that open the workspace in one tap.
- **Requirements:** R2, R3, R4, R5, R6, R7, R17, R23, R25, R26; F1, F2; AE2, AE5, AE7, AE9, AE16. Instantiates KTD8, KTD10, KTD13.
- **Dependencies:** U3.
- **Files:** `src/components/mission-control/launchpad/HealthLine.tsx`, `ClientTile.tsx`, `ClientTileGrid.tsx`, `AddClientCell.tsx`, `ByTheNumbers.tsx`, `StaffOnlyNotice.tsx`, `ArchiveClientDialog.tsx` (on the existing `dialog.tsx`), `src/components/mission-control/MissionControlDashboard.tsx` (composition root rewrite), tests: `__tests__/components/mission-control/launchpad/{HealthLine,ClientTile,ClientTileGrid,ByTheNumbers}.test.tsx`, `__tests__/components/mission-control/MissionControlDashboard.test.tsx`, update `__tests__/components/mission-control/DashboardEmptyState.test.tsx` for the new copy.
- **Approach:**
  1. `ClientTile`: stretched-link card (KTD8) with initials avatar, name, "AM · Active 2h ago", produced number in `font-display`, four-segment bar using the existing status colours; one `DropdownMenu` overflow control (Brand Book, Rename → `EditClientDialog`, Archive → `ArchiveClientDialog`) in a `relative z-10` cluster, `opacity` raised on hover/focus-within on desktop and always visible below `lg`.
  2. `HealthLine`: three segments; the "need you" segment is an anchor to the Needs you fold that calls an `onOpenNeedsYou` callback (U5 wires it); muted non-link variants for zero and for `partial`.
  3. `ClientTileGrid`: `grid grid-cols-1 lg:grid-cols-3 gap-4` with `AddClientCell` last (dashed hairline, opens `AddClientDialog`, honours `?action=create` from the sidebar link). Empty state per R6. "View archived" link beside the cell.
  4. `ByTheNumbers`: four totals in the existing card style, then the per-client list rows linking to `/w/<id>`.
  5. `MissionControlDashboard`: props become `{ model, userId }`; renders `StaffOnlyNotice` when the page passes `isStaff: false`; renders the R26 error screen (message + Retry) when the model carries a query error.
  6. Page header: Add client button moves to ink/ghost; rust only on the needs-you signal (R25).
- **Execution note:** Build the tile against the three finish-line tests on a 390px viewport first; the desktop grid follows.
- **Patterns to follow:** `ClientRoster.tsx` card overlay + `z-10` cluster; `DESIGN.md` §6.3 card grid; `AddClientDialog` open/refresh flow.
- **Test scenarios:**
  - Covers AE5. Given `amName: null`, the tile renders "No AM".
  - Given a tile, clicking the name link navigates to `/w/<id>`; clicking the overflow control does not navigate and opens the menu.
  - Covers AE7. Choosing Archive opens the archive dialog (`role="alertdialog"`); confirming POSTs the archive route; cancelling does nothing.
  - Given the tile markup, no `<button>` or nested `<a>` sits inside the name `<Link>` (hydration guard).
  - Covers AE2. Given M = 0 and `partial: false`, the health line reads "nothing needs you" with no anchor.
  - Covers AE11. Given `partial: true`, it reads "can't count what needs you" and renders the anchor.
  - Given M = 12, the segment has the rust class and calls `onOpenNeedsYou` on click.
  - Covers AE9. Given `isStaff: false`, the dashboard renders the staff-only note and no Add client control.
  - Given zero live clients, the grid renders the empty state and the Add client cell.
  - Given `?action=create` in the URL, the add-client dialog opens on mount.
  - Covers AE6 at the component level: `ByTheNumbers` renders the totals it is given and one row per live client sorted by total.
- **Verification:** All new component tests pass; a manual look at 390px and 1280px shows tiles, health line, and numbers in the sketch's order with no horizontal scroll.

### U5. Fold-away sections with persisted state and per-client Needs you grouping

- **Goal:** The four folds render below the grid with counts, remember their state per user, and the health-check link opens Needs you.
- **Requirements:** R8, R9, R10, R11, R12, R13; F3; AE1, AE3, AE4, AE10, AE14. Instantiates KTD9, KTD12.
- **Dependencies:** U3, U4.
- **Files:** `src/components/mission-control/launchpad/LaunchpadFolds.tsx`, `NeedsYouFold.tsx`, `ClientRow.tsx` (shared by Onboarding and Test folds), `PlatformAlertsFold.tsx`, `src/lib/mission-control/fold-state.ts` (localStorage read/write, SSR-safe), `src/components/mission-control/ExceptionQueue.tsx` (extract `ExceptionRow` for reuse), `src/components/mission-control/OpsAlertsPanel.tsx` (add `onCountChange`), tests: `__tests__/components/mission-control/launchpad/{LaunchpadFolds,NeedsYouFold,PlatformAlertsFold}.test.tsx`, `__tests__/lib/mission-control/fold-state.test.ts`.
- **Approach:**
  1. `LaunchpadFolds`: controlled `Accordion type="multiple"`; value initialised to `[]` on the server and first render, then replaced from `fold-state.ts` in a mount effect (KTD9); every change persists.
  2. `NeedsYouFold`: header "Needs you · M", rust when > 0, with a "counts incomplete" note when `partial`. Body = client groups from the model, each a nested accordion row that reveals `ExceptionRow` items. The "N of M shown" note when capped.
  3. Onboarding and Test folds: `ClientRow` in the KTD8 shape — the name link carries the stretched overlay per R10/R11, and Rename, Archive, and (for live test rows) Brand Book live in the same overflow control the tiles use, inside a `relative z-10` cluster. AM, last updated, and the existing compliance badge render as plain text.
  4. `PlatformAlertsFold`: wraps `OpsAlertsPanel`. The panel must first derive `totals` from its live `alerts` state — today `totals` is read once from `initial` and never recomputed (`OpsAlertsPanel.tsx:29-31`), so a callback wired without this fix reports a frozen count. The panel then reports open+acked through `onCountChange`; the fold returns null at zero.
  5. `openNeedsYou()` exposed to `HealthLine`: adds "needs-you" to the accordion value, persists, then scrolls the fold into view after the expand transition (`onAnimationEnd` or a short deferred scroll).
- **Patterns to follow:** `src/components/clients/LensVersionHistoryList.tsx` (accordion usage), `ChatPanelWrapper.tsx` (localStorage read in a mount effect with try/catch).
- **Test scenarios:**
  - Given no stored state, all four folds render collapsed.
  - Covers AE10. Given stored `["needs-you"]` for user U, Needs you renders open after mount and the others closed; given a different user id, the stored state is not applied.
  - Covers AE14. Given Needs you stored closed, calling `openNeedsYou()` opens it, persists the new state, and calls `scrollIntoView` after expansion.
  - Covers AE3. Given `shown: 149, total: 224`, the fold shows "showing the 149 oldest of 224".
  - Given client groups A(6), B(2), T(9, test), rows render A, B, T with breakdown text "5 awaiting review · 1 failed run" for A.
  - Expanding group A reveals its items with the same `href`s as the model.
  - Covers AE4. Given `totals.open + acked = 1`, the Platform alerts row renders with 1; when the panel reports 0 after a resolve, the row disappears.
  - Covers AE1. Given a test client that is not unlocked, it renders under Test clients and not under Onboarding.
  - Given localStorage throws, the folds still render collapsed and no error surfaces.
- **Verification:** Fold tests pass; on a phone the "12 need you" tap lands with the fold open and its first client row visible.

### U6. Shared phone shell for the Mission Control and workspace layouts, pinned tab

- **Goal:** Below the desktop breakpoint both shells hide the sidebar, show the dashboard's bottom bar with Mission Control pinned and active, and clear the bar.
- **Requirements:** R18, R19, R20, R21; F1; AE8 (shell half). Instantiates KTD6, KTD7.
- **Dependencies:** None (independent of U3–U5).
- **Files:** `src/app/mission-control/layout.tsx`, `src/app/w/[workspaceId]/layout.tsx`, `src/components/workspace/WorkspaceSidebar.tsx` (`hidden lg:flex`), `src/components/mission-control/MissionControlHeader.tsx` (`px-4 lg:px-8`, subtitle hidden below `sm`, title truncation), `src/lib/dashboard/nav-items.ts` (`PINNED_NAV_HREFS` gains `/mission-control`; new `isMissionControlTabActive` matcher for the `/w/` rule — `routes.ts` unchanged), tests: `src/components/dashboard/__tests__/MobileTabBar.test.tsx` (rewrite the five assertions that pin today's partition: Mission Control in overflow, "not in the bar", the More sheet's contents, "shows Mission Control in More", and More-active on `/mission-control`), `__tests__/lib/dashboard/nav-items.test.ts` (or the existing nav test file), `__tests__/app/mission-control-layout-mobile-chrome.test.ts`, `__tests__/app/workspace-layout-mobile-chrome.test.ts` (source-wiring assertions like `dashboard-layout-mobile-chrome.test.ts`), `__tests__/components/workspace/WorkspaceSidebar-phone.test.tsx`.
- **Approach:**
  1. Both layouts: `<MobileTabBar isStaff={…} />` as a sibling after the `flex h-screen` row (never inside it); `<main>` gains `mobile-nav-clearance`; Toaster gets `style={{ zIndex: 60 }}` and the dashboard's `offset`/`mobileOffset` vars.
  2. Mission Control layout reads `is_staff` once (plain `await supabase.rpc`, not inside try/catch — the rpc-guard lint); the `/w` layout already has `isStaffViewer`.
  3. Sidebar root `<aside>`: replace its `flex` with `hidden lg:flex` (appending would leave two display utilities competing); nothing else changes (R24).
  4. `PINNED_NAV_HREFS` adds `/mission-control` after Library; `partitionNavItems` needs no change.
  5. Route activity: `MobileTabBar` uses a local `isMissionControlTabActive` matcher from `nav-items.ts` that returns true for `/mission-control*` and `/w/*`; `isDashboardRouteActive` stays generic (KTD7).
  6. Header: responsive padding, subtitle `hidden sm:block`, `truncate` on the title, credits pill and bell kept.
- **Execution note:** Assert the wiring by reading the layout source (the dashboard precedent) because `jsdom` cannot see `lg:` classes; run `npm run build` before calling the shell done — both layouts are server components and a stray `ssr:false` dynamic import fails only at build time.
- **Patterns to follow:** `src/app/dashboard/layout.tsx:57-90`; `src/components/dashboard/DashboardNav.tsx` (`hidden lg:flex`).
- **Test scenarios:**
  - Given `isStaff: true`, `partitionNavItems` pins Home, Library, Mission Control and leaves Image, Video, Voice in overflow.
  - Given `isStaff: false`, it pins Home and Library only and overflow has no Mission Control.
  - Given pathname `/w/abc/brand`, the Mission Control tab is active; given `/dashboard/library`, it is not.
  - Covers AE8 (shell half). The Mission Control layout source renders `MobileTabBar` outside the `flex h-screen` row and `mobile-nav-clearance` on `<main>`; the same for the workspace layout.
  - The sidebar's root element carries `hidden lg:flex`.
  - The header renders without the subtitle below `sm` and with the bell and credits at all widths (class assertions).
- **Verification:** `MobileTabBar` and layout-wiring tests pass; `npm run build` passes; at 390px both shells show the bar, no sidebar, and no horizontal overflow.

### U7. Workspace-chrome stopgap: scrolling tab strip and hidden chat panel on phones

- **Goal:** `/w/*` pages stop spilling off a phone screen after the shell swap.
- **Requirements:** R20, R22; AE8 (chrome half). Instantiates KTD11.
- **Dependencies:** U6.
- **Files:** `src/components/workspace/WorkspaceTabs.tsx`, `src/components/workspace/ChatPanelWrapper.tsx`, tests: `__tests__/components/workspace/WorkspaceTabs-phone.test.tsx`, `src/components/workspace/__tests__/chat-panel-phone-hidden.test.tsx`.
- **Approach:**
  1. `WorkspaceTabs`: container `overflow-x-auto` with `whitespace-nowrap`, `px-4 lg:px-8`, hidden scrollbar styling consistent with the design system; tab hit area ≥ 44px tall.
  2. `ChatPanelWrapper`: visible-state class becomes `relative flex-shrink-0 hidden lg:block`; the drag handle and width persistence are untouched; the panel still mounts (release 2 decides mounting).
  3. Confirm the feed's own scroll region sits above the bar with the `<main>` clearance from U6; note any remaining overlap for release 2.
- **Patterns to follow:** `DESIGN.md` §14 phone treatment; `ContentFeed` internal scroll comment in `src/app/w/[workspaceId]/page.tsx`.
- **Test scenarios:**
  - The tabs container carries `overflow-x-auto` and every tab link still renders with its href.
  - Given `isOnChatTab: true`, the chat wrapper's class list includes `hidden` and `lg:block`; given false, it is `hidden` only.
  - Covers AE8 (chrome half). Rendering the workspace shell at a phone width shows no element wider than the viewport (manual, recorded in the Verification Contract).
- **Verification:** Tests pass; on a real phone `/w/<id>` shows the tab strip scrolling sideways, the feed full-width, and no chat panel.

---

## Verification Contract

| Gate | Command / check | Applies to | Done signal |
|---|---|---|---|
| Unit tests, both trees | `npm run test:run -- --maxWorkers=4` | U2–U7 | Green locally (a local run is the record if the GitHub Actions billing block persists); the suite includes `__tests__/**` and `src/**` — a scoped run of one tree is not enough |
| Types | `npx tsc --noEmit` | U1–U7 | Zero errors after the hand-edited `database.ts` |
| Build | `npm run build` | U4–U7 | Passes locally before pushing layout or component changes (server-component `ssr:false` errors appear only here) |
| RPC guard | `npm run lint:rpc-guard` | U6 | No `.rpc()` inside try/catch |
| Migration replay | Locally first: baseline + `supabase/migrations/*.sql` + the staged file on a fresh Postgres, before the production apply; then CI `migrations-fresh-replay` on the graduated file, or the same local replay recorded in the PR if the Actions billing block persists | U1 | Local replay shows the column and the expected backfill count; CI green or the local equivalent recorded |
| Production column | `SELECT column_name FROM information_schema.columns WHERE table_name='client_workspaces' AND column_name='is_test'` | U1 before U3 merges | One row; `supabase/prepared/README.md` records the apply date |
| Viewport sweep | Manual at 390, 768, 1024, 1280px on `/mission-control`, `/w/<id>`, `/w/<id>/brand` | U4–U7 | No horizontal scroll; bar present below 1024, sidebar above |
| Real-phone check | Andre on his phone | Release 1 | The three finish-line tests in Success Criteria pass |
| Data read count | Compare network/DB reads on `/mission-control` before and after | U3, U6 | At most one new read (the layout's `is_staff`), and the two writer-constraints batch queries are gone |
| Unlocked-without-Definitive census | Count non-personal, non-archived `client_workspaces` with `onboarding_status = 'onboarded'` and no Definitive master lens version | U3 before slice B merges | Every row is either expected as a tile or corrected by hand; the count is recorded in the PR |

---

## Definition of Done

**Global**

- All Verification Contract gates green; slices A, B, C merged to `main` and deployed.
- Andre has run the three finish-line tests on a real phone and a desktop and reported them passing.
- The production database has `is_test` applied and recorded; today's test workspaces are flagged.
- `CONCEPTS.md` entries for Mission Control, Test client, and Needs you match the shipped behaviour.
- No abandoned code from discarded approaches remains in the diff (old stat-card markup, unused roster props, experimental hooks).

**Per unit**

- U1: column and backfill applied to production; replay check green; types updated.
- U2: both dialogs set and clear the flag; PATCH rejects non-booleans; tests green.
- U3: launchpad model tests green; page test green with the wider select; error state renders on a query error.
- U4: tiles open the workspace in one tap on a 390px viewport; health line renders all three states; staff-only note renders for non-staff.
- U5: folds persist per user; "N need you" opens and scrolls to the fold; Platform alerts hides at zero after an inline resolve.
- U6: both shells show the bar below 1024px with Mission Control pinned and active on `/w/*`; build green.
- U7: tab strip scrolls; chat panel hidden below 1024px; no horizontal overflow on `/w/<id>`.

---

## System-Wide Impact

- **Shared navigation:** pinning Mission Control changes the `/dashboard` bar for staff (three pinned tabs); non-staff are unaffected. `MobileTabBar.test.tsx` must be updated deliberately.
- **Data:** one new nullable-free boolean on `client_workspaces` with a one-off backfill; not server-managed; no RLS change. The hand-run ordering (KTD3) is the only deploy risk.
- **Visibility rule change:** Mission Control's tiles key on "unlocked" rather than "Definitive lens"; the sidebar list still keys on Definitive. The two rules can disagree in both directions. A Definitive-but-locked client appears in the sidebar and under Onboarding, never as a tile — the 2026-08-06 reconciliation migration closed this direction for existing rows. An unlocked-but-not-Definitive client (the self-serve lens migration inserts rows as `onboarded` without a lens promotion) renders as a tile but not in the sidebar — the reconciliation never touched this direction, which is why the Verification Contract's census runs before slice B merges.
- **Personal workspaces:** excluded from Mission Control for the first time; today they could appear as onboarded rows.
- **Exceptions API:** `listExceptions` gains a `partial` field; existing consumers ignore it.

---

## Risks & Dependencies

- **Column-before-code ordering.** If slice B deploys before U1 is applied to production, the widened select 400s and the page shows the R26 error screen (not a silent blank, thanks to KTD3's error check) — still a visible outage. Mitigation: the production-column gate in the Verification Contract, checked before merging slice B.
- **Chat panel still mounts on phones.** The stopgap hides it with CSS, so its conversation fetch still runs on a phone. Accepted for release 1; release 2 decides mounting with the viewport hook's `isResolved` gate.
- **Feed scroll region vs the bar.** If the feed's internal scroller ignores the `<main>` clearance, the last item can hide behind the bar; caught by the viewport sweep, owned by release 2 if it needs a content-level fix.
- **Loaded-item counts in Needs you rows.** For a client with more than 100 items in one lane the row understates; the "N of M shown" note covers it, and Deferred to Follow-Up Work holds the per-workspace count query.
- **Rollback of the flag.** Once U2 ships, staff edits live in `is_test`; dropping the column would destroy them with no audit backstop. The safe reverse is code-level (hold back or revert U2/U3), keeping the column.
- **Stats timestamp semantics.** "Active 2h ago" reflects the last content status change, not chat or edits; if that reads wrong to AMs on the real-device check, the label is a one-line change.

---

## Documentation / Operational Notes

- Record the applied migration in `supabase/prepared/README.md` with the production apply date, per the hand-run rule.
- Write the point-of-use comments the code needs rather than new `CLAUDE.md` rules: the live predicate (why unlocked, not Definitive), the tile's stretched-link shape, the tab bar outside the flex row, and `is_test` staying out of the write guard.
- `DESIGN.md` §7.3: add one line noting the Mission Control and workspace shells use the same bottom tab bar below `lg`.
- `CONCEPTS.md`: refine the Mission Control entry to "unlocked" as the live rule (done at plan time), keep Test client and Needs you entries in sync with U3/U5.
