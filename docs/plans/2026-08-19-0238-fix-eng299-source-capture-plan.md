---
title: Restore News Story Sourcing - Plan
type: fix
date: 2026-08-19
topic: eng299-source-capture
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Restore News Story Sourcing - Plan

**Target repo:** `a47-trigger` (sibling checkout of this workspace). File paths in the Planning Contract and Implementation Units are relative to that repo unless prefixed with another repo name. This plan changes no code in the Workbench repo.

## Goal Capsule

- **Objective:** Every new A47 News story carries verifiable source links again, at a known and affordable cost — and the three open mysteries around how sourcing was lost are answered or explicitly dead-ended.
- **Means:** Extract the deep-research routing into one shared module with a fallback safety net (KTD1, KTD5), price deep research from real measured runs (KTD4), and flip the threshold only when the price rule passes (R5, R6).
- **Authority:** Andre. No sign-off gate; Haris receives an after-the-fact summary on ENG-299. The Workbench-side publish gate (ENG-298) is not active scope.
- **Stop conditions:** U1 shows the deep path is still broken after the 2026-08-05 repair → stop and re-scope to repairing it before any pricing. Measured full-coverage cost exceeds ~$500/month → stop after the recorded decision (R6); no threshold change ships.
- **Tail:** Changes deploy from `a47-trigger` via `npm run deploy` (Trigger.dev; no CI exists there). Final verification is production SQL checks plus the ENG-299 summary.

---

## Product Contract

Product Contract preservation: restructured and extended per the confirmed plan synthesis — R7 moved from the price-gated group into an unconditional safety-net group, R11 added (zero-source deep runs flagged; user-approved), R8 tightened to require non-empty sources. R-IDs otherwise unchanged.

### Summary

Measure what deep research really costs per story and per month, then decide by a pre-agreed rule: at or under ~$500/month for roughly full coverage, ship the threshold change in this same piece of work so nearly every story is researched and sourced again; over the line, stop at a recorded decision and hand any fallback to its own follow-up. The safety net — no story is ever silently dropped by a failed research call — ships regardless of the price verdict, as one shared routing module imported by both scheduled jobs.

### Problem Frame

A47 News stories carried source links on 100% of stories in March 2026 and 0% since July. Sourcing was attached only to the expensive deep-research branch, which fires when a story cluster holds 7 or more articles. Clusters collapsed — qualifying clusters fell from 1,587/month in April to 6/month in August — so the branch stopped firing, and with it all source capture.

Separately, the deep branch itself died during the summer: its Grok model was deprecated by the provider, every call failed silently, and the pipeline was only re-pointed at a live model on 2026-08-05. Whether that repair restored links has not been verified. When the deep branch fails, the pipeline writes nothing at all for that cluster — the biggest news stories of the outage window simply never became articles.

ENG-299's own framing is that the threshold is a cost dial, not a defect — and the one input nobody has produced is the price of turning the dial. Full mechanism and data: `docs/analysis/2026-08-16-a47news-workbench-source-provenance.md` (this repo).

---

### Key Decisions

- **Price before deciding.** (session-settled: user-directed — chosen over building the cheap source-field fallback or flipping the threshold immediately: the cost is the only unanswered input.) Governs R2, R3.
- **A pre-agreed decision line: ~$500/month for roughly full coverage.** (session-settled: user-directed — chosen over "show me the number first": agreeing the line up front lets the work run start-to-finish without a check-in.) Governs R5, R6.
- **No sign-off gate.** (session-settled: user-directed — chosen over looping Haris in before shipping: speed; Haris gets a summary on the ticket afterwards.) Governs R4, R5.
- **All three investigations ride along.** (session-settled: user-directed — chosen over laser focus on price-and-decide.) Governs R1, R9, R10.
- **The safety net ships unconditionally.** (session-settled: user-approved — proposed after verification showed a failed deep-research call silently drops the whole story, and confirmed at plan synthesis to ship regardless of the price verdict.) Governs R7, R11.

---

### Requirements

**Verify first**

- R1. Before any pricing or build: verify whether the 2026-08-05 model repair restored the deep-research path — do qualifying runs since that date actually record source links? If not, restoring the deep path becomes the first order of business and the price question waits on it.

**Price and decide**

- R2. Produce a measured price for deep research: per-story cost and projected monthly cost at current volume (~4,200 stories/month), across at least two threshold scenarios, based on observed usage from real runs rather than list-price guesswork.
- R3. The price reflects the pipeline as it runs today — the current model and current live-search settings, not the deprecated setup.
- R4. Record the outcome on ENG-299 either way — the measured price, the rule applied, and the chosen path — as the after-the-fact summary for Haris.

**The safety net (ships regardless of the price verdict)**

- R7. A deep-research failure must not silently drop a story: the story is still written via the lightweight path and the fallback is visibly flagged in the stored record.
- R11. A deep-research run that completes but yields zero source links is flagged as degraded in the stored record — it must not count as a sourced story.

**The conditional build**

- R5. When the measured projection for roughly full coverage is at or under ~$500/month, ship the threshold change in this same piece of work, with no further check-in.
- R6. When the projection is over the line, stop after R4's recorded decision; the write-up may recommend a partial threshold or the cheap-path source field, but building either becomes its own follow-up job.
- R8. Prove it worked: after any deploy, newly written stories carry non-empty source links — checked against real production data, not merely "the deep path ran".

**Investigations**

- R9. Explain the cluster collapse (qualifying clusters 1,587/month → 6/month; biggest story 188 articles → 12) and record findings; any fix it implies becomes a follow-up ticket. Carry the verified dead end: the feed list is unchanged since 2026-05-13, so the cause lies elsewhere.
- R10. Explain March's 100% sourcing — all 2,560 stories carried links when only 292 clusters qualified, so sourcing once worked another way. History predates `a47-trigger` (first commit 2026-05-07); look in `a47news-nextjs`. A documented dead end is an acceptable outcome.

---

### Key Flows

- F1. Story creation after the change
  - **Trigger:** A story cluster (3+ articles — smaller clusters never become stories) comes out of the clustering stage, in either scheduled job.
  - **Steps:** Cluster meets the threshold → deep research runs → dossier includes source links → story written with sources and provenance `deep`. Deep research fails → lightweight dossier is produced instead, provenance marks the fallback, a tagged warning is logged, and the story is still written. Deep research succeeds but yields zero links → story written, provenance marks it degraded.
  - **Outcome:** Every eligible cluster becomes a story; sourced in the normal case, flagged in every degraded case.
  - **Covers:** R5, R7, R11.

```mermaid
flowchart TB
  A[Story cluster, 3+ articles] --> B{Meets threshold?}
  B -->|yes| C[Deep research agent]
  B -->|no| D[Lightweight dossier]
  C -->|success with links| E[Story WITH sources, provenance: deep]
  C -->|success, zero links| F[Story written, provenance: degraded]
  C -->|failure| G[Lightweight fallback + provenance flag + warning]
  D --> H[Story without sources]
  G --> H
```

---

### Acceptance Examples

- AE1. **Covers R5.** Given the measured projection says full coverage costs about $180/month, then the threshold change ships in this same piece of work with no further check-in, and ENG-299 carries the price and summary.
- AE2. **Covers R6.** Given full coverage projects to about $1,900/month, then no threshold change ships; ENG-299 records the price, the rule, and a recommendation, and any fallback build becomes a follow-up ticket.
- AE3. **Covers R7.** Given deep research errors on a qualifying cluster, then the story is still written from the lightweight path and its stored record shows the fallback provenance — the story does not vanish.
- AE4. **Covers R1.** Given stories written by the deep path since 2026-08-05 show zero source links, then the repair-first branch fires: the deep path is fixed before any pricing work.
- AE5. **Covers R11.** Given deep research returns a parseable dossier whose URL scan finds nothing beyond the link the pipeline supplied as input, then the story is written with degraded provenance and is excluded from R8's "sourced" count.

---

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns the feed-side sourcing decision, the safety net, and (conditionally) the threshold change in `a47-trigger`. The surrounding tickets are the current understanding, not a committed roadmap:

- Enables ENG-298 (Workbench publish protections for unsourced editorial rows) — blocked by this ticket; proceeds separately once the sourcing decision lands.
- Shares the dossier pipeline with ENG-304 (thin rendered articles) — already fixed in `a47-trigger` on 2026-08-18 (commit `10b08b62`); no dependency remains.
- Can proceed independently of ENG-305 (`feed_articles` ingest that has never stored a row) — a parallel, Workbench-side sourcing avenue; still to decide who diagnoses it.

---

### Scope Boundaries

- ENG-298 stays its own ticket; this plan touches nothing in the Workbench codebase — "visible flag" means queryable in the database plus a tagged log line, not a UI surface.
- No backfill: stories already stored without sources stay as they are.
- `source_map` — claim-by-claim source attribution, stored 0 times in 27,103 dossiers — stays parked.
- Fixes implied by the two investigations (R9, R10) are findings and follow-up tickets, never build items here.

#### Deferred to Follow-Up Work

- `src/intel/embeddings/mergeExistingStoryClusters.js` silently drops the `regenerateStoryFromCluster` parameter `fetchNews.js` passes it, so merged clusters on the fetch path never refresh their dossiers. Pre-existing; undermines source freshness on merges but not new-story sourcing. File as its own ticket.
- "Brief"-format stories deliberately map to null `explainer`/`context`/`signal` columns (documented in `src/intel/a47news/formatting/storyMarkdownFormats.js`, ENG-345). Fallback stories are Briefs and inherit this; changing it is out of scope.
- The dead verification module (`src/intel/a47news/verification/`, incl. the unused `validateMasterDossier` min-3-sources check) could later be wired in as a real source-quality gate; not this plan.

---

### Dependencies / Assumptions

- Both live entry points must change together: `src/trigger/a47news/fetchNews.js` (daily fetch job) and `src/trigger/a47news/updateNews.js` (`a47-update-news-job`, cron every 4 hours). The threshold literal exists three times: `fetchNews.js:1448`, `updateNews.js:1446`, and the Brief→deep promotion gate `updateNews.js:2206-2208`.
- Deploying `a47-trigger` redeploys every pipeline that repo hosts (a47news, worldpulsenow, menafintech, southera, newsroom-agent). The other pipelines do not share the changed code (verified: their gates are separate `length < 3` checks).
- Verified 2026-08-19: sources reaching the Workbench `news` table come from a generic URL scan over the whole dossier (`src/intel/a47news/formatting/dossierMarkdown.js:20-55`), so a successful deep run yields sources with no extra mapping work, and unknown keys added to the dossier are ignored by all readers.
- Verified: `resp.usage` is console-logged by every agent but never persisted — cost measurement needs the U4 script; there is no stored usage history to mine.
- Unverified assumption: when exactly the old Grok model died — bounded between 2026-05-07 and 2026-08-05. Matters only to the investigations' timeline.
- Volume assumption for projections: ~4,200 stories/month (July's actual); refreshed with a 30-day cluster-size distribution in U1.

---

### Sources / Research

- `docs/analysis/2026-08-16-a47news-workbench-source-provenance.md` (this repo) — the decision memo: mechanism, monthly data tables, option analysis.
- `docs/solutions/architecture-decisions/intel-pipeline-source-verification-audit.md` (this repo, 2026-07-24) — prior audit of this exact pipeline; its R13 finding ("distinguish provider outage from no-survivors") is the R7/R11 safety net.
- `docs/solutions/integration-issues/grok-search-model-deprecation-centralize-constant.md` (this repo) — the Grok deprecation postmortem; verify any model against the live API before shipping.
- Linear ENG-299 (blocks ENG-298; related to ENG-304, ENG-305).
- Code verification (2026-08-19, against `a47-trigger` HEAD):
  - Threshold: `src/trigger/a47news/fetchNews.js:1448-1450` (`>= 7`); duplicated at `updateNews.js:1446` and `updateNews.js:2206-2208`; lightweight schema (`fetchNews.js:1492-1520`) has no source field.
  - Deep model: `x-ai/grok-4.3:online` via `src/intel/models.js:34`, pinned 2026-08-05 (commit `3439b95d`) after `x-ai/grok-4.1-fast:online` was deprecated; live-search plugin capped at 2 results; no output token cap (`src/intel/a47news/generation/deepResearchAgent.js:55-63`).
  - Failure behavior today: in `fetchNews.js` a failed deep call aborts that one cluster (`fetchNews.js:1907`, `fetchNews.js:2066-2069`); in `updateNews.js` the fresh-cluster loop's failure arms exit the whole function, dropping every remaining cluster of that run. `regenerateStoryFromCluster` has no lightweight arm (`fetchNews.js:1945-1946`) and only the `updateNews.js` copy is live.
  - A 3-article floor precedes the threshold check (`fetchNews.js:2044`, `updateNews.js:2431`) — clusters under 3 never become stories.
  - Tooling: only test script is `node --test 'src/intel/a47news/formatting/*.test.js'`; no lint/CI; shared-module extraction precedent in `src/intel/a47news/formatting/dossierMarkdown.js` and `storyMarkdownFormats.js` header comments.
  - Run-length guard: `updateNews` cron is skipped (not queued) when the prior run still holds the Redis `updateInProgress` flag; deep calls run under `pLimit(5)` in `fetchNews` only — `updateNews`'s cluster loop awaits them one at a time.
  - Feed list `src/lib/a47news/rssFeeds.js` unchanged since 2026-05-13; ingestion constraints are a 7-day recency window and a 10,000-article cap before clustering.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **One shared routing module replaces the three hardcoded threshold sites.** (session-settled: user-approved — chosen over editing the literals in place: two copies of this logic already diverged before, which is why `dossierMarkdown.js` and `storyMarkdownFormats.js` were extracted.) New dependency-free module `src/intel/a47news/research/researchPolicy.js` exports the threshold constant, `shouldUseDeepResearch(clusterArticles)`, and a provenance-record builder; `fetchNews.js`, `updateNews.js`, and the promotion gate import it. Cites R5, R7.
- KTD2. **Threshold value: a code-only constant.** Default stays `7` until the price verdict; the U5 flip changes the constant in code so every threshold change is versioned and passes through the priced path (R5, R6). No runtime override — a dashboard-tunable value could widen spend without the price rule or any ticket record.
- KTD3. **Provenance lives inside the stored dossier JSON, not a new table column.** (session-settled: user-approved — "visible" means queryable plus a loud log, chosen over a Workbench column or UI surface.) The story's stored dossier gains `research_meta: { mode: 'deep' | 'lightweight_fallback' | 'deep_zero_sources', deep_error?, at }`. All current readers ignore unknown keys (verified); the field is queryable via SQL JSON operators. Each degraded case also logs through the job's existing tagged-closure pattern (e.g. `[clusterStoriesV2]`). Cites R7, R11.
- KTD4. **Cost is measured by a committed one-off script, not permanent instrumentation.** (session-settled: user-approved — sample ~25 real clusters, chosen over log-mining or dashboard-only estimates.) `scripts/measure-deep-research-cost.mjs` samples recent real clusters across size bands (3-4, 5-6, 7+), calls the live deep-research agent, reads `resp.usage` and OpenRouter's per-generation cost accounting, and prints per-story cost. Combined with the 30-day cluster-size distribution (U1), it projects monthly cost at thresholds 3, 5, and 7. Threshold 3 is "full coverage" — the 3-article floor means smaller clusters never become stories. The sample run itself costs a few dollars; acceptable.
- KTD5. **Fallback only where the alternative is no story.** Fresh-cluster paths in both jobs: deep failure → run the lightweight dossier, flag, warn, continue. Brief→deep promotion (`regenerateStoryFromCluster`, live in `updateNews.js`): deep failure keeps the existing story untouched and logs — never overwrite a working story with another Brief. Deep success with zero URLs found → keep the deep dossier (still richer), flag `deep_zero_sources`. Cites R7, R11.
- KTD6. **Verification is module tests plus production SQL.** The shared module gets the repo's test treatment (widen the `package.json` test glob from `formatting/*.test.js` to `src/intel/a47news/**/*.test.js`); everything runtime is proven by named Supabase/Postgres queries after deploy, because `a47-trigger` has no CI and previews cannot exercise the pipeline.

### High-Level Technical Design

Three call sites converge on one policy module; the story path gains two flagged degradation arms instead of one silent drop:

```mermaid
flowchart TB
  subgraph callers [Today: three hardcoded copies of the 7 rule]
    FN[fetchNews.js fresh-cluster path]
    UN[updateNews.js fresh-cluster path]
    PG[updateNews.js Brief-to-deep promotion gate]
  end
  RP[researchPolicy.js\nthreshold + routing + provenance builder]
  FN --> RP
  UN --> RP
  PG --> RP
  RP --> OUT[Stories: deep / fallback-flagged / degraded-flagged\nnever silently dropped]
```

### Sequencing

U1 gates everything (repair verification + data pull). U2 → U3 ship the safety net and deploy regardless of price. U4 (pricing) can run in parallel with U2/U3 once U1's distribution exists. U5 fires only if U4's number passes the R5 rule. U6 verifies after the last deploy. U7 is independent and can fill any wait time.

---

## Implementation Units

### U1. Verify the repair and pull the baseline numbers

- **Goal:** Establish whether the deep path works today, and capture the cluster-size distribution the pricing projection needs.
- **Requirements:** R1, feeds R2.
- **Dependencies:** none.
- **Files:** none changed — read-only queries against the a47news Postgres `story` table (reuse the connection the jobs use) and the Workbench Supabase `news` table.
- **Approach:**
  1. Count stories since 2026-08-05 whose stored dossier is deep-shaped, and how many carry non-empty `sources` — the repair verdict.
  2. Pull the last-30-day cluster-size distribution (how many stories at each article count) for U4's projection.
  3. If deep-shaped stories since the repair still show zero links, stop per the Goal Capsule stop condition and diagnose the deep path first (start from `deepResearchAgent.js` error logs in Trigger.dev runs).
- **Test scenarios:** Test expectation: none — read-only investigation; its output is the recorded verdict and distribution table.
- **Verification:** Verdict and distribution posted into the working notes and later the ENG-299 summary; AE4 honored if the verdict is "still broken".

### U2. Extract the shared research-policy module

- **Goal:** One source of truth for the threshold and research routing, with the repo's first tests for it.
- **Requirements:** R5, R7. Cites KTD1, KTD2.
- **Dependencies:** U1 (only to confirm no repair re-scope happened).
- **Files:** `src/intel/a47news/research/researchPolicy.js` (new), `src/intel/a47news/research/researchPolicy.test.js` (new), `package.json` (widen test glob per KTD6), `src/trigger/a47news/fetchNews.js`, `src/trigger/a47news/updateNews.js`.
- **Approach:**
  1. Create the module: threshold constant (code-only per KTD2), `shouldUseDeepResearch`, `buildResearchProvenance(mode, detail)`. Dependency-free, mirroring the `dossierMarkdown.js` extraction pattern and its header-comment convention.
  2. Replace the two `shouldUseDeepResearch` definitions and the `>= 7` literal in the promotion gate (`updateNews.js:2206-2208`) with imports. Behavior unchanged — default stays 7.
- **Patterns to follow:** `src/intel/a47news/formatting/dossierMarkdown.js` and `storyMarkdownFormats.js` (extracted-to-prevent-drift precedent, header comments).
- **Test scenarios:**
  - Threshold boundary: 6 articles → lightweight; 7 → deep (default).
  - Null/empty cluster input → lightweight, no throw.
  - Provenance builder returns the exact `{ mode, at, ... }` shapes for all three modes.
- **Verification:** `npm test` in `a47-trigger` runs the new file and passes; grep confirms no remaining `>= 7` research literals in either job file.

### U3. Ship the safety net (fallback + provenance flag)

- **Goal:** No cluster is ever silently dropped, and every degraded story is queryable as degraded.
- **Requirements:** R7, R11. Cites KTD3, KTD5; Key Decision "safety net ships unconditionally".
- **Dependencies:** U2.
- **Files:** `src/trigger/a47news/fetchNews.js`, `src/trigger/a47news/updateNews.js`, `src/intel/a47news/research/researchPolicy.js` (provenance builder), its test file, `src/intel/a47news/generation/deepResearchAgent.js` (diagnostics hand-back).
- **Approach:**
  1. Give `runDeepResearchAgent` an optional diagnostics out-parameter it populates with `{ usage, generationId, error }` — return shape unchanged, so every existing call site keeps working. This supplies the fallback's error string here and the cost numbers in U4.
  2. In both jobs' fresh-cluster blocks: replace the deep-failure abort (`fetchNews.js:2066-2069` and the `updateNews.js` equivalent) with a lightweight-dossier fallback, attach `research_meta: lightweight_fallback` (with the error string from the diagnostics hand-back), and log via the existing tagged `warn` closure. The two jobs are not structurally equivalent: `updateNews.js`'s fresh-cluster loop is a plain `for...of` whose failure arms `return 0` and exit the whole function, silently dropping every remaining cluster that run — convert those arms to per-cluster containment (warn and `continue`), matching `fetchNews.js`'s per-cluster isolation.
  3. On deep success, run the existing URL scan and discount the primary-article link the pipeline itself supplied as input (compare normalized URLs); nothing left → attach `research_meta: deep_zero_sources` and warn. Otherwise attach `deep`.
  4. Only the three KTD3 modes get a provenance record; plain below-threshold lightweight stories stay unmarked to keep the diff minimal. The dossier JSON — and therefore `research_meta` — is stored in the a47news Postgres `story.deep_research_dossier` column; the Workbench Supabase `news` row holds only fields derived from it (`sources`, the rendered article), so all `research_meta` queries run against the story table via Postgres JSON operators.
  5. In the live `regenerateStoryFromCluster` (`updateNews.js`): deep failure keeps the existing story and warns (KTD5) — no destructive overwrite. Keep the dead `fetchNews.js` copy compiling and in parity.
- **Execution note:** Deploy after this unit lands, before the price verdict — the safety net is unconditional.
- **Test scenarios:**
  - Covers AE3. Provenance builder + routing: deep-failure path yields a lightweight dossier carrying `lightweight_fallback` provenance (module-level test with a stubbed failing deep call if the seam allows; otherwise assert the builder + branch logic directly).
  - Covers AE5. A deep dossier whose URL scan returns empty gets `deep_zero_sources`.
  - A deep dossier with links gets `mode: 'deep'` and no warning.
- **Verification:** `npm test` green; `npm run deploy` succeeds; after the next scheduled runs, a JSON query on the a47news Postgres `story` table for `research_meta` returns rows (or zero degraded rows and zero dropped clusters in the run logs — absence of failures is also a pass); no `"Deep research failed."` log line is followed by a missing story.

### U4. Measure the price

- **Goal:** The real per-story and per-month cost of deep research, at thresholds 3, 5, and 7.
- **Requirements:** R2, R3. Cites KTD4.
- **Dependencies:** U1 (distribution). Can run parallel to U2/U3.
- **Files:** `scripts/measure-deep-research-cost.mjs` (new, committed); `src/intel/a47news/generation/deepResearchAgent.js` (shared diagnostics hand-back with U3).
- **Approach:**
  1. Sample ~25 recent real clusters across size bands (3-4, 5-6, 7+) from the story DB.
  2. For each, call the live `runDeepResearchAgent` (current model per `src/intel/models.js` — satisfies R3) and read usage and generation id from the diagnostics hand-back added in U3; fetch OpenRouter's authoritative per-generation cost where available.
  3. Print per-story cost by band, then project monthly cost at each threshold using U1's distribution. Output a small table for the ticket.
  4. Sanity-check the script's total against the OpenRouter dashboard's spend for the run window.
- **Execution note:** This intentionally spends a few dollars of real API budget; keep the sample at ~25.
- **Test scenarios:** Test expectation: none — one-off measurement script; its verification is the dashboard cross-check in step 4.
- **Verification:** A costed table (per-story by cluster size; monthly at thresholds 3/5/7) exists and the R5/R6 rule can be applied mechanically to it.

### U5. Flip the threshold (only if the price rule passes)

- **Goal:** Nearly every story gets deep research and therefore sources, within budget.
- **Requirements:** R5. Cites KTD2; Key Decisions "price before deciding", "no sign-off gate".
- **Dependencies:** U3 (safety net live), U4 (price under the line). If U4's number is over the line, this unit is skipped and R6 applies.
- **Files:** `src/intel/a47news/research/researchPolicy.js` (default constant), its test file (updated boundary expectations).
- **Approach:**
  1. Set the default threshold to the widest coverage the measured table shows at or under ~$500/month (expected: 3; use 5 if 3 busts the line — that choice is mechanical from U4's table, not a new decision).
  2. Estimate run-duration impact before deploying: deep-eligible clusters per 4-hour window × observed per-call latency from U4. Model `fetchNews` at 5-way concurrency (its `pLimit(5)` cluster closure) and `updateNews`'s fresh-cluster and promotion deep calls as strictly sequential — no limiter exists there. Check both against the cron-skip guard. If a typical update run would approach 4 hours, record it on the ticket — any concurrency change is its own follow-up ticket, never part of this change.
  3. Deploy and watch the first scheduled runs' logs.
- **Test scenarios:**
  - Updated boundary test: the new default routes a 3-article (or chosen-threshold) cluster deep.
- **Verification:** Deploy succeeds; first post-deploy runs show deep research firing on small clusters without cron-skip warnings.

### U6. Prove it worked and close the loop on the ticket

- **Goal:** Production evidence that sourcing is restored (or the decision recorded if the build didn't fire), summarized for Haris.
- **Requirements:** R4, R8.
- **Dependencies:** U3; U4; U5 when it fired.
- **Files:** none changed — production queries plus the ENG-299 comment.
- **Approach:**
  1. SQL: share of stories created since the deploy whose `sources` hold links beyond the pipeline-supplied input link (R8's bar, on the Workbench Supabase `news` table); counts by `research_meta` mode from the a47news Postgres `story` table; zero silently-dropped clusters.
  2. Post the ENG-299 summary: the measured price table, the rule applied, what shipped, and the verification numbers.
- **Test scenarios:** Test expectation: none — verification and reporting unit.
- **Verification:** Covers AE1/AE2's ticket-record halves. ENG-299 carries the summary; the sourced-share number is quoted with its query.

### U7. Run the two investigations

- **Goal:** The cluster-collapse and March mysteries answered or documented as dead ends.
- **Requirements:** R9, R10.
- **Dependencies:** none — fill wait time during U2-U6.
- **Files:** findings recorded on ENG-299; optionally a short addendum in this repo's `docs/analysis/`.
- **Approach:**
  1. Cluster collapse (R9): compare daily article intake and cluster-size distributions March-April vs July-August from the story DB; check the 7-day recency window's effect and the pre-clustering filter counts in run logs; feed-list change is already ruled out. Findings only; fixes become tickets.
  2. March sourcing (R10): search `a47news-nextjs` git history (its `src/intel/`) for the pre-May sourcing mechanism — how every story carried links without the threshold. Bounded effort; a documented dead end is acceptable.
- **Test scenarios:** Test expectation: none — investigation unit.
- **Verification:** Both findings (or dead-end statements) appear on ENG-299 with their evidence.

---

## Verification Contract

| Gate | Command / check | Applies to |
|---|---|---|
| Module tests | `npm test` in `a47-trigger` (node --test, widened glob per KTD6) | U2, U3, U5 |
| Deploy | `npm run deploy` in `a47-trigger` completes (Trigger.dev; CLI pinned to the SDK 4.4.6 line — a mismatched CLI refuses to deploy) | U3, U5 |
| No silent drops | Post-deploy run logs: every `Deep research failed.` warning is paired with a fallback story, never a missing one | U3 |
| Sourcing restored | Production SQL: stories created after the U5 deploy carry sources beyond the pipeline-supplied input link at the expected share (Workbench `news` table); degraded modes queryable via `research_meta` in the a47news Postgres `story` table | U5, U6 |
| Price recorded | ENG-299 carries the measured table and the applied rule | U4, U6 |

There is no CI in `a47-trigger`; these local and production gates are the whole contract. Preview environments cannot exercise the pipeline — verification is against production data by design.

## Definition of Done

- ENG-299 carries the measured price, the rule applied, the chosen path, and the verification numbers (R4) — the Haris summary.
- The safety net is live in both scheduled jobs: no silently dropped clusters, degraded stories queryable (R7, R11).
- If the price passed the line: the new threshold is deployed and newly written stories carry non-empty sources in production (R5, R8). If it failed: no threshold change shipped and the recorded decision names the recommended follow-up (R6).
- Both investigations answered or explicitly dead-ended on the ticket (R9, R10).
- Cleanup: no abandoned experimental code in the diff; the measurement script is either committed in its final working form or removed.
