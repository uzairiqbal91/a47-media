# Agent chat — production UX audit

*Run 2026-09-01 · workspace `andre-trungphan` (`428450e4-2934-4af0-ba4d-418cc809ed62`) · production `a47media.com` · desktop 1440x900 · identity pengu / andreteow01@gmail.com · 8,039 credits*

**Method.** Hands-on browser test as a first-time non-technical client (Pass A), then as a
power-user operator (Pass B). Real generation, real credits. Publish flow exercised up to the
publish button and stopped — nothing was made public.

**Status.** Pass A incomplete: the first full generation attempt ended in a silent total failure
(finding 32) and produced no content. Passes B, the phone-width pass, the publish-button walk,
the write-up page and the Linear tickets are all still outstanding.

---

## Findings

Severity: **P0** breaks trust or loses work · **P1** blocks or badly confuses · **P2** friction · **P3** polish

### P0 — the flow lies or loses things

| # | Finding |
|---|---|
| 30 | **The clarifying card's answer is discarded.** Chose "Short article (500-700 words)" at Q2 of 3, saw it echoed back with a checkmark; the agent then ran "Creating the content — 5-slide carousel explainer". The interview collects an answer, confirms it visually, then ignores it. Highest severity of the test: it makes the clarifying flow actively misleading rather than merely slow. |
| 32 | **Silent total failure.** After "yes go ahead with that angle", generation ran ~2 min, the Feed painted a "Creating content…" skeleton, the skeleton vanished, the Feed reverted to "No content yet", the header flipped to "Online", the composer re-enabled — and the transcript ends on the user's own message. No reply, no output, no error. Credits unchanged at 8,039. A client cannot tell whether anything happened or whether they were charged. |
| 20 | **The automation prompt block renders as a user message**, leaking internal guardrails verbatim to the client. |
| 15 | **Raw tool-call JSON exposed to the client** — "SHOW DETAILS" prints a `PARAMETERS` block of `{ "questions": [ { "options": [ … ] } ] }`. |
| 18 | **Page refresh drops the user into a blank new chat** instead of the session they were in. The conversation looks lost. |

### P1 — the turn looks hung, or its evidence disappears

| # | Finding |
|---|---|
| 16 | **The clarifying question takes 2+ min to render, or only renders on session re-open.** Meanwhile: a spinning "Asking you" chip with no question text. Once the card is visible, every later question advances in ~3s — so the render path is fast; the failure is the *first* paint during the streaming turn. |
| 31 | **Completed progress steps are erased when a turn ends.** The ✓ chips and the research source card (itep.org) vanish, leaving only prose. Source provenance becomes unrecoverable. |
| 25 | **The user's own answers are erased from the transcript** once the flow completes; recovering them needs the raw-JSON block. |
| 6 | **Chat does not autoscroll** while streaming or on completion. |
| 32b / 33 | **No elapsed timer, ETA, or step counter** during a multi-minute generation — only a truncated chip caption and an indeterminate spinner. |
| 28 | **Three contradictory recency signals in one view** — badge "itep.org · 260d ago" vs prose "nothing published in the last 7 days" vs "newest source … August 25, 2026" (which *is* within 7 days). |
| 1 | **No entry point to the agent chat** from Home or the `/dashboard` sidebar — the flagship product is unreachable from the default landing page. |

### P2 — friction

| # | Finding |
|---|---|
| 17 / 26 | **Duplicate chips are systemic** — every tool step renders twice (one with SHOW DETAILS, one bare spinner). |
| 23 | **No "Skip the rest" on question 1** — "← Back" and "Skip the rest" appear only from question 2. |
| 24 | **The composer is pushed below the fold** as the question card grows; by Q3 of 3 the input was clipped off a 728px viewport. |
| 27 | **The session title never updates** — stayed "What Can You Do? Capabilities O…" through an entire tariffs run. |
| 29 | **The agent's second ask is plain prose with no clickable options** — inconsistent with the ENG-478 card. |
| 19 | **Chat history is only reachable through an unlabeled chevron** next to the chat title. |
| 21 | **Chat picker list is clipped** at the bottom and shows no indicator of which chats are awaiting input. |
| 9 | **Chat panel ~420px beside an empty 750px Content Feed** — most of the screen given to nothing. |
| 11 | **Time to first token ~8–10s** behind a generic "Thinking" chip. |
| 13 | **Internal jargon in client-facing filters** — "Awaiting §15 clearance", "Missed writing rules". |
| 2 | **Two entirely different app shells**; the only bridge is an unlabeled grid icon. |
| 10 | **Empty state offers a single non-clickable example** containing a `[topic]` placeholder. |

### P3 — polish

| # | Finding |
|---|---|
| 3 | Avatar initials differ between shells ("PE" on `/dashboard` vs "AN" on `/mission-control`). |
| 4 | "754need you" — missing space in the Mission Control header. |
| 5 | Sidebar lists 9 clients; header says "8 live clients"; grid shows 8. |
| 8 | Raw markdown (`**`) briefly visible during streaming. |
| 12 | Browser tab title is generic marketing copy, not the workspace name. |
| 14 | The user's own display name "pengu" labels every outgoing bubble in a 1:1 chat. |
| 22 | *Unverified* — carousel thumbnail/story mismatch ("Google TV Streamer Price Increases 50%" card appeared to show white sneakers). |
| — | `get_page_text` returns only the Content Feed, not the chat transcript — the chat panel sits outside `<main>`. Accessibility/semantics defect. |

---

## What is genuinely good (keep, and say so in the write-up)

- The clarifying card itself: numbered options with hover affordance, a progress bar, collapsed
  answered questions with checkmarks, "LAST ONE" on the final step, and a "Something else…"
  free-text escape.
- The option copy is well written.
- The agent volunteered the source-staleness caveat rather than papering over it.
- The Feed skeleton card during generation is the right pattern — it just evaporated instead of
  resolving.

---

## Evidence on disk

Screenshots: `/var/folders/rl/60__xn5d2qdbgj0lc_03lx5m0000gn/T/claude-chrome-screenshots-DUVg7A/`

- `screenshot-1788238067294-2.jpg`, `-3.jpg`, `-4.jpg` — stuck "Asking you" chips, no question visible (16)
- `-1788238087736-5.jpg` … `-8.jpg` — raw JSON behind SHOW DETAILS (15)
- `-1788238168003-9.jpg` — chat picker dropdown (21)
- `-1788238214456-10.jpg` … `-13.jpg` — leaked automation instruction block as a user message (20)

Inline-only captures needing re-shoot for the deliverable: `ss_76754s4i5` (carousel-vs-article
contradiction — the single most important image), `ss_1433r509t`, `ss_8684u6uux`, `ss_6546n33tg`.

---

## Outstanding work

1. Establish whether finding 32 destroyed real work or only failed to render — network/console log
   first, then Content Library, then reload + re-open the session.
2. Finish Pass A: one piece generated, driven to the publish button, then stop.
3. Pass B — deliberately awkward asks: vague, typos, mind-changes, impossible requests.
4. Review / edit / approve / re-find content in Feed and Library; measure waiting throughout.
5. Phone-width pass; verify finding 22; publish the shareable page; file one Linear ticket per
   finding (ENG team, no project, backlog, label `agent-chat-ux`).

---

# Session 2 — root cause found (2026-09-01, ~13:20–13:50 UTC+8)

## THE root cause: the live view is a lie. Everything correct only arrives on reload.

One defect explains findings 16, 25, 31 and 32. Reproduced end to end, twice, on production.

**What was run.** New chat → "make me something about AI in newsrooms" → the agent opened a
3-question interview → answered Article / day-to-day angle / ~500-word explainer → generation.

**What the live view showed, in order:**

1. `0s` "Thinking" chip.
2. `~35s` agent intro paints. Two "Asking you" chips appear — **one detailed, one bare spinner**
   (duplicate chips, finding 17/26). **No question card.**
3. `~70s` still no question card. `SHOW DETAILS` on the chip prints the question payload as raw
   JSON — **the questions are already in the browser**:
   `{"questions":[{"question":"What format works best for you?","options":["Carousel (visual slides)","Article (written piece)","Video explainer"]}, …`
   → the card is not waiting on the server. **It simply never renders during the live turn.**
4. `~100s` the header flips to **"Online"**, and the agent's intro message *and* both chips are
   **erased**. The transcript is left showing only the user's own message, with an enabled
   composer — on a session that is actually blocked waiting for an answer. A client would read
   this as "it died".
5. **Reload → re-open the session → the card renders instantly and perfectly.**
   "A FEW QUICK THINGS · 1 of 3 · What format works best for you?" with numbered options.

**Then, after answering all three:** the entire card — three questions *and* all three answers —
is wiped from the transcript the instant the interview completes, replaced by spinners again.

**Then, worse.** Mid-generation the header returned to **"Online"** and the transcript stopped at
*"The research came back thin… Let me widen the search"* — reading as an agent that quit
mid-sentence. **It had not quit.** A reload showed the run alive and three messages further on:
it widened the search twice, found sourcing, and was writing. **The live view reports the agent
idle while it is still working.**

### Network shape behind it

The client **polls** — `GET …/active-runs` every ~5s, plus `…/conversations/{id}/messages`. There
is no streaming channel delivering terminal state. Everything correct lands only on a successful
`messages` re-fetch, which a reload forces and the live session apparently does not.

### Why this is P0 and not "a bit janky"

On a screen-share with a client watching, the product shows: a hung spinner, then an empty
conversation, then an agent that appears to abandon the job mid-sentence — while in fact it is
asking a good question and writing a good piece. **Every symptom the client sees is false.**

---

## Finding 30 (format contradiction) — partly retracted, and sharpened

**Did not reproduce.** I chose "Article (written piece)" and the agent built
"A ~500-word explainer article". The choice was honoured.

What *is* real, and is probably the mechanism behind the tariffs run: **the interview's later
questions are not conditioned on the format already chosen.** After picking "Article" at Q1, Q3
("Length preference?") offered:

- Quick explainer (**5-6 slides** or ~500 words)
- Deep dive (**8-10 slides** or ~1000+ words)
- Short take (**3-4 slides** or ~300 words)

Every length option names a slide count to a user who has just said "not slides". That is how an
"Article" answer plausibly turns into a "5-slide carousel" downstream. Restated as:

> **F30 (revised, P1).** Interview questions are generated independently — later options
> contradict earlier answers. Observed once producing a wrong-format artifact (carousel instead of
> the chosen short article, tariffs run, 21m); not reproduced on retest.

---

## New findings

| # | Sev | Finding |
|---|---|---|
| 34 | P1 | **The Content Feed is scoped to the current chat session but presented as workspace-wide.** Each session's Feed showed exactly one item and "End of feed"; the Content Library held 5+. The empty state says "Content generated by the agent or automations will appear here for review" and the agent's own capability text promises "see what's been produced across your workspace (including from other chats and automations)". Switching chats looks like content vanishing. |
| 35 | P3 | **Text-format items have no thumbnail** — a blank grey box in the Library, while carousels render one. |
| 36 | P2 | **"Not checked yet" badge** appears unexplained on Text items only — client-facing exposure of the claim-check verdict state. |
| 37 | P2 | **The answer card overlays the transcript.** It is pinned above the composer and covers the agent message above it; at 728px the message behind is half-hidden. |
| 38 | P2 | **Session titles are inconsistent.** One session is titled with the literal first message ("make me something about AI in newsrooms"); others get generated titles; the tariffs run kept "What Can You Do? Capabilities Overview" throughout (finding 27). |
| 39 | P2 | **Research repeatedly returns one stale source** and the agent has to widen the window two or three times, ~2 extra minutes, narrated to the user as failure ("the research came back thin", "the evidence is genuinely thin"). Sources seen: itep.org 260d, edtechinnovationhub.com 30d. |

## Findings closed

- **F22 (carousel thumbnail mismatch) — NOT A DEFECT.** Zoomed in: the Google TV carousel cover
  reads "Your Streaming Box Just Got 50% More Expensive" over a photo of a streaming device on a
  table. The earlier "white sneakers" reading was wrong. Do not file.
- **F32 (silent total failure) — RECLASSIFIED.** The run did not fail. It produced
  "Trump Universal Tariffs: Financial Impact Analysis…" (Carousel, Review needed) and the agent
  did reply ("Got it — your 5-slide tariffs carousel is now in your feed, pending review"). Both
  were invisible until reload. It is the render/staleness bug above, not a lost run.
- **F23 confirmed**: "← Back" and "Skip the rest" are absent on question 1, present from 2 on.
- **F18 confirmed twice**: every reload of the workspace URL lands in a blank new chat, including
  while a run is live and a question is pending.
- **F21 confirmed**: the picker shows no "awaiting your answer" marker — the session blocked on my
  answer looked identical to every other row.

## Credits

Unchanged at **8,039** across two carousels and one article generation. Pipeline formats appear to
charge nothing (consistent with the known ENG-179 note).

---

# Session 2 continued — Pass A completed to the publish button

Request → interview → generation → review → approve → **stopped at Publish**. Nothing published.

**The piece produced:** "Why Newsrooms Are Adopting AI Even Though Journalists Hate It" — Text,
~500 words, five real cited sources with URLs, watermarked images, and a voice that genuinely
matches the brand ("Look, I'm not a journalist, but if I were, I'd be pretty pissed right now."
/ "Wild."). **The product's actual output is good.** The problem is everything around it.

## The review panel is the best surface in the product

"What needs attention · 3 things" states each rule in plain English ("Sentences stay under 20
words. One sentence runs to 29 words."), quotes the offending sentence, and offers a real choice
("Shorten it, or approve it as OK"), plus "This piece is waiting for a decision. Nobody has
approved or rejected it yet." Approving showed an honest toast: *"Approved. What the checks found
stays noted on this piece."* **This is the register the rest of the chat should be written in.**

## More findings

| # | Sev | Finding |
|---|---|---|
| 40 | P2 | **The Publish button is not where you approve.** The detail view offers Edit / Approve as OK / Reject and *no* publish control; Publish appears only back on the Feed card after approval. You approve in one place and must navigate back to act. |
| 41 | P1 | **Publish is offered with zero destinations connected.** Connectors shows WordPress "Not connected" and all six social platforms "Not connected", yet the approved piece shows a live red **Publish** button with no warning that there is nowhere to publish to. |
| 42 | P1 | **The stop button never resolves.** Clicking stop mid-turn showed "Stopping"; 25s+ later the chip still read "Stopping" and spun, the "Asking you" chip still spun, and the composer still showed the stop square — while the header simultaneously read **"Online"**. Three contradictory states on one screen, and no way to tell whether the run stopped. |
| 43 | P2 | **The article invents a product CTA.** The closing line is "subscribe to the Saturday email" — a newsletter that was never established as existing for this client. |
| 44 | P3 | **Mixed illustration styles in one piece** — two stock photographs and one cartoon 3D robot render. |
| 45 | P3 | **Feed card actions differ by status without explanation** — "Review needed" carousels show Approve + Reject; the "Draft" article showed Approve only. |

## Pass B (power-user / awkward input) — partial

- **Typo-heavy vague ask handled perfectly.** `"mek me a psot abt teh econmy pls"` →
  *"I'll help you create a post about the economy! Let me ask a couple quick questions first…"*
  No stumble. **Input robustness is a strength.**
- The render bug reproduced a **third** time on this run (two spinning chips, no card).
- Remaining Pass B probes (mind-change mid-interview, impossible/out-of-scope requests) **not run**.

## Not done, and why

- **Phone-width pass — BLOCKED.** `resize_window` reported success twice (430x900, 500x880) but the
  viewport never changed; every screenshot came back 1540x784. Not tested; not guessed at.
- **Remaining Pass B probes** — not run.
- **Editing an existing piece / re-finding content** — not exercised.

## Deliverables still outstanding

1. The shareable write-up page.
2. Linear tickets — ENG team, no project, backlog, label `agent-chat-ux`.
