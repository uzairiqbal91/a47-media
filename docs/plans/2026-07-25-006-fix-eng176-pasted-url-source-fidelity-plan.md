---
title: Pasted URL Source Fidelity - Plan
type: fix
date: 2026-07-25
topic: eng176-pasted-url-source-fidelity
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Pasted URL Source Fidelity - Plan

## Goal Capsule

- **Objective:** When an operator pastes a URL into workspace chat, the content produced from it cites that URL as a source we actually read — or no content is produced at all.
- **Product authority:** The operator's pasted URL outranks anything retrieval finds. It is pinned into the cited source set, never displaced, never silently replaced by a search result.
- **Open blockers:** None.
- **Execution profile:** Test-first on every guard and budget unit — each one exists because a silent failure already shipped, so the failing test comes before the fix. `U2` is an external adapter: pin a recorded response fixture rather than hitting the live endpoint in tests.
- **Landing strategy:** Two PRs, in order — see Delivery. PR 1 (`U1`, `U4`, `U5`, `U6`, `U7`) closes silent substitution and changes no trust boundary. PR 2 (`U9`, `U2`, `U3`, `U8`) is the trust-boundary change and fixes the reported x.com case. Do not reorder them: the exemption must not land before the corroboration rule that governs it.
- **Stop conditions:** Stop and ask if closing the silent-substitution path would require changing what `verifySources` does for search-supplied candidates, if the pinned-source budget cannot hold `n ≤ 5` byte-identical to today, or if the X syndication endpoint's shape has changed from what `U2`'s fixture records.
- **Tail ownership:** No migration. `news.source_type` is plain `text` and the `news` table carries no CHECK constraints (verified against prod 2026-07-25), so a new value inserts without DDL. Local vitest, `tsc --noEmit`, and Vercel are the gates; GitHub Actions is billing-blocked and its red is expected.

---

## Product Contract

### Summary

A pasted URL becomes a real, cited source: read by our own fetch, pinned into `news.sources` so retrieval can never displace it, and followed one hop when the page is a pointer rather than the content. When a URL genuinely cannot be read, the turn refuses and names what it could not get instead of quietly researching the topic instead.

### Problem Frame

Operators paste links constantly, and today the platform honors almost none of them. Across all workspaces, 25 chat messages have carried a URL. Seven were YouTube links, which `watch_video` handles. The other 18 were not read.

Those 18 split into two failure modes, and the one nobody reported is the dangerous one.

Five pastes — x.com, instagram.com, vimeo.com — produced an honest refusal. The agent said it could not read the link and asked for the text. Annoying, visible, safe. This is the failure that prompted this work: on 2026-07-25 at 16:10Z an operator in workspace `2526fc16-6d08-487a-80ec-805b88d9845f` asked for a how-to article from an x.com post; the agent tried `read_image_url`, received `not_an_image` against 246 KB of JavaScript shell, and gave up. No credit was charged, because `rehostExternalImage` runs before the credit deduction.

The other 13 pastes — every news-article host — produced no refusal at all. The agent replied *"Let me first research this topic"*, discarded the URL, invented a search query from it, and called `research_topic`. The operator believes the article was read. It never was. Whether their article ends up cited is luck: when an operator pasted `thestar.com.my/…/former-minister-idris-jala-diagnosed-with-stage-3c-lung-cancer`, the resulting piece cited `google.com` and `nst.com.my` — a search-results page and a different outlet, on a named living person's cancer diagnosis. When another pasted five `undp.org` URLs and wrote *"every claim attributed to your specified sources"*, the piece cited `undp.org`, but nothing confirms those five pages were the ones read.

No silently-substituted output has reached a live platform. Every affected row sits at `pending_review` or `approved`; every `posted: true` row came from a plain topic request. The exposure is forward-looking, not historical.

The cost shape is trust. An operator who pastes a source is making an editorial decision about provenance, and the platform currently overrides that decision without telling them. ENG-170 spent a whole unit making the writer read the string the gate judges; this is the same class of defect one layer earlier — the operator names the corpus, and the corpus is swapped underneath them.

### Key Decisions

- KTD1. **Any pasted URL, with social as a sub-case.** v1 reads ordinary web pages and social posts through one path, rather than shipping a social-only reader. Ordinary pages are the easier half and the larger half: news-article URLs are 48% of all pastes against x.com's 8%, and they fail invisibly while social fails visibly. (session-settled: user-directed — chosen over an X-first v1: the reported symptom is the smaller and safer half of the problem.)

- KTD2. **The operator's URL is always cited.** If content ships, the pasted URL is in its cited sources. This is an invariant, not a preference — retrieval may add to the cited set but may never displace an operator URL from it. (session-settled: user-directed — chosen over treating the URL as one search candidate among many: a URL the operator can be told was "considered" is the defect, not the fix.)

- KTD3. **Unreadable means nothing ships.** KTD2 plus the refusal rule combine into a stricter outcome than either alone: with no excerpt there is no evidence to cite, so the turn produces no content rather than a piece citing something we did not read. There is no degraded path and no fallback to searching the topic. (session-settled: user-approved — the agent derived this corollary and the user affirmed it.)

- KTD4. **Fix the tool the agent already reaches for; do not add a reader beside it.** URLs enter through the existing research path, and a guard makes a URL-derived `topic` argument unavailable. A new tool would be opt-in while the defect is a default — the agent called `research_topic` on 13 of 13 news pastes, so widening that tool removes the misroute without teaching the model anything new. (session-settled: user-directed — chosen over a separate `read_url` tool: adding a capability leaves silent substitution as the default.)

- KTD5. **A turn that carries a URL must resolve it before drafting.** Detection happens at turn start and is cheap; fetching stays inside the tool where source-intent is known. Together these make KTD2 structural rather than instructed — the model cannot reach a drafting tool while a source URL sits unresolved. (session-settled: user-directed — chosen over guard-only enforcement: the measured failure is the model electing not to read.)

- KTD6. **Follow the post's outbound link, unconditionally.** A newsworthy post is usually a pointer, so the destination is read as a second source whenever the post carries one. No thinness threshold decides whether to follow: ENG-170 KTD5 deliberately rejected thinness thresholds, and reintroducing one here to gate link-following would fight that decision. (session-settled: user-directed — chosen over post-text-only and over follow-when-thin.)

- KTD7. **Operator URLs bend the cited-set cap; retrieval takes the remainder.** `MAX_CITED_SOURCES` (5) currently bounds the whole cited set. Operator URLs are pinned in paste order outside that bound; searched corroboration fills whatever slots remain, possibly zero. Without this, an operator pasting six URLs makes KTD2 unsatisfiable — and one already pasted five. (session-settled: user-directed — chosen over a hard five-URL ceiling and over pinning only the first URL.)

- KTD8. **Corroboration for `factual` binds social pastes only.** A pasted news article is exactly as good a source as a searched one, so requiring corroboration for it would make "write from this Reuters piece" harder than "research this topic" — the wrong incentive. A social post needs at least one non-social source to reach `factual`. KTD6 usually satisfies this for free. (session-settled: user-directed — chosen over a uniform corroboration rule and over no rule.)

- KTD9. **The social-host denylist splits by trust class, not by host.** `SOCIAL_HOST_SUFFIXES` in `src/lib/ai/verify-sources.ts` keeps rejecting social hosts on search-supplied candidates, unchanged. Operator-pasted URLs are a different trust class and are exempt. This preserves what KTD12 of the source-verification plan was actually defending against — a search-supplied URL redirecting into a model-memory branch — rather than the incidental fact that it did so with a hostname list. Same code, two trust classes; the distinction is load-bearing and easy to lose in review.

- KTD10. **No model-memory fallback, ever.** `extractSocialViaGemini` in `src/lib/net/extract-text.ts` answers from Gemini's own knowledge of a brand's social presence. For a profile that is brand research; for a post it is fabrication. It must not be reached from this path, and a guard should keep a later change from wiring it in. When a real read fails, we refuse.

- KTD11. **Existing infrastructure only, with a documented seam.** X posts are read through the public syndication endpoint, which returns full post text unauthenticated; other hosts use whatever public metadata path they expose. No new paid vendor in v1. The reader is shaped so a paid provider can drop in behind it later without a rewrite. (session-settled: user-directed — chosen over adopting a paid retrieval API now.)

- KTD12. **The pinned-URL ceiling is derived, not picked.** Total evidence budget stays where it is; per-source excerpt shrinks as pinned URLs grow, down to a minimum-useful floor, and the ceiling is whatever that floor implies. Today's budget is already fully spent — five cited sources at the 4,000-char excerpt cap is the ~20 KB row envelope and sits just under the judge budget — so a sixth pinned URL has to come from somewhere, and shrinking each share is the direction that leaves both the realtime payload and the judge window intact. A computed ceiling also cannot drift when the per-source cap changes, which a hardcoded number would. (session-settled: user-directed — chosen over a fixed ceiling of 8 with scaled excerpts, and over raising the row and judge budgets to hold full excerpts at 10.)

### Actors

- A1. **Operator** — the workspace human who pastes a URL and expects the content to be sourced from it.
- A2. **Chat agent** — the model plus tool loop that must resolve the URL before drafting.
- A3. **Source reader** — the server-side fetch, extract, and excerpt path that turns a URL into evidence with a persisted excerpt and hash.
- A4. **Publish gate** — the content-class check and claim check that decide whether the finished piece may ship.

### Key Flows

```mermaid
flowchart TB
  P[A1 pastes message containing a URL] --> D{Source intent or visual reference?}
  D -->|visual reference| V[Existing image/video readers, unchanged]
  D -->|source intent| R[A3 reads the URL: our fetch, extract, excerpt, hash]
  R --> OK{Readable?}
  OK -->|no| REF[A2 refuses, names what failed, asks for text. No content produced]
  OK -->|yes| PIN[Pin as cited source in paste order]
  PIN --> L{Post carries an outbound link?}
  L -->|yes| HOP[Read destination as an additional source]
  L -->|no| C
  HOP --> C[Retrieval corroborates into remaining slots]
  C --> CLS{Social-only source set?}
  CLS -->|yes, no non-social source| UNV[Class factual_unverified: blocked at A4]
  CLS -->|no| FAC[Class factual: A4 judges body against the pinned excerpts]
```

- F1. **Readable article URL**
  - **Trigger:** A1 pastes a news-article URL and asks for a piece.
  - **Actors:** A1, A2, A3, A4
  - **Steps:** A2 recognizes an unresolved source URL and cannot draft yet; A3 fetches and extracts it, persisting an excerpt and hash; the URL is pinned as a cited source; retrieval corroborates into remaining slots; the writer drafts from the pinned excerpts.
  - **Outcome:** The piece cites the pasted URL. The claim check judges the body against the excerpt we actually read.
  - **Covered by:** R1, R2, R6, R7, R11, R12

- F2. **Social post that points at an article**
  - **Trigger:** A1 pastes an x.com post URL whose text links to a news article.
  - **Actors:** A1, A2, A3, A4
  - **Steps:** A3 reads the post text through the public syndication path; the post is pinned; its outbound link is un-shortened and the destination read as an additional source; the destination is non-social, so the corroboration requirement is met.
  - **Outcome:** Both the post and its destination are cited. Class is `factual`.
  - **Covered by:** R3, R4, R9, R22, R23

- F3. **Social post with no reachable content**
  - **Trigger:** A1 pastes a post whose text is retrievable but whose linked long-form body is not (the measured x.com Article case), or a post on a host closed to us.
  - **Actors:** A1, A2, A3
  - **Steps:** A3 reads what is reachable and reports what is not; A2 tells A1 exactly what it got and what it could not get, and asks for the text or a screenshot.
  - **Outcome:** Either A1 supplies the missing text, or nothing is produced. Never a piece written from the reachable fragment while implying the whole was read.
  - **Covered by:** R5, R14, R15, R16

- F4. **URL pasted as a visual reference, not a source**
  - **Trigger:** A1 pastes a post or image link meaning *"use this as a template"* or *"analyse this reel"*.
  - **Actors:** A1, A2
  - **Steps:** A1's own wording carries the reference-intent, so the turn routes to the existing image and video readers. Where the wording leaves it unclear, A2 asks A1 which it is before drafting.
  - **Outcome:** The reference steers visuals. It is not pinned as a source and is not cited as evidence.
  - **Covered by:** R13, R21, R25, R26, R27

### Requirements

**Reading a pasted URL**

- R1. A URL an operator pastes with source-intent is fetched and extracted by us, producing a bounded excerpt and hash on the same evidence contract retrieval already uses.
- R2. Ordinary web pages, including news articles, are readable through this path.
- R3. An X post is read through a public unauthenticated endpoint that returns its text, author, and timestamp.
- R4. When a read post carries an outbound link, that link is un-shortened and its destination read as an additional source in the same turn.
- R5. A read reports partial success distinctly from failure, naming which parts of the target were reachable.

**Source fidelity and citation**

- R6. An operator-pasted URL that was read successfully appears in the finished content's cited sources.
- R7. Retrieval may add sources but may never displace an operator-pasted URL from the cited set.
- R8. The number of URLs one turn may pin is derived from a minimum-useful per-source excerpt floor against a fixed total evidence budget, never a hardcoded count.
- R9. Operator URLs are pinned in paste order; the existing cited-set cap bounds only searched corroboration, which may end up empty.
- R10. The excerpt a pinned source contributes to the writer is the same string persisted for the publish-time claim check, preserving the single-corpus property.

**Closing the silent-substitution path**

- R11. The research path accepts source URLs as URLs, distinct from its topic argument.
- R12. A topic argument that carries or is derived from a URL is refused rather than searched; the refusal names the URL input as the correct channel.
- R13. A turn whose message contains a source-intent URL cannot reach a drafting tool until that URL is resolved — read or refused.

**Refusal and operator guidance**

- R14. When a pasted URL cannot be read, the turn produces no content.
- R15. A refusal names what could not be read and what the operator can supply instead: the text, or a screenshot.
- R16. A refusal never falls back to searching the topic, and never presents searched sources as though the pasted URL had been read.
- R17. When more URLs are pasted than the derived ceiling admits, the operator is told which ones were not read rather than having them dropped silently.

**Trust boundaries and safety**

- R18. Search-supplied candidates keep the existing social-host rejection unchanged; the exemption applies only to operator-pasted URLs.
- R19. No path in this work reaches a model-memory description of a post, and a guard keeps a later change from introducing one.
- R20. Operator-pasted URLs cross the same SSRF boundary, per-hop redirect validation, byte cap, and timeout as search-supplied candidates.
- R21. A URL routed as a visual reference is not pinned as a source and is not cited as evidence.

**Classification and publish gating**

- R22. Content whose only sources are social posts is classified so it cannot publish as verified fact.
- R23. A non-social source in the set — including one reached by following a post's outbound link — satisfies the corroboration requirement.
- R24. Any new source-type value introduced for this path is registered with the research-source set that drives classification, so a read producing no usable source classifies as unverified rather than creative.

**Who owns intent**

- R25. The operator decides whether a pasted URL is a source or a visual reference; the agent may not settle that on its own.
- R26. When intent is unclear, the turn asks the operator and produces no content until they answer.
- R27. A URL whose target is not text — raster image bytes, a video host — routes to the existing image and video readers without an intent question, because such a target cannot be a text source.

### Acceptance Examples

- AE1. **Covers R6, R7, R11, R12.** Given an operator pastes a `thestar.com.my` article and asks for a carousel, when the piece is produced, then `thestar.com.my` is among its cited sources — and the `google.com`-only outcome measured on 2026-07-24 cannot recur.
- AE2. **Covers R12, R13.** Given the agent attempts to pass a topic string derived from a pasted URL, when the research path receives it, then the call is refused and no content is produced from a searched substitute.
- AE3. **Covers R3, R4, R23.** Given a pasted X post whose text links to a Reuters article, when the turn resolves, then both the post and the Reuters page are cited and the class is `factual`.
- AE4. **Covers R5, R14, R15.** Given the pasted X post links to an X Article whose body is unreachable, when the turn resolves, then the operator is told the post text was read and the linked article was not, and no content is produced.
- AE5. **Covers R9.** Given an operator pastes six URLs within the derived ceiling and all six read successfully, when the piece is produced, then all six are cited and searched corroboration contributes nothing.
- AE6. **Covers R8, R17.** Given an operator pastes more URLs than the derived ceiling admits, when the turn resolves, then the operator is told which URLs were not read, and none is dropped without being named.
- AE7. **Covers R8.** Given the per-source excerpt cap changes, when the ceiling is evaluated, then it moves with the cap rather than staying at a stale hardcoded count.
- AE8. **Covers R22, R24.** Given a pasted social post is the only source that survives, when publish is attempted, then the gate blocks it — and the piece is never classified creative.
- AE9. **Covers R18.** Given a search-supplied candidate resolves to `x.com` after a redirect, when verification runs, then it is rejected on the social-host rule exactly as today.
- AE10. **Covers R13, R21.** Given an operator pastes an Instagram post saying *"recreate this but use this template"*, when the turn resolves, then the link steers visuals and appears in no cited source list.
- AE11. **Covers R16.** Given a pasted URL times out, when the turn resolves, then the operator sees a refusal naming the timeout, and no searched sources are presented as the pasted article.
- AE12. **Covers R25, R26.** Given a pasted URL whose intent is unclear from the operator's wording, when the turn resolves, then the operator is asked which it is and no content is produced until they answer.
- AE13. **Covers R25.** Given the model asserts a pasted page URL is "just a reference", when it attempts a drafting tool, then the turn still refuses — the assertion does not resolve the URL.
- AE14. **Covers R27.** Given the operator pastes a direct `.png` URL, when the turn resolves, then it routes to the image reader with no intent question and is cited nowhere.
- AE15. **Covers R1, R14.** Given the relevance-judge provider is down, when an operator pastes a readable article URL, then the piece is still produced and cites it — a judge outage is not a read failure.

### Scope Boundaries

#### Deferred for later

- Instagram and Reddit post reading. Instagram's public endpoint redirects to a login wall; Reddit's returns 403 to datacenter addresses. Neither is reachable on free infrastructure.
- Vimeo and other non-YouTube video hosts. `watch_video`'s host allowlist is unchanged by this work.
- The long-form body of an X Article. Not publicly reachable; the post text and headline are what a reader gets.
- A paid retrieval provider. KTD11 keeps the seam; v1 does not use it.

#### Outside this work

- Remediating the 13 already-substituted outputs. None reached a live platform, so there is nothing published to correct.
- The model-memory fallback still reachable from `/api/reels/from-url`. R19 keeps this work clear of it; removing it from the reels path is separate.
- `google.com` surviving source verification as a cited source. A real defect, visible in the 2026-07-24 data, but a verification-quality issue independent of pasted URLs.

### Dependencies / Assumptions

- The X public syndication endpoint returns post text without authentication and without an API key. Measured working on 2026-07-25; it is undocumented and could change, which is what KTD11's seam is for.
- Reference-intent and source-intent are separable from the operator's message. R21 and AE10 assume reference-intent routes to the existing image and video readers untouched; R25-R27 and KTD20 settle who decides and what happens when the wording is unclear.
- Widening the cited set past its current cap increases the volume of untrusted page text reaching both the writer and the judge. The kind of exposure is unchanged — this text was already untrusted page content — but the volume is not, which is what KTD12's derived ceiling bounds.
- No pasted-URL path introduces a new trust boundary: the text is fetched by us, wrapped as data, and subject to the existing strip-list.

### Sources / Research

- `src/lib/agent/tool-definitions.ts` — the 20-tool surface. `read_image_url` and `watch_video` are the only URL-accepting tools; there is no page reader.
- `src/lib/agent/read-image-url.ts` — magic-byte raster gate that produced `not_an_image` on the x.com page; credit deduction sequencing that made the failed read free.
- `src/lib/agent/watch-video.ts` — the nine-hostname YouTube allowlist and its refusal message.
- `src/lib/ai/research-topic.ts` — `researchTopicToArticle` is the only producer of a `news` row with sources, and it starts from a query. `selectCitedSurvivors`, `MAX_CITED_SOURCES`, `buildSynthesisInput`, and `buildSourceBlock` are the single-corpus contract this work must preserve.
- `src/lib/ai/verify-sources.ts` — the fetch, extract, excerpt, and hash path to reuse; `SOCIAL_HOST_SUFFIXES` and the `social_host` rejection that KTD9 splits by trust class; `EXCERPT_MAX_CHARS` and the evidence-version marker.
- `src/lib/net/extract-text.ts` — an existing URL reader wired only to the reels path, with the model-memory social fallback KTD10 forbids.
- `src/lib/net/safe-fetch.ts` — the SSRF chokepoint, and `SOCIAL_PLATFORMS`, which covers only Instagram and Facebook, explaining why x.com falls through to generic HTML extraction.
- `src/lib/content/content-class.ts` — `RESEARCH_SOURCE_TYPES` and the creative fail-open that R24 closes.
- `src/lib/content/claim-check.ts` — the publish-time judge that consumes the persisted excerpts.
- `docs/plans/2026-07-23-001-feat-source-verification-plan.md` — KTD12 and KTD13 carry the trust-class reasoning KTD9 builds on.
- Linear ENG-176. Prod evidence: `agent_messages` for workspace `2526fc16-6d08-487a-80ec-805b88d9845f` (2026-07-25 16:10Z), and the 25 URL-bearing user messages across all workspaces that produced the 48%/8% split.

---

## Planning Contract

**Product Contract preservation:** changed — added R25-R27 and AE12-AE14 (operator-owned intent resolution), and rewrote F4's Steps to match. These land the resolution of the brainstorm's deferred intent question rather than revising settled scope; KTD1-KTD12 and R1-R24 are unchanged.

### Key Technical Decisions

- KTD13. **The reader reuses the verifier's fetch-extract-excerpt path under a trust flag, not a second reader.** `verifySources` in `src/lib/ai/verify-sources.ts` already streams with a byte cap, extracts an article body, selects a topic-relevant window, hashes it, and stamps `EXCERPT_VERSION`. Corpus parity with the claim check is a property of *that* path, so a parallel reader would have to re-earn it and would drift the first time either side changed. The bytes are fetched, capped, extracted, excerpted, and hashed identically; the two deliberate differences are the host exemption and KTD26's relevance handling.

  **The trust marker rides on the individual candidate, never on the call.** `verifySources` takes a flat `candidates` array, and U5 makes a mixed batch the normal case — operator URLs plus searched corroboration in one call. A call-level exemption flag would exempt the searched candidates too, silently undoing the redirect defence ENG-90 built, and it would be invisible in review once it exists as a function signature. Per-candidate is the only shape that survives a mixed batch.

- KTD14. **The turn gate reuses the `TurnResearchState` pattern verbatim.** `runAgentLoop` already owns one mutable holder per turn and passes it by reference into every `executeAgentTool` call, which is exactly what makes the research outcome non-steerable by tool arguments (`src/lib/agent/agent-tools.ts:81-113`). A parallel `TurnUrlState` inherits that property for free: the loop writes the detected URLs, the reader marks them resolved, and the drafting executors read the state — the model never supplies it. Anything the model asserts about a URL is an argument, and arguments cannot resolve the gate (AE13).

- KTD15. **`research_topic` gains a `source_urls` parameter; no new tool.** Instantiates KTD4. The agent already calls this tool on every paste, so widening it removes the misroute without adding a second door.

- KTD16. **Two independent guards, both failing closed.** The turn gate (R13) carries the invariant; the URL-derived-topic refusal (R12) catches a URL reconstructed from an earlier turn, where turn-start detection has nothing to see. Neither ever falls through to searching — the failure direction on both is refuse. Resolves the brainstorm's guard-placement question.

- KTD17. **The pinned-source budget is computed, and `n ≤ 5` is byte-identical to today.** Total = `MAX_CITED_SOURCES × EXCERPT_MAX_CHARS` (20,000, derived not written down); per-source allowance = `min(EXCERPT_MAX_CHARS, total / n)` where **`n` is the size of the whole cited set — pinned plus searched, not the pinned count alone**; floor = 2,000 chars; ceiling = `floor(total / floor)` = 10. At one through five pinned URLs the allowance is still 4,000, so every case observed in prod is unchanged; six through ten shrink; eleven is refused and named. Mirrors ENG-170 KTD3 — the cap is measured, never a flat number.

- KTD18. **The judge side needs no new budgeting.** `buildVerifiedSet` (`src/lib/content/claim-check.ts:195`) already divides its budget across N sources shortest-first so every outlet label survives, and its own doc comment says it exists to "guard a future cap bump". This is that bump. The only change on the read side is `MAX_SOURCES` in `src/lib/content/sources.ts:43`, which must stop being a flat 5 or `normalizeSources` will silently drop pinned sources on the hop into `content_outputs.sources` — the exact silent-drop class ENG-170 closed.

- KTD19. **`news.source_type = 'user_url'`, registered in the same unit that introduces it.** The value and its entry in `RESEARCH_SOURCE_TYPES` (`src/lib/content/content-class.ts:25`) ship together, because an unregistered type classifies a source-less read as `creative` and publishes it ungated. A distinct type is worth the risk: it makes operator-supplied provenance queryable, which is how anyone will audit this feature after it ships.

- KTD20. **The operator owns intent; the non-text carve-out is about the resource, not discretion.** Reference-intent comes from the operator's own wording; unclear wording means the turn asks (R25-R26). A raster image or a video host is exempt because it cannot be a text source at all (R27) — that is a fact about the target, not the agent judging what the operator meant. (session-settled: user-directed — chosen over letting the agent self-declare reference-intent with disclosure: a declaration the model can make is a door the model can walk through.)

- KTD21. **Thinness is reported as metadata, never acted on.** The tool result may carry per-source excerpt character counts; it must not change retrieval, following, or classification behavior. `VerifiedSet.excerptChars` is the existing precedent, labelled "Metadata only — never the text itself". Acting on thinness is what ENG-170 KTD5 forbids; telling the operator is not.

- KTD22. **v1 adapters: X syndication plus the generic HTML path.** TikTok's oEmbed returns a caption on a video post — that is `watch_video`'s shape, not a source, so it is deferred rather than half-built. Instagram and Reddit are unreachable, so no adapter can exist for them.

- KTD23. **`extractSocialViaGemini` stays unreachable, with a guard.** Nothing in this work may import or call it, and a test asserts the reader's module graph does not reach it. `src/lib/net/extract-text.ts` is otherwise untouched — the reels path keeps its current behavior, including that fallback.

- KTD24. **The citation-only projection is preserved.** `researchTopicToArticle` deliberately strips excerpt and hash from what crosses back to the model (`src/lib/ai/research-topic.ts:582-591`). Pinned sources return through the same projection: character counts are metadata, page text is not.

- KTD25. **Per-URL fetch fan-out gets its own bound.** `executeResearchTopic` is rate-limited at 5 calls/60s per user, which counts calls rather than fetches — one call carrying ten URLs plus ten followed links is twenty outbound requests. Bound the per-call fan-out on top of the existing limit and reuse `VERIFY_CONCURRENCY` for the pool.
- KTD26. **A pinned source is excerpted against the page's own subject, and its relevance is not judged.** Two changes, one cause: `topic` means something different for a URL the operator named than for one a search returned.
  - **Excerpt selection uses the page's own headline, not the operator's request.** `selectRelevantExcerpt` scores windows by `topicTerms` overlap and keeps the earliest start on ties — `src/lib/ai/verify-sources.ts:430-431` calls that "the right default when nothing matches." An operator's instruction ("write a how-to at a grade 10 reading level") is about format, so its terms appear nowhere in the body, every window scores zero, and the excerpt collapses to a head slice — the page-chrome evidence ENG-135 exists to stop. The headline is the page's own statement of its subject, so overlap against it finds the paragraphs that develop the story. Fall back to the document `<title>`, then accept the head slice and flag the source thin through KTD21's metadata channel. One code path, no conditional on source class.
  - **The LLM relevance judge is skipped.** Its job on the search path is filtering retrieval filler — "does this page substantiate the topic". An operator who pastes a URL has asserted relevance, so there is no filler to filter, and judging the page against its own headline would be vacuous. Skipping it also removes a failure mode that would be indefensible on this path: the judge fails closed on `judge_failed`, so a provider outage would refuse the operator's own URL and, under KTD3, produce no content — an outage wearing the mask of "we could not read your link". The evidence contract is untouched (excerpt, hash, `EXCERPT_VERSION`), and the claim check still judges whether the shipped body is grounded in that excerpt, so the real publish gate is unweakened.
- KTD27. **A followed destination carries search-class trust, not operator-class.** U3 follows a link found inside attacker-influenced post text. The operator named the post; they did not name where it points. If a destination inherited the operator's exemption, a hostile post could launder a social URL into the exempt class through its own outbound link — the attacker choosing what our reader treats as operator-authorized. So a followed destination is subject to the ordinary social-host rejection and every other search-path rule. It stays a pinned *citation* (the operator's paste is what put it in the set) while holding search-class *trust*: provenance and trust are separate axes, and this is the one place they diverge.

### High-Level Technical Design

The gate is a per-turn state machine. Every detected URL sits in one of five states, and no drafting tool may run while any URL is `unresolved`.

```mermaid
stateDiagram-v2
  [*] --> unresolved: loop detects URL in operator message
  unresolved --> reference_routed: operator wording says reference, or target is non-text
  unresolved --> asked: intent unclear
  unresolved --> read: reader returns an excerpt
  unresolved --> refused: reader fails, or beyond the derived ceiling
  asked --> [*]: turn ends awaiting the operator
  read --> [*]: pinned into the cited set
  reference_routed --> [*]: handed to image/video readers
  refused --> [*]: turn produces no content
```

Cited-set composition, showing where the two budgets bind:

```mermaid
flowchart TB
  OP[Operator URLs, paste order] --> CEIL{n within derived ceiling?}
  CEIL -->|no| NAMED[Excess refused and named to operator]
  CEIL -->|yes| ALLOW[Per-source allowance = min 4000, 20000/n]
  ALLOW --> PIN[Pinned survivors]
  SRCH[Searched survivors] --> REM[Fill remaining slots, may be zero]
  PIN --> SET[The one cited set]
  REM --> SET
  SET --> W[Writer reads these excerpts]
  SET --> P[Persisted to news.sources, copied to content_outputs.sources]
  P --> J[Claim check water-fills the 24k judge budget across them]
```

The two budgets are distinct and both must hold: the *persistence* budget bounds what ships to every browser through `supabase_realtime`, and the *judge* budget bounds what the claim check can read. KTD17 sizes the first; KTD18 confirms the second already handles N.

### Assumptions

- Reference-intent is detectable from operator wording with acceptable precision. The measured phrasings (*"use this template"*, *"recreate this but"*, *"are you able to watch and analyse"*) are the starting corpus. When precision is poor the fallback is R26's question, which is safe in both directions.
- The X syndication endpoint keeps returning `text`, `user`, `created_at`, and `entities.urls` without auth. Verified 2026-07-25; it is undocumented, which is why U2 pins a fixture and KTD11 keeps the provider seam.
- A 2,000-char floor is enough for the claim check to ground a specific assertion. Unverified — U4 carries the measurement, and the floor is one constant to move if it proves wrong.

### Deferred to Implementation

- The exact reference-intent phrase set, tuned against the measured pastes during U6.
- Whether the X adapter needs a response-shape version guard, decided once U2's fixture is recorded.
- Whether the claim check's pass rate holds at a 2,000-char per-source share, measured in U4 against the ENG-171 corpus rather than asserted.

### System-Wide Impact

- **Publish gate.** A new `source_type` reaches `derivePipelineContentClass`. Unregistered, it classifies `creative` and publishes ungated — the fail-open this plan closes in the same unit that opens it (KTD19).
- **Realtime payload.** `content_outputs` is in `supabase_realtime`, so every persisted excerpt ships to the browser. KTD17 holds the total where it is rather than growing it.
- **Trust model.** `verifySources` gains a second caller with different trust. The search path's behavior must be provably unchanged (AE9), or ENG-90's redirect defence is weakened.
- **Prompt context.** `workspace-context.ts` currently says nothing about pasted URLs. It gains guidance, which is the cheap half of the gate; the executor state is the boundary.

### Risks & Dependencies

- **The X endpoint is undocumented and can change without notice.** Mitigation: the adapter is one module behind a seam, failure is a clean refusal rather than a crash, and no other host depends on it. The seam's first fallback is not a new vendor — this platform already owns an X OAuth app (`X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_SCOPES`, used by `src/app/api/x/post/route.ts`), so a syndication break is answered by minting an app-only token against credentials we hold, subject to whether the app's API tier entitles tweet lookup. Confirm the tier before relying on it; that check is cheaper than onboarding a scraping vendor and is the reason KTD11's constraint stays satisfiable.
- **The intent classifier is the weakest link in the invariant.** A false "reference" reading skips a source the operator wanted. Mitigation: unclear wording asks rather than guesses, and a model assertion cannot resolve the gate.
- **Widening the cited set raises the volume of untrusted page text reaching writer and judge.** Kind is unchanged — already untrusted, already wrapped, already strip-listed — but volume is not. Mitigation: total budget held constant.
- **Depends on nothing unmerged.** The worktree branches from `origin/main` at `10dbcb06`, which already carries ENG-170's corpus contract.

### Documentation / Operational Notes

Three facts here are the kind the next agent gets wrong without a written warning, and this repo keeps them in `CLAUDE.md`:

- A pasted URL is pinned into the cited set and cannot be displaced; an unreadable one produces no content rather than a searched substitute. Without this, a future change "helpfully" restores a search fallback and re-opens the bug.
- The social-host denylist is split by trust class. Operator-pasted URLs are exempt; search-supplied ones are not. Collapsing the two into one rule looks like a simplification and silently re-opens the redirect-into-hallucination path ENG-90 closed.
- `extractSocialViaGemini` answers from model memory and must stay unreachable from any source path.

`docs/solutions/` gains a writeup of the silent-substitution class itself — a surface that accepts a source but only takes a query will discard the source and look successful. That generalizes past this feature and is the reusable lesson.

No runbook, monitoring, or rollout change: no new env var, no migration, no new external credential.

---

## Implementation Units

### U1. Operator-trust source reader

- **Goal:** One entry point that reads an operator-supplied URL through the verifier's existing fetch, extract, excerpt, and hash path, subject to every existing guard including the social-host rejection.
- **Requirements:** R1, R2, R19, R20; KTD13, KTD23, KTD25, KTD26
- **Dependencies:** none
- **Trust posture:** this unit changes no trust boundary. The social-host rejection stays fully in force for operator URLs too; the exemption is U9's job, in PR 2. An `x.com` paste therefore refuses cleanly here — honest, and already better than today's misroute.
- **Files:** `src/lib/ai/read-operator-url.ts` (new), `src/lib/ai/verify-sources.ts`, `src/lib/ai/__tests__/read-operator-url.test.ts` (new), `src/lib/ai/__tests__/verify-sources.test.ts`
- **Approach:** Compose the verifier's existing per-candidate path for a single operator URL and return the same `VerifiedSource` shape, so downstream code cannot tell the two origins apart. Leave the SSRF boundary, per-hop redirect validation, port restriction, byte cap, batch budget, timeout race, `not_html` rejection, and the social-host rejection untouched. Per KTD26, select the excerpt against the page's extracted headline (falling back to `<title>`, then to the head slice with a thin flag) and skip the relevance judge — so no `judge_failed` path can refuse a URL the operator named. `judgeGrounded` is not called from this path at all, which keeps the body-only rule the source-verification plan established trivially intact. Bound the per-call fetch fan-out here, reusing `VERIFY_CONCURRENCY` for the pool: the existing `research:topic` rate limit counts calls, and one call carrying ten URLs with followed links is twenty outbound requests.
- **Execution note:** Test-first. Assert the search path's rejection behavior is byte-for-byte unchanged before touching the module at all.
- **Patterns to follow:** `src/lib/ai/verify-sources.ts` for the streaming cap and typed rejection taxonomy; `src/lib/agent/read-image-url.ts` for the typed error code shape.
- **Test scenarios:**
  - A search-supplied candidate redirecting to `x.com` is rejected `social_host`, unchanged.
  - An operator-supplied `x.com` URL is also rejected `social_host` at this stage — no exemption exists yet.
  - An operator URL resolving to a private IP is still rejected `blocked`.
  - An operator URL on a non-80/443 port is rejected `invalid_url`.
  - A body exceeding the per-source cap aborts rather than truncating into a judged excerpt.
  - A non-HTML content type is rejected without judging.
  - A returned survivor carries `excerptVersion` equal to the current `EXCERPT_VERSION`.
  - The module graph reachable from this reader does not include `extractSocialViaGemini`.
  - A call carrying more URLs than the concurrency pool runs them bounded, not all at once.
  - Covers AE15. A long article whose body shares no terms with the operator's request still yields a mid-body excerpt, not a head slice — the headline drives selection.
  - A page with no extractable headline falls back to `<title>`; a page with neither accepts the head slice and reports the source as thin.
  - Covers AE15. No relevance-judge call is made for a pinned URL, so an LLM outage cannot turn into a read refusal.
  - The persisted excerpt still carries `excerptVersion` and a hash matching its own text after headline-based selection.
- **Verification:** The reader returns a survivor whose excerpt and hash are indistinguishable in shape from a search-path survivor, its excerpt is drawn from the page's substance rather than its chrome, every search-path rejection test still passes, and per-call fetch fan-out is bounded independently of the call-count rate limit.

### U2. X post adapter

- **Goal:** Read an X post's text, author, timestamp, and outbound links from the public syndication endpoint, so an `x.com` status URL yields real content instead of a JavaScript shell.
- **Requirements:** R3; KTD11, KTD22, KTD23
- **Dependencies:** U1, U9
- **Files:** `src/lib/ai/x-post.ts` (new), `src/lib/ai/read-operator-url.ts`, `src/lib/ai/__tests__/x-post-adapter.test.ts` (new), `src/lib/ai/__tests__/fixtures/` (recorded response)
- **Approach:** Detect an `x.com`/`twitter.com` status URL, extract the status id, and fetch the syndication endpoint through `safeFetch`. Map the response into the reader's normal shape: post text becomes the body, author becomes the outlet label, `created_at` becomes the published date, and `entities.urls[].expanded_url` is handed to U3. A missing or shape-changed response is a clean typed refusal, never a fallback to another reader and never to a model. Recognition is suffix-matched on the host, mirroring `isSocialHost`, so `mobile.x.com` is covered and a lookalike domain is not.
- **Execution note:** Pin a recorded response fixture; do not hit the live endpoint from tests. The measured shape for status `2080710971228918066` is the fixture to record.
- **Patterns to follow:** `src/lib/net/safe-fetch.ts` for the outbound chokepoint; `src/lib/ai/verify-sources.ts:294` for suffix-matched host recognition.
- **Test scenarios:**
  - A status URL yields the post text as the body and the author as the outlet.
  - `mobile.x.com` and `twitter.com` status URLs both resolve; a lookalike host does not.
  - A 404 from the endpoint is a typed refusal, not an empty excerpt.
  - A response missing `text` is a typed refusal rather than a survivor with an empty body.
  - An `x.com/i/article/...` URL — no status id — is refused as unreadable rather than fetched as a status.
  - The adapter never calls the generic HTML path for a recognized status URL.
- **Verification:** The recorded fixture round-trips to a survivor whose excerpt is the post text; the unreachable-Article case refuses cleanly.

### U3. One-hop outbound link follow

- **Goal:** When a read post carries an outbound link, read its destination as an additional source in the same turn.
- **Requirements:** R4, R5; KTD6, KTD27
- **Dependencies:** U1, U2, U9
- **Files:** `src/lib/ai/read-operator-url.ts`, `src/lib/ai/__tests__/read-operator-url.test.ts`
- **Approach:** After a post reads successfully, take its outbound links, resolve shortener hops through the existing redirect-following fetch, and read each destination through U1. Exactly one hop from the post — a destination's own links are not followed, which is what keeps fan-out bounded and the corpus attributable. The destination is a normal pinned source and counts against the ceiling like any other.
- **Execution note:** Unconditional by design. Do not add a thinness test to decide whether to follow; ENG-170 KTD5 rejects thinness thresholds and KTD6 inherits that.
- **Test scenarios:**
  - Covers AE3. A post linking a news article yields two survivors, post and destination.
  - A post with no outbound link yields one survivor and no error.
  - A `t.co` link resolves to its destination before reading.
  - Covers AE4. A post whose only link is an unreachable `x.com` Article yields the post survivor plus a named unreachable destination.
  - A destination's own outbound links are not followed.
  - A post linking to another social host has that destination rejected `social_host` — a followed link never inherits the operator's exemption.
  - A followed destination is still cited as part of the operator's pinned set even though its trust class is search-side.
  - A destination that fails to read does not fail the post that pointed at it.
- **Verification:** A post pointing at a readable article produces two pinned sources; a post pointing at an unreachable target produces one plus a report naming what was missed.

### U4. Pinned cited set and derived budget

- **Goal:** Pinned operator sources always survive into the cited set, with a per-source excerpt allowance computed from a floor and a ceiling derived from it.
- **Requirements:** R6, R7, R8, R9, R10, R17; KTD17, KTD18
- **Dependencies:** U1
- **Files:** `src/lib/ai/research-topic.ts`, `src/lib/content/sources.ts`, `src/lib/ai/__tests__/pinned-source-budget.test.ts` (new), `src/lib/content/sources.test.ts`, `src/lib/content/__tests__/claim-check.test.ts`
- **Approach:** Widen `selectCitedSurvivors` to take pinned and searched survivors separately: pinned ones pass through in paste order, searched ones fill the remaining slots up to `MAX_CITED_SOURCES`. Compute the per-source allowance from the total budget and slice each excerpt to it before hashing, so the persisted excerpt and the writer's corpus stay the same string. Make `MAX_SOURCES` in `src/lib/content/sources.ts` admit the pinned count rather than a flat 5, or `normalizeSources` drops pinned sources on the hop into `content_outputs.sources`. Keep the single cut: `selectCitedSurvivors` still runs once and still feeds both the writer and persistence.
- **Execution note:** Test-first, and assert the `n ≤ 5` equality explicitly — a regression there silently changes every existing factual piece.
- **Patterns to follow:** `selectCitedSurvivors` and the computed wrap cap in `src/lib/ai/research-topic.ts:331-441`; the water-filling budget in `src/lib/content/claim-check.ts:195`.
- **Test scenarios:**
  - At one through five pinned URLs the per-source allowance is 4,000 — byte-identical to today.
  - Covers AE5. Six pinned URLs all appear in the cited set and searched corroboration contributes nothing.
  - Covers AE6, AE7. Eleven pinned URLs refuse the excess and name it; the ceiling moves when `EXCERPT_MAX_CHARS` changes.
  - Covers AE7. The ceiling is derived, not literal — changing the floor constant changes it.
  - A pinned source is never displaced by a higher-scoring searched source.
  - `normalizeSources` preserves all pinned sources plus `excerpt`, `excerpt_hash`, `excerpt_v`, and `final_url` on the copy into `content_outputs.sources`.
  - The writer's corpus string equals the persisted excerpt byte-for-byte at every n.
  - `buildVerifiedSet` at ten sources includes every outlet label and no excerpt falls to zero.
- **Verification:** Corpus parity holds at every n from 1 to the ceiling, and the existing ENG-170 parity assertions still pass.

### U5. Source URLs on the research path

- **Goal:** `research_topic` accepts operator URLs as URLs, reads them through U1, and persists the result under a distinguishable source type that the class derivation recognizes.
- **Requirements:** R11, R24; KTD15, KTD19, KTD24
- **Dependencies:** U1, U4
- **Files:** `src/lib/agent/tool-definitions.ts`, `src/lib/agent/agent-tools.ts`, `src/lib/ai/research-topic.ts`, `src/lib/content/content-class.ts`, `__tests__/lib/ai/research-topic.test.ts`, `__tests__/lib/agent/agent-tools.test.ts`, `src/lib/automation/__tests__/pipeline-content-class.test.ts`
- **Approach:** Add a `source_urls` array to the tool definition and thread it to `researchTopicToArticle`, which reads each URL through U1 before any search runs. Write `source_type: 'user_url'` when the run carried operator URLs, and add that value to `RESEARCH_SOURCE_TYPES` in the same change. Search still runs to corroborate unless the pinned set already fills the cited set. The return value keeps the citation-only projection — character counts may ride, page text may not. Update `workspace-context.ts` so the agent is told to pass a pasted URL here rather than describing it.
- **Execution note:** The sentinel guard in `__tests__/lib/ai/research-topic.test.ts` turns red on any new writer-visible block field. Expect it to fire and confirm the reason before adjusting it — that is the guard working, not a broken test.
- **Test scenarios:**
  - Covers AE1. A pasted article URL appears in `news.sources` for the produced piece.
  - `source_type` is `user_url` when operator URLs were supplied, `user_topic` when not.
  - `user_url` is in `RESEARCH_SOURCE_TYPES`, so a source-less `user_url` run derives `factual_unverified`, never `creative`.
  - The tool result carries no excerpt or hash — citation fields and counts only.
  - The writer-visible source block gains no new field; the sentinel guard stays meaningful.
  - Search corroboration still runs when the pinned set leaves slots.
  - A pinned read failure surfaces as a typed failure reason, distinct from `no_survivors`.
- **Verification:** A pasted URL round-trips into `news.sources` with the correct type, and the class derivation refuses to call a source-less pinned run creative.

### U6. Turn URL-resolution gate

- **Goal:** A turn carrying a source-intent URL cannot reach a drafting tool until every such URL is resolved, and intent is decided by the operator rather than the model.
- **Requirements:** R13, R21, R25, R26, R27; KTD14, KTD20
- **Dependencies:** U5
- **Files:** `src/lib/agent/agent-loop.ts`, `src/lib/agent/agent-tools.ts`, `src/lib/agent/workspace-context.ts`, `__tests__/lib/agent/turn-url-gate.test.ts` (new)
- **Approach:** Mirror `TurnResearchState`: the loop detects URLs in the operator's message, classifies each by the operator's own wording plus the resource type, and stores them on a loop-owned mutable holder passed by reference into `executeAgentTool`. `research_topic` marks a URL read; the image and video readers mark one reference-routed; a non-text target is reference-routed by resource type without a question. Drafting executors — `generate_full_pipeline`, `generate_video`, `generate_avatar` — refuse while any URL is `unresolved`, and the refusal tells the operator which URL is waiting. Unclear intent ends the turn with a question. Because the holder is loop-owned, nothing in the model's arguments can mark a URL resolved.
- **Execution note:** Test-first, and include the adversarial case: the model claiming a page URL is a reference must not clear the gate.
- **Patterns to follow:** `TurnResearchState` and `createTurnResearchState` in `src/lib/agent/agent-tools.ts:81-113`; the per-turn threading at `src/lib/agent/agent-loop.ts:581`.
- **Test scenarios:**
  - Covers AE13. A model assertion that a page URL is a reference leaves it `unresolved` and the drafting tool refuses.
  - Covers AE10. Operator wording naming a template routes the URL to the visual readers and cites it nowhere.
  - Covers AE12. Unclear intent produces a question and no content.
  - Covers AE14. A direct `.png` URL routes to the image reader with no question asked.
  - A YouTube URL routes to `watch_video` and does not block drafting.
  - A resolved-by-reading URL permits drafting in the same turn.
  - A refused URL blocks drafting for the whole turn, not just the next call.
  - Two pasted URLs where only one is read still block drafting.
  - A URL pasted in an earlier turn does not block this turn's drafting.
- **Verification:** No drafting tool can execute while a source-intent URL is unresolved, and only server-side state clears it.

### U7. URL-derived-topic refusal and operator guidance

- **Goal:** A topic argument carrying a URL is refused rather than searched, and every refusal tells the operator what failed and what to supply.
- **Requirements:** R12, R14, R15, R16; KTD16, KTD21
- **Dependencies:** U5, U6
- **Files:** `src/lib/ai/research-topic.ts`, `src/lib/agent/agent-tools.ts`, `src/lib/agent/workspace-context.ts`, `__tests__/lib/ai/research-topic.test.ts`, `__tests__/lib/agent/agent-tools.test.ts`
- **Approach:** Reject a `topic` that contains a URL, naming `source_urls` as the channel. Give the reader's typed rejection codes operator-facing messages that say what was unreachable and offer the text or a screenshot. No path returns searched sources when a pinned read failed — the failure is terminal for the turn. Per-source excerpt character counts may ride the result as metadata so the operator can see a thin read, with no behavior keyed off them.
- **Execution note:** Test-first on the refusal, and assert the negative: no searched source appears in any response where a pinned read failed.
- **Test scenarios:**
  - Covers AE2. A topic string containing a URL is refused and names the URL channel.
  - A topic that merely mentions a domain name without a scheme is not refused — the guard is not a domain-word filter.
  - Covers AE11. A timed-out pinned read produces a refusal naming the timeout and no searched sources.
  - Each typed rejection code maps to a distinct operator-facing message.
  - A refusal message offers pasting the text or a screenshot.
  - A thin but readable pinned source yields a character count and normal behavior — no threshold fires.
- **Verification:** Every pinned-read failure path produces content-free output whose message names the cause; no path substitutes search.

### U8. Social-only corroboration in the class derivation

- **Goal:** Content whose only sources are social posts cannot publish as verified fact; one non-social source satisfies the requirement.
- **Requirements:** R22, R23; KTD8
- **Dependencies:** U4, U5, U9
- **Files:** `src/lib/content/content-class.ts`, `src/lib/ai/research-topic.ts`, `src/lib/automation/__tests__/pipeline-content-class.test.ts`, `src/lib/content/__tests__/claim-check.test.ts`
- **Approach:** Derive whether the cited set holds a non-social source and carry that into the class derivation, so a social-only set lands `factual_unverified` rather than `factual`. Reuse `SOCIAL_HOST_SUFFIXES` for the host test so one list governs both the search-path rejection and this check. A destination reached by following a post's link is an ordinary source and satisfies corroboration when it is non-social.
- **Execution note:** Test-first. Assert the never-creative direction explicitly — that is the fail-open this guards.
- **Patterns to follow:** `derivePipelineContentClass` and `deriveMediaContentClass` in `src/lib/content/content-class.ts:39-70`.
- **Test scenarios:**
  - Covers AE8. A social-only cited set derives `factual_unverified` and never `creative`.
  - Covers AE3. A post plus a non-social destination derives `factual`.
  - A pasted news article alone derives `factual` — no corroboration required for non-social pastes.
  - Two social posts from different platforms still derive `factual_unverified`.
  - A social post plus a searched non-social source derives `factual`.
  - The host test and the search-path rejection read the same suffix list.
- **Verification:** The publish gate blocks a social-only piece, and a corroborated one passes with the pasted post cited.

### U9. Per-candidate social-host exemption

- **Goal:** An operator-pasted URL becomes exempt from the social-host rejection, per candidate, so a social post can be read at all — while a search-supplied candidate's rejection stays exactly as it is.
- **Requirements:** R18; KTD9, KTD13, KTD27
- **Dependencies:** U1
- **Files:** `src/lib/ai/verify-sources.ts`, `src/lib/ai/read-operator-url.ts`, `src/lib/ai/__tests__/verify-sources.test.ts`
- **Approach:** Carry the exemption as a property of the individual candidate, never as an argument to the call — `verifySources` takes a flat array and mixed batches are the normal case once search corroborates around pinned URLs, so a call-level flag would exempt searched candidates too. The exemption skips `isSocialHost` and nothing else. A followed destination is marked search-class, so it does not inherit the exemption from the post that pointed at it.
- **Execution note:** Test-first, and lead with the mixed-batch assertion. This unit is the whole trust-boundary change in the plan; it should be reviewable on its own diff by someone who reads nothing else.
- **Patterns to follow:** `isSocialHost` and the typed rejection taxonomy in `src/lib/ai/verify-sources.ts:294`; the trust-class reasoning in `docs/plans/2026-07-23-001-feat-source-verification-plan.md`.
- **Test scenarios:**
  - Covers AE9. A search-supplied candidate redirecting to `x.com` is still rejected `social_host`.
  - An operator-supplied `x.com` URL is no longer rejected on host grounds.
  - A batch mixing one operator URL with one searched candidate exempts only the operator entry.
  - The exemption skips only the host check — a private-IP target, a bad port, and a non-HTML body are all still rejected for an exempt candidate.
  - A followed destination on a social host is rejected `social_host` despite the post that linked it being exempt.
  - Removing the exemption marker from a candidate restores the rejection, so the marker is load-bearing rather than decorative.
- **Verification:** Operator-pasted social URLs read; search-supplied ones do not; every pre-existing rejection test passes unchanged.

---

## Delivery

Two PRs. The split is not cosmetic — it keeps the trust-boundary change on its own diff, and it puts the dangerous half of the bug in front of the reported half.

**PR 1 — read what the operator pasted.** U1, U4, U5, U6, U7.

Closes silent substitution completely: an ordinary web page is read by us, pinned, and cited, and a turn carrying a source URL cannot draft until that URL resolves. This is the 48% of pastes that fail invisibly, including every news-article host measured. **It changes no trust boundary** — the social-host rejection is untouched, so a reviewer sees only a new reader, the pinned budget, a tool parameter, the turn gate, and the guards. An `x.com` paste refuses cleanly in this PR, which is honest and already better than the misroute it replaces.

**PR 2 — social sources and the trust split.** U9, U2, U3, U8.

Introduces the per-candidate exemption, the X adapter, one-hop link following, and the social corroboration rule together, because they are one coherent change to what the platform will treat as evidence. Reviewing them as a set is the point: the exemption without the corroboration rule is a fail-open, and the exemption without the followed-link trust class is a laundering path. This PR fixes the originally reported x.com case.

Sequencing is a review-surface decision, not a dependency one — U9 depends only on U1, so PR 2 could technically land first. It should not: shipping the exemption before the corroboration rule that governs it is exactly the fail-open ordering this split exists to prevent.

---

## Verification Contract

| Gate | Command | Applies to | Done signal |
| --- | --- | --- | --- |
| Unit and integration tests | `npm run test:run` | all units | Full suite green; the pre-existing red baselines noted below are unchanged |
| Focused suite while iterating | `npx vitest run <path>` | per unit | The unit's own scenarios pass |
| Type check | `npx tsc --noEmit` | all units | No new errors |
| Production build | Vercel preview deploy | U5, U6 (route-reachable) | Build succeeds |
| Corpus parity | `npx vitest run __tests__/lib/ai/research-topic.test.ts` | U4, U5 | ENG-170 parity assertions pass at every n; the sentinel guard is red only for a change whose reason is confirmed |
| Search-path invariance | `npx vitest run src/lib/ai/__tests__/verify-sources.test.ts` | U1 | Every existing rejection test passes, `social_host` included |

**Recorded `tsc --noEmit` baseline on `10dbcb06` — 5 pre-existing errors, none introduced by this work:**

| File | Errors | Note |
| --- | --- | --- |
| `__tests__/lib/ai/research-topic.test.ts` | 2 (line 399: TS2352, TS2493) | **U4, U5, and U7 all extend this file.** Expect these two before writing a line of code; they are not yours |
| `src/app/api/x/__tests__/access-token.test.ts` | 3 (lines 113, 122, 134: TS2353) | Unrelated to this work, but it is X-adjacent — do not chase it while building `U2` |

Still run `npm run test:run` for the vitest baseline before starting; this repo has shipped plans where a pre-existing failure was mistaken for a regression, and the two research-topic errors sit in the most-edited test file in this plan. GitHub Actions is billing-blocked; its red is expected and is not a gate.

No migration to apply. `news.source_type` accepts a new value without DDL (verified 2026-07-25).

---

## Definition of Done

### PR 1 — read what the operator pasted

- R1, R2, R6-R17, R19-R21, R24-R27 are implemented or explicitly deferred in writing.
- AE1, AE2, AE5-AE7, AE10-AE15 each have a passing test.
- A pasted news-article URL provably appears in the produced piece's cited sources — the `google.com`-only outcome cannot recur.
- No path produces content from a pasted URL that failed to read, and no path substitutes searched sources for a failed pinned read.
- No trust boundary moved: `SOCIAL_HOST_SUFFIXES` behavior is identical to `10dbcb06` for every candidate, operator-supplied included.
- `user_url` is registered in `RESEARCH_SOURCE_TYPES`; a source-less pinned run never derives `creative`.
- Corpus parity holds at every pinned count: the writer's string equals the persisted excerpt.
- At one through five cited sources, behavior is byte-identical to `10dbcb06`.
- Nothing in the new module graph reaches `extractSocialViaGemini`.

### PR 2 — social sources and the trust split

- R3, R4, R5, R18, R22, R23 are implemented.
- AE3, AE4, AE8, AE9 each have a passing test.
- The exemption is per-candidate: a mixed batch exempts only operator-supplied entries, proven by test.
- A followed destination never inherits the exemption; a social destination is still rejected.
- A social-only cited set cannot publish as verified fact and is never classified creative.
- The originally reported x.com case produces a piece citing the post.
- Every pre-existing search-path rejection test passes unchanged.

### Both

- `npm run test:run` and `npx tsc --noEmit` are no worse than the recorded baseline; Vercel builds.
- Abandoned approaches are removed from the diff — no dead readers, unused flags, or commented-out adapters.

### Per unit

Each unit is done when its own test scenarios pass, its `Files` are the only files it touched, and the gates in the Verification Contract that name it are green.
