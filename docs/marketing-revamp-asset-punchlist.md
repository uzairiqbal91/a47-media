# Marketing Revamp — Asset Punch-List

*Created: 2026-05-20 · plan `2026-05-20-001-feat-master-design-system-website-revamp-plan.md` (U12) · brief R17/R18*

Every brief-required asset that is **not yet supplied** renders the on-brand `<AssetPlaceholder>` (`src/components/marketing/AssetPlaceholder.tsx`) instead of a broken image. This list tracks each gap, where it's used, and the interim. Remove a row once the real asset lands and is wired.

## Available now — optimized & committed (under `public/marketing/agentic-newstoom/`)

The 94MB of source originals stay **local-only** (whitelist `.gitignore`); these web-optimized derivatives (~11MB total, produced in U12 via ffmpeg/sips) ship and are what components reference:

| Asset | Committed path |
|---|---|
| Customer logos — Myco, Daman Markets, MENA Fintech | `public/marketing/logos/{myco,daman-markets,mena-fintech}.svg` |
| Six agent marks (PNG, 640²) | `pulse.png`, `verify.png`, `canvas.png`, `editorial.png`, `studio.png`, `press.png` |
| Six agent animations (MP4, 640², silent) | `pulse-anim.mp4` … `studio-anim.mp4`, `press-anim.mp4` (Press ← `publish anim.mp4`) |
| Founder portraits (JPEG, ~1400px) | `ali.jpg`, `andre.jpg` |
| Hero loop (720p) + poster | `hero-loop.mp4`, `hero-poster.jpg` |
| Demo (720p, 6.8MB) + poster | `demo.mp4`, `demo-poster.jpg` |
| Customer 3s loops + posters | `myco-loop.mp4` / `myco-poster.jpg`, `timebeam-loop.mp4` / `timebeam-poster.jpg` |
| Locked charts | `public/marketing/charts/{newsroom_decline,ai_hallucination_growth}.png` |

## Missing — render `<AssetPlaceholder>` (tracked)

| Asset | Used in | Interim |
|---|---|---|
| **Timebeam customer logo** (`logos/timebeam.svg`) | Home proof strip (LogoStrip), Customers page card | Placeholder wordmark slot |
| **Per-agent SVG mark variants** (hero/card/inline) | SixAgentGrid, agent pages | Use PNG + `* anim.mp4` (have); SVG variants deferred |
| **Browser-chrome customer screenshots** — Daman article, MENA homepage | Customers page cards (U14) | Placeholder, `aspect-video` |
| **World map** (Dubai ↔ KL; anonymized engagements) | Company page (U15), Customers page (U14) | Placeholder |
| **Designer-build mockups/diagrams** — Pulse queue, Verify three-checks, Studio seven-format tiles, config panels, why-now line-art icons, engagement timelines | Agent pages (follow-up), Company page (U15) | Placeholder |
| **New charts** — `compounding_moat`, `headcount_comparison` | Company page (moat), Customers page (headcount comparison, U14) | Placeholder; match locked editorial chart style (DESIGN.md §6.1) |
| **Third-party platform logos** — WordPress, Strapi, social, podcast, newsletter | How-it-works + solution pages (follow-up) | Placeholder / monochrome `#1A1A1A` on cream |

## Asset prep — DONE (ffmpeg/sips optimize-then-commit)

The `agentic-newstoom/` source folder (94MB) is kept **local-only**; web-optimized derivatives were produced and committed (decision: optimize then commit):

- ✅ Founder portraits 1440×2560 PNG (5MB ea) → ~1400px JPEG q80 (~210KB ea).
- ✅ Agent marks 1254² PNG → 640² PNG (~380KB ea).
- ✅ Agent animations → 640² silent H.264 crf30 (40–130KB ea).
- ✅ Hero loop 2560×1440 → 1280×720 crf30 (237KB) + poster.
- ✅ Demo 1080p/21MB → 1280×720 crf27 (6.8MB) + poster.
- ✅ Myco/TimeBeam → 3s loops + posters.

**Still deferred:** `.webm` fallbacks for the hero loop and agent marks (brief preload strategy) — H.264 MP4 ships everywhere now; webm is a progressive-enhancement follow-up.
