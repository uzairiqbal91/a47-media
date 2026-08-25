---
date: 2026-05-25
topic: auth-panel-pipeline-plate
---

# Auth left panel — framed pipeline plate

## Summary

Rework the left brand panel of the auth pages (`src/components/auth/AuthLayout.tsx`) into a "framed pipeline plate": the existing six-agent pipeline loop playing in a hairline-framed window on the ink panel, with the logo above it, a constant rust kicker, and an on-voice caption below. Reuses the existing `LoopingVideo` component; replaces today's decorative glow/texture and the off-voice tagline.

---

## Problem Frame

The left panel of every auth page is a dark ink void with the inverted A47 logo floating in the middle, a faint rust radial glow, a diagonal hairline texture, and the tagline *"AI-powered content at scale."* below the logo. It's the first surface a returning operator or a new signup sees.

Two things are wrong with it:

1. **It's empty, so it leans on decoration.** There is no editorial signal — no Fraunces statement, no rust kicker, no proof, no specifics. The radial glow and diagonal lines are decoration doing the "make it less bare" job, and both are flagged anti-patterns in `DESIGN.md` (subtle gradient fills; decorative texture). The panel reads like a generic dark SaaS hero rather than a publication.

2. **The copy is off-voice.** *"AI-powered content at scale."* is almost a word-for-word match for the phrasing the brand voice (`DESIGN.md` §11) lists under AVOID — "AI-driven," "scalable," platform framing — and it directly contradicts the brand's "we run a newsroom, we don't sell software" positioning. On an otherwise editorial product, it reads like it came from a different company.

A47's entire pitch is "watch six agents run a story." The login is the one place that promise can be shown, not stated — and right now it's shown as an empty box.

---

## Requirements

**Layout & treatment**
- R1. The left brand panel keeps its ink background (`bg-secondary`, `#1A1A1A`) and stays desktop-only (`hidden lg:flex`); the existing mobile logo bar is unchanged.
- R2. Remove the decorative rust radial glow and the diagonal repeating-line texture from the panel.
- R3. The inverted (white) A47 logo remains at the top of the panel.
- R4. A hairline-framed window sits centered in the panel and plays the loop at its native aspect ratio — no full-bleed crop. The frame uses the editorial hairline treatment appropriate for an ink surface (e.g. `border-white/10`–style hairline, `rounded-sm`, no shadow).

**Motion & performance**
- R5. The framed window plays `public/marketing/agentic-newstoom/six-agent-pipeline.mp4`, muted and looping.
- R6. Playback reuses the existing `LoopingVideo` component (`src/components/marketing/LoopingVideo.tsx`): muted, `loop`, `playsInline`, `preload="metadata"`, and in-view-only playback via IntersectionObserver.
- R7. Under `prefers-reduced-motion: reduce`, the window shows a static poster still and never plays the video (this is the component's existing behavior; a poster image is required).

**Copy**
- R8. A constant rust kicker — `THE AGENTIC NEWSROOM` — renders with the plate in every auth state, styled as the editorial kicker (Inter 600, uppercase, `tracking-[0.2em]`, rust).
- R9. The caption below the plate is the existing per-page `tagline` prop, rendered in Fraunces. Its default value changes from *"AI-powered content at scale."* to **"Your masthead's voice, every format. No editors in the loop."** — applied at all four default-state call sites (login; and the form states of sign-up, forgot-password, reset-password).
- R10. The state-specific taglines remain unchanged and continue to swap the caption: "Check your inbox." (forgot-password sent), "Welcome to the team." (sign-up success), "Almost there." (reset-password entry).

---

## Acceptance Examples

- AE1. **Covers R8, R9.** Given a user on the login page (default state), when the panel renders, the kicker reads "THE AGENTIC NEWSROOM" and the caption reads "Your masthead's voice, every format. No editors in the loop."
- AE2. **Covers R10.** Given a user who just submitted the forgot-password form, when the confirmation state renders, the caption reads "Check your inbox." while the kicker and the framed plate are unchanged.
- AE3. **Covers R7.** Given a visitor with `prefers-reduced-motion: reduce`, when the panel renders, the framed window shows the poster still and never starts the loop.

---

## Success Criteria

- The left panel reads as editorial and on-brand — a publication showing its newsroom running — not a generic dark SaaS hero; no off-voice copy remains anywhere in the auth flow.
- Login performance is unaffected on mobile (panel not loaded) and degrades gracefully on desktop (poster carries the initial paint, video plays only in view, reduced-motion users see the still).
- `ce-plan` can implement without inventing the copy, the asset, the layout shape, or the per-state caption behavior.

---

## Scope Boundaries

- The full-bleed ambient direction (B) and the rotating customer-reel direction (C) are not built now. C — cycling the `daman`/`mena`/`myco`/`timebeam` customer loops with a masthead kicker — stays noted as a possible later stretch.
- The right-hand sign-in / sign-up form is unchanged.
- Mobile layout is unchanged — the brand panel is desktop-only.
- No net-new or purpose-built vertical loop is produced; we reuse the existing 16:9 asset.
- Carousel fonts and all other surfaces are untouched.

---

## Key Decisions

- **Approach A (framed plate) over B/C:** native-aspect framing avoids the lossy 16:9→portrait crop and the "SaaS hero video" risk, and ships with a single existing asset.
- **Reuse `LoopingVideo`:** it already handles muted / in-view-only / `preload="metadata"` / reduced-motion poster, which neutralizes the "don't put video on a login page" performance objection rather than re-solving it.
- **Remove the glow + diagonal texture:** both are flagged anti-patterns in `DESIGN.md` (subtle gradient fills; decorative texture). The editorial frame + caption carry the panel instead of decoration.
- **Constant kicker + state-reactive caption:** preserves the existing (good) per-state caption behavior while fixing only the off-voice default. Copy chosen leads with positioning + the House Lens voice.

---

## Dependencies / Assumptions

- Asset `public/marketing/agentic-newstoom/six-agent-pipeline.mp4` exists (verified present in repo).
- `LoopingVideo` exists at `src/components/marketing/LoopingVideo.tsx` and requires a `poster` prop (verified).
- The off-voice default tagline appears at four `AuthLayout` call sites — login, sign-up, forgot-password, reset-password (verified via grep); all four need the default swapped.
- `AuthLayout` is shared by all auth pages, so the panel change applies everywhere at once.

---

## Outstanding Questions

### Deferred to Planning

- [Affects R4][Technical] Exact aspect ratio and size of the framed window inside the 480–560px portrait panel (full 16:9 vs a tighter crop of the pipeline footage) — pick what reads best against the footage at desktop widths.
- [Affects R7][Technical] Source and storage location of the poster still — extract a representative frame from `six-agent-pipeline.mp4` (ffmpeg) into `public/`.
- [Affects R8] Whether the kicker sits above the framed plate or directly above the caption beneath it — a minor layout call best settled visually.
