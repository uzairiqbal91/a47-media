# Marketing video / animation backlog

Produced-video ideas to elevate the a47media.com marketing site, parked for later.
Out of the May 2026 editorial-experiential redesign (PR #236). These are *produced
video/animation* pieces, distinct from the in-page CSS/GSAP/Framer animations that
already ship (HeroSignal, the scroll-scrubbed SignalPipeline, CompoundingBars,
AssetExplosion, LatencyTimeline, animated charts/maps).

## Tool decision rule

- **Remotion** (`/remotion`): brand-system, data-driven, frame-precise loops. Reuses
  editorial tokens/components, deterministic. Use for abstract/data/brand pieces.
- **HyperFrames** (`/hyperframes`): anything **narrated** (built-in TTS), **captioned**
  (audio-synced), audio-reactive, or **social-cut**. Use for explainers + social.

## Backlog

### Tier 1 — highest impact
- [ ] **One signal -> every format hero film** (30-45s loop). Cinematic version of the
  on-page Signal Pipeline: a wire item arrives, six agents light in sequence, the story
  detonates into article/video/podcast/carousel, clock 00:00 -> 12:00. Placement: hero
  visual or "watch the demo." **Remotion.** Assets: agent marks (have), editorial tokens.
- [ ] **Narrated explainer, captioned** (60-90s). Voiceover: thesis -> traction -> live
  newsroom, on the cream/rust palette. Placement: `/investors` + the demo slot.
  **HyperFrames.** Needs: a voiceover script.

### Tier 2 — deepen the pages
- [ ] **Verify micro-loop** (5-8s): a claim passing the gates (9 sources light ->
  consensus -> credibility score -> PASS, fail-branch to editor). Placement:
  `/how-it-works/verify` + agent-grid hover. **Remotion.**
- [ ] **Editorial micro-loop** (5-8s): one headline morphing across the five languages
  (EN/AR/UR/HI/ZH, RTL Arabic). Placement: `/how-it-works/editorial`. **Remotion.**
- [ ] **Economics "5,000x" loop** (12-15s): $0.20 bar vs the towering newsroom-cost bars,
  multiplier spinning. Placement: homepage economics section + social. **Remotion.**

### Tier 3 — atmosphere + distribution
- [ ] **Ambient "newsroom at work" hero-background loop**: abstract dot-matrix world
  pulsing with signals, or headlines materializing. Subtle, premium, behind the hero.
  **Remotion** (or WebGL canvas; video is lighter).
- [ ] **Vertical 9:16 social cuts** of the hero film and the economics loop, for
  LinkedIn/X. A47 dogfooding its own product is itself proof. **HyperFrames.**

## Notes
- Keep every produced video reduced-motion-friendly on the site (poster fallback, or
  gate autoplay) and compressed (<8MB; the existing six-agent-pipeline.mp4 is ~198KB,
  hold that bar).
- Both toolchains are installed and ready: Remotion in `/remotion` (v4.0.464),
  HyperFrames scaffolded in `/hyperframes` (renders via headless Chrome + ffmpeg).
