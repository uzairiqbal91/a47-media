---
title: "a47-trigger intel pipeline — source-verification parity audit (ENG-90 U9)"
date: 2026-07-24
category: architecture-decisions
module: intel-pipeline
problem_type: audit
severity: informational
tags: [source-verification, eng-90, eng-53, eng-64, eng-299, a47-trigger, intel-pipeline, clustering, hallucinated-sources, dead-code, attribution]
components:
  - "a47-trigger: src/intel/a47news/**"
  - "a47-trigger: src/trigger/a47news/fetchNews.js"
  - "a47-trigger: src/trigger/a47news/updateNews.js"
related_features: ["ENG-90 source verification", "ENG-53 minimum-source clustering gate", "ENG-64 story critic / factual validation"]
last_refreshed: 2026-08-19
---

# a47-trigger intel pipeline — source-verification parity audit (ENG-90 U9)

## Summary

This is a **read-only audit** of the `a47-trigger` intel/editorial pipeline (`src/intel/a47news/`
+ `src/trigger/a47news/`) against the 15 source-verification requirements (R1–R15) that the
newsroom-platform agent path is building under ENG-90. The premise for U9 was that ENG-53
("minimum-source gate during clustering") and ENG-64 ("strengthen story critic and factual
validation") reportedly shipped source work **here**, so we should confirm what already exists
before building parity. **Finding: the substance of ENG-64 exists only as orphaned dead code, and
ENG-53 exists as a coverage gate, not a source-verification gate.** The live publish path
(`fetchNews.js` / `updateNews.js` → `runDeepResearchAgent` → writer agents → `upsertStory`)
performs **no fetch-and-check verification of any source**. Every candidate source URL is emitted
by a Grok `:online` LLM call (`runDeepResearchAgent`) and copied into the story via
`collectUrlsDeep` without ever being fetched; outlet attribution is **reconstructed from the URL
hostname** (`getSourceLabelFromUrl`) — the exact R4 anti-pattern. A complete
`extractClaims → retrieveEvidence → compareClaims → veracityAudit/differentialAudit/crossCheck`
chain is present under `src/intel/a47news/verification/` but is **imported nowhere** (re-confirmed
2026-08-19: still zero callers). Net verdict spread: **2 SATISFIED, 4 PARTIAL, 5 ABSENT, 4 N/A**
(refreshed — see [Update (2026-08-19)](#update-2026-08-19-eng-299--the-oom-fix) for the two rows
that moved and every citation that shifted). The intel
pipeline is architecturally immune to the *specific* bug that triggered ENG-90 (it never does
query-retrieval, so it can't attach a recency feed on a no-match query — R1), but it is otherwise
**weaker** than the newsroom-platform agent path on per-source verification, and several ENG-90
requirements do warrant parity work here.

> Caveat on provenance: the `a47-trigger` checkout is a **squashed single-history repo** (19
> commits; `src/intel/a47news/verification/` was only ever touched by `f27ae274 "inital commit"`).
> There is **no ENG-53 / ENG-64 commit trail in this repo** to corroborate the "shipped here"
> claim — the verdicts below are read off the code as it stands, not off issue history.

## Architecture context (why shapes differ)

The intel pipeline is **RSS/cluster-driven and fully headless**, not query-driven and
agent/chat-driven like newsroom-platform:

1. **Ingest** — RSS feeds parsed with `xml2js`; only the feed **snippet** is captured
   (`item.description || item.summary || item.content || item.contentSnippet`,
   `fetchNews.js:472-475`). No source page is ever fetched for content — `axios.get` is used only
   for the **feed XML** (`fetchNews.js:605`, `fetchFeedXml`).
2. **Cluster** — `buildEmbeddingClusters` + `findRelatedWithEmbeddings.ts` (category match +
   entity-array overlap `a.entities && $3` + cosine ≥ `SIM_THRESHOLD 0.5`, `ENT_MIN 1`;
   `findRelatedWithEmbeddings.ts:25-26`). The thresholds are unchanged, but since `a47-trigger`
   PR #8 the cosine is computed **in Postgres** (`1 - (embedding_3072 <=> $4::vector)`) rather
   than by an in-process loop over selected vectors — same semantics, different line numbers.
3. **Coverage gate** — a cluster with `< 3` articles is skipped (`fetchNews.js:2074` via
   `return 0`; `updateNews.js:2462` via `continue`). `shouldUseDeepResearch` routes clusters
   `>= 3` to the deep-research path — the threshold and the routing rule now live in one place,
   `intel/a47news/research/researchPolicy.js:40,61` (`DEEP_RESEARCH_ARTICLE_THRESHOLD = 3`), not
   copy-pasted into the jobs. Smaller clusters use `runLightweightClusterDossier`
   (`openai/gpt-4o-mini` over the provided articles only, `fetchNews.js:1454`).
4. **Generate** — `runDeepResearchAgent` (single `x-ai/grok-4.3:online` call, web plugin
   `max_results: 2`, `deepResearchAgent.js:62,74`) returns a dossier including a self-reported
   `"verified_sources": ["string"]`
   array; writer agents (`contextCardAgent` / `signalAgent` / `explainerAgent`) turn it into
   markdown.
5. **Publish** — `upsertStory` (`fetchNews.js:1197`) writes to Neon (+ Supabase mirror). **No
   source gate precedes the insert.**

Client pipelines (`menafintech`, `southera`) add a **relevance-score** gate
(`minimum_relevance_score` default 70, `runClientAutomationWorkflow.js:450`) — an editorial
*inclusion* decision, not source verification.

## Per-requirement verdicts

| R | Requirement (abbrev.) | Verdict | Evidence (file:line) | Note |
|---|---|---|---|---|
| R1 | Retrieval returns topic-relevant results, not a recency feed, on no-match | **SATISFIED** (diff. mechanism) | `retrieval/findRelatedWithEmbeddings.ts:25-26` (`SIM_THRESHOLD`/`ENT_MIN`) | No query-retrieval exists, so the ENG-90 failure mode is structurally impossible: on no anchor entity/embedding or no cosine≥0.5 match it returns `[]`, and the cluster simply isn't formed / is skipped `<3`. It never substitutes a day's feed as "sources". |
| R2 | Fallback-path sources validated to same standard as primary | **PARTIAL** | `research/researchPolicy.js:61` (`>=3`), `fetchNews.js:1454` (`runLightweightClusterDossier`), `fetchNews.js:2107` / `updateNews.js:2507` (the fallback branch) | Two paths exist (deep-research vs lightweight), but *neither validates* sources. Inversion worth noting: the lightweight path draws sources from the **real ingested cluster articles** (stronger provenance), while the "primary" deep-research path uses **Grok-emitted URLs** (weaker). No shared standard either way. **Changed by ENG-299:** lightweight is no longer only a below-threshold peer route — it is now also the explicit **fallback when deep research returns null**, so the weaker-provenance/stronger-provenance inversion is now reachable *within a single cluster's run*, tagged `research_meta.mode = lightweight_fallback`. |
| R3 | Capture enough of each source's page content for verification + attribution | **ABSENT** | `fetchNews.js:472-475` | Only the RSS **snippet** is stored (`.slice(0,250)` even feeds into the intake classifier, `fetchNews.js:230`). No full-text fetch anywhere in the pipeline. |
| R4 | Attribute claims to the correct outlet, not reconstruct from a synthesized body | **PARTIAL** | `formatting/storyMarkdownFormats.js:228` (`getSourceLabelFromUrl`); `formatting/dossierMarkdown.js:48` (`extractSourcesFromDossier`→`sourcesMd`) — **both moved out of `fetchNews.js`** | Ingested cluster articles carry a real `source` (from `rssFeeds` config) — correct. But dossier `verified_sources` outlet labels are **reconstructed from the URL hostname** (root domain title-cased, plus 3 hardcoded specials BBC/Independent/Telegraph) — the exact R4 anti-pattern, on LLM-emitted URLs. |
| R5 | Every candidate source fetched & checked to substantiate its claims | **ABSENT** | `generation/deepResearchAgent.js:62-198`; `formatting/dossierMarkdown.js:20` (`collectUrlsDeep`) | Sources are whatever `collectUrlsDeep` scrapes from the Grok dossier JSON (any `url` / `link` / `source` key). None is fetched or checked. The agent that would do this (`retrieveEvidenceAgent`) is dead code (see below). |
| R6 | A failed source is discarded, never reaches writer/reader | **ABSENT** | `generation/deepResearchAgent.js:186` (`hasVerifiedSources`) | No verification runs, so nothing is ever discarded on verification grounds. `deepResearchAgent` only checks `verified_sources.length > 0` for a **log line**, not as a gate. |
| R7 | Verification failures recorded with enough detail to explain a rejection | **ABSENT** | `verification/compareClaimsAgent.js:98-99` (unused schema) | The dead-code chain *does* produce per-claim `verdict`+`reason`, but it never runs, so no rejection detail is ever recorded on the live path. |
| R8 | Publish-time check for claims the verified sources don't support | **ABSENT** | `fetchNews.js:1197` (def), `fetchNews.js:2344` / `updateNews.js:2253,2748` (calls — no preceding gate) | `articleCrossCheckAgent.js` (deconstruct article → live-search each claim → TRUE/FALSE/UNVERIFIED + score) is exactly this gate — but it is orphaned. Story is inserted unconditionally once written. |
| R9 | No source survives verification → no piece produced as reported fact | **PARTIAL** (coverage proxy) | `fetchNews.js:2074`; `updateNews.js:2462` (`length < 3`) | The `< 3` cluster-size skip is a **coverage/dedup** proxy, not source survival. Once ≥3 articles cluster, a story is *always* produced regardless of whether any source substantiates the claims. The real requirement is ABSENT; the cluster gate is a weak stand-in. |
| R10 | Attended failure → reframe path | **N/A** | — | Pipeline is fully headless/cron; no human-in-loop reframe concept exists. |
| R11 | Unattended failure → fail cleanly, produce nothing | **PARTIAL** (was SATISFIED; downgraded 2026-08-19) | `updateNews.js:2462` and 9 more `continue` sites; `fetchNews.js:2074+` (12 remaining `return 0`) | Holds **per cluster**: a null (invalid summary, no format, no markdown) still short-circuits and writes no partial story. Fails on two counts found since. **(a) Scope:** "produce nothing" was only ever verified at *cluster* scope. At *job* scope an unattended failure is not clean — the 2026-08-18 Postgres OOM killed `fetchNewsJob` **upstream of its `client.set('lastFetchedDate', today)` marker**, and `updateFeeds` gates on that marker, so the whole newsroom silently produced nothing for 20h with no failure signal. See [over-wide vector SELECT OOMed Postgres](../database-issues/over-wide-vector-select-oomed-postgres-and-silenced-the-whole-pipeline.md). **(b) Mechanism:** ENG-299 replaced 10 of `updateNews`'s whole-run `return 0` aborts with per-cluster `continue`, and deep-research failure now **falls back to lightweight rather than producing nothing** — so "fail cleanly, produce nothing" is no longer the deep path's behaviour at all. |
| R12 | No source list surfaced on reframe | **N/A** | — | No reframe path (see R10). |
| R13 | Distinguish provider outage from genuinely-no-survivors | **SATISFIED** (was ABSENT; **closed by ENG-299**, 2026-08-19) | `research/researchPolicy.js:123-128` (`resolveResearchMode`), `:138+` (`hasSourcesBeyondInput`); wired at `fetchNews.js:2107` / `updateNews.js:2507` | The two outcomes are now separate, named, and persisted on the row. A `null` dossier (provider/parse failure) → `research_meta.mode = lightweight_fallback` plus a URL-scrubbed `deep_error`; a dossier that returned **only the input link back** → `deep_zero_sources`; a genuine find → `deep`. The subtlety `hasSourcesBeyondInput` exists for: the prompt hands the agent the primary article's link and it echoes it back, so "the dossier holds a URL" is *not* "the dossier found a source" — comparing against the seed link after normalisation is what makes the empty case detectable at all. |
| R14 | Internal classification: sources-expected vs not | **N/A** | `intel/clients/configs/berita-ks.md` (moved out of `a47news/`) | Everything in the intel pipeline is reported news (sources-expected by default); there is no creative/non-sourced content class to distinguish. The nearest thing — client editorial stance ("conduit not analyst, no fact-check", berita-ks) — is a voice config, not a source-expectation flag. |
| R15 | Nothing reader-facing for creative (non-sourced) content | **N/A** | — | No creative content type exists in this pipeline; requirement doesn't apply. |

## What ENG-53 / ENG-64 actually cover vs. the gap

**ENG-53 ("minimum-source gate during clustering") — real, but it is a *coverage* gate, not a
*verification* gate.** What exists is `clusterArticles.length < 3 → skip` (`fetchNews.js:2074`,
`updateNews.js:2462`) plus the `>= 3 → deep research` routing (`shouldUseDeepResearch`,
`research/researchPolicy.js:61`; **the threshold was `>= 7` when this audit was written and ENG-299
lowered it to 3 on 2026-08-19** — the two gates now coincide, so every cluster that clears the
coverage floor also attempts deep research). This ensures a story is only written when ≥3 ingested articles cluster
together — genuine protection against single-source thin stories, and a real (different-shape)
partial answer to R9. **But:** (a) it counts *articles*, and clustering keys on category + entity
overlap + cosine, with **no independent-publisher requirement** — three articles from the same
outlet (or three rewrites of one wire story) satisfy it; (b) it says nothing about whether the
sources *substantiate* the claims (R5–R8). So ENG-53 buys "don't write about something only one
feed item mentions," not "every claim is backed by a fetched, checked source."

**ENG-64 ("strengthen story critic and factual validation") — the code exists but is dead.** The
entire `src/intel/a47news/verification/` folder is a well-formed verification chain:
`extractClaimsAgent` (retrieval/) → `retrieveEvidenceAgent` (Perplexity sonar-pro, 2-3 sources/claim)
→ `compareClaimsAgent` (gpt-4o-mini, VERIFIED/DISPROVEN/UNVERIFIED, "do not use prior knowledge")
→ `veracityAuditAgent` (local score recompute) / `differentialAuditAgent`
(`openai/gpt-4o-mini`, cross-model gap analysis) / `articleCrossCheckAgent` (per-claim live search
→ TRUE/FALSE/UNVERIFIED + score). The two search-backed agents both import the shared
`GROK_SEARCH_MODEL` (`intel/models.js:34`), so they track the live path's model automatically —
today `x-ai/grok-4.3:online`, not the `grok-2-search` / `grok-4.1-fast` this audit first recorded.
This is *exactly* the R5–R8 machinery. **It is imported
nowhere** — `grep` for every export across `src/` returns zero callers outside the files
themselves (**re-confirmed 2026-08-19**: all five verification agents still have 0 caller files).
Likewise `runStoryIntelAgent` (`generation/storyIntelAgent.js`), the only generator
that enforces a real minimum-source floor (`ensureStringArray(verified_sources, ..., 3)`,
`storyIntelAgent.js:264-266`), has **zero callers** — the live path calls
`runDeepResearchAgent`, which applies **no** minimum-source validation. So ENG-64's substance was
built and then left unwired; on the live path there is no critic and no factual validation gate.

**The gap, precisely:** on the shipping path, "sources" = URLs a Grok call chose to emit, copied
verbatim into the story (`collectUrlsDeep` → `extractSourcesFromDossier` → `sourcesMd`, all now
in `intel/a47news/formatting/`), outlet names guessed from hostnames, never fetched, never checked,
never gated at publish. This is the
same *class* of defect ENG-90 fixed in newsroom-platform (sources asserted rather than verified),
manifested differently: newsroom-platform attached an unrelated recency feed; a47-trigger attaches
LLM-asserted URLs. The intel pipeline avoids R1 by construction but reproduces R3/R5/R6/R8 fully.

## Recommendation

**Warrants parity work in a47-trigger (in priority order):**

1. **R5/R6/R8 — wire the dead verification chain into the live path (highest value).** The code is
   already written and orphaned. Re-attach `articleCrossCheckAgent` (or the
   `extractClaims→retrieveEvidence→compareClaims` trio) as a **publish gate** in `fetchNews.js` /
   `updateNews.js` immediately before `upsertStory`, dropping/holding stories whose claims come
   back UNVERIFIED/FALSE. This is the single change that closes the largest gap (six ABSENT
   requirements collapse toward SATISFIED) for the least new code.
2. **R4 — stop reconstructing outlet names from hostnames.** `getSourceLabelFromUrl`
   (`formatting/storyMarkdownFormats.js:228`) should be replaced by carrying the real `source`/`original_publication`
   field through to the rendered source list, at least for ingested-article sources; dossier
   sources should be verified (R5) before they earn an outlet label at all.
3. **R3 — capture more than the RSS snippet** for any source a claim depends on. Even a
   best-effort `safeFetch` of the primary source page (reuse the newsroom-platform SSRF guard
   pattern) would move R3/R5 from ABSENT to partial.
4. **R9/ENG-53 — upgrade the clustering gate to count *independent publishers*, not articles.**
   Add a distinct-`source` requirement to the `< 3` check so three same-outlet items don't clear
   the floor.
5. ~~**R13 — distinguish provider outage from no-survivors** so a Grok/Perplexity outage doesn't get
   silently classified as "no story here" and drop coverage.~~ — **DONE (ENG-299, 2026-08-19).**
   `resolveResearchMode` now writes `lightweight_fallback` / `deep_zero_sources` / `deep` to
   `research_meta`. Nothing left to build here.

**Genuinely N/A given the different architecture (do not build parity):**

- **R1** — no query-retrieval surface exists; the recency-feed failure can't occur here. Leave as-is.
- **R10 / R12** — no attended/reframe path; the pipeline is cron-headless by design.
- **R14 / R15** — no creative/non-sourced content class in the intel pipeline; everything is
  sources-expected reported news. The classification ENG-90 needs (because newsroom-platform also
  makes creative assets) has no analog to build here.

**Net (refreshed 2026-08-19):** the intel pipeline is *not* already at parity. ENG-53 gives it a
real coverage floor and R1 falls out of its architecture; ENG-299 closed R13 outright and put real
sources on stories for the first time since June. But **ENG-64's verification substance is still
unwired dead code** — the finding this audit exists to record has not changed in a month — and
**R3/R5/R6/R7/R8 remain open**. R11 no longer counts as a clean pass (see its row). The cheapest
high-impact move is unchanged: re-attach the existing verification agents as a publish gate rather
than port newsroom-platform's implementation.

## Update (2026-08-19, ENG-299 + the OOM fix)

Refreshed against `a47-trigger` at `main`. Two things landed on this pipeline since the audit —
**ENG-299** (restore source capture: threshold `7 → 3`, a deep→lightweight safety net, research
provenance on every row) and **PR #8** (the Postgres OOM fix in `findRelatedWithEmbeddings.ts`).
The audit's thesis survived both; its citations did not.

**Verdicts that moved (2 of 15):**

| R | Was | Now | Why |
|---|---|---|---|
| R11 | SATISFIED | **PARTIAL** | Verified only at cluster scope. At job scope the OOM proved unattended failure is *not* clean — the crash landed upstream of the `lastFetchedDate` marker and silently stopped all production for 20h. Separately, ENG-299 replaced the `return 0` pattern the verdict rested on. |
| R13 | ABSENT | **SATISFIED** | ENG-299's `resolveResearchMode` is exactly the outage-vs-empty distinction this row asked for. Recommendation 5 retired. |

Spread went **2 SAT / 3 PARTIAL / 6 ABSENT / 4 N/A** → **2 SAT / 4 PARTIAL / 5 ABSENT / 4 N/A**.

**Every line citation in the original was stale**, and three symbols had moved *files*, not just
lines — worth knowing before trusting a `file:line` in a month-old audit of an actively-edited job:

- `getSourceLabelFromUrl`: `fetchNews.js` → `formatting/storyMarkdownFormats.js:228`
- `collectUrlsDeep` / `extractSourcesFromDossier`: `fetchNews.js` → `formatting/dossierMarkdown.js:20,48`
- `berita-ks.md`: `a47news/clients/configs/` → `intel/clients/configs/`
- the deep-research model is now `x-ai/grok-4.3:online`, not `grok-4.1-fast:online` (and the two
  dead search agents track it via the shared `GROK_SEARCH_MODEL` constant)

**What did not change — the reason this doc still stands:** all five agents under
`src/intel/a47news/verification/` and `runStoryIntelAgent` still have **zero callers**. The live
path still fetches no source, still derives outlet names from hostnames, still stores only the RSS
snippet, and still has no gate before `upsertStory`. Recommendations 1–4 are untouched.
