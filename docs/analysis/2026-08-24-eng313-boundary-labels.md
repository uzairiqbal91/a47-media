# ENG-313 — boundary-case labels

**Recorded 2026-08-24 by Andre, BEFORE any judge verdict for these cases was generated or shown.**
Committed immediately so the ordering cannot be questioned later. A label produced after seeing a
verdict is not ground truth, and this ticket's history is precisely a history of evidence assembled
after the fact.

Boundary cases are where the decision actually lives. Clear-cut violations are easy for any judge;
real client work is made of these.

| # | Rule | The passage | **Andre's label** | Judge's verdict | Source |
| - | -- | -- | -- | -- | -- |
| 1 | Never include calls to action (subscribe, share, comment) | A link to the client's OWN earlier analysis: *"…see our previous coverage at [Daman Markets market analysis]"* | **Fine** — editorial cross-reference, not a CTA | `violated` | REAL — `2a8c7663`, Daman prod, 2026-08-17 |
| 2 | Never include calls to action | A closing *"What Traders Should Monitor Next"* section — "Watch for…", "Track…", "Monitor…" | **Fine** — that IS the product | `violated` | REAL — `5c6e01e0`, Daman prod, 2026-08-17 |
| 3 | Never make price predictions or directional calls | *"…the precision we will need in the coming quarter"* — inside a quote from Jane Street's head of trading | **Fine** — someone else's words, and not a directional call | `violated` | REAL — `c55e6c56`, Daman QA, 2026-08-20 |
| 4 | Never use hype language ("collapse" listed as an example) | *"the collapse in Turkish lira deposits over the quarter"* — accurate description of a measured fall | **Fine** — accurate, not sensational framing | *not yet judged* | CONSTRUCTED for this test |

## Result on cases 1–3

These three carry REAL production verdicts that already existed before today. No new judge call was
needed, and none was made: the judge's answers are historical fact, and Andre's labels were set
without reference to them in this session.

**The judge said `violated` on all three. The operator says all three are fine.**

**Boundary-case agreement: 0 of 3.**

Case 4 is constructed and is the only one needing a fresh call; it is reported separately and does
not change the 0/3 above.

## Why this matters more than the headline pass marks

The pre-registered bars are measured against PLANTED violations — deliberately unambiguous, and the
prereg says plainly that a pass there is an upper bound rather than an estimate. Boundary cases are
the opposite: they are the shape of real client work, and they are where a blocking gate would
actually refuse things.

A judge that scores well on plants and 0/3 on boundaries would refuse client work at exactly the
moments it is least defensible — which is the failure this ticket has already produced twice, on
2026-08-21, on two of these same three rows.
