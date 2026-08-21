# The Daman opening-summary ask (ENG-371 U6, R7/R8)

*Prepared 2026-08-21. For the operator to bring to Daman Markets. Nothing has been changed.*

## The one-sentence version

Daman's own guideline says every article opens with a three-bullet summary and that no bullet may
run past 28 words — but the machine control for that rule is switched **off**, so nothing checks it.
We need Daman to say yes or no before we turn it on.

## What Daman's guideline actually promises

Two fields on their approved editorial guideline, both marked **confirmed by AM** — a person
accepted these words, they are not our inference:

> *§15, things we always do:* "Every article opens with a 3-bullet-point summary listing key bullet
> points in short sentences. Each bullet point should not exceed 28 words."

> *§15, things we never do:* "Any bullet point in the Article Intro should not exceed 28 words."

So the promise is specific and numeric: **three bullets, 28 words each, at the top of every piece.**

## What the machine is set to today

On Daman Markets (prod), lens version `e650cc65` (confirmed 2026-08-17 by pengu):

| Control | Value today | What it means |
| -- | -- | -- |
| opening summary enabled | **false** | nothing checks whether the summary is there or the right shape |
| bullet count | 3 | the number is already right — it just is not switched on |
| max words per bullet | 28 | same |
| max paragraph words | 48 | ON, and checked today |

The two numbers already match the prose exactly. The only thing missing is the switch.

## The consequence Daman has to hear before saying yes

**Their structure checker is already live.** On 2026-08-17, confirming Daman's writing constraints
armed a checker that had never run for them, and its automatic repair destroyed three finished
articles in thirteen minutes before we stopped it. That checker is still armed today — it currently
validates the 48-word paragraph rule and, when a piece misses it, makes one repair attempt on the
prose.

So the honest statement of the risk is **not** "turning this on arms a checker" — it is already
armed. It is:

> Switching the opening-summary control on **adds the summary shape to what that already-live
> checker validates and tries to repair.** A piece whose summary is missing or whose bullets run
> long will get one automatic rewrite attempt at that summary. Since 2026-08-17 that arm saves the
> original piece and flags it instead of throwing it away — but it does edit prose, and it is aimed
> by a paragraph index the repair prompt cannot always resolve (ENG-337, still open). More rules
> means more repair attempts.

That is the trade Daman is being asked to accept: a promise their own guideline makes gets checked,
at the cost of one more thing the repair arm may rewrite.

## What we are asking, in plain English

> Your editorial guideline says every article should open with three summary bullets, none longer
> than 28 words. Right now our system writes that instruction into the brief, but nothing checks the
> finished piece against it — so if a summary is missing or a bullet runs to 40 words, nobody is
> told.
>
> We can switch that check on. The numbers are already set to yours: three bullets, 28 words each.
>
> One thing to know before you say yes. Your paragraph-length rule is already checked automatically,
> and when a piece misses it the system makes one attempt to rewrite the offending paragraph.
> Switching on the summary check means the same automatic rewrite can now be triggered by the
> summary as well. It never deletes or refuses a piece — it saves it and flags it for a human when
> it cannot fix it — but it does edit prose.
>
> Do you want the summary check on?

## How a yes is entered — and how it must not be

- **Yes** → the operator opens Daman's writer-constraints confirmation card and re-confirms with the
  opening-summary control enabled. That posts to
  `POST /api/clients/{workspaceId}/master-lens/{lensId}/writer-constraints`, which is the only
  sanctioned path: it records who confirmed, when, and against which lens version.
- **No, or no answer** → nothing changes. The control stays `false` and no summary rule is counted
  or flagged (AE5).
- **Never** a direct data edit. A value written straight to `lens_versions` carries no record of who
  agreed to it, and the next argument about a rewritten article would start by asking whether the
  client ever agreed at all.

Note for the operator: the card's own arming warning (`confirmingWouldArmRequirements`) will **not**
appear for Daman, because it only fires for a workspace that has not yet confirmed the newer control
set — and Daman confirmed it on 2026-08-17. The consequence above therefore has to be said out loud;
the UI will not say it for you.

## Status

- [ ] Ask delivered to Daman
- [ ] Answer received
- [ ] If yes: re-confirmed through the writer-constraints card

Until the middle box is ticked, no control value changes. This document is the whole of the work
until then.
