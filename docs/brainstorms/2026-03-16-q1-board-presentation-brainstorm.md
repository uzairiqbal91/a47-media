# A47 Media Workbench — Q1 2026 Board Presentation Outline

**Purpose**: Product-focused section of board presentation for existing investors/board of directors.
**Format**: 6 slides + appendix. Screenshots of current platform + concept mockups for Q2 vision.
**Last board update**: Several months ago — need to catch them up on significant Q1 progress.
**Key messages**: (1) We're ahead of schedule, (2) The moat is real, (3) Ready to scale.

---

## Slide 1: Where We Are vs. Last Time We Met

**Headline**: "Since Our Last Update, Everything Changed"

**Opening anchor** (fill in based on your last board meeting):
> "When we last met in [PLACEHOLDER: month], we had [PLACEHOLDER: what existed then]. Today, we have a production-grade AI content engine producing [PLACEHOLDER: N] pieces across [PLACEHOLDER: N] clients."

**Market context** (2 bullets max — they already bought the thesis):
- AI-native agencies are the dominant VC thesis: 65.6% of all US venture capital went to AI startups in 2025. YC's Spring 2026 batch: 6 of 7 flagship ideas are AI replacing human workflows.
- The economics are irresistible: traditional agencies run 10-20% margins scaling linearly with headcount. AI-native agencies hit 65-80% margins with near-zero marginal cost per client.

**A47's position**:
- We are building the AI-native newsroom — same content outcomes as a full editorial team, delivered by software + a single operator.
- The moat isn't prompts. It's proprietary systems — brand voice AI, a custom video production pipeline, and client-learning agents — that took months to build and can't be replicated with off-the-shelf tools.

**Visual**: Simple before/after comparison — "Last update" vs "Today" with key capability milestones.

**Speaker note**: "The agencies that win will own custom models trained on proprietary data, workflows that can't be replicated with ChatGPT, and network effects where each client makes the system smarter. That's exactly what we've been building."

---

## Slide 2: Q1 Execution — What We Shipped

**Headline**: "Q1 2026: More Shipped Than All of 2025 Combined"

**Built by [PLACEHOLDER: N people] in 3 months.** Group by capability cluster, not chronological feature list:

### Content Production
- **6 content formats** from a single article: Video, Audio, Carousel Graphics, Blog Posts, Social Posts, Newsletter (up from 1 format at last update)
- **House Lens brand voice system**: 6-section structured AI that ensures every piece — video, audio, text, graphic — sounds like the client
- **Keyword web search**: Live search → scrape → deep research → article ready for production. Operators can find and process any story on the web.

### Video Pipeline
- **Custom AI video production**: Presenter mode (talking head with lip-sync), voiceover mode (B-roll montage), kinetic text mode
- **AI Video Generator**: Text-to-video page with one-click generation, split-panel UX, instant webhook completion
- **3x speed improvement**: Video rendering from 26.5 min → 8 min 52 sec through parallel processing and caching
- **Automated B-roll**: AI selects and scores footage from YouTube/Pexels/generated images — no manual sourcing

### Design & Graphics
- **Figma template integration**: Upload client designs → AI populates content → live text editing → render
- **Visual carousel editor**: Operators can edit text, swap images, and re-render individual slides in-browser

### Platform Infrastructure
- **Automation engine**: Scheduled content production — article selection, angle generation, storyboard, content, notification — runs unattended
- **Credit billing**: Stripe-integrated credits with per-action cost tracking
- **Social posting**: 6-platform distribution ready (YouTube, TikTok, Facebook, X, Instagram, LinkedIn)
- **Production-hardened**: Rate limiting, job queuing, automatic retry, security hardening — ready for concurrent multi-client load

**Visual**: Screenshot of the platform dashboard + AI videos page + carousel editor. Show the breadth.

**Speaker note**: "Every capability here was built in-house. We're not stitching together SaaS tools — this is a proprietary platform. The pace is accelerating because each layer compounds: the video pipeline builds on the storyboard system, which builds on House Lens."

---

## Slide 3: Impact — Building the 100x Operator

**Headline**: "From Manual Production to AI-Driven Output"

### Operator Workflow: Before vs. After
| Step | Before (Manual) | After (A47 Platform) |
|------|-----------------|---------------------|
| Find a story | Browse news sites, copy links | AI-powered search with deep research in one click |
| Apply brand voice | Re-read style guide, manually adjust | House Lens automatically infuses brand voice into every piece |
| Generate content | Write from scratch per format | One article → 6 formats generated simultaneously |
| Produce video | Hire videographer, edit in Premiere | AI generates video with presenter, B-roll, captions in 9 minutes |
| Design carousel | Brief designer, wait for revisions | AI selects template, populates content, operator fine-tunes in browser |
| Distribute | Log into each platform, post manually | One-click posting to 6 platforms |

### Key Metrics
| Metric | Result |
|--------|--------|
| Video production | **26.5 min → 8 min 52 sec** (3x faster) |
| Content formats | **1 → 6** (6x capability expansion) |
| Video completion | **15s polling → instant webhook** |
| B-roll sourcing | **Manual → fully automated** (3-tier fallback chain) |
| Content pieces produced | [PLACEHOLDER: N total] |
| Clients actively served | [PLACEHOLDER: N] |
| Operators on platform | [PLACEHOLDER: N] |
| Target throughput | 250+ pieces/month per operator across 5 clients |

[PLACEHOLDER: Add one concrete client example if available — e.g., "Client X went from 4 posts/week manually to 20/week using the platform" — even anecdotal evidence grounds the abstract numbers.]

**Visual**: Before/after comparison chart with the most impressive metrics in large bold callouts.

**Speaker note**: "The 100x efficiency isn't a marketing claim — it's an engineering target we're systematically building toward. Each feature compounds the operator's leverage. Q1 built the engine; the metrics will follow as we onboard clients to the full pipeline."

---

## Slide 4: The Moat — Why This Is Hard to Replicate

**Headline**: "Proprietary Systems, Not Prompt Wrappers"

### 1. House Lens — Brand Voice AI
- 6-section structured brand voice system that feeds into every AI call across every format
- Not a prompt template — it's a learned representation of editorial voice that improves as operators refine it
- Each client's Lens is unique. Competitors would need to rebuild this per-client, per-format calibration from scratch.

### 2. Multi-Format Content Engine
- Single article → 6 format types through one unified storyboard-driven pipeline
- Each format has its own prompt chain, template system, and rendering pipeline — but they share the same intelligence layer
- Adding a new format is incremental, not greenfield. This compounds over time.

### 3. Video Production Pipeline
- Custom-built: AI script expansion → TTS synthesis → talking head generation → B-roll scoring → FFmpeg assembly → Remotion overlays → caption sync
- We control scene-level composition, timing, and transitions — not a video API wrapper
- 8 AI models orchestrated across 5 providers. This integration depth took months to build and harden.

**Supporting infrastructure** (not a moat alone, but raises the bar): Production job queuing, webhook + polling hybrid, automatic retry with backoff, credit billing, per-user rate limiting, security hardening. All battle-tested in production.

**Visual**: Architecture diagram showing the three proprietary layers. Contrast with a "ChatGPT wrapper" approach on the right.

**Speaker note**: "If your competitive advantage is prompt engineering, someone copies you in a weekend. Our moat is in the systems — the brand voice engine, the multi-format pipeline, the video production stack. These are months of compounding engineering work."

---

## Slide 5: Q2 2026 Roadmap — What's Next

**Headline**: "From Content Tool to AI Agency OS"

### Primary Bets (70% of Q2 effort)

**1. Mission Control — Agent-Native Dashboard**
- Ground-up UX redesign: wizard-based tool → AI-native agency operations platform
- **Client Workspaces**: One workspace per client containing their House Lens, brand kit, templates, social connections, content library
- **AI Agents per Client**: Chat-based autonomous content production — the AI proposes, the operator approves
- **Confidence-Based Auto-Approve**: 90%+ confidence → auto-publish. 70-89% → human review. <70% → held for revision.
- **Why**: Current 6-step wizard is too manual for 250+ pieces/month. Mission Control makes AI the primary worker, operator becomes the reviewer.

**2. A47 News Website — The AI Newsroom**
- A public-facing news website run by an entirely AI newsroom: research → enrichment → editing → production → publishing
- Fully autonomous content pipeline — zero-operator showcase
- **Why**: Proves the thesis publicly. If an AI newsroom can run a real news site, it validates the 100x efficiency claim for every client.

### Stretch Goals (30% of Q2 effort, capacity-dependent)

**3. In-App Video Editor**
- Built-in trim, stitch, and adjust for AI-generated videos — no more exporting to external tools
- **Why**: Video is the highest-demand deliverable. This closes the last gap in end-to-end production.

**4. News Intelligence & Forecasting**
- AI-powered trend analysis and "what happens next" scenario simulations
- **Why**: Moves A47 from content production to content strategy — higher value, deeper client lock-in.

### Q2 Timeline
| Month | Focus | Key Milestone |
|-------|-------|---------------|
| April | Foundation | Client workspace schema + agent loop MVP |
| May | Core Experience | Mission Control live + A47 news site MVP |
| June | Intelligence | Auto-approve + forecasting V1 + polish |

**Visual**: Mission Control concept mockup (agent activity feed + client workspace cards). Client workspace mockup (chat interface left + content feed right).

**Speaker note**: "Q2 is about putting an AI agent in the driver's seat. We're not building four separate products — Mission Control is the backbone, and the newsroom, editor, and forecasting all plug into it as agent capabilities."

---

## Slide 6: Closing — Ahead of Schedule. Real Moat. Ready to Scale.

**Headline**: "Q1 Built the Engine. Q2 Puts AI in the Driver's Seat."

### Three things to take away

**1. We're ahead of schedule.**
- Shipped more in Q1 2026 than all of 2025. [PLACEHOLDER: N people] built a full-stack AI content engine with 6 formats, a custom video pipeline, billing, queuing, and 6-platform social distribution.
- [PLACEHOLDER: Add comparison to original timeline/plan shared at last board meeting if applicable.]

**2. The moat is real.**
- House Lens (brand voice AI), multi-format content engine, and custom video pipeline — proprietary systems that took months to build and can't be replicated with off-the-shelf tools.
- 80+ design documents, 56 database tables, 8 AI models across 5 providers. This is deep, compounding infrastructure.

**3. Ready to scale.**
- Platform is production-hardened: rate limiting, job queuing, automatic retry, credit billing, security hardening.
- Q2 Mission Control transforms the tool into an operating system — from "operator uses AI" to "AI operates, human reviews."
- The A47 News Website will be the first public proof point of fully autonomous content production.

### [PLACEHOLDER: The Ask]
> [What do you need from the board? Options to consider: additional funding for hiring, strategic introductions to potential clients, advisory support on go-to-market, approval for infrastructure spend. Even if no specific ask, state what you're focused on and what kind of support would accelerate it.]

**Visual**: Single powerful image — the Mission Control concept mockup, or a split showing "today's platform" → "Q2 vision."

**Speaker note**: "We're not building another content tool. We're building the operating system for AI-native agencies. The foundation is solid, the moat is real, and Q2 is where it all comes together."

---

## Appendix / Backup Slides (for Q&A)

### A1: Technical Architecture
- **Stack**: Next.js 14 + React 19 + TypeScript + Supabase + OpenRouter
- **AI**: 8 models across 5 providers (OpenRouter, DashScope, BytePlus, ElevenLabs, Grok)
- **Video worker**: Dedicated VPS with Express + FFmpeg + Remotion + Whisper.cpp
- **Database**: 56 tables across 6 domains (core, content, social, automations, users, video) with full row-level security
- **Documentation**: 80+ brainstorm and planning documents, architecture docs, pipeline docs

### A2: AI Model Stack
| Role | Model | Provider |
|------|-------|----------|
| Primary content AI | Claude Sonnet 4.5 | OpenRouter |
| Web search | Grok 4.1 Fast (online) | OpenRouter |
| Vision (documents) | Llama 4 Maverick | OpenRouter |
| Text-to-speech (stock) | Qwen3-TTS Flash | DashScope |
| Text-to-speech (custom) | Qwen3-TTS Voice Design | DashScope |
| Image-to-video (lip-sync) | OmniHuman 1.5 | BytePlus |
| Text-to-video | Seedance 1.5 | BytePlus ModelArk |
| Text-to-image | Seedream | BytePlus |

### A3: Content Format Pipeline Details
| Format | How It Works | Output |
|--------|-------------|--------|
| Video | AI storyboard → script expansion → TTS + talking head/B-roll → FFmpeg assembly → overlays + captions | 720x1280 MP4, 2-8 min |
| Audio | AI storyboard → multi-model TTS synthesis (stock or custom voice) | MP3, presenter or voiceover |
| Carousel | AI structure + copy → template selection → image render → live text editing | 1080x1350 PNG slides |
| Blog Post | AI storyboard → long-form generation → 6 refinement presets | Markdown/HTML |
| Social Posts | AI storyboard → platform-specific generation (LinkedIn, tweets, newsletter) | Platform-ready text |

### A4: Security & Reliability
- URL allowlists preventing server-side request forgery on all external media
- Storage policies scoping uploads/deletes to authenticated user's own folder
- Atomic job claiming preventing duplicate API submissions across webhook + polling
- Exponential backoff retry (3 attempts on rate limits and server errors)
- Stale job cleanup with automatic credit refunds after 30-minute timeout
- Per-user concurrency limits (2 active jobs) + hourly rate limits (50 videos/hr)

### A5: Q1 Detailed Changelog
**January**: Platform redesign (22 phases), 5 new content formats, video pipeline V1 (presenter/voiceover/kinetic modes, B-roll acquisition, A/V sync timing orchestrator)

**February**: Figma template integration, carousel visual editor (live text rendering, user image upload, per-slide re-render), B-roll quality improvements (smart timestamps, clip scoring, visual orchestrator), custom TTS voices (Ali/Aisha), OmniHuman 1.5 talking head, automation engine

**March**: AI Video Generator page (Seedance 1.5 + Wan 2.6), video pipeline 3x speed optimization, BytePlus webhook integration, credit billing system, global job queue, per-user rate limiting, social posting infrastructure (6 platforms), security hardening, environment variable audit
