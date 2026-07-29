---
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
execution: code
product_contract_source: ce-plan-bootstrap
title: "feat: Workspace chat — fresh sessions, archive & search (ENG-117)"
date: 2026-07-25
depth: deep
linear:
  epic: ENG-117
  issues: [ENG-118, ENG-119, ENG-120, ENG-121]
---

# feat: Workspace chat — fresh sessions, archive & search (ENG-117)

**Entry point:** ENG-121 (stale content panel). Scope was widened at plan time to the full
ENG-117 epic — ENG-118 (fresh chat on entry), ENG-119 (archive/unarchive), ENG-120 (chat
search) — landing as three stacked PRs.

---

## Summary

The workspace chat panel (`/w/[workspaceId]`) has one session model and no session
management: entering a workspace drops you into whatever conversation was created most
recently, there is no way to retire a stale chat, and nothing said in any chat is
searchable. A reported bug (ENG-121) sits on top of this — switching conversations leaves
the right-hand content detail showing the *previous* conversation's piece.

This plan ships the epic in three PRs, ordered so the zero-risk client fix reaches
production immediately and the two hand-run migrations gate independently:

| PR | Issues | Migration | Risk |
|---|---|---|---|
| PR1 | ENG-121 + ENG-118 | none | Low — client state only |
| PR2 | ENG-119 (archive) | `agent_conversations` columns + guard | Medium — new write path, forgeable column |
| PR3 | ENG-120 (search) | `agent_messages` tsvector + GIN + RPC | Medium — table rewrite, new tenant-scoped RPC |

---

## Goal Capsule

A user opens a workspace and lands in a clean, empty chat. Prior chats are one dropdown
away; stale ones can be archived (and restored) by anyone with workspace access, with the
archiver recorded. A search box over the workspace's chats — everyone's, archived
included — finds what was said and takes you there. Throughout, the right-hand content
panel always reflects the conversation you are actually in.

---

## Problem Frame

Four defects in one surface, sharing one root theme — **the chat panel has no concept of a
session boundary.**

1. **Stale content detail (ENG-121, P1 bug).** `ContentFeed` holds the opened piece in a
   local `openId` (`src/components/workspace/ContentFeed.tsx:41`) and short-circuits the
   whole render on it (`:273-275`). `openId` is set only on open and close — nothing resets
   it when the scoped conversation changes. The feed *list* clears correctly (`fetchFeed`
   returns empty for a null conversation, `:58-61`), so after a New Chat the feed is empty
   underneath while the early return keeps painting the old piece. Same staleness on any
   history-dropdown switch.

2. **Pending-generation leak (found during planning, not filed).** `pendingGeneration` is a
   workspace-level boolean (`WorkspaceProvider.tsx:42`), not conversation-scoped. Start a
   New Chat while conversation A is generating and the fresh, empty feed shows
   "Creating content…" for A's work — and because the empty-state branch reads
   `items.length === 0 && !pendingGeneration` (`ContentFeed.tsx:285`), it also suppresses
   "No content yet". Same class as ENG-121, same flow, invisible until fixed together.

3. **No fresh entry (ENG-118).** `loadRecentConversation()` (`ChatPanel.tsx:184-222`) takes
   `conversations[0]` on mount and loads its messages, dropping users mid-thread into an
   old conversation. Making entry fresh also makes defects 1 and 2 fire on the most common
   path, which is why they ship together.

4. **No archive, no search (ENG-119, ENG-120).** `agent_conversations` has no archive
   column and `agent_messages.content` has no text index. Chats accumulate with no way to
   retire or find them.

---

## Requirements

Traced to the Linear acceptance criteria. R-IDs are plan-local.

### PR1 — fresh sessions and the staleness class

| ID | Requirement | Source |
|---|---|---|
| R1 | Starting a New Chat while a content detail is open clears the right panel. | ENG-121 |
| R2 | Switching conversations via the history dropdown while a detail is open also clears it. | ENG-121 |
| R3 | The Content Library tab (unscoped feed) is unaffected — open/close still works. | ENG-121 |
| R4 | A live feed refresh (`feedRefreshKey` bump) must **not** close an open detail. | ENG-121 |
| R5 | A generation pending in conversation A does not render its placeholder in conversation B or in a fresh chat, and does not suppress B's empty state. | plan-local (defect 2) |
| R6 | Opening `/w/[workspaceId]` shows an empty chat, not the most recent conversation. | ENG-118 |
| R7 | The history dropdown still lists prior conversations; switching loads messages. | ENG-118 |
| R8 | Opening a workspace inserts no `agent_conversations` row — the row is still minted on first send. | ENG-118 |
| R9 | An in-progress chat survives in-workspace tab switches (`ChatPanelWrapper` stays mounted). | ENG-118 |

### PR2 — archive

| ID | Requirement | Source |
|---|---|---|
| R10 | Migration adds `archived_at` and `archived_by` (FK → `publishers`, `ON DELETE SET NULL`) to `agent_conversations`; verified applied on prod. | ENG-119 |
| R11 | Archiving always stamps `archived_by = actor`; the pair is set and cleared together. | ENG-119 |
| R12 | `archived_at`/`archived_by` are **server-managed** — a workspace owner cannot forge them through PostgREST. | plan-local (see KTD3) |
| R13 | Any owner/staff member can archive and unarchive any chat in the workspace; others get the standard 403. | ENG-119 |
| R14 | Archived chats are excluded from the default history list and available in an "Archived" view showing who archived it. | ENG-119 |
| R15 | Archived chats render an "Archived" tag wherever listed. | ENG-119 |
| R16 | Archive/unarchive is race-safe (CAS) and idempotent (`already_archived` / `not_archived` handled). | ENG-119 |
| R17 | Archiving does not delete messages or the conversation row. | ENG-119 |
| R18 | Archiving the currently-open chat resets the panel to a fresh empty chat (and therefore clears the right panel via R1). | locked decision |

### PR3 — search

| ID | Requirement | Source |
|---|---|---|
| R19 | Text index covers `agent_messages.content` and conversation titles; migration verified on prod. | ENG-120 |
| R20 | Search covers `role IN ('user','agent') AND message_type = 'text'` only — not `tool_call`/`status`/`error` rows. | locked decision |
| R21 | `GET /api/agent/[workspaceId]/search?q=` returns matches across all users' chats in the workspace, archived included, gated by `resolveWorkspaceActor`. | ENG-120 |
| R22 | Each result exposes conversation id, matched-message id, snippet, sender, timestamp, and an `archived` flag. A title-only match carries a **null** message id (see KTD8). | ENG-120 |
| R23 | Selecting a result opens the chat and scrolls to / highlights the matched message **when it is within the loaded history**; otherwise the chat opens with an honest inline note that the match is older than the loaded messages. | locked decision (see KTD5) |
| R24 | Archived results are visibly tagged "Archived". | ENG-120 |
| R25 | Empty query and no-match states are handled; results never span workspaces. | ENG-120 |

---

## Key Technical Decisions

**KTD1 — Reset `openId` with a `[conversationId]` effect, not a component `key`.**
Remounting `ContentFeed` on conversation change (`key={conversationId}`) would also reset it,
but it throws away `items`, `nextCursor`, `paginatedRef` and the fetch-generation guard —
machinery that exists specifically to survive refetches. The targeted effect resets exactly
the one piece of state that is wrong. Critically, its dependency array is `[conversationId]`
and **not** `feedRefreshKey`, which is what preserves R4: a colleague's or cron's INSERT
bumps the refresh key and must never yank a reader's open detail shut.

**KTD2 — Scope the pending-generation placeholder by conversation id, with the unscoped
feed always showing it.** Keep `pendingGeneration: boolean` and add
`pendingGenerationConversationId: string | null` to `WorkspaceProvider`. `ContentFeed`
renders the placeholder when `pendingGeneration && (!scoped || pendingGenerationConversationId === conversationId)`.
The `!scoped` arm preserves today's behavior in the Content Library, where a workspace-wide
generation *should* be visible. *Accepted trade-off:* a send from a fresh chat keys the
pending id as `null` until the first SSE `status` event reveals the minted conversation id,
so two fresh chats started back to back inside that window both match. The window is one
round trip and the failure is a cosmetic placeholder, not data.

**KTD3 — `archived_at`/`archived_by` must be server-managed via the existing block-writes
trigger.** `agent_conversations` carries `GRANT ALL TO authenticated` plus a FOR-ALL
`workspace_owner_all` RLS policy (`supabase/baseline/0001_public_schema.sql:8703-8708`), so
a workspace owner can `PATCH` their own conversation rows directly through PostgREST — which
would let them archive a chat while stamping someone else as the archiver. A column-level
`REVOKE` does not help here; the table grant implies every column. Extend the existing
`public.agent_conversations_block_attribution_writes()` function
(`supabase/migrations/20260719_agent_chat_attribution_block_writes.sql`) to guard the two new
columns alongside `started_by`, rather than adding a second trigger to the same table. Use
the same NULL-aware `IS DISTINCT FROM` test so clearing is blocked too. The archive routes
run on the `resolveWorkspaceActor` service-role client, so they are exempt and unaffected.

**KTD4 — The archive CHECK constraint must be one-directional, not biconditional.**
ENG-119 suggests "both NULL or both non-NULL". That constraint is incompatible with the
`ON DELETE SET NULL` foreign key the same issue requires: deleting a publisher nulls
`archived_by` on rows whose `archived_at` is still set, and the biconditional CHECK would
abort the delete. Use `CHECK (archived_by IS NULL OR archived_at IS NOT NULL)` instead — it
blocks the drift that matters (an archiver stamped on a non-archived row) while letting a
deleted account degrade to an unattributed archive, exactly as `started_by` already does.

**KTD5 — Search jumps to the matched message only within the loaded window; otherwise it
says so.** The messages route returns **the last 200 messages** and filters to displayable
types (`.../messages/route.ts:40-56`). A hit older than that is not in the DOM, so a naive
`scrollIntoView` is a silent no-op that reads as a broken feature. Rather than extend the
messages route with an `?around=<id>` anchor — a real change to the route the whole chat
panel depends on — v1 attempts the scroll, and when the id is absent renders an inline note
that the match predates the loaded history. Anchored loading is recorded as deferred
follow-up.

**KTD6 — Mirror `search_news` for the FTS shape, but grant the RPC to `service_role` only.**
`supabase/migrations-archive/20260421_news_fts_search.sql` establishes the house pattern:
generated `tsvector` column → GIN index → ranked `STABLE` plpgsql function called via
`supabase.rpc()`. Chat search reuses it with one deliberate difference: `search_news` is
granted to `authenticated` because it has no tenancy dimension, whereas chat search takes a
`workspace_id` parameter. Granting it to `authenticated` would let any logged-in user call
it with an arbitrary workspace id and read another tenant's chats, bypassing
`resolveWorkspaceActor` entirely. Revoke from `PUBLIC, anon, authenticated`, grant to
`service_role`, and call it only from the gated route with the *verified* workspace id — per
the clients-section RPC convention in `CLAUDE.md`.

**KTD7 — Partial GIN index over the searchable subset (R20).** A `STORED` generated column
cannot carry a predicate, but the index can. Add the `tsvector` column over `content` for
every row, then build the GIN index `WHERE role IN ('user','agent') AND message_type = 'text'`,
and have the RPC repeat that predicate so the planner can use it. Conversation titles are
short and few — a functional GIN index on `to_tsvector('english', coalesce(title,''))` avoids
a second stored column there.

**KTD9 — All session management lives in one chat-switcher panel, not the chat header.** The
chat panel is `w-[38%]` (~450px of usable header at a 1280 viewport) and its header already
carries the conversation dropdown and New Chat. Adding a persistent search input plus an
Active/Archived toggle truncates the conversation title to roughly a dozen characters and gets
worse on smaller laptops. Instead, the existing history dropdown becomes the single
chat-switcher surface: search field on top, Active/Archived tabs, then the list with per-row
archive; typing swaps the list for ranked results. The header is unchanged by this epic. This
also removes the collision between U8 and U11, which would otherwise have been editing the
same header region for different reasons — they now extend one panel in sequence.

**KTD8 — A title match has no matched message, so `message_id` is nullable.** The RPC matches
either a message body or the conversation title, but a title-only hit has no message to point
at. Returning a stand-in (the first or most recent message) would send the user to a message
that does not contain their term. So `message_id` is nullable: title matches return NULL with
the title itself as the snippet, and U11 treats a null id as "open the chat, no jump" — the
same branch as the out-of-window case in KTD5, minus the note (nothing is missing; the match
*was* the title).

---

## High-Level Technical Design

### The conversation-scoping data flow (PR1)

The wiring from chat to feed is already correct; the two defects are state that never
learns about the change. Fixes marked ▲.

```mermaid
flowchart TB
  subgraph CP["ChatPanel"]
    NC["handleNewChat / switchConversation<br/>sets conversationId"]
    SEND["send() → setPendingGeneration(true)<br/>▲ + setPendingGenerationConversationId"]
  end
  subgraph WP["WorkspaceProvider (shared context)"]
    ACID["activeConversationId"]
    PG["pendingGeneration<br/>▲ + pendingGenerationConversationId"]
  end
  PAGE["w/[workspaceId]/page.tsx<br/>conversationId={activeConversationId}"]
  subgraph CF["ContentFeed"]
    FETCH["fetchFeed → empty when scoped && !conversationId ✓ works"]
    OPEN["openId (local)<br/>▲ reset on conversationId change"]
    PLACE["'Creating content…' placeholder<br/>▲ gated on id match or unscoped"]
  end

  NC --> ACID
  SEND --> PG
  ACID --> PAGE --> FETCH
  PAGE --> OPEN
  PG --> PLACE
  OPEN -->|"early return at :273<br/>bypasses the list entirely"| STALE["stale detail — the bug"]
```

### Archive lifecycle (PR2)

```mermaid
stateDiagram-v2
    [*] --> Active: conversation created (first send)
    Active --> Archived: POST /archive<br/>CAS: .is('archived_at', null)<br/>sets archived_at + archived_by
    Archived --> Active: POST /unarchive<br/>CAS: .not('archived_at','is',null)<br/>nulls both
    Active --> Active: archive lost the race → already_archived
    Archived --> Archived: unarchive lost the race → not_archived
    note right of Archived
      Hidden from the default list.
      Visible under ?archived=1.
      Messages and the row are retained (R17).
      Still searchable (R21) — with an archived flag.
    end note
```

### Search request path and the jump decision (PR3)

```mermaid
flowchart LR
  Q["search field<br/>(chat switcher panel)"] --> RT["GET /api/agent/[id]/search?q="]
  RT --> G{"resolveWorkspaceActor"}
  G -->|"denied"| F403["403"]
  G -->|"empty q"| EMPTY["{ results: [] }"]
  G -->|"ok"| RPC["rpc search_workspace_chats<br/>(verified workspace id)"]
  RPC --> RES["results + archived flag<br/>+ batched sender names"]
  RES --> SEL["user selects a result"]
  SEL --> SW["switchConversation(convId)"]
  SW --> NQ{"message id present?"}
  NQ -->|"no — title match (KTD8)"| DONE["chat opens, no jump,<br/>no note"]
  NQ -->|"yes"| J{"in the loaded 200?"}
  J -->|"yes"| SCROLL["scroll + highlight"]
  J -->|"no"| NOTE["inline note:<br/>older than loaded history"]
```

### Deploy sequencing across the three PRs

Both migrations are hand-run and must land **before** the code that reads their columns.

```mermaid
sequenceDiagram
    participant PR1 as PR1 (client only)
    participant PR2 as PR2 (archive)
    participant PR3 as PR3 (search)
    participant DB as Prod DB
    PR1->>PR1: merge → auto-deploy (no gate)
    PR2->>DB: hand-run 20260725_agent_conversations_archive.sql
    DB-->>PR2: probe information_schema + pg_trigger
    PR2->>PR2: merge → deploy (reads archived_at)
    PR3->>DB: hand-run 20260725_agent_chat_search_fts.sql
    DB-->>PR3: probe pg_proc + pg_indexes
    PR3->>PR3: merge → deploy (calls the RPC)
```

---

## Scope Boundaries

**In scope:** the four Linear issues as specified, plus the pending-generation leak (R5).

### Deferred to Follow-Up Work
- **Anchored message loading** (`?around=<messageId>` on the messages route) so a search jump
  always lands. File after PR3 if the "older than loaded history" note proves common.
- **Semantic / embedding search** — explicitly out of scope for v1 per ENG-117.
- **Bulk archive** and archive retention/purge policy.
- **Pagination of search results** — v1 returns a single ranked page (clamped limit).

### Non-Goals
- No change to the SSE chat route, the agent loop, or message persistence.
- No change to `canReply` / R13 reply authorization. Archive is deliberately gated on
  workspace access instead (ENG-117 locked decision); the reply guard is untouched.
- No change to `ChatPanelWrapper`'s hide-don't-unmount behavior (R9 depends on it).

---

## Implementation Units

### Phase 1 — PR1: fresh sessions + the staleness class (no migration)

#### U1. Reset the opened content detail on conversation change

**Goal:** Close ENG-121 — the reported bug.
**Requirements:** R1, R2, R3, R4.
**Dependencies:** none.
**Files:**
- `src/components/workspace/ContentFeed.tsx`
- `src/components/workspace/__tests__/chat-feed-conversation-scoping.test.tsx` (scenarios in U4)

**Approach:** Add an effect that clears `openId` whenever the scoped `conversationId`
changes. Place it with the other effects, above the `if (openId)` early return at `:273` —
every hook in this component already runs before that return, and it must stay that way.
Dependency array is `[conversationId]` only. In the Content Library tab `conversationId` is
`undefined` and never changes, so the effect fires once at mount against an already-null
`openId` — a no-op (R3).

**Patterns to follow:** the existing effect block at `:80-152`; comment density in this file
is high and explanatory — match it, and state *why* `feedRefreshKey` is absent from the deps
(that omission is the R4 guarantee and will look like an oversight to the next reader).

**Test scenarios:** covered in U4.

**Verification:** with a detail open in a chat-scoped feed, changing the `conversationId`
prop renders the feed list (or empty state) instead of `ContentDetailPanel`; changing
`feedRefreshKey` alone leaves the detail open.

---

#### U2. Scope the pending-generation placeholder to its conversation

**Goal:** A generation in one chat cannot paint a placeholder in another (R5).
**Requirements:** R5.
**Dependencies:** none (independent of U1, ships in the same PR).
**Files:**
- `src/components/workspace/WorkspaceProvider.tsx`
- `src/components/workspace/ChatPanel.tsx`
- `src/components/workspace/ContentFeed.tsx`
- `src/components/workspace/__tests__/chat-feed-conversation-scoping.test.tsx` (scenarios in U4)

**Approach:** Add `pendingGenerationConversationId: string | null` plus its setter to the
provider's context value alongside the existing `pendingGeneration` boolean (`:42`, `:118-120`).
In `ChatPanel`, set it next to every `setPendingGeneration(true)` (`:533`) using the
conversation id in scope at send time, and re-key it when the first SSE `status` event
reveals a newly minted conversation id. The existing `setPendingGeneration(false)` sites
(`:565`, `:605`, `:644`) need no companion clear — the boolean still gates the placeholder —
but clear the id alongside them for hygiene. In `ContentFeed`, gate the placeholder block
(`:304-316`) and the empty-state condition (`:285`) on
`pendingGeneration && (!scoped || pendingGenerationConversationId === conversationId)`;
extract it to one named boolean so the two call sites cannot drift.

**Technical design (directional):**

```
showPending = pendingGeneration && (!scoped || pendingGenerationConversationId === conversationId)

  Library tab (scoped === false)  → always shows, as today
  Chat A generating, viewing A    → shows
  Chat A generating, viewing B    → hidden, and B's "No content yet" is restored
  Chat A generating, fresh chat   → hidden
```

**Patterns to follow:** `WorkspaceProvider`'s existing `activeConversationId` pair — same
shape, same placement in the context value.

**Test scenarios:** covered in U4.

**Verification:** with `pendingGeneration` true and the pending id set to conversation A,
a feed scoped to B renders "No content yet"; a feed scoped to A renders the placeholder; an
unscoped feed renders the placeholder.

---

#### U3. Fresh empty chat on workspace entry

**Goal:** Close ENG-118 — entry no longer resumes the most recent conversation.
**Requirements:** R6, R7, R8, R9.
**Dependencies:** U1, U2 (same PR — entry-as-fresh-chat makes their defects fire on the
common path, so they must not ship after this).
**Files:**
- `src/components/workspace/ChatPanel.tsx`
- `src/components/workspace/__tests__/chat-feed-conversation-scoping.test.tsx` (scenarios in U4)

**Approach:** In the mount effect (`:184-222`), keep the conversations-list GET that feeds
the dropdown and drop the branch that selects `conversations[0]`, fetches its messages, and
calls `setConversationId` / `setConversationTitle` / `setCanReply`. Rename the inner function
to reflect what it now does (it loads a list, not a conversation). Leave `handleNewChat`,
`switchConversation` and `refreshConversations` untouched — the dropdown path is the only way
back to a prior chat and is what archive and search feed.

`loadingHistory` currently gates the entire message area on the mount fetch. A fresh chat has
no messages to wait for, so leaving it wired to the list fetch flashes a spinner over an
empty chat on every entry. Decouple it: the message area renders its empty state immediately;
the dropdown carries its own quiet loading state.

No row is minted on entry — the conversation row is still created by the chat route on first
send (R8), which this unit does not touch.

**Patterns to follow:** the `cancelled` guard already used in this effect; keep it.

**Test scenarios:** covered in U4.

**Verification:** mounting `ChatPanel` in a workspace with existing conversations issues the
list request but no messages request; the message area shows the agent empty state; the
dropdown lists the conversations; selecting one loads its messages.

---

#### U4. Regression tests for the conversation-scoping contract

**Goal:** Pin all four ENG-121 acceptance criteria — including the two negative guarantees,
which are the ones most likely to silently regress — plus R5 and ENG-118's entry behavior.
**Requirements:** R1–R9.
**Dependencies:** U1, U2, U3.
**Files:**
- `src/components/workspace/__tests__/chat-feed-conversation-scoping.test.tsx` (new)

**Approach:** jsdom component tests mirroring the structure of the existing
`src/components/workspace/__tests__/live-feed-wiring.test.tsx` — same `WorkspaceProvider`
wrapper, same `sonner` mock, same fetch stubbing. Render `ContentFeed` with a controllable
`conversationId` prop and drive the transitions directly rather than through `ChatPanel`,
so the assertions pin the contract rather than the chat panel's internals. The `ChatPanel`
mount assertions (R6/R7/R8) belong in a separate `describe` with the conversations and
messages endpoints stubbed independently so the "no messages request" assertion is
meaningful.

**Execution note:** write the R4 test first and confirm it fails if `feedRefreshKey` is added
to U1's dependency array — that test only earns its place if it can catch the regression it
exists for.

**Test scenarios:**
- *Covers R1/R2.* Open a detail (click a feed item) in a feed scoped to conversation A, then
  re-render with `conversationId` = B → `ContentDetailPanel` is gone and the feed list (or
  empty state) is shown.
- *Covers R1.* Same, but re-render with `conversationId` = `null` (the New Chat case) → detail
  gone, empty state shown.
- *Covers R4 (negative).* Open a detail, then bump `feedRefreshKey` with `conversationId`
  unchanged → the detail is **still open**. Assert on the detail panel's presence, not on
  fetch counts.
- *Covers R3 (negative).* Render with the `conversationId` prop entirely omitted (Library),
  open a detail, bump `feedRefreshKey`, and change unrelated filters → the detail behaves as
  it does today.
- *Covers R5.* `pendingGeneration` true with pending id = A: a feed scoped to B renders "No
  content yet" and no placeholder; a feed scoped to A renders the placeholder; an unscoped
  feed renders the placeholder.
- *Covers R6/R8.* Mounting `ChatPanel` fires the conversations-list request and **no**
  messages request; the message area shows the empty state even though the list is non-empty.
- *Covers R7.* Selecting a conversation from the dropdown issues the messages request and
  renders its messages.

**Verification:** `npx vitest run src/components/workspace/__tests__/chat-feed-conversation-scoping.test.tsx`
green, and the full suite still green.

---

### Phase 2 — PR2: archive / unarchive (ENG-119)

#### U5. Migration — archive columns, invariant, and the server-managed guard

**Goal:** Add the archive columns such that they cannot be forged by a workspace owner.
**Requirements:** R10, R11, R12, R16 (CAS relies on the columns), KTD3, KTD4.
**Dependencies:** none.
**Files:**
- `supabase/migrations/20260725_agent_conversations_archive.sql` (new)

**Approach:** One idempotent, hand-run migration:
1. `ALTER TABLE public.agent_conversations ADD COLUMN IF NOT EXISTS archived_at timestamptz`
   and `archived_by uuid REFERENCES public.publishers(id) ON DELETE SET NULL` — mirroring the
   `started_by` FK semantics from `20260719_add_agent_chat_attribution.sql`.
2. The one-directional CHECK from KTD4: `archived_by IS NULL OR archived_at IS NOT NULL`.
   Carry the rationale in a comment — the next reader will otherwise "fix" it to a
   biconditional and break publisher deletion.
3. A partial index for the default list read:
   `(workspace_id, created_at DESC) WHERE archived_at IS NULL`, complementing the existing
   `idx_agent_conversations_workspace`.
4. `CREATE OR REPLACE` of `public.agent_conversations_block_attribution_writes()` to guard
   `archived_at` and `archived_by` alongside `started_by`, on both the INSERT and UPDATE arms,
   using the same NULL-aware `IS DISTINCT FROM` test. Re-assert the grant footer —
   `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated; GRANT EXECUTE … TO service_role` —
   because `CREATE OR REPLACE` re-triggers Supabase's default-privilege grant.

The file is the hand-apply source and the committed record, and it auto-applies in the
integration harness and CI fresh-replay; keep it re-runnable.

**Patterns to follow:** `supabase/migrations/20260719_agent_chat_attribution_block_writes.sql`
almost verbatim — including its rolled-back `DO`-block verification recipe under a *forged
authenticated owner* rather than `SET ROLE` (a `SET ROLE` probe filters the row out via RLS,
so the trigger never fires and reports a working guard as broken).

**Test expectation: none — hand-run DDL.** Verified by the prod probe below and exercised
indirectly by U6/U7 tests.

**Verification:** on prod, `information_schema.columns` shows both columns with the expected
types and FK; `pg_constraint` shows the CHECK; `pg_indexes` shows the partial index;
`pg_trigger` shows the single (replaced) trigger on `agent_conversations`. Forged-owner probe:
a non-service-role `UPDATE … SET archived_by = <other user>` raises `42501`, and a normal
title write by the owner still succeeds.

---

#### U6. Archive / unarchive server helpers

**Goal:** Race-safe, idempotent, tenancy-checked archive writes.
**Requirements:** R11, R16, R17.
**Dependencies:** U5.
**Files:**
- `src/lib/agent/archive-conversation.ts` (new)
- `src/lib/agent/archive-conversation.test.ts` (new)

**Approach:** Mirror `src/lib/clients/archive-workspace.ts` — read first to distinguish
`not_found` from `already_archived`, then a CAS `UPDATE` predicated on
`.is('archived_at', null)` (archive) or `.not('archived_at','is',null)` (unarchive), with
`.select('id')` to detect who won the race. Archive sets `archived_at = now()` and
`archived_by = actorUserId` in the same statement (R11); unarchive nulls both. Both helpers
scope the read and the update by `workspace_id` in addition to the conversation id, so a
conversation id from another workspace resolves to `not_found` rather than being writable.
Return the same discriminated-union shape as the workspace helpers.

**Patterns to follow:** `archive-workspace.ts` — its CAS commentary explains why the loser of
a race must not overwrite the winner's attribution; the same reasoning applies to
`archived_by` and should be restated here.

**Test scenarios:**
- Archiving an active conversation returns `ok` and issues an update carrying both
  `archived_at` and `archived_by = actor`.
- Archiving an already-archived conversation returns `already_archived` and issues no update.
- CAS loss (update affects zero rows despite a clean read) returns `already_archived` and does
  not retry or overwrite attribution.
- Unarchiving an archived conversation returns `ok` and nulls **both** columns.
- Unarchiving an active conversation returns `not_archived`.
- A conversation id belonging to a different workspace returns `not_found`.
- A read or update error throws with the conversation id in the message (no silent success).

**Verification:** unit tests green against a stubbed Supabase client.

---

#### U7. Archive routes and list filtering

**Goal:** Expose archive/unarchive over HTTP and split the list into active vs archived.
**Requirements:** R13, R14, R16.
**Dependencies:** U6.
**Files:**
- `src/app/api/agent/[workspaceId]/conversations/[conversationId]/archive/route.ts` (new)
- `src/app/api/agent/[workspaceId]/conversations/[conversationId]/unarchive/route.ts` (new)
- `src/app/api/agent/[workspaceId]/conversations/[conversationId]/archive/route.test.ts` (new)
- `src/app/api/agent/[workspaceId]/conversations/route.ts`
- `src/app/api/agent/[workspaceId]/conversations/route.test.ts` (new)

**Approach:** Both POST routes follow the established shape: `supabase.auth.getUser()` → 401,
`resolveWorkspaceActor(workspaceId, user.id)` → `workspaceActorErrorResponse` on failure,
then the U6 helper with `actor.actorUserId` as the archiver and `actor.client` as the writer.
Map helper statuses to HTTP: `ok` → 200, `not_found` → 404, `already_archived` /
`not_archived` → 200 with the status echoed (idempotent, not an error). Deliberately do
**not** consult `canReply` — archive is gated on workspace access per the ENG-117 locked
decision, which is broader than the reply guard on purpose.

In the list route, add `.is('archived_at', null)` to the default query and an `?archived=1`
mode that inverts it and orders by `archived_at DESC`. Extend the existing batched publishers
lookup (`route.ts:74-88`) to resolve `archived_by` names as well as `started_by` — union the
two id sets into the single `.in()` call rather than adding a second round trip. Return
`archived_at` and an `archivedBy: { id, name } | null` on each row.

**Patterns to follow:** the existing conversations route end to end — auth ladder, batched
name resolution, and the `canReply` computation it already performs.

**Test scenarios:**
- Unauthenticated POST → 401.
- Authenticated but unauthorized actor (neither owner nor staff) → 403 with the standard
  opaque body.
- Owner archives a chat they did not start → 200 (R13 — broader than `canReply`).
- Staff archives any chat in the workspace → 200.
- Archiving twice → second call 200 with `already_archived`, and the stored `archived_by` from
  the first call is unchanged.
- Unarchive restores the chat and nulls both columns.
- Conversation id from another workspace → 404.
- Default list excludes archived rows; `?archived=1` returns only archived rows with
  `archivedBy` resolved and ordered by `archived_at DESC`.
- A list row whose `archived_by` publisher was deleted (`archived_by` NULL, `archived_at` set)
  still renders as archived with a null archiver — the KTD4 case.

**Verification:** route tests green; manual `curl` of both routes against a dev workspace
returns the expected status ladder.

---

#### U8. Archive UI — promote the history dropdown to a chat switcher

**Goal:** Archive, restore, and the "Archived" tag, in the surface where chats already live.
**Requirements:** R14, R15, R18, KTD9.
**Dependencies:** U7, and U1 (R18 reuses the reset).
**Files:**
- `src/components/workspace/ChatPanel.tsx`

**Approach:** Per KTD9 the chat header is not touched — this unit grows the existing dropdown
into the chat-switcher panel, and U11 later adds the search field to the same panel. Add an
Active/Archived tab strip at the top of the dropdown, and a per-row archive control revealed
on hover. The row is already a `button` that switches conversations, so the archive control
must be a sibling element, not a nested button, and must stop propagation. The Archived tab
fetches `?archived=1` lazily on first open, renders the "Archived" tag plus who archived it
and when (reusing `formatRelativeTime`), and offers restore.

**Technical design (directional):** the panel U11 completes — build the tab strip and list
now, leave room above for the search field.

```
  ┌──────────────────────────────┐
  │ ⌕  (U11 adds the field here) │
  ├──────────────────────────────┤
  │  Active │ Archived           │   ← U8
  ├──────────────────────────────┤
  │ 💬 Q3 campaign   2h ago   ⌫ │   ← per-row archive on hover
  │ 💬 Reel scripts  1d ago   ⌫ │
  └──────────────────────────────┘
```

When the archived conversation is the one currently open, call `handleNewChat()` after a
successful archive (R18). That resets the chat to empty *and* — because `handleNewChat` sets
`conversationId = null`, which flows through `activeConversationId` to `ContentFeed` — drives
U1's reset, so the right panel clears on this path too. This is the reuse the locked decision
was chosen for; state it in a comment so a later refactor does not sever it.

Refresh the appropriate list after either action.

**Patterns to follow:** the existing dropdown markup and `formatRelativeTime` usage; the
optimistic-then-confirm toast pattern used by `ContentFeed`'s approve/reject handlers.

**Test scenarios:**
- Archiving a non-open chat removes it from the active list and leaves the open conversation
  untouched.
- Archiving the currently-open chat resets the chat to empty **and** clears an open content
  detail in the right panel (the R18 → R1 chain, asserted end to end).
- The Archived section lists archived chats with the "Archived" tag and the archiver's name.
- Restoring from the Archived section returns the chat to the active list.
- A failed archive request surfaces an error toast and leaves both lists unchanged.

**Verification:** component tests green; manual walk in `npm run dev` — archive, restore, and
archive-the-open-chat.

---

### Phase 3 — PR3: chat search (ENG-120)

#### U9. Migration — FTS index and the ranked search RPC

**Goal:** Make chat text searchable, scoped and tenancy-safe.
**Requirements:** R19, R20, R21 (tenancy), KTD6, KTD7.
**Dependencies:** U5 (the RPC returns the `archived` flag from `archived_at`).
**Files:**
- `supabase/migrations/20260725_agent_chat_search_fts.sql` (new)

**Approach:**
1. `ALTER TABLE public.agent_messages ADD COLUMN IF NOT EXISTS search_tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce(content, ''))) STORED`.
2. Partial GIN index per KTD7:
   `CREATE INDEX IF NOT EXISTS … ON public.agent_messages USING GIN (search_tsv) WHERE role IN ('user','agent') AND message_type = 'text'`.
3. Functional GIN index on `agent_conversations` over `to_tsvector('english', coalesce(title,''))`.
4. `public.search_workspace_chats(p_workspace_id uuid, p_query text, p_limit int)` — `STABLE`,
   `SECURITY INVOKER`, pinned `search_path`. Returns conversation id, title, matched message
   id (**nullable** per KTD8), `ts_headline` snippet, `sender_id`, `created_at`, `archived`
   (`archived_at IS NOT NULL`), and `ts_rank_cd` rank. Structure it as a UNION of two arms —
   a message arm (the KTD7 predicate, `message_id` set, snippet headlined from `content`) and
   a title arm (`message_id` NULL, `sender_id` NULL, snippet headlined from `title`) — rather
   than an `OR` in one `WHERE`, which would make the message columns silently ambiguous on a
   title hit. Filters `workspace_id = p_workspace_id`; does **not** filter archived (R21);
   clamps `p_limit`; returns zero rows for a blank or unparseable query. Order by rank DESC,
   `created_at` DESC.
5. Grant footer per KTD6: `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated;
   GRANT EXECUTE … TO service_role`.

**Cost note:** `ts_headline` is the expensive part of this query — it re-parses the matched
text per returned row and is not index-assisted. It is bounded here only by `p_limit`, so it
is the first thing to look at if search feels slow, ahead of the index or the tsquery. Options
if it bites: shrink the limit, cap `MaxFragments`/`MaxWords`, or drop to a client-side snippet
from a truncated `content`.

**Risk to sequence deliberately:** adding a `STORED` generated column rewrites
`agent_messages` under an `ACCESS EXCLUSIVE` lock. Check the row count before applying and
run it in a quiet window; chat writes block for the duration.

**Patterns to follow:** `supabase/migrations-archive/20260421_news_fts_search.sql` for the
column/index/function trio and `websearch_to_tsquery` usage; the grant footer from
`20260719_agent_chat_attribution_block_writes.sql`.

**Test expectation: none — hand-run DDL.** Behavior is covered by U10's route tests.

**Verification:** on prod, `pg_proc` shows the function with the expected signature;
`pg_indexes` shows both GIN indexes; `information_schema.columns` shows `search_tsv`.
`EXPLAIN` of a representative query shows a bitmap index scan on the partial GIN index (not a
seq scan — a predicate mismatch between index and RPC silently degrades to a full scan).
A direct `authenticated` call to the RPC is denied.

---

#### U10. Search route

**Goal:** `GET /api/agent/[workspaceId]/search?q=` — gated, workspace-scoped, archived-inclusive.
**Requirements:** R21, R22, R24, R25.
**Dependencies:** U9.
**Files:**
- `src/app/api/agent/[workspaceId]/search/route.ts` (new)
- `src/app/api/agent/[workspaceId]/search/route.test.ts` (new)

**Approach:** Standard auth ladder (401 → `resolveWorkspaceActor` → 403), then
`actor.client.rpc('search_workspace_chats', …)` passing **`actor.workspaceId`** — the verified
id from the resolved actor, never the raw route param — plus a trimmed query and a clamped
limit. A blank or whitespace-only `q` returns `{ results: [] }` with 200, not a 400 (R25):
the search box will fire on clear. Resolve sender names through one batched publishers
lookup, matching the conversations and messages routes. Return `archived` per result (R24).

**Patterns to follow:** `src/app/api/search/news/route.ts` for the rpc call shape; the
conversations route for the auth ladder and batched name resolution.

**Test scenarios:**
- Unauthenticated → 401; unauthorized actor → 403.
- Blank / whitespace-only / missing `q` → 200 with an empty result array.
- A matching term returns results carrying conversation id, message id, snippet, sender name,
  timestamp, and `archived`.
- Archived conversations **are** included and flagged (the inverse of U7's list filter — the
  most likely place for a copy-paste of the `archived_at IS NULL` filter to leak in).
- A term matching only another workspace's chats returns no results (R25) — assert the rpc
  received the resolved workspace id.
- A query matching only a conversation **title** returns a result with a null `messageId`, the
  title as the snippet, and a null sender (KTD8).
- A message with `message_type = 'tool_call'` containing the term does not appear (R20).
- An agent message matching the term does appear (R20 covers user *and* agent).
- No-match query → 200 with an empty array.

**Verification:** route tests green; a manual query against a dev workspace returns ranked
results.

---

#### U11. Search in the chat switcher, and the jump-or-note behavior

**Goal:** Find it, then get to it — honestly (R23).
**Requirements:** R22, R23, R24, R25, KTD9.
**Dependencies:** U10; U8 (extends the switcher panel U8 builds).
**Files:**
- `src/components/workspace/ChatPanel.tsx`
- `src/components/workspace/ChatMessage.tsx`

**Approach:** Per KTD9, add the debounced search field to the top of U8's chat-switcher panel
— not the chat header, which this epic leaves alone. While the query is empty the panel shows
U8's Active/Archived list; typing swaps that list for ranked results rendering title, snippet,
sender, relative time, and the "Archived" tag, and clearing restores the list. Because results
and conversations occupy the same slot, they should share row styling so the swap reads as a
filter rather than a different panel.

Selecting a result closes the panel, calls the existing `switchConversation()`, and then
attempts to scroll to the matched message.

`ChatMessage` renders no per-message anchor today (its root elements at `:152`, `:179` carry
only classes), so add a `data-message-id={message.id}` attribute to the rendered root of each
variant. After `switchConversation` resolves, look the id up; when present, scroll it into
view and apply a brief highlight; when absent — the message is older than the 200 the route
returns — render an inline note at the top of the message area saying the match is older than
the loaded history, rather than doing nothing (KTD5).

Handle the empty-query and no-match states in the panel itself (R25).

**Technical design (directional):**

```
onSelect(result):
  await switchConversation({ id: result.conversationId, ... })
  if (!result.messageId) return            // title-only match (KTD8) — the chat IS the result
  el = container.querySelector(`[data-message-id="${result.messageId}"]`)
  if (el) { el.scrollIntoView({ block: 'center' }); flashHighlight(el) }
  else    { setJumpNote('This match is older than the loaded messages in this chat.') }
```

**Patterns to follow:** the dropdown's outside-click handling and panel styling; editorial
design tokens per `DESIGN.md` — hairline borders, rust as the only accent, no shadows.

**Test scenarios:**
- Typing a query renders results with snippet, sender, time, and the "Archived" tag on
  archived hits.
- Clearing the query restores U8's Active/Archived conversation list in the same slot and
  issues no search request.
- A no-match query renders the empty-results state, not a spinner.
- Selecting a result switches the conversation and scrolls to / highlights the matched
  message when it is in the loaded set.
- *Covers R23 (the honest-failure case).* Selecting a result whose message id is **not** in
  the loaded set still switches the conversation and renders the "older than the loaded
  messages" note — asserted explicitly, since this is the path that would otherwise be a
  silent no-op.
- Selecting a title-only result (null `messageId`) opens the chat and shows **no** jump note —
  the KTD8 branch must not be mistaken for the out-of-window case.
- Selecting an archived result opens that chat (archived chats stay readable).

**Verification:** component tests green; manual walk in `npm run dev` covering a recent hit
(jumps) and a deliberately old hit (shows the note).

---

## Verification Contract

Per PR, before requesting review:

1. `npm run test:run` — full vitest suite green (baseline: 2750 passing).
2. `npm run build` — type-check and production build clean. `next build` type-checks route
   exports that `tsc` alone misses.
3. **PR2 / PR3 only:** the migration is hand-applied to prod and probed per its unit's
   Verification block **before** the code merges. An unapplied migration means every archive
   or search request 500s.
4. `ce-code-review` on the branch; fix P1s before merge.
5. Vercel preview deploy green.

Manual smoke (post-deploy, per PR):
- **PR1:** open a content detail → New Chat → right panel clears; repeat via the history
  dropdown; confirm workspace entry lands in an empty chat with the dropdown populated.
- **PR2:** archive a chat, restore it, archive the chat you are currently in.
- **PR3:** search a known phrase, jump to a recent hit, and confirm the note on an old hit.

---

## Risks & Dependencies

| Risk | Impact | Mitigation |
|---|---|---|
| `agent_messages` table rewrite (U9) locks the table | Chat writes block during the migration | Check row count first; apply in a quiet window; the column is additive so no code depends on it until PR3 deploys |
| Forgeable `archived_by` if KTD3's trigger is skipped | A workspace owner can archive while attributing it to someone else | U5 extends the existing block-writes trigger; the forged-owner probe is a named verification step |
| The biconditional CHECK from ENG-119 as literally written | Publisher deletion aborts on archived rows | KTD4 — one-directional CHECK, with the rationale in the migration comment |
| Search RPC granted to `authenticated` (copying `search_news`) | Cross-tenant chat read by passing an arbitrary workspace id | KTD6 — `service_role` grant only; route passes `actor.workspaceId`, never the route param |
| `archived_at IS NULL` filter leaking into the search query | Archived chats silently unsearchable, violating R21 | Explicit inverse test in U10 |
| `ts_headline` cost on wide result sets | Search feels slow even though the index is doing its job — and the index is where people will look first | Bounded by `p_limit` in v1; U9 records it as the first knob to turn, with concrete options |
| PR1 merging without U2 | ENG-118 makes the pending-generation leak fire on the common path | U2 and U3 are in the same PR by dependency |
| Adding `feedRefreshKey` to U1's deps during review "for consistency" | Silently breaks R4 — a colleague's INSERT closes a reader's open detail | The R4 test is written to fail in exactly that case; U1's comment says why the dep is absent |

**Dependencies:** PR2 depends on PR1 only for merge order (no code coupling). PR3 depends on
PR2's `archived_at` column for R22's flag. Both migrations are hand-run per project norms —
probe prod rather than trusting an applied-claim.

---

## Open Questions

1. **Archived-chat reply behavior.** Nothing in ENG-117/119 says whether an archived
   conversation should still accept messages. This plan leaves `canReply` untouched, so an
   archived chat opened from the Archived section or a search result remains writable — and
   posting to it does not auto-restore it. Flag at PR2 review if that is wrong.
2. **Search result count.** v1 returns a single clamped page. The limit (50 vs 200) is a
   judgment call best made against real data; start at 50 and revisit.

---

## Definition of Done

- [ ] R1–R9 shipped in PR1; no migration; suite and build green.
- [ ] R10–R18 shipped in PR2; `20260725_agent_conversations_archive.sql` applied and probed on
      prod, including the forged-owner denial probe.
- [ ] R19–R25 shipped in PR3; `20260725_agent_chat_search_fts.sql` applied and probed on prod,
      including the `EXPLAIN` index-usage check and the `authenticated`-denied check.
- [ ] Each PR passed `ce-code-review` with P1s resolved.
- [ ] ENG-118, 119, 120, 121 closed; ENG-117 closed when all three PRs are deployed.
- [ ] ENG-118's "bundle ENG-121 into this PR" note reconciled in Linear — this plan honors it
      by shipping both in PR1.
- [ ] `docs/plans/2026-07-25-001-chore-operator-backlog-sequencing.md` updated: the chat epic
      is no longer parked (its §6 table and the Track A3 row both say otherwise today).
- [ ] The pending-generation leak (R5) recorded on ENG-121 as found-and-fixed during
      implementation, since it was never filed separately.

---

## Sources & Research

**Linear:** ENG-117 (epic, locked decisions), ENG-118, ENG-119, ENG-120, ENG-121.

**Code read during planning:**
- `src/components/workspace/ContentFeed.tsx` — `openId` at `:41`, early return `:273-275`,
  scoped-empty fetch `:58-61`, empty-state condition `:285`, fetch-generation guard `:43-54`.
- `src/components/workspace/ChatPanel.tsx` — `loadRecentConversation` `:184-222`,
  `handleNewChat` `:263-274`, `switchConversation`, context sync `:152-154`, pending-generation
  sites `:533/565/605/644`, dropdown markup `:700-723`.
- `src/components/workspace/WorkspaceProvider.tsx` — `pendingGeneration` `:42`,
  `activeConversationId` `:43`.
- `src/components/workspace/ChatPanelWrapper.tsx` — hide-don't-unmount (R9).
- `src/app/w/[workspaceId]/page.tsx` — `conversationId={activeConversationId}` `:35`.
- `src/app/api/agent/[workspaceId]/conversations/route.ts` — list query and batched name
  resolution.
- `src/app/api/agent/[workspaceId]/conversations/[conversationId]/messages/route.ts` — the
  200-message cap at `:45` (the constraint behind KTD5).
- `src/lib/clients/archive-workspace.ts` — the CAS soft-delete pattern U6 mirrors.
- `src/lib/workspace/resolve-workspace-actor.ts` — the single authorization predicate.
- `supabase/baseline/0001_public_schema.sql` — `agent_conversations`/`agent_messages` DDL
  (`:1436`, `:1448`), `workspace_owner_all` RLS (`:8703-8718`), table grants (`:9110-9121`).
- `supabase/migrations/20260719_agent_chat_attribution_block_writes.sql` — the server-managed
  column trigger and grant footer U5 extends.
- `supabase/migrations-archive/20260421_news_fts_search.sql` — the FTS pattern U9 mirrors.
- `src/components/workspace/__tests__/live-feed-wiring.test.tsx` — the jsdom harness U4 follows.

**Institutional learnings consulted (`docs/solutions/`):**
- `ui-bugs/qa-lens-step-usestate-prop-mount-capture-stale-display-2026-05-12.md` — the same
  defect class as ENG-121: local state that never re-syncs when its driving input changes.
- `ui-bugs/wizard-back-nav-keepalive-generation-state.md` — generation state surviving
  navigation; the precedent behind R5's framing.
- `architecture-decisions/workspace-chat-persistence-sse-ordering.md` — SSE ordering
  (`done` must be last), relevant to U2's re-key on the first `status` event.

**Project conventions applied:** `CLAUDE.md` — `resolveWorkspaceActor` as the single workspace
predicate; `SECURITY DEFINER`/RPC grant discipline; hand-run DDL with a prod probe;
`Array.from(new Set())` over spread; `queryInChunks()` / 50-per-batch `.in()` limits.
