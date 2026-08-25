# Day-one watch: the §15 guideline publish block

*Last updated: 2026-08-21*

The §15 guideline check has been running **detect-only** since 2026-08-17. It reads every finished
article against the client's own standing editorial rules, writes down a verdict, and blocks
nothing. Turning that verdict into a publish refusal is one merge.

This is what somebody does for the **first week after that merge**. Read it before the merge, not
after — step 0 has to happen while there is still time to change your mind.

> **Status: not yet live.** Nothing below is running. The go/no-go decision is on ENG-313 and the
> block PR (#586, rebased) is unmerged. This page is written so a "go" has somewhere to land.

---

## Who is on call

| Role | Person | What only they can do |
|---|---|---|
| **Day-one clearer** | **Andre Teow** (`andreteow01@gmail.com`) | Waving a wrongly-blocked piece through. Requires `is_staff`; a client cannot clear their own block, by design. |
| Backup clearer | *unassigned — fill this in before the merge* | Same. A single named clearer is a single point of failure for every client's publishing. |

If the clearer is unavailable, a wrongly-blocked piece **cannot be published at all**. That is the
cost of the staff-only rule, and it is the reason the backup slot is not optional.

---

## Step 0 — before the merge deploys

1. **Inventory the pieces already carrying a refusing verdict.** They have never met a block; on
   deploy day they meet one for the first time.
   ```bash
   npx tsx scripts/eng313-violated-verdicts.ts --unpublished
   ```
   Section 5 lists them per workspace. For each: tell the owner, or clear it in advance. Discovering
   them after the deploy means a client meets a refusal before anyone told them the rule existed.
2. **Check the grandfather boundary.** `GUIDELINE_VERDICT_MIGRATION_TS` on Vercel production must
   equal the pinned ship instant `2026-08-17T07:38:11.886Z`
   (`GUIDELINE_GATE_SHIP_BOUNDARY_TS` in `src/lib/content/guideline-verdict.ts`). A value **earlier**
   than the pin pulls extra rows into refusal scope; a value **later** grandfathers rows that were
   really judged. As of 2026-08-21 the deployed value is `2026-08-17T07:14:00Z` — 24 minutes early,
   and **the merge holds until it is corrected**.
3. **Confirm the lever covers everyone.** `GUIDELINE_ENFORCEMENT_ENABLED` and
   `GUIDELINE_ENFORCEMENT_WORKSPACES` should both be **absent** from production. Both halves default
   permissive, so absent means the block is live for every workspace — which is what was decided. A
   present-but-narrow list is a silent partial rollout.

---

## The daily procedure

Once a day for the first week. Ten minutes.

1. **Open the compliance report as staff:** `GET /api/compliance/guideline-report?days=7`.
   (Staff only — it reports across every client at once.)

2. **Read judge liveness FIRST, before any rate.** For each workspace look at `judgeFailedShare`
   and at how many pieces were measured at all.

   > **Near-zero judge activity is an outage, not calm.** A total judge outage drives the block rate
   > to **zero** — every piece resolves `judge_failed`, nothing is blocked, and "0% blocked" is
   > exactly what a perfectly-behaved fleet also reports. If `measured` collapses toward zero on a
   > day the fleet was clearly producing articles, treat it as a broken instrument and escalate.
   > Do not report it as a good day.

3. **Then read the block rate**, per workspace, over `compliant + violated` only. A workspace with
   `blockRate: null` measured nothing — that is not 0%, and it is not a pass.

4. **Split what you see into two arms** before reacting:
   ```bash
   npx tsx scripts/eng313-violated-verdicts.ts --since=<the day you are reading>
   ```
   - a card naming a **rule and a reason** is the judge refusing;
   - a card labelled **length-band** is the ENG-317 word band refusing on word count alone, with
     the judge uninvolved. The script re-derives the count and the cap from the run's own lens
     version; the row itself does not store them.

   These need opposite responses. A judge problem is a calibration problem. A word-band problem is
   a conversation about the client's configured length, and no amount of judge tuning touches it.

5. **Write down what you did.** Every clearance records a disposition (below); those are the only
   evidence that ever distinguishes "the judge is over-firing" from "the writer really is
   violating".

### What "bad" looks like

| Signal | Reading | Action |
|---|---|---|
| A production workspace's block rate crosses **1-in-3** | over ENG-313's bar | screen its refusals the same day; if they are wrong, pull the lever |
| `judgeFailedShare` at or above **2%** | the judge is failing, not deciding | escalate; `judge_failed` **publishes**, so this is a measurement outage, not a block spike |
| `measured` collapses while articles are still being produced | instrument outage | escalate immediately — the block rate is meaningless |
| Refusals with code `guideline_unjudged` on a **production** workspace | a piece nobody judged is being refused, and **nobody can clear it** | escalate immediately; see the hazard below |
| Two or more clearances marked `judge_was_wrong` in a day | the judge is over-firing on real client work | pull the lever, then recalibrate |

> **⚠ These thresholds now measure a different population, 2026-08-22 (ENG-384, #648).** A violation
> whose quoted evidence is absent from the judged body no longer reaches a block at all — it is moved
> to `guideline_check.final.ungroundedViolations`, excluded from the outcome, and never repaired. Two
> production rows were of exactly that kind. So a block rate measured after #648 is not comparable to
> one measured before it, and both triggers above were set against the earlier, inflated population.
>
> **The gap this runbook should close:** `ungroundedViolations` is the *direct* measure of the judge
> over-firing — the thing the `judge_was_wrong` trigger is trying to infer from operator clearances,
> available without waiting for an operator to notice. It currently has **no reader anywhere** (only
> its declaration and its write, both in `src/lib/content/red-line-check.ts`). When a surface or a
> report exposes it, add a step here that reads it directly, and re-derive both thresholds against
> the post-#648 population rather than carrying these numbers forward.

---

## The off-switch

**One lever, two variables, both in the Vercel dashboard** (project `a47-newsroom-platform-andre`,
team `a47-media`):

- `GUIDELINE_ENFORCEMENT_ENABLED` → set to `false` to stop the whole chain.
- `GUIDELINE_ENFORCEMENT_WORKSPACES` → a comma-separated workspace-id list to narrow it. `*` alone
  means everyone. **Never mix `*` with explicit ids** — the code refuses to narrow on that and
  enforces everywhere instead.

Change them in the **dashboard, not the CLI**. The CLI writes shared production values it cannot
read back, and `echo` appends a newline that is invisible in every UI.

> ### It is a redeploy, not a switch
>
> On Vercel an environment change takes effect **on the next deployment**. Flipping the variable
> changes nothing until you redeploy. Budget for that: **detection to mitigation is 15 minutes** —
> about 2 minutes to change the value and about 8–12 for a production build and promotion. If you
> need faster than that, there is no faster path; plan the escalation around 15 minutes.

### Three things the lever also does — read before pulling it

1. **It stops the judge, not just the block.** The same flag gates the judge, the repair and the
   refusal. Turning it off does not "go back to detect-only" — it goes back to *nothing recorded*.
   **A rollback stops the measurement too**, so the week's data ends the moment you pull it.

2. **Pieces generated while the flag is off get no verdict — and come back refused.** This is the
   hazard, stated plainly: with the flag off, articles are written and stored with a NULL verdict.
   Turn the flag back on and the gate sees a piece created *after* the grandfather boundary carrying
   no verdict, and refuses it as **`guideline_unjudged`**. **Staff cannot clear that code** — the
   clearance dialog only offers itself for `guideline_violation`. Recovery is either regenerating
   the piece so it gets judged, or moving `GUIDELINE_VERDICT_MIGRATION_TS` forward past the outage
   window so those rows are grandfathered. Neither is instant; both are better than discovering it
   on a client's deadline.

3. **Three of the four refusal codes have no clearance path at all.**

   | Code | What it means | Can staff clear it? |
   |---|---|---|
   | `guideline_violation` | a live `violated` verdict, hash matching | **Yes** |
   | `guideline_violation_stale` | violated, then the text was edited | No — re-run the piece |
   | `guideline_verdict_stale` | a pass whose text has since changed | No — re-run the piece |
   | `guideline_unjudged` | never judged, created after the boundary | No — regenerate, or move the boundary |

---

## Escalation: clearing one piece

When a block is wrong and the piece has to go out:

1. The **staff clearer** opens the piece and publishes. The refusal comes back with a clearance
   dialog attached (only for `guideline_violation` — see the table above).
2. The dialog asks for one of three dispositions. **Pick the true one; the report counts them and
   they are the only evidence that ever settles the calibration argument:**
   - *The check was right — I am publishing anyway* (`judge_was_right`)
   - *The check was wrong — the piece does not break this rule* (`judge_was_wrong`)
   - *The rule itself is wrong or out of date* (`rule_is_wrong`)
3. The clearance is bound to that exact body. Edit the piece afterwards and the clearance stops
   applying — that is deliberate, not a bug.

`rule_is_wrong` twice on the same rule is a signal to go back to the client and renegotiate the
rule, not to keep clearing pieces.

---

## Known support gap — fix this early

The blocked-piece explanation panel (ENG-370) tells the operator they can *"approve it as OK"*.
**That wording is wrong once the block is live.** Approving a piece clears the editorial review
decision; it does **not** clear the §15 refusal. Only the staff clearance path above does.

Until the copy is fixed, expect an operator to approve a blocked piece, see it still refuse, and
report it as a bug. It is not one.

- Fast-follow ticket: *filed at "go" — link it here.*
- The copy lives in `buildAttentionLines`, `src/components/workspace/ContentDetailPanel.tsx`.

---

## What this watch cannot catch

Say it out loud rather than assuming a clean report means a clean fleet.

| Cannot catch | Why | Where it would show up |
|---|---|---|
| A refused check that looks identical to a clean one (**ENG-372**) | a NULL verdict means both "never asked" and "asked and got nothing back"; the column cannot tell them apart | nowhere today — it is why coverage is an upper bound |
| A run that died **before** the piece was saved (**ENG-373**) | no `content_outputs` row is written at all, so no stored-row metric can see it | run-level failure logs, not this report |
| Pieces the check never enters by design | carousels, graphics, audio and video carry no article body; the gate skips them | intended — but see the row below |
| **A piece the gate scopes in that the check scoped out** | the gate asks "is there an article body?", the check asks "was this an article request?" — the first is broader | as a `guideline_unjudged` refusal. 9 such rows existed on 2026-08-21, all in test workspaces |
| Whether a rule is *worth* enforcing | no count settles it | only the `rule_is_wrong` disposition, from a human |
| A rule muting itself | `GUIDELINE_RULE_MUTE_THRESHOLD` is deliberately unset, so nothing mutes | not applicable until week three sets it |

---

## Related

- [ENG-313 decision memo](https://linear.app/a47/issue/ENG-313) — the go/no-go and the evidence.
- `scripts/eng313-guideline-report-pull.ts` — the full per-workspace table, both windows, read-only.
- `scripts/eng313-violated-verdicts.ts` — one card per refusing verdict, read-only.
- `docs/plans/2026-08-17-1000-feat-section-15-compliance-enforcement-plan.md` — the enforcement build.
- [Preview smoke test](preview-smoke-test.md) — how to exercise a change before it reaches clients.
