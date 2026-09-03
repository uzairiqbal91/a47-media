# How the A47 News editorial team decides what to post: analysis of 51 daily meetings and 258 Instagram posts

Ticket: ENG-525. Written 2026-09-03. Companion documents: the playbook at [docs/runbooks/daily-editorial-agent-playbook.md](../runbooks/daily-editorial-agent-playbook.md), the day-by-day record at [2026-09-03-eng525-daily-editorial-day-by-day.md](./2026-09-03-eng525-daily-editorial-day-by-day.md), and the backtest at [2026-09-03-eng525-daily-editorial-backtest.md](./2026-09-03-eng525-daily-editorial-backtest.md).

## 1. What this document is

Every weekday morning at 09:00 Dubai time the A47 News team holds a 15 to 30 minute "Daily Editorial" call to decide what goes on the @a47news.ai Instagram account that day. This document reconstructs how those decisions are actually made, from the recordings of the meetings and from what was then posted. It is the evidence base for the playbook, which turns the reconstruction into instructions an AI agent can follow.

The period covered is 8 June 2026 (the day the current strategy launched) to 2 September 2026.

## 2. Sources and method

Four sources were combined.

| Source | What it holds | How it was used |
|---|---|---|
| Google Meet "Notes by Gemini" documents, one per meeting, 51 meetings from 8 Jun to 1 Sep | An automatic summary plus the full transcript of each call | Every transcript was read and turned into a structured extraction: story candidates, picks, rejections with reasons, rules voiced, format decisions, workflow, performance remarks, verbatim quotes |
| The "A47 NEWS SOCIAL MEDIA CONTENT CALENDAR" Google Sheet | One row per planned piece: day, time, bucket, format, platforms, topic, source link, assignee, status, file name, caption | Parsed into 265 rows for 8 Jun to 6 Sep and matched to Instagram posts by date and caption |
| The Instagram grid of @a47news.ai | 258 posts in the window (plus 1 pinned older post), with captions, timestamps, like, comment and play counts, and every carousel slide | Every cover and inner slide was downloaded (937 images) and audited slide by slide for template, layout, brand adherence and craft problems |
| The June 2026 strategy blueprint ("A47_News_Social_Strategy_v2") and the Figma Brand Book | The intended buckets, sources, formats, posting times, caption formula; the colour palette and typography | Used as the baseline to measure practice against |

Caveats that matter when reading the rest:

- The team mostly speaks Urdu in the meetings. Gemini transcribes only the English fragments, so on many days the story names are missing or garbled and had to be recovered from the calendar sheet. The chair's decisions (Amna, or Maisa when Amna is late) are usually intelligible; other speakers are often noise.
- Gemini's own summaries are not reliable on thin days. On 17 August the summary invents stories that never appear in the transcript. Quotes in this analysis come from the transcript, not the summary.
- 12 August has no usable transcript ("not enough conversation in a supported language").
- The first nine minutes of the 1 September call were not transcribed.
- Instagram Stories are not captured anywhere, so the strategy's daily polls and re-shares could not be measured.
- Engagement counts were read on 3 September, so the newest posts have had less time to accumulate.

## 3. The operation in numbers

Volume and rhythm (Instagram, 8 Jun to 2 Sep):

| Measure | Value |
|---|---|
| Posts | 258 (144 carousels, 114 reels) |
| Posts per posting day | mean 2.8, median 3, max 5 |
| Weekday average | Mon 3.1, Tue 3.6, Wed 3.0, Thu 3.5, Fri 2.8 |
| Weekend average | Sat 1.5, Sun 1.8 |
| Days with nothing posted | 0 |
| Peak posting hours (Dubai) | 15:00 to 17:00 (102 of 258 posts); only 11 posts before 10:00 |
| Carousel length | 5 slides is the mode (62), then 2 slides (35), 6 to 7 slides (25) |
| Reel length | median 33 s, range 4 s to 175 s |

Planned versus posted: 244 of the 265 calendar rows could be matched to a post, and 235 of those were posted on the planned day. The calendar sheet is therefore a trustworthy record of what the meeting decided.

Who made what (calendar "Assigned To" column): Asad 145 pieces (93 carousels, 33 "70/30" clip videos, 10 single-slide statics), Shahmeer 36 (almost all produced videos), Amna 31 (carousels and statics, mostly June and July), Fahad 20 (videos, June and July), Ali Zorays 17 (AI avatar videos, June and July).

Where the stories came from (calendar "Story Link" column, 247 links): Khaleej Times 89, Gulf News 60, Instagram 23, X 15, Lovin Dubai 8, Time Out Dubai 7, What's On 5, BBC 5, Reuters 4, Al Jazeera 3, The National 2, CNN 2, others 1 each. Forty-five links point at social platforms; almost all of these are the source of a user-filmed clip for a "70/30" video, not the source of the facts.

## 4. The calendar is the spine of the meeting

The strategy blueprint defines four content buckets. The team uses them every day, in the sheet and in speech:

| Bucket | Meant for | In practice |
|---|---|---|
| Daily Brief | Hard news and utility for residents: fuel, gold, visas, roads, weather, school fees | 45 rows. Mostly explainer carousels; the planned "single-slide static" died out after July |
| GCC Hustle | Business and future living: rents, DIFC, AI hub, startups, crypto, remote-work visas | 23 rows, the smallest bucket; 6 of them relabelled "Daily Hustle" |
| Global Footprint | UAE news framed for the world, and world news framed for the UAE: sport, celebrities, tech giants, records | 104 rows, the biggest bucket by far; carries most reels and most engagement |
| Local Flavor | Culture, community and lifestyle: things to do, food, nostalgia, debates | 80 rows; strongest on Friday to Sunday |

The blueprint's weekly template (Monday utility, Tuesday business, Wednesday global, Thursday pre-weekend, Friday to Sunday lifestyle) survives only as a tendency: Global Footprint leads Monday to Thursday, Local Flavor leads Friday to Sunday, GCC Hustle has no fixed day.

The sheet row is the unit of work. A pick is not final until it has a bucket, a format, a source link, an assignee and (later) a status and a caption. The meeting ends when the sheet for the day is full.

## 5. What the strategy said versus what the team does

| Strategy blueprint (June 2026) | What actually happened | Consequence for the agent |
|---|---|---|
| 2 to 3 posts a day per platform; on 8 June leadership set an "ideal" of 10 pieces a day | 2.8 a day on weekdays, 1.5 to 1.8 at weekends. From July the meeting explicitly stops at three ("three are enough, I'll delete these two rows") | Plan for 3 pieces a day: 1 video plus about 2 carousels. Two is the floor. Only urgent news adds a fourth |
| Tier-1 sources (Gulf News, Khaleej Times, The National, WAM) exclusively for Daily Brief and GCC Hustle; Tier-2 lifestyle sites for Local Flavor | Khaleej Times and Gulf News supply 60% of all links. The National is almost unused. Social links are used for footage and reactions, never as the fact source. Second-tier sites (ProPakistani), reposts on X, paid articles and PR pieces get rejected out loud | Keep the tier list. Add the practical rule: social platforms supply clips and reactions, a big publication supplies the facts |
| AI avatar explainer as the main video format | Used in June (18 planned), dropped by August (0). Replaced by the "70/30" format built from user-filmed clips, and by produced videos from Shahmeer | The agent should not default to avatar video |
| Single-slide static for Daily Brief at 08:00 | 16 statics planned in June and July, none in August. Statics became 2-slide carousels (card plus a promotional end card) | Treat the 2-slide carousel as the modern "single slide" |
| Posting at 08:00, 13:30 and 18:30 | Almost nothing goes out before 10:00; the bulk lands 15:00 to 17:00, after the meeting and production | The morning meeting decides; posting follows in the afternoon |
| Weekly round-up video on YouTube and Facebook every Sunday | Three planned in June, then a "Weekly wrap-up" carousel on Sundays | A Sunday wrap-up carousel, not a video |
| Instagram captions: hook, fact 1, fact 2, question, hashtags on a new line, 5 to 8 tags | Median caption 455 characters, median 8 hashtags including a bucket tag (#A47GlobalFootprint etc.), 64% carry a source credit ("Via Khaleej Times"), 44% end with a question | Adopt the observed formula as the house caption |
| Focus on saves and shares, not likes | No systematic weekly review is visible in the transcripts; performance is discussed anecdotally ("that one did well", "this type of content is working"). A three-month report was commissioned on 1 September | The agent should keep the weekly metric review the strategy asked for |

## 6. Who does what

| Person | Role in the meeting and after |
|---|---|
| Amna Soomro | Chairs. Shares the sheet on screen, picks and kills stories, decides the video, assigns owners, sets format and framing. Also the final say on sourcing and sensitivity |
| Maisa Aloul | Chairs when Amna is late (e.g. 1 September). Brings world-news awareness and story ideas |
| Asad Memon | Pre-fills the sheet with about two candidate statics before 09:00, reads sources aloud, builds all carousels in Canva templates, builds "70/30" clip videos when footage exists, keeps the sheet's status column, owns analytics and the three-month report |
| Shahmeer (Shamir) | Makes the produced daily video (the "full" or "long" video) |
| Ali Zorays | Pitches stories, owns AI avatar and client video production, approves video assignments |
| Fahad Tunio | Video production in June and July |
| Ali Rizvi | Leadership; brings trending stories, sets output targets, handles partnerships (June) |

## 7. The formats, and what "70/30" means

The team's vocabulary maps onto Instagram like this:

| Team's word | What gets posted | Notes |
|---|---|---|
| Carousel | 4:5 image carousel, usually 5 to 7 slides: cover card, information slides, end card | The default for anything with several facts |
| Single slide / static | Now a 2-slide carousel: the cover card plus the house end card ("Follow us / download the app") | One fact only |
| 70/30 (also said "30/70", "70/20", "40/20") | A 9:16 reel built from a user-filmed or broadcast clip with the brand's red text band and logo; 10 to 30 seconds | For disasters, viral moments and breaking news where footage exists. On 29 July it also meant a carousel whose first slide is the video, followed by four or five tweets and a "why this matters" slide |
| Video / full video / long video / big video | A produced 9:16 reel, 30 to 90 seconds, made by Shahmeer, with voice-over or music and captions | The day's "hard slot". Needs enough material |
| AI video / avatar | A 9:16 reel fronted by an AI presenter | June only for news; still used for client work |
| Weekly wrap-up | Sunday carousel recapping the week | Designed by Asad |

## 8. What actually gets engagement

The account has about 28,000 followers, but engagement is low and very uneven.

| Format | Typical result | Best results |
|---|---|---|
| Carousel (144) | median 3 likes, 0 comments; the best carousel reached 7 likes | none stand out |
| Reel (114) | median 322 plays, 5 likes | 50,963 plays (2 Jun, "Make The Call"), 16,089 (19 Aug, Google opens a Pakistan office), 8,076 (20 Jul, Spain win the World Cup), 4,652 and 4,346 (16 Jul, World Cup semi-finals), 4,027 (8 Jul, "this tournament has been fixed") |

Three things drive reach in this window:

1. Reels beat carousels by roughly a hundred to one on reach. Carousels are the team's main output, so most of the effort produces almost no reach.
2. Football during the World Cup, and viral sports moments, produced eight of the ten best posts.
3. Diaspora stories reach beyond the UAE audience: Google in Pakistan, Nepal floods, Spider-Man's message to Pakistani fans (871 plays with 10 likes on a tiny production).

By bucket, Global Footprint has the highest median reach (492 plays per reel) and the others sit at 260 to 275. Slide count makes no measurable difference to carousel likes.

The team has noticed part of this. On 1 September Asad refused a "something funny" slot because "this type of content [disaster and breaking news] is really working on our platforms", and on 11 August Amna said "I want anything related to football. It gives us some traction."

## 9. Design audit findings

Every post was audited slide by slide (258 posts, 937 images). The per-post notes are in the day-by-day record; the house templates are specified in the playbook, section 9. What the audit established:

**Covers by family.** 131 of 144 carousel covers are the photo-headline card (T1). Fewer than half of them carry the full spec of headline, red rule and subline; the rule is dropped on about half. 59 reel covers are the red-band family (T3) used on produced videos, and about 30 are the "70/30" split-screen family used on clip reels (a dimmed still or blurred zoom on top, the clip in the lower third, no red). The remainder are one-off variants: a red "BREAKING NEWS" or "WEATHER UPDATE" kicker label above the headline, a data card with stat lines, a cream band with red uppercase, a white card with red bars, an unbranded clip, and the pre-launch AI-scene posters of 1 to 6 June.

**Inside the carousel.** The end card (charcoal, a question with a red circled arrow, red rule, "Follow us for more news & stories", the app-download pill) closes almost every carousel and is the single most consistent asset the brand has. The explainer carousel settled into a five-slide rhythm between 20 July and 11 August: cover, photo slide, charcoal curved-photo slide with a red arc, charcoal quote-glyph text slide, end card. Sub-heads are short questions ("What changed?", "Why now?", "What's next?"). Single-fact stories are two slides: card plus end card. Listicles run 8 to 10 photo slides. Slides carry no page numbers, dots, swipe cues or credits.

**Palette and type in practice.** Three colours do the work: near-black charcoal, white, and brand red for rules, arcs, glyphs, kickers, bands and the app tile. Cream appears on a few accent slides in June and July. Yellow never appears; blue-charcoal appears only in Amna's June diagonal-split slides. The serif-headline and sans-body pairing held on all but two posts (an Emmys card in a different serif, and a handful of sans reel banners by one maker).

**Captions.** A hook line, one to three short paragraphs, a question call to action (about 70% of June and July posts, fewer later), then the credit line and hashtags. "Via Gulf News" was the credit form until 8 July; "Source: Gulf News" afterwards. The credit was missing on roughly 40% of posts in some fortnights. Hashtags run 5 to 13 and usually end with the bucket tag, though the bucket tag was missing on 18 of 43 posts in late July.

**Makers have dialects.** Asad's carousels are the five-slide rhythm and his reels are the 70/30 split-screen. Shahmeer's reels use the centred uppercase red band until 10 August, then the mid-frame band with a subline that Fahad introduced on 11 August. Amna's June carousels use the diagonal split and red list cards. Format decisions in the meeting therefore also decide the look.

**What the look does to reach.** Template polish does not move carousel likes at all: 0 to 7 likes regardless of slide count or spec compliance. Reels move, and the 70/30 clip reel moves most: it is behind every post above 1,000 plays in August. The clearest evidence is the Toyota Building demolition, which ran twice within two days by two makers: 218 plays as a letterboxed clip with no cover text, 3,408 plays as a 70/30. Same story, same week; the frame made the difference.

**Craft problems, by frequency.** Wrong-place or generic stock (the most common defect, present in every fortnight); undisclosed AI-generated imagery with gibberish text (at least 25 posts); third-party frames used with scoreboards, burned-in subtitles or watermarks and without credit; cover figures that contradict the caption; typos on covers and in hashtags; the white logo lost on pale images; text bands across faces; 720p or phone-of-TV footage; "BREAKING NEWS" on scheduled items; app-download end cards on obituaries; carousels logged in the sheet as "AI Video" or "Static Graphic"; case and bullet drift inside one carousel. One fan-reaction collage on 29 July reproduced an antisemitic tweet, which is a brand-safety failure the review step must catch.

**How the look changed.** 1 to 6 June: AI-scene posters, no buckets, no makers logged. 8 June: hard switch to the T1/T2/T3 system with "Via" credits and bucket hashtags. Mid June: the red kicker label and the red-to-rust list card. Late June: Asad joins and brings the arc and quote-glyph slides. 8 July: "Source:" replaces "Via". 9 July: the 70/30 split-screen reel appears and immediately outperforms. 20 July to 11 August: the five-slide rhythm locks; export size settles at 1440x1800. 11 August: the mid-frame reel band replaces the centred uppercase band. Late August: a weekly wrap-up cover, a split-screen "versus" cover, and the first on-frame source credit on a reel, alongside a regression to two-slide cards and AI-heavy inner slides.

## 10. The editorial rules the team actually applies

The complete, evidence-backed rulebook is Part 1 of the playbook. The eight rules that decide most days are:

1. Three pieces make a full day: one video plus about two carousels. Stop when the sheet is full.
2. The video is the hard slot. It needs enough material, or real footage. Anything thin becomes a carousel.
3. UAE residents first; then the South Asian, Filipino and Arab diaspora; then global stories that are "all over social platforms" or carry a UAE hook.
4. Fresh means today or yesterday. Two days old is explainer material, three days old is a backup only, older is dead unless the story is not time-bound.
5. Facts come from a big publication or an official announcement. Social posts supply clips and reactions, never the facts. Paid articles, PR plants, opinion pieces and unconfirmed numbers are out.
6. Never appear to criticise the authorities; avoid politics and religion; obscure faces when the local context is sensitive; do not celebrate contested religious occasions.
7. Format follows density: one fact is a single card, several facts or a timetable is a carousel, footage-led breaking news is a 70/30, a rich story with material is the produced video.
8. Thursday and Friday plan the weekend with safe, evergreen, useful stories; Sunday is light and carries the weekly wrap-up.

## 11. How the process changed from June to September

- June: six people on the call, leadership present, the strategy read aloud, AI avatar videos, single-slide statics, a stated target of ten pieces a day, and an internal AI "engine" for trending stories explicitly switched off because "we weren't getting traction on the news". The call ran 42 minutes.
- July: the call shrinks to Amna and Asad on most days. The one-clip UGC post arrives on 30 June, becomes the "70/30" on 23 July and is defined with tweet-reaction slides on 29 July. Football dominates. Weekend planning moves to Thursday and Friday. The Friday round-up video is dropped on 2 July.
- August: three pieces a day becomes the explicit ceiling, and the call takes 5 to 10 minutes. The produced video moves to Shahmeer. Sensitivity rules are voiced more often (paid parking, Toyota Building evictions, faces). Client work (an external client's avatar videos) shares the meeting. A Sunday wrap-up carousel returns on 27 August.
- September: Maisa chairs; a three-month performance review (8 June to 8 September) is commissioned.

The full timeline, a table of ideas that were tried and dropped, and 21 places where one day's rule contradicts another's are in [the evolution and gaps file](./2026-09-03-eng525-daily-editorial-evolution-and-gaps.md). The rules themselves, with every quote, are in [the rulebook](./2026-09-03-eng525-daily-editorial-rulebook.md); the per-meeting decisions are in [the decisions log](./2026-09-03-eng525-daily-editorial-meeting-decisions.md).

## 12. Does the playbook reproduce the team's decisions?

Five past mornings were replayed by a fresh agent that saw only the playbook and that morning's Khaleej Times and Gulf News output. The results, the scorecard and the fixes they produced are in [the backtest](./2026-09-03-eng525-daily-editorial-backtest.md). In short: the agent reproduces the utility and disaster picks reliably, misses the picks that come from X, Instagram, a colleague's tip or a non-UAE outlet unless those inputs are wired in, and applies the team's rejection rules (paid articles, second-tier sources, conflict stories, contested claims) without being told the answers.

## 13. Gaps and questions for the team

The sixteen open questions the transcripts do not settle are in [the evolution and gaps file](./2026-09-03-eng525-daily-editorial-evolution-and-gaps.md); the nine that matter most for building the agent are at the end of the playbook's Part 1.
