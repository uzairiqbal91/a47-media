# Why credit purchases stopped on 24 May 2026

*U0 of the [Mission Control runtime plan](../plans/2026-07-14-003-feat-mission-control-agent-runtime-brand-kit-plan.md). Queried against production, 2026-07-14.*

---

## The answer

**They didn't stop. They never started.**

The Studio has taken money on **15 days in its entire history**, in three clusters, every one of them an event A47 ran. There is no organic self-serve purchase behaviour underneath them, and there never was.

And nobody needs to buy anything, because **the promos flooded the base with nearly four years of unspent credits.**

---

## The four numbers

| | |
|---|---|
| **Purchases have ever occurred on** | **15 days.** Three clusters: 28–30 Mar, early Apr, and 24 May (the KL "Build with AI" hackathon — one transaction literally reads `BWAI-A47 promo code`). |
| **Buyers who ever came back after a week and bought again** | **4.** Out of 295 buyers, ever. 225 bought on exactly one day and never returned. |
| **Credits outstanding right now** | **280,677**, burning at **6,006/month** → **46.7 months of runway.** Nobody must buy again until roughly 2030. |
| **Credits issued vs. spent** | 465,150 issued (279,350 "purchased" + 185,800 granted free). **105,651 ever spent.** 77% of every credit ever issued has never been used. |

## The mechanism

`Basic` — **$60 for 300 credits** — is 381 of 571 purchases and 267 of 295 buyers. It *is* the product's sales history.

The May promo was **$60 off any plan** (coupon `2XJ3mIvE` + 100 single-use codes), **expiring 25 May 2026**.

A $60-off code, on a $60 plan, is a 100% discount. **The last purchase in this product's history was made the day before that promo expired.**

## What this means for the plan

**Decision #10 is factually wrong as written.** It says: *"Self-serve = the Studio. Credit-metered, **real revenue**. Stays."*

There is no self-serve revenue line. There is a promo-seeded user base of 523 people holding 280,677 free-or-nearly-free credits, using the product happily (6,006 credits/month, 555 AI videos and 412 images in 30 days) and paying nothing — because they have no reason to.

**This makes the case for this plan stronger, not weaker.** The review's sharpest objection was: *"the Studio is the only thing making money, and this plan spends a quarter elsewhere."* That objection dissolves. Self-serve has been live for five months, has 523 users, converts **four** repeat buyers, and has ~46 months before scarcity could force a single purchase.

**The retainer-client business this plan builds is not a distraction from the revenue line. It is the only plausible one.**

It also reframes **R-P1** (*"nobody may want the agent chat"*). The alternative bet — that self-serve converts — has been run for five months and demonstrably does not.

## Confirmed against Stripe

*Checked by Andre, 2026-07-14:*

> **"There has been no revenue collected since March. Users are not buying any credits as they utilised the promo codes. Most recent redemptions are on 24 May."**

**The promo theory is confirmed.** The 571 "purchases" in `credit_transactions` are not 571 sales. Stripe has collected **nothing since March** — the March and May cohorts were **redeeming codes**, and the credit rows are the redemptions landing, not money arriving.

So the four numbers above are, if anything, generous. The product's *actual* revenue history is a short window in March and then a flat line.

**Andre's read: "this is more of a business marketing issue than the codebase."** Agreed, and it is worth being precise about why — because it means **no engineering change on this plan or any other will move this number.** The Studio is not broken. It works, 523 people use it, and they pay nothing because they have four years of free credits and no reason to. That is a distribution and pricing problem, and it is out of this plan's scope by nature, not by choice.

## Recommendations

1. **Strike Decision #10's "real revenue" claim.** Keep the Studio (523 people use it, it costs little, and it is the shop window). Stop treating it as a revenue line to be protected.
2. **Do not run another discount promo.** It cannot increase revenue; it can only extend the ~46-month float and delay the first real purchase further.
3. **If self-serve revenue is wanted, the lever is not price — it is scarcity and value.** Four repeat buyers out of 295 is not a pricing problem.
4. **Otherwise: this plan is the revenue strategy.** Proceed, and stop apologising for the opportunity cost. There isn't one.
