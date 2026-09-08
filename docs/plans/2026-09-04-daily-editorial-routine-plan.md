# The daily editorial routine: productizing the morning meeting

*Written 2026-09-04, before the build. Decisions were made by Andre on 2026-09-04 and are recorded here with their reasons. This is the requirements contract; it is not a design for how to write the code.*

Companion to the [Daily Editorial agent playbook](../runbooks/daily-editorial-agent-playbook.md) (ENG-525), which is the written recipe this productizes.

---

## 1. What we are building, in one paragraph

Today a client sets up an automation by writing one instruction into a box, and every morning that instruction produces one draft. It cannot decide what is worth covering, it cannot vary the format, and nobody is asked anything. We are replacing that with the thing the A47 editorial team actually does: at 08:30 the agent reads the client's beat, weighs what is worth posting against a written set of rules, and proposes the day's two to four pieces with its reasons and with the stories it rejected. The client taps approve, or swaps a pick for a backup the agent already researched. The agent then makes the pieces and publishes them to Instagram. One decision a day, about a minute of the client's time, in place of an empty prompt box.

## 2. Why this is not just a better prompt

The current automation is a single instruction repeated forever. The editorial meeting is not an instruction; it is a **decision procedure**. The difference matters for three reasons:

- **The pick changes daily; the rule does not.** "Write about UAE visa news" produces a post about visa news whether or not anything happened. The team's actual rule is "three pieces, one video, nothing older than two days, nothing on a single source, nothing that reads as criticism of the authorities, prefer what people are arguing about." That is a stable rule that produces different output every day.
- **Rejection is most of the work.** In the backtest the agent's rejection list was the most useful part of the card, and it is the part the human meeting never records. A client cannot tell whether an automation is doing a good job. They can tell instantly whether the reasons it passed over six stories were sound.
- **The format is a decision, not a setting.** The team's rule is that information density and available footage pick the format. A carousel for a rule change with five facts, a short clip reel for a disaster with footage, a produced video for something with real depth. Today's automation has no way to express that.

## 3. Settled decisions

Made by Andre. Do not re-litigate these; if one turns out to be wrong, change it here with the date and the reason.

| # | Decision | Note |
|---|---|---|
| D1 | The client receives a **proposal card each morning and approves it**. Not finished posts, not a brief. | The card is the product. |
| D2 | The setup interview produces **one daily editorial routine**, not several separate automations. | Stays inside the existing cap of 10 automations per workspace and lets one run balance the day's mix. |
| D3 | Setup lives in a **new "set up my newsroom" flow**, run once. | Sits beside brand setup as the second thing a client does. |
| D4 | **A47's own account runs on it first**, then clients. | The team keeps meeting for a period and compares the card against their own picks. |
| D5 | If the card is unanswered by the deadline, **everything proposed publishes anyway**. | Andre's explicit call. See §7 for the risk and the one narrowing. |
| D6 | The card **shows the rejected stories with reasons**. | |
| D7 | The card is delivered **in the product only**. No WhatsApp, no email. | See §7: this is what makes D5 dangerous. |
| D8 | The client can **approve, or swap a pick for one of the backups** the agent already researched. No free-text re-planning. | |
| D9 | Four topic classes are **off by default and adjustable per client**: war and active regional conflict; politics and elections; religion beyond practical information; named private individuals in crime or court. | Who changed a setting and when is recorded. |
| D10 | **Instagram only.** No LinkedIn version, no X thread. | |
| D11 | The agent **relies on its own research**. It does not read the team's chat or tips. | |
| D12 | **Prefer a short clip reel whenever usable footage exists**, even for utility stories. | Measured: reels reach ~100× a carousel on this account. |
| D13 | Volume of three pieces a day is a **capacity limit, not a target**. The routine may propose more when the day warrants it. | Cap at four, per the playbook's hard limits. |
| D14 | The deadline for an answer is **11:00 Dubai time**. | |
| D15 | Clips may be taken **from a named Instagram account or post, credited to the original author**. | Not from Instagram *discovery*: see §8. |
| D16 | **The National** is added to the source list. | It is on the approved list today and unused in practice. |

## 4. The shape: three runs, not one agent that waits

This is the decision most likely to be got wrong, so it is stated before anything else.

**The morning card must not be an agent that pauses and waits for an answer.** Two independent guards in the product forbid exactly that, and both were built after production incidents:

- `ask_operator` is `headless: 'forbidden'` with a second refusal in the executor, because "a cron can begin a wait for a human who does not exist and hang for 24h" ([CLARIFYING-QUESTIONS.md](../CLARIFYING-QUESTIONS.md) D7). The precedent named there is nine consecutive hourly runs that produced nothing.
- `publish_content` is `headless: 'forbidden'`, and `HEADLESS_DIRECTIVE` carries the literal lines `Do not ask clarifying questions.` and `Never publish.`

So the routine is **three separate pieces of work joined by a durable row**, not one long-running agent:

| | When | What it does | Attended? |
|---|---|---|---|
| **The morning run** | 08:30 client time | Reads the feeds, applies the rules, writes a **daily plan row**: picks, formats, reasons, rejections, backups. Makes nothing, publishes nothing, asks nothing. | Unattended. Legal today. |
| **The card** | From 08:30 | Renders the plan row in the workspace. Approve, or swap a pick for a backup. | The one human decision. |
| **The execution run** | On approval, or on the 11:00 sweep | Makes the approved pieces and publishes them. | Authorised by a recorded human decision, or by a recorded auto-approval. |

The plan row is the contract between them. It survives a restart, it can be answered by someone other than whoever set the routine up, the 11:00 deadline is a cron sweep rather than a timeout inside a run, and no compute slot is held for two and a half hours.

There is precedent for the exact pattern: `agent_task_questions` is a durable row whose `expires_at` is raced by the workflow, written because "an unanswered approval hangs forever today; this must not." We are copying that shape and changing what expiry means: for us, expiry is an auto-approval, not an abandonment.

## 5. What the client sees

The card, in the workspace, each morning:

```
TODAY — Thursday 4 September
Three pieces. Approve by 11:00, or they go out as proposed.

1  Dubai's new parking rules: what changes on Sunday        [carousel, 6 slides, 13:00]
   Because: it costs residents money, both papers carry it, and it starts before the weekend.
   Sources: Khaleej Times, Gulf News · risk: none
   [ approve ]  [ swap for a backup ]

2  ...
3  ...

PASSED OVER
   Fuel price story — we posted it yesterday
   Payout figure — only one site carries it, the company has not confirmed it
   Court case — names a private family

BACKUPS  (already researched, swap either in)
   Etihad Rail fares explained · UAE gold at a three-month low
```

Two properties of that card matter more than its layout. The reasons are written in the team's own language, not in scores, because a client has to be able to disagree with a reason. And the rejections are the audit surface: they are how a client catches the agent being wrong in the direction that is otherwise invisible, which is the story it silently did not run.

## 6. What does not exist today and must be built

Confirmed against the code, not assumed.

All of the following was verified against the code on 2026-09-04, not assumed.

| Piece | State today |
|---|---|
| A daily plan row (picks, reasons, rejections, backups, decision, deadline) | **Does not exist.** New table, new lifecycle. |
| The morning card UI | **Does not exist.** `AgentApprovalCard` and `ClarifyingQuestions` render in exactly one place, `ChatPanel.tsx`. Mission Control links to a parked task with a `?task=` parameter that **nothing reads**. |
| An automation that plans a *day* rather than producing *one draft* | **Does not exist.** `HEADLESS_DIRECTIVE` says "Produce exactly one on-brand draft". |
| Publishing to Instagram from an unattended run | **Does not exist, at four independent layers.** See §6a. |
| A deadline that proceeds rather than abandons | **Does not exist, and the opposite is a written decision.** The 24-hour question race ends the turn: "Andre's decision (D6): stop and flag, never guess on a client's behalf 24 hours later." |
| Auto-approval of content | **Deliberately deleted**, with a test pinning its absence. See §6a. |
| Per-client source list you can fetch from | **Does not exist.** The one field, `section_9.region_specific_tier1_sources`, is free text, affects research *ranking* only, and is `INFERRED` (unconfirmed by any human) on all 12 of the 18 production workspaces that have it. `SelectionCriteria.source_preferences` exists and is read by nothing. |
| Per-client off-limits settings | **Partly exists.** The editorial guideline has structured `banned_beats`, `ignore_regions`, `red_lines`, `things_we_never_do`, `review_named_entities`. The four topic classes in D9 need to map onto these rather than become a new list. |
| A beats UI | **Does not exist.** `primary_beats` feeds four generators but is written only by a raw PATCH endpoint; no screen sets it. |
| The "set up my newsroom" interview | **Does not exist.** ENG-480 shipped guided questions for a *single* automation; ENG-485's stateless question path is **not merged**. |
| Trending scan as an input | **Shipped 2026-09-04** (PR #794, `da960158`), `availability: 'default'` — every workspace, current and future. Still `headless: 'forbidden'`, and its docblock now names *this epic* as the ticket that must lift it deliberately. See §6b. |
| Video with text over an existing clip (the 70/30) | **Does not exist anywhere in the codebase.** See §6a. |
| A per-automation run log a user can see | **Does not exist in practice.** The route exists, its filter never matches because the agent runner never stamps `runs.automation_id`, and nothing in the UI calls it. |
| Weekly performance review that feeds back into picking | **Does not exist.** |

**What exists and must be reused rather than rebuilt:**

- **Daily scheduling in the client's timezone.** `lib/automation/scheduler.ts` matches hour and minute against the automation's IANA timezone. The cron runs every minute with a 285-second budget and a sequential loop.
- **Durable park and resume**, if it were ever needed: `status='waiting'` plus an HMAC wait token, surviving restarts, with the compute slot released during the wait. Not used by this design, but it is the proof that durable waits work here.
- **Carousels, the strongest surface we have.** 1080×1350 fixed, 1 to 10 slides in practice (default 7), per-slide structured copy (`eyebrow`, `headline`, `highlightPhrase`, `body`, `sourceLine`), Seedream 5.0 Pro by default with a deterministic Satori fallback, and a QA gate that blocks a broken render from even being approved.
- **A rich brand record.** House Lens (voice, audience, topics, tone, perspective, goals), a structured editorial guideline (banned beats, red lines, minimum sources, tier-1 outlets, review triggers), `primary_beats`, visual identity, learned rules from past rejections, and the last 8 outputs with their rejection reasons. The interview must not re-ask any of it.
- **The publish gate stack**: approval gate, go-live gate, sources gate, claim check, carousel QA gate, and the compliance chokepoint for regulated workspaces. These stay exactly as they are.

**What already exists and must be reused rather than rebuilt:**

- **Daily scheduling in the client's own timezone.** `lib/automation/scheduler.ts` already matches hour *and* minute against an IANA timezone per automation, so "08:30 client-local" needs no new scheduling.
- **Publishing to Instagram as a capability.** `publish_content` lists `instagram` among its `operationKeys`. The work in U5 is authorising it from a recorded decision, not building a publisher.
- **`publish_exact_action` approval.** The approval mode already demands that an approval cover the *exact* action. The plan row's decision must therefore name the exact pieces and platforms, and the publish call must match them. This is a constraint to honour, and it is also most of U5's safety for free.
- **Article selection scored against the brand lens.** `lib/automation/article-selector.ts` and `orchestrator.ts` are the retired `executeAutomation` engine: semantic scoring of candidate articles against the House Lens, then angles, storyboard, generation. U2 should read this before writing a new selector; some of the picking already exists, aimed at a different target.
- **Owner-facing notifications.** `lib/automation/notify.ts` writes `automation_complete` / `automation_failed` rows surfaced by the dashboard notification bell. The morning card needs a notification of its own; the channel exists.
- **A durable row whose expiry is raced by the workflow.** `agent_task_questions` (migration `20260901_01`) is the shape to copy, with expiry meaning auto-approval instead of abandonment.
- **`social_connections`** is the precondition for publishing; a routine cannot go live for a workspace with no connected Instagram account.

## 6a. Three places where this plan reverses a decision the product already made

These are not obstacles to route around. Each is a choice someone made on purpose, with the reason written down, and each has to be reversed knowingly or the plan has to change.

### Collision 1 — "A human always approves" was decided and the alternative was deleted

D5 says silence at 11:00 publishes everything. But auto-approval is not merely absent; it was **removed** and a test now pins its absence:

> Product direction, confirmed 2026-08-08: A HUMAN ALWAYS APPROVES. There is no unattended approver, so there is nothing for a threshold to mean.
> — `src/lib/agent/__tests__/auto-approve-removed.test.ts`

The publish path enforces it: every live surface refuses anything whose `review_status` is not `approved` or `published`, and a human sets that value. The one unguarded route to `approved` is the agent calling `review_content` on its own output, which is *not* forbidden headless — which is to say, the hole the deletion was meant to close is still open, and D5 would drive a product feature straight through it.

The same principle appears again in the question-expiry decision: when nobody answers in 24 hours the turn **ends**, deliberately — "stop and flag, never guess on a client's behalf." D5 asks for the opposite behaviour on a two-and-a-half-hour clock.

**This is buildable.** It is a reversal of a three-week-old product decision, and it should be recorded as one, not slipped in as a timeout default.

### Collision 2 — nothing can publish to Instagram without a human browser session

There is exactly one real Instagram publisher, `/api/social/post`, and it delegates to Post for Me. Four independent things stand between an unattended run and it:

1. It calls `supabase.auth.getUser()` and is driven by a modal in the library UI. **There is no headless caller.**
2. The agent's own `publish_content` never reaches Post for Me at all. It writes `content_output_posts` rows, and that insert is **broken**: it sends `status: 'pending'`, which the CHECK constraint rejects, and omits the `NOT NULL` `publisher_id`. The same bug was already found and fixed on the content-feed route; the agent copy still has it.
3. The durable per-platform publisher throws by design: `publishPlatform` and `finalizePublish` are `stagedCapabilityOnly`.
4. `publish_content` is `availability: 'gated'` (off unless a human names it in `agent_config.enabledTools`, and no UI writes that) *and* `headless: 'forbidden'`, because "an LLM must not be one hallucinated tool call away from a client's real social account."

So U5 is not "authorise the existing publisher". It is **build the unattended publisher, fix a broken write, and open a gate that was deliberately shut.** It is the largest and most dangerous unit in this epic and should be sized accordingly.

### Collision 3 — the format that earns the reach cannot be made

D12 says prefer a short clip reel whenever usable footage exists, because reels reach roughly a hundred times a carousel on this account. The 70/30 is that format.

**There is no video compositing in this codebase.** No overlay of text or branding onto an existing clip, no split-screen layout, no ffmpeg on the platform (Vercel has none; the final stitch is handed to an external worker). The only `split` layout in the repo is a flag in a copyable command string for an external After Effects and Premiere pipeline that a human runs. An existing clip can only be fed to a generative model as a *reference*, which re-generates rather than overlays, and that path is not reachable from the agent.

What the agent *can* make unattended is a single generated clip of ten seconds or less. Anything longer stops at a storyboard and waits for a human.

So one of these has to give:

- **Ship carousels first and accept the reach ceiling**, with the video slot handed to a human as a brief. Honest, and it is what the playbook already specifies for produced video.
- **Build the 70/30 compositor** — a still with a headline over the top two-thirds, the clip playing in the bottom third, rendered server-side. This is a real piece of work and it is the single highest-leverage thing in the whole epic, because it is the only format that reaches anyone.
- **Buy it** from a rendering service.

This decision should be made before U4, not during it.

## 6b. What ENG-482 shipped on 2026-09-04, and what it hands this epic

The trending scan merged the day this plan was written. Three of its details change the work here, and one is a trap that would otherwise have been walked into.

**It reaches every workspace already.** `availability: 'default'`, so there is no rollout to do and no gate to open. That was a deliberate change from the gated state the plan first recorded.

**⚠ Never roll a tool out through `agent_config.enabledTools`.** That field **replaces** the default tool set rather than adding to it, so naming a tool for one workspace freezes that workspace on today's tools and it can never pick up tomorrow's. Fourteen workspaces were given such a list while the scan was being tested and all fourteen have been cleared. If a capability in this epic ever needs narrowing, change the tool's own `availability`, never write a per-workspace allow-list. This directly corrects what U5 previously said about opening the publish gate per workspace.

**Beat-steering is already built, and it is a large part of U2.** Omit the `subject` argument and the scan reads this workspace's own beat, resolved by `workspace-beat.ts` from the House Lens — `card_summary` first, then `topics_covered` and `target_audience`. The result carries `subject_source` (`workspace_beat` or `operator`) and `off_beat`. The morning run does not need to work out what a client's beat is; that question is answered.

**The scan is still `headless: 'forbidden'`, and lifting it is this epic's job.** Its docblock says so by name, and agrees with the architecture in §4: "ENG-529's architecture does NOT want a paused agent: the plan row is the contract, so a headless scan there would feed a row, not park a turn." The reason for the original ban was that a scan proposes work to a human and an unattended run has nobody to pick. That reason does not hold here, because the morning run does not pick either — it writes candidates into a row that a human answers at 09:00. Lifting the flag for this path is therefore justified, and it must be done as a deliberate, recorded change to the tool, not as a quiet exception.

**Platforms are x and reddit only.** LinkedIn was measured, found to return real URLs but to date late-2025 content as current, and was dropped by Andre. It stays in the enum, as do TikTok and Instagram, so that each returns an honest refusal with its reason rather than leaving the model to answer "can you check TikTok?" from memory.

**The leads panel is the precedent U3 should follow.** It is built in `ChatMessage.tsx` and its header states "leads, not verified stories" *always*, not only when a result looks thin. The morning card is a ranked list beside an approve button and has exactly the same problem; solve it the same way.

**The "a lead can never become a source" guarantee is real now, and it was not before.** The design rests on a scan result being *mechanically* unable to be cited: its hosts sit on the social-host list, which marks a host as less trusted rather than more. The review found `reddit.com` was missing from that list, so for Reddit the guarantee was simply false — a thread the scan surfaced could be re-fetched, verified and cited as fact. `reddit.com` and `linkedin.com` were added, blast radius measured on production first at 14 and 66 rows out of 95,342 cited sources, and a test now fails if a scannable platform is not also a social host. The morning card inherits this protection. **Anything this epic adds as a new lead source must be added to that list in the same change**, or the card quietly becomes a route for unverified material into published copy.

**It costs real money per call.** The scan is metered before the vendor call, roughly $0.02 to $0.04, and **an empty result is charged** because it ran a full search. That is a standing daily cost per routine and it belongs in the pricing question in §11.

## 7. The risk we are taking deliberately, and the one narrowing

D5 and D7 together mean: **the card appears only inside the product, and if nobody opens it by 11:00, everything publishes unattended.** The normal case for a busy or travelling client is therefore a full unattended publishing day. This was raised with Andre twice and confirmed.

Two facts make it worth stating plainly here. The product's own standing order for unattended runs says `Never publish`, written after a client produced nothing for nine hours while the agent reported a fault that had not happened. And in the ENG-525 backtest the agent caught a story A47 published thirty-five minutes after the source publication had been contradicted; a human had approved that one.

**The narrowing to build in:** anything the agent itself flagged with a risk on the card does not auto-publish on silence. It is held, and the client is told it was held. A risk flag is already part of the card's structure, so this costs nothing to honour. Everything unflagged publishes as decided.

**Three cheap protections that go with it:**

- A **pause switch** on the routine ("I'm away this week"), so silence and absence are different things.
- A **hard daily cap** on what silence can publish, so a runaway plan cannot post ten pieces.
- Every auto-approved piece is **recorded as auto-approved**, and the weekly review reports how many days went out unread. If that number is high, D5 is wrong and we will be able to see it.

## 8. Clips: what "any Instagram account" can and cannot mean

D15 says clips may come from any Instagram account, credited to the original author. Two different things hide in that sentence and only one is buildable:

- **Buildable:** a person, or the routine's own configuration, names an account or a post; we fetch that clip, credit the author on screen, and use it. This is how the team works today.
- **Not buildable now:** *discovering* what is trending on Instagram. The ENG-482 platform check measured Instagram and TikTok as unreadable without a paid data provider; X and Reddit work. So the routine's trend radar is X and Reddit, and Instagram is a source of footage from accounts we already point at.

There is also a permission question the plan should not paper over. "We have their permission" is true of the accounts A47 has arrangements with. It will not be true of every account a client's routine might pull from, and the playbook's hard limit is "never use a clip without a recorded licence or permission". The routine should therefore hold a **per-workspace list of accounts cleared for footage**, and treat anything outside it as a human decision.

## 8a. The objection this plan must answer: we already killed the story list

Anyone who knows this product will look at the card and say it is the curated story list we deleted three days ago. That objection has to be met head on, because the measurement behind it is the most load-bearing product fact we have (ENG-458, PR #749, five months on production):

| Route to a content output | Mar → Aug 2026 |
|---|---|
| Browsing a curated story list | 327 → **1 a month** |
| Describing what you want | 156 → **521 a month** |

`/dashboard/articles` was deleted on 2026-08-31 and ENG-440 and ENG-441 were cancelled the same day, because a new feed screen would have rebuilt the dead pattern in a new place.

**Why the morning card is a different thing, on the record so it can be checked:**

- **It arrives; it is not browsed.** The dead pattern was pull: a library of four thousand articles a month sitting there waiting to be shopped. The card is push, and the note on that measurement is explicit that push "has never been tested" and is "the one reopening condition" on those cancelled tickets. This plan is that test.
- **It is three items and a decision, not a catalogue and a search.** Nobody is asked to find a story. They are asked to agree or swap.
- **The default is action.** If the client does nothing, the day still happens. The library's default was that nothing happened, which is exactly how it decayed to one output a month.
- **The rejections are the point.** The dead list showed only candidates. The card shows what was passed over and why, which is a different product: an account of a decision rather than an invitation to make one.

**What would prove us wrong:** if U0 shows the team leaving the card unanswered and letting the 11:00 sweep publish, then the card is decoration and we have rebuilt the library with a timer on it. That is the specific result U0 exists to catch, and it is why U0 measures the answer rate before any code is written.

## 9. What this does to ENG-482 and ENG-483

- **ENG-482** (ask the agent what's trending, then pick a story) **shipped on 2026-09-04**, PR #794. It is the eyes of the morning run, it already reaches every workspace, and it already knows how to scan a workspace's own beat. What it does not yet do is run unattended; lifting that is U2's work. See §6b.
- **ENG-483** (scheduled trending scan) is **superseded by this work** and should become the first unit of it. Its stated goal was "a morning brief of what your beat is talking about", arriving "somewhere you will actually see it". That is the morning card with the deciding removed. Building both would mean two morning surfaces competing for the same attention. Its two hard rules carry over unchanged: nothing is written or published from a scan alone, and a scan that finds nothing says so rather than padding.
- **ENG-480** (guided automation questions) shipped on 2026-09-03 and is the model for the setup interview's *interaction*, not its content. The new flow asks longer, different questions and produces a routine rather than an instruction string.

## 10. The build, in units

Each unit is shippable and observable on its own. U0 comes first and may kill or reshape the rest.

| Unit | What | The trap |
|---|---|---|
| **U0** | **Run the playbook by hand for five mornings on A47's own account**, producing the card in a document and having the team answer it. No code. Measure: how often the team agrees with the picks, how long the card takes to answer, and how often it would have gone unanswered by 11:00. | The whole product rests on a client answering a card each morning. If A47's own team does not answer by 11:00, D5 is not a fallback, it is the main path, and the design changes. |
| **U1** | The **daily plan row** and its lifecycle: proposed → approved / swapped / auto-approved / held / cancelled. Deadline stored per routine. | The lifecycle must be readable from the row alone. A plan whose state is inferred from an agent task's status will be wrong the first time a run dies. |
| **U2** | The **morning run**: research the beat, apply the gates and preferences, write the plan row. Unattended, makes nothing, publishes nothing. Includes lifting `scan_trending`'s headless ban for this path, deliberately and on the record (§6b). | It must never call `ask_operator` — that ban is about a human who does not exist, and it still holds. `scan_trending`'s ban is different: it was set because a scan proposes work to a human, and here the proposal lands in a row rather than a park, which is the case its own docblock says this epic must make. Where the run cannot decide, it writes the doubt into the card as a risk note. |
| **U3** | The **morning card UI**: picks with reasons, rejections with reasons, backups, approve, swap. | The card is a standing daily surface, not a chat message. A card rendered only inside the chat panel repeats ENG-477's park-with-no-renderer, where a wait fired with nothing on screen to answer it. |
| **U4** | The **execution run**: make the approved pieces, in the formats the plan chose. Carousels only until the video decision in §6a is made. | Format follows the plan row, not the model's mood. A plan that said "clip reel" and produced a carousel is a silent failure of the whole premise. |
| **U4v** | **The video decision from §6a**, then either the 70/30 compositor or an explicit hand-off of the video slot to a human. Decide before U4 ships. | The reach of this whole product lives in this unit. Shipping carousels only is defensible; shipping them *while claiming* the reel preference of D12 is not. |
| **U5** | **The unattended Instagram publisher**: a headless path to Post for Me carrying the recorded decision, the `content_output_posts` write fixed, `publishPlatform` and `finalizePublish` implemented, and the tool's own `availability` widened. | Largest and most dangerous unit; see §6a collision 2. Four separate guards stand here and each was put there on purpose. **Do not open this per workspace through `agent_config.enabledTools`** — that field replaces the default tool set and freezes a workspace on today's tools (§6b). The existing gate stack (approval, go-live, sources, claim check, carousel QA, compliance) stays untouched — this unit changes *who* can approve, never *what* is checked. |
| **U6** | The **11:00 sweep**: auto-approve, honour the risk-flag narrowing, the pause switch, the daily cap, and the record that it was auto-approved. | This reverses "a human always approves" (§6a collision 1). Record the reversal on the ticket. An expiry that silently means "abandon" is the opposite of one that means "publish"; both patterns exist here, and the abandoning one is the *documented decision*. |
| **U7** | The **"set up my newsroom" interview** → a routine: beat, sources, off-limits, formats, cleared footage accounts, deadline, posting times. | Do not re-ask anything the brand record already holds — House Lens, editorial guideline, `primary_beats`, visual identity, learned rules. The interview that repeats the brand interview will not be finished by anyone. The off-limits settings should map onto the guideline's existing `banned_beats` and `red_lines`, not become a second list that can disagree with the first. |
| **U8** | The **weekly review**: what ran, what reached anyone, how many days were auto-approved unread; feeds next week's preferences. | Reporting a week in isolation is how the team already misleads itself. Report cumulatively. |

## 11. Open questions

1. **What does a client's routine cost to run?** A morning run that researches a beat, plus up to four pieces made and published, every day. Nobody has priced a day of this.
2. **What happens when the client disagrees with the picks two days running?** There is no "none of these" path in D8's approve-or-swap. The likely answer is that this is what the chat is for, but it should be decided.
3. **Who owns the account when it goes wrong?** If an auto-approved piece is wrong, the client's account published it. The support and correction path is undefined.
4. **Does the routine ever say "there is nothing worth posting today"?** The playbook's own rule is that a thin day is a real outcome. A routine that must fill three slots daily will eventually pad, which is the failure the ENG-483 ticket names.
5. **Stories and polls**: the June strategy asked for daily Stories and polls; the team does not appear to run them and the question is still unanswered.
6. **Where do the morning run's candidate stories come from?** Two sources exist and they are not the same product. The internal news database (~4,000 ingested articles a month, read today by `search_articles`) is already there and already scored against the lens by the retired engine. The client's own tier-1 sites fetched live is what the ENG-525 backtest actually used, and it is what produced a 9-of-12 match with the team's picks. Live fetching is more work per morning and is the honest reproduction of what the team does. This should be decided in U2 on evidence, not assumed.
7. **What does a routine cost per client per day**, and does the morning run's research cost anything when the day is thin? A run that researches a beat every morning for every client is a standing cost nobody has priced. One component is now known: the trending scan is metered before the vendor call at roughly $0.02 to $0.04, and **an empty result is charged too**, because it ran a full search. Two platforms scanned every morning for every client is a floor, before any research or generation.
8. **Concurrency at 08:30.** Compute slots are enforced per workspace, but many clients in one timezone will wake at the same minute. The scheduler runs on a cron sweep; whether ten routines in Dubai can all start at 08:30 is unverified.
