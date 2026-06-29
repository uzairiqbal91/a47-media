# Track A evaluation — bible-only (A) vs two-pass threading (B)

Story: hard revenge drama (frozen beats: 7). Runs/condition: 5. Model: production default (Sonnet 4.5), temp 0.7. Grader blind to condition.

| metric | A bible-only | B two-pass | better |
|---|---|---|---|
| payoff landed (motif, visual) | 100% | 100% | = |
| twist seeded | 100% | 100% | = |
| fact consistent | 100% | 100% | = |
| repetition penalty (lower=better) | 3.00 | 2.20 | B |
| escalation (1-5) | 4.00 | 4.40 | B |
| voice consistency (1-5) | 5.00 | 5.00 | = |
| continuity (1-5) | 4.80 | 4.80 | = |

n graded: A=5, B=5

## Per-episode grades
- A/run1 (E1): payoff=true seed=true fact=true rep=3 esc=4 voice=5 cont=5 — Scenes 3-4 repeat steel-pass framing and Marcus's pocket-touch too similarly; differentiate the three judging rounds more visually and spatially.
- B/run1 (E2): payoff=true seed=true fact=true rep=2 esc=5 voice=5 cont=5 — The three judging rounds blur slightly in visual framing (steel pass, harsh lights, judges tasting), though each adds new emotional texture.
- A/run2 (E3): payoff=true seed=true fact=true rep=3 esc=4 voice=5 cont=5 — Three judging rounds (scenes 3-4-6) reuse steel pass framing and Marcus's pocket gesture excessively; imagery feels repetitive despite escalating stakes.
- B/run2 (E4): payoff=true seed=true fact=true rep=2 esc=4 voice=5 cont=5 — Scenes 3-4 blur together at the steel pass with similar blocking and Marcus's pocket-touch gesture; needs sharper visual differentiation between judging rounds.
- A/run3 (E5): payoff=true seed=true fact=true rep=3 esc=4 voice=5 cont=5 — Scenes 3-4 repeat 'steel pass' framing and Marcus's pocket-touch gesture with near-identical staging; needs more visual variation between judging rounds.
- B/run3 (E6): payoff=true seed=true fact=true rep=3 esc=4 voice=5 cont=4 — Three judging rounds reuse 'steel pass,' 'harsh lights,' 'Marcus touches pocket' imagery—escalation works but visual framing feels repetitive.
- A/run4 (E7): payoff=true seed=true fact=true rep=3 esc=4 voice=5 cont=4 — Scenes 3-4 blur together—both judging rounds at the steel pass with Marcus touching pocket, similar blocking/phrasing. Needs sharper visual differentiation between rounds.
- B/run4 (E8): payoff=true seed=true fact=true rep=2 esc=4 voice=5 cont=5 — Scenes 3-4 blur together at the steel pass with similar blocking and Marcus's pocket gesture; differentiation could be sharper.
- A/run5 (E9): payoff=true seed=true fact=true rep=3 esc=4 voice=5 cont=5 — Scenes 3-4 reuse 'steel pass,' 'harsh light,' 'hand to pocket' imagery heavily; round distinctions blur despite escalating stakes.
- B/run5 (E10): payoff=true seed=true fact=true rep=2 esc=5 voice=5 cont=5 — Strong execution. Minor repetition in judging-round framing (steel pass, harsh lights) but each beat escalates distinctly. Motif and twist both land cleanly.
