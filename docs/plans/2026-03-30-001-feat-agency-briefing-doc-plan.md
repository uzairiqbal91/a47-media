---
title: "feat: Write agency briefing document for lead gen campaign"
type: feat
status: active
date: 2026-03-30
origin: docs/brainstorms/2026-03-30-agency-briefing-doc-requirements.md
---

# feat: Write Agency Briefing Document for Lead Gen Campaign

## Overview

Write a self-contained briefing document that gives an external marketing agency everything they need to design a full AAARRR funnel (Awareness, Acquisition, Activation, Retention, Referral, Revenue) for A47 Media's done-for-you enterprise content service targeting Middle East enterprises.

## Problem Frame

A47 has grown through founder-led sales and network referrals. There is no structured marketing or demand gen. An external agency is being engaged to build the first lead gen motion from scratch. They need a single document to work from — without it, they'll either ask dozens of discovery questions or make wrong assumptions about positioning. (see origin: docs/brainstorms/2026-03-30-agency-briefing-doc-requirements.md)

## Requirements Trace

- R1-R3: Company overview, service model, origin/mission
- R4-R5: Light product overview (4 agents, outcomes only, no tech)
- R6-R8: Target market (MENA enterprises), buyer personas (CMO primary)
- R9-R11: Positioning (brand voice moat first), competitive framing, value props
- R12: AAARRR funnel guidance per stage
- R13: Vertical-specific messaging (3 priority + agency extends remaining)
- R14-R15: Brand essentials (colors, tone, logo — not full design system)
- R16: Proof points gap flagged with ownership split (A47 provides / agency creates)

## Scope Boundaries

- Internal agency briefing only — not public-facing
- Enterprise done-for-you service only — no self-service tier
- No pricing strategy beyond retainer range ($3-5K/mo)
- No technical architecture, API docs, or platform screenshots
- No marketing plan — the agency writes that; this doc gives them inputs

## Context & Research

### Source Material Available

The marketing site already contains strong, finalized copy that should be reused directly rather than rewritten:

- **Homepage hero**: "The AI engine behind smarter enterprises. One platform that monitors, creates, and distributes enterprise content."
- **Vertical pages**: Media/Publishing, E-Commerce/Retail, Corporate/Enterprise — each with headline, problem statement, and solution framing
- **About page**: Mission, co-founders (Shahab, Ali Rizvi), regional positioning ("Built for the Middle East")
- **Product vision doc**: Business model details, moat thesis, expansion playbook

### Brand Assets

- Logo: `public/a47-logo.png`, `marketing/about/a47-logo-large.svg`
- Colors: Red (#FF3C51), Navy (#12122E)
- Typography: Saira Semi Condensed (display), Montserrat (body)
- Tone: Direct, action-oriented, outcome-focused, accessible to non-technical buyers

### Existing Proof Points

- Named clients on the website: Daman Markets, Myco, MENA Fintech Association
- Platform capability stats available from product vision (content volume per operator, format range, speed)
- No formal case studies or testimonials yet

## Key Technical Decisions

- **Format**: Markdown document in `docs/` — easy to share, convert to PDF, or hand to the agency in any format. Not a code artifact.
- **Structure**: Mirror the requirements groupings as document sections. The agency reads top-to-bottom and gets progressively more tactical (who we are → who we serve → how to position → how to build the funnel → brand assets).
- **Reuse marketing copy verbatim**: The vertical headlines and problem statements from the marketing pages are already polished and on-brand. Lift them directly rather than paraphrasing.
- **Flag gaps explicitly**: Where A47 doesn't have an answer yet (case studies, channel research, origin story), say so clearly rather than leaving blanks the agency might not notice.

## Open Questions

### Resolved During Planning

- **Where to put the doc?**: `docs/agency-briefing-q2-2026.md` — in `docs/` since it's an internal reference document, not a brainstorm or plan. The `q2-2026` suffix makes it timeboxed.
- **Should we include named clients?**: Yes — Daman Markets, Myco, and MENA Fintech Association are already public on the marketing site. The agency can use them as social proof.

### Deferred to Implementation

- **Origin story**: R3 asks for an origin narrative. The about page has a mission statement and co-founder names but no narrative arc. The doc should include what's available and flag that a founder narrative would strengthen the "About" section if the user wants to add one later.
- **MENA channel research**: The agency will own this (R12 Awareness), but the doc should suggest LinkedIn, industry events, and trade publications as starting points based on general B2B enterprise knowledge.

## Implementation Units

- [ ] **Unit 1: Write the agency briefing document**

**Goal:** Produce the complete agency briefing document covering all 16 requirements.

**Requirements:** R1-R16

**Dependencies:** None

**Files:**
- Create: `docs/agency-briefing-q2-2026.md`

**Approach:**
- Structure as 8 sections matching the requirements groups: (1) Executive Summary, (2) About A47 Media, (3) How A47 Works (the 4 agents), (4) Target Market & Buyer Personas, (5) Positioning & Competitive Landscape, (6) AAARRR Funnel Guidance, (7) Vertical Playbooks, (8) Brand Guidelines & Assets
- Lift polished copy from marketing pages where it exists (vertical headlines, problem statements, agent descriptions)
- Use the brand tone throughout — direct, confident, outcome-focused
- Flag gaps explicitly with `[AGENCY ACTION]` callouts so the agency knows where they need to contribute
- Include the proof points section with clear A47/agency ownership split
- Keep the doc under ~3,000 words — dense enough to be complete, short enough to actually be read

**Patterns to follow:**
- Marketing page copy style (direct, short sentences, problem-first)
- The requirements doc structure as a section guide

**Test expectation:** None — this is a prose document, not code. Verification is by review.

**Verification:**
- Every requirement R1-R16 is addressed in the document
- The brand voice moat (House Lens) is the lead positioning, not buried
- The document is self-contained — an agency reader doesn't need to access the platform or ask followup questions to start designing the funnel
- No technical jargon, architecture details, or platform screenshots leaked in
- Gaps are explicitly flagged with ownership

- [ ] **Unit 2: User review of deferred items**

**Goal:** Surface the two deferred items (origin story, channel suggestions) for user input before finalizing.

**Requirements:** R3, R12

**Dependencies:** Unit 1

**Files:**
- Modify: `docs/agency-briefing-q2-2026.md`

**Approach:**
- After writing Unit 1, ask the user if they want to add a founder origin story for the About section
- Ask if they have preferences on awareness channels to suggest to the agency
- Update the doc with any additions

**Test expectation:** None — user review step.

**Verification:**
- User has seen and approved (or explicitly deferred) both items

## Risks & Dependencies

| Risk | Mitigation |
|------|------------|
| Doc is too long and agency won't read it | Target ~3,000 words. Use headers, bullets, and callouts for scannability. |
| Positioning gets diluted during writing | Lead every section with the brand voice moat angle. Review against R9 before finalizing. |
| Named clients (Daman, Myco, MENA Fintech) shouldn't be shared | Already public on marketing site — safe to include. |

## Sources & References

- **Origin document:** [docs/brainstorms/2026-03-30-agency-briefing-doc-requirements.md](docs/brainstorms/2026-03-30-agency-briefing-doc-requirements.md)
- Marketing homepage: `src/app/(marketing)/page.tsx`
- Solution pages: `src/app/(marketing)/solutions/*/page.tsx`
- About page: `src/app/(marketing)/about/page.tsx`
- Brand system: `DESIGN.md`
- Product vision: `docs/PRODUCT-VISION-Q2Q3-2026.md`
