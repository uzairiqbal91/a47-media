# Backtest: does the playbook reproduce what the editorial team decided?

Ticket: ENG-525. Run 2026-09-03 against the draft playbook at [docs/runbooks/daily-editorial-agent-playbook.md](../runbooks/daily-editorial-agent-playbook.md). Method and data in the [analysis](./2026-09-03-eng525-daily-editorial-analysis.md).

## 1. How the test was run

Five past mornings were chosen for having the clearest transcripts: Thursday 18 June, Wednesday 29 July, Friday 21 August, Thursday 27 August and Tuesday 1 September. For each, a fresh agent that had never seen the transcripts, the calendar sheet or the answer key was given exactly two things:

1. The playbook (Part 2 followed step by step).
2. A "morning pack" reconstructed for 08:45 Dubai time that day: every Khaleej Times and Gulf News article published since the previous morning (228 to 254 headlines, taken from the two papers' per-day sitemaps and cut off at 09:00), and the last three days of A47 posts. No social scan, no team chat, no other outlets, no web access.

The agent had to produce the proposal card from playbook section 2.4: three proposed pieces with bucket, format, slot, source and reasoning, two backups, six rejections with the failing gate, parked stories, and the weekend plan where the day called for one. Its picks were then compared with what the team decided in that morning's meeting and what was actually posted (including the next day where the meeting planned it).

Two limits of the replay. Historical X and Instagram trends cannot be reconstructed, so any team pick that came from a social clip or a colleague's tip was unreachable by design; those are counted separately below. The pack carried headline slugs, not article text, so the agent was often working from ten words where the team read the full piece.

## 2. Scorecard

"Hit" means the agent proposed or backed up the same story. "Unreachable" means the story never appeared in the Khaleej Times or Gulf News feed the agent was given. "Reachable miss" means the story was in the feed and the agent chose differently.

| Morning | Team's pieces (meeting pick or post) | Hits | Unreachable | Reachable misses |
|---|---|---|---|---|
| Thu 18 Jun | Children left in hot cars (card) · Dubai Municipality "Meet Saeed" AI service (video) · Musk Starship 40-minute flight (reel) · Hub71 startups raise $2.7bn (carousel) · UAE sets 15 as social media age (evening card) | 1: hot cars | 4: Saeed came from a GCC Business News link on WhatsApp; Starship from a viral interview; Hub71 from an older KT piece outside the window; the social-media age broke during the day | 0 |
| Wed 29 Jul | Metro Blue Line tunnel video (meeting pick) · FIFA $20bn stake sale, 70/30 carousel with tweets · Canadian politician reads an AI prompt (X clip reel) · women in Dubai wellness (planned series) · Uganda Ebola-free (evening card) | 1: Blue Line | 2: the politician clip from X; the founders series | 2: FIFA stake was in the feed and the agent took Zidane and the IFAB ruling as its football backup instead; Ebola scored below the bar |
| Fri 21 Aug | Toyota Building demolition video, assigned to Shahmeer (meeting pick) · Robot Olympics fall (X clip reel) · Ronaldo's UAE matches (Instagram-sourced carousel) · Sunday: Motor City paid-parking petition (multi-slide, safe framing) | 1: Toyota, same format and same maker | 2: both Friday reels came from social clips | 1: the parking petition was in the feed; the agent held it as one-sided, the team ran it Sunday in the peer page's neutral framing |
| Thu 27 Aug (planning Fri too) | Holiday free parking and transport (carousel, 10:32) · Nepal floods 70/30 · Makkah Clock Tower lightning (Facebook reel) · Fri: Kuwait's largest drug bust (video) · Fri: US visa appointments paused (carousel) · Fri: no homework for KG to Grade 2 (carousel) · Sun: weekly wrap-up | 4: parking, Nepal 70/30 (exact, including format), US visa (backup), homework (proposed as the schools explainer); the Sunday wrap-up was also planned | 1: the Makkah clip from Facebook | 1: the Kuwait drug bust was in the feed and scored below other candidates |
| Tue 1 Sep | Messi retires (carousel) · Algeria wildfires 70/30 · Starlink in the UAE (carousel) | 2: Messi (proposed as a produced video rather than a carousel), Starlink (backup) | 1: Algeria came from Al Jazeera, not in the feed | 0 |
| **Total** | **22 decisions** | **9** | **10** | **4** |

Read the other way round: of the 12 team decisions the agent could see in its feed, it matched 9. Every one of the 10 misses it could not see came from a social clip, a colleague's link, a planned series, or an outlet outside the two papers.

The agent also rejected in the team's way without being told. On 27 August it did not surface the sponsored Huawei article the team called "a paid article", and it would have failed the ProPakistani-only payout story on the source gate, which is exactly why the team dropped it. On 18 June it parked the non-time-bound stories for the weekend as the team did with Cursor. On 21 August it applied the freshness, second-source and minors rules to the GCSE and Parkin stories the team also left alone.

Two things the agent did that the team did not:

- On 21 August it flagged that Gulf News had published Roberto Carlos's denial of converting to Islam 35 minutes before the team posted the "reportedly converts" carousel, and asked for a correction. The team's post stands uncorrected. The review step in the playbook exists for this.
- On every morning it wrote out why each rejected story failed, which the meeting never records. That log is the part of the card the team should read first when checking the agent's judgement.

## 3. Where the agent and the team differ

- **Format.** The agent leaned to the produced video for the day's biggest story (Messi, the peace deal, Toyota) because the playbook made the video "the hard slot". The team made Messi a quick carousel and used the 70/30 for disasters. The playbook now says a disaster with a clip takes the video slot as a 70/30 the same day and a produced video only when there is no time clock.
- **Conflict.** Every run had to decide what to do with the US and Iran story (a peace deal on 18 June, flight cancellations on 29 July, a drone over UAE waters on 1 September). The transcripts show the team avoiding it in July and August ("I don't want to do anything war related"). The agents inferred that rule from the last three days of posts and rejected the stories with an override offer. The playbook now states the rule and the one exception: a facts-only service card in the official wording, on the human's say-so.
- **Resident complaints.** The agent held the Motor City parking petition as one-sided; the team ran it with the neutral framing of a peer page. The playbook now allows that framing explicitly.
- **Weekend bar.** The weekday score bar (8 points with impact, buzz or diaspora at 2 or more) fails the safe, evergreen pieces the weekend wants, so the 18 June agent assembled a Saturday plan from stories the rubric said were not proposable. The playbook now has a separate weekend bar.
- **Running stories.** "Not a repeat" needed a definition of "new development"; it now has one (a new official act, number, date or outcome since our last post).

## 4. What the backtest says about the inputs

The feed of the two papers finds the utility, rules and disaster stories, which is most of Daily Brief and much of Global Footprint. It cannot find:

- clips that make the 70/30 reels (Robot Olympics, Makkah lightning, the Canadian politician), which come from X, Instagram and Facebook;
- stories the team hears first from each other (Meet Saeed via a WhatsApp link, the container-delay idea from a colleague's own move);
- world stories the two papers do not carry that morning (the Algeria fire, on Al Jazeera);
- planned series (women founders).

Part 2 of the playbook now lists a social scan, a team inbox, a global feed and the business outlets as required inputs, and asks the team how the agent should see the content group chat. Without those, the agent will reproduce roughly half of the team's day; with them, the misses above are within reach.

## 5. Playbook changes made because of the backtest

1. Inputs: article text and URLs instead of headline slugs; a global feed (BBC, Reuters, Al Jazeera, Sky News, Dawn, Economic Times, ESPN, Variety); Arabian Business, Emirates 24/7 and GCC Business News; a team inbox for chat links.
2. Gate G4: an explicit conflict rule with the service-card exception; resident complaints allowed in neutral multi-slide framing; court cases about private families excluded.
3. Gate G5: "new development" defined; a denial or correction of our own post is always surfaced as an action.
4. Scoring: a separate weekend bar.
5. Format: a disaster with a licensed clip takes the video slot as a 70/30 the same day.

## 6. The five proposal cards

The full cards, each with the twelve highest-scoring candidates and their gate results, are in [the appendix](./2026-09-03-eng525-daily-editorial-backtest-cards.md). The proposed pieces were:

| Morning | Proposed 1 | Proposed 2 | Proposed 3 |
|---|---|---|---|
| 18 Jun | Peace deal signed: what Hormuz reopening means for you (video) | Police warn: never leave children in cars this summer (carousel) | Apple says iPhone price rises are now unavoidable (carousel plus LinkedIn) |
| 29 Jul | First look: Dubai Metro's Blue Line Dragon Mart station (70/30 on RTA footage) | Dubai rents ease 6.2% as home prices hold (carousel plus LinkedIn) | Wildfires: what UAE travellers to Europe should know (carousel) |
| 21 Aug | Dubai's Toyota Building will come down in 2027 (produced video, brief to Shahmeer) | What the new school year costs UAE parents (carousel) | Driverless taxis are now on Uber in Dubai (carousel plus LinkedIn) |
| 27 Aug | Free public parking in Dubai for the holiday (card, 10:30) | UAE schools 2026-27: what changed for your child (carousel) | Nepal floods: 157 dead, 403 missing (70/30) |
| 1 Sep | Lionel Messi retires from Argentina (produced video) | Back to school: five things that changed this year (carousel) | What changes in the UAE from 1 September (carousel, 10:30) |
