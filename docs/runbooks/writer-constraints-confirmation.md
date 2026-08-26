# Writer-constraints confirmation — ops runbook (U15 · ENG-251 · R45)

**Who runs this:** any staff operator. Confirmations are HUMAN actions — the whole point of the
mechanism is that a person looked at four values before they bind anything. Never script them,
never write the `writer_*` columns directly, never confirm a workspace whose lens text you have
not read.

**Why this runbook exists:** PR #529 shipped the mechanism (seven `writer_*` columns on
`lens_versions`, the confirmation card, the version-pinned resolver) and production sat at
**0 of 126 lens versions confirmed**. With nothing confirmed, every client generates on
`HOUSE_DEFAULT_CONSTRAINTS` (20 words/sentence, 4 sentences/paragraph), the two `forbid*` rules
are inert by data, and the "derived from this lens" provenance heading has never rendered. The DoD
on ENG-251 is a number: **≥ 8 of the 10 live client workspaces confirmed**. At the time of writing
all Mission Control client workspaces are the team's own test/experimental accounts, so the team
can confirm without client involvement — the steps below are the same either way.

## What confirming actually changes

1. **The provenance heading.** The writer's constraints block switches from the house heading to
   the confirmed arm — `### STRUCTURED CONSTRAINTS (derived from this lens — these are hard
   limits)` — which is the only wording contrast the projection spike measured as significant, and
   which is only allowed to render when a person made it true
   (`src/lib/lens/writer-constraints.ts`).
2. **The limits become the client's.** Sentence/paragraph limits switch from house values to the
   confirmed ones, on the promoted version only, resolved by `resolveWriterConstraints`
   (`src/lib/clients/lens-writer-constraints.ts`).
3. **The `forbid*` rules get data to act on.** `writer_forbid_body_questions` /
   `writer_forbid_body_exclamations` become live at the writer text seam **once U14 (ENG-250)
   ships** its enforcement loop. Until a version is confirmed those two rules have nothing to
   enforce, whatever the enforcement code does.

Confirming does not gate **promotion, unlock or generation** (R3): none of them wait on it, and an
unconfirmed client generates on house defaults — a real answer, just not the client's.

> **Corrected 2026-08-21.** This section used to say confirming "**never gates anything**". That is
> no longer true, and had already stopped being true twice over:
>
> - **The structure checker.** A `complete` confirmation populates `articleRequirements`, which arms
>   a per-article validate → repair → re-validate arm. On 2026-08-17 that arm's terminal throws
>   destroyed three of one client's finished articles. ENG-326 (PR #596) removed the throws — every
>   path now records a status and saves the piece — but the arm is still switched on by confirming.
> - **The article word band** (§15 U9, extended by ENG-317 / PR #624). Confirming a min/max band
>   arms a length check whose violation deterministically mints a `violated` verdict
>   (`src/lib/content/guideline-check-pass.ts` returns `violated` on any length violation, before
>   the prose judge is consulted, and the muted-rule mechanism cannot suppress it).
>
> Be precise about the tense: the **block** on that verdict is not shipped — PR #586 is closed for
> replan — and the check itself runs on almost no output yet (ENG-371). So today a confirmed band
> **marks** the piece; it **holds** it once the block ships. The card states exactly this to the
> operator at the moment of confirming, and asks for a second, separate acknowledgment before
> arming a client's first band.

## The one rule: the pre-fill is a suggestion, not an answer

The card pre-fills its four values from `deriveConstraintsFromLens`, a regex extraction that is
**wrong on 24 of 45 realistic lens lines** — five of them printing a hard limit the client never
stated (the module's own header records the measurement:
`src/lib/clients/lens-writer-constraints.ts`, "What confirmed buys"). That is why extraction feeds
a person and never a prompt (R5, KD17). The card marks which fields the extraction actually
recovered — **those are the ones to check hardest**, because a recovered-looking number is exactly
the kind that came from a headline rule and would rewrite every sentence to eight words. Read the
lens text; do not rubber-stamp the boxes.

## Which version counts

The card is pinned to the **current** master version; the writer generates from the **Definitive**
(promoted) one, via `resolveApprovedLensVersion`. After a re-generate those are different rows, so
a confirmation recorded on the new draft is **not in force** until that draft is promoted — the
card says which situation you are in ("Not in force yet — …"); believe it. The roster resolves the
Definitive version too, so the two surfaces cannot disagree about one client. A lens edit creates
a new version, which **starts unconfirmed by design** (KTD5): after a re-generate + promotion,
come back and confirm again.

## Per-workspace steps

1. Open the client's **Brand Book**: `/w/<workspaceId>/brand` — from the Mission Control roster's
   book icon on a live row, or the `confirm` nudge on its constraints line, which lands on the
   card directly via the Rules chapter's `#writer-constraints` anchor.

   *A client still ONBOARDING has no Brand Book (the workspace layout bounces a locked workspace
   back). Their card is on the build board instead, under the rules row —
   `/mission-control/onboard/<workspaceId>#writer-constraints`, which is where their nudge points.*
2. In the **Rules** chapter, find the **Writing constraints** card and click **Review and confirm
   constraints**.
3. Check each pre-filled value **against the voice guide** (the Voice chapter above has the prose).
   Fields the card flags as read-out-of-the-lens get the hardest look; the rest are house defaults
   awaiting a real answer.
4. Adjust any value the lens actually states differently. The two numerics are banded; out-of-band
   values are refused server-side.
5. Click **Confirm constraints**.
6. Verify: the card shows `Confirmed by <you> on <date>, against v<N>`, and — when the confirmed
   version is the promoted one — "The writer is told these came from this publication's lens." If
   it instead says "Not in force yet", the confirmation landed on an unpromoted draft: promote it
   (deliberately) or confirm the promoted version.
7. Verify on the roster: the row now reads `Constraints confirmed <date>`.

> **ENG-421:** the onboarding **receipt** confirms these automatically as part of its one click, for
> a client going live for the first time — so a freshly onboarded workspace arrives already
> confirmed. This runbook is for the clients onboarded before that shipped, and for re-confirming
> after a voice edit (which rebuilds the rules and re-runs the suggestion against the new version).

## Finding the unconfirmed live workspaces

**The Mission Control roster is authoritative** — live rows read `Constraints confirmed <date>`,
`Constraints: house defaults`, or `Constraints: — (no promoted lens)` (that state **is** the
adoption measurement, KD18; there is no separate counter, on purpose). The SQL below is the batch
approximation of the SAME rule the roster runs — the same lens-row lookup, the same
`is_definitive` version selection, and a confirmed predicate that mirrors
`resolveWriterConstraints`'s refusal of partial rows (all five confirmation columns non-null, not
timestamp-only). Two things only the roster can show: an `unknown` row (a failed read, or a
workspace whose `lens_id` pointer disagrees with the lens-row rule — the roster raises an ops
alert for those), and any future change to the resolver's type checks. When they disagree, believe
the roster. Read-only, via the usual `SUPABASE_DB_URL` psql path — SELECT only:

```sql
-- Live client workspaces and the confirmation state of the version the writer uses.
-- The version that counts is the DEFINITIVE one (is_definitive), never the current draft —
-- the writer resolves through resolveApprovedLensVersion, which ignores currency.
-- LEFT JOINs so lens-less and unpromoted workspaces still appear (as no_promoted_lens):
-- nothing generates for those, so neither "confirmed" nor "house defaults" would be true.
select
  w.id                                  as workspace_id,
  w.name,
  lv.version_number                     as definitive_version,
  lv.writer_constraints_confirmed_at,
  lv.writer_constraints_confirmed_by_name,
  case
    when l.id is null or lv.id is null then 'no_promoted_lens'
    -- Mirrors resolveWriterConstraints: a confirmation is ALL FIVE columns, not a timestamp.
    -- A partial row resolves to house defaults for the writer, so it must here too.
    when lv.writer_constraints_confirmed_at is not null
     and lv.writer_max_sentence_words     is not null
     and lv.writer_max_paragraph_sentences is not null
     and lv.writer_forbid_body_questions  is not null
     and lv.writer_forbid_body_exclamations is not null then 'confirmed'
    else 'house_defaults'
  end as constraints_state
from client_workspaces w
left join lenses l
  on l.client_workspace_id = w.id
 and l.lens_type = 'master'
 and l.archived_at is null
left join lens_versions lv
  on lv.lens_id = l.id
 and lv.is_definitive = true
where w.archived_at is null
  and w.onboarding_status = 'onboarded'
order by constraints_state, w.name;
```

> **Scope note, added 2026-08-21.** This query still answers its own question correctly — "is this
> workspace's promoted version confirmed, yes or no" — and its five-column predicate is right: a
> partial row resolves to house defaults for the writer, so it must here too.
>
> What has gone stale is the **question**, in two ways:
>
> - It cannot distinguish `legacy` coverage from `complete`. That is the distinction the 2026-08-17
>   incident turned on: a legacy confirmation is non-null and **not** armed, because the five
>   migrated fields are NULL. Reading this query's `confirmed` as "armed" is exactly the mistake
>   that made the blast radius invisible. Add the migrated columns to tell them apart.
> - It cannot say which workspaces have a **word band** armed. Add `writer_article_min_words` /
>   `writer_article_max_words` when that is the question.
>
> Do **not** fold either group into the `confirmed` predicate above. The band is read as its own
> group on purpose, and `writer_target_article_words` is deliberately not a confirmation column at
> all (`COLUMNS_NOT_WRITTEN_BY_CONFIRMATION`) — writing it under the confirmation's attribution
> would make an unconfirmed lens read as confirmed.

`house_defaults` rows are the work queue for this runbook. `no_promoted_lens` rows need a master
lens generated and promoted first — that is lens onboarding, not this runbook — and confirming is
not even offered for them, because nothing generates from an unpromoted lens (`prepareRun`
refuses; it does not fall back).

## Tracking

Progress is tracked on **ENG-251** (DoD: ≥ 8/10 live workspaces confirmed). When the first
confirmed client generates a story, the writer prompt record carries the confirmed provenance
heading — that first production render is part of the plan's global DoD (the activation ledger
reads non-zero), so note it on the issue when it happens.
