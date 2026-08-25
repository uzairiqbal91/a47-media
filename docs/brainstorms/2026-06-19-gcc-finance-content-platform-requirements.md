---
date: 2026-06-19
topic: gcc-finance-content-platform
---

# A47 — Compliant Finance Content Platform (GCC + Pakistan)

## Summary

Extend the A47 Media Workbench into a content-production platform for regulated financial firms in the GCC and Pakistan: capture each firm's brand voice, surface a daily relevance-ranked feed of what to post, and produce on-brand multi-format content that clears a real compliance gate (mandatory disclaimers + forced human approval + an immutable audit trail) before publishing. v1.0 ships a de-risked thin slice — UAE/DFSA, English-first, white-glove delivery — with Arabic/Urdu, self-serve onboarding, the autonomous feed, and personalized content phased in later.

---

## Problem Frame

Financial firms — brokerages, asset managers, advisors, fintech — carry aggressive content targets (daily social, weekly articles, newsletters, video) that their 3–4-person in-house teams cannot hit. They reach for general AI tools, but the output crosses the "slop threshold": it reads as machine-made the moment it lands, and a single tell destroys credibility with a finance audience. Today the fallback is to hire A47 as a manual agency or to redeploy the content team onto other work.

Two forces make finance uniquely hard, and uniquely defensible. First, regulated finance content is not just a quality problem — it is a legal one. Across UAE (SCA/DFSA/FSRA), Saudi (CMA), and Pakistan (SECP/SBP), marketing content carries mandatory risk disclosures, prohibited-claim rules, advertising pre-approval, and 5–6-year record-keeping, with penalties reaching SAR 5M in Saudi and (in the wider region) RM10M / 10 years in Malaysia. Second, GCC + Pakistan is an empty category: no tool combines Arabic-first multi-format generation with jurisdiction-aware compliance and an audit trail. Western incumbents (Jasper, Typeface, Writer, Synthesia) do not do Arabic, do not understand Shariah, and have zero GCC-regulator coverage. The closest structural analog is pharma's Veeva Vault PromoMats, which has no finance equivalent in this region.

---

## Key Decisions

- **Build on the existing Workbench, not greenfield.** The content engine — House Lens (6-section versioned brand voice), Brand RAG, multi-format generation, social publishing, credits/Stripe, the staff/clients workspace model — is already built and verified. Net-new work is the finance / compliance / feed / localization layer on top. The `supabase-gcc-finance` test project is throwaway; the production "green dog" Supabase is the target.
- **Vertical: regulated, conventional finance firms in GCC + Pakistan.** Highest pain, clearest budget, most receptive network. Conventional first; Shariah / Islamic-finance screening is a deferred pluggable module, not a v1 concern.
- **Content-first positioning, compliance built real underneath.** Sell the 30-minutes-to-a-great-post experience, but build the compliance gate as a genuine engine. Brand-voice quality commoditizes as base models improve; the audit trail and jurisdiction knowledge do not — that is the durable moat.
- **Compliance gate is human-centered first; automated rule-checking is advisory-only.** Mandatory disclaimer injection, a forced human approval step, and an immutable trail are the load-bearing v1 controls. An LLM "compliance pass" that hallucinates is worse than none for a regulated buyer, so automated jurisdiction checks start advisory and earn trust before they ever block.
- **Binding approver is the firm, not A47.** The client's compliance officer / MLRO holds final sign-off on every regulated piece; A47 is editor and safety-net, never the legal approver. This matches that the FI is accountable regardless of tool and keeps A47's liability low. "First post in 30 minutes" therefore means 30 minutes to an approval-ready draft; publish waits on the firm's sign-off.
- **Audit trail must be genuinely immutable.** The current audit log is append-only "by convention" (service_role bypasses RLS, writes are best-effort) — not a defensible DFSA/FSRA trail. v1 uses a hash-chained append-only table (each row hashes the prior) with periodic digest export to an immutable WORM/object-lock bucket; the exact bar is validated with the first buyer's compliance review. It captures prompts, model versions, edits, approver identity, and rendered output, retained per jurisdiction.
- **Hero experience is the educational carousel (English in v1.0).** The first-post demo is a carousel — the most compelling format and the one that dominates GCC finance social. Consequence: carousel RTL rendering sits on the critical path for the Arabic phase, not deferrable.
- **Rulesets and disclaimers: A47 baseline + client override.** A47 ships legally-reviewed baseline rulesets and disclaimer strings per jurisdiction (retained local counsel, periodic review); each firm's compliance team tightens or overrides. Checks stay advisory in-product; the firm's approver is binding.
- **Mass-market public content in v1; personalized client content in v2.** Lead-gen content, one-to-many in the firm's voice, first. The data model carries a language axis and a future recipient/segment axis so per-client personalization is an additive, non-destructive change later.
- **Daily feed: relevance-led ranking, velocity as one signal.** Composite score (client-relevance × brand-fit × timeliness/velocity × source-credibility), compliance as a hard gate, organized into lanes. Two source layers — authoritative finance/regulator/exchange feeds for substance, social listening for demand. High-velocity global stories are localized into the firm's market rather than discarded.
- **The feed is a rebuild, run as a parallel track.** The newsroom-agent prior art lives in a separate repo (`a47-trigger`) on trigger.dev with its own pgvector databases; the Workbench is Supabase + Vercel cron (60s function limits). Re-implementing monitor→rank→brief here is a rebuild that must not block the compliance core.
- **Phased thin-slice v1.0.** One jurisdiction (UAE/DFSA), English-first, the educational carousel as hero, white-glove delivery, real compliance gate. Prove the manual path end-to-end — validating the 30-minute claim and the approver SLA with humans in the loop — then layer self-serve onboarding and channel-connect.
- **Language: English → Arabic → Urdu, gated by rendering risk.** English in v1.0; Arabic as the fast-second with full RTL rendering (and carousel RTL on its critical path). Urdu/Nastaliq is a separate go/no-go spike that likely needs server-side HarfBuzz-class rasterization and may slip past v1.

---

## Actors

- A1. Client content/marketing user — creates and edits content, works the feed, requests publishing.
- A2. Client compliance officer / MLRO — the binding legal sign-off on regulated content before publish.
- A3. A47 staff (editor / onboarding specialist) — runs white-glove onboarding and first pieces; editor and safety-net in the hybrid model, never the legal approver.
- A4. Platform agents — brand-pack extractor, the daily feed (monitor→rank→brief), the multi-format generators, the compliance pre-screen.
- A5. External systems — social platforms (Post for Me + LinkedIn), authoritative finance/news/regulator sources, CMS (WordPress/RSS, later), and LLM/render sub-processors.

---

## Key Flows

- F1. White-glove onboarding → brand pack → first post (v1.0 manual path)
  - **Trigger:** a new firm is signed.
  - **Actors:** A3, A4, A1, A2
  - **Steps:** A47 collects example content + guidelines → brand-pack extractor builds the House Lens → A47 produces an approval-ready educational carousel → the firm's compliance officer signs off → publish. Validates the "30 minutes to an approval-ready draft" claim with humans in the loop before self-serve exists.
  - **Covered by:** R1, R2, R3, R11, R13

- F2. Daily ideation feed
  - **Trigger:** scheduled daily run per workspace.
  - **Actors:** A4, A1
  - **Steps:** ingest authoritative + social sources → cluster/dedup coverage into single events → score (relevance × brand-fit × velocity × credibility) → compliance pre-screen (gate or amber-flag) → rank into lanes, including localized global stories → surface as cards showing relevance reasoning, trend signal, source credibility, compliance flag, and a "Draft this" action.
  - **Covered by:** R4, R5, R6, R7

- F3. Create → compliance gate → publish
  - **Trigger:** the user picks a feed idea or a topic, plus a format.
  - **Actors:** A1, A4, A2
  - **Steps:** generate a multi-format draft in the firm's voice and language → inject mandatory disclaimers per jurisdiction × format → automated rule-check flags risks (advisory) → forced sign-off by the firm's compliance officer → publish to connected channels → write an immutable audit record (prompts, model versions, edits, approver, rendered output).
  - **Covered by:** R8, R9, R11, R12, R13, R14, R15

---

## Requirements

**Onboarding & brand pack**

- R1. The system builds a House Lens brand pack (voice, audience, topics, tone, perspective, goals) for a firm from supplied example content and guidelines.
- R2. v1.0 onboarding runs on the A47-operated white-glove path; self-serve signup→first-post and channel-connect ingestion are later phases.
- R3. The platform produces an approval-ready first piece — an educational carousel, English, in v1.0 — fast enough to anchor the "30 minutes" promise; publish then waits on the firm's approver.

**Daily ideation feed**

- R4. A daily per-workspace feed surfaces ranked content ideas relevant to the firm's market and brand — not a raw virality list.
- R5. Ranking is a composite of client-relevance, brand-fit, timeliness/velocity, and source-credibility, with compliance as a hard gate that filters or amber-flags ideas.
- R6. The feed draws from two source layers — authoritative finance/regulator/exchange feeds for substance and social listening for demand — clustering duplicate coverage of one event into a single idea.
- R7. High-velocity global stories surface as localized angles for the firm's market rather than being discarded; ideas are organized into lanes (Trending, Local-angle-on-global, Calendar/seasonal, Evergreen), and each card shows its relevance reasoning, trend signal, source credibility, and compliance flag.

**Multi-format generation & localization**

- R8. Content generates in the firm's brand voice across the existing formats (carousel, infographic, blog, LinkedIn, newsletter, tweet thread, short audio, video).
- R9. Generation, rendering, and the data model carry a language axis; v1.0 is English, with Arabic the fast-second including full RTL rendering (mirrored layout, Arabic typography, right-anchored disclaimers). Because the hero format is the carousel, carousel RTL rendering is on the Arabic-phase critical path.
- R10. Urdu/Nastaliq support is gated behind a rendering-feasibility spike and may ship after v1; it is not a v1 blocker.

**Compliance trust-gate & audit**

- R11. Every regulated content piece passes a compliance gate before publish: mandatory disclaimer / risk-warning injection per jurisdiction × format, an automated rule-check, and a forced human approval step.
- R12. Jurisdiction rulesets and disclaimer strings are A47-authored baselines (legally reviewed) that each firm can override; automated checking against them is advisory (flags only, never auto-passes or auto-blocks) until validated, with human approval the binding control in v1.
- R13. The binding final approver is the firm's compliance officer / MLRO; A47 is editor/safety-net and never the legal approver. The system records approver identity and timestamp on every published piece.
- R14. The system writes a tamper-evident audit record (hash-chained append-only table + periodic external WORM/object-lock anchor) for every draft, edit, prompt, model version, approval, and rendered output, retained per jurisdiction (≥6 years DFSA/FSRA; ≥5 years SECP/SBP).

**Publishing**

- R15. Content publishes to the firm's connected channels (existing: 5 social platforms via Post for Me + LinkedIn); WordPress/RSS publishing is net-new and scoped as a later phase.

**Platform, data model & delivery**

- R16. New finance/compliance/feed/language tables extend the production Workbench schema behind a staging/branch migration discipline that protects the live revenue product and its two coexisting RLS ownership models.
- R17. The data model is forward-compatible with a v2 recipient/segment axis so personalized per-client content is an additive change.
- R18. Delivery is hybrid: A47-operated white-glove first. Because the firm's approver is always the binding gate, a self-serve client may draft and publish any content once their own approver signs off, with no A47 in the loop.

---

## Acceptance Examples

- AE1. Gate blocks publish without approval. **Covers R11, R13.** **Given** a generated carousel for a DFSA-regulated firm, **When** the user attempts to publish before the firm's compliance officer signs off, **Then** the piece is held in an approval queue and is not published.
- AE2. Mandatory disclaimer injection. **Covers R11.** **Given** a piece that makes a performance-adjacent statement, **When** it enters the gate, **Then** the required risk disclosure for that jurisdiction and format is injected (right-anchored in RTL) and cannot be silently removed.
- AE3. Advisory check does not auto-pass. **Covers R12.** **Given** the automated checker returns "no issues," **When** the piece reaches the gate, **Then** the firm's human approval is still required before publish.
- AE4. Feed localizes a global story. **Covers R7.** **Given** a high-velocity global story such as a US Fed rate decision, **When** the daily feed ranks it for a UAE firm, **Then** it surfaces as a local-angle idea (impact on UAE / pegged-currency clients) with its relevance reasoning shown, not as a raw US headline.
- AE5. Audit record on publish. **Covers R14.** **Given** a piece is approved and published, **When** the publish completes, **Then** a hash-chained audit record (prompts, model versions, edits, approver identity, rendered output, timestamp) is written and cannot be edited or deleted through the application.

---

## Scope Boundaries

**Deferred for later**

- Self-serve signup→first-post and channel-connect (OAuth read) ingestion — after the white-glove path is proven.
- Arabic (fast-second), then Urdu/Nastaliq (go/no-go spike).
- GCC/PK jurisdictions beyond UAE/DFSA — Saudi CMA, Qatar, Bahrain, Kuwait, Oman, SECP/SBP.
- The autonomous daily feed at full strength (parallel track; English briefs first).
- WordPress/RSS publishing.
- Personalized per-client content (v2).

**Outside this product's identity**

- A pure virality/trending tool — the feed is relevance-led; chasing virality is the finfluencer slop the product exists to avoid.
- A compliance-only checker (Hadrius-style) with no content, or a content tool with only policy blocklists — the product is the *intersection* of production + compliance.
- Shariah/Islamic-finance screening as the core wedge — it is a premium pluggable module, deliberately not the entry point.
- Competing with general AI writing tools — A47 is the extended, compliant content team, not a model.

---

## Dependencies / Assumptions

- **Data residency + sub-processors (assumed requirement).** In-region data storage for KSA PDPL / DIFC / ADGM clients; verify the Supabase region and put DPAs in place for LLM/render sub-processors (OpenRouter, Anthropic, HeyGen) before regulated-buyer procurement. Gating, not optional.
- **Platform's own compliance.** The platform falls under UAE AI Act (Mar 2026) tiered-risk obligations for AI in regulated sectors — the platform's compliance posture is itself a sales gate, separate from the content-compliance feature.
- **Legal-ops deliverable (named owner).** The baseline jurisdiction rulesets and disclaimer strings (per jurisdiction × language × firm-type, including placement specs for video captions, audio, and tweet threads) must be authored and legally validated before launch in each jurisdiction, with ongoing maintenance — a legal-ops deliverable, not engineering. Needs a named owner per jurisdiction.
- **External approval timelines.** Channel-connect (later) depends on approvals outside A47's control — Meta/Instagram content-read scopes need a Facebook app in advanced access plus business verification (weeks).
- **Velocity data limits.** Social velocity data has real cost/coverage limits (X API pricing, firehose restrictions); the feed leans on accessible sources + authoritative feeds rather than assuming broad social velocity.
- **Production-DB risk.** Work lands on the live "green dog" Supabase; assumes a staging/branch migration workflow is established (none found in-repo).

---

## Outstanding Questions

No blockers remain before planning — the earlier open items (approver model, hero format and the "30-minute" definition, ruleset/disclaimer ownership, audit standard, self-serve boundary, data residency) are resolved in Key Decisions, Requirements, and Dependencies above. The residual legal-ops task (authoring the baseline rulesets/disclaimer strings) is tracked in Dependencies with a named owner.

**Deferred to planning**

- Which channels to prioritize for auto brand-pack ingestion, with manual-upload fallback.
- Feed source list per market, and how monitor→rank handles non-English source articles (translate-then-rank vs native-language embeddings); compliance-aware ranking criteria.
- Pricing/packaging for the vertical — existing tiers are generic credit packs ($15–$600); need per-seat / per-jurisdiction / white-glove-onboarding / compliance-tier shape.
- Urdu/Nastaliq rendering approach (server-side rasterization) — its own spike.

---

## Success Criteria

- **Activation.** A signed firm reaches an approved, published first piece on the white-glove path fast enough to substantiate the "30 minutes" promise (to an approval-ready draft).
- **Compliance integrity.** Every published regulated piece carries its required disclaimers and a recorded human approval; none bypass the gate; audit records are tamper-evident and complete.
- **Relevance.** Daily feed ideas are rated relevant/on-brand at a high rate, and localized-global-angle ideas get used — not just trending headlines.
- **Defensibility.** The audit trail withstands a regulator/auditor review — it is the artifact a DFSA/FSRA audit would request.
- **Retention.** Firms return to the feed daily; the feed is the recurring-value hook, not a one-time setup.

---

## Sources / Research

**Verified code** (repo-relative to `a47-newsroom-platform-andre` unless noted)

- House Lens schema + versioning: `docs/ARCHITECTURE.md:454-468`, `src/types/database.ts:109-143`, `supabase/migrations/20260511_extend_lens_versions_for_clients_section.sql:58-80`.
- Brand RAG: `src/lib/rag/vector-store.ts:21-26`, `src/lib/rag/brand-context.ts:18-96`; injection at `src/app/api/runs/[id]/storyboard/route.ts:161-183`.
- Workspace dual ownership model: `docs/WORKSPACE-MODEL.md:9-20`, `src/lib/workspace/workspace-scoped-client.ts:12-39`, `src/lib/workspace/staff-workspace-client.ts:80-141`.
- Multi-format generation: `src/lib/content/generate-carousel.ts`, `src/lib/ai/text-prompts.ts:329-346`, `src/lib/ai/audio-prompts.ts`, `src/app/api/runs/[id]/content/route.ts:236-248`.
- RTL/i18n gap (net-new): `src/app/layout.tsx:42` (hardcoded `lang='en'`, no `dir`); carousel render `textAlign` left/center/right only at `src/app/api/carousel/[runId]/render-slide/route.ts:32`; no i18n dependency; Konva `<Text>` is align-only with no bidi/shaping.
- Social publishing: `docs/SOCIAL-POSTING.md:9-10`, `src/app/api/social/*`. No WordPress/RSS found.
- Credits/Stripe: `src/lib/credits/constants.ts:3-9`, `src/app/api/webhook/stripe/route.ts:38-100`.
- Thin existing compliance scaffold (not a real gate): `src/lib/clients/editorial-guideline-schema.ts:389-396`, `src/lib/clients/editorial-guideline-approve.ts`, `src/lib/clients/audit-log.ts` (append-only by convention only); marketing positioning at `src/app/(marketing)/solutions/financial-trade/page.tsx:147`.
- Feed prior art (separate repo `a47-trigger`): `src/intel/worldpulsenow/extractKnowledge.ts`, `findRelatedWithEmbeddings.ts`, `composeNarrative.ts`, `articleReview.ts` (monitor → relate/rank → compose → review).

**External research** (compliance + market)

- UAE SCA Resolution 10 (May 2025): finfluencer licensing, registration-number display, past-performance disclaimers, ad pre-approval for securities promotions.
- UAE DFSA/FSRA: financial promotion must be issued or approved by a licensed firm; fair/clear/not-misleading; risk warnings; fee + entity disclosure.
- Saudi CMA: broad "securities advertisement" definition; no guaranteed returns; mandatory risk disclosure; fines to SAR 5M.
- Pakistan SECP (AMC disclosure tightened Mar 2025) + SBP for banking ads; balanced risk disclosure, no guaranteed returns.
- Record-keeping: ≥6 years (DFSA/FSRA), ≥5 years (SECP/SBP) — audit trail is legally required, not optional.
- UAE AI Act (Mar 2026): tiered-risk obligations on AI systems used in regulated sectors.
- Language/RTL: GCC retail is Arabic/English bilingual, institutional English; Pakistan retail Urdu/English; Urdu Nastaliq needs HarfBuzz-class shaping (Noto Nastaliq) and likely server-side rasterization.
- Competitive: no Arabic-first / GCC-regulated finance content tool exists; closest is Qadi (regulatory AI, no content layer) and human Arabic agencies (no gate); structural analog is Veeva Vault PromoMats (pharma DTC).
