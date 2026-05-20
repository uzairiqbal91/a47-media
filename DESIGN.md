# A47 Media — Master Design System

> **Audience**: AI coding agents. This document is purely prescriptive — use these values for **all** UI work across both A47 surfaces. It is the single source of truth.
> **Supersedes**: the brand spec (`docs/A47_Design_System.md`), the marketing-editorial system (`DESIGN-MARKETING.md`), and the prior product `DESIGN.md`. Those three docs are consolidated here and removed.
> **Stack**: Next.js 16 App Router + React 19 + Tailwind CSS + shadcn/ui (new-york) + Radix + Lucide. GSAP + Framer Motion for marketing motion. Class merging: `cn()` from `@/lib/utils`.
> **Theme**: Light mode only. Dark-mode CSS variables exist in `globals.css` but are not actively used. Do not add `dark:` variants unless explicitly requested.

---

## 0. How to use this document

A47 ships **two surfaces** with two visual registers. Before writing any UI, decide which surface you are building and use the matching palette + type treatment. **The two registers never mix within a single composition.**

| You are building… | Surface | Palette | Headlines | Body / UI | Governing sections |
|---|---|---|---|---|---|
| `/dashboard/**`, `/mission-control`, `/w/[workspaceId]/**`, `/auth/**` | **Product** | **Brand** (coral / navy / white) | Fraunces | Inter | §3.1, §4, §6.2, §7–§18 |
| Every route under `src/app/(marketing)/` (`/`, `/how-it-works`, `/solutions/*`, `/customers`, `/company`, `/contact`) | **Marketing** | **Editorial** (cream / ink / rust) | Fraunces | Inter | §3.2, §4, §5, §6.1, §7–§10 |

Both surfaces now share the same **typeface system** — Fraunces (headlines) + Inter (body/UI) — but keep **distinct palettes**. The Brand palette is assertive and product-forward; the Editorial palette is restrained and magazine-grade. Pick one register per asset; do not blend them.

> **Migration status (May 2026):** the brand spec values in this doc are **canonical**. Several live code values are mid-migration to match — see [§19 Migration Status](#19-migration-status--change-log) for the exact current-vs-canonical deltas and which units land them. Build new work against the **canonical** values here.

---

## 1. Foundations

### 1.1 The brand in one paragraph

A47 Media is an AI-native service agency for digital publishers. We don't sell software — we run the production layer of a newsroom on a team of six AI agents. The brand reflects this: editorial restraint over SaaS hype, magazine polish over startup color confetti, calm confidence over performative noise. The brand should always read as a publication that happens to ship a product, never as a product that happens to have a marketing site.

### 1.2 The dual-palette principle (the organizing rule)

A47 lives in two visual registers and this system embraces both:

- **The Brand palette** — coral red, deep navy, white. Used where A47 needs to be assertive and product-forward: the logo, the **product/dashboard UI**, social avatars, slide decks, press kits, video lower-thirds. Saturated, modern, scalable.
- **The Editorial palette** — warm cream, near-black, rust accent. Used where A47 reads like the publication it serves: the **marketing website**, longform content, the six agent identity marks, magazine-grade documents. Restrained, mature, editorial.

The two palettes share black and white as a bridge but are otherwise distinct systems with distinct usage rules. **They never mix within a single composition.** The bridge in unavoidable mixed contexts (e.g. a print invoice) is grayscale only.

**Rule of thumb:** if the visitor's posture is *reading*, use the Editorial palette. If their posture is *being signaled to* or *operating a tool*, use the Brand palette.

### 1.3 Design principles

Apply in this order when something feels off:

1. **Editorial over SaaS** (marketing) / **Clarity over cleverness** (product). When in doubt on the marketing site, ask: would this appear in a magazine? On the product, ask: does this make the operator faster and more in control?
2. **Service over software.** Every marketing visual should communicate what A47 does for the publisher, not how the software works.
3. **Specifics over decoration.** A real number, a real logo, a real story beats a stock photo or a gradient every time.
4. **Restraint over reach.** One accent color per composition. One animation per section. One CTA per viewport. Empty space is a feature.
5. **Faces and proof.** Publisher buyers buy from operators they can see and customers they can name. Show both wherever possible.

---

## 2. Logo & identity

The wordmark is "A47" set in a custom geometric sans with characteristic angled cuts, paired with "Media" below in a related sans at lighter weight.

**Locked variations:** **Stacked** ("A47" above, "Media" below) — default for avatars, square crops, social, deck titles, print covers. **Inline** ("A47 Media" on one line) — for nav bars, email signatures, footer, video lower-thirds.

**Color variations (the only approved three):**
- **Brand-light:** "A47" in Coral (`#ED2740`), "Media" in Navy (`#1A1D34`), on white. Default.
- **Brand-dark:** "A47 Media" in white, on Coral (`#ED2740`). For dark/coral backgrounds.
- **Editorial-mono:** entire wordmark in Near-Black (`#1A1A1A`), on warm cream (`#F4F1EA`). **Only** on editorial surfaces — the marketing nav, longform pieces, magazine-grade docs.

**Clear space:** equal to the height of the "M" in "Media" on all four sides. **Minimum sizes:** digital 24px (stacked) / 16px (inline); below that, swap to the "A47" monogram alone.

**Don'ts:** no recoloring, no reproportioning A47 vs Media, no recreating in another font, no effects (shadow / glow / bevel / gradient / outline), no rotation/skew/distortion, no placement over busy imagery.

---

## 3. Color system

### 3.1 Brand palette (product surfaces)

Used on: the logo, the product/dashboard UI, social avatars and post backgrounds, slide decks, press kits, video lower-thirds.

**Raw brand tokens** (canonical hex):

| Token | CSS Variable | Hex | RGB | Use |
|---|---|---|---|---|
| Coral | `--brand-coral` / `--a47-red` | `#ED2740` | 237, 39, 64 | Primary brand color. "A47" in the logo. CTAs, links, active states, accent. |
| Navy | `--brand-navy` / `--a47-navy` | `#1A1D34` | 26, 29, 52 | Secondary. "Media" in the logo. Navy surfaces, sidebar, dark text/headings on brand surfaces. |
| White | `--brand-white` | `#FFFFFF` | 255, 255, 255 | Background on brand surfaces; type on coral. |
| Coral tint | `--brand-coral-tint` | `#FFD9DD` | 255, 217, 221 | Optional 10% tint. Light callout backgrounds. |
| Navy tint | `--brand-navy-tint` | `#E2E3E8` | 226, 227, 232 | Optional 10% tint. Dividers, subtle fills. |
| Coral hover | `--a47-red-hover` | `#E7000B` | — | Hover/pressed on coral elements (product). |
| Navy light | `--a47-navy-light` | `#1C1C47` | — | Scrollbar thumb, layered navy surfaces. |
| Navy dark | `--a47-navy-dark` | `#0A0A1F` | — | Deepest navy fills. |

**shadcn semantic tokens** (the product consumes these — HSL triplets in `globals.css`). Canonical target values reflect the new coral/navy:

| Token | CSS Variable | HSL (target) | Hex | Tailwind | Usage |
|---|---|---|---|---|---|
| Primary | `--primary` | `352 85% 54%` | `#ED2740` | `bg-primary` / `text-primary` | CTAs, links, active states, accent |
| Primary hover | `--primary-dark` | `346 100% 45%` | `#E7000B` | `hover:bg-primary/90` | Hover/pressed on primary |
| Primary foreground | `--primary-foreground` | `0 0% 100%` | `#FFFFFF` | `text-primary-foreground` | Text on primary backgrounds |
| Secondary | `--secondary` | `233 33% 15%` | `#1A1D34` | `bg-secondary` / `text-secondary` | Navy surfaces, sidebar, dark text |
| Secondary foreground | `--secondary-foreground` | `0 0% 100%` | `#FFFFFF` | `text-secondary-foreground` | Text on secondary backgrounds |
| Background | `--background` | `210 20% 98%` | `#F8F9FB` | `bg-background` | Page background |
| Foreground | `--foreground` | `0 0% 4%` | `#0A0A0A` | `text-foreground` | Default body text |
| Card | `--card` | `0 0% 100%` | `#FFFFFF` | `bg-card` | Card surfaces |
| Muted | `--muted` | `240 6% 93%` | `#ECECED` | `bg-muted` | Subtle backgrounds, disabled |
| Muted foreground | `--muted-foreground` | `240 5% 47%` | `#72727A` | `text-muted-foreground` | Secondary text, placeholders |
| Accent | `--accent` | `352 85% 54%` | `#ED2740` | `bg-accent` | Accent (tracks coral) |
| Destructive | `--destructive` | `348 85% 46%` | `#DA1241` | `bg-destructive` | Errors, deletions |
| Border | `--border` | `0 0% 0% / 0.1` | black@10% | `border` | Default borders |
| Ring | `--ring` | `352 85% 54%` | `#ED2740` | `ring-ring` | Focus rings (tracks coral) |

> **HSL conversion note:** `#ED2740` → `hsl(352 85% 54%)` and `#1A1D34` → `hsl(233 33% 15%)` (both round-trip to the intended hex). Minor rounding is inherent to HSL triplets; keep raw-hex brand tokens as **hex** for exact values. Final triplets are verified against live rendering in the migration unit (U2).
> **Destructive proximity:** with coral at `352 85% 54%`, destructive `348 85% 46%` sits only ~4° away in hue. They remain distinguishable by lightness, but keep destructive reserved for genuine error/delete affordances and never place a primary CTA and a destructive control adjacent without a label.

#### Status colors (product)

| Status | Background | Text | Border | Usage |
|---|---|---|---|---|
| Error | `bg-destructive/5` | `text-destructive` | `border-destructive/20` | Validation errors, failures |
| Success | `bg-emerald-50` | `text-emerald-700` | `border-emerald-200` | Confirmations, positive |
| Warning | `bg-amber-50` | `text-amber-700` | `border-amber-200` | Caution states |
| Info | `bg-blue-50` | `text-blue-700` | `border-blue-200` | Informational banners |

#### Status indicator dots (product)

| State | Classes |
|---|---|
| Processing | `w-2 h-2 rounded-full bg-primary animate-pulse` |
| Success | `w-2 h-2 rounded-full bg-emerald-500` |
| Error | `w-2 h-2 rounded-full bg-destructive` |
| Idle | `w-2 h-2 rounded-full bg-muted-foreground` |

#### Sidebar tokens (product)

| Token | HSL (target) | Tailwind | Usage |
|---|---|---|---|
| `--sidebar-background` | `233 33% 15%` | `bg-sidebar` | Navy sidebar background |
| `--sidebar-foreground` | `0 0% 100%` | `text-sidebar-foreground` | White text on sidebar |
| `--sidebar-primary` | `352 85% 54%` | `text-sidebar-primary` | Active nav item (coral) |
| `--sidebar-accent` | `240 50% 19%` | `bg-sidebar-accent` | Hover state on nav items |
| `--sidebar-border` | `240 20% 28%` | `border-[#393B54]` | Sidebar border |
| `--sidebar-ring` | `352 85% 54%` | — | Sidebar focus ring (coral) |

**Dark surfaces rule:** inside navy/dark backgrounds, use `bg-white/10` or `bg-white/20` for layered surfaces — never `bg-muted`.

### 3.2 Editorial palette (marketing surfaces)

Used on: the marketing website, longform editorial content, the six agent identity marks, magazine-grade documents. The palette is intentionally restrained — the site should look like an annual report from a serious publication. **Warm rust is the only saturated color** and is reserved for primary CTAs, eyebrow labels, top rules, and chart emphasis.

| Token | CSS Variable | Hex | Tailwind | Usage |
|---|---|---|---|---|
| Background | `--editorial-bg` | `#F9FAFB` | `bg-editorial-bg` | Default page surface — slightly cool off-white |
| Callout / warm | `--editorial-callout` | `#F4F1EA` | `bg-editorial-callout` | Alternate section bg, pull-quotes, warm callouts (the spec's "bg-warm" role) |
| Ink | `--editorial-ink` | `#1A1A1A` | `text-editorial-ink` | Primary text, headlines, mark line-art |
| Muted | `--editorial-muted` | `#7A7A7A` | `text-editorial-muted` | Secondary text, captions, source citations |
| Rule | `--editorial-rule` | `#D0D0D0` | `border-editorial-rule` | Hairline borders, dividers, card borders |
| Rust | `--editorial-rust` | `#B8451E` | `bg-editorial-rust`, `text-editorial-rust` | Primary CTA, eyebrow accent, top rules, chart emphasis |
| Rust hover | `--editorial-rust-hover` | `#9A3818` | `hover:bg-editorial-rust-hover` | Pressed/hover on rust CTAs (≈6% darken) |
| Teal | `--editorial-teal` | `#0E4A5C` | `text-editorial-teal` | Tertiary accent, secondary chart series — use sparingly |

**Color rules (marketing):**
- **Rust is the only saturated color in chrome.** Primary CTA, eyebrow labels above headings, top rules on timeline cards, chart emphasis. Nowhere else.
- **Body text is `text-editorial-ink/85`.** Reserve full `text-editorial-ink` for headlines, key spans, and ink-on-callout pull quotes.
- **No raw Tailwind colors** (`bg-red-500`, `text-gray-*`, `bg-white`, `text-black`). Always use editorial tokens. Exception: the rust CTA's white text (`text-white`), and `bg-white` only as a defensive surface for third-party iframes (Cal.com embed wrapper).
- **No product/shadcn tokens** (`bg-primary`, `text-foreground`, `bg-background`, `bg-card`) inside `(marketing)/`. Those belong to the product.
- **Never put two `bg-editorial-callout` sections adjacent.** Alternate `bg-editorial-bg` and `bg-editorial-callout` for the magazine-spread rhythm.

### 3.3 Accessibility — approved type-on-background pairs

Each pair clears WCAG AA (4.5:1 body, 3:1 large text):

**Brand palette:** navy on white ✓ · white on navy ✓ · white on coral ✓ (large text only, ~3.4:1) · coral on white ✓ (large/bold only — see note).

**Editorial palette:** ink on bg ✓ · ink on callout ✓ · muted on bg ✓ (large text only) · white on rust ✓ (CTA buttons) · rust on bg ✓ (kicker, larger sizes).

**Forbidden pairs:** muted on callout (use ink) · coral on editorial bg (palette mix + bad contrast) · muted on bg-warm.

> **Coral small-text caveat (product).** Coral `#ED2740` on white is borderline for small text. Use coral-on-white only for text ≥16px bold or ≥18px regular. For smaller red text, use `--destructive` (`#DA1241`). The coral focus ring must be ≥3px / ≥3:1. This is re-verified in the visual-regression pass (U5).

---

## 4. Typography

Both surfaces now share **one type system**: **Fraunces** headlines + **Inter** body/UI. Saira Semi Condensed and Montserrat are retired from the UI type system. (The self-hosted carousel `@font-face` faces — `Saira SemiCondensed Carousel` / `Montserrat Carousel`, loaded from `public/fonts/carousel/*.ttf` — are a separate ComfyUI render-parity contract and are **out of scope** — never touch them.)

### 4.1 Type families

| Role | Family | CSS Variable | Tailwind (product) | Tailwind (marketing) | Weights |
|---|---|---|---|---|---|
| Headlines & display | **Fraunces** | `--font-fraunces` | `font-display` | `font-editorial-serif` | 400, 500, 600 |
| Body, links, CTAs, UI | **Inter** | `--font-inter` | `font-sans` | `font-editorial-sans` | 400, 500, 600, 700 |
| Kicker / eyebrow | **Inter** (uppercase, 600) | `--font-inter` | — | `font-editorial-sans` | 600 |

- All `<h1>`–`<h6>` inherit Fraunces via a base CSS rule (global rule for product; `.theme-editorial` rule for marketing). Inter is the body default.
- Fallback stacks: Fraunces → `Georgia, "Times New Roman", serif`; Inter → `system-ui, -apple-system, sans-serif`.
- **Always use the font tokens** (`font-display`/`font-sans` in product, `font-editorial-serif`/`font-editorial-sans` in marketing). Never write raw `font-['Fraunces']`, `font-['Inter']`, or `font-['Saira_Semi_Condensed']`.
- **Kicker is resolved to Inter 600** (spec §4.3 + the brief's consistent usage), not Montserrat. Montserrat is retired from the UI type system; only the carousel `Montserrat Carousel` face survives, for render parity.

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

> Fraunces is metrically wider than Saira at the same size. Heading-dense product surfaces and constrained `font-display` slots (tabs, badges, breadcrumbs, sidebar nav, table column headers, dropdown triggers) are audited for overflow/clipping post-swap (U5); apply a size cap, a per-slot fallback, or a small weight/leading retune where needed. Headings on the product moved from Saira 700 to Fraunces 500–600 — use the lighter end to avoid a heavy serif look.

### 4.3 Editorial type scale (marketing)

The editorial ramp is intentionally larger than the product's — magazine-grade hero type tops out at 92px. **Arbitrary `text-[Xpx]` sizes are allowed and expected** here (the type ramp *is* the design).

| Role | Mobile | Desktop | Class | Weight |
|---|---|---|---|---|
| Hero H1 | `text-[44px]` | `text-[80px]` / `text-[92px]` (`/` only) | `font-editorial-serif font-medium tracking-[-0.02em] leading-[1.05]` | 500 |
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

- Family: **Inter, 600 weight** · Size: 13px · Case: UPPERCASE · Letter-spacing: 0.08em (`tracking-[0.2em]` in the editorial scale) · Color: `--editorial-rust` (`#B8451E`) · Margin below: 12px.
- Use only above section headings or above logo strips — structural, not decorative. Don't substitute italics/oblique.

### 4.5 Headline & typography rules

- **Two-beat declarative headlines.** Short statement, short statement. *"Verified before it's written."* not *"Trust your AI-generated content."*
- **Sentence case everywhere** (headings, buttons, eyebrows, nav). Only eyebrow labels use `uppercase tracking-[0.2em]`.
- **Periods over commas in headlines.** No exclamation marks, no emoji.
- **Real punctuation:** `—` (em dash), `–` (en dash), `'`/`"` (curly quotes), `…` (ellipsis). Not `--`, `'`, `"`, `...`.
- **Body line length 60–75 chars.** Single space after periods. Tabular figures on stat blocks.

---

## 5. The six agents (editorial illustration)

The six agent identity marks are the brand's signature visual asset. They live in the **Editorial** register only.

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
| `<WorkflowDiagram>` | Sources → Pulse → … → Channel flow | Horizontal lg+, vertical numbered list mobile |
| `<EngagementTimeline>` | Four-step Week 1–4 timeline | Top-2px-ink rule per step |
| `<EmbeddedChart>` | Chart image + caption | `priority` for above-the-fold |
| `<AgentPageLayout>` | Hero + body + cross-link grid for agent pages | |
| `<FinalCTA>` | Closing rust CTA section | Home + every solution page |

**Editorial component specs (from spec §6):**
- **Primary CTA:** bg `--editorial-rust`, text white Inter 500 14px, padding 10px 20px, `rounded-sm`, hover ~6% darken. Use for book-a-pilot / primary conversions.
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

shadcn/ui (new-york). Use `CardHeader`/`CardTitle`/etc. from shadcn for structured cards. Import from `@/components/ui/*`.

**Button** — primary CTA north-star classes:
```
bg-primary text-white font-bold rounded-[8px] px-6 py-3 text-lg
shadow-[0px_10px_15px_rgba(237,39,64,0.2),0px_4px_6px_rgba(237,39,64,0.2)]
hover:brightness-110 hover:shadow-[0px_14px_20px_rgba(237,39,64,0.3),0px_6px_8px_rgba(237,39,64,0.3)]
transition-all duration-300
focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-ring
```
> Button shadows use the coral RGB (`237,39,64`). Variants: `default` (+shadow) / `outline` (`bg-muted/50 border-input font-bold`) / `ghost` / `destructive` / `link`. Sizes: `default` (h-9 px-4), `sm` (h-8 px-3), `lg` (h-10 px-8), `icon` (h-9 w-9). Disabled → `opacity-50 cursor-not-allowed`. Loading → `<Loader2 className="h-4 w-4 animate-spin" />`, maintain width with `min-w-[original]`.

**Card:**
```
rounded-lg border bg-card text-card-foreground
shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)] p-6
hover:shadow-[0px_30px_40px_0px_rgba(0,0,0,0.1)] hover:-translate-y-1
transition-all duration-300
```

**Input:** `h-9 w-full rounded-lg border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50`. `<Textarea>` adds `min-h-[60px]`, no fixed height.

**Badge:** Default `bg-primary text-white rounded-full px-3 py-1 text-xs font-semibold`; Secondary `bg-secondary text-white …`; Outline `border text-foreground …`; Image overlay `bg-white/20 backdrop-blur-sm text-white rounded-[16px] text-[10px] font-semibold`.

**Dialog/Modal:** `fixed inset-0 z-50`; overlay `bg-black/80` (or `/50`); content `bg-background rounded-lg border p-6 shadow-lg max-w-lg animate-in fade-in zoom-in-95`; close X top-right; mobile full-screen (`inset-0 rounded-none`).

**Tabs:** `TabsList: bg-muted rounded-lg p-1`; `TabsTrigger: rounded-md px-3 py-1 text-sm font-medium data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow`.

**Select / Dropdown:** shadcn defaults; content `rounded-lg bg-popover shadow-[0px_15px_30px_0px_rgba(10,10,31,0.05)] border p-1`.

**Sheet (sidebar):** navy bg with coral active states; mobile sheet `w-[280px] bg-secondary border-none p-0`.

**Avatar:** `h-10 w-10` default / `h-8 w-8` small / `h-9 w-9` header; fallback `bg-secondary text-white text-xs font-bold` 2-letter initials.

**Tooltip:** Radix via shadcn; content `rounded-lg bg-popover text-popover-foreground border shadow-md px-3 py-1.5 text-sm`.

**Other:** Links (internal `<Link>` `text-primary hover:text-primary/80`; external `target="_blank" rel="noopener noreferrer"` + `<ExternalLink className="w-3 h-3" />`). CopyButton (`Copy`→`Copied!`, 2s). Separator `bg-border h-[1px]`/`w-[1px]`. Switch off `bg-[hsl(var(--switch-background))]` / on `bg-primary`. Label `text-sm font-medium leading-none`. ScrollArea custom scrollbar `w-[6px] rounded-full bg-[#1C1C47] hover:bg-primary`. Toast Sonner `position="bottom-right" richColors closeButton`. Spinner `<Loader2 className="h-4 w-4 animate-spin" />`. Accordion standard (`accordion.tsx`) + wizard (`wizard-accordion.tsx`).

### 6.3 Data display, forms & wizards (product)

**Card grid (primary data pattern — no HTML tables in the codebase):** `grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5`, each card `group flex flex-col rounded-lg border bg-card overflow-hidden hover:shadow-xl transition-all duration-300` with an `aspect-[16/9] bg-muted` image, badges overlaid bottom, `font-display` title (`line-clamp-2`), `text-sm text-muted-foreground` body, meta row. Column patterns: articles/library 1→2→3, templates 1→2→3-4, settings 1→1-2→2.

**Field groups:** `space-y-4`; each field `<Label htmlFor>` + input with `mt-1.5`. **Filter dropdowns:** `text-xs font-medium text-muted-foreground uppercase tracking-wide` label + native `<select>` (`rounded-lg border bg-background px-3 py-2 text-sm focus:ring-2 focus:ring-ring`).

**Wizard accordion** (`wizard-accordion.tsx`, multi-step workflows) — step states: Active (`bg-primary text-white` circle, `text-sm font-bold font-display`, open full-width), Completed (`bg-secondary text-white` checkmark, summary + "Change" button `border text-xs px-2.5 py-1 rounded-full hover:border-primary hover:text-primary`), Pending (`bg-muted text-muted-foreground` number, `opacity-60`, disabled).

**Progress bars:** container `h-2 bg-muted rounded-full overflow-hidden`, fill `bg-primary rounded-full transition-all duration-500 ease-out`. Item status icons: Done `w-6 h-6 rounded-full bg-emerald-500` + check, Failed `bg-destructive` + X, Processing `Loader2 h-5 w-5 text-primary animate-spin`, Queued `bg-muted text-muted-foreground` + number.

---

## 7. Layout & spacing

### 7.1 Editorial spacing scale (canonical tokens)

| Token | Value | Use |
|---|---|---|
| `--space-1` … `--space-10` | 4 / 8 / 12 / 16 / 24 / 32 / 48 / 64 / 96 / 128 px | 1=tiny, 5=container pad, 6=card pad, 7=between sub-sections, 8=between grid cards, 9=major sections, 10=hero/footer gaps |

**Layout:** container max 1152px (`--container-max`), narrow 1024px (`--container-narrow`), horizontal pad 40px desktop / 24px tablet / 16px mobile. 12-column grid, 24px gutter; most components 8-column centered.

**Marketing section rhythm:** use `<Section>` (`sm` `py-16 md:py-20` / `md` `py-20 md:py-24` / `lg` `py-24 md:py-32`) and `<Container>` (`px-6 sm:px-8 lg:px-10`). Alternate `bg-editorial-bg`/`bg-editorial-callout` section by section — never two warm sections adjacent. Internal padding always less than external gap (`p-8` card → `gap-10` between). Arbitrary pixel gaps (`gap-[40px]`) not allowed in marketing.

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

**Dashboard:** `h-screen flex bg-[#F9FAFB]` → fixed navy sidebar (`z-40`, collapsed `w-20` / expanded `w-[280px]` on hover, 250ms expand / 150ms collapse, `transition-[width] duration-300`, `hidden lg:flex`) + main (`flex-1 flex-col lg:pl-20`) with sticky header (`z-30`) and content (`flex-1 overflow-y-auto px-4 lg:px-8 py-8`). Sidebar active = `text-sidebar-primary` (coral); hover = `bg-sidebar-accent`; border `border-r border-[#393B54]`; mobile = Sheet drawer `w-[280px] bg-secondary`.

### 7.4 Z-index system (product)

`z-10` base content · `z-20` interactive panels · `z-[25]` floating indicators · `z-30` sticky headers · `z-40` sidebar · `z-50` modals/dropdowns/popovers · `z-[60]` mobile overlays · `z-[100]` skip-to-content link. Never introduce arbitrary z-indices.

### 7.5 Border radius (product)

Cards/modals/dropdowns/inputs `rounded-lg` (10px, `var(--radius)`); buttons `rounded-[8px]`; badges/pills `rounded-full`; image badge overlays `rounded-[16px]`.

---

## 8. Motion

### 8.1 Duration & easing tokens (both surfaces)

| Token | Value | Tailwind | Use |
|---|---|---|---|
| Fast | 150ms | `duration-150` | Micro-interactions: hover, toggle, arrow shift, chevron |
| Normal | 300ms | `duration-300` | Color transitions, dropdowns, panel transitions |
| Slow | 500ms / 600ms | `duration-500` | Page transitions, modals, large reveals |
| Narrative | 1200ms | — | Counter animations, chart line draws |

Do **not** use `duration-200`, `duration-400`, `duration-700`, `duration-1000`. Easing: `--ease-out-soft cubic-bezier(0.2,0,0,1)` (default), `--ease-in-out-editorial cubic-bezier(0.65,0,0.35,1)` (state transitions), `--ease-linear` (continuous loops). Default product transition: `transition-all duration-300 ease-out` (also `.transition-smooth`).

### 8.2 Motion principles

- Animate `transform` and `opacity` only — never `width`, `height`, `top`, `left`, or background images.
- **One signature movement per section.** Editorial pace is slower and more deliberate than SaaS — no bouncy easing, no parallax/scroll-jacking on the marketing site beyond the documented recipes.
- Motion earns its place — if it adds no information or feeling, remove it.

### 8.3 Reduced motion (mandatory)

All motion honors `prefers-reduced-motion: reduce` — animations don't disappear, they become **instant (end-state)**. `globals.css` zeroes animation/transition durations globally; the GSAP/Framer motion wrappers additionally short-circuit to end-state in JS (JS-driven timelines aren't CSS transitions). Reuse the existing `src/hooks/useReducedMotion.ts` — do not fork a second hook.

### 8.4 Marketing motion library (GSAP + Framer)

The reusable recipes live in `src/components/marketing/motion/`. **Runtime split:** `pinnedFlow` (and any ScrollTrigger pin + scrub recipe) uses **GSAP + ScrollTrigger** (+ `@gsap/react` `useGSAP` for cleanup); `fadeUpOnScroll`, `countUp`, `drawOnScroll`, `parallaxImage`, `marquee` use the already-installed **Framer Motion** (`motion@12`). All are `'use client'`, guard SSR (no `window` at module scope), register ScrollTrigger once, and short-circuit under reduced motion.

Signature animations: **stat counter** (0→target on scroll-in, 1200ms ease-out, thousands separator, once per session); **chart line draw** (left-to-right on scroll-in, 1500ms, labels fade in last); **agent hover** (static mark plays its loop on hover / autoplay on mobile); **CTA hover** (6% darken, no movement, 150ms); **section enter** (fade up 20px, 300ms, disabled under reduced motion).

### 8.5 Product custom animations

Defined in `tailwind.config.ts` (all respect reduced motion): `animate-float` (6s ±20px), `animate-float-subtle` (5s ±4px), `animate-pulse-soft` (4s opacity 0.4→0.7), `animate-reveal` (0.8s fade+slide-up 20px), `animate-premium-reveal` (1.2s fade+slide+scale+blur), `animate-shimmer` (2s sweep), `animate-ticker` (20s marquee -50%). Utilities in `globals.css`: `.transition-smooth`, `.border-glow-hover`, `.wizard-card-shimmer`, billing shimmer/glow.

---

## 9. Imagery & iconography

**Photography (marketing):** magazine-editorial documentary, not corporate marketing. Founder portraits — soft directional natural light, neutral warm-off-white wall, half/chest-up crop, slight grain, warm grade, solid neutral wardrobe (reference: Bloomberg Businessweek, Wired, The Information). Newsroom B-roll — no people, soft window light, screens softly out of focus, warm grade. Customer-work imagery — real screenshots of the customer's published A47 output (with permission), browser/device frame, no filters.

**Avoid (marketing):** stock photos, 3D renders, gradient-mesh backgrounds, "AI brain"/neural-network clichés, generic Heroicons/Lucide in marketing contexts, drop shadows, glow effects.

**Iconography:**
- **Marketing**: agent identity marks (§5) + third-party platform logos in official monochrome (`#1A1A1A` on cream). If a UI icon is needed, draw it in the agent-mark line-art style — do **not** use generic icon sets on customer-facing marketing surfaces.
- **Product**: **Lucide React only**. Sizes — inline `h-4 w-4` (16px), in buttons `h-4/5 w-4/5`, standalone `h-6 w-6` (24px), hero/empty `h-12 w-12` (48px). Default stroke width 2.

**Charts (marketing):** follow the locked editorial chart style (§6.1). **Data-viz palette (product)** — 6-series: `#ED2740` (coral, primary), `#1A1D34` (navy), `#1A7F7F` (teal), `#7B3FF2` (purple), `#FFD600` (amber), `#6A7282` (slate). Area fills 60% opacity, lines/points 100%. Never use color alone to convey meaning — always pair with labels.

**Next.js Image (product):** `next/image` for all images, `priority` for above-the-fold. Aspect ratios — `aspect-[16/9]` (hero/card), `aspect-square` (avatars), `aspect-[4/3]` (thumbnails). Container pattern `relative aspect-[16/9] bg-muted overflow-hidden rounded-lg` with `<Image fill className="object-cover" />` (always `bg-muted` fallback).

**Gradients & backdrop blur (product):** dark image overlay (text over images) `bg-gradient-to-t from-black/90 via-black/50 to-transparent` (`absolute bottom-0 inset-x-0 p-6 pt-24`); auth bg `bg-gradient-to-b from-gray-50 to-gray-100`; subtle highlight `bg-gradient-to-br from-primary/5 to-primary/10`. Backdrop blur: `backdrop-blur-sm` (2px — popovers, image badge overlays) only. Avoid heavy blur (`backdrop-blur-xl`) — use solid `bg-card`/`bg-muted/50`. No glassmorphism.

---

## 10. Loading, empty & error states (product)

**Skeleton:** `animate-pulse bg-muted rounded-lg`, match content layout, preserve card shells. If content loads <1s, show nothing (no flash).

**Empty states:** `flex flex-col items-center justify-center text-center max-w-[400px] mx-auto py-12` → icon (`h-12 w-12 text-muted-foreground`) → heading (`font-display text-lg font-semibold`) → description (`text-sm text-muted-foreground`) → CTA. Never a dead end — always a next action.

**Error states:** Field — `text-destructive text-sm` below input + `border-destructive` on input. Section — `bg-destructive/5 border border-destructive/20 rounded-lg p-4` + retry. Page — centered icon + heading + description + retry. Toast — `toast.error()` via Sonner. Always use semantic tokens (`text-destructive`, `bg-destructive/5`, `border-destructive/20`) — never `text-red-800` / `bg-red-50`.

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

**Words** — USE: newsroom · masthead · byline · file · ship · publisher · editor · service · agency · we run/produce/ship · verified · benchmarked · sourced · concrete numbers · clone/learn/mimic/match/preserve. AVOID: enterprise · brand · marketer · content team · platform · solution · system · empowers · enables · intelligent · smart · AI-driven · powerful · fast · scalable · transform · revolutionize · disrupt.

**Numbers:** always with the unit visible — *"50,000+ stories," "400+ sources," "40 min"* — never *"50K"* alone. **Person/tense:** "we" (A47) + "your" (the publisher), present tense. Avoid "users/clients/customers" — say "newsrooms / publishers / your masthead". **No emojis anywhere. No exclamation marks in headlines.**

**Product copy:** sentence case everywhere (except overline/eyebrow); button labels verb or verb+noun, max 3 words ("Create video", "Save"); destructive labels specific ("Delete workspace"); error messages calm/specific/actionable; success brief ("Workspace created"); loading silent (skeletons, never "Loading…").

---

## 12. Accessibility (both surfaces)

- **Focus:** product uses `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-ring`; marketing has a global two-tone rust ring on `<a>`/`<button>`/`[role=button]`/`<summary>` inside `.theme-editorial` (opt out with `focus-visible:shadow-none`). Use `focus-visible`, not `focus`.
- **Skip link:** both layouts include a skip-to-content link (`z-[100]`). Don't remove it.
- **Touch targets:** all interactive elements `min-h-[44px] min-w-[44px]`, ≥8px gap between adjacent targets.
- **Semantic HTML:** `<button>` for actions, `<a>`/`<Link>` for navigation — never `<div onClick>`. Icon-only buttons need `aria-label`; decorative icons `aria-hidden`. Pair inputs with `<Label htmlFor>`. Use real `<ul>`/`<ol>`; pull quotes use `<figure><blockquote>…</figcaption></figure>`.
- **Color never alone** — always pair with text/icon. Charts get substantive `alt` describing the data + a citation.
- **External links:** always `target="_blank" rel="noopener noreferrer"`.

---

## 13. Scrollbars (product)

Custom scrollbars configured globally in `globals.css` — no per-element styling. Width 6px (`scrollbar-width: thin`), thumb `#1C1C47` (navy light) → hover coral, transparent track, fully rounded thumb.

---

## 14. Responsive & breakpoints

Breakpoints: default 0px (mobile-first) · `sm:` 640px · `md:` 768px · `lg:` 1024px · `xl:` 1280px. Test at 320 / 768 / 1024 / 1440 / 2560px. Product responsive behavior: nav → hamburger Sheet (mobile) / hover-expand sidebar (desktop); grid 1-col → 2–4-col; modals full-screen → centered `max-w-lg`; CTAs `w-full` → auto. The marketing iframe pattern breaks at **1024px** (desktop live iframe / mobile static fallback).

---

## 15. Design tokens (copy-paste)

Canonical values for both palettes. The Brand palette governs the product; the Editorial palette governs the marketing site.

```css
:root {
  /* Brand palette (product) */
  --brand-coral:        #ED2740;
  --brand-navy:         #1A1D34;
  --brand-white:        #FFFFFF;
  --brand-coral-tint:   #FFD9DD;
  --brand-navy-tint:    #E2E3E8;

  /* Editorial palette (marketing) */
  --editorial-bg:         #F9FAFB;
  --editorial-callout:    #F4F1EA;  /* spec "bg-warm" role */
  --editorial-ink:        #1A1A1A;
  --editorial-muted:      #7A7A7A;
  --editorial-rule:       #D0D0D0;
  --editorial-rust:       #B8451E;
  --editorial-rust-hover: #9A3818;
  --editorial-teal:       #0E4A5C;

  /* shadcn semantic tokens (product) — HSL triplets */
  --background:    210 20% 98%;
  --foreground:    0 0% 4%;
  --card:          0 0% 100%;
  --primary:       352 85% 54%;   /* #ED2740 */
  --primary-dark:  346 100% 45%;  /* #E7000B */
  --secondary:     233 33% 15%;   /* #1A1D34 */
  --muted:         240 6% 93%;
  --muted-foreground: 240 5% 47%;
  --accent:        352 85% 54%;
  --destructive:   348 85% 46%;   /* #DA1241 */
  --ring:          352 85% 54%;
  --radius:        0.625rem;       /* 10px */
  --sidebar-background: 233 33% 15%;
  --sidebar-primary:    352 85% 54%;
  --sidebar-ring:       352 85% 54%;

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
  --radius-button: 8px;  --radius-card: 10px;  --nav-height: 81px;
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
```

> **Carousel fonts (do not modify):** `globals.css` also defines self-hosted `@font-face` faces `Saira SemiCondensed Carousel` and `Montserrat Carousel` (from `public/fonts/carousel/*.ttf`). These have a ComfyUI render-parity contract and are **out of scope** for the UI type system — never remove or repoint them.

**Google Fonts load** (Fraunces + Inter — Saira/Montserrat dropped from Google load; loaded via `next/font/google` in `src/app/fonts.ts`):
```html
<link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
```

---

## 16. Anti-patterns

### Marketing (editorial)

| DO NOT | DO INSTEAD | WHY |
|---|---|---|
| `bg-primary`, `text-foreground`, `bg-card` | `bg-editorial-rust`, `text-editorial-ink`, `bg-editorial-bg` | Product tokens ship the wrong palette |
| `font-display`, `font-sans` (product tokens) | `font-editorial-serif`, `font-editorial-sans` | Use the marketing font tokens |
| `font-['Fraunces']`, `font-['Inter']` | `font-editorial-serif`, `font-editorial-sans` | Raw font-family bypasses the tokens |
| Card shadows (`shadow-md`, `shadow-lg`) | Hairline `border border-editorial-rule` | Editorial is flat |
| `rounded-lg`/`rounded-xl`/`rounded-full` (non-portrait) | `rounded-sm` | Editorial uses minimal rounding |
| `text-gray-*`, `text-black`, `bg-white` | editorial tokens (`bg-white` only for iframe wrappers) | Token system |
| `duration-200/400/700` | `duration-150/300/500` | Three-token motion |
| Importing shadcn `<Button>`/`<Card>`/`<Dialog>` | editorial components from `src/components/marketing/editorial/` | Keep editorial language intact |
| Hard-coding `https://cal.com/...` or customer names | `CAL_BOOKING_URL` / `NAMED_PARTNERS` from editorial constants | Single source of truth |
| Stock SaaS imagery, 3D renders, emojis, `!` in headlines | editorial photography, periods | Brand voice |

### Product

| DO NOT | DO INSTEAD | WHY |
|---|---|---|
| `bg-red-500`, `bg-blue-600` | `bg-primary`, `bg-destructive` | Raw colors bypass the theme |
| `text-gray-*`, `text-neutral-*` | `text-muted-foreground` | Semantic tokens only |
| `bg-white`, `text-black` | `bg-card`/`bg-background`, `text-foreground` | Semantic tokens |
| `text-red-800`, `bg-red-50` | `text-destructive`, `bg-destructive/5` | Semantic error tokens |
| `font-sans` on headings | `font-display` | Headings use Fraunces |
| `font-['Saira_Semi_Condensed']`, `font-['Montserrat']` | `font-display`, `font-sans` | Raw font-family bypasses tokens; Saira/Montserrat retired from UI |
| `text-[13px]`, `text-[18px]`, `px-[81px]`, `gap-[40px]` | Tailwind scale (`text-sm`, `text-lg`, `px-20`, `gap-10`) | Arbitrary values break the scale |
| `rounded-xl` on cards / `rounded-md` on buttons | `rounded-lg` (cards) / `rounded-[8px]` (buttons) | Single radius per role |
| `editorial-*` / `marketing-*` tokens in product | `bg-primary`, `bg-background`, `text-foreground` | Editorial tokens belong to `(marketing)/` only |
| `next/dynamic` with `{ ssr: false }` in a Server Component | direct import of a `'use client'` component | Breaks in Server Components |
| `<div onClick>`, arbitrary z-index, `"Loading…"` text, glassmorphism | semantic HTML, z-tiers (§7.4), skeletons, solid bg | Consistency + a11y |

---

## 17. Quick reference

### Marketing (editorial)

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

### Product (brand)

| What | Value |
|---|---|
| Primary coral / navy | `#ED2740` → `bg-primary` / `#1A1D34` → `bg-secondary` |
| Page / card / muted bg | `bg-background` / `bg-card` / `bg-muted` |
| Body / secondary / error text | `text-foreground` / `text-muted-foreground` / `text-destructive` |
| Heading / body font | `font-display` (Fraunces) / `font-sans` (Inter) |
| Button / card radius | `rounded-[8px]` / `rounded-lg` (10px) |
| Card / button shadow | `shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)]` / coral-tinted (§6.2) |
| Default transition | `transition-all duration-300 ease-out` |
| Responsive padding | `px-5 sm:px-8 md:px-12 lg:px-24` |
| Z-index modal / sidebar / header | `z-50` / `z-40` / `z-30` |
| Focus ring | `focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-ring` |
| Scrollbar thumb | `#1C1C47` → hover coral, 6px |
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

## 19. Migration status & change log

### Migration status (May 2026)

This master records **spec-canonical** values. The brand-color and font migrations land in code via the foundation units (U2–U4); until they do, these deltas exist between this doc and live code:

| Concern | Current code | Canonical (this doc) | Lands in |
|---|---|---|---|
| Editorial bg | `#FBFAF7` | `#F9FAFB` | U3 |
| Brand coral (`--a47-red`, `--marketing-red`, `colors.a47.red`, `--primary`/`--accent`/`--ring`/`--sidebar-primary`/`--sidebar-ring`) | `#FF3C51` (`353 100% 62%`) | `#ED2740` (`352 85% 54%`) | U2 |
| Brand navy (`--a47-navy`, `--marketing-navy`, `colors.a47.navy`, `--secondary`/`--sidebar-background`) | `#12122E` (`240 44% 13%`) | `#1A1D34` (`233 33% 15%`) | U2 |
| Heading font (`font-display`, global `h1–h6`) | Saira Semi Condensed | Fraunces | U4 |
| Product body font (`font-sans`, `<body>`) | Montserrat | Inter | U4 |
| Kicker/eyebrow | (was "Montserrat" in requirements) | **Inter 600** (resolved) | n/a (doc) |

Editorial ink/muted/rule/rust/teal/callout already match spec — no change. The `--marketing-*` token family is value-migrated but **retained** pending a usage audit (U6); the `.dark` block is left as-is (light mode only). After U2–U4 ship, the "current code" column collapses into the canonical values and this table can be retired.

### Change log

| Version | Date | Notes |
|---|---|---|
| 2.0 | May 2026 | **Master consolidation.** Unified the brand spec (`docs/A47_Design_System.md`), the marketing-editorial system (`DESIGN-MARKETING.md`), and the product system (prior `DESIGN.md`) into one machine-parseable master. Dual-palette principle as the organizing rule; spec-canonical brand colors (coral `#ED2740`, navy `#1A1D34`) + editorial bg `#F9FAFB`; Fraunces headlines + Inter body across both surfaces (Saira/Montserrat retired from UI, carousel faces preserved); kicker resolved to Inter 600. Product-only systems (status, sidebar, data-viz, components, motion, loading/empty/error, anti-patterns, quick-reference) carried over and reconciled to the new brand colors. |
| 1.0 | May 2026 | (Superseded) Separate brand spec / marketing / product docs. |

When you update this system, add a row here and update §19 migration status if values move. Don't ship breaking changes silently.

---

*— A47 Media Master Design System v2.0 · May 2026 · The single source of truth for both surfaces.*
