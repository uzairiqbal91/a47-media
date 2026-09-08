# Daily Editorial agent playbook

How the A47 News editorial team decides, makes and publishes each day's Instagram content, written so that an AI agent can do the same job.

| | |
|---|---|
| Ticket | ENG-525 |
| Status | Draft for the editorial team to check, 2026-09-03. Not yet built. Backtested on five past mornings (see the backtest document). |
| Account | instagram.com/a47news.ai (Instagram first; Facebook, X, TikTok and YouTube receive the same pieces) |
| Evidence | 51 meeting transcripts (8 Jun to 1 Sep 2026), the content calendar sheet, 258 posts audited slide by slide, the June 2026 strategy blueprint, the Figma Brand Book. The [analysis](../analysis/2026-09-03-eng525-daily-editorial-analysis.md) explains the method and the numbers; the [rulebook](../analysis/2026-09-03-eng525-daily-editorial-rulebook.md) holds all 119 rules with dated quotes (cited below as R1 to R119); the [day-by-day record](../analysis/2026-09-03-eng525-daily-editorial-day-by-day.md) shows every meeting next to every post; [evolution and gaps](../analysis/2026-09-03-eng525-daily-editorial-evolution-and-gaps.md) lists what changed, what contradicts, and what to ask; the [backtest](../analysis/2026-09-03-eng525-daily-editorial-backtest.md) replays five past mornings. |
| Autonomy agreed with Andre | The agent runs the "meeting" and proposes the day's picks. A human answers yes or no once. The agent then researches, makes, reviews and publishes without further checks. |

The document has two parts. **Part 1** is the handbook: what the team does and why, in plain English, so the team can tell us where we are wrong. **Part 2** is the same knowledge written as step-by-step instructions for the agent.

Words used throughout:

- **Bucket**: one of four content categories the team sorts every story into (Daily Brief, GCC Hustle, Global Footprint, Local Flavor).
- **Carousel**: an Instagram post with several swipeable images. **Reel**: a short vertical video.
- **70/30**: the team's name for a short reel built from someone else's clip (a resident's phone footage, a broadcast moment). The name is the frame split: the top two-thirds is a dimmed still carrying the logo and a serif headline, the bottom third plays the raw clip. Said as "70/30", "30/70" or "7030".
- **The sheet**: the "A47 NEWS SOCIAL MEDIA CONTENT CALENDAR" Google Sheet, one row per piece. A decision becomes real when it is a row.
- **UGC**: user-generated content, a clip filmed by a member of the public.
- **Tier-1**: Khaleej Times, Gulf News, The National, WAM. **Tier-2**: Lovin Dubai, Time Out Dubai, What's On, Visit Dubai.

---

# Part 1. The handbook

## 1. What the meeting is for

The meeting has one job: fill the sheet for today with about three pieces, each with a story, a format, a source link and an owner, then stop (R59, R60). The standing question is "what is today's video?" because the carousels are usually pre-loaded before the call (R61).

- 09:00 Dubai time, Monday to Friday. Amna chairs from a screen-shared sheet; Maisa chairs when Amna is late; Asad is always there (R101). In June six people attended and the call ran 40 minutes; by August it is two or three people and 5 to 10 minutes.
- No meeting on a UAE public holiday. The last meeting before a holiday or weekend also decides the holiday and weekend content (R86, R89).
- The chair scans, asks "carousel or video?", assigns, and moves on. The call ends with "three are good for the day", "we are sorted", or "we are good for the weekend" (R60).
- Client work, analytics and platform problems are handled after the news is settled (R111).

## 2. What comes into the meeting

The team reads a small, stable set of sources, in a habitual order (R40):

1. **Khaleej Times and Gulf News**, live on screen, then The National, What's On, Lovin Dubai, Time Out, Visit Dubai, Platinum List, and a glance at the competitor Smashi. Non-UAE outlets are acceptable for the facts of a global story: BBC, Reuters, Al Jazeera, Sky News, Dawn, Economic Times, Emirates 24/7, ESPN, Variety (R43). KT and GN supply 60% of all source links in the sheet.
2. **X (Twitter) trending, the tuned Instagram feed and Google Trends** are the trend radar (R44). Tweet engagement numbers pick which reactions to feature. Social posts are never the source of a fact (R41).
3. **Peer Instagram pages** show what is landing and how to frame touchy stories: Lovin Dubai (the one-clip UGC model), Curly Tales, a page the team calls "Lin" (safe framing of resident complaints), Smashi (R117).
4. **The team's own awareness and lived experience**: someone heard about the Algeria fire, saw the Toyota Building on several pages, or lived the problem (lease renewals, shipment delays, paid parking). A colleague's lived Dubai problem is a valid story source (R4).
5. **The content group chat**, where links are shared the evening before, and the meeting chat. The chair cannot see chat while screen-sharing, so others call links out (R105).
6. **Yesterday's output.** The chair asks what yesterday's video was and how it did, to avoid repeats and keep the mix (R20).

An internal AI engine that gathered trending stories existed in June and was switched off because "we weren't getting traction on the news"; the team went back to human judgement on purpose (R48). This playbook is the attempt to write that judgement down, which is what Andre asked for on 8 June when he had the team run the calendar manually and record the meetings (R108).

## 3. The four buckets

| Bucket | Meant for (R113) | What the team actually put there | Typical format |
|---|---|---|---|
| Daily Brief | Hard news and utility: fuel, gold, roads, weather, visas, labour law, school fees, holidays, free parking | Rule-change explainers, service announcements, safety reminders | Carousel; single card for one fact |
| GCC Hustle | Business and career: rents, DIFC, startups, AI hub, crypto, remote-work visas; must be "business focused" | Bank profits, funding, regional tech; sometimes relabelled "Daily Hustle" | Carousel, plus a LinkedIn copy (R57) |
| Global Footprint | UAE news with an international lens, and world news with a UAE hook | Football (most of the reach), World Cup, viral moments, regional disasters, big-tech news | 70/30 reel or carousel |
| Local Flavor | Lifestyle, events, community, things to do, food, nostalgia, debates | Weekend listicles, summer camps, where to watch matches, Eid and Ramadan guides | Carousel, best Friday to Sunday |

Global Footprint is the biggest bucket (104 of 265 rows); Local Flavor leads Friday to Sunday; GCC Hustle is the smallest and has no fixed day. Bucket slots are defaults: a bucket can be swapped or relabelled for the day when the news requires it (R55). From mid July the team talks in formats ("video, carousel, single slide") more than in buckets.

## 4. How many pieces, and when

- **Three pieces make a day: one video plus about two carousels** (R59). "Three are enough, I'll delete these two rows." Two is the floor. A fourth only for urgent or trending news (R63). Leadership's June wish for ten pieces a day was never reached.
- **Capacity is checked before adding work**: a second video only if the makers can manage it; extras move to tomorrow; an overloaded maker is protected (R62). Carry-over items count toward the quota and unused items stay on the sheet as a backlog (R64).
- **The video is the hard slot**, but a day without a produced video is accepted when only a 70/30 fits (R65). Bonus UGC clips and soft items sit on top of the three to build frequency, never in place of hard news (R66).
- **Weekends are two pieces a day, one static and one video, decided on Thursday and Friday**; Sunday is kept light and carries the weekly wrap-up; a Friday or Saturday slot may be left empty (R86, R88). A "things to do this weekend in Dubai" guide runs every week, posted Friday so people can plan (R87). Public holidays: no meeting, extra carousels pre-made, a video only for breaking news (R89).
- **Service information goes out early and before the day it applies**: fuel prices within the hour, weather in the first half of the day, a free-parking notice the day before, weekend guides on Friday (R19). Everything else is published in the afternoon: most posts land between 15:00 and 17:00 Dubai time. Friday night is a dead slot (R23).

## 5. How a story gets picked

The chair applies gates first, then preferences. A story needs to pass every gate and win on two or three preferences.

### Gates (a "no" kills the story)

1. **It is news, not opinion, a feature, PR, a sponsored article or a disguised ad** (R8, R13). "That's an opinion piece. We can't do that." "This is a paid article, by the way." "This feels like a PR piece plugging that competition." Exceptions the team allowed: an opinionated exam-reform piece run as a video because it was important, a sponsored EV-charging article accepted once. The default is no.
2. **A big publication or an official announcement carries the facts** (R41, R42). Not an Instagram post, not ProPakistani alone, not a number from an RT repost on X, not a figure the company has not confirmed. Hold the story a day and verify, or wait until the thing actually happens. An old article is acceptable proof that something exists. Two sources are attached to the row when one is a team note.
3. **It is fresh** (R16, R21). Today or yesterday is normal; two days old works as an explainer; three days old is a backup at most; "old" is rejected. A running story with no new development is not a story, and long-running geopolitics tires the audience unless something genuinely big happens.
4. **It is safe for the brand in the UAE** (R31 to R39). No negative-UAE framing and no appearance of criticising Dubai or UAE authorities; copy a peer page's safe framing for resident complaints. Negative stories about neighbouring states are dropped without discussion. No war content while the regional conflict is active; politics only as a neutral, chronological explainer with no stance. Deaths and tragedy in plain, respectful, "just reporting" style, and never as the video. Locally sensitive social or religious topics: caution beats reach; attribute to the originating publication and obscure the person, or drop it. No celebratory post for a contested religious occasion. No face of a person standing in an election. Contested legal claims are worded, not asserted. No quotes lifted from another outlet's interview. Factual, not sensational: "a bit more exciting" is the ceiling.
5. **It is not a repeat** (R20). Check yesterday's output; do not stack the same topic on consecutive days; follow-ups need a new development or a new format (R11).
6. **The material exists for the format** (R3, R49, R52). A video needs enough facts for a 45 to 90 second script or real footage; "too dry", "too small", "not enough information", "images only in the article" send a story to a carousel or a single card.

### Preferences (what makes the chair say "this is good")

- **Utility to residents' everyday life and money**: fuel, gold, rent, bills, visas, transport, weather, fines, remittances, school fees (R2). "This is extremely useful."
- **Interesting, not merely good or important** (R1). "These are good news, but I'm trying to find something exciting." "Everything is so much of the same, boring news."
- **Depth**: facts, tips, detail, "enough material"; not a one-off or a campaign notice (R3).
- **Mass resident impact**: "thousands of people every single day"; the lived-Dubai test (R4).
- **Trending, viral, "all over social", "a lot of people are talking about"** is a pick signal on its own (R5); trending without urgency can wait.
- **Scale**: a big story beats a small one ("if it's a small plane, I don't know if the story is going to resonate") (R6).
- **Positive local news is welcome**: lottery winners, Emirates screening the World Cup, a famous Dubai chain (R7).
- **Explainer potential**: when readers are confused or the topic is specialised, "why this matters to you" (R9).
- **Variety across the day and the week**: cover an under-served category, swap for something "different" (R10).
- **Entertainment and celebrity** ride a trend or get a business angle and are kept small: one slide, a quick clip (R12).
- **Hooks**: counter-seasonal surprise, a record number, uniqueness, brand fit (an AI story "since we are AI as well"), strategic self-interest (Hub71) (R14).
- **What the audience is doing right now**: planning holidays, choosing schools, watching late-night matches, driving in rain (R15, R91).
- **Geography**: UAE and Dubai first, Abu Dhabi second; global stories need a UAE hook unless they are mega-stories running on buzz (Messi retiring, the US box office record); the expat-majority test ("does it interest the majority of expats?"); the South Asian diaspora is deliberately served; GCC hard news covered briefly and respectfully; one "local niche" community piece every day; Emirati initiatives and UAE nationals abroad are on the radar (R24 to R30).
- **Proven performers**: football, gold, jobs, weather and rain, property and rent, saveable listicles, regional disasters with footage (R92, R95, R96).

### Deferral, the third outcome

Non-time-bound stories are parked for tomorrow or the weekend and written into a future cell of the sheet so they are not lost (R18). Important-but-evergreen stories are banked for Sunday ("it can't get safer than this for Sunday") (R90). Time-sensitive stories jump the calendar; being late loses to competitors and timeliness beats production value (R17). After a big event ends, do a recap, expect a dip, and hunt for the next trend (R22).

## 6. How the format is chosen

Information density is the ladder, footage availability is the switch (R49 to R58).

| If the story is | Then it becomes | The team's words |
|---|---|---|
| One fact, one number, short reporting news | A single card, complete in itself with a headline (posted as a two-slide carousel with the end card) | "Don't do more. One slide." "You have to give the complete information on a single slide." |
| Several facts, changes, timings, a list, tiers and prices, fines and exemptions | A carousel of 5 to 7 slides; one item per slide; listicles capped ("20 is too much") | "Multiple, because there are some changes." "For a video it would be very boring." |
| Breaking or disaster news with a resident's or broadcast clip | A 70/30 reel, 10 to 30 seconds, made in 15 to 20 minutes | "For those we pick up the UGC videos, then do 70/30." "Simple 70/30 video, we don't really need to do anything." |
| A trending controversy people are arguing about online | The 70/30 carousel of 29 July: the clip first, a one-line headline, "swipe to see how the internet reacted", 4 to 5 high-engagement tweets, a last slide on why it matters | "Why is this important? What this news means and this is why people are upset about it." |
| A rich story with substance, a resident pain point, a human story, enough for a 45 to 90 second script | The produced video, made by Shahmeer | "It has enough material to be turned into a video." |
| A viral thing that is everywhere but thin | One short clip with a short caption, or a card | "Super short, not a very detailed one." |
| Business or startup news | Carousel, plus a LinkedIn document post | "No need to do a video on this. It should definitely go on LinkedIn." |
| Two related stories on one day | One combined asset; when a story spans many articles, one angle | "One video that combines both these news." |

The video carries a higher bar than the carousel: it must be "engaging", "solid good", not just informative (R53). Format also trades against capacity: a story can be a carousel tomorrow instead of a video today, and an older story becomes a backup carousel (R58).

How the video format evolved: June's "AI video" was stock or real footage with a simple voice-over, or music with subtitles, phone-editable (R70). Late June brought the one-clip UGC post: download the clip, credit it, add a one-line caption box (R68). From 23 July that became the 70/30, defined on 29 July with the tweet slides and on 1 September as "not a full video" (R67). The weekly round-up video was tried on Fridays in June, judged underperforming and high-effort, dropped on 2 July, and came back as a Sunday wrap-up carousel on 27 August (R73). Weekend videos get creative freedom and are produced ahead, by Wednesday (R75). Match footage gets flagged on YouTube and TikTok, so those pieces stay on Instagram (R74). AI avatars cost 60 to 80 credits per regeneration, so scripts are locked before generating (R76).

## 7. Who makes it, and how

- **Asad** pre-fills the sheet with about two statics before 09:00, builds carousels and cards in Canva Pro templates, makes 70/30 reels when footage exists, schedules the posts, keeps the sheet's status and file columns, and owns analytics, LinkedIn, the bio and Stories (R103, R107).
- **Shahmeer** makes the produced daily video; ownership migrated there from Ali Zorays and Fahad in June and July (R104).
- **Ali Zorays** approves video assignments, makes a video himself on holidays, and owns client and avatar video.
- **Amna** reviews drafts live and signs off finished videos and slide copy before posting (R106). Finished files go to a per-day Drive folder.
- Templates live in Canva (statics) and Figma (news templates exported as SVG for the A47 platform); stock footage from Envato (R110).
- Every company mentioned is tagged on the post and in Stories; big-network people are tagged on LinkedIn; the pinned comment is planned (R81). Third-party video is credited ("courtesy", "source") (R45).
- Cross-posting: the same asset goes to Facebook, X and TikTok; YouTube is skipped for flagged football clips. Facebook crops carousel edges; the logo stays where design principles put it (R83).
- Analytics: an in-house tracker, a weekly sheet, cumulative views, a monthly comparison, and a three-month review (8 June to 8 September). One week is too little to change strategy; three weeks is the minimum (R97, R109). Bad results are shared with everyone (R100).

## 8. Headlines, slides and captions

- **Rewrite the headline, keep the facts** (R77). The headline is the strongest verified fact, "very hard-hitting", complete; the main image must carry the story by itself (R78).
- **Structure**: hook headline, why it matters to the average person, then the news; or what happened, then what is next (R71). Explainer carousels follow what changed, who is affected, what the fines or exemptions are. A last slide answers "why is this important" (R80).
- **Data posts** need a time frame, a source line and a "so what"; a slide must not drift from the post's subject (R79).
- **Caption**: written with the script, not after the edit (R72). Hook line (a question, a plain statement, or a flag emoji and statement), two or three fact sentences, "Source: Khaleej Times" (R45; "Via" until 8 July), a question or call to action, then a new line with about eight hashtags including the bucket tag (#A47DailyBrief, #A47GCCHustle, #A47GlobalFootprint, #A47LocalFlavor) and #UAE #Dubai. Standard lines: "Read the full story, link in our bio." and the end slide's "Follow us for more news & stories" with the website link (R82).
- **Numbers, names and dates** match the source exactly. Contested claims are worded ("reportedly", "the company says"), not asserted (R84).
- **Tone**: a tad less formal, explained to a novice, factual not sensational, respectful on deaths, neutral on politics and authorities (R115). Serious beats fun: by September disaster news is what "is working" and "something funny" is declined (R116).

## 9. The look

The house style, from the Figma Brand Book and confirmed by a slide-by-slide audit of all 258 posts (937 images):

- **Colours in the book**: red #D35152, charcoal #242424, white; secondary cream #FDEED8, yellow #FFE8A3, blue-charcoal #37505C, rust #973126. **Colours in practice**: red, a near-black charcoal, white, and cream on accent slides. Yellow never appears; blue-charcoal appeared only in June.
- **Type**: Fraunces (serif) for headlines and sub-heads, Inter (sans) for sublines, body, labels and buttons. Italics only for captions and quotes. Sentence case and title case both occur; ALL CAPS only inside reel bands.
- **Logo, in practice**: the "A47 / news ai" lockup, white, top-left at about a 6% inset on every carousel slide including the end card; top-right on produced-video reels; a black-and-red variant over pale footage.

**Logo, as the Brand Book specifies it.** Read from the Figma Brand Book on 2026-09-04. These are the rules the audit could not see from the posts alone, and three of them the posts break.

- **The mark.** The icon is the letter A merged with the hands of a clock at 9 PM, "the moment when news traditionally commands the highest attention". It is built to stay recognisable at favicon, app-icon and broadcast sizes.
- **Two lockups.** Horizontal (icon and wordmark side by side) and vertical (wordmark stacked under the icon). Both are described as "the A47 icon and the wordmark in a single, balanced composition", so neither is the default; pick by the space available.
- **Clear space, both lockups.** A margin of 1x on all four sides, where 1x is half the height of the "M" in "Media". Nothing may enter it: no text, no graphics, no other visual element.
- **Minimum size.** Horizontal lockup: never below 30 px on screen (0.1 inch in print). Vertical lockup: never below 50 px on screen (0.17 inch in print).
- **Mark clear space.** For the icon on its own, the reference unit is the circular element where the A meets the needle. That distance is the minimum clear space on every side.
- **Primary colour use.** The two-tone logo (red A47, charcoal Media) is for **white backgrounds only**, and specifically for corporate branding. On any primary-colour background the logo must go monotone, white or charcoal, for contrast.
- **Secondary colour use.** On complex or solid coloured backgrounds, including photography, use monotone white or charcoal, chosen by whichever gives the most contrast. The Brand Book shows it working on cream, yellow, blue-charcoal, a photograph and a rust pattern.
- **Profile and app icon.** A rounded square in coral red or charcoal carrying the stacked vertical lockup in white.

**Where the posts break the Brand Book.** Worth deciding whether to fix the posts or amend the book, because the agent will inherit whichever is written down:

1. **Clear space is routinely violated.** Headlines, red bands and photo subjects sit hard against the lockup on many covers. The 1x rule is the most-broken rule in the book.
2. **Two-tone on non-white backgrounds.** The book restricts the red-and-charcoal lockup to white; the audit found it over photographs and coloured grounds, where the book requires monotone.
3. **Legibility below the intent of the minimum-size rule.** The white lockup disappearing into pale images is a contrast failure rather than a size one, but it is the same rule's purpose.

**A defect in the Brand Book itself.** The vertical lockup's minimum-size paragraph reads "the horizontal logo lockup should never be reproduced smaller than 0.17 inches or 50 pixels". The number is the vertical one; the word "horizontal" is a copy-paste error from the panel next to it. Worth correcting at source before anything is built from it.
- **Carousel covers, T1 photo-headline card** (4:5): full-bleed photo, dark gradient over the lower 35 to 45%, white bold serif headline of 2 to 4 lines starting around 70% of the height, a thin red rule about 75% wide, one line of white sans subline. About half the covers drop the rule or the subline. Variants: a red kicker label ("BREAKING NEWS", "WEATHER UPDATE") above the headline in place of the rule; a data card with stat lines and an italic "Via Gulf News | date" footer.
- **Inner slides, T2 photo-detail**: photo, serif sub-head of 2 to 6 words (often a question: "What changed?", "Why now?", "What's next?"), 2 to 5 lines of sans body, logo top-left. A location line is rare.
- **Dark accent slides** (from late June, standard by mid August): the **curved-photo slide** (charcoal ground, photo clipped top-right by a curve with a thick red edge, sub-head and body below) followed by the **quote-glyph text slide** (charcoal, a large red closing-quote glyph, red rule, sub-head, body; the glyph is decorative, no quotation). Earlier accent slides: a red-to-rust gradient list card with cream serif title, a blue-charcoal diagonal split, a red chevron slide for features and obituaries.
- **The 5-slide rhythm**: cover, photo slide, curved-photo slide, quote-glyph slide, end card. Single-fact items are 2 slides (cover plus end card). Listicles run 8 to 10 photo slides.
- **End card** (closes almost every carousel, the most consistent asset the brand has): charcoal-to-black gradient, logo, a one-to-three-line sans question with a red circled arrow beside it, red rule, serif "Follow us for more news & stories", and a dark pill "DOWNLOAD THE A47 APP NOW" with a red A47 tile. The question echoes the caption's call to action.
- **Reel covers**: three families. **T3 red-band** (produced videos by Shahmeer, Fahad and Ali Zorays): a red rectangle with a white serif headline; either centred uppercase in the lower third (June to 10 August) or full-width at 28 to 45% height with a left-aligned title-case headline and a serif subline (the default from 11 August). **T8 "70/30" split-screen** (Asad's clip reels, the reach engine): top 62 to 70% a dimmed press still or blurred zoom of the clip with the logo and a white serif title-case headline, bottom 30 to 38% the undimmed clip, no red anywhere. Rare: a cream band with a red uppercase headline, a white card with red side bars, and an unbranded clip.
- **No chrome on slides**: no page numbers, no dots, no "swipe" cue, no photo credit, no source line. Credit lives only in the caption.
- **Emoji as icons**: 📍 💰 ✅ ⚠️ used as bullets and info markers; the brand has no icon set beyond the arrow and the quote glyph.
- **Design rules voiced in the room** (R83): logo placement follows design principles, not Facebook's crop; a rounded box rather than a highlighter for emphasis; keep elements inside safe margins; on-screen captions in one consistent case; a full dark filter on sensitive subjects.

Recurring craft problems the audit found, which the agent's review step must catch:

- Photos of the wrong place or event: Sheikh Zayed Road for an Emirates Road crash, a Korean classroom for Dubai schools, a Champions League night for the World Cup, a Vietnam Airlines jet for Dubai fares, US visas and Polish stamps in UAE visa stories.
- Undisclosed AI-generated images and composites (at least 25 posts), often with gibberish text on props; one slide shipped with a stock-agency watermark.
- Uncredited third-party media: broadcaster frames with the scoreboard and burned-in subtitles left in, a competitor's branded graphic reposted whole, studio key art without credit.
- Numbers on the cover that are not in the caption or contradict it ("Dh200M" vs "Dh25,000", "7 places" vs "8 bars", "biggest weekend" vs "second-biggest" in the same carousel).
- Typos and hashtag typos on covers and captions ("Elimanated", "REFREE", "MORROCO", "#A47LocalFlovor", "#A47GobalFootprint"), the literal word "Hashtags" left in a caption.
- The white logo lost on pale images; text bands cutting across faces, flags or the subject building; 720p or phone-of-TV footage.
- "BREAKING NEWS" labels on scheduled or seasonal items; "not anymore" framing of standing law; PR phrasing ("perfectly timed to ride the wave") in a caption; an app-download end card on an obituary; an antisemitic tweet reproduced in a fan-reaction collage.
- Sheet hygiene: carousels logged as "AI Video" or "Static Graphic", invented buckets ("Daily Hustle", "Dubai"), bucket hashtags that disagree with the sheet.
- Case drift and bullet drift inside one carousel (Title Case Every Word, bullets then paragraphs, bold then light sub-heads).

## 10. Weekends, holidays and the weekly rhythm

- Thursday: start thinking about the weekend; repeat what worked ("one post that did well for us was the FIFA schedule one") (R86).
- Friday: the weekend guide goes out; Saturday and Sunday are pre-planned with stories that are "not time bound" and "safe", lifestyle, activities, entertainment, evergreen listicles (R85, R87).
- Saturday: one static and one video at most. Sunday: light, evergreen, plus the weekly wrap-up carousel (R88).
- Public holidays: no meeting, carousels pre-made, a video only for breaking news, and no celebratory post for a contested occasion; the practical angle (free parking, timings) goes out the day before (R36, R89).
- Seasonal hooks drive weekend picks: night swims and heat in summer, school admissions and back-to-school in August, holiday travel, rain forecasts (R91).

## 11. What the numbers say, and where practice and strategy differ

- Carousels are the main output but reach almost no one: median 3 likes, best 7. Reels reach a median of 322 plays; the best reached 16,000 (Google opens in Pakistan) and 51,000 (a presenter-led series). Football, diaspora stories and regional disasters produce nearly all the reach. The same Toyota Building story ran twice in two days: 218 plays as a bare clip, 3,408 as a 70/30. The frame moves the number; carousel polish does not.
- The team knows part of this: "football gives us some traction" (R92), "UGC clips lift views at low effort" (R93), "this type of content is really working" (R95). The legacy audience is wrong (a Pakistan-heavy Facebook page and an Instagram following "majorly from Latvia"), so growth is pursued with paid boosts and daily commenting on UAE pages rather than by changing the content (R98).
- Instagram is the priority channel; TikTok can out-view it on football; YouTube is skippable per piece; Facebook reached 86,000, "our highest ever" (R94).
- The strategy blueprint asked for 2 to 3 pieces a day per platform, an AI-avatar explainer as the main video, an 08:00 single-slide static, a Sunday round-up video, and a weekly metric review. In practice: 2.8 pieces a day on weekdays, avatar video and the single card gone by August, the round-up a Sunday carousel, and review by anecdote plus a three-month report due mid-September.
- Instagram Stories, polls and X-first breaking posts could not be measured and may not be happening.

## 12. Questions for the team

1. Is three pieces a day the intended ceiling, or a capacity limit you would raise with more hands?
2. Given reels reach a hundred times more people, should the agent prefer a 70/30 or short reel whenever footage is available, even for utility stories?
3. Which social accounts may supply clips, and how is permission recorded? The agent will not lift a clip without a licence or explicit permission.
4. Is The National deliberately unused, or just less convenient? Which non-UAE outlets are always fine?
5. Are there topics that are always off (politics, religion, crime involving named residents, neighbouring-state criticism, war)? The transcripts show the instinct but not a written list.
6. Should Stories and polls be part of the daily plan, as the strategy said?
7. Who signs off the daily proposal card, and by what time must it be answered so posts still land by 15:00?
8. Should the agent also draft the LinkedIn version for business stories and the X thread for breaking news?
9. How should the agent see the content group chat and the team's own tips, which produced two of the three picks on 18 June?

---

# Part 2. Instructions for the agent

This part is written to be run. Where it says "the sheet", write the same fields the team writes. Where it says "the publisher", use whatever publishing tool is configured; this document does not choose one.

## 2.1 Schedule and inputs

Run every day at 08:30 Dubai time (04:30 UTC), so the proposal is ready before 09:00. On UAE public holidays do not run; the previous run has already planned the day.

Assemble the **morning pack**:

1. **Tier-1 feed**: every article published by Khaleej Times and Gulf News since 09:00 yesterday, from their per-day sitemaps (`/sitemap/sitemap-daily-YYYY-MM-DD.xml` on both sites) or RSS, fetched as full text with the URL, publish time and section, not headline slugs (the backtest showed slugs hide figures and cannot separate a report from a feature). Add The National and WAM for government and regulatory stories, and Arabian Business, Emirates 24/7 and GCC Business News for business (two of the three picks on 18 June came from those).
2. **Tier-2 feed**: Lovin Dubai, Time Out Dubai, What's On, Visit Dubai, Platinum List, for Local Flavor only.
3. **Global feed** for Global Footprint candidates: BBC, Reuters, Al Jazeera, Sky News, Dawn, Economic Times, ESPN, Variety.
4. **Social scan**: trending topics and high-engagement posts on X for the UAE, Dubai and the diaspora; the last 24 hours of the peer Instagram pages (Lovin Dubai, Smashi, Curly Tales, Time Out, What's On). Output is a list of topics and clip candidates with engagement counts, never facts.
5. **Team inbox**: links posted in the content group chat since the last run, each treated as a candidate with the poster's note attached.
6. **Recent output**: the last three days of posts (topic, bucket, format, engagement).
7. **Calendar context**: weekday, UAE public holidays, school calendar, religious calendar, sports fixtures with UAE viewing times, the seasonal beat (summer heat, travel, back to school, Ramadan, National Day).
8. **Parked stories**: anything the last runs deferred with a target day.

## 2.2 Shortlist

For every item in the pack, apply the gates in this order. Record the first gate that fails as the rejection reason.

```
G1 news-not-opinion   reject opinion, features, sponsored/paid, PR pieces, corporate announcements
                      dressed as news, competitions plugging a brand
G2 source-strength    facts carried by Tier-1 or an official source (Tier-2 for lifestyle; a listed
                      global outlet for world news); a social post, second-tier site, repost, or an
                      unconfirmed number alone fails; a team-inbox link needs a source article
G3 freshness          published <= 48h ago, or a standing utility/explainer, or a scheduled event;
                      a running story needs a new development (a new official act, number, date
                      or outcome since our last post on it)
G4 brand-safety       no negative-UAE framing or criticism of authorities; no war or conflict
                      coverage while the regional conflict is active, except a facts-only service
                      card (flight changes, official alerts, fuel) in the official wording with no
                      cause analysis, and only on the human's override; politics only as a neutral
                      explainer; no neighbouring-state negativity; no contested religious
                      celebration; no election candidates' faces; no named-resident crime or court
                      cases about private families; sensitive social or religious subjects only
                      with attribution and obscured faces, else drop; tragedy only in plain
                      reporting style and never as the video; resident complaints about a policy
                      are allowed in the neutral multi-slide framing the peer pages use (what
                      changed, what residents say, what the authority says), never as grievance
G5 not-a-repeat       not covered in the last 3 days unless there is a new development or a new
                      format for a story that did well; a denial or correction of our own earlier
                      post is always surfaced as an action, never dropped
G6 material-exists    enough facts for the smallest viable format
```

On a weekday, apply the scoring bar below. On Thursday and Friday, when planning Saturday and Sunday, use the weekend bar instead: total at least 6 with P5 plus P6 at least 3, because evergreen, safe pieces score low on impact and buzz by design.

Score the survivors from 0 to 3 on each preference:

```
P1 resident-impact    money, rules, commute, family, safety, weather for UAE residents; scale
P2 buzz               trending on X/Instagram, "everywhere", argued about, viral clip exists
P3 diaspora           South Asian, Filipino, Arab expat relevance
P4 depth              substance, footage, several angles, explainer potential, "interesting"
P5 season             ties to the calendar beat or what the audience is doing this week
P6 saveability        guide, list, timetable, explainer people keep or send to a group
P7 brand-fit          AI, business, Hub71-type strategic interest, positive local news
```

A candidate needs a total of at least 8 to be proposed, and at least one of P1, P2 or P3 at 2 or more. Break ties by variety: prefer the story that adds a bucket or a category the last three days lack.

## 2.3 Assign format and bucket

Apply the table in Part 1 section 6. Then shape the day:

- Exactly one video slot. A disaster or breaking story with a licensed clip takes it as a 70/30 the same day (speed beats production, R17). Otherwise a produced video when a candidate has P4 = 3, enough material for a 45 to 90 second script and no time clock (it will not land until tomorrow). Otherwise leave the video slot empty and say so.
- About two carousel slots, at most three. Prefer one Daily Brief or Local Flavor piece and one Global Footprint piece so the day is not all one bucket, and one "local niche" community piece somewhere in the day.
- Weekend runs (Thursday and Friday): add Saturday and Sunday, one static and one video at most each, evergreen and safe, plus the Friday weekend guide and the Sunday wrap-up carousel.
- Service information that applies tomorrow is scheduled today, early.
- Carry forward yesterday's unposted rows before adding new ones.

Formats the agent owns end to end: single cards, carousels, and 70/30 reels when the clip is licensed (agency footage, official footage, or a clip whose owner has given permission that is recorded). Formats the agent hands to a human with a brief: the produced video (script, shot list, sources), the AI avatar video, and any 70/30 whose only footage is an unlicensed social clip.

## 2.4 The proposal card

Post one card to the human before 09:00. This is the only approval point. Format:

```
DAILY EDITORIAL — <weekday, date> — <holiday/season notes>

PROPOSED (3)
1. <headline in A47 words>
   bucket · format · slot time · source (Tier-1 link) · why: <one line using the team's tests>
   material: <facts available, footage available/licensed?> · risk: <none / note>
2. ...
3. ...

BACKUPS (up to 5)
- <story> · format · why it is second

REJECTED (top 6 by score, with the gate or reason)
- <story> · G2 source-strength: only on ProPakistani
- ...

PARKED FOR LATER
- <story> · target day · why

YESTERDAY: <what was posted, engagement so far>
Reply YES to run, or edit the numbers (e.g. "swap 2 for backup 1", "make 3 a reel").
```

If no answer arrives by 10:30, do not publish; post a reminder and hold. Never let the day pass silently.

## 2.5 Research and verify each approved piece

1. Fetch the source article. Extract who, what, when, where, numbers, quotes, and what happens next.
2. For government, visa, legal, labour or regulatory stories, confirm on a second Tier-1 or official source before writing. If the second source is missing, downgrade the story to a backup and tell the human in the log.
3. Keep every number, name and date exactly as the source has them. Report the actual scope of the news (a box-office record is about the market, not one film).
4. Do not reuse quotes given to another outlet. Paraphrase the fact instead. Word contested claims ("the company says", "according to the filing"), never assert them.
5. Record the credit line: "Source: <publication>".
6. For a 70/30, record the clip's origin, licence or permission, and the on-screen credit text. No licence, no clip.
7. Write the "why this matters" line for the last slide or the caption's second paragraph, and the time frame for any data.

## 2.6 Make the piece

**Carousel (5 to 7 slides, 4:5):**

- Cover (T1): a real, relevant photo of the actual subject and place (not generic skyline b-roll, not a sunny file photo for a fire); dark gradient over the lower third; logo top-left with its 1x clear space kept empty; white serif headline of at most nine words in sentence case; thin red rule; one-line sans subline that adds the second fact. Use the red kicker label only for genuinely breaking or time-critical items.
- Slides 2 to n-1: follow the 5-slide rhythm for explainers: a T2 photo slide ("What happened"), the curved-photo slide ("Who is affected" or "Why now"), the quote-glyph text slide ("What it means" or "What's next"). One idea per slide; serif sub-head of 2 to 6 words; at most 45 words of sans body; the logo visible on every slide (add a dark backing if the photo is pale).
- Last slide: the house end card, with the question that the caption also asks and the website link.
- Number list items when the cover promises a count, and make the count match. Listicles use T2 photo slides only, 8 to 10 slides.
- Use red, charcoal, white and cream only, and Fraunces/Inter only. Keep one case convention (sentence case) and one bullet style inside a carousel. No app-download end card on obituaries or tragedies; use a plain "Follow us" card.

**Single card:** the T1 cover plus the end card; the card must carry the complete fact with a headline.

**70/30 reel (9:16, 10 to 30 s), the T8 split-screen:** top 65% a dimmed still (the best frame of the clip, or a press photo of the subject) with the white logo mid-left and a white serif title-case headline of at most eight words in two to four lines; bottom 35% the clip playing undimmed; no red band. On-screen credit for the clip's owner in small sans in the lower frame; subtitles in one consistent case if anyone speaks; no broadcaster graphics or burned-in subtitles from the source; source resolution 1080p or better. For a controversy, the 70/30 carousel: clip slide, "swipe to see how the internet reacted", 4 to 5 tweets chosen by engagement and screened for hate speech, a "why it matters" slide.

**Produced video brief (handed to a human):** the story, the 45 to 90 second script with the hook first, the sources, the shot list, the caption, and the cover spec: T3 red band, full-width at 28 to 45% height, left-aligned title-case serif headline plus a serif subline, logo top-right.

**Caption (all formats), written with the script:** hook line (a question, a plain statement, or a flag emoji and statement) → two or three fact sentences → "Source: <publication>" → a question or call to action ("Read the full story, link in our bio.") → new line → eight hashtags: #UAE #Dubai, the bucket tag, two topical tags, two audience tags (#ExpatLife, #DubaiLife, #AbuDhabi), one story tag. Tag every company mentioned; plan the pinned comment.

**Cross-posts:** the same asset for Facebook and X with a 200 to 300 word caption for Facebook and a 280-character version for X; a LinkedIn document post for business stories; skip YouTube for match footage.

## 2.7 Review before publishing

Reject and rebuild if any of these fail:

1. Spelling on every slide and in the caption (read the cover twice); hashtags spelt correctly.
2. Every number on the cover appears in the caption, and both match the source; no hedge ("could", "expected") on the cover that the caption asserts, or the reverse.
3. Photo or clip is of the actual subject and place; if a file photo is used, it says "File photo"; no AI-generated image unless labelled "Illustration" and free of gibberish text; no stock watermark; no reused image from the last week.
4. No identifiable minors; faces obscured where the sensitivity rule applies; third-party frames carry a credit and no broadcaster scoreboard or burned-in subtitles.
5. Logo legible on every slide, and the Brand Book's logo rules hold: clear space of 1x on all four sides (1x = half the height of the "M" in "Media") with nothing inside it; at least 30 px for the horizontal lockup and 50 px for the vertical; two-tone red-and-charcoal only on white, monotone white or charcoal on every colour, photograph or pattern.
6. Nothing important inside the outer 8% of the frame; the reel band does not cut across faces or the subject.
7. Headline states a fact, not a pun on the bucket name; "reportedly" requires a named source in the caption; standing law is not framed as "new".
8. Source credit present; company tags present; bucket hashtag matches the bucket in the sheet.
9. The brand-safety gate re-run on the finished copy and on any tweets shown: nothing reads as criticism of authorities, nothing political, nothing celebratory about a contested occasion, no hate speech reproduced.
10. The piece does not repeat the last three days.
11. Slide count between 2 and 10; reel between 10 and 30 s for a 70/30; one case convention and one bullet style throughout.

## 2.8 Publish and log

1. Write the sheet row: day, date, time, bucket, format, duration, platforms, topic, story link (two links when one is a team note), assignee "agent", status "done", content file name, caption.
2. Publish through the configured publisher at the slot: utility and service pieces by 10:30; everything else between 13:00 and 17:00 Dubai time; weekend pieces at 12:00 to 14:00; nothing on Friday night. Stagger cross-posts by five to ten minutes.
3. Store the assets and the source notes in the day's folder with the row.
4. Post a one-line completion note to the human with the links.

## 2.9 Learn

- Every Sunday, report the week cumulatively (never a week on its own): posts by bucket and format, median and top reach, the three best and three worst pieces, and one sentence on why. Share it with the whole team, including bad results.
- Do not change the weighting on one week's data; three weeks is the minimum. Carry forward what worked as a preference for the next period (for example, "football reels: raise P2 weight while the tournament runs").
- Keep the parked-stories list with target days and clear it when a story ages out.
- Re-read this playbook against the transcripts every quarter; the team changes its rules by speaking, not by writing.

## 2.10 Hard limits

- Never publish without the day's YES.
- Never use a social post as the source of a fact.
- Never use a clip without a recorded licence or permission.
- Never lift more than one sentence from a source verbatim; never lift interview quotes.
- Never alter a number, name or date from the source.
- Never post criticism of UAE or Dubai authorities, party politics, war content while the regional conflict is active, or celebration of a contested religious occasion.
- Never reproduce hate speech, even inside a reaction collage.
- Never post more than four pieces in a day or more than two on a weekend day.
