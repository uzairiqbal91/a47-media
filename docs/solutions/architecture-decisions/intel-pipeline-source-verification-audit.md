---
title: "a47-trigger intel pipeline — source-verification parity audit (ENG-90 U9)"
date: 2026-07-24
category: architecture-decisions
module: intel-pipeline
problem_type: audit
severity: informational
tags: [source-verification, eng-90, eng-53, eng-64, a47-trigger, intel-pipeline, clustering, hallucinated-sources, dead-code, attribution]
components:
  - "a47-trigger: src/intel/a47news/**"
  - "a47-trigger: src/trigger/a47news/fetchNews.js"
  - "a47-trigger: src/trigger/a47news/updateNews.js"
related_features: ["ENG-90 source verification", "ENG-53 minimum-source clustering gate", "ENG-64 story critic / factual validation"]
last_refreshed: 2026-07-24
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
chain is present under `src/intel/a47news/verification/` but is **imported nowhere** (confirmed:
zero callers). Net verdict spread: **2 SATISFIED, 3 PARTIAL, 6 ABSENT, 4 N/A**. The intel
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
   `fetchNews.js:459-462`). No source page is ever fetched for content — `axios.get` is used only
   for the **feed XML** (`fetchNews.js:594`, `fetchFeedXml`).
2. **Cluster** — `buildEmbeddingClusters` + `findRelatedWithEmbeddings.ts` (category match +
   entity-array overlap `a.entities && $3` + cosine ≥ `SIM_THRESHOLD 0.5`, `ENT_MIN 1`).
3. **Coverage gate** — a cluster with `< 3` articles is skipped (`fetchNews.js:2435`,
   `updateNews.js:2822`). `shouldUseDeepResearch` routes clusters `>= 7` to the deep-research path
   (`fetchNews.js:1839`); smaller clusters use `runLightweightClusterDossier` (gpt-4o-mini over the
   provided articles only).
4. **Generate** — `runDeepResearchAgent` (single `x-ai/grok-4.1-fast:online` call, web plugin
   `max_results: 2`) returns a dossier including a self-reported `"verified_sources": ["string"]`
   array; writer agents (`contextCardAgent` / `signalAgent` / `explainerAgent`) turn it into
   markdown.
5. **Publish** — `upsertStory` (`fetchNews.js:1582`) writes to Neon (+ Supabase mirror). **No
   source gate precedes the insert.**

Client pipelines (`menafintech`, `southera`) add a **relevance-score** gate
(`minimum_relevance_score` default 70, `runClientAutomationWorkflow.js:449-461`) — an editorial
*inclusion* decision, not source verification.

## Per-requirement verdicts

| R | Requirement (abbrev.) | Verdict | Evidence (file:line) | Note |
|---|---|---|---|---|
| R1 | Retrieval returns topic-relevant results, not a recency feed, on no-match | **SATISFIED** (diff. mechanism) | `retrieval/findRelatedWithEmbeddings.ts:61-68,88,123` | No query-retrieval exists, so the ENG-90 failure mode is structurally impossible: on no anchor entity/embedding or no cosine≥0.5 match it returns `[]`, and the cluster simply isn't formed / is skipped `<3`. It never substitutes a day's feed as "sources". |
| R2 | Fallback-path sources validated to same standard as primary | **PARTIAL** | `fetchNews.js:1839` (`>=7`), `1243` (`runLightweightClusterDossier`) | Two paths exist (deep-research vs lightweight), but *neither validates* sources. Inversion worth noting: the lightweight fallback draws sources from the **real ingested cluster articles** (stronger provenance), while the "primary" deep-research path uses **Grok-emitted URLs** (weaker). No shared standard either way. |
| R3 | Capture enough of each source's page content for verification + attribution | **ABSENT** | `fetchNews.js:459-462` | Only the RSS **snippet** is stored (`.slice(0,250)` even feeds into the intake classifier, `fetchNews.js:217`). No full-text fetch anywhere in the pipeline. |
| R4 | Attribute claims to the correct outlet, not reconstruct from a synthesized body | **PARTIAL** | `fetchNews.js:1508-1525` (`getSourceLabelFromUrl`); `1258-1261` (`extractSourcesFromDossier`→`sourcesMd`) | Ingested cluster articles carry a real `source` (from `rssFeeds` config) — correct. But dossier `verified_sources` outlet labels are **reconstructed from the URL hostname** (root domain title-cased, plus 3 hardcoded specials BBC/Independent/Telegraph) — the exact R4 anti-pattern, on LLM-emitted URLs. |
| R5 | Every candidate source fetched & checked to substantiate its claims | **ABSENT** | `fetchNews.js:2265-2280`; `generation/deepResearchAgent.js:52-171`; `fetchNews.js` `collectUrlsDeep` def | Sources are whatever `collectUrlsDeep` scrapes from the Grok dossier JSON (any `url|link|source` key). None is fetched or checked. The agent that would do this (`retrieveEvidenceAgent`) is dead code (see below). |
| R6 | A failed source is discarded, never reaches writer/reader | **ABSENT** | `generation/deepResearchAgent.js:169`; `fetchNews.js:2278` | No verification runs, so nothing is ever discarded on verification grounds. `deepResearchAgent` only checks `verified_sources.length > 0` for a **log line**, not as a gate. |
| R7 | Verification failures recorded with enough detail to explain a rejection | **ABSENT** | `verification/compareClaimsAgent.js:94-102` (unused schema) | The dead-code chain *does* produce per-claim `verdict`+`reason`, but it never runs, so no rejection detail is ever recorded on the live path. |
| R8 | Publish-time check for claims the verified sources don't support | **ABSENT** | `fetchNews.js:1582,2666` (`upsertStory`, no preceding gate) | `articleCrossCheckAgent.js` (deconstruct article → live-search each claim → TRUE/FALSE/UNVERIFIED + score) is exactly this gate — but it is orphaned. Story is inserted unconditionally once written. |
| R9 | No source survives verification → no piece produced as reported fact | **PARTIAL** (coverage proxy) | `fetchNews.js:2435`; `updateNews.js:2822` (`length < 3`) | The `< 3` cluster-size skip is a **coverage/dedup** proxy, not source survival. Once ≥3 articles cluster, a story is *always* produced regardless of whether any source substantiates the claims. The real requirement is ABSENT; the cluster gate is a weak stand-in. |
| R10 | Attended failure → reframe path | **N/A** | — | Pipeline is fully headless/cron; no human-in-loop reframe concept exists. |
| R11 | Unattended failure → fail cleanly, produce nothing | **SATISFIED** | `fetchNews.js:2456-2460,2465-2467`; `updateNews.js:2851+` | Every null (deep-research fail, invalid summary, no format, no markdown) short-circuits with `return 0` / `warn(...)` — no partial story is written. Clean unattended skip is the pervasive pattern. |
| R12 | No source list surfaced on reframe | **N/A** | — | No reframe path (see R10). |
| R13 | Distinguish provider outage from genuinely-no-survivors | **ABSENT** | `generation/deepResearchAgent.js:198-202`; `fetchNews.js:2456` | A `null` from `runDeepResearchAgent` (provider/parse failure) and a thin/no-source result are treated **identically** (`return 0`). No outage-vs-empty distinction; `safeChatCompletion` retries 3× then the whole cluster is silently dropped. |
| R14 | Internal classification: sources-expected vs not | **N/A** | `clients/configs/berita-ks.md:20,72` | Everything in the intel pipeline is reported news (sources-expected by default); there is no creative/non-sourced content class to distinguish. The nearest thing — client editorial stance ("conduit not analyst, no fact-check", berita-ks) — is a voice config, not a source-expectation flag. |
| R15 | Nothing reader-facing for creative (non-sourced) content | **N/A** | — | No creative content type exists in this pipeline; requirement doesn't apply. |

## What ENG-53 / ENG-64 actually cover vs. the gap

**ENG-53 ("minimum-source gate during clustering") — real, but it is a *coverage* gate, not a
*verification* gate.** What exists is `clusterArticles.length < 3 → skip` (`fetchNews.js:2435`,
`updateNews.js:2822`) plus the `>= 7 → deep research` routing (`shouldUseDeepResearch`,
`fetchNews.js:1839`). This ensures a story is only written when ≥3 ingested articles cluster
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
→ `veracityAuditAgent` (grok-2-search, local score recompute) / `differentialAuditAgent`
(cross-model gap analysis) / `articleCrossCheckAgent` (grok-4.1-fast:online, per-claim live search
→ TRUE/FALSE/UNVERIFIED + score). This is *exactly* the R5–R8 machinery. **It is imported
nowhere** — `grep` for every export across `src/` returns zero callers outside the files
themselves. Likewise `runStoryIntelAgent` (`generation/storyIntelAgent.js`), the only generator
that enforces a real minimum-source floor (`ensureStringArray(verified_sources, ..., 3)`,
`storyIntelAgent.js:263-266,132-147`), has **zero callers** — the live path calls
`runDeepResearchAgent`, which applies **no** minimum-source validation. So ENG-64's substance was
built and then left unwired; on the live path there is no critic and no factual validation gate.

**The gap, precisely:** on the shipping path, "sources" = URLs a Grok call chose to emit, copied
verbatim into the story (`collectUrlsDeep` → `extractSourcesFromDossier` → `sourcesMd`), outlet
names guessed from hostnames, never fetched, never checked, never gated at publish. This is the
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
   (`fetchNews.js:1508`) should be replaced by carrying the real `source`/`original_publication`
   field through to the rendered source list, at least for ingested-article sources; dossier
   sources should be verified (R5) before they earn an outlet label at all.
3. **R3 — capture more than the RSS snippet** for any source a claim depends on. Even a
   best-effort `safeFetch` of the primary source page (reuse the newsroom-platform SSRF guard
   pattern) would move R3/R5 from ABSENT to partial.
4. **R9/ENG-53 — upgrade the clustering gate to count *independent publishers*, not articles.**
   Add a distinct-`source` requirement to the `< 3` check so three same-outlet items don't clear
   the floor.
5. **R13 — distinguish provider outage from no-survivors** so a Grok/Perplexity outage doesn't get
   silently classified as "no story here" and drop coverage.

**Genuinely N/A given the different architecture (do not build parity):**

- **R1** — no query-retrieval surface exists; the recency-feed failure can't occur here. Leave as-is.
- **R10 / R12** — no attended/reframe path; the pipeline is cron-headless by design.
- **R14 / R15** — no creative/non-sourced content class in the intel pipeline; everything is
  sources-expected reported news. The classification ENG-90 needs (because newsroom-platform also
  makes creative assets) has no analog to build here.

**Net:** the intel pipeline is *not* already at parity. ENG-53 gives it a real coverage floor and
R1/R11 fall out of its architecture, but ENG-64's verification substance is unwired dead code and
R3/R5/R6/R7/R8/R13 are open. The cheapest high-impact move is re-attaching the existing
verification agents as a publish gate rather than porting newsroom-platform's implementation.
