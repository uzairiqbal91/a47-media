# The Agent Runtime Plan — In Plain English

*For Andre. No jargon. 2026-07-14.*

*This is a companion to two technical docs: the [plan](2026-07-13-001-feat-durable-agent-runtime-graft-plan.md) and the [pressure-test](2026-07-14-001-durable-agent-runtime-pressure-test.md). You don't need to read either.*

---

## What you asked for

You had a plan to rip out the AI agent's engine and replace it with a much better one borrowed from your other project (Agency OS). You asked me to attack that plan before you spent months building it — to find out if it was wrong.

I ran 89 AI agents at it from six different angles. They produced 40 criticisms. I then made *other* agents try to prove each criticism wrong. 23 died. 17 survived. Those 17 are what this is about.

---

## The one-sentence answer

**The plan is building the right thing for the wrong reason, in the wrong order.**

The new engine is genuinely worth building. But it is *not* what's standing between you and your first client. Something much smaller and much dumber is.

---

## The thing we found

Here's the story the old plan told itself:

> "We have ten client workspaces set up. Nine have finished brand voices. And yet **not one piece of content has ever been produced for a client.** Zero. Out of 1,773 pieces this system has made, none of them belong to a client. Clearly the machinery to connect a client to their content was never built. So let's build a proper AI engine that can do it."

That reasoning is wrong, and here is why.

**Think of your platform as a factory.**

The factory works. It has produced 1,497 finished pieces of content. The warehouse works. The client's shelf works. The quality-control desk works. The loading dock works. Every single part of the chain was built, is running, and is switched on.

**But when a box comes off the production line, nobody writes the client's name on it.**

So the box goes into the warehouse with no label. The client's shelf is checked — it's empty, because no box has their name on it. Quality control has nothing to inspect. The loading dock has nothing to load.

Everyone looks at the empty shelf and concludes: *"we never built the delivery system."*

You built the delivery system. **Nobody writes the name on the box.**

### Literally

There is one place in the code where the system decides what to record about a new piece of content. It records six things. There is a seventh thing it's *supposed* to record — which client this is for — and it just… doesn't. The client's name is sitting right there, in the same file, one line away. The function that receives it is fully built to accept it. It's simply never handed over.

That's it. That is the entire "zero out of 1,773."

I checked this myself rather than trust the agents, because everything else in this document depends on it being true. It's true.

### And here's the part that would have hurt

If you had built the new AI engine first — months of work — **the agent still would not have been able to see its own output.** The agent's tools look for content by client name. There is no client name. So the agent would produce a piece, and then be unable to find it, review it, or publish it.

The plan's own definition of success — *"one real client, all the way through to published"* — was **impossible to reach**, no matter how good the engine was. The plan would have run to completion and still failed its own test.

---

## What this changes

**Old plan:** Build the engine (months) → then wire up the clients → then ship client #1.

**New plan:** Fix the label (a day) → ship client #1 (about two weeks total) → then build the engine behind them.

You have signed clients waiting. You told me they bought **content**, not a chat interface. So they don't care how it gets made. That means we can serve them in roughly two weeks using machinery you have *already paid for and already built* — and then build the fancy engine with the clients already earning, on a diagnosis that's actually correct.

### The ~2 weeks, roughly

1. **Write the client's name on the box.** (~1 day) — the whole unlock. Client dashboards go from empty to populated for the first time ever.
2. **Switch on the compliance tracking at the same time** — must be the same day, not later, or regulated content gets stuck in a fail-safe and can't publish.
3. **Fix the bug where 8 of your 10 staff get an error page** the moment they try to use the agent chat. (This was in your plan already and it's a great catch — it's probably most of why "nobody uses the agent.")
4. **Fix the bug where the agent might be reading an unapproved draft** of a client's brand voice instead of the approved one. (Also already in your plan.)
5. **Switch on two screens that are already built and just not plugged in.** The approval queue is finished — it's sitting in the codebase, fully working, connected to nothing. Same for a step in the client onboarding flow. About a day each.
6. **Fix the thing that makes publishing for clients impossible** (see below).
7. **Decide who pays for the AI credits** when the agent spends money on a client's behalf.
8. **You + Claude Code do client #1's research by hand**, in an afternoon, and paste it in. Doing it manually once is how you learn what's actually worth automating.

---

## Four other things worth knowing

### 1. Publishing for a client is currently *impossible* — not broken, impossible

Your system lets one staff member connect **one LinkedIn account, ever**. Not one per client — one, full stop.

So serving two clients would require two staff logins, or disconnecting and reconnecting between every post.

Your plan listed publishing as "unproven — retest it early." That wouldn't have caught this. If you test it by posting to *your own* LinkedIn, **it works perfectly**. The failure only appears when you try to add a second client — which, in the old plan, would have been at the very end, after months of work.

It's about a week to fix. It needs to happen now, not later.

### 2. The new engine would have leaked every client's private conversation

The borrowed engine saves the AI's complete memory — every message, every brand strategy document it reads, every instruction — into a database table. By default, that table lands in the part of your database that is **publicly readable**.

Agency OS could get away with this: it's an internal tool locked to ten people on your own email domain. Your main platform is different — it hands out a public access key to 300+ paying Studio customers and to your marketing website.

Copied across as-is, on day one, **anyone with that public key could read every client's private brand strategy.**

It's a one-line fix — but only if you know to make it. Nobody did. That's what the pressure-test was for.

### 3. The agent could be tricked by a web page into publishing

The plan gives the AI two things at the same time:

- the ability to **read any web page on the internet**, and
- the ability to **publish to your clients' social accounts** and **spend real money**

And it simultaneously removes the two safety limits that currently exist (the agent can only take 15 steps, and only run for 5 minutes).

So: someone puts hidden instructions on a web page. Your agent reads that page while researching a client. It follows the instructions. It publishes something, or burns your credits.

Your settings screen has a toggle to turn tools off — but **the toggle isn't wired to anything.** It's decoration. There is currently no way to switch publishing off.

The plan doesn't mention this risk once. It's fixable — every money-spending or publishing action should require a human to click "approve" — but it has to be designed in, not bolted on.

### 4. Two of the plan's "free wins" aren't free

The plan says four problems solve themselves once the new engine lands. Two of them don't — they live in a completely different part of the code that the plan explicitly *keeps*. Someone would have ticked them off as "fixed" and they would have kept happening quietly on a schedule.

(One of them is a genuinely cheap separate fix — about a day.)

---

## The two decisions you asked me to make

**Where does the new engine run?**
A small always-on server on **Railway** (about $5/month), running from your existing codebase. **Do not** put it on the video-rendering machine you already have — that machine uses every ounce of its processor when it renders a video, which would starve the AI engine, which would make the system think it had crashed, which would make it **redo work you've already paid for.** It looks like the free option. It's the expensive one.

**The security rule in your CLAUDE.md that seemed to block the bug fix?**
It's wrong, and so was the fix your plan proposed. Both were arguing about which of two security "keys" to use — but I checked, and **both keys are the same key.** They're identical. The whole debate was about nothing.

The rule was written two months *before* the multi-staff system existed, so it couldn't possibly have accounted for it. And the original reasoning behind it has vanished — no commit, no document, no ticket. Nothing left but the rule itself.

The thing that *actually* matters isn't which key — it's **whose name goes on the work.** That needs fixing, and the plan didn't have it.

---

## What your plan got right — genuinely

I want to be clear that this was a good plan, because the critique above is long.

- **The bug where 8 of 10 staff can't use the chat is an excellent find.** It probably explains most of "nobody uses the agent."
- **The old engine really is a dead end, not a slow version of the right thing.** It doesn't just give up after 15 steps — it *marks the job as finished*. It lies. You don't tune that. You delete it.
- **Your best idea survived every single attack:** the approval-card system the new engine gives you *is* the missing screen your compliance system has always needed. Nobody found a flaw in that.
- **"Agency OS has a brain and no hands; we have hands and no brain."** Still the right read. Still the reason to borrow rather than build.

The engine gets built. It's just not the thing standing between you and revenue.

---

## The honest limit of the cheap path

The rival plan that produced all this conceded something on its own, unprompted, and it's worth repeating:

> **The wizard works today and the agent doesn't, because the wizard has a human as its scheduler.**

Every step of the wizard is a separate button click, so nothing ever runs long enough to time out. **You are the engine.** The moment you say *"research this brand, then make me a LinkedIn post, a carousel and a 30-second video, and tell me when it's done"* — and walk away — you need a real one.

So the wall is real. Your plan is right that it exists. It just isn't the wall between you and client #1. And manual operation dies at roughly **3–5 clients** with you running it alone — which is exactly when the engine needs to be ready.

**That's the actual race.** Not "build the engine before the client." It's **"ship the clients now, and have the engine ready before client #4."**

---

## What I'd do Monday

1. Write the client's name on the box. *(1 day. Watch a client dashboard fill up for the first time.)*
2. Fix the 404 that's locking 8 of your 10 staff out.
3. Plug in the approval queue that's already built.
4. Fix the one-LinkedIn-per-person problem.
5. Onboard client #1 by hand and publish something real.

**Then** build the engine — with the seven landmines in the pressure-test doc defused first.
