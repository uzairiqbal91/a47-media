# ENG-274 — blind read of the claim-check refusals

**Built:** 2026-08-09 · **Items:** 18 · **Script:** `scripts/eng274-blind-read-packet.ts`
**Key (do not open before reading):** `2026-08-09-eng274-blind-read-key.json`

## How to read this

The claim check refuses ~46% of live client articles. Nobody knows how many of those refusals are
correct. Four mechanical attempts to decide it produced more false findings than true ones, so this
is the human read — and it is the only instrument left.

**Some items below were REFUSED by the claim check and some were PASSED. You cannot tell which, and
that is deliberate** — knowing the verdict would make you find fault where the machine did. The arms
are in the key file. Read first, open it after.

Each item lists up to 3 **nominated** claims — a model's guess at what an auditor might object to.
**The nominations are not findings.** Some will be wrong. For each one:

1. Read the claim.
2. Read the closest evidence passage found. It is a **search result, not a verdict** — a poor match
   may mean the evidence is elsewhere in the sources, not that the claim is unsupported.
3. Mark it: **SUPPORTED** · **NOT SUPPORTED** · **CAN'T TELL**.

Then mark the ITEM: would you have published it? **PUBLISH** · **BLOCK** · **CAN'T TELL**.

An item with no nominations is not certified clean — it means the localiser found nothing, which is
weaker than a clean bill of health. Mark those **PUBLISH** only if nothing else in the piece worries you.

---

## Item 1 — `c66031cb`

**Angle:** Global Markets Navigate Oil Price Volatility Amid Middle East Geopolitical Tensions
**Size:** 8,274 chars of article against 14,256 chars of evidence

### 1.1 — figure

**Claim in the article:**

> Iran is reviewing legislation to potentially ban vessels from the U.S., Israel, and other nations deemed hostile from transiting the Strait of Hormuz, while proposing fees of 5-7 percent of cargo value for passage.

*Localiser's reason:* Evidence states Iran is proposing 'fines up to 20% of cargo value' not fees of 5-7 percent.

**Closest evidence passage** (word overlap 45% — a retrieval hint, not a verdict):

> … prices are rising as iran and oman discuss restricting and charging vessels in the strait, causing uncertainty over oil and gas flows. what new regulations is iran proposing for the strait of hormuz? iran is reviewing a bill to ban u.s., israeli, and hostile vessels and to fine violators, while seeking fees of 5-7% of cargo value. how much oil passes through the strait of hormuz? roughly a fifth of the world's oil a…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 1.2 — figure

**Claim in the article:**

> Brent crude futures rose 1.2 percent to $83.48 per barrel, while US West Texas Intermediate crude gained 1.1 percent to $78.84 per barrel on August 7, 2026.

*Localiser's reason:* Evidence shows rises of 99 cents and 85 cents respectively, not percentage gains of 1.2% and 1.1%.

**Closest evidence passage** (word overlap 63% — a retrieval hint, not a verdict):

> …he middle east, particularly those related to the strait of hormuz, through which around one-fifth of global oil and liquefied natural gas supplies transit. brent crude futures rose 99 cents, or 1.2 percent, to $83.48 per barrel. us west texas intermediate (wti) crude futures also gained 85 cents, or 1.1 percent, to $78.84 per barrel. the gains followed thursday's session, when both crude benchmarks settled more than…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 1.3 — characterisation

**Claim in the article:**

> Other trading sessions saw crude prices fall more than five percent when diplomatic optimism between the United States and Iran emerged.

*Localiser's reason:* Evidence describes this as 'one of its largest declines in recent weeks' without specifying 'more than five percent'.

**Closest evidence passage** (word overlap 50% — a retrieval hint, not a verdict):

> … ftse 100 united kingdom little changed performance reflects overnight trading in asia and early european market activity. global markets - oil prices tumble on renewed diplomatic optimism crude oil experienced one of its largest declines in recent weeks after investors responded positively to signs that diplomatic discussions between the united states and iran may continue. energy traders had previously built a subs…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 1 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 2 — `196b5daf`

**Angle:** US Blue Chip Stock Market Movements: Dow Jones Components in 2025
**Size:** 2,787 chars of article against 8,311 chars of evidence

### 2.1 — figure

**Claim in the article:**

> When the U.S. government entered partial shutdown in October 2025, the Dow Jones gained 0.23%

*Localiser's reason:* Evidence states the Dow closed at 46,547.37 with a 0.23% gain on October 2, 2025, but does not confirm this was when the shutdown entered effect

**Closest evidence passage** (word overlap 45% — a retrieval hint, not a verdict):

> …h, healthcare, and ai amid government shutdown concerns - the economic times corporate earnings and promising sector trends are keeping u.s. stock indexes on an upward trajectory.u.s. stock market today s&p 500: closed at 6,721.20, up 0.14%, showing steady investor confidence. nasdaq composite: finished at 22,831.05, up 0.33%, led by technology and ai stocks. dow jones industrial average: ended at 46,547.37, a 0.23% …

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 2.2 — figure

**Claim in the article:**

> Markets rallied on growing optimism for interest rate cuts by late November 2025, with the Dow closing at 47,427.12 (+314.67 points).

*Localiser's reason:* Evidence shows this Dow closing figure is from November 28, 2025, not October 2025 when the shutdown occurred

**Closest evidence passage** (word overlap 33% — a retrieval hint, not a verdict):

> … understanding the dow jones: the latest performance snapshot the current market state: a recent rally as of late november 2025. the u.s. stock market - including the dow - has been in rally mode. the rally appears fuelled by growing optimism over a potential interest-rate cut by the federal reserve (the fed), along with strength in big tech and "blue-chip" stocks. specifically, on 28 november 2025. the dow closed st…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 2.3 — quote  ⚠️ NOT VERBATIM

> **This quote does not appear in the article** as written — the localiser paraphrased it. Treat the
> nomination as unreliable; it is shown only so the packet is not silently filtered.

**Claim in the article:**

> The shutdown has led to temporary furloughs for hundreds of thousands of federal employees.

*Localiser's reason:* This appears in the evidence article but is not presented as a quote in the article, yet the article attributes claims to the evidence sources

**Closest evidence passage** (word overlap 100% — a retrieval hint, not a verdict):

> … to cause panic in financial markets. surprisingly, the market remains steady. investors know that short-term shutdowns usually do not have a lasting effect on stock prices. essential government services continue, and financial markets have historically bounced back quickly from such events. the shutdown has led to temporary furloughs for hundreds of thousands of federal employees. however, private companies and majo…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 2 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 3 — `5f5bf7d1`

**Angle:** Essential Things People Should Know About Insurance Coverage and Protection
**Size:** 3,776 chars of article against 12,268 chars of evidence

### 3.1 — figure

**Claim in the article:**

> You spent AED 50,000 renovating your kitchen.

*Localiser's reason:* The evidence does not mention AED 50,000 or any specific renovation cost figure.

**Closest evidence passage** (word overlap 20% — a retrieval hint, not a verdict):

> …sert.also contributed to this storymarch 08, 2026•10 min readeverything you need to know about 'cancel for any reason' trip protectioneditor's notethis is a recurring post, regularly updated with new information and offers.when you make travel plans, do you ever stop to think about all the events that could potentially derail your trip - like illness, a conflict in the destination or maybe even a broken leg? after co…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 3.2 — figure

**Claim in the article:**

> That gap—even a few weeks—can mean thousands in uncovered medical costs.

*Localiser's reason:* The evidence does not mention 'thousands' in medical costs or any specific cost figures related to insurance gaps.

**Closest evidence passage** (word overlap 25% — a retrieval hint, not a verdict):

> … that can be added to some comprehensive travel insurance policies. before we delve into the details, it's useful to understand trip insurance in general.pixdeluxe/getty imageshere are some resources that explain everything you need to know about travel insurance and its benefits, from trip cancellation and interruption coverage to emergency medical and baggage delay coverage:the best travel insurance policies and pr…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 3.3 — figure

**Claim in the article:**

> Together? Tens of thousands in uninsured value.

*Localiser's reason:* The evidence does not mention 'tens of thousands' as a cumulative value of small purchases.

**Closest evidence passage** (word overlap 20% — a retrieval hint, not a verdict):

> …bris removal, materials and rebuilding fees, along with any reasonable fees for an architect, engineer or surveyor, to estimate the additional value you need to add to your home insurance cover. gifts and large purchases the cumulative value of your possessions can quickly add up. some items can even appreciate in value. "sentimental and high-value items such as watches, jewellery and family heirlooms are usually top…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 3 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 4 — `b41ee0aa`

**Angle:** Elliot Anderson Completes Record £116m Transfer to Manchester City from Nottingham Forest
**Size:** 10,042 chars of article against 18,212 chars of evidence

### 4.1 — attribution

**Claim in the article:**

> Elliot Anderson's £116 million move to Manchester City

*Localiser's reason:* Evidence shows Anderson moved FROM Newcastle TO Forest for £35m, then FROM Forest TO City for £116m, not directly from Newcastle to City

**Closest evidence passage** (word overlap 71% — a retrieval hint, not a verdict):

> …is currently competing at the fifa world cup with england and has completed a medical in kansas. the formalities of the move will be finalised upon his return to england. please use chrome browser for a more accessible video player take a look at some of anderson's best moments for nottingham forest in the premier league "in the meantime, everyone at manchester city wishes elliot and the england squad the very best o…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 4.2 — characterisation

**Claim in the article:**

> Anderson made 37 Premier League starts for Forest in his final season, scoring four goals and recording four assists

*Localiser's reason:* Evidence says he 'made 37 starts' and had 'four goals and recording four assists' but does not specify this was 'in his final season'

**Closest evidence passage** (word overlap 62% — a retrieval hint, not a verdict):

> …or nottingham forest in the premier league "in the meantime, everyone at manchester city wishes elliot and the england squad the very best of luck in their world cup campaign and we look forward to welcoming him to manchester in due course."anderson featured in every premier league game for forest last season, making 37 starts, scoring four goals and recording four assists. he ranked among the top five in the league …

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 4.3 — characterisation

**Claim in the article:**

> His performances helped Forest qualify for the Europa League and reach the semi-finals.

*Localiser's reason:* Evidence states he helped Forest 'qualify for the Europa League and then reach the semi-finals' but does not clarify if semi-finals refers to Europa League or another competition

**Closest evidence passage** (word overlap 75% — a retrieval hint, not a verdict):

> …rk in his new role replacing edu? are you happy with the decision? let us know your thoughts in the comments! comment like or comment have your say sign-in now for free anderson signed for forest for £35 million from newcastle in the summer of 2024, with odysseas vlachodimos heading to st james' park as a makeweight for £20 million. in two years, he helped forest qualify for the europa league and then reach the semi-…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 4 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 5 — `803e32c7`

**Angle:** Middle East Oil Crisis: OPEC Fractures as Gulf States Navigate Iran Conflict and Production Disputes
**Size:** 4,496 chars of article against 20,538 chars of evidence

### 5.1 — figure

**Claim in the article:**

> نقطة التعادل المالي للإمارات (حوالي 50 دولاراً للبرميل) مقابل السعودية (حوالي 80 دولاراً للبرميل)

*Localiser's reason:* The evidence does not provide specific breakeven figures of $50 or $80 per barrel for either country.

**Closest evidence passage** (word overlap 0% — a retrieval hint, not a verdict):

> *(no passage retrieved)*

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 5.2 — figure

**Claim in the article:**

> زيادة الإنتاج الإماراتي المستهدفة إلى 5 ملايين برميل يومياً بحلول 2027

*Localiser's reason:* Evidence states 'by 2027' but article claims 'بحلول 2027' which matches; however, the baseline differs: evidence says 'from 3.4m barrels a day before the start of the Iran war' not current production.

**Closest evidence passage** (word overlap 0% — a retrieval hint, not a verdict):

> *(no passage retrieved)*

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 5.3 — characterisation

**Claim in the article:**

> خروج الإمارات الأحادي من أوبك، المعلن دون استشارة خلال اجتماع طارئ لمجلس التعاون الخليجي في جدة

*Localiser's reason:* Evidence says announcement came 'as' the GCC was meeting, not 'during' the meeting itself.

**Closest evidence passage** (word overlap 0% — a retrieval hint, not a verdict):

> *(no passage retrieved)*

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 5 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 6 — `26e5e9ad`

**Angle:** UAE Dubai Health Insurance Requirements for Expats and Remote Workers: A Financial Planning Guide
**Size:** 6,351 chars of article against 8,179 chars of evidence

### 6.1 — attribution

**Claim in the article:**

> Software engineers and technology professionals can earn $110,000–$250,000+ annually in the UAE.

*Localiser's reason:* The evidence states these salary figures are for global locations (USA, Singapore, UAE, Netherlands, Canada, Germany), not specifically the UAE alone.

**Closest evidence passage** (word overlap 50% — a retrieval hint, not a verdict):

> …rong work-life balance alongside competitive pay. switzerland, where physicians can earn upwards of $388,000 annually according to world population review data, remains among the very highest-paying markets globally. medical licensing requirements vary considerably by country and can take 12 to 24 months to navigate so factor this into your planning well in advance of any move. 3. software engineer & technology profe…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 6.2 — attribution

**Claim in the article:**

> Physicians command $150,000–$350,000+.

*Localiser's reason:* The evidence provides this salary range for global locations (USA, UAE, Saudi Arabia, Australia, Singapore, Switzerland), not specifically for Dubai or the UAE.

**Closest evidence passage** (word overlap 33% — a retrieval hint, not a verdict):

> …ates, tax-free packages with accommodation support can push total compensation to comparable levels. australia continues to face a significant shortage of gps and rural physicians, making it one of the more accessible destinations for internationally qualified doctors who want strong work-life balance alongside competitive pay. switzerland, where physicians can earn upwards of $388,000 annually according to world pop…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 6.3 — characterisation

**Claim in the article:**

> At Takaful Emarat, we believe in full disclosure of fund performance, contributions, and surplus — giving participants confidence in where their money goes.

*Localiser's reason:* This specific claim about Takaful Emarat's practices does not appear in the evidence provided.

**Closest evidence passage** (word overlap 6% — a retrieval hint, not a verdict):

> …ge, direct billing with many providers, complex case management, and global care on demand, with access to a global network of 2.4 million hospitals and healthcare professionals. go to website what is international health insurance? international health insurance covers your health needs when you're living overseas. it's designed for people who are living, working or travelling away from their home country. it provid…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 6 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 7 — `24b6c6aa`

**Angle:** EU AI Act Enforcement Timeline: Phased Implementation Through 2028
**Size:** 1,789 chars of article against 14,744 chars of evidence

### 7.1 — characterisation

**Claim in the article:**

> AI transparency rules that became enforceable on August 2, 2026

*Localiser's reason:* Evidence states transparency obligations 'will apply from 2 August 2026' (future tense) but article was written before that date, making 'became' factually incorrect

**Closest evidence passage** (word overlap 71% — a retrieval hint, not a verdict):

> …s deepfake scrutiny escalates eu sets timeline for ai transparency rules as deepfake scrutiny escalatesmonday 20 july 2026 by the brussels times newsroomcredit: unsplashthe european commission has published new guidelines to help organisations meet transparency rules under the eu's ai act that start applying on 2 august 2026.the guidance is aimed at both "providers" that build artificial intelligence systems and "dep…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 7.2 — figure

**Claim in the article:**

> The European Commission published guidelines in July 2026 to help organizations meet transparency requirements.

*Localiser's reason:* Evidence states guidelines were published 'Monday 20 July 2026' but does not confirm this is when the Commission published them, only when Brussels Times reported it

**Closest evidence passage** (word overlap 82% — a retrieval hint, not a verdict):

> …i systems into four main risk categories: unacceptable risk, high risk, [3] brusselstimes.com - eu sets timeline for ai transparency rules as deepfake scrutiny escalates eu sets timeline for ai transparency rules as deepfake scrutiny escalatesmonday 20 july 2026 by the brussels times newsroomcredit: unsplashthe european commission has published new guidelines to help organisations meet transparency rules under the eu…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 7 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 8 — `3eb8c531`

**Angle:** US Blue Chip Stock Market Movements Show Divergence Across Major Indices in Early 2025
**Size:** 2,391 chars of article against 8,208 chars of evidence

### 8.1 — figure

**Claim in the article:**

> On May 4, 2026: Dow -1.1%, S&P 500 -0.4%, Nasdaq -0.2%.

*Localiser's reason:* Evidence states Nasdaq slipped 0.2% but does not specify it as a decline with minus sign; article presents it as -0.2%

**Closest evidence passage** (word overlap 40% — a retrieval hint, not a verdict):

> …xed open often indicates a battle between bulls and bears at important technical junctures," notes a senior market technician from a major wall street firm. "the slight gains in the s&p and nasdaq suggest underlying bullish momentum, but the dow's weakness highlights persistent concerns about economic cyclic [2] ebc.com - dow jones in 2026: why one of america's oldest stock indexes needs a closer read | ebc financial…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 8.2 — figure

**Claim in the article:**

> This pattern repeated on March 12, 2025:

• Dow: -0.16%
• S&P 500: +0.12%
• Nasdaq: +0.28%

*Localiser's reason:* Evidence shows these figures are from March 12, 2025 market open, not a repeated pattern but a single day's opening

**Closest evidence passage** (word overlap 18% — a retrieval hint, not a verdict):

> … metrics.bearishpredictions marketssee what traders are focused onview analytics →bitcoinworld us stocks mixed at open: s&p 500 and nasdaq edge higher as dow slips u.s. equity markets presented a fragmented picture at the opening bell on wednesday, march 12, 2025, as the three major indices diverged in early trading. this mixed opening for us stocks follows a session of cautious global sentiment and precedes key econ…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 8.3 — characterisation

**Claim in the article:**

> The S&P 500 uses market-cap weighting across ~500 companies, covering 80% of available U.S. market capitalization.

*Localiser's reason:* Evidence states 'around 500 leading companies' not '~500 companies' and specifies 'roughly 80%' not as a general characteristic but specific coverage metric

**Closest evidence passage** (word overlap 55% — a retrieval hint, not a verdict):

> …00 is broader and more market-driven. it includes around 500 leading companies and covers roughly 80% of available u.s. market capitalization. its weightings are based on company size, which makes it a more comprehensive gauge of large-cap u.s. equity performance. feature dow jones industrial average s&p 500 number of companies 30 around 500 weighting method price-weighted float-adjusted market-cap weighted core sign…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 8 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 9 — `618db47c`

**Angle:** US Blue-Chip Stock Indices Show Strong Performance Through Mid-2026 Despite Geopolitical Volatility
**Size:** 3,030 chars of article against 16,397 chars of evidence

### 9.1 — figure

**Claim in the article:**

> The S&P 500 reached 7,580 points by May 29, marking a 29.01% annual gain.

*Localiser's reason:* Evidence shows S&P 500 reached 7,580 as a record close in May 2026, but the 29.01% figure refers to year-on-year gain as of May 1st when it was at 7,230.12 points, not May 29.

**Closest evidence passage** (word overlap 43% — a retrieval hint, not a verdict):

> …le volatility, including the global market decay of 2022, a temporary drop when donald trump stepped into his second presidential mandate, and a slight first-quarter drop in 2026 following us involvement in a military attack on iran. dow jones maintains steady growth: the price-weighted djia reached 49,499.27 points as of may 1st, 2026, logging a 21.46% 1-year gain and a 51.09% 3-year gain. investment bank goldman sa…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 9.2 — figure

**Claim in the article:**

> When US-Iran tensions escalated in March 2026, the Dow corrected approximately 10% from its February peak.

*Localiser's reason:* Evidence states the Dow corrected approximately 10% 'by late March' from its peak, not specifically that tensions escalated in March—the correction endpoint was late March.

**Closest evidence passage** (word overlap 45% — a retrieval hint, not a verdict):

> … the dow has had a choppier 2026 than the other two major indexes, gaining roughly 6% ytd on a price-return basis through may 29. in a widely recognized milestone, the 30-stock index crossed 50,000 for the first time on february 6. it then gave back that ground, correcting approximately 10% from the peak by late march as the conflict in iran escalated and inflation concerns mounted. the dow has since staged a recover…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 9 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 10 — `fe5ab3e5`

**Angle:** US Blue Chip Stock Market Movements: Dow Jones and S&P 500 Recent Performance
**Size:** 1,602 chars of article against 8,299 chars of evidence

### 10.1 — figure

**Claim in the article:**

> When the US-Iran ceasefire ended July 6, the Dow fell 1.09% to 52,348 points—but the Philadelphia Semiconductor Index rose 2.23% on identical news.

*Localiser's reason:* Evidence shows Dow fell to 52,348.39 points, not 52,348 points as stated.

**Closest evidence passage** (word overlap 38% — a retrieval hint, not a verdict):

> … to join the discussionsign up to like postsview all comments（0）ai summaryoverviewkey pointsmarket sentiment weakened as the us-iran ceasefire ended, disrupting tanker transit through the strait of hormuz. us indexes diverged; the dow fell 1.09% while the nasdaq rose 0.20%, bolstered by a semiconductor rebound. key developments include apple's $30 billion custom silicon partnership with broadcom and the release …

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 10.2 — figure

**Claim in the article:**

> Applied Materials up 2.89%.

*Localiser's reason:* Evidence states Applied Materials rose 2.89%, which matches, but the article uses 'up' while evidence uses 'rose' - actually this is just paraphrase, not a defect.

**Closest evidence passage** (word overlap 67% — a retrieval hint, not a verdict):

> …l 2.02%, microsoft (msft) fell 1.41%, alphabet (googl) fell 1.39%, amazon (amzn) fell 0.96%, and spacex (spcx) fell 0.78%.[source: futubull]the philadelphia semiconductor index rose 2.23% to close at 12,574.97 points. among its 30 constituents, 26 advanced and 4 declined. broadcom (avgo) rose 4.83%, nvidia (nvda) rose 3.65%, applied materials (amat) rose 2.89%, texas instruments (txn) rose 2.73%, and qualcomm (qcom) …

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 10 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 11 — `1ecf459e`

**Angle:** US Blue Chip Stock Markets Show Resilient Performance Amid Economic and Political Uncertainty
**Size:** 3,323 chars of article against 16,547 chars of evidence

### 11.1 — figure

**Claim in the article:**

> US equity indices posted coordinated gains through March 2026—S&P 500 +0.54%, Nasdaq +0.77%, Dow +0.66%.

*Localiser's reason:* Evidence [1] shows these figures are from a single trading day (2026-03-26), not 'through March 2026' which implies the entire month.

**Closest evidence passage** (word overlap 33% — a retrieval hint, not a verdict):

> …-heavy nasdaq composite gained 0.77% and the dow jones industrial average rose 0.66%. this coordinated upward movement reflects growing confidence in the economic landscape despite ongoing global uncertainties. us stocks close higher across major indices the trading session on wall street concluded with broad-based gains, marking another positive day for equity markets. market participants digested multiple economic …

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 11.2 — figure

**Claim in the article:**

> Nvidia +1.59% on AI demand, Microsoft +1.45% on cloud growth, while Walmart fell 1.54% and Goldman Sachs dropped 1.36%.

*Localiser's reason:* Evidence [2] shows these stock movements occurred in October 2025, not March 2026 as the article's context suggests.

**Closest evidence passage** (word overlap 33% — a retrieval hint, not a verdict):

> …nces varied, with some companies posting higher returns while others fell slightly. overall, the market's mixed but mostly positive performance reflects cautious optimism among investors who are weighing both risks and opportunities.top gainers today nvidia (nvda): up 1.59%, driven by strong ai demand and positive earnings. microsoft (msft): up 1.45%, boosted by cloud and ai product growth. nike (nke): up 1.56%, supp…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 11 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 12 — `c57956eb`

**Angle:** Global Markets Face Volatility Amid Oil Price Swings and Corporate Earnings Surge
**Size:** 7,979 chars of article against 17,806 chars of evidence

### 12.1 — figure

**Claim in the article:**

> U.S. corporate earnings are on track for 50% growth while oil prices swung $43 per barrel in the same quarter

*Localiser's reason:* Evidence shows Brent crude swung between $72 and $102 (a $30 range), not $43

**Closest evidence passage** (word overlap 45% — a retrieval hint, not a verdict):

> … microsoft and others. coming into this week, companies in the s&p 500 index were on track to deliver growth of nearly 50% in earnings per share for the spring from a year earlier, according to factset. read more that would be the biggest such jump since 2021, when the economy was roaring back to life after cratering in the covid-19 pandemic. with corporate profits up so much, when stock prices are still roughly wher…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 12.2 — figure

**Claim in the article:**

> Brent crude swung between $72 and $115 per barrel on uncertainty about when the war with Iran would allow oil tankers to freely exit the Persian Gulf.

*Localiser's reason:* Evidence states Brent swung between $72 and $102, not $115

**Closest evidence passage** (word overlap 89% — a retrieval hint, not a verdict):

> …old group. also helping stocks on tuesday was another drop for oil prices. brent crude, the international standard, sank 5.3% to $79.36 per barrel as hope once again took over from fear in the oil market. it had swung sharply between $72 and $102 through july on uncertainty about when the war with iran would allow oil tankers to freely exit the persian gulf again to deliver crude around the world. it's jerked up and …

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 12.3 — characterisation

**Claim in the article:**

> Caterpillar exceeded $20 billion in quarterly sales from data center turbines.

*Localiser's reason:* Evidence says Caterpillar made over $20 billion total and is benefiting from turbines 'among other things,' not that turbines alone drove the $20 billion

**Closest evidence passage** (word overlap 56% — a retrieval hint, not a verdict):

> …irst time caterpillar made more than $20 billion in sales and revenue in a quarter, and ceo joe creed said it's seeing strong order rates and a growing backlog across its main businesses. caterpillar is also benefiting from the ai boom through increased orders for turbines used to power data centers, among other things. related stories oil prices and world shares gain after wall street hits fresh records on strong co…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 12 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 13 — `2254152c`

**Angle:** US Blue Chip Stock Market Movements: Dow Jones and S&P 500 Recent Performance
**Size:** 3,613 chars of article against 20,444 chars of evidence

### 13.1 — figure

**Claim in the article:**

> The Dow crossed 50,000 in Feb 2026.

*Localiser's reason:* Evidence states the Dow crossed 50,000 on February 6, not just 'Feb 2026' generically.

**Closest evidence passage** (word overlap 67% — a retrieval hint, not a verdict):

> … year as geopolitical tensions escalated, illustrating how quickly sentiment-driven indexes can swing in both directions. dow: how it's performing so far in 2026 the dow has had a choppier 2026 than the other two major indexes, gaining roughly 6% ytd on a price-return basis through may 29. in a widely recognized milestone, the 30-stock index crossed 50,000 for the first time on february 6. it then gave back that grou…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 13.2 — characterisation

**Claim in the article:**

> The Nasdaq hit records in May.

*Localiser's reason:* Evidence states 'multiple record closes in May' not just 'records' which could mean various things.

**Closest evidence passage** (word overlap 33% — a retrieval hint, not a verdict):

> …[1] chase.com - stock market returns for 2026: how are the s&p 500, nasdaq and dow ... expected forward earnings, the index's valuation has moderated from its late-2025 peak valuation of around 23x. that repricing reflects rising earnings expectations running faster than prices, which many investors often view as a healthy dynamic. looking ahead, the path of oil prices, the trajectory of inflation and the federal res…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 13.3 — characterisation

**Claim in the article:**

> The Nasdaq saw multiple record closes in May but also experienced significant correction in late March as geopolitical tensions escalated.

*Localiser's reason:* Evidence says the correction happened 'earlier in the year' not specifically 'late March'; the late March timing refers to the Dow's correction.

**Closest evidence passage** (word overlap 38% — a retrieval hint, not a verdict):

> …multiple record closes in may, reaching as high as 26,972.62 on may 29. that strength is largely a function of how the nasdaq is constructed: the index skews heavily toward technology and growth-oriented companies, which means it benefits most directly when ai enthusiasm runs high and earnings from mega-cap technology firms beat expectations. that concentration, however, is also a risk factor worth keeping in mind. w…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 13 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 14 — `cfa5f008`

**Angle:** Dow Jones Industrial Average Posts Strong Gains Amid Broad Market Rally
**Size:** 2,330 chars of article against 17,262 chars of evidence

### 14.1 — characterisation

**Claim in the article:**

> The Dow's 1.71% surge on August 4 wasn't driven by U.S.-specific news—it tracked a 5.3% decline in Brent crude

*Localiser's reason:* Evidence shows Brent crude declined 5.3% on Tuesday while the Dow rose 1.71% on August 4, but does not establish the causal relationship claimed.

**Closest evidence passage** (word overlap 23% — a retrieval hint, not a verdict):

> …, but the dow's weakness highlights persistent concerns about economic cyclic [4] google.com - us stocks up - 04-08-26 - armenpress armenian news agency economy08:52, 5 august 2026us stocks up - 04-08-261 minute readnew york, august 5, armenpress. usa main indexes values for 4 august:the value of dow jones up by 1.71% to 54085.88 points, s&p 500 up by 1.79% to 7736.52 points, nasdaq up by 2.59% to 26584.99 points.the…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 14.2 — characterisation

**Claim in the article:**

> Iran and Oman are inching toward a deal to reopen the strait, though contingent on the U.S. lifting its blockade on Iran's ports.

*Localiser's reason:* Evidence states this appears to be contingent on U.S. lifting blockade, not that it definitively is contingent as article claims.

**Closest evidence passage** (word overlap 93% — a retrieval hint, not a verdict):

> ….iran and oman were inching toward a deal to reopen the strait, though that appears to be contingent on the united states lifting its blockade on iran's ports. "all in all, it's looking much brighter. we're still not completely out of the woods yet, but i think we're seeing some route out of this now and it's been reflected in the markets," newman said. u.s. benchmark crude picked up 0.7 per cent to $76.29 per barrel…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 14.3 — attribution

**Claim in the article:**

> Profits are piling up for companies as corporate earnings reports exceeded expectations.

*Localiser's reason:* This exact phrasing appears in BNN Bloomberg evidence but article attributes it to BNN Bloomberg while also using it as the article's own assertion without quotation marks.

**Closest evidence passage** (word overlap 50% — a retrieval hint, not a verdict):

> …dvance-decline ratio showed healthy breadth, with more stocks rising than falling across exchanges. financial analysts noted several contributing factors to today's market strength. first, recent inflation data showed continued moderation. second, corporate guidance from several blue-chip companies exceeded expectations. third, bond market stability provided supportive conditions for equity valuations. market technic…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 14 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 15 — `77c4330b`

**Angle:** Crypto Perpetual Futures: How Funding Rates Keep Derivatives Anchored to Spot Prices
**Size:** 9,143 chars of article against 14,069 chars of evidence

### 15.1 — figure

**Claim in the article:**

> During the June 2026 CPI release, approximately $100 million in leveraged short positions were liquidated within 30 minutes as Bitcoin surged 4%.

*Localiser's reason:* Evidence states '$100 million in additional leveraged short positions' but does not specify 'June 2026 CPI release'—the evidence describes a July 14 CPI release.

**Closest evidence passage** (word overlap 56% — a retrieval hint, not a verdict):

> … tuesday's consumer price data and wednesday's producer price data pushed bitcoin as high as $65,494 intraday, collapsed the probability of a july federal reserve rate hike to around 13% on the cme fedwatch tool, and forced approximately $100 million in additional leveraged short positions to close within 30 minutes of the ppi landing.that's two data points in two days that said the same thing: inflation is cooling f…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 15.2 — attribution

**Claim in the article:**

> S&P Dow Jones Indices licensing the S&P 500 for the first officially licensed perpetual derivative on Hyperliquid

*Localiser's reason:* Evidence states S&P licensed to 'Trade[XYZ] for the first officially licensed perpetual derivative on Hyperliquid,' not directly to Hyperliquid.

**Closest evidence passage** (word overlap 78% — a retrieval hint, not a verdict):

> …kx is the third largest crypto derivatives exchange by volume, behind binance and bybit. the deal comes as traditional financial benchmark owners increasingly license their data into crypto native venues. in march, s&p dow jones indices licensed the s&p 500 to trade[xyz] for the first officially licensed perpetual derivative on hyperliquid, a decentralized exchange. ice is now following a similar path for oil, routin…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 15.3 — characterisation

**Claim in the article:**

> Hyperliquid reported over $41 billion in daily notional volume in early 2026.

*Localiser's reason:* Evidence says 'Hyperliquid alone reported over $41 billion' without specifying this was a single day's volume versus cumulative or average.

**Closest evidence passage** (word overlap 89% — a retrieval hint, not a verdict):

> … traditional rolling futures used in foreign exchange markets. today every major derivatives venue, including binance, bybit, okx, and decentralized exchanges like hyperliquid (hype), lists perpetual contracts as their primary product. hyperliquid alone reported over $41 billion in daily notional volume in early 2026, a figure that illustrates just how dominant this product category has become. perpetual futures have…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 15 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 16 — `463f9381`

**Angle:** Currency Carry Trade Mechanics and Their Systemic Impact on Global FX Markets
**Size:** 9,780 chars of article against 20,422 chars of evidence

### 16.1 — characterisation

**Claim in the article:**

> August 2024 demonstrated the mechanical chain: a 15-basis-point Bank of Japan rate hike compressed interest differentials, triggering cascading liquidations across equities, crypto, and commodities through margin requirement increases

*Localiser's reason:* Evidence describes this as a 'smaller-than-expected' hike, not as demonstrating the full mechanical chain claimed

**Closest evidence passage** (word overlap 29% — a retrieval hint, not a verdict):

> …derweighted in straightforward rate-decision previews. when the boj communicated a smaller-than-expected hike in august 2024 - just 15 basis points - combined with a fed signal of coming cuts, the resulting compression of the interest rate differential triggered a rapid, cascading unwinding of yen carry positions globally. global equity indices fell sharply within days. margin calls on leveraged carry positions force…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 16.2 — attribution

**Claim in the article:**

> Turkish lira carry trade positioning stands at $47 billion as of October 2025.

*Localiser's reason:* Evidence states this is 'investor positioning in the carry trade' generally, not specifically Turkish lira positioning

**Closest evidence passage** (word overlap 56% — a retrieval hint, not a verdict):

> …he size of positioning and the local central bank's commitment to defending the target currency's downside are therefore two important variables here. usd/try versus trade count data source: reuters, ing the outlook for key carry trade targets turkey (try) when adjusted for carry-to-volatility, the turkish lira remains one of the more appealing carry trade opportunities among emerging market currencies, despite a dec…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 16.3 — figure

**Claim in the article:**

> A Bloomberg survey of 52 economists shows the market split on timing: 40% favor an October rate hike, 50% favor December.

*Localiser's reason:* Evidence says 40% favor October but does not specify 50% for December, only that 59% cite government influence as deterrent

**Closest evidence passage** (word overlap 42% — a retrieval hint, not a verdict):

> …hawkish read.if ueda maintains the existing "upside risks are present but manageable" framing without escalating language, the signal is ambiguous and the carry trade holds. markets have priced october versus december nearly equally: a bloomberg survey of 52 economists conducted this week found 40% favor october and 50% favor december, with takaichi's government influence cited by 59% of respondents as a likely deter…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 16 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 17 — `0dd03cae`

**Angle:** Morgan Rogers Completes Record-Breaking £117m Move from Aston Villa to Chelsea
**Size:** 11,328 chars of article against 3,220 chars of evidence

### 17.1 — figure

**Claim in the article:**

> The 22-year-old England international chose Chelsea over competing interest from Arsenal, with manager Xabi Alonso cited as a decisive factor in the move to west London.

*Localiser's reason:* Evidence states Rogers is 23 or 24 years old, not 22

**Closest evidence passage** (word overlap 35% — a retrieval hint, not a verdict):

> …terspublished on 22 jul 202622 jul 2026the england world cup forward morgan rogers has completed his british transfer record move from aston villa to premier league rivals chelsea.no fee was officially disclosed, but media reports on tuesday said it is w [2] football365.com - football365.com morgan rogers and the chelsea badge chelsea manager xabi alonso has managed to convince morgan rogers to join him at stamford b…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 17.2 — figure

**Claim in the article:**

> The previous British transfer record stood at £100 million for Jack Grealish's move from Aston Villa to Manchester City in 2021

*Localiser's reason:* No evidence provided confirms the Grealish fee or year

**Closest evidence passage** (word overlap 44% — a retrieval hint, not a verdict):

> … for england against france during the third-place playoff in the world cup, on july 18, 2026 [file: kevin c cox/getty via afp]by ap and reuterspublished on 22 jul 202622 jul 2026the england world cup forward morgan rogers has completed his british transfer record move from aston villa to premier league rivals chelsea.no fee was officially disclosed, but media reports on tuesday said it is w [2] football365.com - foo…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 17.3 — attribution  ⚠️ NOT VERBATIM

> **This quote does not appear in the article** as written — the localiser paraphrased it. Treat the
> nomination as unreliable; it is shown only so the packet is not silently filtered.

**Claim in the article:**

> The 24-year-old became the most expensive British player of all-time when he moved from Aston Villa to Chelsea last week

*Localiser's reason:* This quote is attributed to Football365 but appears to be from the evidence text itself, not a direct quote from the article being audited

**Closest evidence passage** (word overlap 87% — a retrieval hint, not a verdict):

> …ogers, xabi alonso chelsea chelsea manager xabi alonso insists he has a "plan" to play club-record £117million signing morgan rogers alongside cole palmer - and believes the england international will also make an "instant impact" at stamford bridge. the attacking midfielder became the most expensive british player of all-time when he moved from aston villa to chelsea last week, having flown back from north america a…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 17 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---

## Item 18 — `d4421098`

**Angle:** US Blue-Chip Stocks Face Volatility Amid Oil Shocks and AI Sector Reassessment
**Size:** 2,558 chars of article against 16,328 chars of evidence

### 18.1 — figure

**Claim in the article:**

> On July 29, 2026, the Dow fell 852 points.

*Localiser's reason:* Evidence states the Dow lost 851.54 points, not 852.

**Closest evidence passage** (word overlap 50% — a retrieval hint, not a verdict):

> …[1] ts2.tech - dow jones today: blue-chip stocks slide 852 points as oil shock reverberates ▶ 29 july 2026 stock market dow jones today: blue-chip stocks slide 852 points as oil shock reverberates by leokadia głogulska new york, july 29, 2026, 12:03 edt - the dow jones industrial average plummeted 852 points in midday trading, with losses intensifying across blue-chip shares as an oil market shock rattled investors. …

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 18.2 — quote

**Claim in the article:**

> Baird downgraded it to Hold, cut price target to $900 from $1,200, citing valuation concerns and data-center construction demand risk.

*Localiser's reason:* Evidence says Baird 'pointed to' these concerns but does not quote them as the explicit reason cited in the downgrade announcement.

**Closest evidence passage** (word overlap 60% — a retrieval hint, not a verdict):

> …for approximately 89% of the dow's overall drop. the figures are preliminary and may shift with intraday movements. caterpillar was the biggest decliner. baird lowered its rating on the equipment manufacturer to "hold" and reduced the price target to $900 from $1,200. the firm pointed to valuation concerns and potential risks for data-center construction demand. barron's boeing's rally from tuesday faded as well. the…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

### 18.3 — characterisation

**Claim in the article:**

> The S&P 500 fell just 0.91% the same day.

*Localiser's reason:* The word 'just' implies the S&P drop was small compared to the Dow, but evidence shows 0.91% was the actual decline without characterizing it as minimal.

**Closest evidence passage** (word overlap 20% — a retrieval hint, not a verdict):

> …the dow jones industrial average lost 851.54 points, or 1.61%, to reach 51,895.78 as of 11:59 a.m. edt. trading in the u.s. session continued, and final closing figures were not yet available. the drop wiped out tuesday's 537-point gain and outpaced declines in other indexes. the s&p 500 slipped 0.91% and the nasdaq composite shed 1.21%. the distinction is significant. the dow assigns weights to companies based on th…

`[ ] SUPPORTED   [ ] NOT SUPPORTED   [ ] CAN'T TELL`

**Item 18 verdict:**  `[ ] PUBLISH   [ ] BLOCK   [ ] CAN'T TELL`

---
