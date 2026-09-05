# Turning the anti-slop filter's editing on and off

*ENG-447. This is the runbook R4 promises: an operator can exclude one workspace in one action with
no deploy, and can turn the feature off platform-wide with one environment change plus a redeploy.*

## What the switch controls

When it is ON for a workspace, generated text for that workspace is **edited** before it is stored
for review: em dashes, emoji, Title Case headings, curly quotes and a lexicon of filler words are
swapped deterministically, and on article-length pieces the Enforcement loop is additionally licensed
to repair sixteen sentence-shaped tells it could not touch before.

When it is OFF, every seam resolves `SHIPPED_SLOP_CONFIG` and the behaviour is **byte for byte what
it was before ENG-447**: every pattern is recorded, nothing is changed, and the Enforcement loop's
licence is the four lens measuring rules it has had since 2026-08-08.

Both halves fail closed. Unset means off.

## A client says a piece no longer sounds like them

**Fastest, no deploy, effective from that workspace's next generation.** Add `slop_filter.disabled`
to the workspace's live editorial guideline payload:

```json
{ "slop_filter": { "disabled": true } }
```

This is the same declaration the filter has always honoured (R27), and it turns off **both** the
filter and the Enforcement loop for that workspace — one operator action, both halves. Nothing
already stored is touched; the piece they complained about keeps the text it shipped with.

**Then read the record to see what actually moved.** `runs.metadata.slop_filter_record['pipeline-text']`
carries `edits` (every span that changed, before and after), `unfiltered` (every tell left in and
why) and `refusals` (every rewrite a guard refused). `runs.metadata.constraint_enforcement['pipeline-text']`
carries the loop's side. That record is the only trace — nothing about the filter's edits appears on
the review surface (R19), deliberately.

**If one pattern is the problem rather than the whole filter**, declare that pattern as house style
instead of disabling everything:

```json
{ "slop_filter": { "declared_patterns": ["em-dash", "rule-of-three"] } }
```

A declared pattern is exempt for that workspace at every seam, in both the filter and the loop.
Declaring either emoji id declares both.

## Turn it off for everyone

One environment change plus a redeploy of the current build. No code change.

```bash
vercel env rm SLOP_FILTER_LIVE_ENABLED production --yes
vercel env rm SLOP_FILTER_LIVE_WORKSPACES production --yes
vercel redeploy <current-production-deployment-url>
```

Unsetting either variable is enough — the switch is a conjunction. Removing both leaves no ambiguity
about what state the platform is in.

**This does NOT turn off the Enforcement loop's original four rules**, which have edited client
articles since 2026-08-08 under their own switch and are not part of ENG-447. If you need those off
too, `CONSTRAINT_ENFORCEMENT_ENABLED` is the separate lever — but be clear that is a different,
older decision being reversed.

## Turn it on

```bash
printf '%s' 'true' | vercel env add SLOP_FILTER_LIVE_ENABLED production --yes
printf '%s' '*'    | vercel env add SLOP_FILTER_LIVE_WORKSPACES production --yes
# then redeploy production
```

`printf '%s'`, never `echo` — `echo` appends a newline and the resolver compares against the exact
string `true` after trimming, so a trailing newline is survivable but a stray one in the workspace
list is not.

**`*` is honoured only as the sole entry.** A list that mixes it with ids is refused loudly and the
filter records only — one stray token from an expanded shell glob must not promote a scoped
enablement to the whole fleet.

To scope it instead, list workspace ids:

```bash
printf '%s' '11111111-…,22222222-…' | vercel env add SLOP_FILTER_LIVE_WORKSPACES production --yes
```

A workspace not on the list is logged as a near-miss on every generation, so a typo'd id is
distinguishable from a deliberate exclusion.

## Confirm it took effect

An env change needs a **redeploy**, and the ordering trap is real: **a build that STARTED before you
added the variable does not have it.** Merging a PR and setting the env var in the same minute is
not enough — the merge's auto-deploy captures the environment as it was when the build began.

This happened on ENG-447's own flip. The variables were added ~40 seconds after the merge's build
started; the deployment went Ready, everything looked correct, and the first production run
afterwards still recorded `configName: 'shipped'`. The fix was `vercel redeploy <url>`, which rebuilds
with the current environment.

**Set the variables FIRST, then deploy.** If you have already deployed, redeploy:

```bash
vercel redeploy https://<the-current-production-deployment>.vercel.app
```

After the redeploy, the first generation for a live workspace should write `configName: 'live'`:

```sql
select r.id, r.created_at,
       r.metadata->'slop_filter_record'->'pipeline-text'->>'configName' as config,
       jsonb_array_length(coalesce(r.metadata->'slop_filter_record'->'pipeline-text'->'edits','[]'::jsonb)) as edits
from runs r
where r.metadata->'slop_filter_record'->'pipeline-text' is not null
order by r.created_at desc limit 5;
```

`shipped` after a redeploy means the switch did not take. Check both variables and that the redeploy
actually replaced the running deployment.

**Do not skip this check.** A green deployment and a correct `vercel env ls` are both compatible with
the switch being inert — that is exactly the state ENG-447's flip was in for an hour. The only
evidence that the switch is live is a run that recorded `live`.

## Watch it

Mission Control's **AI tells** tile, on the by-the-numbers strip at the bottom: tells per 1,000 words
in output stored for review over the trailing 7 days, split by output type, with the "left in, unsafe
to fix" count beside it rather than inside it.

**Expect a number in the low teens, not zero.** Measured on 12 real live-client articles before the
flip, the deterministic swaps remove about 7% of the tells they find; the rest depend on the
Enforcement loop, which converges on roughly 40% of pieces when annotating twenty rules rather than
four. See `docs/analysis/2026-08-30-slop-live-claim-check-remeasure.md`. A tile reading 10 is the
feature working as built; a tile reading 0 on a workspace that generates regularly is more likely a
switch that did not take than a triumph.

Preview deployments can be given the switch per branch, which is how to see the output before
production sees it:

```bash
printf '%s' 'true' | vercel env add SLOP_FILTER_LIVE_ENABLED preview <branch> --yes
```

Previews read the **staging** database, so nothing there touches client content.
