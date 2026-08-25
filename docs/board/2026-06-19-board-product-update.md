# A47 — Product Update to the Board

**Period covered:** March 15 → June 19, 2026
**Prepared:** June 19, 2026
**Read time:** ~7 minutes

---

## 1. The one thing

In the three months since March 15, A47 went from a single-format AI newsroom to a multi-format agentic platform with a proven engine, an enterprise pipeline, and two new product bets. We shipped three major launches, opened a fourth product vector, and proved the core out at real volume: **10,000+ pieces of content generated, 90%+ render reliability at scale, and a 91% repeat-use rate among everyone who tried it.**

The strategic shift this quarter: we stopped chasing consumer signups and started building the layers that turn a working engine into a fundable business — the enterprise House Lens pipeline, a new short-drama video category, and a regulated-finance wedge that breaks ground now. **Q3 is about converting all of it into paying B2B revenue.**

---

## 2. March 15 → today: the leap

| | March 15, 2026 | June 19, 2026 |
|---|---|---|
| **Product** | Single-format AI newsroom, pre-launch | Multi-format agentic platform (video, image, carousel, text) |
| **Proof** | Internal demos | 534 users · 10,000+ assets · 90%+ reliability at scale |
| **Enterprise** | None | House Lens pipeline live — **8 publishers onboarded** (interview → master lens → definitive, audit trail) |
| **Categories** | News-to-clip | + Story Studio (narrative short-drama video) |
| **Positioning** | Generic "AI newsroom" | **"The agentic newsroom for digital publishers"** — named ICP, House Lens as moat |
| **Next vector** | — | GCC/Pakistan compliant finance-content platform (schema shipped June 19) |

---

## 3. What we shipped

Four arcs, in order. Each one moved the company, not just the changelog.

**The engine scaled and hardened (Mar–Apr).** We expanded the AI-video stack to four model families (Seedance 2.0, Wan 2.7, HappyHorse 1.0, plus Seedream for image), added frame-level visual correction, shipped the video-template and presenter/voice system with an onboarding handbook, and rotated multi-account capacity to run at scale. We then stress-tested the platform to 600 virtual users and 200 concurrent render slots with a 97.8% real-render success rate and zero data-isolation violations. The engine is production-grade, not a prototype.

**We built the enterprise wedge (May 8–13).** The Clients / House Lens pipeline shipped — roughly 30 commits delivering staff-gated client workspaces, a five-step Master Lens interviewer that captures a publisher's editorial DNA, a full editorial-guideline pipeline, and an append-only audit trail. This is our first real B2B surface: the mechanism by which a publisher becomes a managed, recurring client. **Eight real publishers are already onboarded through it** — including Geo and HarPal Geo (major Pakistani networks), SAYS (says.my), MENA Fintech, and South Era Network — each with a named editorial owner and a completed onboarding interview. They sit at the interview-and-lens stage today, not yet contracted; this is the warm pipeline Q3 converts.

**We relaunched for credibility (May 21–27).** A full rebuild of a47media.com — flagship homepage, company, solutions, customers and investors pages, a cost-per-story economics chart, real partner logos, founder photos, and a six-agent pipeline animation — all on one unified editorial design system shared by product and site. This was the credibility reset ahead of fundraising conversations.

**We opened a new category (Jun 12–19).** Story Studio shipped end-to-end: idea → beats → script → references → storyboard → shots, rendered as continuous short-drama video with a node-canvas editing mode, keyframe and match-cut continuity, per-shot motion boards, multi-model rendering, and a back-to-back preview player. It puts A47 into the fastest-growing short-form vertical (TikTok / YouTube Shorts / ReelShort-style drama) with a differentiated, narrative-native pipeline. On June 19 we also landed the first schema for the GCC finance vector — the next bet is already in code.

### The repositioning was a strategy move, not a redesign

This quarter A47 deliberately repositioned from a generic AI newsroom to **the agentic newsroom for digital publishers**, with a defined ICP — *"publishers, OTT platforms, and financial media across MENA, South Asia, the UK, and the US"* — and a clear moat. The site now says it plainly: *"Built for publishers. Used by publishers."* and *"A47 ships under your masthead with no human in the loop."*

The moat is **House Lens** — the masthead's editorial DNA (voice, perspective, standing positions on recurring topics) captured once and applied automatically to every output. That is the thing a horizontal AI-video tool cannot replicate, and it is now a shipped product surface, not a pitch.

### The production engine behind it

The board sees the web app, but two fast-moving internal toolchains do the actual content production — and both iterated hard this quarter (~150 commits combined):

- **agency-os** — our AI-native content-operations plugin (16 skills; v0 → v0.11.6 in under a month). It runs the full agency workflow: onboard a brand, research it, brainstorm → draft → **QA-review**, generate images, and publish to WordPress, Post for Me, AP Media, and Getty. This is where the Client section compounds: **the client voices we capture in House Lens feed agency-os's brand-packs**, so every piece is produced in the masthead's documented voice. Wiring that House Lens ↔ agency-plugin integration is active work now.
- **a47-10x-team-plugins** — our automated news-video pipeline (video skill v1.5 → v2.22, 100+ commits): script → b-roll sourcing (AP / Reuters / Getty plus an AI b-roll engine) → captions → an After-Effects template library → final render, with voice management and lipsync. It is the engine behind the downloadable video templates in the Workbench.

What these engines generate shows up in the platform numbers above and in client deliverables; the runtime outputs aren't the headline — the rate at which the production system itself is improving is.

---

## 4. The numbers, told straight

We are showing these to the board exactly as they sit in the database, including the part a naive deck would hide.

**The proof points — strong and real:**

- **534 users**, effectively all built in this window (46 existed before March 15; 488 joined since).
- **10,279 AI media assets generated** — 6,653 videos and 3,626 images — plus 1,636 editorial content runs and 2,981 artifacts.
- **Reliability at scale:** 90.4% video render success (6,012 of 6,653), 95.2% image success.
- **Engagement depth is the standout.** Of the 329 users who generated anything, **299 came back for more — a 91% repeat rate.** 208 are power users (10+ pieces), 61 are heavy users (50+), the median user made 16 pieces, and our top user made 412. Depth of use like this is the hardest signal to manufacture, and it is the clearest evidence the product delivers real value to the people who actually adopt it.

**The honest part — usage peaked at launch and we let it dip on purpose:**

| Month | Signups | Active creators | AI pieces |
|---|---|---|---|
| March | 370 | 275 | 6,951 |
| April | 51 | 119 | 2,342 |
| May | 73 | 53 | 628 |
| June (partial) | 7 | 17 | 358 |

March was a real launch-and-event burst — and we've verified it was real, not seeded: of 370 March signups across 54 distinct email domains, only ~4 were test accounts, and **271 of them (73%) actually generated content.** A 73% activation rate is exceptional. What we *didn't* do was retain the long tail or re-inflate the curve — only 150 of those creators stayed active past March. That was a deliberate trade: we spent Q2 building the enterprise pipeline, the new category, and the regulated wedge rather than pouring fuel back into a consumer top-of-funnel we weren't yet equipped to convert. The dip is the visible cost of that choice. The 91% repeat rate among activated users is the evidence the choice was sound — the engine keeps the people who engage — and building the activation-and-retention machine to hold the *next* funnel is the first item in Q3.

**A first monetization signal.** During the launch window, **32 international users paid real money for credit packs** — roughly **USD 355** in total, at about $10 a pack — with nothing since April 24. It's small, and it isn't the business model. But it proves willingness to pay. The real revenue model is **B2B: managed publishers at roughly $50 per piece**, and that is what Q3 converts — starting with the eight publishers already onboarded.

> **Two proof points, kept separate.** Our own dogfooded newsroom, **a47news.ai, has produced 15,000+ verified stories at ~$0.20 each** — proof the full system works end-to-end. The 534-user / 10,000-asset numbers above are the **platform that publishers use**. Together: the system works for us, *and* others use it intensely.

*[Three charts to embed in the final version: cumulative assets over time; the power-user distribution (the hero chart); and active-creators-per-month with March annotated as the launch burst.]*

---

## 5. Opportunities — captured and missed

**Captured this quarter:**
- The enterprise revenue surface (House Lens client pipeline) — built and live.
- A new content category (Story Studio) in the fastest-growing short-form vertical.
- A regulated-finance wedge (GCC/Pakistan) identified, scoped, and now breaking ground in code.

**Missed or deliberately traded off — and the Q3 fix for each:**
- **No activation-and-retention machine to hold the March funnel.** We generated a large top-of-funnel burst and didn't yet have the onboarding and re-engagement loops to convert it. → *Q3: build the activation machine.*
- **Podcast generation drafted but unshipped.** The code exists; the orchestration wasn't hardened in time. → *Q3 candidate once B2B conversion is underway.*
- **TikTok / YouTube direct posting slipped.** We shipped X and LinkedIn; the other two await platform-API maturity. → *Q3 as the destinations stabilize.*

We are naming these plainly because a board that trusts the misses will trust the wins.

---

## 6. Q3 2026 — a sneak preview

This is what the raise accelerates.

- **The GCC / Pakistan compliant finance-content platform** — the revenue unlock. A regulated-content layer (hash-chained audit, jurisdiction-aware rule engine, forced human approval where creator ≠ approver) aimed at compliance-bound financial firms. Two of our named partners already sit in that segment. Schema shipped June 19; the plan is written.
- **B2B conversion through House Lens** — turn the enterprise pipeline we built in Q2 into signed, recurring publisher engagements.
- **Story Studio M2** — audio assembly, inter-shot transitions, and multi-episode series management, taking the new category from launch to depth.
- **The activation-and-retention machine** — the funnel loop we consciously skipped in Q2, so the next acquisition push compounds instead of leaking.

---

## 7. Why now, why us

The consensus that vertical, AI-native services will win is already priced in. The open question is **who owns the publisher vertical** — and A47 already does. We have a live, dogfooded newsroom shipping 15,000+ verified stories at $0.20 each, a multi-format engine proven at volume, named pilot partners across MENA, South Asia, the UK and the US, and a moat that horizontal tools structurally can't copy: **House Lens — every output rendered in the masthead's own editorial voice, under its own masthead, with no human in the loop.**

Headline-to-clip tools make videos. Generic AI-video apps make clips. A47 runs a publisher's entire content operation in their voice — and now does it with enterprise rails, a new category, and a regulated wedge underneath. That is the difference between a feature and a company.

---

### Data notes (for internal review before circulation)

- **March cohort — verified real (June 19).** 370 signups across 54 distinct email domains; only ~4 test-patterned accounts; **271 (73%) activated** by generating content. Not a seeded or bot spike. The Q2 falloff is genuine retention, not vanishing fake accounts — which is why "build the retention machine" is the lead Q3 item.
- **Client workspaces — verified (June 19).** 10 rows: 1 archived test ("New York Times"), 1 barely-started, and **8 real publishers** with named editorial owners and completed onboarding interviews (Geo, HarPal Geo, SAYS, MENA Fintech, South Era Network, Myco Sports, berita ks, south asian desk). Most sit at interview/lens stage; ~2–3 have an editorial guideline. Framed as "onboarded into the pipeline," **not** as paying clients — accurate.
- **Stripe — verified (June 19), USD only.** Stripe account: ATP Technology Ventures Sdn Bhd. USD credit-pack revenue since March 15: **USD 355 across 34 charges / ~32 distinct emails**, all Mar–Apr, none since April 24. The app logged 571 "purchase" credit-transactions, but most were promo-funded ($60-off / 100%-off codes → $0 checkout); only the USD charges above are real paid revenue. **MYR charges are excluded** — they belong to separate (non-A47) activity in the same entity. One ~USD 1,000 charge sits just *before* the window (~Mar 12); confirm whether it's an A47 pilot prepayment before citing it.
- Stickiness ratios are computed across all generating users; phrased here as "among everyone who tried it," which is accurate.
- The $0.20/story figure already appears on the public investors page, so it is board/investor-appropriate — keep it out of client-facing and social material.
- **Repo activity (GitHub, verified June 19):** agency-os = 54 commits, v0 → v0.11.6 (May 7–Jun 3), 16 skills; a47-10x-team-plugins = 100+ commits, video skill v1.5 → v2.22. Runtime outputs are gitignored, so generation volume is evidenced by the Workbench numbers, not the repos themselves.
- Source: live Supabase pull + Stripe (ATP Technology Ventures) + git history across three repos, June 19, 2026. Brief: `docs/brainstorms/2026-06-19-board-product-update-requirements.md`.
