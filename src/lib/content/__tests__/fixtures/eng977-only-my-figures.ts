/**
 * ENG-977 — "use only my figures, no web search": the production request (A47 social posts, 2 Oct
 * 2026, prod `agent_tasks.input`, conversation 8146853d), its two follow-ups, and the copy the model
 * passed in `operator_copy` (prod `runs.metadata.format_intent.operatorCopy`, run e4063ce3). It was
 * refused twice ("no article_id… call research_topic first"); on "Do it" the agent ran web research
 * against the instruction. The design section is shortened; every restriction is kept as written.
 */
export const ONLY_MY_FIGURES_MESSAGE = `Create a 4-SLIDE INSTAGRAM CAROUSEL for A47 News Network using ONLY the information, copy, statistics and numbers contained in the attached A47 Social Growth Report.

CRITICAL SOURCE RESTRICTION:
The attached A47 report is the ONLY source of truth.

DO NOT:
- Conduct external research
- Browse the web
- Search for additional information
- Add outside context
- Add facts from your own knowledge
- Invent statistics
- Estimate missing numbers
- Add new claims
- Fact-check or replace the report's figures with external figures

Use the report exactly as the source and keep its terminology and framing.

FORMAT:
Instagram Carousel
1080 × 1350
4 slides

REPORTING PERIOD:
8 JUNE — 30 SEPTEMBER 2026

========================================
SLIDE 1 — HERO
========================================

A47
SOCIAL GROWTH

8 JUNE — 30 SEPTEMBER 2026

1.24M
REPORTED CROSS-PLATFORM VIEWS

327
CONTENT PIECES SHIPPED

Keep 1.24M as the dominant visual element.

Do not change:
“REPORTED CROSS-PLATFORM VIEWS”

Do NOT call these “unique views”.

========================================
SLIDE 2 — AUDIENCE + CONTENT
========================================

87.9K
TOTAL SOCIAL FOLLOWERS

As of 30 September 2026

Directly underneath 87.9K, show small recognizable platform icons/symbols for:

Instagram · Facebook · TikTok · YouTube · X

Do NOT show individual follower counts.

Then show:

327
CONTENT PIECES SHIPPED

196 CAROUSELS · 131 REELS

Important:
The total is 327.
Do NOT use 321.

Make the relationship visually clear:

327 Total Pieces
196 Carousels
131 Reels

========================================
SLIDE 3 — PERFORMANCE
========================================

486.3K
TOP CONTENT VIEWS

Cybercab — Instagram

Then show the second metric separately:

+3,428%
INSTAGRAM ENGAGEMENT GROWTH

vs. pre-strategy period

IMPORTANT:
Keep 486.3K and +3,428% visually separate.

Do NOT imply that +3,428% belongs to the Cybercab post.

Do NOT add any other statistics.

========================================
SLIDE 4 — THE TAKEAWAY
========================================

Do NOT repeat the entire KPI list.

Headline:

WHAT CHANGED

Then use these three short sections:

REACH EXPANDED

1.24M reported cross-platform views

AUDIENCE SCALE

87.9K total social followers

CONTENT SCALED

327 pieces shipped
196 Carousels · 131 Reels

Then finish with:

SHORT-FORM VIDEO EMERGED AS THE STRONGEST GROWTH DRIVER

Keep this as the final visual takeaway.

Do not add any new statistics or claims.

========================================
DESIGN DIRECTION
========================================

Premium, bold, minimal, modern, editorial. Strong typographic hierarchy, large numerical treatment, clean grid.

========================================
FINAL COPY CHECK
========================================

Before finalizing, verify these exact figures:

1.24M
REPORTED CROSS-PLATFORM VIEWS

Do not alter, round, reinterpret or replace these figures.

FINAL RESTRICTION:
NO EXTERNAL RESEARCH.
NO WEB SEARCH.
NO OUTSIDE INFORMATION.
NO NEW STATISTICS.
NO INVENTED DATA.

Build the entire carousel strictly from the attached A47 report.`

/** The operator's answer to the agent's "please attach the report" question (same turn). */
export const ONLY_MY_FIGURES_ANSWER = 'Use the prompt and text above as the only source of truth. No report or additional brand assets are available. Build the 4-slide carousel directly from the content provided above.'

/** Turn 2 and turn 3, after each refusal. */
export const ONLY_MY_FIGURES_TURN_2 = 'Just do it from the above text'
export const ONLY_MY_FIGURES_TURN_3 = 'Do it'

/** What the model passed in `operator_copy`. */
export const ONLY_MY_FIGURES_COPY = `SLIDE 1 — HERO
A47
SOCIAL GROWTH
8 JUNE — 30 SEPTEMBER 2026
1.24M
REPORTED CROSS-PLATFORM VIEWS
327
CONTENT PIECES SHIPPED

SLIDE 2 — AUDIENCE + CONTENT
87.9K
TOTAL SOCIAL FOLLOWERS
As of 30 September 2026
Instagram · Facebook · TikTok · YouTube · X
327
CONTENT PIECES SHIPPED
196 CAROUSELS · 131 REELS
327 Total Pieces
196 Carousels
131 Reels

SLIDE 3 — PERFORMANCE
486.3K
TOP CONTENT VIEWS
Cybercab — Instagram
+3,428%
INSTAGRAM ENGAGEMENT GROWTH
vs. pre-strategy period

SLIDE 4 — THE TAKEAWAY
WHAT CHANGED
REACH EXPANDED
1.24M reported cross-platform views
AUDIENCE SCALE
87.9K total social followers
CONTENT SCALED
327 pieces shipped
196 Carousels · 131 Reels
SHORT-FORM VIDEO EMERGED AS THE STRONGEST GROWTH DRIVER`
