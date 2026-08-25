---
title: "A trailing-window alarm fires first on the days the fix it watches over already repaired — day-one firing is not the alarm being wrong"
date: "2026-08-19"
category: "conventions"
module: "src/app/api/cron/editorial-source-watchdog/route.ts, src/lib/ops/report-ops-alert.ts, src/lib/ops/linear-issues.ts"
problem_type: "convention"
component: "background_job"
severity: "high"
applies_when:
  - "shipping a health check whose window is longer than one run interval (7-day share, 30-day rate, rolling p95) right after the fix it exists to watch over deployed"
  - "a new alarm fires on its very first live run and the short-window number next to it looks perfectly healthy"
  - "deciding whether to mute, widen the threshold, or delete an arm of a multi-arm watchdog in its first week"
  - "an arm exists precisely to catch a low-volume regression that sits under the short window's volume floor every single day"
  - "an automated check files a real ticket that a human will triage without knowing when the underlying fix landed"
symptoms:
  - "The first live run of a brand-new watchdog fires an alarm, so the alarm itself becomes the suspect rather than the thing it measured"
  - "The trailing 7-day arm read 342/975 sourced (35%) while the trailing 24h window in the same response read 170/170 (100%) — both arithmetically correct off one read"
  - "The upstream fix deployed the day before, so the long window still spans the broken days it repaired and the regression it reports no longer exists"
  - "The obvious remedies — mute the alarm, raise the window's floor, delete the slow-burn arm — each permanently blind the exact low-volume case the arm was added for"
  - "The filed ticket carries no expiry, so a self-clearing alarm and a persistent one are indistinguishable to whoever triages it next week"
tags:
  - "watchdog"
  - "trailing-window"
  - "first-run-alarm"
  - "alarm-triage"
  - "self-clearing-alarm"
  - "editorial-sourcing"
  - "ops-alert"
  - "eng-298"
---

# A trailing-window alarm fires first on the days the fix it watches over already repaired

## Context

ENG-298 shipped in #616 (squash-merged as `4d7d05df`, reachable from `main`) and added a daily
watchdog cron over editorial sourcing: `src/app/api/cron/editorial-source-watchdog/route.ts`,
scheduled `0 7 * * *` in `vercel.json:96-97`.

The route does one read of `news` arrivals over the wider window and splits it in app code, then
evaluates four independent outcomes described in the header comment at `route.ts:13-24`: zero
ingest, daily share, 7-day slow burn, and could-not-measure. Three constants govern the arms:

- `MIN_ARRIVALS_FOR_SHARE = 5` — `route.ts:43`, "Minimum arrivals before a SHARE is meaningful."
- `SOURCED_SHARE_FLOOR = 0.8` — `route.ts:45`, "The share every window is held to."
- `MAX_ARRIVALS_SCANNED = 2_000` — `route.ts:47`, the bounded-read ceiling.

The 24h arms are an if / else-if chain (`route.ts:147`, `route.ts:158`). The slow-burn arm sits
**outside** that chain, at `route.ts:174`, under a comment that states why: "Evaluated INDEPENDENTLY
of the daily arms — a slow burn is exactly the regression whose every individual day sits under the
five-arrival floor." So the 7-day arm can fire on a day when the 24h window is perfect. That is not
an edge case; it is the arm's entire reason for existing.

**What happened on the first live run** against the production database:

```
window24h: { arrivals: 170, sourced: 170, share: 1 }      <- 100%
window7d:  { arrivals: 975, sourced: 342, share: 0.3508 } <- 35%
alarms: ["slow_burn"]
linear: { slow_burn: "filed:ENG-353" }
```

Both numbers were arithmetically correct, and both arms behaved exactly as the code at
`route.ts:158` and `route.ts:174` specifies. 170 arrivals at 100% clears the 0.8 floor, so no daily
alarm. 975 arrivals at 35% is over the five-arrival floor and under 0.8, so `slow_burn` fires and
files a ticket. The 975 also sits comfortably under the 2,000-row ceiling at `route.ts:47`, so the
read was not truncated — the denominator is the real one.

The reason the 7-day window looked catastrophic while the day looked perfect: the upstream
source-capture fix (ENG-299 — credited in the route's own header, `route.ts:4-6`) landed on
**2026-08-18**, one day before the watchdog's first run. The trailing 7-day window still spanned the
pre-fix days. The alarm was measuring, correctly, a regression that had already been repaired.

### The recovery was a ramp, not a step — and that is the part worth keeping

The obvious mental model is "six broken days plus one good day." The production arrivals say
otherwise. Grouping the same 7-day window by day:

| day | arrivals | sourced | share |
|---|---|---|---|
| 2026-08-12 | 123 | 0 | 0% |
| 2026-08-13 | 171 | 0 | 0% |
| 2026-08-14 | 157 | 0 | 0% |
| 2026-08-15 | 87 | 0 | 0% |
| 2026-08-16 | 73 | 23 | 32% |
| 2026-08-17 | 130 | 89 | 68% |
| 2026-08-18 | 172 | 171 | 99% |
| 2026-08-19 | 59 | 59 | 100% |

`23 + 89 + 171 + 59 = 342` — exactly the numerator the watchdog reported, which is the cheapest
possible confirmation that the arm's arithmetic is sound and the number is about the world rather
than about the code.

Four fully-broken days, then a three-day climb. A fix that is deployed on one date and *effective*
on a curve is the normal case, not the exception, and it matters here: it means the self-clear date
you derive from `fix_deploy + window_length` is an estimate whose error runs in both directions.
The early ramp days keep dragging the average until they age out, and the late ramp days pull it up
faster than a step model predicts.

One thing this window is **not** distorted by, though it looks like a candidate: an unrelated
Postgres OOM outage silenced the a47-trigger *story writer* for 20 hours inside this same window
(see the related doc below). Checked against the table above, editorial **arrivals** continued
throughout — 87 to 172 rows every day — so the outage never holed this metric's denominator. Worth
recording because the near-miss is instructive: a concurrent outage inside a trailing window
usually *does* distort it, and the only way to know is to look at the per-day breakdown rather than
reason about it. (session history surfaced the outage as a candidate distortion; the per-day query
is what ruled it out.)

## Guidance

**When a trailing-window health check fires on its first runs, compute the age of the fix before you
touch the threshold.** The check is only reporting a regression that no longer exists if
`fix_deploy_date + window_length` is still in the future. Do the subtraction first; it takes seconds
and it is the entire diagnosis.

Concretely, when you ship a health alarm whose window is longer than the age of the fix it watches:

1. **Read every window the check emits, not the one that fired.** The route returns both
   (`route.ts:187-193`: `window24h`, `window7d`, `alarms`). A short window at 100% next to a long
   window at 35% is the signature of a recent repair, not a live regression. A long window at 35%
   with a short window *also* under floor is a live regression. The pair is the diagnostic; either
   number alone is ambiguous.

2. **Group the window by day before you trust any story about it.** One query separates "the fix
   landed as a step" from "the fix landed as a ramp" from "an outage holed the denominator," and
   those three have different self-clear dates. The per-day table above took one query and
   invalidated two plausible narratives.

3. **Annotate the auto-filed ticket instead of silencing the arm.** Write into the ticket: both
   windows side by side, the date the alarm should self-clear, and the date after which continued
   firing is a genuine second regression. That converts a confusing alert into a dated, falsifiable
   prediction — and it survives the handoff to whoever sees the ticket next week without this
   context in their head.

4. **Derive the self-clear date, don't guess it — then treat it as an outside bound.** It is the
   first run whose window contains no pre-fix day: `fix_deploy_date + window_length`. Here:
   2026-08-18 + 7d ≈ **2026-08-25**. Because recovery was a ramp, the share crosses the floor
   earlier than that: on the table above it clears 80% once the window starts at 08-16, around
   **08-22**. Publish the conservative date and let it clear early; a date that slips the other way
   is the one that destroys trust in the annotation.

   **`fix_deploy_date` is an input, not a reading — pin it from more than one source and take the
   latest.** It is a single instant only when the fix, its deploy and the first row that shows the
   effect are the same event. Here they are not. ENG-299 ships from a *different* repository
   (`a47-trigger`), where merging to `main` is the deploy, there is no CI, and nothing about any of
   it is recorded in this repo — and that repo's own learning, written the next day, is that "a
   deployment can reach DEPLOYED without becoming the current worker." Three candidates disagree:
   the fix commit (`2026-08-18T19:56Z`), its merge (a47-trigger PR #6, `2026-08-18T20:05Z`), and the
   first day the per-day table above shows sources returning at all — **08-16, at 32%, two days
   before either**. This doc took the latest, which is the direction that fails safe: a later
   boundary can only push the self-clear date outward, never invent an earlier all-clear. Take it
   deliberately rather than by luck of which instant came to hand.

5. **Name the date after which it becomes a real signal, and name what should accompany it.** Here:
   from **2026-08-26**, continued firing means something new is unsourced. State the corroboration
   too — by then the daily arm (`editorial_sourced_share_24h`, `route.ts:59`) should be firing as
   well *if* the new regression is high-volume; if `slow_burn` fires alone past that date, the
   regression is sitting under the five-arrival floor every day, which is precisely the case
   `route.ts:174` exists to catch.

6. **Do not widen `SOURCED_SHARE_FLOOR` or raise `MIN_ARRIVALS_FOR_SHARE` to quiet week one.** A
   floor tuned to make the pre-fix backlog stop firing is a floor tuned to the broken world. When
   the window clears, that floor stays — permanently desensitised against the regression it was
   built for.

7. **If you must suppress, suppress with an expiry, never a threshold change.** A dated snooze on
   the specific dedupe key (`editorial_sourced_share_7d`, `route.ts:60`) fails safe when nobody
   remembers to undo it; a widened threshold fails silent.

The recurrence machinery makes annotation cheap here, which is why annotation is the right move
rather than a workaround. `reportOpsAlert` merges context on bump and reopen rather than replacing
it (`report-ops-alert.ts:80-83`), and returns a named outcome (`report-ops-alert.ts:36-44`). The
dedupe keys are static, not date-stamped, deliberately (`route.ts:49-62`) — so the same alert row
and the same Linear ticket are bumped daily while the condition persists, instead of minting a new
ticket each morning. One annotated ticket therefore stays in front of you every day until it
self-clears.

### The prior art this repo already had

Two precedents from the days immediately before, worth naming because neither is written down
anywhere else (session history):

- **ENG-299's verification script anchored its window to the deploy timestamp**, passed in as an
  argument, explicitly so that restarting the watcher lost nothing. Same instinct as this doc, one
  layer earlier: a measurement window that starts when the *observer* started is measuring the
  observer.
- **ENG-316's alert deliberately fired on the broken state, not the absent state**, after review
  caught that merely *viewing* a page reached the same loader and would have raised it. The fix was
  to narrow which call sites may alarm — not to change the arithmetic. Same family as this doc: the
  arithmetic was right and the reading was wrong, and both times the correct repair left the
  arithmetic alone.

## Why This Matters

The failure mode here is not a wrong number. Both numbers were right, and being right is what made
them confusing.

The failure mode is what a team does in week one with an alarm that looks broken. The cheap fixes
all point the same way: mute it, widen the floor, drop the arm, mark the ticket won't-fix. Any of
those permanently blinds the exact case the arm was built for — and for the slow-burn arm
specifically, nothing else can see that case. Per `route.ts:18-20`, a low-volume sourcing regression
"sits under the floor every day," so `day.arrivals >= MIN_ARRIVALS_FOR_SHARE` at `route.ts:158` is
never satisfied and no daily arm can ever fire on it. Delete the 7-day arm and that class of
regression has no detector at all.

The historical cost is already recorded in the route's own header (`route.ts:4-6`): the upstream
feed carried sources on 100% of March stories, lost them to a broken threshold gate, and "nothing
noticed for roughly four months." That is the price of not having this arm. Deleting it in week one
because its first run was noisy re-buys that price — and the deletion looks well-justified at the
time, because the alarm really was firing about a problem that really was already fixed.

There is a second-order cost too. An alarm that is muted in week one is muted by someone who
understood it. It stays muted for everyone after, and the mute carries no expiry and no reasoning.
The annotated-ticket approach costs about the same five minutes and leaves a dated prediction behind
instead of a silence.

This is one observed instance, well understood, on one alarm. It is not a general claim about
monitoring. It is the specific mechanic below, which recurs whenever the conditions in the next
section hold.

## When to Apply

The conditions that reproduce this:

- **Any trailing-window health metric shipped near in time to the fix it watches.** If the watchdog
  and the repair land within one window-length of each other, the watchdog's first runs are
  guaranteed to report the pre-fix world.
- **Any alarm whose window is longer than the age of the fix.** The general form: while
  `now < fix_deploy + window_length`, a long-window arm is reporting history, not the present. The
  7-day arm here had a one-day-old fix under it.
- **Any check that emits more than one window and fires on the longer one alone.** A `["slow_burn"]`
  result with a clean 24h window is the exact shape. If both arms fire, the regression is live and
  none of this applies.
- **Backfills and migrations, not just fixes.** A repair applied forward-only leaves old rows in the
  window; a backfill that rewrites history clears the window early and can mask a real regression in
  the other direction. Know which one you shipped before reading the number.
- **The first N runs of any newly deployed long-window check**, even with no related fix — the window
  necessarily includes days when nobody was watching, and those days were not selected for being
  healthy.

It does **not** apply once `now > fix_deploy + window_length`. Past that date the same firing is a
genuine new regression, and treating it as "still the old backlog" is the mirror-image mistake.

## Examples

### The two windows disagreeing

The route returns both windows on every run (`route.ts:187-193`), so the disagreement is visible in
the response body without any extra query:

```json
{
  "measured": true,
  "window24h": { "arrivals": 170, "sourced": 170, "share": 1 },
  "window7d":  { "arrivals": 975, "sourced": 342, "share": 0.3508 },
  "alarms": ["slow_burn"],
  "linear": { "slow_burn": "filed:ENG-353" }
}
```

Reading only `alarms` says "sourcing is broken." Reading only `window24h` says "sourcing is perfect."
Both are wrong readings of a correct output. The pair says: *sourcing is fixed, and the fix is
younger than the window.*

The arms that produced this, verbatim from the tree — note that the 24h arm's guard was evaluated and
declined (share 1.0 is not below the floor), while the 7-day arm is evaluated regardless of that
outcome because it is not part of the same chain:

```ts
} else if (day.arrivals >= MIN_ARRIVALS_FOR_SHARE && (day.share ?? 1) < SOURCED_SHARE_FLOOR) {
```
— `route.ts:158`

```ts
// Evaluated INDEPENDENTLY of the daily arms — a slow burn is exactly the regression whose every
// individual day sits under the five-arrival floor.
if (week.arrivals >= MIN_ARRIVALS_FOR_SHARE && (week.share ?? 1) < SOURCED_SHARE_FLOOR) {
```
— `route.ts:172-174`

The corresponding test, `AE11: four low-volume days, mostly unsourced, fire the 7-day slow-burn arm
alone` at `route.test.ts:155`, encodes the intended shape directly: eight arrivals spread over four
days, every day under the five-arrival floor, asserting `body.alarms` equals `['slow_burn']` with
`window24h.arrivals` of 2 and `window7d.arrivals` of 8. Its comment states the point — "Each day
sits UNDER the five-arrival floor, so no daily arm can ever see this." **That test is the executable
guard against this doc's main prevention rule**: delete the slow-burn arm to quiet week one and that
test goes red, which is the intended friction. The live event was the same shape from the opposite
cause: not a low-volume regression, but a high-volume repair that had not yet aged into the window.

### The annotation, as the handling

The shape that went onto the auto-filed ticket (ENG-353) instead of a threshold change — reproduced
here as a template rather than verbatim; the real comment is on the ticket:

```
Both numbers are correct. The alarm is not broken.

  Trailing 24h: 170 editorial arrivals, 170 sourced (100%)
  Trailing 7d:  975 editorial arrivals, 342 sourced (35%)

The upstream source-capture fix (ENG-299) landed 2026-08-18. This watchdog's
first run was 2026-08-19, so the 7-day window still spans the pre-fix days and
is correctly measuring a regression that no longer exists.

EXPECTED SELF-CLEAR: ~2026-08-25 (2026-08-18 + 7d) as an outside bound. Recovery
was a ramp, not a step (08-16 32%, 08-17 68%, 08-18 99%), so the share is likely
to cross the floor a few days earlier.

BECOMES A REAL SIGNAL: 2026-08-26. If `editorial_sourced_share_7d` is still
firing on or after that date, the pre-fix days have aged out and something new is
unsourced. Check whether `editorial_sourced_share_24h` is firing too:
  - both firing  -> a live, high-volume regression; start at the upstream gate.
  - 7d only      -> a low-volume regression sitting under MIN_ARRIVALS_FOR_SHARE
                    every single day. That is the case this arm exists for
                    (route.ts:172-174) and the daily arm structurally cannot see.

DO NOT raise SOURCED_SHARE_FLOOR or MIN_ARRIVALS_FOR_SHARE to quiet this. A floor
tuned to the pre-fix backlog stays tuned to it after the window clears.
```

Three properties make this the handling rather than a note-to-self: it is **dated** (two dates, both
derived, both falsifiable), it names **what corroborates** a genuine future firing (the daily arm),
and it lives on a ticket the recurrence machinery keeps bumping rather than duplicating — static
dedupe key at `route.ts:60`, context merged on bump at `report-ops-alert.ts:80-83`, and
`reconcileLinearTicket` returning `'left_open'` for a still-open ticket rather than filing a second
one (`route.ts:251-255`).

### The generalisation

For any trailing-window check, at the moment it first fires:

| Short window | Long window | Reading |
|---|---|---|
| healthy | firing, `now < fix + window` | correct alarm, aging out — annotate with dates |
| healthy | firing, `now > fix + window` | real regression, and low-volume (under the daily floor) |
| firing | firing | live regression, high-volume — the fix did not hold |
| healthy | healthy | nothing to do |

The first row is the counterintuitive one, and it is the only row where the correct action is to
write on the ticket and wait. It is also the row where "the alarm is noisy, widen it" is the most
tempting and the most expensive.

## Related

- [A liveness guard must read evidence that survives the transitions it is trying to detect](a-liveness-guard-must-read-evidence-that-survives-the-transitions-it-detects.md) — the parent rule for this watchdog's design, and cited in the route's own header. It governs *which evidence* a guard reads; this doc governs *when its window starts*. Its closest clause ("a fixed-age window alone cannot distinguish stranded from merely-next-in-line") treats window length as a discrimination problem inside one snapshot, and stops short of a window that straddles a deploy.
- [A coverage metric whose window straddles the measured feature's own ship date reports the denominator](a-coverage-metric-that-straddles-its-own-ship-date-measures-the-denominator.md) — the same root cause on the *rate* side: there a correct coverage number reports an empty column because its window predates the feature. Its step 2 is this doc's rule 4 done with three sources instead of one assumed instant, and it carries the migration form of the hazard — a hand-applied DDL puts the commit instant, the deployed config and the first capable row 26 minutes apart. The remedies differ because the artifacts differ: an alarm self-clears on a derivable date, so annotate and wait; a published rate is read as a standing fact, so re-derive it with a partitioned denominator.
- [Narrowing a comparator to quiet a false alarm deleted the detection](../logic-errors/narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md) — the precedent for the central prevention rule, and the closest doc in the store. There the alarm genuinely *was* partly false and narrowing it still cost the detection; here the alarm is not mis-specified at all, which is why this is a separate learning rather than an instance of that one. Its checklist item 1 transposes directly: name what still watches the low-volume regression if you widen the 7-day threshold. Nothing does.
- [Re-routed fallback rows are born stale](../logic-errors/fallback-reroute-born-stale-created-at-premature-recovery.md) — the same root cause from the other side: an age window whose start predates the state change that matters. There the clock had to move to a per-attempt stamp; here the window has to be read against the fix's deploy date.
- [A relative acceptance rule must pin the frame, not just the threshold](a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md) — the same slogan with a time interval as the frame. The annotation is the fix; the threshold is not.
- [A harness that mirrors production inherits the bug it measures](a-harness-that-mirrors-production-inherits-the-bug-it-measures.md) — report the delta, not the absolute. 24h=100% against 7d=35% is the readable pair; 35% alone is not.
- [A correct skip must record that it skipped](a-correct-skip-must-record-that-it-skipped.md) — the rule behind this watchdog's fourth arm. "We did not look" and "we looked and it is bad" need different responses, which is why a failed probe files its own `could_not_measure` alert and is never scored as healthy.
- [An advisory flag must be structurally prevented from becoming a gate](an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md) — the inverse drift. That doc guards against promoting an advisory signal into a gate; this one guards against demoting a correct alarm into silence.
- [An over-wide vector SELECT OOM'd Postgres and silenced the whole newsroom](../database-issues/over-wide-vector-select-oomed-postgres-and-silenced-the-whole-pipeline.md) — why the zero-ingest arm exists at all, and the direct measure of what muting this watchdog would cost: that outage ran 20 hours with every input-side metric healthy and no alarm on the output. It also sits inside this doc's 7-day window without distorting it (see Context).
- [Structural test guards that match the import, not the call](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md) — an explicit **non**-match, on that doc's own boundary statement: its thirteen mechanisms are a census of *test* vacuity, checks that fail to bind to what they name. This alarm binds completely and reports correctly. File it as neither a fourteenth mechanism nor an instance of the production-conditional family it names alongside them.
- ENG-298 · PR #616 (merged, `4d7d05df`) — the origin. Upstream fix: ENG-299. Auto-filed ticket: ENG-353. Follow-up: ENG-354 (the two-week refusal report, due 2026-09-02).
