# A47 Media — Master Design System

> **Audience**: AI coding agents. This document is purely prescriptive — use these values for **all** UI work across the entire app. It is the single source of truth.
> **Supersedes**: the brand spec (`docs/A47_Design_System.md`), the marketing-editorial system (`DESIGN-MARKETING.md`), the prior product `DESIGN.md`, and the v2.0 dual-palette master. All are consolidated here.
> **Stack**: Next.js 16 App Router + React 19 + Tailwind CSS + shadcn/ui (new-york) + Radix + Lucide. GSAP + Framer Motion for marketing motion. Class merging: `cn()` from `@/lib/utils`.
> **Theme**: Light mode only. Dark-mode CSS variables exist in `globals.css` but are not actively used. Do not add `dark:` variants unless explicitly requested.

---

## 0. How to use this document

A47 now ships **one design system** — the **Editorial system** set on the live marketing site at `a47media.com`. It governs **every surface**: the marketing site *and* the product (dashboard, mission-control, workspaces, auth). There is no second palette. The coral/navy "Brand palette" that previously governed the product is **retired** (it survives only as a logo-export asset — see §2).

The two surfaces differ in **density and posture**, never in palette or type:

### Generated client carousel contract

Client carousel exports are governed by the selected client reference carousel, not the A47 product
palette above. Preserve one shared system (palette, typography, spacing, mark/divider, progress), but
extract distinct positional archetypes from the reference slides. A cover, image-plus-explanation
middle slide, evidence/receipt slide, and close may use different geometry while remaining visibly
one carousel. Never force every image-bearing slide through the cover layout.

| You are building… | Surface | Posture | Governing sections |
|---|---|---|---|
| Every route under `src/app/(marketing)/` (`/`, `/how-it-works`, `/solutions/*`, `/customers`, `/company`, `/contact`, `/investors`) | **Marketing** | Magazine: design *is* the product. Big type, generous air, one signature motion per section. | §3, §4.3, §5, §6.1, §7.1, §8 |
| `/dashboard/**`, `/mission-control`, `/w/[workspaceId]/**`, `/auth/**` | **Product** | Utility: design *serves* the operator. Denser, faster, more information per screen — but the same cream/ink/rust palette, the same Fraunces + Inter, the same flat hairline surfaces. | §3, §4.2, §6.2–§6.3, §7.2–§7.5, §8, §10 |

**The rule:** same ink on the same cream, same rust accent, same hairline borders, whether the visitor is *reading* (marketing) or *operating* (product). The product is a newsroom tool that looks like it belongs to a publication, not a SaaS dashboard.

---

## 1. Foundations

### 1.1 The brand in one paragraph

A47 Media is the **agentic newsroom for digital publishers**. We don't sell software — we run a publisher's content operation on a team of six AI agents: source to verified, on-brand, multi-format story at $0.20 each, with no editors in the loop. The brand reflects this: editorial restraint over SaaS hype, magazine polish over startup color confetti, calm confidence over performative noise. Every surface — the marketing site *and* the operator's dashboard — should read as **a publication that happens to ship a product**, never as a product that happens to have a marketing site.

### 1.2 The single-palette principle (the organizing rule)

A47 lives in **one visual register: Editorial.** Warm cream, near-black ink, a single rust accent. Restrained, mature, magazine-grade.

- **Cream + ink** carry every surface. The off-white page, the white cards, the near-black type and line-art.
- **Rust is the only saturated color.** Reserved for primary CTAs, active states, eyebrow/kicker labels, top rules, and chart emphasis. Nowhere else. If a second accent is unavoidable (a secondary chart series), it is **teal**, used sparingly.

There is no coral, no navy, no SaaS blue in the UI. **Rust earns its saturation by being rare.** If two things on a screen are rust, one of them is wrong.

**Rule of thumb:** ask "would this appear in a serious magazine or annual report?" If yes, it belongs. A drop shadow, a gradient, a second bright color, a glassy blur — none of those appear in a magazine.

### 1.3 Design principles

Apply in this order when something feels off:

1. **Editorial over SaaS.** Marketing: would this appear in a magazine? Product: does this make the operator faster and more in control *without* breaking the magazine feel?
2. **Service over software.** Every visual should communicate what A47 does for the publisher, not how the software works.
3. **Specifics over decoration.** A real number, a real logo, a real story beats a stock photo or a gradient every time.
4. **Restraint over reach.** One accent (rust) per composition. One animation per section. One CTA per viewport. Empty space is a feature.
5. **Faces and proof.** Publisher buyers buy from operators they can see and customers they can name. Show both wherever possible.

---

## 2. Logo & identity

The wordmark is "A47" set in a custom geometric sans with characteristic angled cuts, paired with "Media" below in a related sans at lighter weight.

**Locked variations:** **Stacked** ("A47" above, "Media" below) — default for avatars, square crops, social, deck titles, print covers. **Inline** ("A47 Media" on one line) — for nav bars, email signatures, footer, video lower-thirds.

**Color variations:**
- **Editorial-mono (default, both surfaces):** entire wordmark in Near-Black (`#1A1A1A`) on warm cream. This is the **in-app default everywhere** — marketing nav, product sidebar, longform pieces, magazine-grade docs.
- **Brand-light (export asset only):** "A47" in legacy Coral (`#ED2740`), "Media" in legacy Navy (`#1A1D34`), on white. **Retired from in-app UI.** Retained only for external contexts that require the legacy brand mark (third-party avatars, partner decks, press kits that pre-date the editorial system).
- **Brand-dark (export asset only):** "A47 Media" in white on Coral. Same retired status — export contexts only.

**Clear space:** equal to the height of the "M" in "Media" on all four sides. **Minimum sizes:** digital 24px (stacked) / 16px (inline); below that, swap to the "A47" monogram alone.

**Don'ts:** no recoloring, no reproportioning A47 vs Media, no recreating in another font, no effects (shadow / glow / bevel / gradient / outline), no rotation/skew/distortion, no placement over busy imagery.

---

## 3. Color system

**One palette, used everywhere.** The product consumes it through shadcn semantic tokens (§3.2); the marketing site consumes the raw `--editorial-*` tokens directly. Both resolve to the same hex values.

### 3.1 Editorial palette (the only palette)

Used on every surface. Intentionally restrained — the whole app should look like an annual report from a serious publication. **Warm rust is the only saturated color**, reserved for primary CTAs, active states, eyebrow labels, top rules, and chart emphasis.

| Token | CSS Variable | Hex | Tailwind | Usage |
|---|---|---|---|---|
| Background | `--editorial-bg` | `#F9FAFB` | `bg-editorial-bg` | Default page surface — slightly cool off-white |
| Callout / warm | `--editorial-callout` | `#F4F1EA` | `bg-editorial-callout` | Alternate section bg, pull-quotes, warm callouts, hover surfaces |
| Ink | `--editorial-ink` | `#1A1A1A` | `text-editorial-ink` | Primary text, headlines, mark line-art, the dark sidebar |
| Muted | `--editorial-muted` | `#7A7A7A` | `text-editorial-muted` | Secondary text, captions, source citations, placeholders |
| Rule | `--editorial-rule` | `#D0D0D0` | `border-editorial-rule` | Hairline borders, dividers, card borders |
| Rust | `--editorial-rust` | `#B8451E` | `bg-editorial-rust`, `text-editorial-rust` | Primary CTA, active states, eyebrow accent, top rules, chart emphasis |
| Rust hover | `--editorial-rust-hover` | `#9A3818` | `hover:bg-editorial-rust-hover` | Pressed/hover on rust elements (≈6% darken) |
| Teal | `--editorial-teal` | `#0E4A5C` | `text-editorial-teal` | Tertiary accent, secondary chart series — use sparingly |
| White | — | `#FFFFFF` | `bg-card` | Card surfaces sit on the off-white bg, divided by hairline rules |

**Color rules (everywhere):**
- **Rust is the only saturated color.** Primary CTA, active nav item, eyebrow labels, top rules on cards, chart emphasis, focus rings. Nowhere else.
- **Body text is `text-editorial-ink/85`** (marketing) / `text-foreground` resolving to ink (product). Reserve full ink for headlines, key spans, ink-on-callout pull quotes.
- **No raw Tailwind colors** (`bg-red-500`, `text-gray-*`, `bg-white`, `text-black`, `bg-blue-600`). Always use editorial tokens (marketing) or semantic tokens (product). The status palette (§3.3) is the only functional exception.
- **No legacy brand tokens** (`--a47-red`, `--a47-navy`, `--marketing-red`, `bg-[#ED2740]`, `bg-[#1A1D34]`) anywhere. They are aliased to editorial values during migration but must not be introduced in new code.
- **Never put two `bg-editorial-callout` sections adjacent** on marketing — alternate `bg-editorial-bg` / `bg-editorial-callout` for the magazine-spread rhythm.

### 3.2 Product semantic tokens (shadcn)

The product consumes shadcn semantic tokens (HSL triplets in `globals.css`). Every token now resolves to an **editorial** value, so the entire dashboard renders in the editorial palette automatically. Use the Tailwind class, never a raw hex.

| Token | CSS Variable | HSL | Hex | Tailwind | Usage |
|---|---|---|---|---|---|
| Background | `--background` | `210 20% 98%` | `#F9FAFB` | `bg-background` | Page background (editorial bg) |
| Foreground | `--foreground` | `0 0% 10%` | `#1A1A1A` | `text-foreground` | Default body text (ink) |
| Card | `--card` | `0 0% 100%` | `#FFFFFF` | `bg-card` | Card surfaces on the off-white page |
| Card foreground | `--card-foreground` | `0 0% 10%` | `#1A1A1A` | `text-card-foreground` | Text on cards |
| Primary | `--primary` | `15 72% 42%` | `#B8451E` | `bg-primary` / `text-primary` | CTAs, links, active states, accent (rust) |
| Primary hover | `--primary-dark` | `15 73% 35%` | `#9A3818` | `hover:bg-primary/90` | Hover/pressed on primary |
| Primary foreground | `--primary-foreground` | `0 0% 100%` | `#FFFFFF` | `text-primary-foreground` | Text on rust backgrounds |
| Secondary | `--secondary` | `0 0% 10%` | `#1A1A1A` | `bg-secondary` / `text-secondary` | Ink surfaces, sidebar, dark sections |
| Secondary foreground | `--secondary-foreground` | `40 30% 96%` | `#F9FAFB` | `text-secondary-foreground` | Cream text on ink surfaces |
| Muted | `--muted` | `40 14% 93%` | `#EFEDE7` | `bg-muted` | Subtle warm backgrounds, disabled |
| Muted foreground | `--muted-foreground` | `0 0% 48%` | `#7A7A7A` | `text-muted-foreground` | Secondary text, placeholders |
| Accent | `--accent` | `40 30% 94%` | `#F4F1EA` | `bg-accent` | Subtle hover surfaces (warm callout), NOT a saturated accent |
| Accent foreground | `--accent-foreground` | `0 0% 10%` | `#1A1A1A` | `text-accent-foreground` | Text on accent hover |
| Destructive | `--destructive` | `348 85% 46%` | `#DA1241` | `bg-destructive` | Errors, deletions (functional red, distinct from rust) |
| Border | `--border` | `0 0% 82%` | `#D0D0D0` | `border` | Default hairline borders (editorial rule) |
| Input | `--input` | `0 0% 82%` | `#D0D0D0` | — | Input borders |
| Ring | `--ring` | `15 72% 42%` | `#B8451E` | `ring-ring` | Focus rings (rust) |
| Radius | `--radius` | — | `0.375rem` (6px) | `rounded-lg/md/sm` | `lg`=6 · `md`=4 · `sm`=2 — minimal, editorial-flat |

> **Why these map cleanly:** the product page background was already the editorial off-white (`#F9FAFB`) and cards were already white. The real flips are **coral → rust** (`--primary`/`--accent`/`--ring`), **navy → ink** (`--secondary`/sidebar), **soft gray borders → editorial rule**, and **radius down to 6px**. Destructive stays a true red so error/delete affordances never read as rust.
> **Rust vs destructive proximity:** rust `#B8451E` (orange-brown) and destructive `#DA1241` (true red) are distinguishable by hue and lightness. Keep destructive reserved for genuine error/delete affordances; never place a primary CTA and a destructive control adjacent without a label.

#### 3.3 Status colors (product — functional exception)

The status palette is the **only** place non-editorial color is allowed, because error/success/warning/info must read instantly and universally.

| Status | Background | Text | Border | Usage |
|---|---|---|---|---|
| Error | `bg-destructive/5` | `text-destructive` | `border-destructive/20` | Validation errors, failures |
| Success | `bg-emerald-50` | `text-emerald-700` | `border-emerald-200` | Confirmations, positive |
| Warning | `bg-amber-50` | `text-amber-700` | `border-amber-200` | Caution states |
| Info | `bg-editorial-callout` | `text-editorial-teal` | `border-editorial-rule` | Informational banners (uses editorial teal, not SaaS blue) |

#### Status indicator dots (product)

| State | Classes |
|---|---|
| Processing | `w-2 h-2 rounded-full bg-primary animate-pulse` (rust) |
| Success | `w-2 h-2 rounded-full bg-emerald-500` |
| Error | `w-2 h-2 rounded-full bg-destructive` |
| Idle | `w-2 h-2 rounded-full bg-muted-foreground` |

#### Sidebar tokens (product)

The product sidebar is a **dark ink rail with cream text and a rust active state** — the editorial answer to the old navy sidebar.

| Token | HSL | Hex | Tailwind | Usage |
|---|---|---|---|---|
| `--sidebar-background` | `0 0% 10%` | `#1A1A1A` | `bg-sidebar` | Ink sidebar background |
| `--sidebar-foreground` | `40 30% 96%` | `#F9FAFB` | `text-sidebar-foreground` | Cream text on sidebar |
| `--sidebar-primary` | `15 72% 42%` | `#B8451E` | `text-sidebar-primary` | Active nav item (rust) |
| `--sidebar-accent` | `0 0% 16%` | `#2A2A2A` | `bg-sidebar-accent` | Hover state on nav items (lighter ink) |
| `--sidebar-border` | `0 0% 24%` | `#3D3D3D` | `border-sidebar-border` | Sidebar border |
| `--sidebar-ring` | `15 72% 42%` | `#B8451E` | — | Sidebar focus ring (rust) |

**Dark surfaces rule:** inside ink/dark backgrounds (sidebar, ink sections), use `bg-white/10` or `bg-white/20` for layered surfaces — never `bg-muted`.

### 3.4 Accessibility — approved type-on-background pairs

Each pair clears WCAG AA (4.5:1 body, 3:1 large text):

- ink on bg ✓ · ink on callout ✓ · muted on bg ✓ (large text only) · white on rust ✓ (CTA buttons + active states) · rust on bg ✓ (kicker, larger sizes) · cream on ink ✓ (sidebar) · white on ink ✓.
- **Forbidden pairs:** muted on callout (use ink) · muted on bg-warm · rust small body text (use ink; rust is for ≥large/bold or chrome).

> **Rust small-text caveat.** Rust `#B8451E` on cream is fine for kickers and large/bold text but borderline for small body. Use rust only for text ≥16px bold or ≥18px regular, plus chrome (CTAs, active states, rules). For small functional red text use `--destructive`. The rust focus ring must be ≥3px / ≥3:1.

---

## 4. Typography

**One type system, both surfaces: Fraunces** (headlines/display) + **Inter** (body/UI). Saira Semi Condensed and Montserrat are retired from the UI. (The self-hosted carousel `@font-face` faces — `Saira SemiCondensed Carousel` / `Montserrat Carousel`, loaded from `public/fonts/carousel/*.ttf` — are a separate ComfyUI render-parity contract and are **out of scope** — never touch them.)

### 4.1 Type families

| Role | Family | CSS Variable | Tailwind (product) | Tailwind (marketing) | Weights |
|---|---|---|---|---|---|
| Headlines & display | **Fraunces** | `--font-fraunces` | `font-display` | `font-editorial-serif` | 400, 500, 600 |
| Body, links, CTAs, UI | **Inter** | `--font-inter` | `font-sans` | `font-editorial-sans` | 400, 500, 600, 700 |
| Kicker / eyebrow | **Inter** (uppercase, 600) | `--font-inter` | — | `font-editorial-sans` | 600 |

- All `<h1>`–`<h6>` inherit Fraunces via a base CSS rule. Inter is the body default.
- Fallback stacks: Fraunces → `Georgia, "Times New Roman", serif`; Inter → `system-ui, -apple-system, sans-serif`.
- **Always use the font tokens** (`font-display`/`font-sans` in product, `font-editorial-serif`/`font-editorial-sans` in marketing). Never write raw `font-['Fraunces']`, `font-['Inter']`, or `font-['Saira_Semi_Condensed']`.
- **Kicker is Inter 600** uppercase. Montserrat is retired; only the carousel `Montserrat Carousel` face survives, for render parity.
- **Use the lighter weights of Fraunces (500–600), not 700.** A heavy serif reads wrong; Fraunces at 500 is the editorial default for headings.

### 4.2 Product type scale

Dense UI scale — use **only** Tailwind size classes (`text-sm`, `text-base`, `text-lg`…). Never arbitrary sizes (`text-[13px]`, `text-[18px]`).

| Role | Mobile | Desktop (lg+) | Weight | Line height | Font |
|---|---|---|---|---|---|
| Display | `text-3xl` (30px) | `text-6xl` (60px) | 600 | 1.1 | Fraunces |
| H1 | `text-3xl` (30px) | `text-5xl` (48px) | 600 | 1.2 | Fraunces |
| H2 | `text-2xl` (24px) | `text-4xl` (36px) | 600 | 1.25 | Fraunces |
| H3 | `text-xl` (20px) | `text-2xl` (24px) | 500 | 1.3 | Fraunces |
| H4 | `text-lg` (18px) | `text-xl` (20px) | 500 | 1.4 | Fraunces |
| Body lg | `text-lg` (18px) | `text-xl` (20px) | 500 | 1.5 | Inter |
| Body | `text-base` (16px) | `text-base` (16px) | 400 | 1.5 | Inter |
| Body sm | `text-sm` (14px) | `text-sm` (14px) | 400 | 1.43 | Inter |
| Caption | `text-xs` (12px) | `text-xs` (12px) | 500 | 1.33 | Inter |
| Overline | `text-xs` (12px) | `text-xs` (12px) | 600 | 1.5 | Inter |

> Fraunces is metrically wider than Saira at the same size. Heading-dense product surfaces and constrained `font-display` slots (tabs, badges, breadcrumbs, sidebar nav, table column headers) should use the lighter weights (500) and watch for overflow/clipping.

### 4.3 Editorial type scale (marketing)

The editorial ramp is intentionally larger than the product's — magazine-grade hero type tops out at ~92px. **Arbitrary `text-[Xpx]` sizes are allowed and expected** here (the type ramp *is* the design).

| Role | Mobile | Desktop | Class | Weight |
|---|---|---|---|---|
| Hero H1 | `text-[44px]` | `text-[78px]` / `text-[92px]` (`/` only) | `font-editorial-serif font-medium tracking-[-0.02em] leading-[1.05]` | 500 |
| Section H1 (subpages) | `text-3xl` | `text-5xl md:text-6xl lg:text-[68px]` | `font-editorial-serif font-medium tracking-[-0.01em] leading-[1.1]` | 500 |
| H2 | `text-3xl` | `text-4xl md:text-[44px]` | `font-editorial-serif font-medium tracking-[-0.01em] leading-[1.1]` | 500 |
| H3 | `text-xl` | `text-2xl md:text-3xl` | `font-editorial-serif leading-[1.15]` | 400–500 |
| Pull quote | `text-2xl` | `text-[28px]` | `font-editorial-serif italic leading-[1.4]` | 400 |
| Stat number | `text-5xl` | `text-6xl` | `font-editorial-serif font-medium tabular-nums leading-none` | 500 |
| Body lg (lede) | `text-lg` | `text-xl` | `font-editorial-sans leading-[1.65]` | 400 |
| Body | `text-base` | `text-[17px]` | `font-editorial-sans leading-[1.7]` | 400 |
| Body sm | `text-[15px]` | `text-[15px]` | `font-editorial-sans leading-relaxed` | 400 |
| Caption / eyebrow | `text-xs` | `text-xs` | `font-editorial-sans uppercase tracking-[0.2em]` | 600 |

Tabular figures: any element with `data-stat` or `tabular-nums` automatically gets `font-variant-numeric: tabular-nums` via the `.theme-editorial` rule.

### 4.4 The kicker / eyebrow

The small uppercase label above section headlines ("THE PROBLEM", "NAMED PARTNERS"). The single strongest signal of the editorial register.

- Family: **Inter, 600 weight** · Size: 13px · Case: UPPERCASE · Letter-spacing: `tracking-[0.2em]` · Color: `--editorial-rust` (`#B8451E`) · Margin below: 12px.
- Use only above section headings or above logo strips — structural, not decorative. Don't substitute italics/oblique.

### 4.5 Headline & typography rules

- **Two-beat declarative headlines.** Short statement, short statement. *"Verified before it's written."* not *"Trust your AI-generated content."*
- **Sentence case everywhere** (headings, buttons, eyebrows, nav). Only eyebrow labels use `uppercase tracking-[0.2em]`.
- **Periods over commas in headlines.** No exclamation marks, no emoji.
- **Real punctuation:** `—` (em dash), `–` (en dash), `'`/`"` (curly quotes), `…` (ellipsis). Not `--`, `'`, `"`, `...`.
- **Body line length 60–75 chars.** Single space after periods. Tabular figures on stat blocks.

---

## 5. The six agents (editorial illustration)

The six agent identity marks are the brand's signature visual asset, in the editorial line-art style.

| Agent | Verb | Mark concept |
|---|---|---|
| **Pulse** | Detect | Concentric rings radiating from a rust center dot — radar / heartbeat |
| **Verify** | Triangulate | Three lines converging on a black dot, rust checkmark above |
| **Canvas** | Compose | A fountain-pen nib mid-stroke, rust ink line from the tip |
| **Editorial** | Calibrate | A compass rose in a circle with a rust North arrow |
| **Studio** | Multiply | One dot fanning out via rust lines to seven output shapes |
| **Press** | Distribute | A rust center circle with six radiating arms to small open circles (asset file: `publish anim.mp4`) |

**Construction rules (do not deviate when generating variants):** hand-drawn editorial line-art with confident, slightly imperfect stroke; primary color near-black (`#1A1A1A`); rust accent (`#B8451E`) on **exactly one element** per mark; stroke ~3% of bounding-box width; transparent or warm-cream background, never dark; each mark fits an invisible circular bounding box at consistent diameter. **No gradients, 3D, shading, drop shadows, or outline-only treatments.**

**Sizes:** Hero 1024×1024 (`marks/{agent}-hero.svg`), Card 512×512 (`marks/{agent}-card.svg`), Inline 256×256 (`marks/{agent}-inline.svg`). Export SVG (preferred) + PNG at each size.

**Animation:** each mark has a seamless loop (the agent's signature motion). Used on hover in the six-agent grid (autoplay on mobile), as the hero element on each agent page, and in the hero workflow sequence. Not decoration — specific placements only.

**Don'ts:** no recoloring, no extra accent strokes, no effects, no cropping/rotating, no "cleaning up" the hand-drawn imperfection, no mixing generations.

---

## 6. Components

The same palette and flatness govern both surfaces. Marketing uses the editorial component library; product uses shadcn primitives re-skinned to editorial values. Neither uses shadows.

### 6.1 Editorial components (marketing)

All shared marketing components live in `src/components/marketing/editorial/` and are re-exported from `index.ts`. **Always import from there** — never reach into the product's shadcn/ui from a marketing page, and never build a marketing component inline.

| Component | Purpose | Notes |
|---|---|---|
| `<Container>` | Centered max-width wrapper | sizes: `narrow` (`max-w-3xl`) / `default` (`max-w-5xl`) / `wide` (`max-w-6xl`) |
| `<Section>` | Vertical-padding wrapper | spacings `sm`/`md`/`lg`; optional `callout` for warm bg |
| `<PrimaryCTA>` | Rust CTA button | Defaults to Cal.com URL, `target=_blank`, sizes md/lg |
| `<ArrowLink>` | Inline arrow link (secondary CTA) | Underline on hover; external + internal |
| `<Eyebrow>` | Small-caps muted label | Above logo strips / minor labels |
| `<SectionHeading>` | H1/H2/H3 with optional eyebrow | Builds the section ramp |
| `<Prose>` | Body text wrapper | sizes `base`/`lg`; auto-styles `<a>` |
| `<LogoStrip>` | Customer wordmarks/SVGs | `partners` array; monochrome |
| `<ThreeStatBlock>` | Three big-number stats | Tabular figures, top hairline rule, counts up on scroll |
| `<ThreeColumnVS>` | "vs agencies / vs SaaS / vs in-house" | |
| `<PullQuote>` | Italic quote on callout bg | top-2px-ink rule, optional attribution |
| `<SixAgentGrid>` | 3×2 grid of agent cards | `highlight` marks current agent |
| `<WorkflowDiagram>` / `<SignalPipeline>` | Sources → Pulse → … → Channel flow | Horizontal lg+, vertical numbered list mobile |
| `<EngagementTimeline>` | Four-step Week 1–4 timeline | Top-2px-ink rule per step |
| `<EmbeddedChart>` / `<CostPerStoryChart>` / `<SlopeChart>` / `<HeadcountCompare>` | Chart + caption | `priority` for above-the-fold |
| `<AgentPageLayout>` | Hero + body + cross-link grid for agent pages | |
| `<FinalCTA>` | Closing rust CTA section | Home + every solution page |

**Editorial component specs:**
- **Primary CTA:** bg `--editorial-rust`, text white Inter 500 14px, padding 10px 20px, `rounded-sm`, hover ~6% darken (no movement). Use for book-a-pilot / primary conversions.
- **Secondary arrow link:** ink Inter 500 15px + `→`, no bg/underline by default, hover shifts to rust + arrow translates ≤4px right.
- **Agent card:** `bg-editorial-bg`, `border border-editorial-rule`, padding 32px, mark at top, name Fraunces 500 30px, one-line muted description, "Read about [Agent] →", hover lifts 2px + border→ink.
- **Customer card:** logo top (monochrome, 40px), engagement kicker (rust), body Inter 16px, divider, "OUTCOME" kicker, outcome statement Fraunces 22px ink.
- **Stat block:** three equal columns, big number Fraunces 500 64px tabular-nums ink, label Inter 400 14px muted, counts up 0→target over 1.2s ease-out on scroll-in.
- **Callout / pull quote:** `bg-editorial-callout`, top border 4px solid ink, hairline elsewhere, padding 32px 40px, rust kicker at top, body Fraunces 22px italic OR Inter 18px (one per page).
- **Charts:** warm-cream bg, rule grid lines, Inter 11px muted axes, rust primary series, teal secondary, source citation Inter 11px italic muted below.
- **Nav:** transparent over page, 81px tall, editorial-mono logo left, Inter 500 15px items (gap 32px), rust primary CTA right, hamburger on mobile (CTA stays visible).
- **Footer:** `bg-editorial-bg`, top hairline, four columns (ABOUT / SOLUTIONS / HOW A47 WORKS / CONNECT), kicker headers, Inter 400 14px links, addresses, copyright row.
- **Forms (Contact):** input 48px tall, padding 12px 16px, 1px rule border, `rounded-sm`, focus border→rust (no glow), Inter 500 14px label above, rust required asterisk, rust error border + message.

**Editorial border & radius:** intentionally **flat** — hairline borders read editorial, SaaS shadows pull the wrong reference. Cards `border border-editorial-rule rounded-sm`; hairline grid `grid gap-px border border-editorial-rule bg-editorial-rule` (children `bg-editorial-bg`); heavy top rule `border-t-2 border-editorial-ink`; section divider `border-y border-editorial-rule`. Buttons/cards/portraits use `rounded-sm` (2px). Avoid `rounded-lg`/`rounded-xl`/`rounded-full` (except portraits). **No shadows** on any editorial element (Cal.com embed wrapper is the only exception).

### 6.2 Product components (shadcn)

shadcn/ui (new-york), re-skinned to editorial values. Flat, hairline-bordered, near-flat radius, **no shadows** (the v2 coral-tinted shadows are removed). Import from `@/components/ui/*`.

**Button** — primary CTA:
```
bg-primary text-white font-medium rounded-sm px-6 py-3 text-base
hover:bg-primary/90 transition-colors duration-150
focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-ring
```
> Rust CTA, flat (no shadow), `rounded-sm`, hover darkens 6% with no movement (editorial CTA hover = darken, not lift). Variants: `default` (rust) / `outline` (`bg-transparent border border-input hover:bg-accent`) / `ghost` (`hover:bg-accent`) / `secondary` (`bg-secondary text-secondary-foreground` ink) / `destructive` / `link` (`text-primary underline-offset-4 hover:underline`). Sizes: `default` (h-9 px-4), `sm` (h-8 px-3), `lg` (h-10 px-8), `icon` (h-9 w-9). Disabled → `opacity-50 cursor-not-allowed`. Loading → `<Loader2 className="h-4 w-4 animate-spin" />`, maintain width with `min-w-[original]`.

**Card:**
```
rounded-lg border border-border bg-card text-card-foreground p-6
hover:border-editorial-ink/40 transition-colors duration-300
```
> Flat hairline card. Hover **deepens the border** (editorial lift), it does not cast a shadow or translate. No `shadow-*` classes.

**Input:** `h-9 w-full rounded-sm border border-input bg-transparent px-3 py-1 text-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50`. `<Textarea>` adds `min-h-[60px]`, no fixed height. Focus = border→rust, no glow.

**Badge:** Default `bg-primary text-white rounded-sm px-2.5 py-0.5 text-xs font-semibold`; Secondary `bg-secondary text-secondary-foreground …`; Outline `border border-border text-foreground …`; Image overlay `bg-editorial-ink/70 text-white rounded-sm text-[10px] font-semibold` (solid ink wash, not glass blur).

**Dialog/Modal:** `fixed inset-0 z-50`; overlay `bg-editorial-ink/60`; content `bg-card rounded-lg border border-border p-6 max-w-lg animate-in fade-in zoom-in-95` (no shadow — the hairline border + ink overlay carry separation); close X top-right; mobile full-screen (`inset-0 rounded-none`).

**Tabs:** `TabsList: bg-muted rounded-sm p-1`; `TabsTrigger: rounded-sm px-3 py-1 text-sm font-medium data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:border data-[state=active]:border-border` (active = raised by border + bg, not shadow).

**Select / Dropdown:** shadcn defaults; content `rounded-sm bg-popover border border-border p-1` (no shadow — hairline border defines the surface).

**Sheet (sidebar):** ink bg with rust active states; mobile sheet `w-[280px] bg-secondary border-none p-0`.

**Avatar:** `h-10 w-10` default / `h-8 w-8` small / `h-9 w-9` header; fallback `bg-secondary text-secondary-foreground text-xs font-bold` 2-letter initials (portraits keep `rounded-full`).

**Tooltip:** Radix via shadcn; content `rounded-sm bg-editorial-ink text-white border-0 px-3 py-1.5 text-sm` (ink chip, no shadow).

**Other:** Links (internal `<Link>` `text-primary hover:text-primary/80`; external `target="_blank" rel="noopener noreferrer"` + `<ExternalLink className="w-3 h-3" />`). CopyButton (`Copy`→`Copied!`, 2s). Separator `bg-border h-[1px]`/`w-[1px]`. Switch off `bg-[hsl(var(--switch-background))]` / on `bg-primary` (rust). Label `text-sm font-medium leading-none`. ScrollArea custom scrollbar `w-[6px] rounded-full bg-editorial-muted hover:bg-primary`. Toast Sonner `position="bottom-right" richColors closeButton`. Spinner `<Loader2 className="h-4 w-4 animate-spin" />`. Accordion standard (`accordion.tsx`) + wizard (`wizard-accordion.tsx`).

### 6.3 Data display, forms & wizards (product)

**Card grid (primary data pattern — no HTML tables in the codebase):** `grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5`, each card `group flex flex-col rounded-lg border border-border bg-card overflow-hidden hover:border-editorial-ink/40 transition-colors duration-300` with an `aspect-[16/9] bg-muted` image, badges overlaid bottom, `font-display` title (`line-clamp-2`), `text-sm text-muted-foreground` body, meta row. Column patterns: articles/library 1→2→3, templates 1→2→3-4, settings 1→1-2→2. **No `hover:shadow-*`** — hover deepens the hairline border instead.

**Field groups:** `space-y-4`; each field `<Label htmlFor>` + input with `mt-1.5`. **Filter dropdowns:** `text-xs font-medium text-muted-foreground uppercase tracking-wide` label + native `<select>` (`rounded-sm border border-input bg-background px-3 py-2 text-sm focus:ring-2 focus:ring-ring`).

**Wizard accordion** (`wizard-accordion.tsx`, multi-step workflows) — step states: Active (`bg-primary text-white` circle (rust), `text-sm font-bold font-display`, open full-width), Completed (`bg-secondary text-secondary-foreground` checkmark (ink), summary + "Change" button `border border-border text-xs px-2.5 py-1 rounded-sm hover:border-primary hover:text-primary`), Pending (`bg-muted text-muted-foreground` number, `opacity-60`, disabled).

**Progress bars:** container `h-2 bg-muted rounded-full overflow-hidden`, fill `bg-primary rounded-full transition-all duration-500 ease-out` (rust). Item status icons: Done `w-6 h-6 rounded-full bg-emerald-500` + check, Failed `bg-destructive` + X, Processing `Loader2 h-5 w-5 text-primary animate-spin`, Queued `bg-muted text-muted-foreground` + number.

---

## 7. Layout & spacing

### 7.1 Editorial spacing scale (canonical tokens)

| Token | Value | Use |
|---|---|---|
| `--space-1` … `--space-10` | 4 / 8 / 12 / 16 / 24 / 32 / 48 / 64 / 96 / 128 px | 1=tiny, 5=container pad, 6=card pad, 7=between sub-sections, 8=between grid cards, 9=major sections, 10=hero/footer gaps |

**Layout (marketing):** container max 1152px (`--container-max`), narrow 1024px (`--container-narrow`), horizontal pad 40px desktop / 24px tablet / 16px mobile. 12-column grid, 24px gutter; most components 8-column centered.

**Marketing section rhythm:** use `<Section>` (`sm` `py-16 md:py-20` / `md` `py-20 md:py-24` / `lg` `py-24 md:py-32`) and `<Container>` (`px-6 sm:px-8 lg:px-10`). Alternate `bg-editorial-bg`/`bg-editorial-callout` section by section — never two warm sections adjacent. Internal padding always less than external gap. Arbitrary pixel gaps (`gap-[40px]`) not allowed in marketing.

### 7.2 Product spacing & containers

4px base grid; use Tailwind scale (`p-6`, `gap-10`, `py-24`) — never arbitrary pixel values (`px-[81px]`, `gap-[40px]`).

| Context | Class |
|---|---|
| Full width | `max-w-screen-2xl` |
| Standard section | `max-w-7xl mx-auto` |
| Narrow content | `max-w-3xl mx-auto` |
| Responsive horizontal padding | `px-5 sm:px-8 md:px-12 lg:px-24` |

Internal padding < external gap (card `p-6` → `gap-8`+).

### 7.3 Product layout structures

**Dashboard:** `h-screen flex bg-background` → fixed ink sidebar (`z-40`, collapsed `w-20` / expanded `w-[280px]` on hover, 250ms expand / 150ms collapse, `transition-[width] duration-300`, `hidden lg:flex`) + main (`flex-1 flex-col lg:pl-20`) with sticky header (`z-30`) and content (`flex-1 overflow-y-auto px-4 lg:px-8 py-8 mobile-nav-clearance`). Sidebar active = `text-sidebar-primary` (rust); hover = `bg-sidebar-accent`; border `border-r border-sidebar-border`; **mobile = bottom tab bar (§14), not a drawer.**

**Mission Control (`/mission-control/*`) and the client workspace (`/w/*`)** share one shell: a `w-[260px]` sidebar that is `hidden lg:flex`, a header at `px-4 lg:px-8`, and `<main>` with `mobile-nav-clearance`. Below `lg` they show the **same bottom tab bar as the dashboard** — one shared component, not a fork — with Mission Control pinned for staff and reading as active on `/w/*` too. Inside `/w/*` the six workspace tabs scroll sideways inside their own `overflow-x-auto` strip and the chat panel is `hidden lg:block`.

Every persistent mobile element is `fixed` and rendered **outside** that `flex h-screen` row. A static or sticky sibling of `<main>` becomes a horizontal flex item and eats a whole column — a bug the product has shipped once already.

### 7.4 Z-index system (product)

`z-10` base content · `z-20` interactive panels · `z-[25]` floating indicators **and the mobile Create button** · `z-30` sticky headers · `z-40` sidebar **and the mobile bottom tab bar** (they never render together) · `z-50` modals/dropdowns/popovers, the help panel and its bubble · `z-[60]` mobile overlays **and the toaster** · `z-[100]` skip-to-content link. Never introduce arbitrary z-indices.

**The toaster is the one documented exception to "set it with a class."** `sonner` hardcodes `z-index: 999999999` in its own stylesheet, which no Tailwind class can beat, so `<Toaster>` takes `style={{ zIndex: 60 }}` — an inline style on the very element that carries the hardcoded value. It sits at `z-[60]` so a toast raised from inside a modal or the creation sheet is still readable.

### 7.5 Border radius

Editorial-flat everywhere. `--radius: 0.375rem` (6px) drives shadcn's scale: `rounded-lg`=6px (cards/modals/dropdowns), `rounded-md`=4px, `rounded-sm`=2px (buttons, inputs, badges, tabs). Pills/portraits/avatars/progress tracks keep `rounded-full`. Never `rounded-xl`/`rounded-2xl`. Marketing uses `rounded-sm` (2px) for buttons and cards directly.

---

## 8. Motion

### 8.1 Duration & easing tokens (both surfaces)

| Token | Value | Tailwind | Use |
|---|---|---|---|
| Fast | 150ms | `duration-150` | Micro-interactions: hover, toggle, arrow shift, chevron, CTA darken |
| Normal | 300ms | `duration-300` | Color transitions, dropdowns, panel transitions, border deepening |
| Slow | 500ms / 600ms | `duration-500` | Page transitions, modals, large reveals |
| Narrative | 1200ms | — | Counter animations, chart line draws |

Do **not** use `duration-200`, `duration-400`, `duration-700`, `duration-1000`. Easing: `--ease-out-soft cubic-bezier(0.2,0,0,1)` (default), `--ease-in-out-editorial cubic-bezier(0.65,0,0.35,1)` (state transitions), `--ease-linear` (continuous loops). Default product transition: `transition-colors duration-300 ease-out` (or `transition-all` where transform is involved; `.transition-smooth`).

### 8.2 Motion principles

- Animate `transform` and `opacity` only — never `width`, `height`, `top`, `left`, or background images.
- **One signature movement per section.** Editorial pace is slower and more deliberate than SaaS — no bouncy easing, no parallax/scroll-jacking on the marketing site beyond the documented recipes.
- **Hover = darken or deepen, not lift.** Editorial surfaces don't cast shadows, so hover deepens a border or darkens a fill rather than translating + shadowing.
- Motion earns its place — if it adds no information or feeling, remove it.

### 8.3 Reduced motion (mandatory)

All motion honors `prefers-reduced-motion: reduce` — animations don't disappear, they become **instant (end-state)**. `globals.css` zeroes animation/transition durations globally; the GSAP/Framer motion wrappers additionally short-circuit to end-state in JS. Reuse the existing `src/hooks/useReducedMotion.ts` — do not fork a second hook.

### 8.4 Marketing motion library (GSAP + Framer)

The reusable recipes live in `src/components/marketing/motion/`. **Runtime split:** `pinnedFlow` (and any ScrollTrigger pin + scrub recipe) uses **GSAP + ScrollTrigger** (+ `@gsap/react` `useGSAP`); `fadeUpOnScroll`, `countUp`, `drawOnScroll`, `parallaxImage`, `marquee` use **Framer Motion** (`motion@12`). All are `'use client'`, guard SSR, register ScrollTrigger once, and short-circuit under reduced motion.

Signature animations: **stat counter** (0→target on scroll-in, 1200ms ease-out, thousands separator, once per session); **chart line draw** (left-to-right on scroll-in, 1500ms, labels fade in last); **agent hover** (static mark plays its loop on hover / autoplay on mobile); **CTA hover** (6% darken, no movement, 150ms); **section enter** (fade up 20px, 300ms, disabled under reduced motion).

### 8.5 Product custom animations

Defined in `tailwind.config.ts` (all respect reduced motion): `animate-float` (6s ±20px), `animate-float-subtle` (5s ±4px), `animate-pulse-soft` (4s opacity 0.4→0.7), `animate-reveal` (0.8s fade+slide-up 20px), `animate-premium-reveal` (1.2s fade+slide+scale+blur), `animate-shimmer` (2s sweep), `animate-ticker` (20s marquee -50%). Utilities in `globals.css`: `.transition-smooth`, `.border-glow-hover` (now a rust-tinted hairline deepen), `.wizard-card-shimmer`, billing shimmer/glow (rust-tinted).

---

## 9. Imagery & iconography

**Photography (marketing):** magazine-editorial documentary, not corporate marketing. Founder portraits — soft directional natural light, neutral warm-off-white wall, half/chest-up crop, slight grain, warm grade, solid neutral wardrobe (reference: Bloomberg Businessweek, Wired, The Information). Newsroom B-roll — no people, soft window light, screens softly out of focus, warm grade. Customer-work imagery — real screenshots of the customer's published A47 output (with permission), browser/device frame, no filters.

**Avoid (everywhere):** stock photos, 3D renders, gradient-mesh backgrounds, "AI brain"/neural-network clichés, generic Heroicons/Lucide in *marketing* contexts, drop shadows, glow effects, glassmorphism.

**Iconography:**
- **Marketing**: agent identity marks (§5) + third-party platform logos in official monochrome (`#1A1A1A` on cream). If a UI icon is needed, draw it in the agent-mark line-art style — do **not** use generic icon sets on customer-facing marketing surfaces.
- **Product**: **Lucide React only**. Sizes — inline `h-4 w-4` (16px), in buttons `h-4/5 w-4/5`, standalone `h-6 w-6` (24px), hero/empty `h-12 w-12` (48px). Default stroke width 2. Lucide icons inherit `currentColor` — keep them ink/muted, never recolored to a non-editorial hue.

**Charts:** follow the locked editorial chart style (§6.1). **Data-viz palette (both surfaces)** — 6-series ordered by emphasis: `#B8451E` (rust, primary), `#1A1A1A` (ink), `#0E4A5C` (teal), `#7A7A7A` (muted), `#9A3818` (rust-dark), `#C7B9A8` (warm tan). Area fills 50–60% opacity, lines/points 100%. Never use color alone to convey meaning — always pair with labels.

**Next.js Image (product):** `next/image` for all images, `priority` for above-the-fold. Aspect ratios — `aspect-[16/9]` (hero/card), `aspect-square` (avatars), `aspect-[4/3]` (thumbnails). Container pattern `relative aspect-[16/9] bg-muted overflow-hidden rounded-lg` with `<Image fill className="object-cover" />` (always `bg-muted` fallback).

**Overlays & backdrop blur (product):** dark image overlay (text over images) `bg-gradient-to-t from-editorial-ink/90 via-editorial-ink/50 to-transparent` (`absolute bottom-0 inset-x-0 p-6 pt-24`); auth bg flat `bg-editorial-callout` (no SaaS gray gradient). Backdrop blur is **not** an editorial device — use solid `bg-card`/`bg-muted` and hairline borders. No glassmorphism. No subtle "primary/5 → primary/10" gradient fills.

---

## 10. Loading, empty & error states (product)

**Skeleton:** `animate-pulse bg-muted rounded-sm`, match content layout, preserve card shells. If content loads <1s, show nothing (no flash).

**Empty states:** `flex flex-col items-center justify-center text-center max-w-[400px] mx-auto py-12` → icon (`h-12 w-12 text-muted-foreground`) → heading (`font-display text-lg font-semibold`) → description (`text-sm text-muted-foreground`) → CTA. Never a dead end — always a next action.

**Error states:** Field — `text-destructive text-sm` below input + `border-destructive` on input. Section — `bg-destructive/5 border border-destructive/20 rounded-sm p-4` + retry. Page — centered icon + heading + description + retry. Toast — `toast.error()` via Sonner. Always use semantic tokens (`text-destructive`, `bg-destructive/5`, `border-destructive/20`) — never `text-red-800` / `bg-red-50`.

**Loading buttons:** replace label with `<Loader2 className="h-4 w-4 animate-spin" />`, keep width with `min-w-[original]`.

---

## 11. Voice & tone

The canonical voice rules (apply across both surfaces; pass/fail):

1. **Two-beat declarative for headlines.** *"Verified before it's written."* not *"Trust your AI-generated content."*
2. **Service framing, never platform framing.** *"We run / we ship / we produce."* not *"Our platform enables / the system automates."*
3. **Publisher language, not marketer language.** *masthead, byline, file, ship, splash, package, alert, wrap, embargo, desk.* Not *enterprise, brand, marketer, content team.*
4. **Specifics over adjectives.** *"50,000 stories shipped, zero editorial FTEs"* not *"massive scale."*
5. **Calm confidence, not hype.** Cut every *"revolutionary, groundbreaking, game-changing, powerful, next-generation."*

| Off-voice | On-voice |
|---|---|
| "Our intelligent AI platform empowers enterprise content teams to scale operations." | "A47 ships every story your masthead needs in every format you publish in. In your editorial voice. In under 40 minutes." |
| "Discover the power of AI-driven content operations." | "See A47 run a story for you. Send three URLs from your masthead." |

**Words** — USE: newsroom · masthead · byline · file · ship · publisher · editor · service · agency · agentic newsroom · we run/produce/ship · verified · benchmarked · sourced · concrete numbers · clone/learn/mimic/match/preserve. AVOID: enterprise · brand · marketer · content team · platform · solution · system · empowers · enables · intelligent · smart · AI-driven · powerful · fast · scalable · transform · revolutionize · disrupt.

**Numbers:** always with the unit visible — *"50,000+ stories," "400+ sources," "40 min," "$0.20 a story"* — never *"50K"* alone. **Person/tense:** "we" (A47) + "your" (the publisher), present tense. Avoid "users/clients/customers" — say "newsrooms / publishers / your masthead". **No emojis anywhere. No exclamation marks in headlines.**

**Product copy:** sentence case everywhere (except overline/eyebrow); button labels verb or verb+noun, max 3 words ("Create video", "Save"); destructive labels specific ("Delete workspace"); error messages calm/specific/actionable; success brief ("Workspace created"); loading silent (skeletons, never "Loading…").

---

## 12. Accessibility (both surfaces)

- **Focus:** product uses `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-ring` (rust ring); marketing has a global two-tone rust ring on `<a>`/`<button>`/`[role=button]`/`<summary>` inside `.theme-editorial` (opt out with `focus-visible:shadow-none`). Use `focus-visible`, not `focus`.
- **Skip link:** both layouts include a skip-to-content link (`z-[100]`). Don't remove it.
- **Touch targets:** all interactive elements `min-h-[44px] min-w-[44px]`, ≥8px gap between adjacent targets.
- **Semantic HTML:** `<button>` for actions, `<a>`/`<Link>` for navigation — never `<div onClick>`. Icon-only buttons need `aria-label`; decorative icons `aria-hidden`. Pair inputs with `<Label htmlFor>`. Use real `<ul>`/`<ol>`; pull quotes use `<figure><blockquote>…</figcaption></figure>`.
- **Color never alone** — always pair with text/icon. Charts get substantive `alt` describing the data + a citation.
- **External links:** always `target="_blank" rel="noopener noreferrer"`.

---

## 13. Scrollbars (product)

Custom scrollbars configured globally in `globals.css` — no per-element styling. Width 6px (`scrollbar-width: thin`), thumb `#7A7A7A` (editorial muted) → hover rust (`#B8451E`), transparent track, fully rounded thumb.

---

## 14. Responsive & breakpoints

Breakpoints: default 0px (mobile-first) · `sm:` 640px · `md:` 768px · `lg:` 1024px · `xl:` 1280px. Test at 320 / 768 / 1024 / 1440 / 2560px. Product responsive behavior: nav → **bottom tab bar** (below `lg`) / hover-expand sidebar (from `lg`); grid 1-col → 2–4-col; modals full-screen → centered `max-w-lg`; CTAs `w-full` → auto. The marketing iframe pattern breaks at **1024px** (desktop live iframe / mobile static fallback).

**`lg` (1024px) is the desktop breakpoint.** Everything below it — tablet portrait at 768px included — gets the phone treatment.

### Mobile navigation (product)

Below `lg` the product navigates by a **bottom tab bar**, not a hamburger drawer. Two navigation systems on one screen read as unfinished, so the drawer was retired rather than run alongside it.

- `fixed inset-x-0 bottom-0 z-40 lg:hidden`, a `<nav>` landmark with an accessible label, a `h-16` row plus the device's bottom safe-area inset.
- **Supported pinned tools** — AI Videos, AI Images, and AI Voice. Story Studio, Reels, and AI Avatars are retired and unsupported; any remaining navigation entry is legacy UI pending code cleanup, not a product requirement. Navigation is derived from `src/lib/dashboard/nav-items.ts`; do not treat the current legacy list as product truth.
- The active tab is marked by `aria-current="page"` **and a rust rule above it** — §12 forbids signalling state by colour alone. More reports itself active for *any* of its destinations.
- Suppressed on the OAuth callback routes under `/dashboard/settings`, which auto-redirect within seconds.
- Adding a nav destination means touching the gated-route allowlist too (`ALLOWED_ROUTES_FOR_GATED_USERS`); drift there is a clean server 200 followed by a client-side redirect that reads as a router bug.

### Mobile floating stack (product)

Every persistently-positioned element below `lg` takes an assigned rung so none covers another, and all of them clear the tab bar and the home indicator:

| Rung | Element | Class / prop |
|---|---|---|
| 1 (right) | Create button | `above-mobile-nav`, `z-[25]` |
| 1 (left) | Help bubble | `above-mobile-nav`, `left-4 lg:left-auto`, `z-50` |
| 2 | Toaster | `--toaster-offset-bottom`, `style={{ zIndex: 60 }}` |
| 3 | Help panel | `mobile-help-panel`, `z-50` |
| 4 | Pinned decision bar (an open content piece) | `above-mobile-nav-flush`, `z-30`, flush above the bar — and **no** `safe-bottom-inset` |

Rung 4 is the one exception to "clear the home indicator yourself": `above-mobile-nav-flush` already adds `var(--safe-bottom)` to lift it onto the tab bar, so the indicator sits under the TAB BAR, not under it. Adding the inset as well counted the safe area twice.

### Mobile shell utilities (product)

`globals.css` owns the **only** `env(safe-area-inset-*)` and `dvh` handling in the codebase. Consume these; do not inline a second copy, or the tab bar's height ends up written down in six places. Each is inert from `lg` up, and none is named with a Tailwind prefix on purpose — `cn()` runs tailwind-merge, which would drop the desktop class sitting beside it.

| Utility | Does |
|---|---|
| `mobile-nav-clearance` | Bottom padding on a scroll region so its last child clears the bar |
| `safe-bottom-inset` | Inner bottom padding for the bar / a bottom sheet |
| `above-mobile-nav` | `bottom` for a fixed control floating clear of the bar |
| `above-mobile-nav-flush` | `bottom` for a full-width bar sitting FLUSH on the tab bar (no 1rem gap) |
| `phone-decision-bar-clearance` | Bottom padding on the scroll region a rung-4 bar overlays |
| `mobile-help-panel` | The help panel's docked `bottom` + its height cap |
| `mobile-shell-height` / `mobile-shell-min-height` | The band between the mobile header and the bar, as a cap / as a floor |
| `mobile-sheet-cap` | A bottom sheet's `max-height` |

Note which shell you are sizing. `mobile-shell-height` subtracts `--mobile-header-h` because it is for a box sitting **under** the dashboard header — the three studios. A shell that renders its own header **inside** itself (`/w/*` carries `MissionControlHeader` and the tab strip in normal flow) must not reuse it: flex already subtracts those, and subtracting a header term again leaves a dead band one header tall. Size that shell with `h-dvh` and let flex do the rest. Do not subtract the tab bar there either — it is `fixed`, so it takes no space in flow, and `mobile-nav-clearance` on the scroll region is what keeps content off it.

Tokens: `--mobile-tab-bar-h` (4rem) · `--mobile-header-h` (3.75rem) · `--safe-bottom` · `--safe-top` · `--toaster-offset-bottom` · `--phone-decision-bar-h`. **Prefer `dvh` over `vh`** — `100vh` measures the viewport with the URL bar collapsed, i.e. taller than what is on screen.

`--phone-decision-bar-h` is the one token a component **overwrites at runtime**. Its `4.5rem` fits only the bar's plain two-button row; the refusal alert, the approve-blocked line and the regulated branch are all taller, and no stylesheet can measure them — so `PhoneDecisionBar` publishes its own measured height while mounted and hands the token back on unmount. Read the token; never restate the number.

The root layout's `viewport` export sets `viewportFit: 'cover'` (without it every `env(safe-area-inset-*)` resolves to 0) and the theme colour. It must never set `maximumScale` or `userScalable: false` — pinch-zoom is the fallback for anyone the touch targets are still too small for.

### Split-pane studios on a phone (product)

A studio with a fixed-width control panel opens **results-first** below `lg`: the results fill the page, and creation is a height-capped bottom sheet drawn over them behind a floating Create button. The split is a **branch on the viewport hook**, not a `lg:` class — a class only hides the panel, and a hidden generator form still mounts, still holds a second prompt state, and still fetches. The desktop branch additionally carries `hidden lg:flex` so a phone never paints it while the hook resolves.

A submit handler answers with a **result carrying its refusal reason**, never a bare boolean: on a phone the reason renders inside the sheet, where the on-screen keyboard cannot cover it and it does not auto-dismiss. A toast is the desktop path only.

**Exception — a client workspace opens chat-first (ENG-439).** `/w/[workspaceId]` inverts the results-first rule above: below `lg` it lands on the chat, and the feed is the pill's other segment. The reason is what the surface is for. A studio makes **one artefact on request**, so its operator arrives to collect a result. A client workspace runs an **ongoing relationship**, so its operator arrives to *say something* — the release's own success test is "I commissioned new work from my phone", not "I cleared a backlog". Landing on the feed would put the thing they came to do one tap behind the thing they did last time.

This is a deliberate, recorded exception, not drift. The rest of the rule still binds it: the chat/feed split is a branch on the viewport hook rather than a `lg:` class, and refusals render in place.

---

## 15. Design tokens (copy-paste)

One palette. The product consumes the shadcn semantic tokens; the marketing site consumes the `--editorial-*` tokens. Both resolve to the same hex values.

```css
:root {
  /* Editorial palette (the only palette) */
  --editorial-bg:         #F9FAFB;
  --editorial-callout:    #F4F1EA;  /* warm alternate / hover surface */
  --editorial-ink:        #1A1A1A;
  --editorial-muted:      #7A7A7A;
  --editorial-rule:       #D0D0D0;
  --editorial-rust:       #B8451E;
  --editorial-rust-hover: #9A3818;
  --editorial-teal:       #0E4A5C;

  /* shadcn semantic tokens (product) — HSL triplets, all editorial values */
  --background:        210 20% 98%;   /* #F9FAFB */
  --foreground:        0 0% 10%;      /* #1A1A1A */
  --card:              0 0% 100%;     /* #FFFFFF */
  --card-foreground:   0 0% 10%;
  --popover:           0 0% 100%;
  --popover-foreground:0 0% 10%;
  --primary:           15 72% 42%;    /* #B8451E rust */
  --primary-dark:      15 73% 35%;    /* #9A3818 */
  --primary-foreground:0 0% 100%;
  --secondary:         0 0% 10%;      /* #1A1A1A ink */
  --secondary-foreground: 40 30% 96%;
  --muted:             40 14% 93%;
  --muted-foreground:  0 0% 48%;      /* #7A7A7A */
  --accent:            40 30% 94%;    /* #F4F1EA warm hover */
  --accent-foreground: 0 0% 10%;
  --destructive:       348 85% 46%;   /* #DA1241 functional red */
  --border:            0 0% 82%;      /* #D0D0D0 rule */
  --input:             0 0% 82%;
  --ring:              15 72% 42%;    /* rust */
  --radius:            0.375rem;      /* 6px → lg 6 / md 4 / sm 2 */
  --sidebar-background: 0 0% 10%;     /* ink rail */
  --sidebar-foreground: 40 30% 96%;
  --sidebar-primary:    15 72% 42%;   /* rust active */
  --sidebar-accent:     0 0% 16%;     /* lighter ink hover */
  --sidebar-border:     0 0% 24%;
  --sidebar-ring:       15 72% 42%;

  /* Type families */
  --font-headline: var(--font-fraunces), Georgia, 'Times New Roman', serif;
  --font-body:     var(--font-inter), system-ui, -apple-system, sans-serif;

  /* Spacing */
  --space-1: 4px;  --space-2: 8px;  --space-3: 12px; --space-4: 16px; --space-5: 24px;
  --space-6: 32px; --space-7: 48px; --space-8: 64px; --space-9: 96px; --space-10: 128px;

  /* Layout */
  --container-max: 1152px;  --container-narrow: 1024px;  --container-pad: 40px;

  /* Motion */
  --ease-out-soft:         cubic-bezier(0.2, 0, 0, 1);
  --ease-in-out-editorial: cubic-bezier(0.65, 0, 0.35, 1);
  --ease-linear:           linear;
  --dur-fast: 150ms;  --dur-base: 300ms;  --dur-slow: 600ms;  --dur-narrative: 1200ms;

  /* Component tokens */
  --radius-button: 2px;  --radius-card: 6px;  --nav-height: 81px;
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
```

> **Legacy brand tokens (migration aliases — do not use in new code):** `--a47-red`, `--a47-navy`, `--marketing-red`, `--marketing-navy`, etc. are aliased to editorial values so any remaining consumer renders editorial. They are slated for removal once the sweep is complete; never introduce a new reference to them.
> **Carousel fonts (do not modify):** `globals.css` also defines self-hosted `@font-face` faces `Saira SemiCondensed Carousel` and `Montserrat Carousel` (from `public/fonts/carousel/*.ttf`). These have a ComfyUI render-parity contract and are **out of scope** — never remove or repoint them.

**Google Fonts load** (Fraunces + Inter via `next/font/google` in `src/app/fonts.ts`):
```html
<link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
```

---

## 16. Anti-patterns

### Everywhere (the editorial laws)

| DO NOT | DO INSTEAD | WHY |
|---|---|---|
| Coral/navy: `bg-[#ED2740]`, `bg-[#1A1D34]`, `--a47-red`, `--a47-navy`, `marketing-red` | rust/ink editorial tokens | The dual-palette is retired; one editorial palette governs everything |
| Card/button shadows (`shadow-md`, `shadow-lg`, `shadow-[…rgba…]`) | Hairline `border border-border`, hover deepens border | Editorial is flat — shadows pull the SaaS reference |
| A second saturated color, or rust used twice in one view | Rust once (the one thing that matters); teal sparingly for charts | Rust earns its saturation by being rare |
| Glassmorphism, `backdrop-blur-xl`, gradient-mesh, gradient fills | Solid `bg-card`/`bg-muted`/`bg-editorial-callout` + hairline | Not magazine devices |
| `rounded-xl`/`rounded-2xl`; `rounded-[8px]` on buttons | `rounded-lg`(6) cards / `rounded-sm`(2) buttons-inputs-badges | Minimal, editorial radius |
| `duration-200/400/700`, bouncy/elastic easing | `duration-150/300/500`, ease-out | Three-token motion, no bounce |
| Stock SaaS imagery, 3D renders, emojis, `!` in headlines, em-dash `--` | editorial photography, periods, real `—` | Brand voice |

### Marketing (editorial register)

| DO NOT | DO INSTEAD | WHY |
|---|---|---|
| `bg-primary`, `text-foreground`, `bg-card` (product tokens) | `bg-editorial-rust`, `text-editorial-ink`, `bg-editorial-bg` | Marketing consumes the raw editorial tokens |
| `font-display`, `font-sans` (product tokens) | `font-editorial-serif`, `font-editorial-sans` | Use the marketing font tokens |
| `font-['Fraunces']`, `font-['Inter']` | `font-editorial-serif`, `font-editorial-sans` | Raw font-family bypasses tokens |
| `text-gray-*`, `text-black`, `bg-white` | editorial tokens (`bg-white` only for iframe wrappers) | Token system |
| Importing shadcn `<Button>`/`<Card>`/`<Dialog>` | editorial components from `src/components/marketing/editorial/` | Keep editorial language intact |
| Hard-coding `https://cal.com/...` or customer names | `CAL_BOOKING_URL` / `NAMED_PARTNERS` from editorial constants | Single source of truth |
| Two `bg-editorial-callout` sections adjacent | Alternate `bg-editorial-bg`/`bg-editorial-callout` | Magazine-spread rhythm |

### Product (shadcn surfaces)

| DO NOT | DO INSTEAD | WHY |
|---|---|---|
| `bg-red-500`, `bg-blue-600`, `text-blue-700` info | `bg-primary`, `bg-destructive`, `text-editorial-teal` | Raw colors bypass the theme; info uses teal not SaaS blue |
| `text-gray-*`, `text-neutral-*` | `text-muted-foreground` | Semantic tokens only |
| `bg-white`, `text-black` | `bg-card`/`bg-background`, `text-foreground` | Semantic tokens |
| `text-red-800`, `bg-red-50` | `text-destructive`, `bg-destructive/5` | Semantic error tokens |
| `font-sans` on headings | `font-display` | Headings use Fraunces |
| `font-['Saira_Semi_Condensed']`, `font-['Montserrat']` | `font-display`, `font-sans` | Saira/Montserrat retired from UI |
| `hover:shadow-xl hover:-translate-y-1` on cards | `hover:border-editorial-ink/40` | Editorial cards deepen their border, they don't lift+shadow |
| `text-[13px]`, `px-[81px]`, `gap-[40px]` | Tailwind scale (`text-sm`, `px-20`, `gap-10`) | Arbitrary values break the scale |
| `editorial-*` raw tokens where a semantic token exists | `bg-primary`, `bg-background`, `text-foreground` | Product consumes semantic tokens (which already resolve to editorial) — exceptions: `text-editorial-teal`/`bg-editorial-callout` for info + ink overlays |
| `next/dynamic` with `{ ssr: false }` in a Server Component | direct import of a `'use client'` component | Breaks in Server Components |
| `<div onClick>`, arbitrary z-index, `"Loading…"` text, glassmorphism | semantic HTML, z-tiers (§7.4), skeletons, solid bg | Consistency + a11y |

---

## 17. Quick reference

### Marketing (editorial — raw tokens)

| What | Value |
|---|---|
| Page background | `bg-editorial-bg` (`#F9FAFB`) |
| Warm/callout bg | `bg-editorial-callout` (`#F4F1EA`) |
| Body text | `text-editorial-ink/85` |
| Heading / muted | `text-editorial-ink` / `text-editorial-muted` |
| Primary CTA | `bg-editorial-rust` + `hover:bg-editorial-rust-hover` |
| Hairline / heavy rule | `border-editorial-rule` / `border-t-2 border-editorial-ink` |
| Heading / body font | `font-editorial-serif` (Fraunces) / `font-editorial-sans` (Inter) |
| Kicker | Inter 600, uppercase, `tracking-[0.2em]`, rust |
| Card / button radius | `rounded-sm` (no shadows) |
| Section / container | `<Section spacing="lg">` / `<Container size="wide">` |
| Booking URL | `CAL_BOOKING_URL` from `editorial/constants` |
| Icon lib | agent marks + monochrome platform logos |

### Product (editorial — semantic tokens)

| What | Value |
|---|---|
| Primary (rust) / structural (ink) | `#B8451E` → `bg-primary` / `#1A1A1A` → `bg-secondary` |
| Page / card / muted bg | `bg-background` (`#F9FAFB`) / `bg-card` (white) / `bg-muted` (warm) |
| Body / secondary / error text | `text-foreground` / `text-muted-foreground` / `text-destructive` |
| Heading / body font | `font-display` (Fraunces) / `font-sans` (Inter) |
| Button / card radius | `rounded-sm` (2px) / `rounded-lg` (6px) |
| Card / button elevation | **flat** — hairline `border border-border`, hover deepens border (no shadow) |
| Default transition | `transition-colors duration-300 ease-out` |
| Responsive padding | `px-5 sm:px-8 md:px-12 lg:px-24` |
| Z-index modal / sidebar / header | `z-50` / `z-40` / `z-30` |
| Focus ring | `focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-ring` (rust) |
| Sidebar | ink rail (`bg-secondary`), cream text, rust active |
| Scrollbar thumb | `#7A7A7A` → hover rust, 6px |
| Grid (3-col) | `grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5` |
| Icon lib | Lucide React only |
| Toast | Sonner `position="bottom-right" richColors closeButton` |

Shared: touch target `min-h-[44px] min-w-[44px]` · class merge `cn()` from `@/lib/utils`.

---

## 18. File & asset resources

| Asset | Path |
|---|---|
| Master design system | `DESIGN.md` (this file) |
| Marketing components | `src/components/marketing/editorial/` (+ `motion/`, `StickyCTA`, `LiveNewsroom`, `DemoModal`, `AssetPlaceholder`) |
| Marketing constants | `src/components/marketing/editorial/constants.ts` (`CAL_BOOKING_URL`, `A47_NEWS_URL`, `AGENTS`, `SOLUTIONS`, `NAMED_PARTNERS`) |
| Fonts | `src/app/fonts.ts` (Fraunces, Inter via `next/font/google`) |
| Tokens | `src/app/globals.css` (`:root`), `tailwind.config.ts` (`colors`, `fontFamily`) |
| Reduced-motion hook | `src/hooks/useReducedMotion.ts` |
| Six agent marks | `marks/{pulse,verify,canvas,editorial,studio,press}-{hero,card,inline}.{svg,png}` |
| Agent animations | per-agent `* anim.mp4` (Press = `publish anim.mp4`) |
| Founder portraits | `agentic-newstoom/{ali,andre}.png` |
| Customer logos | `public/marketing/logos/{myco,daman-markets,mena-fintech}.svg` (Timebeam placeholdered) |
| Per-page build spec | `docs/A47_Website_Revamp_Brief.md` (authoritative for per-page visuals) |
| Asset punch-list | `docs/marketing-revamp-asset-punchlist.md` (missing assets + usage) |

**Font sources:** Fraunces · Inter — both Google Fonts, served via `next/font/google`, no foundry licensing.

---

## 19. Change log

| Version | Date | Notes |
|---|---|---|
| 3.0 | May 2026 | **Single-palette unification.** Retired the dual-palette: the Editorial system (cream `#F9FAFB` / ink `#1A1A1A` / rust `#B8451E`) is now the **only** palette and governs the product (dashboard, mission-control, workspaces, auth) as well as the marketing site. Coral `#ED2740` / navy `#1A1D34` removed from the UI (logo-export asset only). shadcn semantic tokens remapped to editorial values (primary→rust, secondary→ink, border→rule, sidebar→ink rail, radius→6px); coral-tinted shadows removed in favor of flat hairline surfaces; info status uses editorial teal not SaaS blue; data-viz palette reordered to rust/ink/teal. Positioning aligned to "the agentic newsroom for digital publishers." |
| 2.0 | May 2026 | (Superseded) Master consolidation into a **dual-palette** system — Brand (coral/navy) for product, Editorial (cream/rust) for marketing; Fraunces + Inter unified across both; brand-color + font migrations landed in code. |
| 1.0 | May 2026 | (Superseded) Separate brand spec / marketing / product docs. |

When you update this system, add a row here. Don't ship breaking changes silently.

---

*— A47 Media Master Design System v3.0 · May 2026 · One editorial system, every surface. The single source of truth.*
