---
title: Client workspace on a phone (release 2) — settled brief
type: feat
date: 2026-08-29
topic: workspace-phone-release-2
status: settled-with-product-owner
---

# Client workspace on a phone — release 2

Every decision below was settled with Andre (product owner) on 2026-08-29, in a
question-and-answer pass before planning began. Treat each as **user-directed**
unless marked otherwise. This brief is the input to planning, not a plan.

Release 1 (ENG-436, merged as `764e994f`) built the Mission Control launchpad and
the *shell* both `/mission-control/*` and `/w/*` share on a phone: sidebar hidden
below `lg`, the dashboard's bottom tab bar in its place, Mission Control pinned
for staff. It also shipped a deliberate **stopgap** for the workspace chrome —
the six tabs scroll sideways and the chat panel is hidden below `lg`. Release 2
replaces that stopgap.

## What this release is for

The finish-line test, in Andre's words: **"I commissioned new work from my
phone."** Not "the pages look right" and not "I cleared a backlog". Everything
below should be judged against whether it serves that sentence.

That reframes the release. Release 1's plan described release 2 as
"check + approve + chat" with approving as the headline. The product owner's
success test is **commissioning first**, reviewing second — and he chose to ship
both in one release rather than split them.

## Scope

**Works properly on a phone**

- Chat with the agent — the primary surface, and what you land on
- The content feed
- Content Library
- Approve / reject

**Shows an "open on desktop" note, but stays visible in the navigation**

- Brand Setup
- Automations
- Connectors
- Agent Config

Visible-but-marked was chosen over hiding them, so nothing reads as missing or
broken to someone who was told about a page by a colleague.

**Readable, with a "continue on desktop" hand-off**

- The onboarding wizard (`/mission-control/onboard/*`)

**Explicitly out of scope**

- Compliance sign-off for regulated clients. That lives on a different route
  outside `/w/*` (`/dashboard/clients/[id]/approvals`). A regulated piece on a
  phone should say why it cannot be approved here and point at the right place.
- Notifications when a piece finishes. Andre chose "it's just there when I come
  back" over building notification plumbing.

## Audience

Andre **and the account managers**. Design for someone who was not in the
conversation that produced this brief: prefer a label over a convention people
have to learn.

## Settled design

Researched against Mobbin on 2026-08-29 and aligned with Andre before planning.

**The strongest finding was a negative one.** Searching for mobile video review
returns consumer entertainment feeds — Instagram Reels, YouTube Shorts, Meta AI,
Shopee — full-bleed video with a heart/comment/share rail. Those are built for
*consuming*, and they are the wrong model for someone *judging work*. The same
applies to carousels: consumer apps show plain dots because missing a slide does
not matter. Here it does. Both decisions below deliberately reject the dominant
consumer pattern.

### 1. Navigation: a two-option pill, Chat selected on arrival

`Chat | Feed · N` as a centred segmented control at the top of the workspace.
The other four tabs move behind "More".

- Precedent: Grok's `Ask | Imagine`
  (https://mobbin.com/screens/ffae3303-20cb-443f-8dcb-b9cad46a78cd) and
  pillowtalk's `transcript | analysis`
  (https://mobbin.com/screens/4e51eefc-4ed7-4b3f-995c-fc7b72caec82).
- Two-level precedent (primary pill + secondary tabs): Mimo's `Build | Preview`
  (https://mobbin.com/screens/4dd36136-83f2-4cb2-979c-e91b07945c09).
- Rejected: the scrolling tab strip release 1 shipped as a stopgap — Wabi's shape
  (https://mobbin.com/screens/66d5fa59-a4e0-483e-8bfe-ed053d50f2e1). It buries
  both primary destinations among six small targets.
- **The Feed side carries a count** of pieces awaiting review, so landing on Chat
  never hides the fact that work is waiting. This is the workspace-level echo of
  the launchpad's "needs you".

### 2. Approve / reject: pinned at the bottom, the piece scrolls above

Approve is the filled primary; Reject is outlined beside or beneath it, carrying
a small affordance for the optional reason.

- Precedent: Airwallex
  (https://mobbin.com/screens/768858ed-a850-4d5a-8682-7ee5a88c92e2) — an approval
  screen whose Reject already has a chevron for options. Corroborated by eBay,
  Wise, Alan and ANZ Plus: content above, filled primary + outlined secondary
  pinned below is the convention for "decide about the thing above".

### 3. Reject reason: a bottom sheet, REQUIRED but one tap

**This decision was revised on 2026-08-29, after research, and supersedes the
earlier "optional with a skip".** The original answer assumed making the reason
optional was a presentation change. It is not: `RejectDialog` disables submit on
an empty reason AND `src/app/api/content-feed/[id]/review/route.ts` returns 400
for a reject with no `rejection_reason`, which it then feeds to
`recordRejectionLearning` under `after()`. Making it optional therefore means
changing a live endpoint the desktop also uses, and teaching the learning step to
skip an empty string rather than distil one.

Told that, Andre chose to **keep the reason required and make it fast**: the
sheet offers one-tap preset reasons, so rejecting is never more than a tap and
never requires the keyboard. No server change, and the agent keeps learning from
every rejection.

- Precedent: Google Gemini's "Why did you choose this rating?"
  (https://mobbin.com/screens/03f4b0d9-b2da-4486-861b-576a5787a790) — the closest
  analogue available, because it is literally a person rating AI output. Its
  chips are what make a required reason cost one tap.
- Rejected: Grab's explicit Skip
  (https://mobbin.com/screens/e82bf139-4359-4a2c-9af8-f0e3146a3520) — it was the
  model for the optional version, and it goes with that version.

### 4. How much of a piece you must see before approving

- **Text**: headline, opening paragraphs, and any flags — plus a clear escape
  that says this one needs a desktop. Explicitly NOT the full article; Andre
  chose this over a complete reading view.
- **Video**: plays **inline**, full-width, with the caption and context above it,
  and the decision buttons still reachable. Modelled on Glassdoor
  (https://mobbin.com/screens/dccc7047-dd10-4a6f-9940-be98b71f9a6c), not on
  Reels. You cannot approve a video you have not watched.
- **Carousel**: swipeable, with an explicit **"3 of 5" counter**, not dots alone.
  Precedent: Viator's "Provider Photos (8/8)"
  (https://mobbin.com/screens/ecf797d4-5ed7-402e-a725-5bca19e21160) and Noom's
  "4 / 5" (https://mobbin.com/screens/0ed8d446-96e7-4450-a74d-1c930557ac5e).
  Considered and rejected: blocking Approve until every slide has been seen —
  Andre judged it would be more annoying than useful on a clearing-out day.

### 4b. Chat-first is an exception to DESIGN.md §14, written down as one

`DESIGN.md` §14 documents split-pane studios on a phone as **results-first**, and
the three AI studios follow it. Landing on Chat inverts that, and DESIGN.md is
binding in this repo ("All visual decisions follow DESIGN.md" — CLAUDE.md).

Andre's call: **keep chat-first and amend §14 in the same change**, recording the
reason — a studio makes one artefact on request, where a client workspace runs an
ongoing relationship, so the operator arrives to *say something*, not to collect
a result. The amendment is part of the work, not a follow-up: an unamended §14
would make the next reviewer "fix" this back.

### 4c. The client's content tab is renamed

The phone's bottom tab bar already carries **Library** — `/dashboard/library`,
the viewer's personal media, which *leaves* the client workspace. The workspace's
own tab is **Content Library**. Two controls a tap apart, both called Library,
going to different places.

Andre's call: **rename the workspace one** (e.g. "All content"), because the fix
stays inside this release. Rejected: renaming the bottom bar's tab to "My media",
which is arguably more accurate but changes a surface shared with `/dashboard`.

### 5. Commissioning on a phone

All four of these are in scope for the chat surface:

- typing a short instruction
- pasting a link to a source and asking for a piece from it
- **talking instead of typing**
- following up on what the agent said, which means the conversation itself has to
  be readable and scrollable on a phone, not just the input box

Note for planning: the chat input is already a plain `GrowingTextarea`, so the
phone keyboard's own dictation works on it for free. Voice input should not be
planned as a feature to build unless investigation shows the input actively
breaks it.

### 6. Feed and Content Library are ONE screen on a phone

**Settled 2026-08-29, after the mockup review. This supersedes the "Content
Library" line in Scope and section 4c's rename.** On a phone the Feed shows
everything in the client, unscoped — it is the Content Library. "All content"
therefore leaves the More group entirely, and nothing needs renaming, because the
collision 4c described (two controls a tap apart both called Library) requires
two destinations and there is now one.

This also removes the release's largest technical risk. `ContentFeed` returns
`items: []` whenever `scoped && !conversationId`, and `activeConversationId` is
written only from inside `ChatPanel`. A conversation-scoped phone feed therefore
showed nothing at all to anyone who tapped Feed before chatting — and got worse,
not better, if the chat panel stopped mounting on phones. An unscoped feed cannot
reach that state.

Desktop keeps its conversation-scoped Chat+Feed tab unchanged.

### 7. The Feed count is live

Rises when a piece lands, falls the moment the viewer approves or rejects one.
Andre chose this over a load-time snapshot ("accurate on arrival, then frozen")
and over a number-free dot.

### 8. Previous chats open from the chat's title

The desktop switcher — search, the twenty newest conversations, an Archived tab,
restore, and New chat — already exists as `useChatSwitcher` plus dropdown markup
in `ChatPanel`. On a phone the same state renders as a near-full-height sheet
reached by tapping the conversation's title. Rejected: burying it in More (two
taps every time), and a third pill segment (crowds the count badge, and Chats is
not a peer of Chat and Feed).

### 9. A video unlocks Approve after one play

Approve is disabled until playback starts, and says why rather than sitting grey.
Andre chose this over requiring completion, which on a slow connection traps the
reviewer with no way out, and over no enforcement at all. Consistent with section
4's carousel call, which rejected forcing the reviewer through every slide.

### 10. The storyboard editor gets the desktop wall

`/w/[workspaceId]/video/[id]` (`SmartAssembly.tsx`) is one tap from the feed —
a video card offers "Review storyboard" instead of Approve — and has no
responsive handling at all. It was in none of the three scope buckets. Andre's
call: treat it exactly like Brand Setup and the other three, so the link stays
visible and honest rather than disappearing from the card.

## Constraints and prior art to respect

- `DESIGN.md` §14 governs the phone treatment: `lg` (1024px) is the desktop
  breakpoint, 44px minimum tap targets, no sideways page scroll, content and
  toasts clear the bottom bar and the safe area.
- `DESIGN.md` §1.2: rust is the only saturated colour and must stay rare.
- The bottom tab bar, the viewport hook and the clearance utilities all exist and
  are shared — reuse, do not fork (release 1 R18–R22).
- `ContentFeed` is the SAME component behind both the Chat+Feed tab and the
  Content Library tab, with different filters and a list/grid toggle. Making the
  feed work on a phone gets most of Library for free; plan them together.
- `ContentDetailPanel` is **1,868 lines** (an earlier estimate of ~1,000 was
  wrong) built around a wide screen, with `max-w-[1080px]` regions and
  `md:grid-cols-2` layouts inside. This is where the weight of the release sits
  and where the video and carousel work lives.
- **A rejection-reason dialog already exists**: `src/components/workspace/RejectDialog.tsx`
  (77 lines), built on the modal `Dialog` primitive. The phone requirement is a
  BOTTOM SHEET presentation of that same dialog at phone width — not a second
  rejection component. `ContentDetailPanel`'s own comments already say it "hands
  off to the feed's EXISTING rejection-reason dialog rather than growing a second
  one"; keep that true.
- Approve must call the SAME review endpoint the card's button calls. Both the
  in-code comments and the corpus's publish-gate convention entries make this a
  "call the existing gate, do not grow a second path" situation.
- Release 1 hides the chat panel below `lg` (`hidden lg:block`) while still
  mounting it. Release 2 must replace that, and should settle whether the panel
  mounts at all — an open question release 1 deliberately deferred.

## Open questions for planning to resolve

All four of the questions this section originally carried are now answered:

- The chat panel **stops mounting** below `lg` — safe to do only because decision
  6 made the feed unscoped, which removed the dependency on `ChatPanel` being
  mounted to populate `activeConversationId`.
- The four desktop-only tabs render `DesktopHandoffScreen`, which already exists
  at `src/components/dashboard/DesktopHandoffScreen.tsx` with zero callers.
- The feed card **does** need a phone layout: its Approve/Reject buttons are
  `h-7` (28px) against DESIGN.md §14's 44px floor.
- The text escape hatch is a line under the truncated body linking to the same
  piece on a desktop.

Nothing blocks implementation.

## Timing

No deadline. Andre: "when it's right", and "bigger is fine if it's right" —
larger than release 1 is acceptable provided it is split into reviewable pieces.
