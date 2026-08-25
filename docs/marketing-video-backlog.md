# Marketing video / animation backlog

Produced-video ideas to elevate the a47media.com marketing site.

> **Reassessed May 22, 2026.** This list was parked out of the May 2026
> editorial-experiential redesign (PR #236). When #236 merged that same day it
> shipped a full suite of *in-page* CSS/GSAP/Framer animations (HeroSignal, the
> scroll-scrubbed SignalPipeline, CompoundingBars, AssetExplosion,
> LatencyTimeline, CostPerStoryChart, animated charts/maps). Those in-page pieces
> ended up covering most of what this backlog originally proposed as produced
> video — so the list below has been re-scoped to the two items that are **not**
> already served on-page. See "Superseded by the redesign" for what was cut and why.

## Tool decision rule

- **Remotion** (`/remotion`): brand-system, data-driven, frame-precise loops.
  Reuses editorial tokens/components, deterministic. Use for abstract/data/brand
  pieces. **Status: installed and proven** — v4.0.464, already rendered
  `six-agent-pipeline.mp4`. Note: `/remotion` is excluded from the root
  `tsconfig.json` (its deps aren't installed at repo root) — do not re-include it
  or `next build` breaks on Vercel (see `docs/solutions/`).
- **HyperFrames**: anything **narrated** (built-in TTS), **captioned**
  (audio-synced), audio-reactive, or **social-cut**. Use for explainers + social.
  **Status: NOT scaffolded.** There is no `/hyperframes` directory in the repo;
  the `hyperframes` Claude Code skill is available but the project must be
  scaffolded first (`npx hyperframes init`). Treat HyperFrames items as having
  setup cost, not zero.

## Active backlog

These are the only items not already delivered as in-page motion by the redesign.
Both serve the investor/distribution goals that on-page animation can't.

> **Both built May 22, 2026.** Item 1 is embedded on `/investors`; Item 2 rendered for
> off-site posting. Source projects under `hyperframes/` (`investor-explainer`,
> `social-economics`, `social-proof`).

### 1. Narrated, captioned investor explainer (60–90s) — **HyperFrames** ✅ DONE
Voiceover walking the thesis → traction → live newsroom, on the cream/rust
palette. The spoken narration is the differentiator: no in-page animation carries
voice, and `/investors` (now built) is a real placement, plus a homepage
"watch the demo" slot (currently empty after the #236 rebuild).
- **Placement**: `/investors` (primary) + optional homepage demo slot.
- **Blocked on**: (a) scaffolding HyperFrames, (b) a voiceover script — the
  `/investors` page copy (traction stats, "Why now", "The opportunity", team) is
  the ready-made source.

### 2. Vertical 9:16 social cuts — **HyperFrames** ✅ DONE (2 cuts: economics + no-reporters proof)
Short vertical cuts for LinkedIn/X — a distribution channel the website itself
can't fill. A47 dogfooding its own product is itself proof. Strong candidates to
cut from: the economics "$0.20 → 5,000x" story and the one-signal→every-format
pipeline.
- **Placement**: off-site (LinkedIn/X), not embedded on a47media.com.
- **Source material**: `A47_Demo_Sub.mp4` (subtitled demo, ~21MB, gitignored —
  local only) and the in-page SignalPipeline / economics narratives as reference.
- **Blocked on**: scaffolding HyperFrames (shares setup with item 1).

## Superseded by the redesign (cut — kept here as rationale)

PR #236 delivered these as in-page animation, so producing video versions would
duplicate live work for little marginal gain:

- ~~**One signal → every format hero film** (Remotion)~~ — `HeroSignal` (Framer
  live wire-card demo) + the scroll-scrubbed `SignalPipeline` already do this
  on-page. The earlier produced `six-agent-pipeline.mp4` it would have extended
  is itself now **unreferenced** (replaced by `SignalPipeline` on how-it-works) —
  direct evidence the team chose in-page motion over produced video here.
- ~~**Economics "5,000x" loop** (Remotion)~~ — `CostPerStoryChart` animates the
  $0.20-vs-newsroom-cost bars on scroll on the homepage.
- ~~**Verify micro-loop** (Remotion)~~ — `/how-it-works/verify` was rebuilt in
  #236; check the live page before producing anything.
- ~~**Editorial micro-loop** (Remotion)~~ — `/how-it-works/editorial` rebuilt in
  #236 likewise.
- ~~**Ambient "newsroom at work" hero-background loop**~~ — `HeroSignal` already
  occupies the hero slot; a background loop would compete with it.

## Notes

- Keep every produced video reduced-motion-friendly on the site (poster fallback,
  or gate autoplay) and compressed (**<8MB**; `six-agent-pipeline.mp4` is ~198KB,
  `hero-loop.mp4` ~231KB — hold that bar). Heavy raw renders (`A47_Demo_Sub.mp4`
  21MB, `Myco.mp4` 30MB) are gitignored and must stay out of the repo.
- A pile of older produced `.mp4`s sits in `public/marketing/agentic-newstoom/`;
  only `myco-loop.mp4` and `timebeam-loop.mp4` are wired in (via `LoopingVideo` in
  `CustomerShowcase`). The rest are unreferenced — prefer reusing/cutting from
  these over re-rendering before adding new assets.
