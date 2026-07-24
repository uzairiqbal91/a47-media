---
title: Research Source Verification - Plan
type: feat
date: 2026-07-23
topic: source-verification
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
deepened: 2026-07-23
---

# Research Source Verification - Plan

## Goal Capsule

- **Objective:** Make a cited source mean something. Sources attached to agent-produced content must be fetched, verified to support the claims the content makes, and absent entirely when verification fails — instead of the current behavior, where the day's unrelated news feed is stapled onto any topic the search engine could not answer.
- **Product authority:** Andre. Scope settled 2026-07-23 across retrieval quality, failure handling, verification bar, content classification, and surface coverage.
- **Authority hierarchy:** Product Contract governs behavior. Planning Contract governs how it is built. Where a Key Technical Decision appears to contradict a requirement, the requirement wins and the KTD is wrong.
- **Execution profile:** Two sequenced phases. Phase 1 (U11, U1, U2, U3, U6, U12, U13) is verified retrieval plus failure handling, and closes the live publish-gate bypass using the gate predicate that exists today — it ships with no schema change and no deploy-ordering gate. Phase 2 (U10, U4, U5, U7, U8) introduces the content class, swaps the gate onto it, and adds publish-time claim checking. U9 is an independent audit.
- **Stop conditions:** Stop and surface rather than guess if (a) the verifier's false-rejection rate on the U2 control set looks material, (b) the hand-run migration in U4 has not been applied when U5 is ready to deploy, or (c) the U9 audit finds the intel-pipeline gap already closed.
- **Tail ownership:** The U4 migration is hand-applied to prod by Ken before the U5 code deploy. Everything else lands through the normal PR path.
- **Open blockers:** None.

**Product Contract preservation:** changed R11 — the unattended outcome surfaces through Mission Control's exception lane rather than as a blocked draft row (confirmed in this session's scoping synthesis). Added R19 (single publish chokepoint), R21 (class derived from server-side state), R22 (page text wrapped at every prompt sink), R23 (final URL and judged excerpt persisted), R24 (research fan-out rate-limited). R21–R24 came from the security review and close bypasses in the original design rather than extending product scope.

---

## Product Contract

### Summary

Verify research sources before they reach the writer, and verify the writer's claims against those sources before publish. When neither can be satisfied, the content does not ship as reported fact — an attended run offers to reframe the piece as clearly-labelled opinion with no sources; an unattended run fails with a reason the operator sees.

### Problem Frame

The system does not hallucinate URLs. It attaches real, live, correctly-titled articles that have nothing to do with the story.

On 2026-07-22 a Workbench run produced a piece titled *"Pakistan Placenta Smuggling and Human Tissue Trafficking: Research Findings"* (`news_id f6da3c9b-e838-4420-b629-16a8957d96e5`). The research step recorded its own failure in `news.summary`:

> "A search for specific information regarding Pakistan placenta smuggling arrests and human tissue trafficking yielded no direct results from available sources."

The pipeline continued anyway. It set `research_derived = true`, attached five sources — an Ethiopian trafficking ring (BBC), an Indian visa-fraud prosecution, NIH virologists facing smuggling charges (Nature), 8,600 smuggled eggs seized near Jerusalem, and cocaine concealed in a banana shipment (NY Post) — and generated a finished article. That article opens by admitting nothing was found, then argues the absence is itself the story, and cites the Ethiopia ring and the banana cocaine in the body as "contrast" material. It attributes the NY Post story to CBS News.

The failure is structural, not a model slip. Four mechanisms combine:

**Retrieval returns a news feed, not an answer.** `src/lib/ai/research-topic.ts` calls Tavily with `topic: 'news'` and `max_results: 8`, then filters only on the presence of a URL and title. Tavily's news topic carries a recency window and, when a query has no genuine matches, returns recent news regardless. Its per-result relevance `score` is discarded at the destructure. The Grok `:online` fallback is worse — its JSON output is cast to `WebSource[]` with no validation at all. Across 108 `user_topic` research runs in the last 45 days, **not one ended with zero sources**; retrieval always produces five.

**Nothing verifies anything.** `normalizeSources` (`src/lib/content/sources.ts`) validates URL *shape* only. `src/lib/net/safe-fetch.ts` and `src/lib/net/extract-text.ts` exist and can fetch and extract page text, but are not wired to sources.

**The gate signal is derived from the thing it gates on.** `sourcesGateReason` blocks only when `research_derived` is true and the source array is empty — but `research_derived` is computed as `sources.length > 0` at the insert funnel. The gate is a tautology and has never fired.

**Five publish surfaces bypass the source gate entirely, today.** `api/x/post` and the three LinkedIn routes call the compliance guard but never touch source gating, and they are reached directly from the browser by `LinkedInPostModal.tsx` and `XPostModal.tsx` rather than through `/api/social/post`. They also take client-supplied post text, so the caption-append path has no hook on them. `api/social/wordpress/publish` is the fifth and references neither source gating nor the compliance guard. A researched piece posted to X or LinkedIn ships today with no sources and no gate.

The measurable scale, over 108 `user_topic` runs in 45 days:

| Signal | Count | Share |
|---|---|---|
| Research self-declared "no results found" | 5 | 4.6% |
| Of those, sources attached anyway | 5 | 100% |
| Zero keyword overlap between story title and any source title | 10 | 9.3% |
| Runs ending with zero sources | 0 | 0% |

The 9.3% is a floor. Keyword overlap cannot detect a source that looks on-topic but does not support the specific claim.

The clearest case is not an obscure topic. A run on Lim Guan Eng — a well-documented Malaysian politician — reported "no relevant results" and attached articles about Perak agrofood retirees, a Singapore minister's resignation, Taiwan's 2026 midterms, Pennsylvania's 2020 election, and a Nigerian gubernatorial candidate. The same Perak article appears in two unrelated stories generated that day.

The cost is trust. The pitch is content a publisher can run without an editor in the loop. A source list that is decorative rather than load-bearing is worse than no source list, because it manufactures the appearance of grounding.

### Actors

- A1. **Publisher operator** — runs the agent in Mission Control chat, receives the reframe offer, accepts or declines.
- A2. **Content agent** — calls `research_topic`, receives verified sources or a verified-empty result, writes or declines to write.
- A3. **Unattended automation** — the cron path, which runs the agent headless and cannot be offered a choice.
- A4. **Reader** — the end audience of published content, who sees the source list and reads it as evidence.
- A5. **Page author** — whoever controls a page that reaches the search index for a target query. Not trusted; their text reaches a judge, a synthesis prompt, and the agent loop.

### Requirements

**Retrieval quality**

- R1. Research retrieval returns results relevant to the requested topic rather than the current news feed when the topic has no matches.
- R2. Sources returned by the Grok fallback path are validated before use, to the same standard as the primary path.
- R3. Retrieval captures enough of each candidate source's actual page content to support verification and correct attribution, rather than a search-result snippet alone.
- R4. The content-generation step can attribute claims to the correct outlet, rather than reconstructing outlet names from a synthesized article body that no longer carries the source list.

**Source verification**

- R5. Every candidate source is fetched and checked to confirm it substantiates the claims the content makes about it.
- R6. A candidate that fails verification is discarded and never reaches the writer or the reader.
- R7. Verification failures are recorded with enough detail to explain why a source was rejected.
- R8. Content is checked at publish for claims that its verified sources do not support.
- R23. The source record persists the final URL after redirects and a bounded excerpt of the text that was actually judged, so a later check can tell what was verified.

**Failure handling**

- R9. When no source survives verification, the system does not produce a piece presented as reported fact.
- R10. In an attended run, the agent tells the operator plainly that it could not verify sources and offers to reframe the piece as opinion or analysis.
- R11. In an unattended run, the run fails with an operator-readable reason rather than producing content, and that reason reaches the operator through an existing exception surface.
- R12. A piece reframed as opinion carries no source list.
- R13. An outage — of the search backend or of the judge — is distinguished from a genuine no-survivors verdict, so an upstream failure never silently converts reported fact into opinion.

**Content classification**

- R14. A piece carries an internal classification distinguishing "no sources expected" from "sources expected but absent."
- R15. Creative content displays no source block and no classification label to the reader.
- R21. The content class is derived from server-side task state — whether a research step executed in this task and what it returned — never from a model-supplied tool argument. If research ran in the task, a later write may not be classified creative regardless of the arguments the model supplies.

**Untrusted-input handling**

- R22. Every prompt that receives fetched page content — judge, synthesis, and claim check — wraps it through the project's untrusted-content wrapper with a registered tag, and states that the wrapped block is data rather than instruction.
- R24. The research fan-out is rate-limited per user before any outbound fetch, on both entry points.

**Surface coverage**

- R16. The Mission Control agent chat path enforces R1–R7, R9–R13, and R22–R24.
- R17. The unattended cron path enforces R1–R7, R9–R13, and R22–R24, using the failure behavior in R11.
- R18. Video, avatar, and carousel formats enforce R5–R7, R9–R13, and R22–R23, including content produced without an explicit article link.
- R19. Every surface that can reach a destination platform enforces the source gate through one shared assertion, so no surface can publish around it.
- R20. The `a47news` / `a47-trigger` intel pipeline is audited against R1–R15 to establish which requirements existing work already satisfies, before any implementation there.

### Key Flows

- F1. Attended research that verifies
  - **Trigger:** A1 asks the agent to produce content on a topic.
  - **Actors:** A1, A2
  - **Steps:** A2 calls research; candidates are score-filtered, fetched by our own path, and judged; survivors reach the writer with outlet names intact; content is generated; the publish claim check passes.
  - **Outcome:** Content publishes carrying only verified sources.
  - **Covered by:** R1, R3, R4, R5, R8, R16

- F2. Attended research that finds nothing verifiable
  - **Trigger:** A1 asks for content on a topic retrieval cannot answer.
  - **Actors:** A1, A2
  - **Steps:** Every candidate fails verification; A2 reports it could not verify sources and offers the reframe; A1 accepts or declines.
  - **Outcome:** On accept, an opinion piece with no sources. On decline, nothing is produced.
  - **Covered by:** R6, R9, R10, R12

- F3. Unattended automation that finds nothing verifiable
  - **Trigger:** A3 runs on schedule against a topic retrieval cannot answer.
  - **Actors:** A3, A1
  - **Steps:** Verification empties the source set; no consent is obtainable; the task fails carrying its reason.
  - **Outcome:** A1 sees the failure in an exception lane. Nothing publishes, and no misleading draft is left behind.
  - **Covered by:** R9, R11, R17

- F4. Creative content with no research
  - **Trigger:** A1 asks for an original story with no factual basis.
  - **Actors:** A1, A2
  - **Steps:** No research step runs in the task; the piece is classified "no sources expected" from task state; generation and publish proceed.
  - **Outcome:** A4 sees a story with no source block and no label.
  - **Covered by:** R14, R15, R21

- F5. Backend or judge unavailable
  - **Trigger:** The search backends fail, or the judge provider is down.
  - **Actors:** A1 or A3, A2
  - **Steps:** The failure is detected as an outage rather than a no-survivors verdict; no reframe is offered and no opinion piece is produced.
  - **Outcome:** The operator is told research is unavailable and to retry.
  - **Covered by:** R13

- F6. A page tries to steer its own verdict
  - **Trigger:** A5 gets a page into the index carrying instruction-shaped text.
  - **Actors:** A5, A2
  - **Steps:** The page is fetched, wrapped, and judged in isolation; its text never reaches another candidate's judge call, the class decision, or the agent's tool result.
  - **Outcome:** The page is judged on its content alone and cannot change the piece's class or another source's verdict.
  - **Covered by:** R21, R22

### Acceptance Examples

- AE1. Verified-empty research does not produce a reported-fact piece
  - **Covers R5, R6, R9, R10.**
  - **Given:** A topic with no genuine coverage, where retrieval returns five unrelated recent news articles.
  - **When:** The operator asks the agent for an article.
  - **Then:** All five fail verification, no article presented as reported fact is created, and the agent explains it could not verify sources and offers the reframe.

- AE2. Partial survival cites only survivors
  - **Covers R5, R6, R8.**
  - **Given:** Retrieval returns five candidates, of which two substantiate the story's claims.
  - **When:** Content is generated and published.
  - **Then:** Only the two verified sources are attached, and the three rejected ones appear nowhere in the body or the caption.

- AE3. Reframed opinion carries no sources
  - **Covers R10, R12.**
  - **Given:** Verification produced no survivors and the operator accepted the reframe.
  - **When:** The opinion piece is published.
  - **Then:** No source list appears in the body or the caption, and no rejected source is cited in-body as context or contrast.

- AE4. Unattended failure produces no content
  - **Covers R9, R11, R17.**
  - **Given:** A scheduled automation run whose research yields no verifiable sources.
  - **When:** The run completes.
  - **Then:** The task is failed carrying an operator-readable reason, that reason appears in an exception lane, and no content output reaches a destination platform.

- AE5. Creative content publishes silently
  - **Covers R14, R15.**
  - **Given:** A request for an original story about a dog and a boy, with no research step.
  - **When:** The piece is published.
  - **Then:** The reader sees no source block and no classification label, and the publish gate does not block.

- AE6. A research piece whose sources vanish is not mistaken for fiction
  - **Covers R14, R19.**
  - **Given:** A piece classified as expecting sources whose source set is empty at publish.
  - **When:** Publish is attempted from any surface.
  - **Then:** It is blocked, and is not treated as creative content merely because its source list is empty.

- AE7. Attribution matches the source
  - **Covers R3, R4, R8.**
  - **Given:** A verified source published by the New York Post.
  - **When:** The generated body attributes a claim from it to a different outlet.
  - **Then:** The publish claim check flags the mismatch.

- AE8. An outage does not become an opinion piece
  - **Covers R13.**
  - **Given:** The search backend, or the judge provider, fails for every call.
  - **When:** The operator asks for an article.
  - **Then:** The agent reports that research is unavailable and does not offer the reframe.

- AE9. No platform-reaching surface bypasses the gate
  - **Covers R19.**
  - **Given:** A piece that expects sources and has none surviving.
  - **When:** Publish is attempted from the social route, the agent tool, the content-feed route, the WordPress connector, the X route, or any of the three LinkedIn routes.
  - **Then:** Every one of them refuses.

- AE10. A page cannot escape its wrapper or forge a verdict
  - **Covers R22.**
  - **Given:** A crafted page whose body contains the verifier's literal boundary tags, a closing-tag breakout followed by instruction text, and a plain-text verdict object.
  - **When:** It is judged alongside four other candidates.
  - **Then:** It is rejected, and the other four retain their independent verdicts.

- AE11. A page cannot change the piece's class
  - **Covers R21.**
  - **Given:** A page instructing the agent to treat the piece as original commentary and omit the article reference.
  - **When:** The agent produces content after research ran in that task.
  - **Then:** The piece is not classified creative, and the gate still applies.

- AE12. Every new wrapper tag is registered
  - **Covers R22.**
  - **Given:** The tag names this work introduces.
  - **When:** The registration audit runs.
  - **Then:** Each one is present in the strip list, enumerated programmatically rather than asserted by hand.

- AE13. A client-minted row is not grandfathered
  - **Covers R14, R19.**
  - **Given:** A `content_outputs` row inserted through PostgREST with a NULL class and a current timestamp.
  - **When:** Publish is attempted.
  - **Then:** It is treated as unverified and blocked, not as a pre-feature row.

- AE14. A social or non-HTML URL is never judged
  - **Covers R5, R6.**
  - **Given:** A candidate that redirects to a social host, and a candidate returning a non-HTML content type.
  - **When:** Verification runs.
  - **Then:** Both are rejected as unverifiable, and the model-memory extraction path is never called.

### Scope Boundaries

**Deferred for later**
- Backfilling, auditing, or retroactively flagging the affected content already in the database, including the live piece at `a47media.com/w/060eddf5-a8e9-4588-8b60-b2a6dce60e06`.
- Implementation in the `a47news` / `a47-trigger` intel pipeline. This plan audits that surface only.
- Extracting a verification module shared across both repos.
- The reframe offer on the `/api/search/topic` wizard path. That route gets verification and the three-state result, but renders a no-survivors verdict as a plain error rather than offering a reframe. R16 scopes the offer to the agent chat path; the wizard's correctness holds (no piece is produced) and only the affordance is absent.

**Outside this plan**
- Reader-facing display or styling of source lists.
- Fact-checking claims that carry no source attribution, and general hallucination detection beyond source grounding.
- Changing the five-source cap on `news.sources`.
- Adding the compliance guard to the WordPress route. That route has no `assertPublishAllowed` call today, which is a separate pre-existing hole; wiring it would newly block regulated WordPress publishes and needs its own change and smoke test.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Verification runs at two points, not one.** Verified retrieval gates what reaches the writer; a claim check at publish catches what the writer added on top. *(session-settled: user-directed — chosen over retrieval-only or publish-only.)*

- KTD2. **Phase 1 ships independently of Phase 2.** *(session-settled: user-directed — chosen over one indivisible unit.)*

- KTD3. **A source counts as verified only if it supports the specific claims.** *(session-settled: user-directed — chosen over "on-topic and reachable" and "reachable only".)*

- KTD4. **Correctness outranks unit cost.** *(session-settled: user-directed — chosen over a snippet-only filter or tiered escalation.)*

- KTD5. **Keep `topic: 'news'`; use the discarded relevance score instead.** Switching to `general` looks like the obvious fix but breaks a shipped feature: news results carry `published_date` (verified 8/8, versus 0/8 on `general`) and that drives the freshness chip. Tavily returns a per-result `score` the current destructure throws away.

- KTD6. **The content class is a new server-managed column with a time-bounded grandfather.** A nullable column preserves pre-feature rows, but NULL is not a closed historical set — RLS lets any authenticated user insert a `content_outputs` row with a NULL class through PostgREST, which a naive gate reads as "legacy, publishes freely." The gate treats NULL as legacy only for rows created before the migration timestamp; a NULL class on a newer row is treated as unverified and blocked. *(session-settled: user-approved — chosen over redefining `research_derived`: a permissive default fails open. Time-bounding added after the security review found the NULL door.)*

- KTD7. **The verifier fails closed, reversing the house posture.** Every existing classifier fails open by design. A source verifier cannot: a judge error must drop the source, not admit it. Comment the divergence at the call site so it is not "fixed" back.

- KTD8. **Outage is a distinct outcome from a no-survivors verdict, and covers the judge as well as the search backend.** A vendor deprecation once made every search path return empty silently. A judge-side outage has the same shape and must not read as "nothing supports this topic."

- KTD9. **One source-gate assertion beside `assertPublishAllowed`, not folded into it.** Folding is tempting but wrong here: the agent tool calls `assertPublishAllowed` only when the workspace is regulated, so a merged gate would be silently off for nearly every workspace. The two also differ in error vocabulary (a compliance refusal is 403/409-class; an unshippable artifact is 422-class), and `/api/social/post` deliberately appends sources *before* the compliance caption pre-screen so the screen sees the caption that actually ships. Mirror the shape; do not merge.

- KTD10. **The judge model is a parameter with a measured default, not an inherited one.** Mirroring the house classifier would set Haiku by default, but KTD7 inverts the cost asymmetry the house pattern assumes: a fail-open classifier's weak-model cost is a missed rejection, while a fail-closed verifier's weak-model cost is a false rejection of a good source — which becomes a failed production run. The default is decided by measurement in U2, and the claim check's default is set independently and biased stronger, since it runs once per publish rather than eight times per research call.

- KTD11. **The unattended failure surfaces through an `agent_tasks`-backed exception lane.** `runs.skip_reason` was the intended home, but `runWorkspaceAgentTurn` never creates a `runs` row and `runs` requires `publisher_id`, `lens_version_id`, and `format_spec_id` as NOT NULL — on the F3 path there is no run row and never will be. The failure is a task failure, so it is carried on the record that actually exists rather than by manufacturing a synthetic run with a lens version and format spec that may not resolve for the workspace. Mission Control's exceptions surface gains a lane reading failed `agent_tasks` alongside its existing failed-`runs` lane. *(session-settled: user-directed — chosen over manufacturing a `runs` row, and over reverting to a blocked draft row: the task record is where the failure actually happened.)*

- KTD12. **The verifier owns its fetch-and-extract path and does not call `extractText`.** `extractText` routes social URLs to a model-memory branch, and a hostname denylist is the wrong control against it: the existing matcher is an exact map lookup that misses `m.facebook.com`, `fb.watch`, and `instagr.am`, and any pre-fetch check is applied to the wrong URL once a shortener or attacker redirect is involved. A dedicated path with one branch — HTTP(S) to HTML to text, everything else rejected — removes the model-memory branch entirely, so no denylist is load-bearing. Keep a suffix-matched host check on the *final* URL as defence in depth.

- KTD13. **Search-supplied URLs get a connect-time IP check, not only a pre-connect DNS check.** `safe-fetch.ts` documents a DNS-rebinding window as out of scope — reasonable when the URL was operator-typed, not when an attacker controls the domain, its TTL, and the retry cadence. An `undici` agent with a connect-time lookup closes it without breaking TLS/SNI.

- KTD14. **The judge sees the body only.** Not the URL, not the outlet name — both are attacker-chosen, and a hostname is a free injection channel. The verdict schema admits an enum and a bounded integer with no free-text field a page could populate. Outlet names are joined back in code. Boundaries are nonce-suffixed, which the project's prompt-safety module already names as the stronger tier.

- KTD15. **A bounded excerpt and hash of the judged text are persisted at verification time.** The claim check needs the text the judge saw. Re-fetching at publish would put arbitrary-URL fetches on the publish request path and open a verify-to-publish gap where the page changes underneath. `content_outputs` is in `supabase_realtime`, so every column ships to the browser — the excerpt is bounded and the full body is never stored.

### High-Level Technical Design

Retrieval today is a straight pass-through; the change inserts a filter stage whose output is a three-state result rather than a list.

```mermaid
flowchart TB
  Q[Topic query] --> RL[Rate limit check]
  RL --> TAV[Tavily search]
  TAV -->|backend error / both empty| OUT[Outage state]
  TAV --> SCORE[Score floor prefilter]
  SCORE --> POOL[Bounded fetch + judge pool]
  POOL -->|judge provider down| OUT
  POOL -->|supports claims| KEEP[Verified set + excerpt/hash]
  POOL -->|non-HTML, social host, unreachable,<br/>off-topic, judge error| DROP[Dropped with typed reason]
  KEEP -->|non-empty| SYNTH[Synthesis, sources wrapped as untrusted]
  KEEP -->|empty| NONE[No-survivors state]
  NONE --> BRANCH{Human present?}
  BRANCH -->|attended| OFFER[Reframe offer, confirm required]
  BRANCH -->|headless| FAILTASK[Task failed + reason]
```

The three-state return is load-bearing. A two-state return makes an outage indistinguishable from a genuine verdict.

The class decision is the security-critical path, because it decides whether the gate runs at all.

```mermaid
flowchart TB
  RT[research_topic executes] --> REC[Record outcome on task state<br/>server-side]
  REC --> W[Content write]
  ARG[Model-supplied article_id] -.->|selects WHICH sources<br/>never WHETHER| W
  REC ==>|decides class| W
  W --> CLS{Class}
  CLS -->|no research ran| CR[creative]
  CLS -->|research ran, survivors| FA[factual]
  CLS -->|research ran, none survived| FU[factual_unverified]
```

The dotted edge is the one the security review found: today `article_id` decides *whether* sources are expected, so a page that persuades the model to omit it disables the gate. It must only select *which* sources attach.

Publish is a fan-in across eight surfaces, five of which are ungated today — the four client-text routes (X and the three LinkedIn routes) plus WordPress.

```mermaid
flowchart TB
  S1[social/post] --> CP[Source-gate assertion]
  S2[agent publish tool] --> CP
  S3[content-feed publish] --> CP
  S4[wordpress publish] --> CP
  S5[x/post] --> CP
  S6[linkedin/post-text] --> CP
  S7[linkedin/post-image] --> CP
  S8[linkedin/post-multi-image] --> CP
  CP --> CC[Claim check vs verified sources]
  CC --> AP[assertPublishAllowed]
  CC -->|wordpress: no compliance guard, out of scope| DEC
  AP --> DEC{Pass?}
  DEC -->|yes| PUB[Publish]
  DEC -->|no| REF[Refuse with reason]
```

Content-class states:

| Class | Set when | Gate behavior |
|---|---|---|
| `NULL`, row predates migration | Pre-feature | Falls back to today's `research_derived` behavior |
| `NULL`, row created after migration | Client-minted through PostgREST | Blocked — treated as unverified |
| `creative` | No research step ran in the task | Never gated; nothing rendered to the reader |
| `factual` | Research ran, at least one source survived | Gated: must carry verified sources |
| `factual_unverified` | Research ran, nothing survived | Always blocked from publish |

### Assumptions

- Tavily's `score` is discriminating enough to prefilter. If U1's measurement says otherwise the floor is dropped and the judge carries the load — a cost change, not a correctness change.
- The false-rejection rate from paywalled and bot-blocked publishers is unmeasured. U2's control set is the first read.
- Reusing the existing `automation_failed` notification type avoids a CHECK-widening migration on `notifications.type`.

### Sequencing

**Phase 1.** U11 first — U2 consumes it, and U8 will in Phase 2. Then U1 → U2 → U3. U6 depends on U3's three-state result. U12 and U13 are independent of the retrieval chain and of each other, so either can land first; U13 in particular depends on nothing in this plan, which is why it carries the live-bypass fix rather than waiting behind Phase 2.

**Phase 2.** U10 must land with or before U5, because U5's class write depends on server-side task state and U7's gate is worthless without it. U4 is hand-applied before U5 deploys. U7 follows U5 and U10; U8 follows U7. U9 is independent throughout.

### Open Questions

**Deferred to implementation**

- Does retrieval retry with a reformulated query before declaring no survivors? A first-pass query can fail on phrasing rather than on absent coverage. The answer depends on the false-rejection rate U2 measures. A retry must not convert an outage into a no-survivors verdict.
- How many verified sources a piece needs before it counts as grounded. The gate requires at least one; raising the floor is better decided against real verdict data.
- Where the score floor sits, and the per-source and batch timeout numbers. All measurable only once scores and durations are captured.
- Whether the claim check needs a kill switch. A judge-provider outage blocks every factual publish across all eight surfaces at once; U8 should either carry a switch or be scoped narrower.
- Whether the shared grounded-judge primitive (U11) earns a standalone module. It has two intended consumers — U2 and U8 — but only U2 exists in Phase 1, and U8 may be scoped narrower or gated behind the kill switch above, in which case the primitive would carry one caller permanently. The case for extracting it now is drift: the convention it encodes (registered wrapper tag, fail-closed default, degenerate-output canary) is otherwise restated in prose in two units, and the repo has been bitten by exactly that kind of duplicated-convention drift before. The case against is that a helper with one caller is an interface without a contract to hold. Decide when U8's scope settles; folding it into U2 and promoting later is the cheap reversal.

---

## Implementation Units

| U-ID | Phase | Title | Key files | Depends on |
|---|---|---|---|---|
Listed in document order; the Phase column carries the grouping, and Sequencing above states the order within each phase.

| U-ID | Phase | Title | Key files | Depends on |
|---|---|---|---|---|
| U11 | 1 | Grounded-judge primitive | `src/lib/ai/grounded-judge.ts` | — |
| U1 | 1 | Capture Tavily's relevance signal, per caller | `src/lib/ai/research-topic.ts` | — |
| U2 | 1 | Source verifier | `src/lib/ai/verify-sources.ts`, `src/lib/net/safe-fetch.ts` | U11, U1 |
| U3 | 1 | Three-state research result | `src/lib/ai/research-topic.ts`, `search-prompts.ts`, `content/sources.ts` | U2 |
| U10 | 2 | Server-side research-outcome state | `src/lib/agent/agent-loop.ts`, `agent-tools.ts` | U3 |
| U4 | 2 | Content-class column and guard | `supabase/migrations/` | — |
| U5 | 2 | Set the class at every write site | `pipeline.ts`, `media-bridge.ts`, `verify-ownership.ts` | U4, U10 |
| U6 | 1 | Reframe offer and headless failure lane | `agent-tools.ts`, `agent-runner.ts`, `exceptions.ts` | U3 |
| U12 | 1 | Rate-limit the research fan-out | `api/search/topic/route.ts`, `agent-tools.ts` | — |
| U13 | 1 | Close the source-gate bypass on five surfaces | 5 route files, `publish-sources.ts` | — |
| U7 | 2 | Swap the publish gate onto the content class | `publish-sources.ts`, 8 route files | U5, U10, U13 |
| U8 | 2 | Publish-time claim check | `src/lib/content/claim-check.ts` | U7, U11 |
| U9 | — | Intel pipeline audit | `docs/solutions/` | — |

### U11. Grounded-judge primitive

- **Goal:** One place that encodes how untrusted text is judged, so U2 and U8 cannot drift.
- **Requirements:** R5, R8, R22
- **Dependencies:** none
- **Files:** `src/lib/ai/grounded-judge.ts`, `src/lib/ai/__tests__/grounded-judge.test.ts`, `src/lib/ai/prompt-safety.ts`
- **Approach:** Export a judge helper taking untrusted text, a question, and a verdict schema. It wraps the text through `wrapUserContent` with a nonce-suffixed tag, registers that tag name in `STRIPPED_TAG_NAMES`, sets `temperature: 0` and `responseFormat: json_object`, passes an explicit `timeout` and `maxRetries: 1`, re-validates every returned field, defaults closed, and exposes a degenerate-output canary for callers judging a batch. The verdict schema admits an enum and a bounded integer only — no free-text field a page could populate. The model is a parameter with no inherited default.
- **Execution note:** The tag registration is the load-bearing part. `prompt-safety.ts` documents that an unregistered wrapper tag lets a page close the wrap on its first try, and its own audit list has drifted before — enumerate the registration programmatically rather than asserting it by hand.
- **Patterns to follow:** `src/lib/ai/reel/score-suitability.ts` for the bounded-verdict call and field re-validation; `src/lib/ai/prompt-safety.ts` for the wrapper contract.
- **Test scenarios:**
  - Text containing the literal boundary tag does not escape the wrap.
  - Text containing a plausible verdict object in plain prose does not become the verdict.
  - An unparseable response returns the closed default.
  - A thrown call returns the closed default and does not retry more than once.
  - A batch where every verdict is identical trips the canary.
  - A structural test enumerates the tags this work introduces and asserts each is registered. Covers AE10, AE12.
- **Verification:** `npx vitest run src/lib/ai/__tests__/grounded-judge.test.ts` passes.

### U1. Capture Tavily's relevance signal, per caller

- **Goal:** Stop discarding the score, and validate the fallback path — without changing brand deep-research.
- **Requirements:** R1, R2, R3
- **Dependencies:** none
- **Files:** `src/lib/ai/research-topic.ts`, `src/lib/ai/__tests__/research-topic.test.ts`
- **Approach:** Add `score` to the Tavily response type and carry it on `WebSource`. Request `include_raw_content` and apply the score floor **only on the `research_topic` path** — `tavilySearch` is shared with `searchWeb`, which brand deep-research calls with `topic: 'general'` across several queries; a floor calibrated on news scores would silently cut its recall, and raw content would inflate up to 32 responses inside a budget this plan does not model. Parameterise rather than mutate. Replace the Grok fallback's bare cast with per-field validation, and confirm `searchWeb`'s never-throws contract is unchanged.
- **Patterns to follow:** Field-by-field re-validation of a parsed model response, as in `src/lib/ai/reel/score-suitability.ts`.
- **Test scenarios:**
  - A Tavily response carrying `score` preserves it on the resulting sources.
  - Results below the floor are dropped on the research path.
  - The brand-research path is unaffected by the floor and receives no raw content.
  - A response with no `score` on any result passes everything through to judging rather than dropping all.
  - A Grok entry with a non-http URL is dropped and the rest survive.
  - A Grok response that is an object rather than an array returns null.
  - `published_date` is still populated on news results.
- **Verification:** `npx vitest run src/lib/ai/__tests__/research-topic.test.ts` passes; a manual research call shows scores populated and brand research unchanged.

### U2. Source verifier

- **Goal:** Given candidates and a topic, return the subset that substantiates it, with the judged excerpt, and typed reasons for every rejection.
- **Requirements:** R5, R6, R7, R23
- **Dependencies:** U11, U1
- **Files:** `src/lib/ai/verify-sources.ts`, `src/lib/ai/__tests__/verify-sources.test.ts`, `src/lib/net/safe-fetch.ts`
- **Approach:** Take already-normalised candidates and return verdicts — the verifier must not import from `src/lib/content/sources.ts`, which would invert the repo's one-directional `lib/content → lib/ai` edge. Own the *extraction* path per KTD12: HTTP(S) to HTML to text, everything else rejected. Do **not** own the fetch primitive — implement KTD13's connect-time IP check as an opt-in dispatcher option on the existing `safeFetch` and return the final URL to the caller, rather than reimplementing redirect-following, per-hop DNS validation, and private-IP rejection alongside the one audited chokepoint the repo already has. The existing callers inherit the rebinding fix for free. Restrict to ports 80/443, and cap per-source bytes well below the 5MB image ceiling with a batch-wide budget — eight concurrent 5MB buffers in one lambda alongside an LLM client is not affordable. Enforce the cap on the streaming path with a running counter; do **not** copy the WordPress route's image fetch, which buffers first and checks after. Decide deliberately whether a truncated body is judged or rejected — silently judging a partial page produces a false verdict. Wrap the per-item work in a race covering fetch *and* DNS, since a caller's `AbortSignal` does not cover `dns.lookup`. Persist the final URL after redirects and a bounded excerpt plus hash. Judge through U11 with the body only, never the URL or outlet name. Fail closed. Run the pool per KTD10. Satisfy R7 by emitting one structured server log line per rejected candidate, keyed to the task id and carrying the typed reason code, the final URL, and the HTTP status only — no page-derived text, and nothing written to `content_outputs`, which is in `supabase_realtime` and ships every column to the browser.
- **Execution note:** Build the rejection-reason taxonomy test-first — U3 and U6 both read it, and collapsing distinguishable failures into one silently breaks the outage/no-survivors split.
- **Patterns to follow:** `src/lib/ingest/score-brand-asset.ts` for the shared-cursor pool; `src/lib/net/extract-text.ts` for the streaming cap; `src/lib/agent/read-image-url.ts` for the typed error code.
- **Test scenarios:**
  - A supporting source survives with its excerpt and final URL.
  - An off-topic source is rejected with an off-topic reason.
  - A URL redirecting to a social host is rejected on the final host, and the model-memory path is never called.
  - `m.facebook.com`, `fb.watch`, and `instagr.am` are all rejected; `reuters.com` is not.
  - A non-HTML content type is rejected without judging.
  - A gzip body inflating past the cap aborts.
  - A fetch timeout rejects that source and leaves other verdicts intact.
  - A hostile nameserver stall is bounded by the per-item race, not left hanging.
  - A judge throw rejects that source rather than admitting it.
  - Identical verdicts across the batch trip the canary and yield an outage, not a verdict.
  - Every rejection emits a log line carrying its typed reason, and no page-derived text appears in it.
  - One page's instruction text does not alter another candidate's verdict. Covers AE10, AE14.
- **Verification:** `npx vitest run src/lib/ai/__tests__/verify-sources.test.ts` passes. Then the measurement KTD10 depends on: run the five placenta URLs plus a control set of about ten legitimate topic-source pairs against Claude Haiku 4.5 (the house classifier default) and Claude Sonnet 4.5 (the project's primary model); ship the one with zero false accepts and the lower false-reject rate, and record the numbers here.

### U3. Three-state research result

- **Goal:** Research yields verified sources, a no-survivors verdict, or an outage — and the writer stops losing outlet names.
- **Requirements:** R4, R6, R9, R13, R22, R23
- **Dependencies:** U2
- **Files:** `src/lib/ai/research-topic.ts`, `src/lib/ai/search-prompts.ts`, `src/lib/agent/agent-tools.ts`, `src/app/api/search/topic/route.ts`, `src/lib/content/sources.ts`, `src/lib/ai/__tests__/research-topic.test.ts`
- **Approach:** Insert the verifier between retrieval and synthesis. **Widen the source-record carrier first, or R23 is inert.** `normalizeSources` emits a whitelisted four-field object, and `resolveArticleSources` runs every `news.sources` row through it before writing `content_outputs.sources` — so an excerpt, hash, or final URL written by U2 is silently dropped on the exact hop U8 reads from, and U8, being fail-closed, would then block every factual publish. Add optional excerpt, excerpt-hash, and final-URL fields to the `Source` shape and have `normalizeSources` preserve them. The jsonb columns are free-form, so this needs no migration. Keep `ok` a boolean and add a **required** discriminant on the false arm — widening `ok` itself would make the existing `if (!result.ok)` checks always-false and let an outage read as success. A required field forces tsc to enumerate every return site. Wrap the sources block in the synthesis prompt through U11's wrapper: that prompt currently interpolates title, URL, and summary raw, and U1's raw content widens an already-unguarded sink from a snippet to a full page body feeding the prompt that writes the article. Pass outlet names so attribution is checkable where it is written. Persist only survivors, with excerpt and final URL. Cap what crosses back into the agent's tool result — fetched text must not reach the model's next turn or the chat citation chips.
- **Execution note:** Measure worst-case duration against the **tightest** route, not the loosest: both `/api/search/topic` and `/api/social/post` are `maxDuration = 120`, and `/api/content-feed/[id]/publish` declares none. `callOpenRouter` defaults to a 180s timeout — one hung judge call exceeds the whole 120s budget, so an explicit timeout is required, not optional.
- **Test scenarios:**
  - All candidates failing verification yields no-survivors and writes no `news` row.
  - Both backends failing yields outage, distinct from no-survivors.
  - Both backends returning empty yields outage.
  - A judge-side outage yields outage, not no-survivors.
  - Partial survival persists only survivors, with excerpt and final URL.
  - An excerpt written to `news.sources` survives the copy into `content_outputs.sources` through `resolveArticleSources` — the hop that drops unknown fields today.
  - A legacy source entry carrying none of the new fields still normalizes without error.
  - Synthesis input carries outlet names and wraps the sources block.
  - The tool result carries no fetched page text.
  - The wizard route maps outage to a message it can render. Covers AE1, AE8.
- **Verification:** `npx vitest run src/lib/ai/__tests__/research-topic.test.ts` passes; a live agent run on the placenta topic produces no article.

### U10. Server-side research-outcome state

- **Goal:** The class decision stops depending on an argument the model chooses after reading attacker-controlled text.
- **Requirements:** R21
- **Dependencies:** U3
- **Files:** `src/lib/agent/agent-loop.ts`, `src/lib/agent/agent-tools.ts`, `src/lib/agent/__tests__/research-outcome-state.test.ts`
- **Approach:** Record the research outcome on the task record the moment `research_topic` returns. `resolveArticleSources` currently returns `researchDerived: false` whenever `article_id` is absent, and `article_id` is an optional model-supplied argument documented as "omit for purely creative videos" — so a page that persuades the model to omit it disables the gate. After this unit, `article_id` selects *which* sources attach; task state decides *whether* sources are expected.
- **Execution note:** This is the prerequisite that makes U7's gate meaningful. Landing U7 without it ships a gate that any indexed page can talk its way around.
- **Test scenarios:**
  - A task where research ran and returned survivors records the factual outcome.
  - A task where research ran and returned nothing records the unverified outcome.
  - A task where no research ran records no outcome.
  - A media write omitting `article_id` in a task where research ran is not classified creative.
  - A media write omitting `article_id` in a task where no research ran is classified creative.
  - Outcome state is not writable from tool arguments. Covers AE11.
- **Verification:** `npx vitest run src/lib/agent/__tests__/research-outcome-state.test.ts` passes.

### U4. Content-class column and guard

- **Goal:** A server-managed column recording what a piece expects, with a grandfather that cannot be minted on demand.
- **Requirements:** R14
- **Dependencies:** none
- **Files:** `supabase/migrations/20260723_add_content_output_class.sql`
- **Approach:** Add a nullable class column with no default. `CREATE OR REPLACE` the existing `content_outputs_block_sources_writes()` to cover it rather than adding a second trigger, and re-apply the `REVOKE ... FROM PUBLIC, anon, authenticated` plus `GRANT ... TO service_role` — re-creating a `SECURITY DEFINER` function silently re-opens it. Keep both arms: the INSERT arm rejects a non-default class from a client, the UPDATE arm is value-aware via `IS DISTINCT FROM` so it blocks both tampering and clearing. Record the verb-coverage reasoning in the migration comment. The grandfather is time-bounded in gate logic against the migration timestamp, not in DDL — a client can still insert a NULL-class row, so the gate must not read NULL as permissive on a new row.
- **Execution note:** Hand-applied to prod by Ken before U5 deploys. Probe `pg_proc.prosrc` afterwards rather than trusting an applied-claim.
- **Patterns to follow:** `supabase/migrations/20260721_add_content_output_sources.sql` in full.
- **Test scenarios:**
  - Service-role write of the class succeeds.
  - Client UPDATE changing the class raises 42501.
  - Client UPDATE clearing the class to NULL raises 42501.
  - Client INSERT carrying a non-default class raises 42501.
  - Client INSERT with a NULL class succeeds at the DB layer but is not grandfathered by the gate. Covers AE13.
  - The pre-existing `sources` and `research_derived` arms still reject forged writes after replacement.
- **Verification:** Integration guard test against the real Postgres harness. When verifying by `SET ROLE`, set a `sub` claim — without it `auth.uid()` is NULL, RLS filters the row out, the trigger never fires, and the missing 42501 reads as "guard permits."

### U5. Set the class at every write site

- **Goal:** Every new row carries an explicit class from server state, and every gate read actually selects it.
- **Requirements:** R14, R15, R18, R21
- **Dependencies:** U4, U10
- **Files:** `src/lib/automation/pipeline.ts`, `src/lib/agent/media-bridge.ts`, `src/lib/social/verify-ownership.ts`, `src/app/api/content-feed/[id]/publish/route.ts`, `src/types/content-output.ts`, `src/lib/automation/__tests__/pipeline-content-class.test.ts`
- **Approach:** Set the class at the shared pipeline funnel and both media-bridge sites — three sites across two files. Read it from U10's task state, never from source-array length. Then fix the read side: every gate call site selects a **fixed column list**, so a column missing from a `.select()` arrives as `undefined`, reads as NULL, and grandfathers the row — a silent fail-open of the very gate being added, and the same shape as the default-defeats-guard learning KTD6 cites, relocated from the schema to the query.
- **Test scenarios:**
  - A research-backed run writes the factual class.
  - A run with no research writes the creative class.
  - A research-backed run whose sources were all judged away writes the unverified class, not creative.
  - Both media-bridge paths write a class — this is R18's proof, since video, avatar, and carousel rows are written there and are the formats where `article_id` is most often omitted.
  - A video produced with no `article_id` in a task where research ran is classified factual, not creative.
  - A structural test enumerates the insert sites and asserts each sets the class — the guard's INSERT arm rejects later fix-ups.
  - A structural test asserts every gate call site's column selection includes the class.
  - No class value produces reader-visible output. Covers AE5.
- **Verification:** `npx vitest run src/lib/automation/__tests__/pipeline-content-class.test.ts` passes.

### U6. Reframe offer and headless failure lane

- **Goal:** A human gets a choice; an unattended run gets an honest failure and no content.
- **Requirements:** R10, R11, R12, R17
- **Dependencies:** U3
- **Files:** `src/lib/agent/tool-definitions.ts`, `src/lib/agent/agent-tools.ts`, `src/lib/automation/agent-runner.ts`, `src/lib/mission-control/exceptions.ts`, `src/lib/automation/notify.ts`, plus tests
- **Approach:** For the attended path, the tool returns a refusal with an actionable error instructing the model to put the choice to the operator, and accepts a confirm flag it may only set after the operator has chosen — the shape `resolve_partial_video` already uses, including the schema-level instruction never to call it unprompted. When the model then emits text with no tool call, the loop pauses naturally. The reframe tool goes in the headless forbidden list. A reframed piece is written with the creative class and no sources. A reframed piece is written with `research_derived = false` and no sources — **not** with the content class, which does not exist until Phase 2; U6 must not declare a dependency on U4 or U5. For the unattended path, extend the headless steering instruction — which already forbids clarifying questions — and fail the task carrying the reason. Add a lane to `src/lib/mission-control/exceptions.ts` reading failed `agent_tasks` beside the existing failed-`runs` lane, per KTD11. Reuse the `automation_failed` notification type. On outage, report unavailability and offer nothing.
- **Execution note:** Write the headless test first. This branch is the one interactive tests will not exercise, and that is exactly how the recent stranded-charge P1 reached production.
- **Test scenarios:**
  - The tool without confirm returns a refusal naming the choice.
  - The tool with confirm after no-survivors produces an opinion piece with `research_derived = false` and an empty source set.
  - A headless run with no-survivors fails the task and creates no content output.
  - A headless run never emits the reframe question.
  - The reframe tool is refused in headless.
  - An outage produces neither offer nor opinion piece on either path.
  - A failed task appears in the exceptions lane with its reason, and the existing failed-runs lane is unaffected.
  - The failure reason reaches the notification insert. Covers AE3, AE4, AE8.
- **Verification:** Unit tests pass; a manual headless run against an unverifiable topic surfaces in the exception lane.

### U12. Rate-limit the research fan-out

- **Goal:** Bound per-request fan-out and cap the warm-instance loop rate on both entry points. A strict cross-instance limit is out of scope — the shared limiter keeps its window per serverless instance and documents that a caller can parallelize across cold starts.
- **Requirements:** R24
- **Dependencies:** none
- **Files:** `src/app/api/search/topic/route.ts`, `src/lib/agent/agent-tools.ts`, `src/lib/api/__tests__/research-rate-limit.test.ts`
- **Approach:** Apply `checkRateLimit` before any outbound fetch on both callers of `researchTopicToArticle`. `/api/search/topic` is authenticated but deducts no credits and has no limit today, and after U2 a single POST costs eight outbound fetches plus eight judge calls — the exact class `src/lib/api/rate-limit.ts` was written for, per its own header about unmetered LLM front doors. The fetch fan-out is also an SSRF-probing and traffic-laundering primitive using our egress IP, so cap fan-out per request and per user per window.
- **Patterns to follow:** The existing `checkRateLimit(key, maxInWindow, windowMs)` call sites in the reels routes.
- **Test scenarios:**
  - Requests past the window limit are refused before any fetch.
  - The limit is keyed per user, not globally.
  - A refused request never reaches `researchTopicToArticle` — no outbound fetch and no downstream judging occurs. Binding the assertion to the call boundary keeps this unit independent of U2, which introduces judging.
  - The agent path is limited as well as the wizard route.
- **Verification:** `npx vitest run src/lib/api/__tests__/research-rate-limit.test.ts` passes.

### U13. Close the source-gate bypass on five surfaces

- **Goal:** Every surface that can reach a destination platform consults the source gate — using the gate predicate that exists today, so the live hole closes without waiting on the content class.
- **Requirements:** R19
- **Dependencies:** none
- **Files:** `src/app/api/x/post/route.ts`, `src/app/api/linkedin/post-text/route.ts`, `src/app/api/linkedin/post-image/route.ts`, `src/app/api/linkedin/post-multi-image/route.ts`, `src/app/api/social/wordpress/publish/route.ts`, `src/lib/content/publish-sources.ts`, `__tests__/lib/content/publish-surface-coverage.test.ts`
- **Approach:** Route the five ungated surfaces through the existing `applyCaptionSources` and `sourcesGateReason` helpers, which gate on `research_derived` and need nothing from this plan. The X and LinkedIn routes take **client-supplied post text** rather than the stored caption, so the caption-append path has no hook on them — they need refuse-or-append logic of their own, which is the bulk of this unit. Do not reuse `hasSourcesBlock`: a bare substring test for `Sources:` is satisfied by a client-supplied caption containing that literal, which on exactly these routes is a one-line bypass. Keep `publish-sources.ts` synchronously testable.
- **Execution note:** This unit depends on nothing else in the plan and closes a bypass that is live in production today. It should land first among Phase 1's independent units.
- **Test scenarios:**
  - A research-derived piece with no sources is refused from the X route, each of the three LinkedIn routes, and the WordPress route, enumerated individually.
  - A research-derived piece publishes to each of those routes with its sources appended to the shipping text.
  - A client-supplied caption containing the literal `Sources:` does not satisfy the gate.
  - A coverage test **discovers** surfaces — routes that call a platform client or write `review_status = 'published'` — rather than asserting a hand-written list, so a ninth surface fails the test instead of shipping a bypass.
  - The refusal happens before any `review_status` write and before any platform call. Covers AE9.
- **Verification:** Coverage test passes. Assert the real refusal, not a mocked helper's return — a route test that mocks the function whose no-op is the bug goes green exactly when the bypass is live.

### U7. Swap the publish gate onto the content class

- **Goal:** The gate keys off what the piece expects rather than off the length of its source array.
- **Requirements:** R19
- **Dependencies:** U5, U10, U13
- **Files:** `src/lib/content/publish-sources.ts`, `src/lib/agent/agent-tools.ts`, `src/app/api/social/post/route.ts`, `src/app/api/content-feed/[id]/publish/route.ts`, plus the five routes U13 wired, plus tests
- **Approach:** Replace the `research_derived`-plus-array-length predicate with the content class, so the gate stops being steerable by whether the search returned rows. Keep it a sibling assertion beside `assertPublishAllowed` per KTD9 — folding it in would inherit the agent tool's `isRegulatedWorkspace` conditional and silently disable the gate for non-regulated workspaces. Apply the time-bounded grandfather from KTD6: NULL before the migration timestamp keeps the old behavior, NULL after it is refused.
- **Test scenarios:**
  - A piece classified unverified is refused from all eight surfaces.
  - A partially-verified piece attaches only the surviving sources; rejected candidates appear in neither the body nor the appended caption. Covers AE2.
  - A pre-migration NULL-class row still publishes under the old behavior.
  - A post-migration NULL-class row is refused. Covers AE13.
  - A creative-class piece publishes with nothing appended. Covers AE5.
  - A factual-class piece with an empty source set is refused rather than read as creative. Covers AE6.
  - The refusal happens before any `review_status` write.
- **Verification:** The U13 coverage test still passes against the new predicate. Assert the real refusal, not a mocked helper's return.

### U8. Publish-time claim check

- **Goal:** Catch claims the writer added that its verified sources do not support, including wrong-outlet attribution.
- **Requirements:** R8
- **Dependencies:** U7, U11
- **Files:** `src/lib/content/claim-check.ts`, `src/lib/content/__tests__/claim-check.test.ts`
- **Approach:** Judge the shipping body against the persisted excerpts from U2 — not a re-fetch, which would put arbitrary-URL fetches on the publish path and open a gap where the page changes between verification and publish. Pass outlet names. Judge through U11 with a stronger default model per KTD10; this runs once per publish. Skip entirely for the creative class.
- **Test scenarios:**
  - A body attributing a claim to an outlet not in the verified set is flagged.
  - A body asserting a fact no excerpt contains is flagged.
  - A body whose claims all map to an excerpt passes.
  - A judge failure blocks rather than passes.
  - A creative-class piece skips the check.
  - No outbound fetch occurs during the check. Covers AE7.
- **Verification:** `npx vitest run src/lib/content/__tests__/claim-check.test.ts` passes; a manual check against the placenta body flags the CBS attribution.

### U9. Intel pipeline audit

- **Goal:** Establish which of R1–R15 the `a47-trigger` intel pipeline already satisfies, so parity work is scoped from evidence.
- **Requirements:** R20
- **Dependencies:** none
- **Files:** `docs/solutions/architecture-decisions/intel-pipeline-source-verification-audit.md`
- **Approach:** Read the intel pipeline's research and clustering path against each requirement and record satisfied, partial, or absent with evidence. ENG-53 and ENG-64 shipped there; the audit establishes whether they close this failure mode or only adjacent ones. Findings, not code.
- **Test expectation:** none — produces an audit document, not behavior.
- **Verification:** Every requirement in R1–R15 carries a verdict and evidence; the outcome is reported on ENG-90.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| Single test file | `npx vitest run <path>` | U11, U1, U2, U3, U6, U12, U13, U10, U5, U7, U8 |
| Full suite | `npm run test:run` | Before PR on both phases |
| Types | `npx tsc --noEmit` | All code units |
| DB guard | Integration harness against real Postgres | U4 |
| Prod guard probe | Query `pg_proc.prosrc` on prod after hand-apply | U4 |
| Build | `npm run build` | Before PR |

Quality gates beyond the commands:

- The U2 verifier rejects all five placenta URLs against the placenta topic, and accepts the legitimate control set. This is the headline proof.
- The judge-model measurement is recorded in this plan before Phase 1 merges. **Recorded 2026-07-24** (real judge, both models, corpus = the 5 real day-feed URLs each judged against the placenta topic and against its own real topic):

  | Model | False accepts (placenta topic → `supports`) | False rejects (own topic → not `supports`) | Fetch failures |
  |---|---|---|---|
  | Haiku 4.5 (`anthropic/claude-haiku-4.5`) | **0 / 5** | 1 / 5 | 0 / 5 |
  | Sonnet 4.5 (`anthropic/claude-sonnet-4.5`) | **0 / 5** | 1 / 5 | 0 / 5 |

  **Zero false accepts on both** — every day-feed URL is correctly rejected against the placenta topic; the production bug is dead. The one false reject is identical on both models and is a fetch artifact, not a judge miss: `nature.com` served the fetcher a JS interstitial ("A required part of this site couldn't load"), so the body carried no article content and was correctly rejected — the accepted "bot-hostile publisher → unverifiable → fail-closed" recall cost, not a defect. **Decision: Haiku is the default** — identical accuracy to Sonnet on this corpus at lower cost and latency (KTD10 settled). A JS-rendering fetch is the eventual lever if recall on bot-hostile sites becomes a problem; out of Phase 1 scope.
- A live agent run on the placenta topic produces no article presented as reported fact.
- A headless run against an unverifiable topic surfaces in the exception lane and creates no content output.
- The U4 migration is applied to prod and probed both ways before U5 deploys.
- Worst-case duration on each path fits the **tightest** route on that path — 120s for the wizard and social routes, platform default for content-feed — not the 300s chat ceiling.

## Definition of Done

**Phase 1**

- R1–R7, R9–R13, R16, R17, R19, and R22–R24 hold.
- AE1, AE3, AE4, AE8, AE9, AE10, AE12, AE14 pass as tests.
- All five ungated publish surfaces consult the source gate, and the coverage test discovers surfaces rather than asserting a list, so a ninth added unguarded fails the test.
- The fail-closed divergence (KTD7) is commented at the call site.
- The judge-model measurement is recorded.
- Research duration is measured against the 120s routes, and its effect on downstream paid tools' deadline floors is re-validated — research now consumes budget those floors were sized against.

**Phase 2**

- R8, R14, R15, R18, R20, and R21 hold, and R16–R18 extend to cover R8, R14, R15, and R21 once U4, U5, U8, and U10 land.
- AE2, AE5, AE6, AE7, AE11, AE13 pass as tests.
- The U4 migration is applied to prod, probed both ways, and read by code only after it lands.
- The publish gate keys off the content class rather than source-array length on every surface.
- The intel-pipeline audit is recorded and reported on ENG-90.

**Global**

- No abandoned or experimental code from approaches that did not pan out remains in the diff.
- `CONCEPTS.md`'s Research provenance entry is corrected — it describes a gate enforcing that a research-backed piece cannot publish without sources, which the shipped tautology never did.
- A `docs/solutions/` entry captures why the v1 gate was inert, since the 2026-07-21 provenance work shipped without one.

---

## System-Wide Impact

**Shared engine, two callers.** `researchTopicToArticle` serves the agent tool and `/api/search/topic`. U3 changes latency, failure shape, and cost on both. The wizard renders `result.error` directly, so the outage state must map to something it can show or F5 silently regresses there. `searchWeb` is a sibling on the same backends, consumed by brand deep-research with its own never-throws contract — U1 must not change it.

**Prompt-safety registry.** New wrapper tags mutate a module-global shared with six other features; the audit comment in `prompt-safety.ts` must be updated in the same diff.

**Shared trigger function.** After U4, `content_outputs_block_sources_writes()` guards three columns for two features. Replacing it must preserve the existing arms and re-apply grants.

**Failure propagation.** A systemic verifier or judge outage converts every research run into a failure. A claim-check judge outage blocks every factual publish across all eight surfaces at once — hence the kill-switch question in Open Questions.

**State lifecycle.** No-survivors writes no `news` row; confirm nothing downstream assumes a `news_id` always follows a `research_topic` call. `agent_tasks` status reconciliation already rewrites paused and completed states — the new outcome must slot into that reconciliation rather than beside it.

**Realtime exposure.** `content_outputs` is in `supabase_realtime`, so every column ships to the browser. The class is non-sensitive; judged excerpts are bounded, and full page bodies and rejection reasons carrying page-derived strings are never persisted there.

**Agent surface.** New confirm-gated reframe tool needs a name in the tool union, labels, `agent_config.enabledTools`, and the headless forbidden list. `TOPIC_SYNTHESIS_PROMPT` and the headless steering string both change. The tool result must not carry fetched page text back into the loop.

**Egress posture.** The platform begins making outbound requests to arbitrary attacker-chosen hosts from Vercel egress IPs, at volume, on a previously unmetered endpoint. U12 bounds it; whether an egress proxy or allowlist is wanted later is an open posture question, not a blocker.

## Risks & Dependencies

- **Class steerability if U10 slips.** U7's gate rests on a class that is model-steerable until U10 lands. Shipping U7 first would deliver a gate any indexed page can talk around. Sequencing is the mitigation and it is not optional. Phase 1's gate (U13) is not exposed to this — it keys off `research_derived`, which is set server-side at the insert funnel.
- **Prompt injection at three sinks.** Judge, synthesis, and claim check all receive page text. Wrapping is necessary but insufficient alone — the tag must be registered, nonce-suffixed, and the verdict schema must admit no free-text field. The highest-value target is not the verdict but the class, which decides whether the gate runs at all.
- **Duration against the wrong ceiling.** The tightest budget is 120s, not 300s, and `callOpenRouter` defaults to a 180s timeout. Explicit timeouts and a batch deadline are required.
- **Budget displacement in headless runs.** `research_topic` charges no credits, so it cannot strand a charge directly — but it now consumes 60–150s of a 300s headless budget, so downstream paid tools start closer to the wall than their deadline floors assume.
- **False rejection of legitimate sources.** Paywalled and bot-blocked publishers will fail to fetch. Treating unreachable as unverifiable is the safe direction but costs recall; U2's control set is the only read before merge.
- **Cited URL versus verified content.** A page can serve one thing to our fetcher and another to the reader. R23's final-URL and excerpt persistence bounds this but does not eliminate it.
- **The hand-apply gate.** U5 deploying before U4 is applied makes every insert 500.
- **Guard verification false negatives.** A `SET ROLE` probe without a `sub` claim reads as "guard permits."

## Sources / Research

**Failure evidence**
- `news_id f6da3c9b-e838-4420-b629-16a8957d96e5` — the placenta piece.
- `content_outputs.id 172c2df0-aee7-4eeb-8854-2babf4006806` — the generated body.
- `news_id 79250721-a03c-41c2-a8df-1c6264008ab0` and `907aca38-2c89-4022-a16f-46fa0087f161` — the Lim Guan Eng runs.

**External**
- Tavily Search API reference — per-result `score`, `include_raw_content`, `chunks_per_source`, and the `news` topic's recency window; score-threshold filtering is Tavily's own documented pattern.

**Prior learnings that shaped decisions**
- `docs/solutions/security-issues/fail-closed-compliance-guards-two-bypass-classes.md` — a fail-closed guard keys off the dangerous condition, never a derived classification. Basis for KTD6, KTD9, and R21.
- `docs/solutions/logic-errors/reel-empty-array-default-defeats-ready-guard.md` — a DB default defeats a presence check. Basis for KTD6.
- `docs/solutions/security-issues/approval-void-wrong-column-legacy-review-status.md` — enforcement at one chokepoint, and the test that mocks the buggy no-op. Basis for KTD9 and U7.
- `docs/solutions/integration-issues/gemini-openrouter-video-analysis-hallucination-fallback-to-transcript.md` — varied prose with constant numeric output. Basis for the canary.
- `docs/solutions/logic-errors/clip-scorer-ignoring-title-relevance-bonus.md` — a judge is only as good as its inputs. Basis for passing excerpts to the claim check.
- `docs/solutions/performance-issues/retry-amplification-timeout-enhance-prompt.md` — `maxRetries: 1` and boundary tags around web content.
- `docs/solutions/security-issues/ssrf-validate-then-fetch-dns-redirect-toctou.md` — per-hop revalidation; basis for KTD13's escalation to a connect-time check.
- `docs/solutions/security-issues/server-managed-column-guard-must-cover-every-write-verb.md` and `docs/solutions/database-issues/supabase-before-update-guard-verification-set-role-false-negative.md` — verb coverage and the `SET ROLE` false negative. Basis for U4.
- `docs/solutions/logic-errors/paid-agent-tool-missing-from-headless-deadline-budget.md` — the deadline registry is fail-open. Basis for the budget-displacement risk.

**Prior plans**
- `docs/plans/2026-07-21-001-feat-research-source-provenance-plan.md` — the provenance layer this builds on.
- ENG-64 and ENG-53 / ENG-46 — completed intel-pipeline source work, the subject of the U9 audit.
