# A47 Media — Website Implementation Brief

**For:** Website editor / designer / developer
**From:** A47 Media leadership (Ali Rizvi, Andre Teow)
**Date:** May 2026
**Status:** Ready for build. All copy is shipping copy unless marked `[PLACEHOLDER]`.

---

## 0. How to use this brief

This document is everything you need to redesign and rebuild a47media.com end-to-end. Read top to bottom once before starting. Then use it as a working reference while you build.

- **§1 — §3** is project framing. Read once.
- **§4 — §6** is the design system (voice, components, visual direction). Set this up before you build any page.
- **§7** is the page-by-page build spec. This is the bulk of the work — every page on the new site is here, with URL, SEO meta, hero, sections, body copy, and component callouts ready to drop in.
- **§8 — §11** is implementation detail (forms, redirects, SEO, phased plan).
- **§12** is the list of items A47 will provide separately (logos, headshots, customer scope copy, the chart images).

If a section says `[BRACKETED]`, that copy is being filled in by A47 and will be sent to you separately — leave it as-is for now.

If you spot a contradiction or have a design question, log it and we'll resolve in the weekly review. Don't guess.

---

## 1. Project overview

A47 Media is an AI-native service agency for digital publishers. We run the production layer of a publisher's content operation — monitoring sources, verifying every claim, writing in the publisher's voice, producing every format, and publishing across every channel — using a team of six AI agents.

The current website (a47media.com) positions A47 as a horizontal AI platform for generic enterprises. Wrong category, wrong buyer, wrong defensibility story. This rebuild repositions the entire site around publishers: news media, OTT/streaming platforms, and financial/trade publications.

**Forcing function:** YC Spring 2026 / a16z Speedrun investor due diligence + enterprise pilot conversion. The site has to do two jobs simultaneously:

1. Convince an editor-in-chief or OTT COO that A47 is the right service to run their content operation.
2. Convince a YC or a16z investor that this is a defensible vertical infrastructure play, not a generic AI tool.

Both audiences want the same thing: a sharp, focused site that signals A47 is a serious vertical-specific company with real customers, real production, and real moat IP.

**Build target:** 12 pages. Three weeks of work, phased. Mobile-responsive. SEO-clean. Fast.

---

## 2. Audience & positioning

**Primary audience:** Editors-in-chief, heads of digital, OTT COOs, founders of digital publications, financial newsletter operators. People who run a newsroom or publication and are buying a service, not a tool.

**Secondary audience:** AI-focused VCs (YC partners, a16z Speedrun, seed VCs evaluating an AI agency thesis). They will visit the site after seeing the deck.

**The site is NOT for:** corporate marketing teams, e-commerce brands, individual content creators. If your design language pulls toward those audiences, course-correct.

**Reference points (positioning, not visual):** Reuters Connect (modernized), Storyful, Newscred. Service-led, vertical-specific, infrastructure-grade. Not Jasper. Not Writer. Not Notion. Not Webflow.

---

## 3. Information architecture

### 3.1 Sitemap (12 pages)

```
a47media.com/
├── /                                      Home
├── /how-it-works                          How A47 works (platform overview)
│   ├── /how-it-works/pulse                 Pulse — Media monitoring
│   ├── /how-it-works/verify                Verify — Multi-source verification
│   ├── /how-it-works/canvas                Canvas — Writing
│   ├── /how-it-works/editorial             Editorial — Editorial DNA
│   ├── /how-it-works/studio                Studio — Production
│   └── /how-it-works/press                 Press — Distribution
├── /solutions/news-publishing             Solutions: News & Publishing
├── /solutions/ott-streaming               Solutions: OTT & Streaming
├── /solutions/financial-trade             Solutions: Financial & Trade Media
├── /customers                             Customers
├── /company                               Company (replaces /about)
├── /contact                               Contact
├── /privacy-policy                        Privacy Policy (existing — no change)
└── /terms-of-service                      Terms of Service (existing — no change)
```

### 3.2 Top navigation

```
[A47 Logo]    How it works    Solutions ▾    Customers    Company    [ Book a paid pilot ]
```

- "How it works" is a single link to `/how-it-works`. The six agent pages are reachable from inside that page (left-rail nav or in-page anchors — designer's call, see §4).
- "Solutions ▾" is a dropdown with three items: News & Publishing, OTT & Streaming, Financial & Trade Media.
- The CTA button is the only colored element in the nav. It always reads "Book a paid pilot." It links to `https://cal.com/alirizvi-a47/30min`.

### 3.3 Footer

```
ABOUT                  SOLUTIONS                       HOW A47 WORKS              CONNECT
A47 Media              News & Publishing               Pulse                       ali@a47.ae
A47 News (a47news.ai)  OTT & Streaming                 Verify                      Book a pilot
                       Financial & Trade Media         Canvas                      LinkedIn
                                                       Editorial
                                                       Studio
                                                       Press

Headquarters: Building 3, Dubai Media City, Dubai, UAE
Engineering: Level 8, Bangunan AICB, Kuala Lumpur, Malaysia

© 2026 A47 Media   ·   Privacy Policy   ·   Terms of Service
```

Footer copy lives once and is included on every page.

### 3.4 Redirects (mandatory on launch)

301 redirect every old URL to its new equivalent. Do not drop any old page without a redirect.

| Old URL | New URL |
|---|---|
| `/about` | `/company` |
| `/platform/content-video` | `/how-it-works` |
| `/platform/content-video/corecast` | `/how-it-works/pulse` |
| `/platform/content-video/canvas` | `/how-it-works/canvas` |
| `/platform/social-branding` | `/how-it-works` |
| `/platform/social-branding/imprint` | `/how-it-works/editorial` |
| `/platform/social-branding/resonance` | `/how-it-works/press` |
| `/solutions/corporate-enterprise` | `/solutions/news-publishing` |
| `/solutions/ecommerce-retail` | `/solutions/news-publishing` *(or `/`)* |

Note: the existing Corecast page split into two (Pulse + Verify). Default the redirect to `/how-it-works/pulse`. We can add a content block on Pulse pointing readers to Verify if they came looking for the verification capability.

---

## 4. Voice & tone — copy rules

A47's voice is "Vox clarity + magazine polish + calm confidence." Use this section as a pass/fail test for every sentence on the site. If a sentence doesn't pass, rewrite it.

### 4.1 The five rules

1. **Two-beat declarative for headlines.** Short statement, short statement, second beat earning the first.
   - *"Take the pulse. Surface the signal."*
   - *"Verified before it's written."*
   - *"Faster than the wire. Deeper than the desk."*
   - *"Publish everywhere. Touch nothing."*

2. **Service framing, never platform framing.**
   - Use: *"We run." "We ship." "We produce."*
   - Avoid: *"Our platform enables." "The system automates." "AI-powered solutions."*

3. **Publisher language, not marketer language.**
   - Use: *masthead, byline, file, ship, splash, package, alert, wrap, embargo, slot, line, beat, desk.*
   - Avoid: *enterprise, brand, marketer, content team, operations leader.*

4. **Specifics over adjectives.**
   - *"50,000 stories shipped, zero editorial FTEs"* beats *"massive scale."*
   - *"40-minute median cluster-to-publish"* beats *"real-time."*
   - Numbers earn trust adjectives can't.

5. **Calm confidence, not hype.**
   - Cut every *"revolutionary," "groundbreaking," "game-changing," "powerful," "next-generation."*
   - Declarative beats hyperbolic. If something is true, you don't need to claim it's powerful — you just say what it does.

### 4.2 Words to keep, words to kill

| USE | AVOID |
|---|---|
| newsroom · masthead · byline · file · ship · publication · publisher · editor | enterprise · brand · marketer · content team · operations leader |
| service · agency · we run · we produce · we ship | platform · solution · system · empowers · enables |
| verified · benchmarked · cross-checked · sourced | intelligent · smart · AI-driven · powerful |
| 40 minutes · 50,000 stories · 400 sources · 0.1% manual correction | fast · scalable · enterprise-grade · real-time |
| clone · learn · mimic · match · preserve | transform · revolutionize · disrupt · innovate |

### 4.3 Pass/fail examples

| Off-voice (rewrite) | On-voice (use as-is) |
|---|---|
| "Our intelligent AI platform empowers enterprise content teams to scale operations." | "A47 ships every story your masthead needs in every format you publish in. In your editorial voice. In under 40 minutes." |
| "We help businesses transform their content operations from manual workflows." | "We run the production layer of your newsroom so your editors can do the work AI can't." |
| "Discover the power of AI-driven content operations." | "See A47 run a story for you. Send three URLs from your masthead." |

### 4.4 Tense, person, punctuation

- **Person:** "We" (A47) and "your" (the publisher). Avoid "users," "clients," "customers" — say "newsrooms," "publishers," "publications," or "your masthead."
- **Tense:** Present tense. "A47 runs," "Verify benchmarks," "Studio produces." Not future ("will run") or marketing-future ("designed to run").
- **Punctuation:** Em dashes (—) for emphasis. Periods over commas in headlines. No exclamation marks anywhere. No emoji.
- **Numbers:** Always written with the unit visible — "50,000+ stories," "400+ sources," "40 min." Never "50K" alone.

---

## 5. Visual direction

This is positioning, not pixel-perfect art direction. Designer interprets within these guardrails.

### 5.1 Mood

- **Magazine-grade editorial,** not SaaS landing page.
- Think: a publication that happens to sell a product. Not a product that happens to have a marketing site.
- Reference (mood, not styling): *The Information, Stratechery, Semafor, Reuters Institute reports.*
- Anti-reference: *Jasper.ai, Writer.com, generic Webflow B2B templates.*

### 5.2 Typography

- **Headlines:** A serif with editorial weight (recommend GT Sectra, Tiempos Headline, Söhne Mono, or similar). Strong hierarchy at H1/H2.
- **Body:** A clean modern sans (recommend Inter, Söhne, or similar). Generous line height (1.6-1.7).
- **Numbers / stats:** Tabular figures, slightly larger weight. Numbers should feel newsroom-confident.
- **Avoid:** rounded geometric sans (Poppins, Nunito) — reads as friendly SaaS, not editorial.

### 5.3 Color

Palette is intentionally restrained. The site should look like an annual report from a serious publication, not a startup product page.

- **Background:** off-white warm (#FBFAF7 or similar). Not pure white.
- **Primary text:** near-black (#1A1A1A).
- **Muted text / captions:** mid-gray (#7A7A7A).
- **Rules / dividers:** light gray (#D0D0D0).
- **Accent (used sparingly):** warm rust (#B8451E) for emphasis, CTA buttons, chart highlights.
- **Secondary accent:** deep teal (#0E4A5C) for secondary chart series and tertiary UI.
- **Callout backgrounds:** warm off-white (#F4F1EA) for pull-out sections.

The accent color is the only saturated element on the site. Use it for the primary CTA button, the "in pilot with" label, and chart emphasis. Nowhere else.

### 5.4 Imagery

- **Editorial photography only.** No stock SaaS imagery. No 3D-rendered illustrations. No "abstract digital network" patterns.
- **Acceptable image types:**
  - Photos of newsrooms, editorial work in progress, journalists at work (licensed or A47-shot).
  - Screenshots of a47news.ai (the live A47 newsroom).
  - Charts and data visualizations in the site's color palette.
  - Founder portraits (provided by A47).
  - Customer logos (provided by A47).
- **The home page can launch without hero photography** if licensing is slow. The chart in §7.1 Section 2 carries enough visual weight on its own.

### 5.5 Motion

- Light. Editorial sites don't need parallax or scroll-triggered animations on every section.
- Acceptable: subtle fade-up on first scroll, hover state on cards, animated chart line draw on first view.
- Unacceptable: blob animations, particle effects, full-screen scroll-jacked product reveals.

### 5.6 Spacing & rhythm

- Generous. Treat each section as a magazine spread, not a packed product page.
- Section vertical padding: minimum 96px desktop, 64px mobile.
- Don't be afraid of empty space.

### 5.7 Mobile

- Mobile-responsive, mobile-clean. Most enterprise visitors will be on desktop, but YC partners and journalists will check on phones.
- Stat blocks and the chart on the home page have to remain legible at narrow widths. Consider stacking three-column stat blocks vertically on mobile rather than shrinking text.
- Top nav collapses to a hamburger; the "Book a paid pilot" CTA stays visible in the collapsed state.

---

## 6. Shared components

Build these once and reuse across pages. Naming below is illustrative — designer can adopt any naming convention.

### 6.1 Component: Primary CTA button
- Label varies by context but the most common is **"Book a paid pilot"**.
- Color: accent (warm rust, #B8451E).
- Always links to `https://cal.com/alirizvi-a47/30min`.
- Embed Cal.com inline if technically clean; otherwise open in new tab.

### 6.2 Component: Secondary CTA link
- Inline arrow link style: `Read about Pulse →`
- No background fill. Underline on hover.
- Color: primary text (#1A1A1A).

### 6.3 Component: Customer logo strip
- Used on home page §7.1 Section 1, plus solution pages where named customers exist.
- Layout: horizontal row, evenly spaced, monochrome treatment of all logos for visual coherence.
- Default order: Myco · Daman Markets · MENA Fintech · Timebeam.
- Above the strip: small label *"In paid pilot with"* in muted text.

### 6.4 Component: Three-stat block
- Used on home page §7.1 Section 5, Customers page §7.12 Section 3, and Verify page §7.4 Section 4.
- Three columns, each: a big number (with unit), a single line of explanation under it.
- Numbers in tabular figures, slightly larger than body. Explanation in muted text.
- Examples (locked):
  - **50,000+** stories shipped from a47news.ai
  - **400+** sources monitored
  - **40 min** median cluster-to-publish
  - **0.1%** manual correction rate

### 6.5 Component: Two-column "before/after" or "vs." block
- Used on home page §7.1 Section 7 ("Why A47").
- Three columns side by side, each with a small label header, a one-line title, and 2-3 lines of explanation.
- Subtle dividers between columns.

### 6.6 Component: Pull quote / callout box
- Used for key statements that need emphasis.
- Treatment: warm off-white background (#F4F1EA), 1px top border in primary text color (a thicker accent line), left and right padding generous.
- Body text in italic or larger weight (designer's call).

### 6.7 Component: Six-agent grid
- Used on home page §7.1 Section 4 and "How A47 works" page §7.2 Section 2.
- 3×2 grid on desktop, 2×3 on tablet, 1×6 on mobile.
- Each card: agent name (Pulse, Verify, etc.), one-line capability description, secondary CTA link to the agent page.
- Optional: small icon per agent (designer can illustrate). If illustrated, keep them line-art style — no 3D, no gradients, no brand colors except the accent.

### 6.8 Component: Workflow diagram
- Used on "How A47 works" page §7.2 Section 1.
- Six-step horizontal flow: *Sources → Pulse → Verify → Canvas → Editorial → Studio → Press → Every channel.*
- Each node labeled. Arrows between. Caption underneath.
- Stack vertically on mobile.

### 6.9 Component: Engagement timeline
- Used on "How A47 works" page §7.2 Section 5, and on each solution page.
- Four-step timeline: Week 1, Week 2, Week 3, Week 4. Each with a single-line description of what happens.
- Horizontal on desktop, vertical on mobile.

### 6.10 Component: Embedded chart
- Two charts to be provided as PNG (see §12 — A47 will provide).
- Should be embedded inline, full-width within the content column.
- Source citation appears immediately below in muted text.
- On mobile: chart scales to viewport width; if legibility breaks, swap to a vertical-orientation alternate (designer's call — provide both if budget allows).

### 6.11 Component: Cal.com booking embed
- On the contact page §7.14, embed the Cal.com 30-min booking flow inline rather than opening a new tab.
- URL: `https://cal.com/alirizvi-a47/30min`
- On all other pages, the "Book a paid pilot" CTA opens this URL in a new tab.

### 6.12 Component: Contact form
- Used on contact page §7.14 Section 3.
- Fields: Name (required) · Email (required) · Company (required) · Role (required) · Type of publication (dropdown — see §8.1) · Message (required, 500-char min).
- Submit button label: "Send".
- Success state: replace form with the message *"Got it. We respond inside 12 hours, every working day. If you've sent us details on your publication, expect a sample story produced by A47 in your editorial voice within 48 hours."*
- Backend integration: A47 will provide the endpoint or form service (Formspree, HubSpot, custom — TBD).

---

## 7. Page-by-page build specs

For each page below: URL, page title (`<title>`), meta description, hero, sections, body copy, components, visual notes.

All copy is shipping copy. Use it verbatim unless flagged `[BRACKETED]`.

---

### 7.1 Home — `/`

- **Page title:** *A47 Media — An AI-native service agency for publishers*
- **Meta description:** *We run your newsroom's content operations on a team of six AI agents. Verified, on-brand, every format, every channel. Book a paid pilot.*
- **OG image:** Use the newsroom-decline chart (§12) or a clean wordmark on accent color.

#### Hero
- **H1:** *An AI-native service agency for publishers.*
- **Subhead:** *We run your newsroom's content operations on a team of six AI agents — monitoring, verifying, writing, applying your editorial, producing every format, and publishing everywhere. The output of a 50-person newsroom. The headcount of two.*
- **Primary CTA:** Book a paid pilot → `https://cal.com/alirizvi-a47/30min`
- **Secondary CTA:** See it run live → `https://a47news.ai`
- **Visual notes for designer:** Hero is text-led, no hero photography needed at launch. Generous vertical padding. Headline can break into two lines: *"An AI-native service agency / for publishers."*

#### Section 1 · Proof strip
- **Label (small caps, muted):** *In paid pilot with*
- **Logos:** Myco · Daman Markets · MENA Fintech · Timebeam
- **Subline:** *Plus active engagements with a top-3 GCC newsroom, the leading English-language daily in South Asia, a major UK tabloid group, and a leading financial intelligence platform.*
- **Component:** §6.3 Customer logo strip

#### Section 2 · The problem
- **H2:** *Newsrooms are shrinking. The audience isn't.*
- **Body:** *U.S. newsroom employment fell 26% between 2008 and 2020. UK and US journalism shed another 3,000+ jobs in 2025 alone. Abu Dhabi's The National cut 28 journalists in a single round in January 2025 — the biggest in the paper's history. The publishers who survive the next decade aren't the ones who hire faster. They're the ones who stop hiring for the work AI should be doing.*
- **Embedded chart:** `charts/newsroom_decline.png` *(provided separately by A47)*
- **Caption (muted, italic):** *Source: Pew Research Center, July 2021. Newsroom employees include reporters, editors, photographers, and videographers in newspaper, broadcast television, cable, radio, and digital-native publishing.*
- **Inline citations:** Numbers in body link out to source URLs. See §11 for full reference list.

#### Section 3 · What we do
- **H2:** *We don't sell software. We run your content operation.*
- **Body 1:** *A47 is an AI-native service agency for publishers. We embed a team of six AI agents into your newsroom — monitoring sources, verifying every claim, writing in your voice, producing every format, and publishing everywhere your audience lives. You get the output of a 50-person newsroom for the cost of a senior editor.*
- **Body 2:** *It's an agency relationship with a software cost structure. We sign an annual engagement, set up the system on your sources and your editorial, and ship content under your masthead from week one. Per Sequoia: services are the new software. We're built that way from day one.*

#### Section 4 · The six agents
- **H2:** *Six agents. One newsroom. Yours.*
- **Component:** §6.7 Six-agent grid
- **Card content:**
  - **Pulse** — Monitors 400+ sources continuously. Surfaces what matters to your masthead. *Read about Pulse →*
  - **Verify** — Multi-source verification baked in at the platform layer. Defends against AI hallucination before generation, not after. *Read about Verify →*
  - **Canvas** — Researches, frames, and writes the story in your editorial voice. *Read about Canvas →*
  - **Editorial** — Your masthead's editorial DNA — voice, stance, audience, regional context. Cloned. *Read about Editorial →*
  - **Studio** — One source. Every format. Article, video, podcast, carousel, newsletter, alert. *Read about Studio →*
  - **Press** — Publishes everywhere correctly formatted, on schedule. *Read about Press →*

#### Section 5 · Live proof
- **H2:** *We bet our own newsroom on it.*
- **Body:** *a47news.ai is a working publication operated entirely by A47. Every story, every image, every alert produced and shipped without human intervention. We run it the same way we'd run yours.*
- **Component:** §6.4 Three-stat block
  - **50,000+** stories shipped from a47news.ai
  - **400+** sources monitored — including The New York Post, Al Jazeera, BBC News, Financial Times, Bloomberg
  - **40 min** median cluster-to-publish · **0.1%** manual correction rate
- **CTA:** Visit the live newsroom → `https://a47news.ai`

#### Section 6 · Who we work with
- **H2:** *Built for publishers. Used by publishers.*
- **Body:** *We work with three kinds of media operator:*
  - *News & publishing — newsrooms shrinking faster than their audiences. We replace the wire-service-plus-freelancer-plus-internal-team stack with a single agent-driven service.* → News & Publishing
  - *OTT & streaming — platforms producing more original content than they can promote. One episode becomes thirty marketing assets per release.* → OTT & Streaming
  - *Financial & trade media — newsletter operators and B2B publications competing on speed and depth. Production cycles compressed from days to minutes without losing rigor.* → Financial & Trade Media
- **Visual notes:** Three short paragraphs, each with a "→ link" treatment to the relevant solution page.

#### Section 7 · Why A47
- **H2:** *Faster than your agency. Sharper than your stack.*
- **Component:** §6.5 Three-column "vs." block
  - **VS. AGENCIES** — Same on-brand output. A fraction of the cost. 10× faster turnaround. Six AI agents, one engagement, one masthead.
  - **VS. SAAS TOOLS** — You don't get another tool to manage. You get a service that ships. The agents sit underneath — you only see the output.
  - **VS. IN-HOUSE** — We don't replace your editors. We replace the work that exhausts them. Your team curates and judges. Our agents produce.

#### Section 8 · Team
- **H2:** *Built by operators who ran content at scale.*
- **Body:** *A47 is built by Ali Rizvi — operator of a digital-first media company before A47, ex-Alibaba, and ex-VEON — and Andre Teow, who scaled India's #2 short-video platform to 30M users in under two years and ran an AI product studio before this. Engineering runs from Kuala Lumpur.*
- **CTA:** Meet the team → `/company`

#### Section 9 · Final CTA
- **H2:** *See A47 run a story for you.*
- **Body:** *Send three URLs from your masthead. Inside 48 hours we come back with the same stories — verified across multiple sources, written in your editorial voice, produced as video, podcast, article, and carousel. No deck. No discovery call. The output is the pitch.*
- **Primary CTA:** Book a paid pilot → `https://cal.com/alirizvi-a47/30min`
- **Visual notes:** This section can be set against an off-white callout background (§6.6 styling extended to full-width). Make the offer feel like an editorial declaration, not a sales pitch.

---

### 7.2 How A47 works — `/how-it-works`

- **Page title:** *How A47 works — Six agents that run your newsroom's content operation*
- **Meta description:** *Pulse, Verify, Canvas, Editorial, Studio, Press. Six AI agents working in sequence to monitor, verify, write, brand, produce, and publish — under your masthead.*

#### Hero
- **H1:** *Six agents. One newsroom. Yours.*
- **Subhead:** *A47 runs as six AI agents working in sequence — Pulse, Verify, Canvas, Editorial, Studio, Press. Each does one job. Together they replace the entire content operation.*
- **Primary CTA:** Book a paid pilot

#### Section 1 · The flow
- **Component:** §6.8 Workflow diagram
- **Diagram content:** *Sources → [Pulse monitors] → [Verify checks] → [Canvas writes] → [Editorial applies your DNA] → [Studio produces every format] → [Press distributes] → Every channel*
- **Caption underneath:** *"Median time from source to published story across every format on a47news.ai: 40 minutes."*

#### Section 2 · The six agents
- Same six cards as Home §7.1 Section 4. Repeat for the visitor who lands here directly.

#### Section 3 · Why agents, not software
- **H2:** *You don't manage A47. A47 manages itself.*
- **Body 1:** *The fastest way to lose time on a tool is to manage it. A47 isn't a dashboard you log into — it's a service that runs against your sources, your editorial, and your channels. Your team sees the output. We handle everything underneath.*
- **Body 2:** *If you want oversight, you have it: every story can route through your editor's queue before publication. If you don't, it doesn't — A47 ships under your masthead with no human in the loop. Both modes work, side by side, story type by story type.*

#### Section 4 · The compounding moat
- **H2:** *The system gets sharper every day you run it.*
- **Body:** *Every editor edit, every approval, every reject, every reader signal feeds back into your Editorial model and the underlying review system. After 6 months on A47, the system knows your editorial taste better than your own team's onboarding documents. After 12 months, it's automatic. We call this the compounding loop — and it's the reason switching costs grow with every story you ship.*

#### Section 5 · What a typical engagement looks like
- **H2:** *Week 1 to live, 30 days.*
- **Component:** §6.9 Engagement timeline
- **Timeline content:**
  - **Week 1 — Source mapping.** Pulse connected to your sources, RSS feeds, social, custom feeds.
  - **Week 2 — Editorial trained.** We ingest your archive, stylebook, 5-10 reference reporters. Editorial built and tested.
  - **Week 3 — Production setup.** Studio templates configured. Pilot stories produced and reviewed. Editorial guardrails set.
  - **Week 4 — Press live.** CMS and channels connected. First fully-automated stories ship under your masthead.
- **Below the timeline:** *From week 5: A47 ships under your editorial control, at the cadence you set, against the sources you choose.*

#### Section 6 · Commercial model (directional, no dollar figures)
- **H3:** *How we structure engagements.*
- **Body:** *Annual paid engagement, sized to your masthead — volume, languages, integrations. We benchmark against agency cost, not SaaS. You're hiring a team of agents to ship under your masthead, not licensing seats for your team to manage.*
- **CTA:** Want specifics? Book a 30-min call → `https://cal.com/alirizvi-a47/30min`

---

### 7.3 Pulse — `/how-it-works/pulse`

- **Page title:** *Pulse — Media monitoring across 400+ sources | A47 Media*
- **Meta description:** *Pulse continuously scans 400+ sources and ranks every story by relevance to your masthead. Not headlines. Signal.*

#### Hero
- **H1:** *Take the pulse. Surface the signal.*
- **Subhead:** *Pulse continuously scans 400+ sources — wire feeds, RSS, social platforms, regulatory databases, competitor pages, custom feeds you license — and ranks every story by relevance to your masthead.*
- **Primary CTA:** See Pulse in action → `https://a47news.ai`

#### Section 1 · 400+ sources, monitored continuously
- **Body:** *Default coverage includes The New York Post, Al Jazeera, BBC News, Financial Times, Bloomberg, and 395+ others spanning wires, social, regulatory, and trade. Custom coverage: anything you can give us a feed for — internal databases, paywalled sources you license, regional sources we don't yet cover. We add sources for you, weekly.*

#### Section 2 · Not just monitoring — ranking
- **H2:** *What stands out, ranked by what matters to you.*
- **Body:** *Pulse doesn't return a feed of headlines. It returns the small subset of stories that matter to your beat, your region, your audience, and your editorial mandate — ranked by relevance and trending velocity. Editor sees a focused queue, not a firehose.*

#### Section 3 · Custom configuration
- **Body:** *Your editor configures the rules — which beats matter, which signal types are noise, which sources are credible, which need extra scrutiny. Pulse adapts to your masthead, not the other way around.*

#### Section 4 · Direct pipeline to Verify
- **Body:** *Pulse doesn't just surface stories. It feeds them directly into Verify for fact-checking, then to Canvas for writing, then through Editorial, Studio, and Press. One ranked source becomes a published story across every format in 40 minutes (median, on a47news.ai).*

#### Stats block (§6.4)
- **400+** sources monitored continuously
- **24/7** ranking against your editorial priorities
- **< 1 min** signal-to-queue, every story

---

### 7.4 Verify — `/how-it-works/verify`

- **Page title:** *Verify — Multi-source fact-checking before generation | A47 Media*
- **Meta description:** *Verify benchmarks every claim against multiple independent sources before a single word is generated. The defense against AI hallucination, built into the workflow.*

#### Hero
- **H1:** *Verified before it's written.*
- **Subhead:** *Verify benchmarks every claim against multiple independent sources before a single word is generated. The defense against AI hallucination, built into the workflow.*
- **Primary CTA:** See verification in action → `https://a47news.ai`

#### Section 1 · The problem every editor has
- **H2:** *"How do I know it didn't make this up?"*
- **Body 1:** *It's the only question that matters. AI can write fluently. AI can write fast. AI cannot, by default, write true. The latest fact-checking data shows 16% of audited claims now involve AI-generated content — more than double the prior year. Hallucinations aren't a bug — they're the failure mode of generative models running without grounding.*
- **Embedded chart:** `charts/ai_hallucination_growth.png` *(provided separately by A47)*
- **Caption:** *Source: Reuters Institute for the Study of Journalism, "AI and the Future of News 2026."*
- **Body 2:** *Most newsrooms have responded by adding a fact-checking layer on top. That works, slowly. It's also the most expensive thing to scale. So either you don't scale, or you ship hallucinations.*
- **Body 3:** *A47 doesn't sit on top of the production process. We sit underneath it. Every claim is verified before generation, not after.*

#### Section 2 · How verification works
- **H2:** *Three checks. Every claim. Before generation.*
- **Numbered list (visually distinct — designer can treat as cards or numbered blocks):**
  1. **Multi-source benchmarking** — Verify pulls every reported version of the story from independent wires and primary sources. Disagreements between sources are flagged. Single-source claims are flagged. The agent writing the story never sees an unvetted fact.
  2. **Multi-model claim audit** — Each claim is independently audited by multiple frontier models running in parallel. Consensus is required to pass. Dissent is escalated to your editor.
  3. **Source credibility scoring** — Every source has a continuously-updated credibility score based on its track record. Your editor configures the threshold.

#### Section 3 · What your editor controls
- **H2:** *Verification is configurable. Trust isn't.*
- **Body:** *Your editor sets the rules. Minimum source count. Minimum credibility threshold. Categories that always require human review (legal, health, breaking, politically sensitive). A47 will not ship a story that fails your rules. The fall-back is always the editor.*

#### Section 4 · The proof
- **H2:** *Audited. Not asserted.*
- **Component:** §6.4 Three-stat block
  - **0.1%** manual correction rate across **50,000+** published stories on a47news.ai
  - **400+** independent sources triangulated against
  - **40 min** median cluster-to-publish, with verification baked in — not bolted on

#### Section 5 · Verify as a standalone
- **Body:** *Newsrooms touching breaking news, regulated industries, or politically sensitive coverage often adopt Verify first — before the rest of the stack. They license verification as a standalone service, then expand to the full A47 workflow once the trust is built.*
- **CTA:** Pilot Verify standalone → `https://cal.com/alirizvi-a47/30min`

---

### 7.5 Canvas — `/how-it-works/canvas`

- **Page title:** *Canvas — AI writing in your editorial voice | A47 Media*
- **Meta description:** *Once Verify has confirmed the facts, Canvas researches, frames, and writes the story in your editorial voice. Three frontier models in parallel. The strongest draft wins.*

#### Hero
- **H1:** *Canvas researches. Drafts. Frames.*
- **Subhead:** *Once Verify has confirmed the facts, Canvas researches additional context, frames the story for your audience, and writes — running three frontier models in parallel and picking the best output.*
- **Primary CTA:** See Canvas in action → `https://a47news.ai`

#### Section 1 · Not one model — three
- **H2:** *Three frontier models. The strongest draft wins.*
- **Body:** *Three independent frontier models each draft the story in parallel. The best output — judged against your editorial standards — is shipped. Single-model production is a single point of failure. Canvas eliminates it.*

#### Section 2 · Writes to your Editorial
- **Body:** *Canvas doesn't write generic AI prose. Every output is conditioned on your Editorial — your stance, your audience, your recurring perspectives, your structural conventions. The version your readers see is the version that passed three model checks and your editorial enforcement.*

#### Section 3 · Context, not replacement
- **H2:** *Canvas doesn't replace your reporters. It does the surrounding work.*
- **Body:** *Original reporting, source relationships, scoops, judgment — that stays with your newsroom. Canvas handles the surrounding work: research, context-gathering, the structural draft, the format adaptations. Your reporters file. Canvas amplifies.*

#### Section 4 · Story categories
- **Body:** *Canvas handles every category your masthead covers — breaking, explainer, feature, opinion, market wrap, podcast script, video script, alert, long read. Each has its own conventions. Canvas has trained models for each.*

---

### 7.6 Editorial — `/how-it-works/editorial`

- **Page title:** *Editorial — Your masthead's editorial DNA, cloned | A47 Media*
- **Meta description:** *Editorial learns how your publication thinks — voice, stance, audience, recurring perspectives — and applies it to everything A47 produces. Not a brand voice tool. A masthead in code.*

#### Hero
- **H1:** *Your editorial DNA. Cloned.*
- **Subhead:** *Editorial learns how your publication thinks — voice, stance, audience, recurring perspectives — and applies it to everything A47 produces. Not a brand voice tool. A masthead in code.*
- **Primary CTA:** Book an Editorial demo → `https://cal.com/alirizvi-a47/30min`

#### Section 1 · What brand voice tools get wrong
- **H2:** *Voice is the smallest dimension.*
- **Body lead:** *"Brand voice" tools learn your tone and your vocabulary. That's the easy part. They miss the four things that actually distinguish a publication from a tool generating content with that publication's name on it:*
- **Four sub-points (visually distinct):**
  - **Stance.** *How does your masthead read a story? Adversarial? Explanatory? Skeptical? Optimistic about technology, pessimistic about institutions?*
  - **Audience.** *Who is the reader? An executive in Dubai? A retail investor in Mumbai? A trade buyer in Lagos? Stories are written for them, not at them.*
  - **Frame.** *What's the lens you cover the world through? Geopolitics first? Capital markets first? Consumer first?*
  - **Recurring perspectives.** *Your masthead has positions on recurring topics — crypto, AI safety, monetary policy, the local opposition. Editorial learns and applies them.*

#### Section 2 · How Editorial is built
- **H2:** *Three weeks of training. One masthead in code.*
- **Numbered list:**
  1. **Archive ingestion** — 18-24 months of your published archive: articles, podcasts, social. The full corpus.
  2. **Stylebook ingestion** — Your house style guide, editorial standards, do-not-use lists, preferred sourcing conventions. Treated as constraints, not suggestions.
  3. **Editor calibration** — Your editor reviews 50-100 generated samples, flags what's off. Editorial updates against the corrections. Iteration runs until your editor approves a clean batch.
- **Body:** *From there, Editorial compounds. Every published story, every editor edit, every reader signal feeds back into the model. The longer you run on A47, the more like you we sound.*

#### Section 3 · Multiple voices under one masthead
- **H2:** *One publication. Many bylines.*
- **Body:** *Most publishers have a house voice and several distinctive reporter voices. Editorial stores all of them. Your house voice runs by default. Your senior columnists keep their voices when their bylines run. We can clone individual reporters if you want their cadence preserved.*

#### Section 4 · Regional & multilingual
- **H2:** *English. Arabic. Urdu. The same Editorial, four languages.*
- **Body:** *Built in Dubai, engineered in Kuala Lumpur, designed for publishers who write across languages. Editorial preserves your editorial standpoint when stories cross-translate — so the Arabic version reads like your masthead, not like a translation.*

#### Section 5 · What Editorial replaces
- **Three sub-points:**
  - **Style desk.** Continuous enforcement of your house style across every byline and channel.
  - **Senior editor review.** Stance and tone consistency that today only your most senior editors can guarantee.
  - **New-hire training.** Onboarding a reporter to your editorial DNA takes 6-12 months. Editorial is fluent on day one.

---

### 7.7 Studio — `/how-it-works/studio`

- **Page title:** *Studio — Multi-format production from a single source | A47 Media*
- **Meta description:** *Studio takes any verified, on-brand story and produces every format your masthead ships in — article, video, podcast, carousel, newsletter, alert, long read. Drops into your CMS.*

#### Hero
- **H1:** *One source. Every format. Seconds.*
- **Subhead:** *Studio takes any verified, on-brand story and produces every format your masthead ships in — article, video, podcast, carousel, newsletter, alert, long read. Drops straight into your CMS.*
- **Primary CTA:** Book a Studio demo → `https://cal.com/alirizvi-a47/30min`

#### Section 1 · Every format your masthead ships
- **H2:** *If you publish it, Studio produces it.*
- **Format list (visually distinct — designer can treat as a 3-4 column grid):**
  - **Article** — long-form, mid-length, or splash, in your house style.
  - **Video package** — anchor-led explainer or B-roll cut, captioned, branded.
  - **Podcast cut** — interview-style or single-host, in cloned reporter voices, ad-spaced.
  - **Newsletter** — daily or breaking, in your existing template, with house links and house formatting.
  - **Carousel** — single-story Instagram, LinkedIn, X carousels in your visual identity.
  - **Alert** — push notification copy + lock-screen card.
  - **Long read** — multi-source explainers and weekend features. Different model, different cadence.
- **Body:** *Custom formats are normal. If you ship something we haven't listed, we build the template in your first week.*

#### Section 2 · Input is whatever you have
- **H2:** *Wire copy. PDF. URL. Audio. Video. Brief.*
- **Body:** *Studio treats any source as raw material. A 200-word wire alert. A 40-page regulatory filing. A keynote video. A spreadsheet of company filings. A reporter's voice memo from the field. There is no formatting step. You give it the source. It returns every format you publish in.*

#### Section 3 · Two modes — review or automate
- **Two sub-points:**
  - **Review mode** — Every story drafts to your editor's queue. Editor approves, edits, or kills.
  - **Automate mode** — Stories ship under your masthead with no human in the loop. Used for breaking, market alerts, sports scores, and other formats where speed beats review.
- **Body:** *Most publishers run review mode for features and longform, automate mode for breaking and alerts. The mix is yours to set, story type by story type.*

---

### 7.8 Press — `/how-it-works/press`

- **Page title:** *Press — Distribution to every channel where your audience lives | A47 Media*
- **Meta description:** *Press takes finished stories from Studio and ships them to your CMS, newsletter, push, social, and syndication partners. Correctly formatted, on schedule, every time.*

#### Hero
- **H1:** *Publish everywhere. Touch nothing.*
- **Subhead:** *Press takes finished stories from Studio and ships them to every channel where your audience lives — your CMS, your newsletter, your push, your social, your syndication partners. Correctly formatted, on schedule, every time.*
- **Primary CTA:** Book a Press demo → `https://cal.com/alirizvi-a47/30min`

#### Section 1 · Built for the channels publishers use
- **H2:** *Publisher distribution, not marketing distribution.*
- **Channel list (CMS first — order matters):**
  - **CMS** — WordPress, Strapi, custom integrations. Stories drop as drafts or live posts.
  - **Newsletter** — Daily editions, breaking sends, custom segments.
  - **Push** — Web push, iOS, Android. Headlines and lock-screen copy generated by Studio, sent by Press.
  - **Syndication** — Partner networks, wire agreements, aggregator feeds. Formatted to each partner's spec.
  - **Social** — Facebook, Instagram, TikTok, LinkedIn, X, YouTube. Each platform gets the right format.
  - **Audio** — Custom RSS feeds, podcast platforms.

#### Section 2 · Schedule or ship now
- **Body:** *For breaking, Press ships immediately on Studio completion. For features and explainers, it queues to your publication schedule — peak audience times by region, by platform, by format. Your editor sets the rules. Press enforces them.*

#### Section 3 · Approval routing
- **Body:** *Stories can route through any approval chain you choose — single editor, two-editor sign-off, legal review for sensitive stories, custom rules per topic. Nothing ships without your green light if you don't want it to.*

#### Stats block (§6.4)
- **6** social channels live (Facebook · Instagram · TikTok · LinkedIn · X · YouTube)
- **WordPress · Strapi · custom** CMS integrations live
- **1 click** to publish everywhere · **0** manual reformatting

---

### 7.9 Solutions: News & Publishing — `/solutions/news-publishing`

- **Page title:** *News & Publishing — A newsroom that scales without hiring | A47 Media*
- **Meta description:** *A47 runs the production layer of your newsroom — monitoring, verifying, writing, producing, and publishing — so your editors focus on the work AI can't do.*

#### Hero
- **H1:** *A newsroom that scales without hiring.*
- **Subhead:** *A47 runs the production layer of your newsroom — monitoring, verifying, writing, applying your editorial, producing, and publishing — so your editorial team focuses on the work AI can't do: judgment, sources, and original reporting.*
- **Primary CTA:** Book a paid pilot → `https://cal.com/alirizvi-a47/30min`

#### Section 1 · The problem
- **H2:** *Your audience doubled. Your newsroom halved.*
- **Body:** *U.S. newsroom employment fell 26% between 2008 and 2020. UK and US journalism shed another 3,000+ jobs in 2025. Abu Dhabi's The National cut 28 journalists in January 2025 — its biggest round ever. Audience demand grew across every platform — web, push, newsletter, six social channels, two podcast feeds. The bridge between the two used to be agencies, freelancers, and overworked staffers. None of it scales. None of it survives the next cycle.*
- **Embedded chart:** `charts/newsroom_decline.png` *(provided separately)*
- **Caption:** *Source: Pew Research Center, July 2021.*
- **Body 2:** *The publishers who get out of this trap are the ones who stop hiring for the work AI should be doing — and reinvest the savings in original reporting, investigations, and editorial judgment.*

#### Section 2 · What A47 runs for your newsroom
- **H2:** *Production. Not editorial.*
- **Four sub-points:**
  - **Monitoring & verification** — Pulse + Verify reduce fact-check time on routine stories from hours to minutes.
  - **Production** — Every original story your reporters file, packaged into every format your masthead ships in. One filing produces seven outputs.
  - **House style enforcement** — Editorial guarantees consistency across every byline, every desk, every channel.
  - **Distribution** — CMS, newsletter, push, social, syndication. Correctly formatted everywhere, no manual reformatting.
- **What A47 doesn't do (callout style — §6.6):** *Original reporting, source relationships, scoops, judgment. That stays with your newsroom. We multiply your team's leverage; we don't replace your team.*

#### Section 3 · Typical engagement
- **Component:** §6.9 Engagement timeline
- **Three-line summary above the timeline:**
  - **Annual paid engagement** — sized to your masthead. Volume, languages, integrations. We benchmark against agency cost, not SaaS.
  - **Onboarding** — 4 weeks. Source mapping, Editorial training, CMS integration, editor calibration.
  - **Ongoing** — We embed with your newsroom team weekly. Your editor controls the rules. We ship under your masthead.

#### Section 4 · In pilot with
- **Body:** *Active engagements include a top-3 GCC newsroom, the leading English-language daily in South Asia, and a major UK tabloid group. References available under NDA.*
- **Pull quote (§6.6):** `[QUOTE — head of newsroom at one of the named or anonymized partners, ~25 words. Provided separately by A47.]`

---

### 7.10 Solutions: OTT & Streaming — `/solutions/ott-streaming`

- **Page title:** *OTT & Streaming — Every show. Thirty assets. Thirty seconds. | A47 Media*
- **Meta description:** *A47 turns one episode into thirty marketing assets — clips, articles, social packages, newsletters, push — all in your platform's voice, all on schedule.*

#### Hero
- **H1:** *Every show. Thirty pieces of content. Thirty seconds.*
- **Subhead:** *OTT platforms produce more original content than they can promote. A47 turns one episode into thirty marketing assets — clips, articles, social packages, newsletters, push — all in your platform's voice, all on schedule.*
- **Primary CTA:** Book a paid pilot → `https://cal.com/alirizvi-a47/30min`

#### Section 1 · The problem
- **H2:** *Your content team is buried.*
- **Body:** *Every original you greenlight needs a marketing surround: trailers, social cuts, articles, newsletters, push notifications, partner content, talent press. The bigger your slate gets, the further behind your surround falls. You ship the show; the surround ships two weeks late, or never. In-house teams burn out. External agencies price per asset and miss your brand. Either way, your retention metrics suffer because you missed the launch window.*

#### Section 2 · How A47 runs your content surround
- **Four sub-points:**
  - **Episode → assets, automatically.** We ingest the episode (or just the script, if it's pre-release). Studio generates every marketing format — clips, articles, carousels, newsletters, push copy.
  - **In your platform's voice.** Editorial learns your editorial voice across content categories — drama is written differently from comedy, premium differently from tentpole.
  - **Per-show, per-talent.** Top talent get their own voice profile inside Editorial. We can write in their voice, with their cadence, when they need to weigh in via social or partner channels.
  - **Across every distribution surface.** Press ships to your CMS, your social channels, your newsletter, your DSP, your partner aggregators.

#### Section 3 · Typical engagement
- **Three-line summary:**
  - **Annual paid engagement** — sized to slate volume and languages.
  - **Onboarding** — 4-6 weeks. Brand DNA capture, slate ingestion, distribution integrations.
  - **Ongoing** — Marketing surround for every episode, on schedule, in your voice. Your team approves; we produce.

#### Section 4 · Proof
- **Logo strip:** Myco
- **Body placeholder:** `[Myco scope statement — provided separately by A47.]`

---

### 7.11 Solutions: Financial & Trade Media — `/solutions/financial-trade`

- **Page title:** *Financial & Trade Media — Faster than the wire. Deeper than the desk. | A47 Media*
- **Meta description:** *A47 produces verified market-moving stories in minutes, in your house voice, with the editorial standards your subscribers pay for.*

#### Hero
- **H1:** *Faster than the wire. Deeper than the desk.*
- **Subhead:** *Financial and trade media compete on speed and depth. A47 produces verified market-moving stories in minutes, in your house voice, with the editorial standards your subscribers pay for.*
- **Primary CTA:** Book a paid pilot → `https://cal.com/alirizvi-a47/30min`

#### Section 1 · The problem
- **H2:** *Speed kills depth. Depth kills speed. Pick one.*
- **Body:** *In financial and trade media, the unit of competition is the story-minute. The first publication with the verified take wins. The publication with the deepest take wins on the second day. Most newsrooms can do one or the other — almost none can do both at scale. That gap is where A47 lives. We compress production time without compromising verification rigor.*

#### Section 2 · How A47 runs a markets desk
- **Four sub-points:**
  - **Verification.** Verify benchmarks every market-moving claim across multiple wire and primary sources before generation. Earnings releases, regulatory filings, central bank statements — parsed and cross-checked, sub-minute.
  - **Production.** Single source, every format your subscribers want: wire-style alert, explainer, daily wrap, terminal-friendly headline, audio briefing, podcast cut, weekly long-read.
  - **House voice.** Your masthead's stance on monetary policy, on crypto, on geopolitics. Editorial preserves your editorial standpoint across every story, in every language.
  - **Distribution.** CMS, newsletter, push, terminal feeds, partner syndication. Subscribers get the alert in seconds, the explainer in minutes, the wrap by close.

#### Section 3 · Compliance & editorial standards
- **Body:** *Every story flows through your editorial guardrails. Categories you flag (M&A, regulatory enforcement, named individuals) automatically route through human review before publication. Your compliance team controls the rules. A47 enforces them.*
- **Body 2:** *Audit trail: every story has a full source-and-decision log. Reproducible, exportable, and admissible if it ever needs to be.*

#### Section 4 · Proof
- **Logo strip:** Daman Markets · MENA Fintech
- **Body placeholder:** `[Daman Markets + MENA Fintech scope statements — provided separately by A47.]`

---

### 7.12 Customers — `/customers`

- **Page title:** *Customers — The publishers running on A47 | A47 Media*
- **Meta description:** *Four named partners. A live newsroom shipping 50,000+ stories. Active pilots with publishers, OTT platforms, and financial media across MENA, South Asia, the UK, and the US.*

#### Hero
- **H1:** *Built with the publishers using it.*
- **Subhead:** *Four named partners. A live newsroom shipping 50,000+ stories. Active pilots with publishers, OTT platforms, and financial media across MENA, South Asia, the UK, and the US.*

#### Section 1 · Named partners
- **Layout:** four cards (2×2 desktop, 1×4 mobile). Each card: logo, headline, paragraph.

  - **Myco** — `[scope and outcome — provided separately by A47]`
  - **Daman Markets** — `[scope and outcome — provided separately by A47]`
  - **MENA Fintech** — `[scope and outcome — provided separately by A47]`
  - **Timebeam** — `[scope and outcome — provided separately by A47]`

#### Section 2 · Anonymized active engagements
- **Body lead:** *We're also in active engagement with:*
- **List:**
  - *A top-3 GCC newsroom*
  - *The leading English-language daily in South Asia*
  - *A major UK tabloid group*
  - *A leading financial intelligence platform*
- **Footnote:** *References available under NDA.*

#### Section 3 · The live A47 newsroom
- **H2:** *And our own.*
- **Body:** *a47news.ai is a working publication operated entirely by A47. Every story, every image, every alert produced and shipped without human intervention. We run it the same way we'd run yours. It's the longest-running A47 deployment in production.*
- **Component:** §6.4 Three-stat block
  - **50,000+** stories shipped
  - **400+** sources monitored — including The New York Post, Al Jazeera, BBC News, Financial Times, Bloomberg
  - **40 min** median cluster-to-publish · **0.1%** manual correction rate
- **CTA:** Visit the live newsroom → `https://a47news.ai`

#### Section 4 · What these numbers mean
- **Body:** *A traditional newsroom shipping at this volume requires 30-100+ editorial FTEs. We do it for inference cost, agentically, unattended. The unit economics work because the production layer is automated. The trust works because every story is multi-source verified before generation.*

---

### 7.13 Company — `/company`

- **Page title:** *Company — Built by operators who ran content at scale | A47 Media*
- **Meta description:** *A47 was started by two operators who spent the last decade scaling digital media. Headquartered in Dubai. Engineered in Kuala Lumpur.*

#### Hero
- **H1:** *We've run newsrooms. Now we're rebuilding them.*
- **Subhead:** *A47 was started by two operators who spent the last decade scaling digital media — and watched the industry try to solve newsroom decline by hiring less. We thought there was a better answer.*

#### Section 1 · Why now
- **H2:** *Three things changed in 18 months.*
- **Three numbered points (visually distinct):**
  - *One — model quality crossed the line where AI can be trusted to ship under a masthead, with the right scaffolding. Multi-model verification (the Verify approach) is the scaffolding.*
  - *Two — newsroom economics broke. U.S. newsroom employment is down 26% since 2008. UK and US journalism shed 3,000+ more jobs in 2025 alone. Headcount can't be the answer.*
  - *Three — verification became the choke point. AI-generated content jumped from 7% of fact-checked claims in 2024 to 16% in 2025. Hallucination is the reason most editors say no to AI. We built A47 around the verification problem first, the production engine second.*

#### Section 2 · Founders
- **Layout:** two cards side by side (desktop), stacked (mobile). Each: headshot placeholder, name + title, bio paragraph, optional LinkedIn link.

  - **Ali Rizvi — Co-founder & CEO**
  - *Founder and operator of Nukta, a digital-first media company. Previously Chief Growth & Partnerships Officer at Nukta, Influencer Marketing & Live Commerce at Alibaba Group, and at VEON. LSE, BSc Business Management. Prior AI ventures: Botwa.ai, STech.ai. 10+ years across AI, media, and technology.*
  - `[Headshot placeholder — provided separately by A47]`

  - **Andre Teow — Co-founder & CPO**
  - *Co-founder of Tiki, India's #2 short-video platform — scaled to 30M monthly active users in under two years. Founder of BlueBolt Labs, an AI product studio. Founder of the Build with AI community. Co-Principal at Seastar Partners. Ex-Rocket Internet. BA Economics, University of Waikato.*
  - `[Headshot placeholder — provided separately by A47]`

#### Section 3 · Why Dubai, why Kuala Lumpur
- **H2:** *Built where the industry is moving fastest.*
- **Body 1:** *MENA digital media is among the fastest-growing publisher markets in the world. The UAE digital media market alone is forecast to grow at a 12.2% CAGR through 2030; Saudi digital formats are growing at 26%. Dubai sits at the center — the buyers are here, the audiences are next door, and the regulatory environment is the most operator-friendly in the region. We're headquartered here because that's where the customers are.*
- **Body 2:** *Engineering runs from Kuala Lumpur. KL gives us senior engineering talent at competitive cost, in a timezone that overlaps with both Dubai and South Asia. We're building the team we need where we can hire fastest. The customer base is global; the back office is wherever the best engineers are.*

#### Section 4 · What we believe
- **Three pull-quote-style declarations (large type, generous spacing):**
  - *Editorial judgment scales with humans. Production scales with machines.*
  - *Verification is not a feature. It's the foundation.*
  - *Speed without rigor is noise. Rigor without speed is irrelevance. Both, or neither.*

#### Section 5 · Hiring
- **Body:** *We hire for shipping velocity, ownership, and proximity to the customer. We don't have a marketing team — this site is run by A47 itself.*
- **CTA:** See open roles → `[careers URL — TBD; or remove this section if no roles are open]`

---

### 7.14 Contact — `/contact`

- **Page title:** *Contact — Two ways to start | A47 Media*
- **Meta description:** *Book a paid pilot directly with our team, or email Ali. We respond inside 12 hours, every working day.*

#### Hero
- **H1:** *Two ways to start.*
- **Subhead:** *Pick the one that fits. We respond inside 12 hours, every working day.*

#### Section 1 · Two columns
- **Layout:** two cards side by side (desktop), stacked (mobile).

  - **Book a paid pilot**
  - *If you run a newsroom, OTT platform, or financial publication and want to see A47 in production, book directly with our team.*
  - **CTA:** Book a 30-min pilot intro → `https://cal.com/alirizvi-a47/30min`
  - *(Inline Cal.com embed acceptable here — see §6.11)*

  - **Investor & general inquiries**
  - *If you invest in AI infrastructure, vertical SaaS, or media technology — or you have anything else to discuss — email Ali directly.*
  - **CTA:** Email Ali → `mailto:ali@a47.ae`

#### Section 2 · Where we are
- **Two-column simple layout:**
  - **Headquarters:** A47 Media Inc. · Building 3, Dubai Media City · Dubai, United Arab Emirates
  - **Engineering:** Level 8, Bangunan AICB · 10 Jalan Dato Onn · Kuala Lumpur 50480, Malaysia
- **Below:** *General contact: ali@a47.ae*

#### Section 3 · General form
- **H3:** *Drop us a line.*
- **Component:** §6.12 Contact form
- **Below the form:** *We respond inside 12 hours, every working day. If you've sent us details on your publication, expect a sample story produced by A47 in your editorial voice within 48 hours.*

---

## 8. Forms & integrations

### 8.1 Contact form fields

| Field | Type | Required | Notes |
|---|---|---|---|
| Name | text | yes | |
| Email | email | yes | validate format |
| Company | text | yes | |
| Role | text | yes | |
| Type of publication | dropdown | yes | options below |
| Message | textarea | yes | min 50 chars, max 1500 |

**"Type of publication" dropdown options:**
- News & publishing
- OTT / streaming
- Financial / trade media
- Investor inquiry
- Other

**Form submission backend:** A47 to confirm — Formspree, HubSpot Forms, or custom webhook. Default to Formspree if no preference.

### 8.2 Cal.com booking

- URL: `https://cal.com/alirizvi-a47/30min`
- Used everywhere "Book a paid pilot" CTA appears.
- On `/contact`, embed inline (Cal.com provides an iframe embed code).
- Elsewhere, open in new tab.

### 8.3 Email links

- All `mailto:` links use `ali@a47.ae`.
- No press@ inbox is being used; do not create a press contact.

### 8.4 Analytics

- A47 to confirm: Plausible, Fathom, GA4, or Vercel Analytics. Default to Plausible if no preference.
- Track: page views, CTA clicks (book pilot, email Ali, visit a47news.ai), form submissions.
- Do not implement third-party retargeting pixels.

---

## 9. SEO & meta data

### 9.1 Page titles (consolidated)

| URL | `<title>` |
|---|---|
| `/` | A47 Media — An AI-native service agency for publishers |
| `/how-it-works` | How A47 works — Six agents that run your newsroom's content operation |
| `/how-it-works/pulse` | Pulse — Media monitoring across 400+ sources \| A47 Media |
| `/how-it-works/verify` | Verify — Multi-source fact-checking before generation \| A47 Media |
| `/how-it-works/canvas` | Canvas — AI writing in your editorial voice \| A47 Media |
| `/how-it-works/editorial` | Editorial — Your masthead's editorial DNA, cloned \| A47 Media |
| `/how-it-works/studio` | Studio — Multi-format production from a single source \| A47 Media |
| `/how-it-works/press` | Press — Distribution to every channel where your audience lives \| A47 Media |
| `/solutions/news-publishing` | News & Publishing — A newsroom that scales without hiring \| A47 Media |
| `/solutions/ott-streaming` | OTT & Streaming — Every show. Thirty assets. Thirty seconds. \| A47 Media |
| `/solutions/financial-trade` | Financial & Trade Media — Faster than the wire. Deeper than the desk. \| A47 Media |
| `/customers` | Customers — The publishers running on A47 \| A47 Media |
| `/company` | Company — Built by operators who ran content at scale \| A47 Media |
| `/contact` | Contact — Two ways to start \| A47 Media |

### 9.2 Open Graph image

- Single OG image used across the site at launch. Treatment: A47 wordmark on the warm off-white background (#FBFAF7) with the tagline *"An AI-native service agency for publishers"* in the editorial serif. 1200×630px.
- Per-page custom OG images can come later. Don't block launch on this.

### 9.3 Schema.org markup

Implement basic `Organization` schema on the home page:

```json
{
  "@context": "https://schema.org",
  "@type": "Organization",
  "name": "A47 Media",
  "url": "https://a47media.com",
  "logo": "https://a47media.com/logo.png",
  "sameAs": [
    "https://a47news.ai"
  ],
  "address": {
    "@type": "PostalAddress",
    "streetAddress": "Building 3, Dubai Media City",
    "addressLocality": "Dubai",
    "addressCountry": "AE"
  },
  "founder": [
    { "@type": "Person", "name": "Ali Rizvi" },
    { "@type": "Person", "name": "Andre Teow" }
  ]
}
```

Add `Article` or `WebPage` schema on the agent pages and solution pages — designer discretion based on platform (Webflow, Next.js, etc.).

### 9.4 Sitemap & robots

- Generate `sitemap.xml` automatically; submit to Google Search Console.
- `robots.txt`: allow all, point to sitemap, no special restrictions.
- Do not nofollow any internal links.

---

## 10. Phased implementation plan

Three weeks of work. If you have to ship in less, prioritize the first phase.

### Phase 1 — Stop the bleeding (Week 1)

Goal: a YC investor visiting the site sees a focused, credible publisher company. Even if the rest of the site is incomplete.

- Build and ship: **Home (§7.1)**
- Build and ship: **Company (§7.13)** — fixes the wrong founder name issue currently on `/about`
- Build and ship: **Customers (§7.12)** — even with placeholders for partner copy, the named logos and the live a47news.ai stats are enough
- Kill: `/solutions/corporate-enterprise` and `/solutions/ecommerce-retail` — set up 301 redirects per §3.4
- Fix: Footer "Media & Publishing" link — either build the News & Publishing page now (Phase 2) or remove the link until that page is live

### Phase 2 — Reposition the platform (Week 2)

- Build and ship: **How A47 works (§7.2)**
- Build and ship: all six agent pages — **Pulse (§7.3), Verify (§7.4), Canvas (§7.5), Editorial (§7.6), Studio (§7.7), Press (§7.8)**
- Build and ship: **News & Publishing (§7.9)**
- Set up all 301 redirects for the old platform URLs

### Phase 3 — Vertical depth + polish (Week 3)

- Build and ship: **OTT & Streaming (§7.10)** — once Myco scope copy is provided
- Build and ship: **Financial & Trade Media (§7.11)** — once Daman + MENA Fintech scope copy is provided
- Build and ship: **Contact (§7.14)** — with Cal.com embed
- Final QA pass: every page through the §4 voice rules. Cut any sentence that doesn't pass.
- SEO pass: confirm titles, meta descriptions, OG image on every page (§9).
- Final design polish: typography hierarchy, mobile responsiveness, animation tuning.

### Post-launch (ongoing, quarterly)

- Replace `[BRACKETED]` placeholders with named customer copy as A47 provides it.
- Add a "Latest from a47news.ai" headline strip on the home page (lightweight RSS pull).
- Per-page OG images.
- Consider a press / blog page hosting A47's editorial pieces on AI in newsrooms.

---

## 11. References & data sources

Every factual claim on the site cites a real public source. URLs below are for fact-checkers and the curious. Designer does not need to render these as visible footnotes on every page — inline hyperlinks where claims appear in body copy are sufficient.

| # | Claim | Source URL |
|---|---|---|
| 1 | U.S. newsroom employment fell 26% between 2008 and 2020 | https://www.pewresearch.org/short-reads/2021/07/13/u-s-newsroom-employment-has-fallen-26-since-2008/ |
| 2 | UK and US journalism shed 3,000+ jobs in 2025 | https://pressgazette.co.uk/publishers/journalism-job-cuts-2025-tracked/ |
| 3 | The National (UAE) cut 28 journalists in January 2025 | https://www.semafor.com/article/01/31/2025/abu-dhabis-the-national-newspaper-cuts-jobs-in-restructuring |
| 4 | "Services Are the New Software" (Sequoia / Julien Bek) | https://fortune.com/2026/04/21/services-are-the-new-software-sequoia-venture-capital-julien-bek-ai-native-eye-on-ai/ |
| 5 | AI-generated content rose from 7% to 16% of fact-checked claims | https://reutersinstitute.politics.ox.ac.uk/news/ai-and-future-news-2026-what-we-learnt-about-its-impact-newsrooms-fact-checking-and-news |
| 6 | UAE digital media market projected 12.2% CAGR through 2030 | https://www.grandviewresearch.com/horizon/outlook/digital-media-market/uae |
| 7 | YC Spring 2026 RFS calls for AI-native agencies | https://www.ycombinator.com/rfs |

---

## 12. Asset checklist (provided by A47)

Items below will be delivered by A47 to the designer/editor before the relevant phase.

### Logos (Phase 1)
- [ ] Myco logo (PNG + SVG, on transparent background)
- [ ] Daman Markets logo (PNG + SVG)
- [ ] MENA Fintech logo (PNG + SVG)
- [ ] Timebeam logo (PNG + SVG)
- [ ] A47 wordmark / logo (final lockup, all variants)

### Founder headshots (Phase 1)
- [ ] Ali Rizvi (high-res, 1500px+ short edge, professional)
- [ ] Andre Teow (high-res, 1500px+ short edge, professional)

### Charts (Phase 1)
- [x] `charts/newsroom_decline.png` — embedded on Home §7.1 Section 2 and News & Publishing §7.9 Section 1
- [x] `charts/ai_hallucination_growth.png` — embedded on Verify §7.4 Section 1
- *Both provided by A47. If colors need to shift to match the final brand palette, A47 will re-render and resupply.*

### Customer scope copy (Phase 3)
- [ ] Myco — ~50-word scope/outcome paragraph
- [ ] Daman Markets — ~50-word scope/outcome paragraph
- [ ] MENA Fintech — ~50-word scope/outcome paragraph
- [ ] Timebeam — ~50-word scope/outcome paragraph
- [ ] One pull quote (~25 words) from a named or anonymized partner

### Optional / nice-to-have
- [ ] Custom OG images per page (Phase 3 or post-launch)
- [ ] Newsroom photography (editorial-grade, licensed) for hero sections — if budget allows
- [ ] Career page content if any roles are actively hiring

---

## 13. Acceptance criteria

The site is ready to launch when:

1. All 12 pages from §7 are live.
2. Every page passes the §4 voice rules — read every sentence aloud, cut anything that fails.
3. All 301 redirects from §3.4 are in place and tested.
4. The Cal.com booking flow works end-to-end on every page where the CTA appears.
5. The contact form submits successfully and triggers a notification email to ali@a47.ae.
6. The site loads in under 2 seconds on a standard mobile connection.
7. Mobile responsive on viewports down to 375px wide.
8. SEO basics: every page has unique `<title>` and meta description per §9.1; sitemap submitted.
9. Both charts embed correctly and remain legible on mobile.
10. No `[BRACKETED]` placeholders remaining (or all flagged ones have been confirmed as intentional pre-launch placeholders awaiting Phase 3 copy).

---

## 14. Questions, contact, escalation

Primary point of contact for the website rebuild:

- **Andre Teow** — andre@a47.ae *(or whichever Andre prefers)* — copy, content, structural questions
- **Ali Rizvi** — ali@a47.ae — strategic positioning, customer references, final approvals

Weekly review cadence: A47 to schedule recurring sync. Bring in-progress URLs to each meeting.

Slack / async: A47 to set up shared channel.

---

*— A47 Media Website Implementation Brief · May 2026 · Confidential*
