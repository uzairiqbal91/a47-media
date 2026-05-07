# A47 Media — Marketing Design System (Editorial)

> **Audience**: AI coding agents. This document is purely prescriptive — use these values for all new UI work on the public marketing site.
> **Scope**: This document governs the public marketing site only — every route under `src/app/(marketing)/` (the `/`, `/how-it-works`, `/solutions/*`, `/customers`, `/company`, `/contact` URLs). It does **not** govern the product (dashboard, mission-control, workspaces, auth) — see [DESIGN.md](DESIGN.md).
> **North star**: the home page (`src/app/(marketing)/page.tsx`) is the visual benchmark. Every marketing page should match its level of polish.
> **Stack**: Tailwind CSS + Next.js App Router + Lucide icons. Class merging: `cn()` from `@/lib/utils`.
> **Theme**: light mode only. Warm off-white surface; near-black ink. No dark mode.
> **Typeface licensing**: all fonts are Google-Fonts-served (Fraunces, Inter) via `next/font/google` — no foundry licensing required.

---

## 0. Why two design systems

A47 ships two surfaces with two intents:

- **The product** (`/dashboard`, etc.) is a SaaS workbench. Operators spend hours per day there. Density, action affordances, and modern shadcn polish matter — DESIGN.md governs.
- **The marketing site** (`a47media.com`) is a publisher-positioning artifact. YC/a16z investors and editors-in-chief land here for ~2 minutes. We need it to *signal* that A47 is a serious vertical agency for publishers, not another horizontal AI SaaS tool. The May 2026 implementation brief is explicit:
  > *"Magazine-grade editorial, not SaaS landing page. References (mood, not styling): The Information, Stratechery, Semafor, Reuters Institute reports. **Anti-reference: Jasper.ai, Writer.com, generic Webflow B2B templates.** If your design language pulls toward those audiences, course-correct."*

These two intents call for two visual languages. The product's red-and-navy SaaS aesthetic is right for the workbench and wrong for the masthead.

---

## 1. Colors

The palette is intentionally restrained. The site should look like an annual report from a serious publication, not a startup product page. Warm rust is the only saturated color and is reserved for primary CTAs, eyebrow labels, and chart highlights.

### Editorial Tokens

| Token | CSS Variable | Hex | Tailwind | Usage |
|-------|-------------|-----|----------|-------|
| Background | `--editorial-bg` | `#FBFAF7` | `bg-editorial-bg` | Page surface (warm off-white) |
| Ink | `--editorial-ink` | `#1A1A1A` | `text-editorial-ink` | Primary text, headlines |
| Muted | `--editorial-muted` | `#7A7A7A` | `text-editorial-muted` | Captions, eyebrows, secondary text |
| Rule | `--editorial-rule` | `#D0D0D0` | `border-editorial-rule` | Hairlines, dividers, card borders |
| Rust | `--editorial-rust` | `#B8451E` | `bg-editorial-rust`, `text-editorial-rust` | Primary CTA, eyebrow accent, top rules |
| Rust hover | `--editorial-rust-hover` | `#9A3818` | `hover:bg-editorial-rust-hover` | Pressed/hover on rust CTAs |
| Teal | `--editorial-teal` | `#0E4A5C` | `text-editorial-teal` | Secondary accent, chart series |
| Callout | `--editorial-callout` | `#F4F1EA` | `bg-editorial-callout` | Pulled-out section backgrounds, pull quotes, warm sections |

### Color Rules

- **Rust is the only saturated color used in chrome**. Use it for the primary CTA button, the eyebrow labels above section headings, top rules on engagement timeline cards, and chart emphasis. Nowhere else.
- **Body text is `text-editorial-ink/85`**. Reserve full `text-editorial-ink` for headlines, key spans, and ink-on-callout pull quotes.
- **No raw Tailwind colors** (`bg-red-500`, `text-blue-600`, `bg-white`, `text-black`, `text-gray-*`). Always use editorial tokens. Exception: the rust CTA's white text (`text-white`) for sufficient contrast on rust.
- **No semantic shadcn tokens** (`bg-primary`, `text-foreground`, `bg-background`) inside `(marketing)/`. Those belong to the product. Editorial pages always reach for `editorial-*` tokens.
- **`bg-white` exception**: only allowed as a defensive surface for third-party iframes (the Cal.com embed wrapper). Never use it for native components.

---

## 2. Typography

Two families, both via `next/font/google`. CSS variables are wired in `src/app/fonts.ts` and applied by `src/app/(marketing)/layout.tsx` via the `theme-editorial` class on the route group root.

| Role | Family | CSS Variable | Tailwind |
|------|--------|--------------|----------|
| Headlines & display | Fraunces | `--font-fraunces` | `font-editorial-serif` |
| Body & UI | Inter | `--font-inter` | `font-editorial-sans` |

The `.theme-editorial` selector in `globals.css` automatically applies Fraunces to all `h1`–`h6` and Inter to body — never write raw `font-['Fraunces']` or `font-['Inter']` declarations.

### Type Scale

The editorial type ramp is intentionally larger than the product's Tailwind scale would allow — magazine-grade hero type tops out at 92px. **Arbitrary `text-[Xpx]` sizes are allowed and expected** in this system. (DESIGN.md bans them for the product because that's a packed UI; here, the type ramp is the design.)

| Role | Mobile | Desktop | Class | Weight |
|------|--------|---------|-------|--------|
| Hero H1 | `text-[44px]` | `text-[80px]` / `text-[92px]` (`/` only) | `font-editorial-serif font-medium tracking-[-0.02em] leading-[1.05]` | 500 |
| Section H1 (subpages) | `text-3xl` | `text-5xl md:text-6xl lg:text-[68px]` | `font-editorial-serif font-medium tracking-[-0.01em] leading-[1.1]` | 500 |
| H2 | `text-3xl` | `text-4xl md:text-[44px]` | `font-editorial-serif font-medium tracking-[-0.01em] leading-[1.1]` | 500 |
| H3 | `text-xl` | `text-2xl md:text-3xl` | `font-editorial-serif leading-[1.15]` | 400-500 |
| Pull quote | `text-2xl` | `text-[28px]` | `font-editorial-serif italic leading-[1.4]` | 400 |
| Stat number | `text-5xl` | `text-6xl` | `font-editorial-serif font-medium tabular-nums leading-none` | 500 |
| Body lg (lede) | `text-lg` | `text-xl` | `font-editorial-sans leading-[1.65]` | 400 |
| Body | `text-base` | `text-[17px]` | `font-editorial-sans leading-[1.7]` | 400 |
| Body sm | `text-[15px]` | `text-[15px]` | `font-editorial-sans leading-relaxed` | 400 |
| Caption / eyebrow | `text-xs` | `text-xs` | `font-editorial-sans uppercase tracking-[0.2em]` | 600 |

Tabular figures: any element with `data-stat` or `tabular-nums` automatically gets `font-variant-numeric: tabular-nums` via the `.theme-editorial` rule.

### Headline rules

- **Two-beat declarative.** Short statement, short statement, second beat earning the first. *"Take the pulse. Surface the signal."* not *"Discover the power of AI-driven monitoring."*
- **Periods over commas in headlines.** No exclamation marks. No emoji.
- **Sentence case everywhere** — headings, buttons, eyebrows, nav. The only exception is eyebrow labels which use `uppercase tracking-[0.2em]`.
- **Em dashes (—)** for emphasis in body. Not hyphens or two-hyphens.

---

## 3. Spacing

The editorial site is generous. Treat each section as a magazine spread, not a packed product page. Don't be afraid of empty space.

### Section Vertical Padding

Use the `<Section>` component (from `src/components/marketing/editorial/Container.tsx`) which provides the canonical scale:

| `spacing` | Class | Usage |
|-----------|-------|-------|
| `sm` | `py-16 md:py-20` | Tighter sections (final CTA reuses) |
| `md` (default) | `py-20 md:py-24` | Standard sections |
| `lg` | `py-24 md:py-32` | Hero sections, key callouts, engagement timelines |

Never write raw `py-X` on a section element directly — use `<Section>`.

### Container Widths

Use the `<Container>` component which provides three widths:

| `size` | Class | Usage |
|--------|-------|-------|
| `narrow` | `max-w-3xl` | Long-form prose (rare on marketing) |
| `default` | `max-w-5xl` | Most sections |
| `wide` | `max-w-6xl` | Hero, agent grid, engagement timeline, charts |

Horizontal padding scale (built into `<Container>`):
```
px-6 sm:px-8 lg:px-10
```

### Spacing Inside Sections

Use Tailwind's spacing scale: `gap-6`, `gap-8`, `gap-10`, `gap-12`, `gap-16`. **Arbitrary pixel gaps (`gap-[40px]`) are not allowed** — that violates DESIGN.md and the rule applies here too.

Internal padding always less than external gap. Card with `p-8` → gap between cards ≥ `gap-10`.

---

## 4. Border & Shadow

The editorial system is intentionally **flat**. SaaS shadows pull the wrong reference (Jasper, Writer); hairline borders read as editorial.

| Context | Class |
|---------|-------|
| Card / cluster | `border border-editorial-rule rounded-sm` |
| Grid divider (cards in a row) | `grid gap-px border border-editorial-rule bg-editorial-rule` (children get `bg-editorial-bg`) — creates a hairline grid |
| Top rule (engagement timeline, founder card) | `border-t-2 border-editorial-ink pt-5` |
| Pull quote top rule | `border-t-2 border-editorial-ink` (with `bg-editorial-callout` body) |
| Section divider | `border-y border-editorial-rule` |

### Border Radius

| Element | Class |
|---------|-------|
| Buttons (rust CTA) | `rounded-sm` (2px — barely rounded, editorial) |
| Cards / clusters | `rounded-sm` |
| Founder portraits, chart containers | `rounded-sm` |
| Avoid | `rounded-lg`, `rounded-xl`, `rounded-full` for non-portrait elements |

**Do not add shadows to cards, sections, or any editorial element.** The Cal.com embed wrapper on `/contact` is the only exception (third-party UI).

---

## 5. Components

All shared components live in `src/components/marketing/editorial/` and are re-exported from `index.ts`. **Always import from there**, never from individual files. Build new components in this directory; don't reach into the product's shadcn/ui components from a marketing page.

| Component | Purpose | Notes |
|-----------|---------|-------|
| `<Container>` | Centered max-width wrapper | sizes: `narrow` / `default` / `wide` |
| `<Section>` | Vertical-padding wrapper | spacings: `sm` / `md` / `lg`; optional `callout` for warm bg |
| `<PrimaryCTA>` | Rust CTA button | Defaults to "Book a pilot" + Cal.com URL, target=_blank, sizes md/lg |
| `<ArrowLink>` | Inline arrow link (secondary CTA) | Underline on hover; supports external + internal |
| `<Eyebrow>` | Small-caps muted label | Used above logo strips and minor labels |
| `<SectionHeading>` | H1/H2/H3 with optional eyebrow | Builds the section ramp consistently |
| `<Prose>` | Body text wrapper | sizes: `base` / `lg`. Auto-styles `<a>` with hairline underline |
| `<LogoStrip>` | Customer wordmarks | Pass `partners` array; renders monochrome wordmarks until SVG logos land |
| `<ThreeStatBlock>` | Three big-number stats | Tabular figures, top hairline rule |
| `<ThreeColumnVS>` | "vs. agencies / vs. SaaS / vs. in-house" three-column block | |
| `<PullQuote>` | Italic quote on callout bg | top-2px-ink rule, optional attribution |
| `<SixAgentGrid>` | 3×2 grid of agent cards | Pass `highlight` to mark current agent (no link) |
| `<WorkflowDiagram>` | Sources → Pulse → ... → Channel flow | Horizontal on lg+, vertical numbered list on mobile |
| `<EngagementTimeline>` | Four-step Week 1–4 timeline | Top-2px-ink rule per step |
| `<EmbeddedChart>` | Chart image + caption | Pass `priority` for above-the-fold |
| `<AgentPageLayout>` | Hero + body + cross-link grid for the six agent pages | Renders the SixAgentGrid at the bottom with current agent highlighted |
| `<FinalCTA>` | Closing rust CTA section | Used on home + every solution page |

### Constants (single source of truth)

`src/components/marketing/editorial/constants.ts` exports the canonical strings. Never inline these:

- `CAL_BOOKING_URL`, `CAL_BOOKING_LINK` — Cal.com 30-min URL + cal-embed link
- `A47_NEWS_URL` — `https://a47news.ai`
- `ALI_EMAIL` — `ali@a47.ae`
- `A47_LINKEDIN_URL` — A47 News Network LinkedIn
- `AGENTS` — six-agent metadata (slug, name, blurb)
- `SOLUTIONS` — three-solution metadata
- `NAMED_PARTNERS` — Myco, Daman Markets, MENA Fintech, Timebeam

---

## 6. Motion

Three durations, three intents. Adopted from DESIGN.md §14 — the rule is universal.

| Token | Class | Usage |
|-------|-------|-------|
| Fast (150ms) | `duration-150` | Micro-interactions: arrow shifts, chevron rotation, hairline-thickness transitions |
| Normal (300ms) | `duration-300` | Color transitions: button hover, link hover, card hover bg |
| Slow (500ms) | `duration-500` | Entrance animations on first view (rare in editorial) |

**Do not use `duration-200`, `duration-400`, `duration-700`, `duration-1000`** — only the three tokens above.

### Animation Rules

- Animate `transform` and `opacity` only. Never animate `width`, `height`, `top`, `left`, or background images.
- Editorial pages should feel **calm**, not animated. No parallax, no scroll-jacking, no blob animations, no full-screen reveals.
- Acceptable: subtle fade-up on first scroll (use `animate-reveal` from `tailwind.config.ts`), hover state on cards (color only), arrow shift on link hover (≤2px), chevron rotation on dropdown.
- Always respect `prefers-reduced-motion` — handled globally in `globals.css`.

---

## 7. Accessibility

### Focus Rings

A global focus ring is applied to every `<a>`, `<button>`, `[role="button"]`, and `<summary>` inside `.theme-editorial` via `globals.css`. The ring is two-tone: 2px of `--editorial-bg` then 2px of `--editorial-rust`, so it stays legible on both warm and callout backgrounds. **You don't need to add `focus-visible:ring-*` classes per component** — but if you have a custom focus treatment, opt out with `focus-visible:shadow-none` and provide your own ring.

### Skip Link

Already wired in `(marketing)/layout.tsx`. Don't remove it.

### Touch Targets

All interactive elements: `min-h-[44px] min-w-[44px]`. Hamburger button is `h-11 w-11`. Inline links inherit from line-height; `<PrimaryCTA size="md">` ships at 44px. Don't shrink these.

### Semantic HTML

- `<button>` for actions, `<Link>` / `<a>` for navigation. Never `<div onClick>`.
- All icons-only buttons: include `aria-label`.
- Decorative icons inside text: `aria-hidden`.
- Pull quotes: use `<figure><blockquote>...</blockquote><figcaption>...</figcaption></figure>`.
- Lists: actually use `<ul>` / `<ol>` for grids of items.

### Charts

Always include a substantive `alt` describing the data, not the file. Pair every chart with a citation in `<figcaption>` (already enforced by `<EmbeddedChart>`).

### External Links

Always include `target="_blank" rel="noopener noreferrer"` for `<a href="https://...">`. The `<ArrowLink external>` and `<PrimaryCTA external>` props handle this automatically.

---

## 8. Voice & Copy

The voice rules from the May 2026 implementation brief (§4) are part of the design system. Treat them as pass/fail:

1. **Two-beat declarative for headlines.** *"Verified before it's written."* not *"Trust your AI-generated content."*
2. **Service framing, never platform framing.** *"We run / we ship / we produce."* not *"Our platform enables."*
3. **Publisher language, not marketer language.** *masthead, byline, file, ship, slot, line, beat, desk.* Not *enterprise, brand, marketer.*
4. **Specifics over adjectives.** *"50,000 stories shipped, zero editorial FTEs"* not *"massive scale."* Numbers earn trust adjectives can't.
5. **Calm confidence, not hype.** Cut every *"revolutionary," "groundbreaking," "powerful," "next-generation."* If something is true, you don't need to claim it's powerful — say what it does.

### Numbers

Always written with the unit visible — *"50,000+ stories," "400+ sources," "40 min."* Never *"50K"* alone. Use thin spaces or non-breaking spaces inside numbers (or just write them out as in the brief).

### Tense & Person

- **Person**: "We" (A47) and "your" (the publisher). Avoid "users," "clients," "customers" — say "newsrooms," "publishers," "publications," "your masthead."
- **Tense**: present tense. *"A47 runs / Verify benchmarks / Studio produces."* Not future ("will run") or marketing-future ("designed to run").

---

## 9. Layout & Routing

### Route Group Boundary

The marketing site lives entirely under `src/app/(marketing)/`. Anything outside that group is **not** the marketing site:

- `/dashboard/**` — product (DESIGN.md)
- `/mission-control` — product (DESIGN.md)
- `/w/[workspaceId]/**` — workspaces (DESIGN.md)
- `/auth/**` — auth (DESIGN.md)
- `/api/**`, `/admin/**` — non-UI

Do not import from `(marketing)/` in product code, and do not import from `dashboard/` in marketing code. The two surfaces share `src/lib/utils.ts` and a few neutral helpers — that's it.

### Layout Structure

```
(marketing)/layout.tsx
└─ <div class="theme-editorial flex min-h-screen flex-col font-editorial-sans">
   ├─ <a href="#main-content" class="sr-only focus:..."> Skip to content
   ├─ <MarketingHeader>
   │  ├─ Logo (links to /)
   │  ├─ Nav: How it works · Solutions ▾ · Customers · Company
   │  ├─ Right cluster: Sign in · Book a pilot (rust CTA)
   │  └─ Mobile: hamburger drawer with full nav, six agents grid, sign in
   ├─ <main id="main-content">
   │  └─ {children}
   └─ <MarketingFooter>
      └─ 4-col: About / Solutions / How A47 works / Connect, offices, legal
```

The `theme-editorial` class on the wrapper is what activates the editorial palette and font scoping. Don't remove it. Don't apply it inside the product.

### Section Composition Pattern

Every section follows this rhythm:

```tsx
<Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
  <Container size="wide">
    <div className="flex flex-col gap-10">
      <SectionHeading eyebrow="The eyebrow" as="h2">
        Section heading.
      </SectionHeading>
      <Prose size="lg">
        <p>Lede paragraph.</p>
      </Prose>
      {/* component, list, grid, chart, etc. */}
    </div>
  </Container>
</Section>
```

Alternate `bg-editorial-bg` (default) and `bg-editorial-callout` (warm pulled section) section by section to create visual rhythm. Use `border-y border-editorial-rule` between sections that share the same bg.

---

## 10. Anti-Patterns

| DO NOT | DO INSTEAD | WHY |
|--------|-----------|-----|
| `bg-primary`, `text-foreground`, `bg-card` | `bg-editorial-rust`, `text-editorial-ink`, `bg-editorial-bg` | Those are product tokens — they'd ship the wrong palette |
| `font-display`, `font-sans` (the product tokens) | `font-editorial-serif`, `font-editorial-sans` | Same reason — product fonts |
| `font-['Fraunces']`, `font-['Inter']` | `font-editorial-serif`, `font-editorial-sans` | Raw font-family bypasses the token system |
| Card shadows (`shadow-md`, `shadow-lg`, the homepage SaaS shadow) | Hairline borders (`border border-editorial-rule`) | Editorial is flat — shadows pull SaaS reference |
| `rounded-lg`, `rounded-xl` on buttons / cards | `rounded-sm` | Editorial uses minimal rounding |
| `rounded-full` outside portraits/avatars | `rounded-sm` or hairline | `rounded-full` reads as SaaS pill |
| `text-gray-*`, `text-neutral-*`, `text-black`, `bg-white` | `text-editorial-muted`, `text-editorial-ink`, `bg-editorial-bg` | Always use editorial tokens (`bg-white` only allowed for third-party iframe wrappers) |
| `duration-200`, `duration-400`, `duration-700` | `duration-150`, `duration-300`, `duration-500` | Three-token motion system |
| `<Link href="https://...">` for external links | `<ArrowLink href="..." external>` or `<a target="_blank" rel="noopener noreferrer">` | Security + accessibility |
| Importing shadcn `<Button>`, `<Card>`, `<Dialog>` etc. | Use editorial components from `src/components/marketing/editorial/` | Keeps editorial visual language intact |
| Building a new component inline | Add to `src/components/marketing/editorial/` and re-export from `index.ts` | One source of truth |
| Hard-coding `https://cal.com/alirizvi-a47/30min` | Import `CAL_BOOKING_URL` from editorial constants | Single source of truth for the booking link |
| Inline customer names (`'Myco'`, `'Daman Markets'`) | Import `NAMED_PARTNERS` from editorial constants | Single source of truth |
| ALL CAPS body copy | Sentence case + `uppercase tracking-[0.2em]` only on small eyebrow labels | Editorial doesn't shout |
| Using `<Eyebrow>` for body emphasis | Use only above section headings or above logo strips | Eyebrows are structural, not decorative |
| Stock SaaS imagery, 3D renders, "abstract digital network" patterns | Editorial photography only — newsrooms, journalists, A47 News screenshots, charts, founder portraits | Brief §5.4 |
| Adding emojis to copy | None | Brief §4.4 — no emojis anywhere |
| Adding exclamation marks to headlines | Periods | Brief §4.4 |

---

## 11. Quick Reference

| What | Value |
|------|-------|
| Page background | `bg-editorial-bg` (`#FBFAF7`) |
| Body text | `text-editorial-ink/85` |
| Heading text | `text-editorial-ink` |
| Muted text | `text-editorial-muted` |
| Primary CTA bg | `bg-editorial-rust` (`#B8451E`) |
| Primary CTA hover | `hover:bg-editorial-rust-hover` |
| Hairline | `border-editorial-rule` |
| Heavy top rule | `border-t-2 border-editorial-ink` |
| Heading font | `font-editorial-serif` (Fraunces) |
| Body font | `font-editorial-sans` (Inter) |
| Card radius | `rounded-sm` |
| Button radius | `rounded-sm` |
| Card surface | hairline border, no shadow |
| Default transition | `transition-colors duration-300` for color, `transition-transform duration-150` for transforms |
| Section vertical padding | `<Section spacing="lg">` (`py-24 md:py-32`) |
| Section horizontal padding | `<Container size="wide">` (`max-w-6xl mx-auto px-6 sm:px-8 lg:px-10`) |
| Booking URL | `CAL_BOOKING_URL` from `editorial/constants` |
| Touch target min | `min-h-[44px] min-w-[44px]` |
| Icon lib | Lucide React only |
| Class merge | `cn()` from `@/lib/utils` |
| Focus ring | Global rule in `globals.css` — opt-out only |
