# A47 Media — Website Visual Revamp Brief

**For:** Website designer + frontend developer
**From:** A47 Media leadership (Ali Rizvi, Andre Teow)
**Date:** May 2026
**Version:** Revamp v2 — using the full asset pack
**Companion docs:** [DESIGN.md](../DESIGN.md) (master design system), Customer Copy Update Brief, Motion Assignment Brief
**Scope:** All 14 live pages of a47media.com
**Timeline:** 5 weeks, phased rollout
**Motion stack:** GSAP + ScrollTrigger (free tier — no Club GSAP required)

---

## Contents

00. [How to use this brief](#00)
01. [What's changed since the last brief](#01)
02. [The asset pack](#02)
03. [Global design system reminders](#03)
04. [Shared / global components](#04)
05. [Motion patterns library — reusable GSAP recipes](#05)
06. [Page-by-page specs (14 pages)](#06)
07. [Performance + accessibility budget](#07)
08. [5-week phased plan](#08)
09. [Acceptance criteria](#09)
10. [Open items + contacts](#10)

---

<a id="00"></a>
## 0. How to use this brief

This document is the visual + motion implementation plan for the whole site. Pair it with two other docs:

1. **Master design system** ([DESIGN.md](../DESIGN.md)) — the source of truth for color, type, spacing, components (both surfaces). If anything in this brief contradicts the design system, the design system wins. Update this brief.
2. **A47 Customer Copy Update Brief** — already-shipped customer copy. Don't re-edit that copy when revamping; the content is locked.

How to read this brief:

- **§§ 01-05** are global reference. Read once before touching any page.
- **§§ 06** is the page-by-page build spec. ~80% of the document. Skip to the page you're working on.
- **§§ 07-10** are project mechanics — performance budget, weekly plan, acceptance, contacts.

Every page section in §6 has the same shape: **Current state → New treatment → Motion spec → Asset usage → Acceptance.**

If you hit ambiguity, ask. See §10 for the contacts protocol.

---

<a id="01"></a>
## 1. What's changed since the last brief

The last visual brief (A47 Visual Enhancement Brief, May 2026) was written when you had no hero assets and the site was largely text-only. That's no longer the case. New since then:

| Asset | Status | Where it lives |
|---|---|---|
| **15-second hero loop video** | Ready | Home page hero, ambient background |
| **90-second demo video** | Ready | Behind a "Watch the demo" CTA — modal/lightbox, sound on |
| **Six agent identity marks** (static + animated) | Ready | Every agent page hero + the agent grid on Home and How It Works |
| **Six agent signature animations** (4s loops) | Ready | Each agent's own page hero + hover state in the grid |
| **Updated founder portraits** | Ready | Company page §2 + Home page §8 team section |
| **A47 design system locked** | Ready | Colors, type, components — DESIGN.md (master) |
| **Customer copy filled in** | Ready (per Customer Copy Update Brief) | Customers page, OTT page, Financial page already populated |

What's still text-only / placeholder that this revamp resolves:

- Home hero is text-only (replace with 15s loop + overlay).
- Customer cards have copy but no logos (replace with the four customer logos in monochrome).
- "Brands that trust us" / proof strip uses text-rendered customer names (replace with actual logos).
- No video anywhere (embed the 90s demo).
- No founder faces (drop in the new portraits).
- Stat blocks are static (animate them with ScrollTrigger).
- Charts on Home + Verify exist but appear without animation (add line-draw on scroll).
- Six-agent grid is text-only cards (replace with the agent marks).

---

<a id="02"></a>
## 2. The asset pack

### 2.1 Video

| File | Use | Spec |
|---|---|---|
| `video/a47-hero-loop.mp4` | Home page hero — autoplays muted, loops | H.264, 30fps, 2560×1440 master, ~4MB |
| `video/a47-hero-loop.webm` | Home page hero — fallback for VP9-preferring browsers | VP9, same dims |
| `video/a47-hero-loop-poster.jpg` | Static frame shown before video loads / on data-saving mode | JPG, 2560×1440 |
| `video/a47-demo-1080p.mp4` | "Watch the demo" modal — sound on | H.264, 30fps, 1920×1080, ~25MB |
| `video/a47-demo-4k.mp4` | YouTube upload (linked from demo modal as fallback) | H.264, 30fps, 4K |
| `video/a47-demo-poster.jpg` | Static thumbnail for the demo modal trigger button | JPG, 1920×1080 |

### 2.2 Agent identity marks

For each of the six agents (Pulse, Verify, Canvas, Editorial, Studio, Press):

| File | Use | Size |
|---|---|---|
| `marks/{agent}-card.svg` | Six-agent grid card on Home + How It Works | 512×512 |
| `marks/{agent}-hero.svg` | Standalone hero on the agent's own page | 1024×1024 |
| `marks/{agent}-inline.svg` | Small contexts (footer references, nav, "you are here" indicators) | 256×256 |
| `marks/{agent}-animated.mp4` | 4s seamless loop — used as the agent's own page hero + on hover in the grid | H.264, 30fps, 512×512 |
| `marks/{agent}-animated.webm` | Same as above, WebM fallback | VP9 |

### 2.3 Founder portraits

| File | Use | Size |
|---|---|---|
| `portraits/ali-portrait.jpg` | Company page §2 — Ali's founder card; Home page §8 — team section | 4:5 portrait, 2048px tall |
| `portraits/andre-portrait.jpg` | Same — Andre | 4:5 portrait, 2048px tall |
| `portraits/founders-together.jpg` | Company page hero treatment (optional, decide in design pass) | 16:9 landscape, 2560px wide |

### 2.4 Customer logos (already provided in earlier brief)

`logos/customers/{myco,daman-markets,mena-fintech,timebeam}.svg` — render in monochrome `#1A1A1A` on cream `#F4F1EA` everywhere they appear.

### 2.5 A47 brand logo (already provided)

`logos/a47-{stacked,inline}-{brand-light,brand-dark,editorial-mono}.svg`. Use **editorial-mono** in the marketing site nav and footer; **brand-light** appears only on the demo video CTA card.

### 2.6 Charts (already in the live site, keep)

- `charts/newsroom_decline.png` — Home §2 + News & Publishing §1
- `charts/ai_hallucination_growth.png` — Verify §1

Both stay. Animate the line-draw on scroll-into-view (see §5).

### 2.7 Third-party logos (designer sources)

For Press page channel grid + Pulse page sources grid. URLs in A47 Asset Generation Brief §12.

---

<a id="03"></a>
## 3. Design system reminders

Quick reference. Full system in DESIGN.md (master).

**Color (CSS variables):**

```css
--editorial-bg:       #F9FAFB;  /* default page bg */
--editorial-bg-warm:  #F4F1EA;  /* alternating section bg */
--editorial-ink:      #1A1A1A;  /* text + line-art */
--editorial-muted:    #7A7A7A;  /* secondary text */
--editorial-rule:     #D0D0D0;  /* dividers */
--editorial-rust:     #B8451E;  /* single accent — CTAs, kickers, mark accent */
--editorial-teal:     #0E4A5C;  /* secondary chart series */
--brand-coral:        #ED2740;  /* logo + demo video CTA card only */
--brand-navy:         #1A1D34;  /* logo only */
```

**Typography:**

- Headlines: Fraunces SemiBold (weight 600)
- Body: Inter Regular (400) / Medium (500) / Semi Bold (600)
- Kicker eyebrow: Inter Semi Bold UPPERCASE 13px, 0.08em letter-spacing, rust color

**Layout:**

- Container: max 1152px, 40px horizontal padding (desktop), 16-24px (mobile)
- Section vertical padding: 96px desktop, 64px mobile
- Section rhythm: alternate `--editorial-bg` and `--editorial-bg-warm`

**Motion principles (locked):**

- Editorial pace. Slower than SaaS, more deliberate.
- One signature animation per section. Don't stack.
- All animations honor `prefers-reduced-motion`. Disable them, don't soften them.
- Easing: `cubic-bezier(0.2, 0, 0, 1)` default. No bouncy easing.

---

<a id="04"></a>
## 4. Shared / global components

### 4.1 Sticky CTA (NEW)

After the visitor scrolls past the hero on any page, a small `Book a paid pilot` button anchors to the **top-right of the viewport** (desktop) or **bottom-center as a thumb-reachable button** (mobile).

- Background: `--editorial-rust`, white text, 14px Inter Medium, 6px border-radius
- Padding: 10px 20px (desktop), 14px 24px (mobile)
- Appears: when scrollY > hero height; disappears when within 200px of footer
- Link: `https://cal.com/alirizvi-a47/30min`
- Subtle box-shadow when overlaying content (e.g., `0 2px 8px rgba(0,0,0,0.08)`)

**Motion**: fades in (200ms) when triggered, fades out (200ms) when no longer needed.

### 4.2 Top navigation

Already live. No layout changes. Two small fixes:

- **CTA label revert:** change `Book a pilot` → `Book a paid pilot` (qualifying intent matters).
- **Hover state:** nav links underline on hover (rust color, 1px) instead of staying flat. Subtle.

### 4.3 Footer

Already live. No layout changes. Two additions:

- **Live a47news.ai indicator:** add a small pulsing rust dot next to the "A47 News (a47news.ai)" link in the About column. Tooltip on hover: "Currently shipping stories live."
- **Hiring nudge:** if any roles are open (see /company §5), surface a small "We're hiring →" link in the Connect column.

### 4.4 The "Live a47news.ai" iframe pattern (NEW)

Used on Home §5 + Customers §3. A live iframe of `https://a47news.ai/` with a "Live →" pulsing badge in the top-left corner.

**Desktop (≥ 1024px):**

- Iframe sizing: ~50% of section width
- Iframe height: 600px
- Border: 1px `--editorial-rule`, 8px border-radius
- Loading: `loading="lazy"` — only loads when scrolled into view, not on initial page load
- `sandbox="allow-scripts allow-same-origin"` — restricts what the embedded site can do
- Above the iframe (overlay): small "LIVE" badge — rust background, white text, 11px Inter Semi Bold UPPERCASE, with a 1px pulsing dot
- Click behavior: pointer-events disabled on the iframe itself — the entire container is wrapped in an `<a href="https://a47news.ai/" target="_blank">` so clicking opens a47news.ai in a new tab rather than navigating inside the embed

**Mobile (< 1024px) — different strategy:**

iframes have known mobile issues: fixed pixel heights that don't reflow, iOS scroll-bounce weirdness, doubled data cost, and inconsistent rendering across mobile browsers. The mobile experience uses a **static fallback** instead:

- Replace the iframe with a high-fidelity screenshot of `a47news.ai` (capture once, refresh quarterly)
- Same dimensions and treatment as the iframe (with rounded corners, border, LIVE badge overlay)
- A clear CTA overlaid at the bottom: **"Visit the live newsroom →"** — opens `https://a47news.ai/` in a new tab
- Image height: ~480px on mobile (fits the visual without dominating the scroll)
- Save data budget vs. desktop iframe: ~95% reduction
- LIVE badge still pulses (CSS animation, lightweight)

Use a CSS media query or feature detection to swap between iframe (desktop) and screenshot fallback (mobile). The breakpoint is 1024px — tablet landscape and below gets the static treatment.

**Motion**: subtle scale-in on scroll-into-view (from 0.98 → 1.0 over 600ms). The pulsing dot inside the LIVE badge animates continuously (1.5s loop) on both desktop and mobile.

**Performance note**: even on desktop with lazy-loading, the iframe loads the full a47news.ai site as a sub-document — that's ~500KB-1MB extra page weight. Acceptable for desktop where the proof signal is worth it. Unacceptable for mobile, hence the static fallback.

### 4.5 The "Watch the demo" modal (NEW)

Used wherever the 90s demo video is referenced.

- **Trigger button:** secondary button on hero, label "Watch the demo (90s) →". On hover: poster frame appears as a small preview floating to the right.
- **Modal open:** full-screen overlay (`rgba(26, 26, 26, 0.92)`), video centered at max 1280px wide, native controls visible, sound on by default.
- **Close:** Esc key, click outside, or X button top-right. Video pauses on close.
- **Loading:** poster frame shows while video buffers. Skeleton shimmer on the controls.
- **Mobile:** opens full-screen, native iOS/Android video player, no chrome.

**Motion**: modal fades in (300ms), backdrop fades to 92% opacity simultaneously. Video starts playing 100ms after modal is fully visible.

### 4.6 Customer logo strip (UPDATE)

Currently: text-rendered customer names ("Myco · Daman Markets · MENA Fintech · Timebeam"). **Replace with actual SVG logos**, monochrome `#1A1A1A` on cream backgrounds.

- Spacing: minimum 1.5× logo height between logos
- Optical sizing: each logo's optical weight should feel equal (Daman is wider, Myco is more compact — scale per logo to feel balanced, not literal-width-matched)
- Hover behavior: each logo's opacity shifts from 100% → 70% on hover with a small caption fade-in below ("Match-day social automated across the cricket calendar" for Myco, etc.). Mobile: skip the hover, captions stay hidden.

**Motion**: logos fade in left-to-right on scroll-into-view, staggered 80ms apart.

### 4.7 Stat block pattern (UPDATE)

Used on Home §5, Customers §3, every agent page stats section.

- Three columns, equal width on desktop, stack on mobile
- Big number: Fraunces SemiBold, tabular-nums, 64px desktop / 48px mobile
- Label: Inter Regular 14px, `--editorial-muted`

**Motion (the key change):** numbers count up from 0 to target on scroll-into-view. 1200ms duration, `ease-out`. Thousands separator (50,000+ not 50000+). After completion, no further animation on subsequent scrolls within the session.

```javascript
// GSAP example
ScrollTrigger.create({
  trigger: ".stat-block",
  start: "top 80%",
  once: true,
  onEnter: () => {
    document.querySelectorAll(".stat-num").forEach(el => {
      const target = parseInt(el.dataset.target);
      gsap.from(el, {
        textContent: 0,
        duration: 1.2,
        ease: "power2.out",
        snap: { textContent: 1 },
        onUpdate: function() {
          el.textContent = Math.floor(this.targets()[0].textContent).toLocaleString() + (el.dataset.suffix || "");
        }
      });
    });
  }
});
```

### 4.8 Agent identity grid (UPDATE)

Currently: six text-only cards with "Read about [Agent] →" link. **Replace with the agent identity cards.**

Each card:
- Background `--editorial-bg-warm`
- Border 1px `--editorial-rule`, rounded 8px
- Padding 32px
- Mark at top: `marks/{agent}-card.svg`, 80×80px
- Agent name below: Fraunces SemiBold 30px
- One-line capability: Inter Regular 16px, muted
- "Read about [Agent] →" link at bottom: text-link style

**Hover state (desktop):**
- Card lifts 2px (translateY)
- Border shifts from `--editorial-rule` → `--editorial-ink`
- **The static mark is replaced by the looping animated mark** (`marks/{agent}-animated.mp4`)
- Animated mark autoplays muted, loops the 4s signature animation
- On mouseleave: video pauses and is replaced back by the static mark

**Mobile:** no hover state; animated marks autoplay continuously at the card's normal scale.

**Motion**: card grid fades in row-by-row on scroll-into-view, 100ms stagger.

---

<a id="05"></a>
## 5. Motion patterns library — reusable GSAP recipes

Six patterns recur across the site. Build each once as a reusable component and use everywhere.

### 5.1 `fadeUpOnScroll`

Most common pattern. Section content fades in from 20px below on scroll-into-view.

```javascript
gsap.utils.toArray(".fade-up").forEach(el => {
  gsap.from(el, {
    opacity: 0,
    y: 20,
    duration: 0.6,
    ease: "power2.out",
    scrollTrigger: {
      trigger: el,
      start: "top 85%",
      once: true,
    }
  });
});
```

Apply: any section headline, paragraph, image, or block that benefits from a soft entrance. Default to ON for almost every content block; turn OFF where it competes with another animation in the same section.

### 5.2 `countUp` (numbers)

See §4.7. For stat blocks.

### 5.3 `drawSVG` substitute (line draws)

GSAP DrawSVGPlugin is Club GSAP only. For free tier, use the **stroke-dasharray trick** with native CSS / GSAP:

```javascript
// Set initial state
gsap.set(".chart-line path", {
  strokeDasharray: el => el.getTotalLength(),
  strokeDashoffset: el => el.getTotalLength(),
});

// Animate on scroll
gsap.to(".chart-line path", {
  strokeDashoffset: 0,
  duration: 1.5,
  ease: "power2.out",
  stagger: 0.2,
  scrollTrigger: { trigger: ".chart", start: "top 80%", once: true }
});
```

Apply: the two charts (Newsroom decline on Home + News pages; AI hallucination on Verify). Also used for any SVG path that benefits from being "drawn in."

### 5.4 `parallaxImage`

Subtle Y translation on scroll. Used on founder portraits and on the a47news.ai iframe embed for depth.

```javascript
gsap.to(".parallax", {
  yPercent: -15,
  ease: "none",
  scrollTrigger: {
    trigger: ".parallax",
    start: "top bottom",
    end: "bottom top",
    scrub: true,
  }
});
```

Apply sparingly — only when an element benefits from feeling "anchored to scroll" rather than scrolling at the same rate as text.

### 5.5 `pinnedFlow` (How A47 Works page)

Pin a section while content cycles through. Used for the six-agent workflow visualization on the How A47 Works page.

```javascript
const tl = gsap.timeline({
  scrollTrigger: {
    trigger: ".flow-section",
    start: "top top",
    end: "+=2400",  // 6 agents × 400px scroll each
    pin: true,
    scrub: 1,
  }
});

// Each agent fades in / out as user scrolls
const agents = ["pulse", "verify", "canvas", "editorial", "studio", "press"];
agents.forEach((agent, i) => {
  tl.to(`.agent-step-${agent}`, { opacity: 1, duration: 1 })
    .to(`.agent-step-${agent}`, { opacity: 0, duration: 0.5 }, "+=0.3");
});
```

Apply: ONLY on How A47 Works §1 (flow diagram). Don't pin elsewhere.

### 5.6 `marquee` (infinite scroll)

For customer logo strips and the channel grid on Press page. Continuously scrolls horizontally.

```javascript
gsap.to(".marquee-inner", {
  xPercent: -50,
  duration: 30,
  ease: "none",
  repeat: -1,
});
// Note: marquee inner must contain the logo set twice for seamless loop
```

Apply: Home §1 proof strip (optional — only if static feels too quiet); Press page channel grid.

### 5.7 Reduced motion handling

Every pattern above must respect `prefers-reduced-motion`. Wrap each in a check:

```javascript
if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
  // Skip the animation. Just show the end state.
  gsap.set(elements, { opacity: 1, y: 0 });
} else {
  // Run animation as normal
}
```

Better: build a wrapper helper that handles this once.

---

<a id="06"></a>
## 6. Page-by-page specs

For each of the 14 pages: **Current state → New treatment → Motion spec → Asset usage → Acceptance check.**

---

### 6.1 Home — `/`

#### Current state
Text-only hero. Logo strip with text-rendered names. Six-agent grid as text cards. Stats as plain text. Final CTA as plain text. Newsroom-decline chart embeds but with no animation.

#### New treatment

**Hero (§hero):**
- **Background:** the 15-second hero loop video plays full-bleed, autoplay muted, loop, poster frame as fallback.
- **Scrim overlay:** subtle gradient from `rgba(249, 250, 251, 0.95)` at top → `rgba(249, 250, 251, 0.7)` at bottom. Ensures the cream backdrop carries through and the headline remains readable.
- **Hero text** stays in foreground: H1, subhead, and two CTAs. Headline color stays near-black; no color change required because the scrim keeps the bg light.
- **Primary CTA:** `Book a paid pilot` (rust button, links to `https://cal.com/alirizvi-a47/30min`)
- **Secondary CTA:** `Watch the demo (90s) →` (text link, triggers the §4.5 modal with the 90s demo)
- **Tertiary CTA:** `See it run live →` (text link, opens a47news.ai in new tab)

**§1 Proof strip:**
- Replace text-rendered customer names with the four actual customer logos in monochrome (§4.6).
- Below the logo strip: the anonymized subline already there ("Plus active engagements with a top-3 GCC newsroom…")

**§2 The problem:**
- Enlarge the newsroom-decline chart. Currently right-aligned at ~40% width; make it 60-70% column width, full-bleed-feeling.
- Body copy moves to the left at ~30% width.
- **Motion:** chart line-draws on scroll-into-view (§5.3). Both lines animate in left-to-right, 1.5s. Data labels (the 114,000 / 85,000 / 71,000 / 31,000 callouts) fade in 300ms after the line completes.

**§3 What we do:**
- Pure copy section, no visual additions needed. Apply `fadeUpOnScroll` to body text.

**§4 Six agents grid:**
- Replace text cards with the agent identity card pattern (§4.8). Static `marks/{agent}-card.svg`, hover swaps to `marks/{agent}-animated.mp4`.

**§5 Live proof:**
- **Left column:** the three stats (50,000+ / 400+ / 40 min · 0.1%). Apply countUp pattern (§5.2). Make stats Fraunces SemiBold 80px (bigger than current).
- **Right column:** the live a47news.ai iframe embed (§4.4). Replaces the current text-only "Visit Live Website" link.

**§6 Who we work with:**
- No visual changes needed. Apply `fadeUpOnScroll` to the three category descriptions.

**§7 Why A47 (three columns):**
- No visual changes needed. Apply `fadeUpOnScroll` per column with 100ms stagger.

**§8 Team:**
- Replace text-only team description with two founder portrait cards side-by-side.
- Each card: 4:5 portrait (`portraits/ali-portrait.jpg` / `portraits/andre-portrait.jpg`), name + title below in Fraunces SemiBold 22px, one-line credential in Inter Regular 16px muted.
- Below portraits: existing body copy.
- **CTA:** `Meet the team →` links to /company

**§9 Final CTA:**
- Full-bleed warm cream background (`--editorial-bg-warm`).
- H2 at hero scale (60-72px Fraunces SemiBold).
- Subtle ambient motion behind the section — slow particle field in rust accent at very low opacity. Optional, see motion spec below.

#### Motion spec — Home

| Element | Pattern | Trigger | Notes |
|---|---|---|---|
| Hero video | autoplay loop | onload | Pause when modal open. Lazy-poster-frame fallback on slow connections. |
| Proof strip logos | fadeIn stagger | scroll-into-view | 80ms stagger left-to-right |
| Newsroom chart | drawSVG (§5.3) | scroll-into-view, once | 1.5s line draw |
| Six-agent cards | fadeUp stagger | scroll-into-view | row 1 first, row 2 second, 100ms stagger |
| Stat counters | countUp (§5.2) | scroll-into-view, once | 1.2s, ease-out |
| a47news.ai iframe | scaleIn | scroll-into-view | 0.98 → 1.0, 600ms |
| Founder portraits | fadeUp + slight scale | scroll-into-view | 600ms, stagger 100ms |
| Final CTA | particle ambient | onload | very subtle, ~0.05 opacity rust dots drifting upward |

#### Asset usage — Home

- `video/a47-hero-loop.mp4` + `.webm` + `-poster.jpg` — hero background
- `video/a47-demo-1080p.mp4` + `-poster.jpg` — modal triggered by Watch the demo CTA
- All four customer logos — proof strip
- All six agent marks (card + animated variants) — six-agent grid
- Both founder portraits — team section
- `charts/newsroom_decline.png` — problem section (existing)

#### Acceptance — Home

- Hero video plays muted on load (with sound toggle); loops seamlessly.
- "Watch the demo" CTA opens the 90s video in a modal with sound on.
- Stat counters animate from 0 to target on first scroll-into-view; don't re-animate on subsequent scrolls in the same session.
- Newsroom-decline chart line-draws on scroll-into-view (not instantly).
- a47news.ai iframe loads and shows current stories live (refreshes on page reload).
- Customer logos render as actual logos, not text.
- Sticky `Book a paid pilot` button anchors top-right after scrolling past hero.
- Mobile: hero video falls back to poster + text if data-saver mode is on.

---

### 6.2 How A47 Works — `/how-it-works`

#### Current state
Text-only hero. Six-agent grid as text cards. Flow diagram is a small pill-style horizontal chip set. Engagement timeline is a text-block, no real timeline.

#### New treatment

**Hero (§hero):**
- Background: the 15s hero loop video (same as Home), reused as ambient.
- Hero text: H1 ("Six agents. One newsroom. Yours."), subhead, primary CTA.
- This is the only other page beyond Home that uses the hero loop as background — keeps it special.

**§1 The flow:**
- Replace the chip-style horizontal flow with a **full-width pinned-scroll visualization** (§5.5 pinned pattern).
- Visitor scrolls; the section pins; one agent at a time activates with its signature animation playing in place; small text caption appears below each agent describing what it does for the current story.
- Six agent steps + a final "Every channel" step = 7 scroll segments.
- After the 7th, the section unpins and content resumes scrolling normally.

**§2 The six agents grid:**
- Same agent identity card pattern as Home (§4.8). Reused.

**§3 You don't manage A47:**
- Pure copy section. Apply `fadeUpOnScroll`.

**§4 The compounding moat:**
- Add a new illustrative chart — "Editorial precision improves with every story" (see Asset Generation Brief §13.2).
- Chart placement: right column at ~50% width. Body copy at left.
- **Motion:** line-draw on scroll-into-view (§5.3).

**§5 Engagement timeline:**
- Replace text-block timeline with horizontal timeline graphic. Four week markers (W1-W4), each with milestone text below.
- **Motion:** progress bar fills left-to-right across the four weeks on scroll-into-view, 2s duration. Each week's text block fades in as the progress bar reaches it.

**§6 Commercial model:**
- Pure copy section. Apply `fadeUpOnScroll`.

#### Motion spec — How A47 Works

| Element | Pattern | Trigger | Notes |
|---|---|---|---|
| Hero video | autoplay loop | onload | Same loop as Home |
| Flow visualization | pinned scroll (§5.5) | section enters viewport | 6 agents × scroll segments |
| Agent grid | fadeUp stagger | scroll-into-view | Same as Home |
| Compounding chart | drawSVG (§5.3) | scroll-into-view, once | New chart |
| Engagement timeline | progress fill | scroll-into-view, once | 2s left-to-right |
| All other sections | fadeUpOnScroll | scroll-into-view | Default |

#### Asset usage — How A47 Works

- `video/a47-hero-loop.mp4` — hero background
- All six agent marks (card + animated) — flow visualization + grid
- New `charts/compounding_moat.png` (commission — see Asset Generation Brief §13.2)
- Existing engagement timeline as illustration (commission if needed)

#### Acceptance — How A47 Works

- Flow section pins and unpins correctly; each agent activates as visitor scrolls.
- On mobile, flow becomes a regular non-pinned vertical scroll-through (six agents stacked).
- Compounding chart animates line-draw on scroll-into-view.
- Engagement timeline progress bar fills smoothly.

---

### 6.3 Pulse — `/how-it-works/pulse`

#### Current state
Text-only hero. Source list described in body copy ("News sites, RSS feeds…"). No UI mockups. Stats at bottom as plain text.

#### New treatment

**Hero (§hero):**
- **Centerpiece:** the Pulse animated mark (`marks/pulse-animated.mp4`) plays as a large standalone hero element. ~400×400px on desktop, centered above the headline. Autoplay muted, loop continuously.
- Headline below: "Take the pulse. Surface the signal."
- Subhead and primary CTA below that.

**§1 400+ sources:**
- Add a **logo grid of 18-24 recognized publications** — NYP, Al Jazeera, BBC News, FT, Bloomberg, plus 13-19 more (designer sources via URLs in Asset Generation Brief §12).
- Render in monochrome `#1A1A1A` on cream. 6-column grid on desktop, 3-column on mobile.
- Below the grid: subtitle "+ 380 more, monitored continuously."

**§2 What stands out, ranked:**
- Add a stylized UI mockup of a Pulse queue. Ranked story list, relevance score badges, trending velocity indicators, source count per story.
- Sits right of body copy at ~50% width.
- This is a designer build — marketing-grade mockup, doesn't have to mirror the real (proprietary) Trigger.dev UI.

**§3 Custom configuration:**
- Add a small stylized config panel mockup — toggles, sliders, beat categorizations.
- Sits below the body copy, centered, ~600px wide.

**§4 Direct pipeline to Verify:**
- Add the "you are here" agent flow strip (small horizontal flow with Pulse highlighted as current, Verify highlighted as next). Reusable component across all six agent pages.
- Six small mark icons in horizontal row with arrows between.

**Stats block:**
- 400+ sources, 24/7 ranking, < 1 min signal-to-queue. Apply countUp pattern.

#### Motion spec — Pulse

| Element | Pattern | Trigger | Notes |
|---|---|---|---|
| Hero animated mark | autoplay loop | onload | 4s seamless loop |
| Logo grid | fadeIn stagger | scroll-into-view | 60ms stagger, 6 across |
| Pulse queue mockup | fadeUp | scroll-into-view | Standard |
| Config panel mockup | fadeUp | scroll-into-view | Standard |
| "You are here" flow | mark fadeIn + arrow draw | scroll-into-view | Subtle, 600ms total |
| Stats counters | countUp (§5.2) | scroll-into-view, once | 1.2s |

#### Asset usage — Pulse

- `marks/pulse-animated.mp4` — hero
- All six `marks/*-inline.svg` — "you are here" flow
- 18-24 publication logos — sourced
- Pulse queue UI mockup — designer build
- Config panel UI mockup — designer build

#### Acceptance — Pulse

- Pulse animated mark plays continuously in the hero.
- Logo grid has at least 18 real publication logos, monochrome.
- Stylized UI mockups present and on-brand (cream + ink + rust accent).
- Stats animate on scroll.

---

### 6.4 Verify — `/how-it-works/verify`

#### Current state
Strongest visual on the page is the AI-hallucination chart. Hero is text-only. Three-checks section appears as numbered text columns (the empty card outlines that briefly flash on slow networks need fixing — see live-Chrome findings in the Visual Enhancement Brief §11.5).

#### New treatment

**Hero (§hero):**
- **Centerpiece:** the Verify animated mark (`marks/verify-animated.mp4`), large, centered. Same treatment as Pulse hero.
- Headline below: "Verified before it's written."

**§1 The question every editor has:**
- Keep the existing AI-hallucination chart. Pair with line-draw animation on scroll-into-view.
- Add a callout overlay below the chart: "**16%** of fact-checked claims involve AI-generated content — more than double the prior year." This restates the chart's headline so it lands.

**§2 Three checks (the verification pipeline):**
- Replace the numbered text columns with a **real diagram**:
  - Step 1: three small source documents converge toward a central claim node
  - Step 2: four model-judge nodes arranged around the central claim, each "voting" with a small badge
  - Step 3: a small horizontal bar chart of source credibility scores
- On scroll-into-view, each step animates in sequence: step 1 draws its convergence lines (700ms), step 2 model judges pop in one by one (400ms total), step 3 bar chart fills (800ms).
- Each step has body copy on the right.

**§3 Editor controls:**
- Add a stylized UI mockup of the editor's verification config panel. Min source count slider, credibility threshold dropdown, category-by-category review rules.

**§4 Audited not asserted:**
- Three stats — 0.1% manual correction, 400+ sources triangulated, 40 min cluster-to-publish.
- **Treatment upgrade:** these are the visual climax of the page. Make them HUGE — Fraunces 96px or larger, on a darker `--editorial-bg-warm` background section. Stat counters animate.

**§5 Verify standalone:**
- Add the CTA "Try Verify with a real story →" linking to the A47 Verify modal deep-link on a47news.ai. **URL confirmed available from A47** — Andre / Ali will provide the exact deep-link string (e.g., `a47news.ai/?verify=open` or similar) before build. Use as the CTA href; opens in a new tab.

#### Motion spec — Verify

| Element | Pattern | Trigger | Notes |
|---|---|---|---|
| Hero animated mark | autoplay loop | onload | 4s seamless loop |
| Hallucination chart | drawSVG (§5.3) + value popups | scroll-into-view, once | Bar heights animate, percentages count up |
| Verification pipeline | step-by-step animate | scroll-into-view, once | 3 steps in sequence, ~2.5s total |
| Editor config mockup | fadeUp | scroll-into-view | Standard |
| Climax stats | countUp + section bg darken | scroll-into-view, once | Background subtly darkens for emphasis |
| Verify CTA card | fadeUp | scroll-into-view | Standard |

#### Asset usage — Verify

- `marks/verify-animated.mp4` — hero
- `charts/ai_hallucination_growth.png` — §1 (existing)
- Three-checks diagram — designer build (significant work, this is a centerpiece)
- Editor config UI mockup — designer build
- "You are here" flow at bottom

#### Acceptance — Verify

- Three-checks diagram animates step-by-step on scroll-into-view.
- Climax stats appear at 96px+ on darker bg.
- "Try Verify" CTA deep-links to a47news.ai Verify modal.
- The pre-content card-outline flicker on slow networks (current bug) is resolved — SSR-render first paragraph in each card, or hide outline until paint.

---

### 6.5 Canvas — `/how-it-works/canvas`

#### Current state
Text-only hero ("One input. Seven formats. Seconds." headline is strong, keep). Three sections: three models, writes to your editorial, context not replacement.

#### New treatment

**Hero:**
- Centerpiece: `marks/canvas-animated.mp4`, large.
- Keep existing headline + subhead.

**§1 Three frontier models:**
- Add a **real visual**: three columns showing fragments of three different drafts of the same headline. After 2s, one column highlights (rust border) and rises forward — the chosen draft.
- Designer chooses the headline content; recommend using the same source story as the demo video (markets/financial story).

**§2 Writes to your Editorial:**
- Add a **before/after voice example**: two columns side by side. Left: generic AI-written paragraph. Right: the same content rewritten in a specific publication's voice (e.g., Daman Markets bilingual style, or The Information's terse style).
- Editorial team supplies the copy; designer styles the layout.

**§3 Context, not replacement:**
- Add three small icons: reporter, source, scoop. Hand-drawn line-art style matching the agent marks (single accent on one stroke).
- Use the icon set to visualize "what stays human" vs. "what Canvas does."

**§4 Story categories:**
- Replace text list with a tiled grid: 7 category tiles, each with a small representative icon. Story categories: breaking, explainer, feature, opinion, market wrap, podcast script, video script, alert, long read.

#### Motion spec — Canvas

| Element | Pattern | Trigger | Notes |
|---|---|---|---|
| Hero animated mark | autoplay loop | onload | 4s loop |
| Three-draft visual | text fade-in + highlight | scroll-into-view, once | 3s sequence |
| Before/after voice | fadeUp two columns | scroll-into-view | 200ms stagger |
| Icon set | fadeUp + stagger | scroll-into-view | 100ms between icons |
| Category tiles | fadeIn stagger grid | scroll-into-view | 80ms stagger |

#### Asset usage — Canvas

- `marks/canvas-animated.mp4` — hero
- Custom three-draft text visual — designer + editorial
- Before/after voice examples — editorial copy + designer layout
- Icon set (3 line-art icons) — designer commission
- Format category tiles (9 icons) — designer commission
- "You are here" flow at bottom

#### Acceptance — Canvas

- Three-draft visual demonstrates the "model selection" story clearly.
- Voice before/after example renders with real, contrasting copy (not lorem).

---

### 6.6 Editorial — `/how-it-works/editorial`

#### Current state
Text-only throughout. The four-dimension explanation (stance, audience, frame, recurring perspectives) is text bullets. The three-weeks-of-training timeline is text.

#### New treatment

**Hero:**
- Centerpiece: `marks/editorial-animated.mp4`, large.

**§1 Voice is the smallest dimension:**
- Replace text bullets with a **2×2 grid diagram**. Each quadrant = one dimension (Stance, Audience, Frame, Recurring perspectives) with a small icon, label, and 2-line description.
- Centerpiece between the quadrants: small text label "Voice" with subtitle "the dimension everyone else sells." Editorial captures the other four.

**§2 Three weeks of training:**
- Replace text-block timeline with horizontal timeline graphic (same component as How A47 Works §5). Three weeks, three milestones, progress bar fills on scroll.

**§3 Multiple voices under one masthead:**
- Add a visual hierarchy chart: at the top, "house voice" (large). Branching out below: smaller named voice profiles (e.g., "Senior columnist," "Junior reporter," "Markets beat"). Lines connect them.

**§4 Regional & multilingual:**
- Add a side-by-side language sample: the same article rendered in English, Arabic (RTL), and Urdu (RTL). Three short paragraphs side by side, each in its native script. Editorial supplies samples.

**§5 What Editorial replaces:**
- Add three small icons: style desk, senior editor review, new-hire training. Same line-art style as elsewhere.

#### Motion spec — Editorial

| Element | Pattern | Trigger | Notes |
|---|---|---|---|
| Hero animated mark | autoplay loop | onload | 4s loop |
| 2×2 dimensions diagram | quadrant fadeIn stagger | scroll-into-view | 150ms stagger |
| Three-week timeline | progress fill | scroll-into-view, once | Reusable component |
| Voice hierarchy chart | tree-draw cascade | scroll-into-view | Lines draw from top |
| Multilingual samples | fadeUp three columns | scroll-into-view | 200ms stagger |
| Replacement icons | fadeUp stagger | scroll-into-view | Standard |

#### Asset usage — Editorial

- `marks/editorial-animated.mp4` — hero
- 2×2 dimensions diagram — designer commission
- Three-week timeline component — reused
- Voice hierarchy chart — designer commission
- Multilingual article samples — editorial supplies copy
- Three line-art icons — designer commission

#### Acceptance — Editorial

- The 2×2 diagram makes the four dimensions feel like a system, not a list.
- Multilingual samples render correctly with proper RTL alignment for Arabic and Urdu.

---

### 6.7 Studio — `/how-it-works/studio`

#### Current state
Text-only. Format list is a 3-column text grid. "One input. Every format. Seconds." headline is strong, keep.

#### New treatment

**Hero:**
- Centerpiece: `marks/studio-animated.mp4`, large.

**§1 Every format your masthead ships:**
- This is the centerpiece visual on this page. **Build the seven-format tiles:**
  - Pick a single real story (use the demo video's story for consistency).
  - Render it as seven format mockups:
    - Article — styled article hero image with headline + dek + image
    - Video package — video frame with caption strip + waveform
    - Podcast cut — podcast cover + waveform
    - Newsletter — email screenshot, looks like a real publication newsletter
    - Carousel — Instagram carousel preview, 5 slides
    - Alert — phone lock screen with notification card
    - Long read — magazine spread (double-page treatment with pull quote)
- Layout: 2-4-1 or similar editorial composition. Don't grid them as 7 equal tiles.
- This is significant designer work. Plan for ~2 weeks across Studio + the other agent pages.

**§2 Input is whatever you have:**
- Add a row of input thumbnails: wire alert (small text block), PDF cover, URL (browser address bar), audio waveform, video frame, brief document.
- Caption: "Studio takes any of these."

**§3 Two modes — review or automate:**
- Add a small UI mockup of an editor's review queue. Two stories visible: one in "review mode" (with approve/edit/kill buttons), one in "automate mode" (with a "live" green indicator).

#### Motion spec — Studio

| Element | Pattern | Trigger | Notes |
|---|---|---|---|
| Hero animated mark | autoplay loop | onload | 4s loop |
| Seven-format tiles | sequential fadeIn from center | scroll-into-view | Center tile first, then radiating outward |
| Input thumbnails | fadeIn stagger | scroll-into-view | 80ms stagger |
| Review queue mockup | fadeUp | scroll-into-view | Standard |

#### Asset usage — Studio

- `marks/studio-animated.mp4` — hero
- Seven-format tile renderings — designer build (centerpiece)
- Input thumbnail row — designer
- Review queue UI mockup — designer
- "You are here" flow at bottom

#### Acceptance — Studio

- Seven-format tiles use a single real story rendered seven ways (not seven different stories).
- All seven formats are visually distinct and recognizable from across the page.

---

### 6.8 Press — `/how-it-works/press`

#### Current state
Text-only. Channel list (CMS, Newsletter, Push, Syndication, Social, Audio) as text. Stats placeholder.

#### New treatment

**Hero:**
- Centerpiece: `marks/press-animated.mp4`, large.

**§1 Built for the channels publishers use:**
- Replace text list with a **logo grid** of real third-party logos:
  - WordPress, Strapi (CMS row)
  - Mailchimp, Substack, Beehiiv (newsletter row)
  - Facebook, Instagram, TikTok, LinkedIn, X, YouTube (social row)
  - Apple Podcasts, Spotify, Google Podcasts (audio row)
- All in monochrome `#1A1A1A` on cream.
- Caption underneath: "Six channel categories. Forty-plus integrations supported."
- Optional: marquee scroll for the social row (§5.6) for visual interest.

**§2 Schedule or ship now:**
- Add a stylized calendar/queue UI mockup. Stories queued for distribution at different times across different channels. Color-coded by channel.

**§3 Approval routing:**
- Add a small flow diagram: single editor → publish | two-editor sign-off → publish | legal review → publish.

**Stats block:**
- 6 social channels, WordPress + Strapi + custom, 1 click, 0 reformatting. Counter animations.

#### Motion spec — Press

| Element | Pattern | Trigger | Notes |
|---|---|---|---|
| Hero animated mark | autoplay loop | onload | 4s loop |
| Channel logo grid | fadeIn stagger by row | scroll-into-view | 80ms stagger |
| Social row marquee | infinite scroll (§5.6) | onload | Optional |
| Calendar mockup | fadeUp | scroll-into-view | Standard |
| Approval flow diagram | fadeUp + lines draw | scroll-into-view | Lines after boxes |
| Stats counters | countUp (§5.2) | scroll-into-view, once | 1.2s |

#### Asset usage — Press

- `marks/press-animated.mp4` — hero
- Real third-party logos — designer sources from URLs in Asset Generation Brief §12
- Schedule UI mockup — designer build
- Approval flow diagram — designer build
- "You are here" flow at bottom

#### Acceptance — Press

- Real channel logos appear and are monochrome.
- Stats animate.

---

### 6.9 Solutions: News & Publishing — `/solutions/news-publishing`

#### Current state
Hero text-only. Engagement timeline as text. Anonymized engagements as list. Pull quote slot currently has placeholder (per Customer Copy Update Brief, replaced with stats callout).

#### New treatment

**Hero:**
- No video here (reserve hero video for Home + How A47 Works). Just headline + subhead + primary CTA on cream background.
- Add a thin contextual visual at right of hero: small newsroom-decline chart preview (or a subtle illustration).

**§1 The problem:**
- Embed the existing newsroom-decline chart at full-width (same as Home §2). Same line-draw motion.

**§2 What A47 runs for your newsroom:**
- Add small icons (4 icons): monitoring, production, house style enforcement, distribution. Line-art consistent with agent marks.

**§3 Typical engagement:**
- Reuse the engagement timeline component from How A47 Works §5. Four weeks, progress fill on scroll.

**§4 In pilot with:**
- Replace placeholder pull quote with stats callout (per Customer Copy Update Brief Update 4 Option A):
  - **50,000+** stories shipped on a47news.ai. **0.1%** manual correction across **400+** sources monitored.
  - *"We bet our own newsroom on it."*
- Treatment: warm cream callout box, large stats in Fraunces with counter animation, italic close.
- Below the stats: small "References available under NDA" line.

#### Motion spec — News & Publishing

| Element | Pattern | Trigger | Notes |
|---|---|---|---|
| Newsroom chart | drawSVG (§5.3) | scroll-into-view, once | Reused from Home |
| 4 icons | fadeUp stagger | scroll-into-view | 100ms stagger |
| Engagement timeline | progress fill | scroll-into-view, once | Reused |
| Stats callout | countUp + fadeUp | scroll-into-view, once | Box scales in subtly |

#### Asset usage — News & Publishing

- `charts/newsroom_decline.png` — existing
- 4 line-art service icons — designer commission
- Engagement timeline component — reused

#### Acceptance — News & Publishing

- Chart animates on scroll.
- Stats callout replaces the old placeholder; counter animates.

---

### 6.10 Solutions: OTT & Streaming — `/solutions/ott-streaming`

#### Current state
Hero text-only. Customer copy now live: Myco named, scope statement populated (per Customer Copy Update Brief).

#### New treatment

**Hero:**
- Headline ("Every show. Thirty pieces of content. Thirty seconds.") + subhead + primary CTA.
- Right of hero: contextual visual — recommend a small horizontal strip showing "1 episode → 30 thumbnails" as a tiny illustrated flow.

**§1 The problem:**
- Pure copy. Apply `fadeUpOnScroll`.

**§2 How A47 runs your content surround:**
- Add 4 small icons (one per sub-point: episode → assets, in your platform's voice, per-show per-talent, across every distribution surface). Same line-art style.

**§3 Typical engagement:**
- Apply `fadeUpOnScroll`. No new visuals.

**§4 Proof:**
- Replace text-only "In paid pilot with Myco" with:
  - **Myco logo** at the top (large, monochrome).
  - **Scope statement** (already shipped per Customer Copy Update Brief): "Myco runs A47 across its sports streaming platform…"
  - **Pull quote** below in callout treatment: *"Thanks for your support during ICC CWC. Just like ICC, we'd like to automate the posts for the PSL season as well."* — Abdul Rehman, Marketing, Myco
  - **Representative visual:** a still or 3-second loop from the ICC × Myco AI Anthem video (provided in `Recent Works` folder). If looped, autoplay muted.

#### Motion spec — OTT & Streaming

| Element | Pattern | Trigger | Notes |
|---|---|---|---|
| Hero illustrated flow | fadeUp | onload | Subtle |
| 4 icons | fadeUp stagger | scroll-into-view | 100ms stagger |
| Myco proof section | fadeUp + scale-in on logo + quote | scroll-into-view | Layered |
| Customer visual | autoplay loop OR static | onload | Depends on whether you have the ICC anthem loop |

#### Asset usage — OTT & Streaming

- Myco logo (monochrome)
- **ICC × Myco AI Anthem video — confirmed available** (provided by A47, in the asset pack). Extract a 3-second seamless loop for the proof section background, or use a still frame if loop quality isn't acceptable. Autoplay muted, loop continuously.
- Designer commission: hero illustrated mini-flow ("1 episode → 30 thumbnails")

#### Acceptance — OTT & Streaming

- Myco logo renders (not text).
- Pull quote appears in callout box.
- Customer visual is present (still or loop).

---

### 6.11 Solutions: Financial & Trade Media — `/solutions/financial-trade`

#### Current state
Hero text-only. Customer copy now live: Daman Markets + MENA Fintech named, scope statements populated.

#### New treatment

**Hero:**
- Headline ("Faster than the wire. Deeper than the desk.") + subhead + primary CTA.
- Right of hero: small story-minute illustration — could be a stylized clock with "story-minute" markers.

**§1 The problem:**
- Pure copy. Apply `fadeUpOnScroll`.

**§2 How A47 runs a markets desk:**
- Add 4 small icons (verification, production, house voice, distribution). Same icon set as elsewhere.

**§3 Compliance & editorial standards:**
- Pure copy. Apply `fadeUpOnScroll`.

**§4 Proof:**
- Two stacked customer entries:
  - **Daman Markets** — logo at top, scope statement, **representative visual:** screenshot of a published bilingual market analysis article on Daman's CMS (designer captures with permission, frame in a clean browser chrome mockup).
  - **MENA Fintech Association** — logo at top, scope statement, **representative visual:** screenshot of menafintech.org homepage with several A47-published stories visible (designer captures from live site).
- Stacked vertically with hairline divider between.

#### Motion spec — Financial & Trade Media

| Element | Pattern | Trigger | Notes |
|---|---|---|---|
| Hero illustrated clock | fadeUp + slow rotate | onload | Very subtle, ambient |
| 4 icons | fadeUp stagger | scroll-into-view | 100ms |
| Customer logos | fadeIn | scroll-into-view | Standard |
| Article screenshots | fadeUp + scale-in (browser chrome) | scroll-into-view | 600ms |

#### Asset usage — Financial & Trade Media

- Daman Markets logo (monochrome)
- MENA Fintech logo (monochrome)
- **Daman Markets article screenshot — permission cleared.** Designer captures a representative published bilingual article from Daman's CMS, frames in clean browser chrome mockup. Capture at 2× retina for crispness.
- **MENA Fintech homepage screenshot — permission cleared.** Designer captures `menafintech.org` homepage at full width, frames in clean browser chrome mockup. Capture at 2× retina.
- Small clock illustration — designer commission

#### Acceptance — Financial & Trade Media

- Both customer logos render.
- Article screenshots embedded in browser chrome mockups.
- Two customer entries stack with visual divider.

---

### 6.12 Customers — `/customers`

#### Current state
Customer copy now filled in (per Customer Copy Update Brief). Cards are text-only — no logos, no representative work visuals. Stats are plain text.

#### New treatment

**Hero:**
- Headline + subhead. No major changes.
- Subtle ambient motion in background (very minimal — same as Home §9 final CTA).

**§1 Named partners — full visual rebuild:**

Each of the four customer cards becomes a richer case study tile:

- **Customer logo** at the top (large, monochrome — `~60px tall`)
- **Engagement kicker** below logo (rust UPPERCASE 13px — already in place per Customer Copy Update Brief)
- **Body paragraph** (already in place)
- **Outcome line** in heavier weight (already in place)
- **Representative visual** — NEW (all four confirmed available):
  - **Myco** — ICC × Myco AI Anthem video (provided by A47). Use a 3-second seamless loop, autoplay muted.
  - **Daman Markets** — screenshot of a published bilingual market analysis article. Customer permission cleared. Designer captures + frames in browser chrome mockup.
  - **MENA Fintech** — screenshot of menafintech.org homepage. Customer permission cleared. Designer captures + frames in browser chrome mockup.
  - **Timebeam** — Timebeam brand spot video (provided by A47). Use a 3-second seamless loop or a still frame at peak moment, designer's call based on which feels cleaner in a card context.
- **CTA** at bottom of each card: "Read the case study →" *(Phase 2 — link only when full case studies exist; for now, this CTA points to /contact)*

**§2 Anonymized engagements:**
- Replace text list with a **stylized minimal world map**. Outline-only world, no cartography detail. Four highlighted regions: GCC, South Asia, UK, Global. Each region gets a small dot with a label revealing on hover.
- Mobile: skip the map, use the existing list.

**§3 The live a47news.ai newsroom:**
- Same treatment as Home §5: stats counter animation on left + live a47news.ai iframe embed on right.
- Add a high-fidelity screenshot of a47news.ai homepage as the hero image of this section, with the iframe embed underneath.

**§4 What these numbers mean:**
- Replace text comparison with a **simple bar chart** (see Asset Generation Brief §13.3):
  - Two bars: "Traditional newsroom (30-100+ FTEs)" vs "A47-run (0 editorial FTEs)"
  - Dramatic delta is the visual.
- Chart line-draws on scroll-into-view.

**§5 Final CTA:**
- Full-bleed treatment matching Home §9.

#### Motion spec — Customers

| Element | Pattern | Trigger | Notes |
|---|---|---|---|
| Hero ambient | particle field | onload | Very subtle |
| Customer cards | fadeUp 2×2 grid | scroll-into-view | 150ms stagger |
| World map | fadeIn + region dots pulse | scroll-into-view | Subtle |
| Live newsroom iframe | scaleIn (§4.4) | scroll-into-view | Standard |
| Stat counters | countUp (§5.2) | scroll-into-view, once | 1.2s |
| Headcount chart | drawSVG (§5.3) | scroll-into-view, once | Bar fills upward |
| Final CTA | particle field | onload | Same as Home |

#### Asset usage — Customers

- All four customer logos (monochrome)
- Customer representative visuals (all four confirmed):
  - Myco — ICC × Myco AI Anthem video loop (3s)
  - Daman Markets — bilingual article screenshot (capture + browser chrome frame, permission cleared)
  - MENA Fintech — homepage screenshot (capture + browser chrome frame, permission cleared)
  - Timebeam — Timebeam brand spot video (3s loop or still)
- World map illustration — designer commission
- `charts/headcount_comparison.png` — commission (Asset Gen Brief §13.3)
- a47news.ai live iframe embed (desktop) + static screenshot fallback (mobile — see §4.4)

#### Acceptance — Customers

- Each customer card has logo + visual + scope + outcome + CTA.
- World map highlights four regions cleanly.
- Headcount comparison chart renders and animates.
- Stats counter and live iframe both work.

---

### 6.13 Company — `/company`

#### Current state
Hero text-only. Founder section is text-only (Ali + Andre with bios). No portraits. Why-now and Dubai-Karachi (now KL) sections are text.

#### New treatment

**Hero:**
- Optional: founder portrait of both Ali + Andre together (`portraits/founders-together.jpg`) as hero image, right-aligned at ~40% width. Hero copy at left.
- Alternative if no together-portrait: hero text-only with a small editorial quote pull-out below.

**§1 Why now:**
- Three numbered points. Each gets a small line-art icon (model quality, newsroom economics, hallucination as choke point).
- Apply `fadeUpOnScroll` with 200ms stagger per point.

**§2 Founders — full rebuild:**

Replace text-only founder section with two founder cards side-by-side:

- **Each card:**
  - Founder portrait (`portraits/ali-portrait.jpg` / `portraits/andre-portrait.jpg`) — 4:5 ratio, ~400×500px on desktop
  - Name and title in Fraunces SemiBold 24px below portrait
  - Bio paragraph in Inter Regular 16px
  - Optional: small LinkedIn icon linking to profile
- **Treatment:** card background `--editorial-bg-warm`, border 1px `--editorial-rule`, padding 32px, rounded 8px

**§3 Why Dubai, why Kuala Lumpur:**
- Add a small map illustration: two dots (Dubai + Kuala Lumpur) connected by a thin line. Both monochrome line-art.
- Body copy alongside.

**§4 What we believe:**
- Pure copy section. The three declarations should be styled larger (Fraunces SemiBold 28px each) with generous spacing between. Each fades in on scroll with 300ms stagger.

**§5 Hiring:**
- Pure copy. If roles are open, the "We're hiring →" link links to the careers section (or external job board if used).

#### Motion spec — Company

| Element | Pattern | Trigger | Notes |
|---|---|---|---|
| Hero portrait (if used) | parallax (§5.4) | onload | Subtle |
| Why-now icons | fadeUp stagger | scroll-into-view | 200ms stagger |
| Founder cards | fadeUp + portrait scale-in | scroll-into-view | 100ms stagger between cards |
| Dubai-KL map | fadeIn + line draw | scroll-into-view | Line from Dubai to KL animates |
| What we believe | fadeUp 3 lines | scroll-into-view | 300ms stagger |

#### Asset usage — Company

- `portraits/ali-portrait.jpg` — founder card
- `portraits/andre-portrait.jpg` — founder card
- `portraits/founders-together.jpg` (optional) — hero
- 3 line-art icons (why-now) — designer commission
- Map illustration — designer commission

#### Acceptance — Company

- Both founder portraits render at high quality.
- Bios match the locked copy (per Website Implementation Brief).
- Map illustration is on-brand (line-art, monochrome).

---

### 6.14 Contact — `/contact`

#### Current state
Hero text-only. Two-column layout already in place (Book a paid pilot | Email Ali). Form fields exist.

#### New treatment

**Hero:**
- No major changes. Hero text + subhead.

**§1 Two columns:**
- Already in place. Apply `fadeUpOnScroll` to each column.
- **Cal.com embed** — embed the cal.com booking widget directly in the left column (Pilot booking column) rather than just linking to it. **Embed snippet confirmed and available from A47** — use Cal.com's official embed code targeting `https://cal.com/alirizvi-a47/30min`. Render with `theme="light"` and brand color override to match the site (rust `#B8451E` for the primary button inside the widget).

**§2 Where we are:**
- Add a small visual: two dots (Dubai + KL) on a minimal world outline — same component as Company §3. Reused.

**§3 General form:**
- Already in place. Add subtle micro-interactions:
  - Input focus: border shifts to `--editorial-rust` with 200ms transition
  - Required field validation: red asterisk pulses subtly if user tries to submit empty
  - Submit success: form fades out, success message fades in with confirmation copy

#### Motion spec — Contact

| Element | Pattern | Trigger | Notes |
|---|---|---|---|
| Two columns | fadeUpOnScroll | scroll-into-view | 100ms stagger |
| Cal.com embed | scaleIn | onload | Subtle |
| Map (reused) | reused from Company | scroll-into-view | Standard |
| Form inputs | focus border transition | user input | 200ms |
| Submit success | crossfade form → confirmation | on submit | 400ms |

#### Asset usage — Contact

- Map illustration (reused from Company §3)
- Cal.com embed (iframe from cal.com)

#### Acceptance — Contact

- Cal.com booking widget embedded inline (not just a link).
- Form submits and shows confirmation state.
- All micro-interactions feel responsive.

---

<a id="07"></a>
## 7. Performance + accessibility budget

The site must remain fast and accessible despite the new motion + video assets.

### 7.1 Performance budget

| Metric | Target | Notes |
|---|---|---|
| Initial JS bundle | < 200KB gzipped | GSAP core + ScrollTrigger is ~70KB. Budget allows for the site's own JS. |
| Initial page weight (Home) | < 1.5MB total | Including hero loop video (which is ~4MB but lazy-loaded via `<video preload="metadata">`) |
| Largest Contentful Paint | < 2.5s | Hero text appears immediately; video can load progressively |
| Cumulative Layout Shift | < 0.05 | Reserve space for the iframe, video, and counter elements |
| Time to Interactive | < 4s | Critical especially on mobile |

### 7.2 Video loading strategy

- **Hero loop:** `<video preload="metadata" autoplay muted loop playsinline poster="...">`. The poster frame shows immediately; video loads in background and starts playing when ready. On data-saver mode (`prefers-reduced-data: reduce` or Save-Data header), skip the video entirely and just show the poster.
- **Demo modal video:** lazy-load. Only request the video when the user clicks "Watch the demo." Use `preload="none"` initially.
- **Agent animated marks (in grid):** lazy-load with intersection observer. Only request the animated MP4 when the card scrolls into view OR on hover. Static SVG renders immediately.

### 7.3 GSAP loading

- Load GSAP + ScrollTrigger from CDN with `defer`. Initialize after DOMContentLoaded.
- Don't load on `prefers-reduced-motion` users; for them, set all initial states to "end state" via CSS and skip the JavaScript.

### 7.4 Accessibility

- All videos have a `<track>` for captions (provide caption files for the 90s demo VO).
- The animated agent marks have `role="img"` and `aria-label` describing the agent.
- All interactive elements meet WCAG AA contrast.
- Sticky CTA button has `aria-label="Book a paid pilot — opens scheduling"`.
- Modal traps focus when open; Esc closes; click outside closes.
- Form fields have associated `<label>` elements (not just placeholders).
- `prefers-reduced-motion: reduce` disables all motion. End states render immediately.

---

<a id="08"></a>
## 8. 5-week phased plan

The work ships in independent phases. The site never goes dark.

### Week 1 — Foundation + highest-impact pages

Goal: the home page and the two highest-impact secondary pages show the new asset pack.

- Implement global motion patterns library (§5) as reusable utilities
- Implement sticky CTA (§4.1)
- Update top nav CTA label (§4.2)
- Update footer (§4.3)
- Replace text-rendered customer logos with actual logos site-wide (§4.6)
- **Home page** full revamp (§6.1): hero loop, demo modal, six-agent grid, stat counters, chart animation, live iframe, founder portraits, final CTA
- **Customers page** full revamp (§6.12): logos, visuals per customer, world map, stats animation, chart, iframe
- **Company page** full revamp (§6.13): founder portraits, why-now icons, KL map, what we believe styling

Ship at end of week. Site looks visibly different on the three pages where most traffic lands.

### Week 2 — Six agent pages

Goal: every agent page now has its animated mark + custom visuals.

- **How A47 Works** (§6.2): hero loop reuse, pinned-scroll flow visualization, agent grid, compounding chart, engagement timeline
- **Pulse** (§6.3): hero animated mark, logo grid, queue mockup, config panel
- **Verify** (§6.4): hero animated mark, hallucination chart animation, three-checks diagram, climax stats, deep-link CTA
- **Canvas** (§6.5): hero animated mark, three-draft visual, before/after voice, icon set, category tiles
- **Editorial** (§6.6): hero animated mark, 2×2 dimensions diagram, three-week timeline, voice hierarchy, multilingual samples
- **Studio** (§6.7): hero animated mark, seven-format tiles (centerpiece work), input thumbnails, review mockup
- **Press** (§6.8): hero animated mark, channel logo grid, schedule mockup, approval flow, stats animation

Ship at end of week. All product pages now have visual depth.

### Week 3 — Solution pages

Goal: the three vertical solution pages match the agent-page polish level.

- **News & Publishing** (§6.9): chart reuse, service icons, timeline reuse, stats callout (replaces placeholder)
- **OTT & Streaming** (§6.10): hero illustration, service icons, Myco proof section with logo + quote + visual
- **Financial & Trade Media** (§6.11): hero illustration, service icons, two-customer proof section with logos + article screenshots

Ship at end of week. All solution pages now have customer proof + visuals.

### Week 4 — Contact + polish pass

Goal: complete the remaining page and do a global polish pass.

- **Contact page** (§6.14): cal.com embed, map (reused), form micro-interactions
- Cross-page polish: voice rules check, motion timing consistency, mobile QA, screen reader QA, prefers-reduced-motion QA
- Performance optimization pass: video preload settings, lazy-load tuning, GSAP defer
- SEO meta tag check (per Implementation Brief §9)

### Week 5 — QA, revisions, and final ship

Goal: ship-ready quality.

- Cross-browser QA: Chrome, Safari, Firefox, mobile Safari, mobile Chrome, Edge
- Performance check vs. budget (§7.1)
- Accessibility audit (axe-core or similar)
- Final design review pass with Ali + Andre
- Revision round on items flagged
- Ship

---

<a id="09"></a>
## 9. Acceptance criteria — site-wide

The revamp is complete when:

1. **Home page** has the 15s hero loop autoplaying, the "Watch the demo" modal working with the 90s video, six-agent grid with hover-animated marks, stat counters animating on scroll, live a47news.ai iframe embedded, founder portraits in the team section, customer logos rendering (not text), and sticky CTA appearing on scroll.
2. **Every agent page** has its animated mark playing in the hero, custom visuals (mockups, diagrams) appropriate to the agent, stats animating on scroll, and the "you are here" agent flow strip at the bottom.
3. **Every solution page** has at least one customer logo, customer scope copy (already shipped per Customer Copy Update Brief), and a representative visual or proof element.
4. **Customers page** has all four customer cards with logo + scope + outcome + representative visual, world map of anonymized engagements, live a47news.ai iframe, and the headcount comparison chart.
5. **Company page** has both founder portraits, why-now icons, Dubai-KL map, and the "what we believe" declarations styled large.
6. **Contact page** has the cal.com booking widget embedded inline (not just a link), map (reused from Company), and form micro-interactions.
7. **All animations** respect `prefers-reduced-motion: reduce`.
8. **All videos** have appropriate preload strategies (hero: metadata, demo modal: none until click, animated marks: lazy-load on view/hover).
9. **All interactive elements** meet WCAG AA contrast and have appropriate ARIA labels.
10. **Performance** stays within budget (§7.1) on a 4G mobile connection.

---

<a id="10"></a>
## 10. Open items + contacts

### 10.1 Open items — RESOLVED

All six items from the original brief are now resolved. Status as of May 2026:

| # | Item | Status | Notes |
|---|---|---|---|
| 1 | A47 Verify modal deep-link URL | ✅ **Available** | A47 will provide the exact URL string before build (Verify page §5 CTA). |
| 2 | a47news.ai iframe approval | ✅ **Approved with mobile fallback** | Desktop embeds the live iframe with `loading="lazy"`. Mobile (< 1024px) uses a static screenshot + "Visit the live newsroom →" CTA instead — see updated §4.4 for the mobile strategy. |
| 3 | ICC × Myco AI Anthem video | ✅ **Ready** | Provided by A47, in the asset pack. Used on OTT page §4 + Customers page Myco card. Extract a 3s seamless loop for the card context. |
| 4 | Timebeam brand spot | ✅ **Ready** | Provided by A47, in the asset pack. Used on Customers page Timebeam card. Use a 3s loop or still frame (designer's call). |
| 5 | Daman Markets + MENA Fintech screenshots | ✅ **Permission cleared** | Customer permission granted. Designer captures + frames in clean browser chrome mockups for the Customers page + Financial & Trade Media solution page. Capture at 2× retina. |
| 6 | Cal.com embed snippet | ✅ **Confirmed** | A47 has the official embed snippet for `https://cal.com/alirizvi-a47/30min`. Use Cal.com's `embed.js` with `theme="light"` and the rust brand color override. |

Nothing remains blocking. The full revamp is good to start.

### 10.2 Contacts

**Primary point of contact:**

- **Andre Teow** — Co-founder & CPO
- Email: andre@a47.ae
- Best for: visual direction, motion specs, scope questions, design feedback

**Senior approval:**

- **Ali Rizvi** — Co-founder & CEO
- Email: ali@a47.ae
- Best for: final sign-off, customer permissions, contract questions

**Question protocol:**

- Quick questions — Slack / email Andre directly. Expect same-day response.
- Directional questions or scope changes — written email to Andre, cc Ali, within 24 hours.
- Don't guess on ambiguity — ask. Better to clarify in an hour than work for a day on the wrong assumption.

### 10.3 Companion documents

If you need to reference these:

- **Master design system** (`DESIGN.md`) — color, type, spacing, components (both surfaces). Source of truth for visual decisions.
- **A47 Customer Copy Update Brief** — locked copy for customer cards and solution pages. Don't re-edit.
- **A47 Asset Generation Brief** — prompts and asset URLs (for any additional assets you need to commission).
- **A47 Motion Assignment Brief** — for the 15s loop and 90s demo video (already produced and delivered).
- **A47 Website Implementation Brief** — original page-by-page structural spec.

If anything in those briefs contradicts this one, **this brief wins** — update them as you go.

---

*— A47 Website Visual Revamp Brief · Revamp v2 · May 2026 · Confidential*
