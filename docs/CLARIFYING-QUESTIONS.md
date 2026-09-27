# Clarifying questions — the agent asks, you click

*ENG-478. Written 2026-09-01, before the build. Revised the same day after design review: a single
ask may now carry up to three questions, walked one at a time.*

The agent can stop mid-task, ask the operator **one to three** questions — one on screen at a time,
each with 2–4 clickable answers — and resume with the answers in its context. Free text is always
available. Unattended runs can never reach it.

This document is the contract. Design decisions were made by Andre on 2026-09-01 and are recorded
here with their reasons, because several of them are the *less* obvious option.

---

## 1. What already exists (do not rebuild it)

Half of this shipped in `20260722090000_agent_workflow_production.sql` and has never once fired,
because **nothing ever asks**. Verified on `main`, 2026-09-01:

| Piece | Where | State |
|---|---|---|
| `agent_task_inputs`, unique `(task_id, wait_sequence)` | migration `:131` | live |
| `POST /api/agent/[workspaceId]/tasks/[taskId]/input` | `input/route.ts` | live, actor-checked, 409s on sequence mismatch |
| `resumeTaskAfterInput()` | `lib/agent/durable/waits.ts:83` | live |
| `deriveWaitToken({ waitType: 'user_input' })` | `lib/agent/durable/wait-tokens.ts` | live |
| `createTaskInputWaitHook()` | `workflows/agent-turn-hooks.ts:28` | **zero callers** |
| `AgentTaskInputCard` (bare textarea) | `components/workspace/AgentTaskInputCard.tsx` | live at `ChatPanel.tsx:1358` |
| `'user_input'` in `AgentWaitReason` + "Waiting for your reply" | contracts / progress-labels | live |
| Mission Control `agent_wait_stuck` catches `status_reason === 'user_input'` | `lib/mission-control/exceptions.ts:116` | live |

**The template to copy is `requestApproval`** (`workflows/agent-turn.ts:1173`). Its exact shape:
`beginWait` → `computeSlotHeld = false` → create row → `waitFor…()` → `reacquireAfterWait()`.

`runtime.beginWait` is today called only with `'approval'` (`:1181`) and `'external_job'` (`:1262`).
Never `'user_input'`.

---

## 2. Decisions

### D1 — Placement: inline in the chat stream

The question block is an agent message, not a docked panel. It scrolls with history and reads as part
of the conversation. Validated against Claude, Whop, Perplexity, Base44, Emergent and Gemini — every
one of them puts the option list inline, none dock it.

Rejected: a pinned card above the composer (that is where today's bare `AgentTaskInputCard` sits, and
it reads as a system interruption rather than the agent talking).

### D2 — One ask carries 1–3 questions, walked one at a time

**Revised 2026-09-01.** The original decision was one question, full stop. Andre's review: the agent
often needs two or three things before it can start, and three separate interruptions is worse than
one short walk-through.

- **One question visible at a time.** Never a stacked form.
- **2–4 clickable options** per question, plus the free-text escape (D11).
- Clicking an answer **advances** to the next question. The last answer **submits the whole set**.
- A step counter and a segmented progress rule show how many are left, so the operator can see the
  end from the first screen. An ask with no visible end is what makes a form feel like a form.
- **Answered steps stay visible**, collapsed, above the current question. Clicking one goes back and
  re-opens it. This is the review mechanism — there is no separate confirm step, because a confirm
  step defeats click-and-go.
- **Cap is three.** The ticket's own friction cap says "one question at the start of a piece of work,
  not a five-question interrogation". Three is already the stretch. Raise it only on evidence.

A single-question ask renders with no counter, no progress rule and no back control — it degrades to
exactly the one-question design, no special case in the component.

### D2a — The whole set is ONE durable wait, not one per question

This is the decision that makes the walk-through feel instant, and the one most likely to be got
wrong by mirroring `requestApproval` too literally.

`ask_operator` is called **once**, with an array of questions. One `beginWait`, one question-set row,
one hook, one resume, one answers payload. The operator walks the steps entirely client-side with
**no network round trip between them**.

Three separate waits would mean three compute-slot releases and re-acquisitions, three wake-ups, and
a spinner between every question. It would also triple the surface where a resume can fail.

### D2b — Questions are fixed up front and cannot branch

A direct consequence of D2a: all questions are chosen before the first one is shown, so question 2
cannot depend on the answer to question 1.

This is a genuine limitation and it is accepted deliberately — it is what caps the interrogation. If
the agent truly must react to an answer, that is a second ask, and the ambiguity gate in D3 governs
whether it earns one.

### D3 — Fires once per piece of work; later asks are ambiguity-gated

> **Superseded 2026-09-27 (ENG-848).** The unconditional first ask is gone. In the chat replay on
> GPT-6 Sol, the model obeyed it on 16 of 16 turns — including asking what angle to take on
> a link it had not read yet (Sonnet 4.5 had mostly ignored the rule). Andre's rule now, in both the
> system prompt and the `ask_operator` description: understand first (read the link, do the obvious
> first step), act when the request is clear, ask at most once per piece and only when the answer
> would materially change it. The tool, its limits and D4–D13 are unchanged.

"Once per piece of work" = the first time in a task that the operator asks for something to be
**made**. A follow-up "now do another one" is a new piece of work and earns its own ask.
"Make it shorter" is not.

**Why the first ask is unconditional:** deciding whether a brief is vague is itself a model
judgement, and its failure mode is silent — it skips the question on exactly the brief that needed
it, and nothing reports that. An unconditional first ask fails loudly and correctably: the worst case
is a question the operator did not need, which they can see and dismiss.

**Why later ones are gated:** the unconditional first ask already covers the vaguest moment, so a
missed later ask costs much less.

### D4 — Typing in the composer answers the current question

The composer is never locked. Whatever the operator types next is routed as the answer to the
question **currently on screen**, and the set advances exactly as if they had clicked. There is no
second code path for a clicked answer versus a typed one — a click posts the option's text.

The composer shows a hint while an ask is open ("Your reply answers question 2 of 3") so the routing
is never a surprise.

### D5 — Only the originator may answer

`input/route.ts` already 403s when `task.triggered_by !== user.id`. Keep it.

The one addition: `/active-task` now returns `canAnswer`, and a colleague gets a **disabled** card
saying who can answer. Without it the card renders fully interactive for anyone in the workspace,
and they discover the rule only after clicking through every question — the 403 arrives at the end,
having wasted the whole walk-through. The client fails CLOSED: a missing field means read-only.

### D6 — Unanswered after 24h: the task stops and is flagged

Not "proceed on a best guess". The wait races a durable `sleep('24h')`; on timeout the turn ends and
the task is marked terminal, surfacing in Mission Control.

**A tool executor cannot end the turn by throwing, and this is the single easiest way to build D6
that silently does the opposite of what it says.** `@ai-sdk/workflow`'s `executeTool` wraps every
`execute` in try/catch and converts any throw into a tool RESULT with `isError: true`
(`node_modules/@ai-sdk/workflow/dist/index.js:1951`). The model reads the message as text and
carries on writing the piece — exactly the silent guess this decision rules out. The first
implementation did this and its test passed, because the test's `runAgentStream` stub let the throw
escape and the real runtime does not.

So `requestOperatorAnswers` sets `operatorAskFailure` and RETURNS a tool error; the generator throws
after `runAgentStream` returns, before any message is persisted. Anything the model said in the
meantime is a guess nobody sanctioned and must not reach the conversation or the feed.

The clock runs on the **set**, not per question. Nothing is submitted until the last answer, so a
half-walked set that times out submits nothing.

Note this is **stricter than approvals**, which set `expires_at` but race nothing — an unanswered
approval hangs forever today. Do not copy that bug.

### D7 — Unattended runs: two independent guards, both required

1. **`headless: 'forbidden'`** in `tool-registrations.ts`, the same one-liner used by
   `publish_content` (`:546`), `reframe_as_opinion` (`:714`) and `remember_desk_habit` (`:774`).
2. **A second, independent refusal in the executor.** `tool-policy.ts`'s own docblock says a model
   can emit a tool call for a name it was never offered; `assertToolEnabled` checks *workspace*
   policy, not headless. Guard 1 alone is a hint. Without guard 2 a cron can begin a wait for a human
   who does not exist and hang for 24h.

`HEADLESS_DIRECTIVE` (`lib/automation/agent-runner.ts:90`) already carries the literal line
`'Do not ask clarifying questions.'` — so the always-ask instruction added for D3 must be scoped to
the interactive system prompt only, or it will contradict a directive already sitting there.

Precedent: PR #733, Shahroz Personal Branding produced nothing across nine consecutive hourly runs
because the agent hit something it could not resolve without a human. An always-ask rule reaching the
automation runner turns that into every scheduled automation.

### D8 — One way to ask, not two

`reframe_as_opinion` and `resolve_partial_video` currently **refuse** and return an error string
telling the model to ask in prose. That prose paragraph *is* the blank box this work removes. Both
migrate onto the question tool in this build.

### D9 — Instrument from day one

Record, per ask: how many questions were offered, the options on each, which was taken (option index,
free text, or skipped), how far the operator got, and whether the answers changed the output. If the
share that changes anything is low, the fix is better questions — not a quiet return to
ambiguity-gating the first ask. Question count is now a variable, so it is also a thing to measure:
if three-question asks are abandoned more than one-question asks, the cap should come down.

### D10 — The answers reach the writer before the first draft

Answers whose only home is a conversation the writer never reads are worse than no questions. The
full answer set is appended to the task's model messages **before** any generation tool runs.

### D11 — Two escapes, and they do different things

- **"Something else…"** — always the last row of every question. Opens a textarea in place, and the
  typed answer advances the set like any other answer. This is the ticket's "never trapped inside the
  offered choices" criterion.
- **"Skip the rest"** — present from question 2 onwards. Submits what has been answered so far and
  leaves the remainder unanswered; the agent proceeds on stated assumptions for those and **says what
  it assumed**, the same way it would for a skipped single question.

**Added at design review, not in the original ticket.** A three-step walk-through with no way out is
a trap, which is exactly the criterion this ticket set out to satisfy. Precedent: Base44, Emergent,
Claude and Perplexity all ship a Skip; Perplexity's transcript then says out loud what it assumed.

Skipping is not the same as expiry (D6): a skip is an answer of sorts and the task continues; an
expiry means nobody was there at all and the task stops.

### D12 — It sizes off its container, not the viewport

**Added 2026-09-01 after a mobile review.** The chat panel is a column inside a wider app, so its
width and the window's width are different numbers. A `@media (max-width: …)` rule would be wrong in
both directions: it would apply phone styling to a wide window whose chat column is narrow, and
desktop styling to a narrow window whose chat fills it.

The component declares `container-type: inline-size` on the chat surface and adapts at
`@container (max-width: 480px)`. Below that:

| Change | Why |
|---|---|
| Option rows grow to a **44px** minimum | Matches the shipped `min-h-[44px] lg:min-h-0` pattern used throughout `ChatPanel.tsx` |
| Keyboard hints are **removed**, not shrunk | No keyboard exists; at 390px they wrapped to three lines and pushed the options off screen |
| Back and Skip move to **opposite ends** | Adjacent 44px targets, one of which ends the questions, is a fat-finger waiting to happen |
| The inline textarea goes to **16px** | Below 16px iOS zooms the page on focus. `layout.tsx` deliberately sets no `maximumScale`, so this is real. Tolerable at a pinned composer (the shipped one is 13px and passed a device smoke test); disorienting halfway up a conversation |
| The avatar gutter narrows 30px → 24px | Buys back a character or two per option line |

**Touch affordances are keyed separately, on `@media (hover: none)`** — a capability, not a width.
Anything revealed by hover (the `↵` chevron on an option, the "change" link on an answered line) is
**permanently visible** on touch, or it does not exist there at all. Every hover rule is inside
`@media (hover: hover)`, and `:active` carries the press feedback, so no row is left stuck in a hover
state after a tap.

### D13 — Option text is capped at 72 characters, in the schema

The model writes the options, and nothing else stops it emitting an 80-character option that becomes
four wrapped lines in a 390px column. The cap belongs in `inputSchema` — per trap 4, it is the only
safe place for leniency about how the model phrases things.

Same reasoning caps question text at 120 characters.

---

## 3. The UI

### Anatomy — a three-question ask, on step two

```
◆ Agent
  A FEW QUICK THINGS                  ▮ ▮ ▯   2 of 3     ← eyebrow (rust) + counter + rule
  ┌───────────────────────────────────────────────────┐
  │ ✓ Which angle?  →  The regulatory angle           │  ← answered, collapsed, click to change
  └───────────────────────────────────────────────────┘
  How long should it run?                                ← current question, ink, 14.5px

  ┌───────────────────────────────────────────────────┐
  │ 1  A short read — about 600 words               → │  ← hover: warm callout + rust left rule
  ├───────────────────────────────────────────────────┤
  │ 2  Standard — about 1,000 words                 → │
  ├───────────────────────────────────────────────────┤
  │ 3  The full treatment — 1,800 words and up      → │
  ├───────────────────────────────────────────────────┤
  │ ✎  Something else…                                │  ← always last
  └───────────────────────────────────────────────────┘
  ← Back    1–3 to pick · ↑↓ then Enter · Esc to write        Skip the rest
```

On a **one-question** ask the counter, the progress rule, the answered strip, Back and "Skip the
rest" are all absent. Same component, fewer parts.

### States

| State | Renders as |
|---|---|
| **Step 1..n−1** | As above. Composer enabled with hint "Your reply answers question *k* of *n*". |
| **Last step** | Identical, but the eyebrow reads "Last one" and any answer submits the set. |
| **Submitted** | The whole block collapses to a stacked summary — one `question → answer` line each, a single check at the top. Read-only. Keeps a long transcript scannable (Perplexity's pattern). |
| **Skipped partway** | Same summary, with the unanswered lines shown muted as `— skipped`, followed by the agent's own line saying what it assumed. |
| **Not yours** | Options rendered but disabled, with "Only *(name)* can answer this." (D5) |

There is deliberately **no expired state in the component**. An expired set closes as `expired` and
its task is marked failed, so it is no longer an *active* task — `/active-task` returns nothing and
the component never renders. An `expired` variant would be unreachable UI carrying copy nobody could
see. The operator learns about it from the failed turn and Mission Control's stuck lane, which is
where D6 puts the flag.

### Motion

Steps slide horizontally — forward pushes left, Back pushes right — 180ms, `ease-out`, and the block
height animates with it so the stream does not jump. Under `prefers-reduced-motion` it is a
crossfade with no movement. This is the only animation in the component.

### Tokens (DESIGN.md §3.2)

- Eyebrow and filled progress segments: `text-primary` / `bg-primary` (rust `#B8451E`) — eyebrow
  labels and active states are two of the four approved rust uses.
- Card: `bg-card` on `bg-background`, `border-border` hairline, `rounded-md` (6px).
- Row hover: `bg-accent` (`#F4F1EA`), left rule `border-l-2 border-primary`.
- Numerals, counter, hint bar, empty progress segments: `text-muted-foreground` / `bg-border`.
- No shadow, no gradient, no second saturated colour.

### Keyboard

`1`–`4` pick directly · `↑`/`↓` move · `Enter` selects · `←` goes back a step · `Esc` focuses the
composer. Only while the ask is the newest message and the composer is not focused.

### Reusability

Ships as `ClarifyingQuestions` in `components/workspace/` with **no chat, task or fetch coupling** —
it takes `questions`, `state`, `onSubmit(answers)`. The chat wrapper does the posting. ENG-485's form
surfaces reuse the component with a different wrapper and no durable wait. The stepper lives inside
the component, so a form surface gets the walk-through for free.

---

## 4. Build order

| Unit | What | Why this order |
|---|---|---|
| **U0** | Red-first: drive `beginWait({ reason: 'user_input' })` + `createTaskInputWaitHook` + the existing input route end to end. | `createTaskInputWaitHook` has never had a caller. Do not build five units on an unproven hook. |
| **U1** | `agent_task_questions` table, keyed `(task_id, wait_sequence)`, mirroring `agent_approval_requests`. Holds the **whole set** as ordered questions, each with its options. Surface on the `active-task` route beside `pendingApprovals`. | There is nowhere to store the *questions* today — `agent_task_inputs.content` is `{ message }`, one answer. |
| **U2** | `ask_operator` tool taking `questions: [{ question, options[] }]`, 1–3 items, 2–4 options each, question ≤120 chars, option ≤72 chars (D13). One `register({...})` + the name in `EXPECTED_AGENT_TOOLS`. `executionClass: 'control'`, `approval: 'never'`, `availability: 'default'`, `headless: 'forbidden'`. | |
| **U3** | `requestOperatorAnswers()` in `agent-turn.ts` mirroring `requestApproval` — **one** wait for the set (D2a) — plus the 24h race and the adapter dependency. | |
| **U4** | `ClarifyingQuestions` component: stepper, progress, back, skip, escape, motion, container-query sizing and touch targets (D12). Chat wiring + composer routing (D4). | Verify on a real phone before calling it done — ENG-439's dead Reject button survived three review rounds and 115 green tests. |
| **U5** | The unattended guard — **both halves** (D7). | Highest-risk unit. A miss here is a production hang. |
| **U6** | Prompt discipline (D3, interactive prompt only) + migrate the two prose-ask tools (D8) + instrumentation (D9). | |

The answer payload widens from `{ message }` to an ordered answer set. The input route's
`taskInputSchema` must accept both — the existing bare-textarea path still posts `{ message }`.

---

## 5. Traps

1. **`headless: 'forbidden'` is a hint, not a boundary.** See D7. Two guards or none.
2. **Release the compute slot.** `requestApproval` sets `computeSlotHeld = false` right after
   `beginWait` and calls `reacquireAfterWait()` after. Miss it and a task waiting on a human holds a
   workspace concurrency slot for as long as the human takes.
3. **One wait, not three** (D2a). Mirroring `requestApproval` per question is the natural mistake and
   it costs a compute-slot round trip between every step.
4. **No `repairToolCall`.** A repair hook is a function; the durable runtime serialises step
   arguments. That route took production chat down once — see the `numericCount` docblock in
   `tool-registrations.ts`. Leniency about how the model phrases questions and options lives in
   `inputSchema`, nowhere else. With an array schema this matters more, not less: a model that emits
   five questions or one option must be corrected by the schema.
5. **Draft answers are client-side until submit.** A refresh mid-walk restarts the set — nothing is
   lost server-side because nothing was written. Acceptable for three clicks; if it bites, stash the
   partial set in `sessionStorage` keyed by task and wait sequence. Do **not** solve it by writing a
   row per step, which reintroduces trap 3.
6. **The component must not import chat.** If `ClarifyingQuestions` reaches for a task id or a fetch,
   ENG-485 cannot reuse it and the "reusable component" criterion is met in name only.
7. **A tool nobody calls is not a feature.** Assert the wiring: a test that proves `beginWait` is
   reached with `reason: 'user_input'`, not just that the helper exists.
8. **A throw inside a tool never reaches the turn.** See D6. This is the trap that shipped: the
   feature's most important decision was inverted, and the unit test agreed with it because the
   stub was more forgiving than the runtime. Any stub for `runAgentStream` that drives `askOperator`
   must swallow its errors, as `executeTool` does.
9. **A hover-revealed control does not exist on a phone.** The `↵` chevron and the "change" link are
   both hover-opacity in the desktop design. Left unguarded they make the option rows look inert on
   touch — the component would be complete and unusable. This is a variant of
   *a surface can be complete and still have no exit*: verify on a device, not in a narrow window,
   because a desktop browser at 390px still reports `hover: hover` and will hide the bug.
