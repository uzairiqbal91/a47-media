# A47 Media — Product Design System

> **Audience**: AI coding agents. This document is purely prescriptive — use these values for all new UI work.
> **Scope**: This document governs A47's **product surfaces** — `/dashboard`, `/dashboard/**`, `/mission-control`, `/w/[workspaceId]/**`, and `/auth/**`. It does **not** govern the public marketing site at `a47media.com` (`/`, `/how-it-works`, `/solutions`, `/customers`, `/company`, `/contact`).
> **Marketing site**: see [DESIGN-MARKETING.md](DESIGN-MARKETING.md). The public site ships an editorial visual language by design (warm rust + Fraunces serif, magazine-grade restraint) that is intentionally distinct from this product system. The two share infrastructure (Next.js, Tailwind, Lucide) but ship different visual languages on purpose.
> **North star**: For the product, the dashboard surfaces (`/dashboard`, `/mission-control`) are the visual benchmark — every product page should match their level of polish.
> **Stack**: shadcn/ui (new-york) + Tailwind CSS + Radix primitives. Class merging: `cn()` from `@/lib/utils`.
> **Theme**: Light mode only. Dark mode CSS variables exist in `globals.css` but are not actively used. Do not add `dark:` variants unless explicitly requested.

---

## 1. Colors

### Brand & Semantic Tokens

| Token | CSS Variable | HSL | Hex | Tailwind | Usage |
|-------|-------------|-----|-----|----------|-------|
| Primary | `--primary` | `353 100% 62%` | `#FF3C51` | `bg-primary` / `text-primary` | CTAs, links, active states, accent |
| Primary hover | `--primary-dark` | `346 100% 45%` | `#E7000B` | `hover:bg-primary/90` | Hover/pressed on primary elements |
| Primary foreground | `--primary-foreground` | `0 0% 100%` | `#FFFFFF` | `text-primary-foreground` | Text on primary backgrounds |
| Secondary | `--secondary` | `240 44% 13%` | `#12122E` | `bg-secondary` / `text-secondary` | Navy surfaces, sidebar, dark text |
| Secondary foreground | `--secondary-foreground` | `0 0% 100%` | `#FFFFFF` | `text-secondary-foreground` | Text on secondary backgrounds |
| Background | `--background` | `210 20% 98%` | `#F8F9FB` | `bg-background` | Page background |
| Foreground | `--foreground` | `0 0% 4%` | `#0A0A0A` | `text-foreground` | Default body text |
| Card | `--card` | `0 0% 100%` | `#FFFFFF` | `bg-card` | Card surfaces |
| Muted | `--muted` | `240 6% 93%` | `#ECECED` | `bg-muted` | Subtle backgrounds, disabled |
| Muted foreground | `--muted-foreground` | `240 5% 47%` | `#72727A` | `text-muted-foreground` | Secondary text, placeholders |
| Destructive | `--destructive` | `348 85% 46%` | `#DA1241` | `bg-destructive` | Errors, deletions |
| Border | `--border` | `0 0% 0% / 0.1` | black@10% | `border` | Default borders |
| Ring | `--ring` | `353 100% 62%` | `#FF3C51` | `ring-ring` | Focus rings |

### Status Colors

| Status | Background | Text | Border | Usage |
|--------|-----------|------|--------|-------|
| Error | `bg-destructive/5` | `text-destructive` | `border-destructive/20` | Validation errors, failures |
| Success | `bg-emerald-50` | `text-emerald-700` | `border-emerald-200` | Confirmations, positive |
| Warning | `bg-amber-50` | `text-amber-700` | `border-amber-200` | Caution states |
| Info | `bg-blue-50` | `text-blue-700` | `border-blue-200` | Informational banners |

### Status Indicator Dots

For small inline status indicators:

| State | Classes |
|-------|---------|
| Processing | `w-2 h-2 rounded-full bg-primary animate-pulse` |
| Success | `w-2 h-2 rounded-full bg-emerald-500` |
| Error | `w-2 h-2 rounded-full bg-destructive` |
| Idle | `w-2 h-2 rounded-full bg-muted-foreground` |

### Sidebar Tokens

| Token | HSL | Tailwind | Usage |
|-------|-----|----------|-------|
| `--sidebar-background` | `240 44% 13%` | `bg-sidebar` | Navy sidebar background |
| `--sidebar-foreground` | `0 0% 100%` | `text-sidebar-foreground` | White text on sidebar |
| `--sidebar-primary` | `353 100% 62%` | `text-sidebar-primary` | Active nav item (red) |
| `--sidebar-accent` | `240 50% 19%` | `bg-sidebar-accent` | Hover state on nav items |
| `--sidebar-border` | `240 20% 28%` | `border-[#393B54]` | Sidebar border |

### Dark Surfaces Rule

Inside navy/dark backgrounds, use `bg-white/10` or `bg-white/20` for layered surfaces — never `bg-muted`.

### Accessibility

Red `#FF3C51` on white has ~3.9:1 contrast ratio — **fails WCAG AA for body text** (<16px). Use red-on-white only for text ≥16px bold or ≥18px regular. For smaller red text, use `#DA1241` (destructive) which passes AA.

---

## 2. Typography

### Font Families

| Role | Family | CSS Variable | Tailwind |
|------|--------|-------------|----------|
| Headings & display | Saira Semi Condensed | `--font-saira-sc` | `font-display` |
| Body & UI | Montserrat | `--font-montserrat` | `font-sans` |

All `<h1>`–`<h6>` inherit Saira via a base CSS rule. Never mix families on the same element.

**Always use `font-display` and `font-sans` tokens.** Never write `font-['Saira_Semi_Condensed',sans-serif]` or `font-['Montserrat',sans-serif]` — these raw declarations bypass the token system.

### Type Scale

| Role | Mobile | Desktop (lg+) | Weight | Line Height | Font |
|------|--------|---------------|--------|-------------|------|
| Display | `text-3xl` (30px) | `text-6xl` (60px) | 700 | 1.1 | Saira |
| H1 | `text-3xl` (30px) | `text-5xl` (48px) | 700 | 1.2 | Saira |
| H2 | `text-2xl` (24px) | `text-4xl` (36px) | 700 | 1.25 | Saira |
| H3 | `text-xl` (20px) | `text-2xl` (24px) | 600 | 1.3 | Saira |
| H4 | `text-lg` (18px) | `text-xl` (20px) | 600 | 1.4 | Saira |
| Body lg | `text-lg` (18px) | `text-xl` (20px) | 500 | 1.5 | Montserrat |
| Body | `text-base` (16px) | `text-base` (16px) | 400 | 1.5 | Montserrat |
| Body sm | `text-sm` (14px) | `text-sm` (14px) | 400 | 1.43 | Montserrat |
| Caption | `text-xs` (12px) | `text-xs` (12px) | 500 | 1.33 | Montserrat |
| Overline | `text-xs` (12px) | `text-xs` (12px) | 600 | 1.5 | Montserrat |

Letter spacing: headings use tight tracking (`tracking-tight`). Body uses default. Overlines use `tracking-wide` or `uppercase tracking-wider`.

**Rule**: Use only Tailwind size classes (`text-sm`, `text-base`, `text-lg`, etc.). Never use arbitrary sizes like `text-[13px]`, `text-[18px]`, or `text-[9px]`.

---

## 3. Spacing

4px base grid. Use Tailwind's spacing scale directly — never arbitrary pixel values.

| Value | Tailwind | Usage |
|-------|----------|-------|
| 4px | `p-1`, `gap-1` | Icon-to-text gaps, tight inline spacing |
| 8px | `p-2`, `gap-2` | Inline element spacing, input padding |
| 12px | `p-3`, `gap-3` | Small component internal padding |
| 16px | `p-4`, `gap-4` | Default component padding, form field gaps |
| 24px | `p-6`, `gap-6` | Card padding, section sub-spacing |
| 32px | `p-8`, `gap-8` | Section sub-spacing, card gaps |
| 40px | `p-10`, `gap-10` | Large card gaps |
| 48px | `py-12` | Section vertical padding |
| 64px | `py-16` | Large section spacing |
| 80px | `py-20` | Major section dividers |
| 96px | `py-24` | Hero/feature section spacing |

**Rule**: Internal padding must always be less than external gap. Card with `p-6` → gap between cards ≥ `gap-8`.

**Rule**: Use Tailwind scale classes (`p-6`, `gap-10`, `py-24`), not arbitrary values (`px-[81px]`, `py-[90px]`, `gap-[40px]`).

### Container Widths

| Context | Class | Usage |
|---------|-------|-------|
| Full width | `max-w-screen-2xl` | Outermost wrapper |
| Standard section | `max-w-7xl mx-auto` | Default content container |
| Narrow content | `max-w-3xl mx-auto` | Text-heavy pages, forms |

### Responsive Padding

```
px-5 sm:px-8 md:px-12 lg:px-24
```

This is the canonical horizontal padding scale for page sections.

---

## 4. Border Radius

| Context | Class | Value |
|---------|-------|-------|
| Cards, modals, dropdowns, inputs | `rounded-lg` | 10px (`var(--radius)`) |
| Buttons | `rounded-[8px]` | 8px |
| Badges, pills | `rounded-full` | 9999px |
| Badge overlays on images | `rounded-[16px]` | 16px (more pill-like) |

---

## 5. Shadows

Homepage shadows are the canonical system.

| Context | Class |
|---------|-------|
| Primary button | `shadow-[0px_10px_15px_rgba(255,60,81,0.2),0px_4px_6px_rgba(255,60,81,0.2)]` |
| Primary button hover | `shadow-[0px_14px_20px_rgba(255,60,81,0.3),0px_6px_8px_rgba(255,60,81,0.3)]` |
| Card | `shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)]` |
| Card hover | `shadow-[0px_30px_40px_0px_rgba(0,0,0,0.1)]` |
| Dropdown | `shadow-[0px_15px_30px_0px_rgba(10,10,31,0.05)]` |
| Focus glow | `shadow-[0_0_0_1px_hsl(var(--primary)/0.1),0_4px_16px_hsl(var(--primary)/0.08)]` |
| Generic light | `shadow-sm` |
| Generic medium | `shadow-md` |

---

## 6. Z-Index System

Layered z-index tiers. Always use these values — do not introduce arbitrary z-indices.

| Layer | Z-Index | Usage | Examples |
|-------|---------|-------|----------|
| Base content | `z-10` | Relative positioning, image layers | Hero sections, overlapping elements |
| Interactive panels | `z-20` | Panel shadows, carousel controls | Template editor sidebars, sliders |
| Floating elements | `z-[25]` | Floating indicators that follow scroll | Processing status badges |
| Sticky headers | `z-30` | Sticky navigation headers | `DashboardHeader` |
| Sidebar | `z-40` | Fixed sidebar navigation | `DashboardNav` (desktop) |
| Modal system | `z-50` | Modals, dropdowns, popovers, sheets | `Dialog`, `Sheet`, `Select`, `DropdownMenu` |
| Mobile overlays | `z-[60]` | Mobile drawer overlays | `MobileMenu` |
| Accessibility | `z-[100]` | Skip-to-content link (focus only) | Marketing layout skip link |

---

## 7. Layout & Navigation

### Dashboard Layout Structure

```
Layout (h-screen, flex, bg-[#F9FAFB])
├─ Sidebar (fixed, left-0, z-40, bg-secondary)
│  ├─ Collapsed: w-20 (icon-only)
│  ├─ Expanded: w-[280px] (hover-triggered)
│  ├─ Expand delay: 250ms, Collapse delay: 150ms
│  ├─ Transition: transition-[width] duration-300
│  └─ Desktop only: hidden lg:flex
├─ Main (flex-1, flex flex-col, lg:pl-20)
│  ├─ Header (sticky, top-0, z-30)
│  │  ├─ Mobile: bg-secondary, compact (hamburger + title + avatar)
│  │  └─ Desktop: bg-white border-b, full (title + metrics + avatar)
│  └─ Content (flex-1, overflow-y-auto, px-4 lg:px-8 py-8)
```

### Sidebar Navigation

**Active state**: `text-sidebar-primary` (red text) on the current route.

**Hover state**: `bg-sidebar-accent` (lighter navy layer).

**Border**: `border-r border-[#393B54]`.

**Mobile navigation**: Sheet-based drawer triggered by hamburger icon. Sheet content: `w-[280px] bg-secondary border-none p-0`. Auto-closes on route change.

### Marketing Layout Structure

```
Layout (min-h-screen, flex flex-col, bg-marketing-bg)
├─ Header (sticky, top-0, z-50, backdrop-blur-[10px] bg-white/90)
├─ Main (flex-1)
└─ Footer (bg-marketing-surface)
```

### Page Content Patterns

| Page Type | Container | Padding | Usage |
|-----------|-----------|---------|-------|
| Marketing section | `mx-auto max-w-screen-2xl` | `px-5 sm:px-8 md:px-12 lg:px-24` | All marketing pages |
| Dashboard page | None (inherits from layout) | `px-4 lg:px-8 py-8` (from layout) | All dashboard pages |
| Narrow form | `max-w-3xl mx-auto` | Default | Settings, single-column forms |

---

## 8. Components

### Button

shadcn `<Button>` with variants. Homepage north star classes for primary CTA:

```
bg-primary text-white font-bold rounded-[8px] px-6 py-3 text-lg
shadow-[0px_10px_15px_rgba(255,60,81,0.2),0px_4px_6px_rgba(255,60,81,0.2)]
hover:brightness-110 hover:shadow-[0px_14px_20px_rgba(255,60,81,0.3),0px_6px_8px_rgba(255,60,81,0.3)]
transition-all duration-300
focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-ring
```

| Variant | shadcn variant | Additional classes | Usage |
|---------|---------------|-------------------|-------|
| Primary | `default` | + button shadow above | Primary actions: "Create", "Save" |
| Secondary | `outline` | `bg-muted/50 border-input font-bold` | Secondary: "Cancel", "Back" |
| Ghost | `ghost` | — | Tertiary, inline actions |
| Destructive | `destructive` | — | Delete, remove |
| Link | `link` | — | Inline text links |

**Sizes**: `default` (h-9 px-4), `sm` (h-8 px-3), `lg` (h-10 px-8), `icon` (h-9 w-9)

**States**: Disabled → `opacity-50 cursor-not-allowed`. Loading → replace label with `<Loader2 className="h-4 w-4 animate-spin" />`, maintain button width with `min-w-[original]`.

### Card

```
rounded-lg border bg-card text-card-foreground
shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)]
p-6
hover:shadow-[0px_30px_40px_0px_rgba(0,0,0,0.1)] hover:-translate-y-1
transition-all duration-300
```

Use `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter` from shadcn for structured cards.

### Input

```
h-9 w-full rounded-lg border border-input bg-transparent
px-3 py-1 text-sm
shadow-sm transition-colors
placeholder:text-muted-foreground
focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring
disabled:cursor-not-allowed disabled:opacity-50
```

`<Textarea>` uses the same styling but with `min-h-[60px]` and no fixed height.

### Badge

| Variant | Classes | Usage |
|---------|---------|-------|
| Default | `bg-primary text-white rounded-full px-3 py-1 text-xs font-semibold` | Status, counts |
| Secondary | `bg-secondary text-white rounded-full px-3 py-1 text-xs font-semibold` | Categories |
| Outline | `border text-foreground rounded-full px-3 py-1 text-xs font-semibold` | Filters, tags |
| Image overlay | `bg-white/20 backdrop-blur-sm text-white rounded-[16px] text-[10px] font-semibold` | Badges overlaid on card images |

### Dialog / Modal

```
fixed inset-0 z-50
Overlay: bg-black/80
Content: bg-background rounded-lg border p-6 shadow-lg max-w-lg
  animate-in fade-in zoom-in-95
Close: absolute right-4 top-4 (X icon)
```

Mobile: full-screen (`inset-0 rounded-none`).

**Overlay colors**: `bg-black/50` (standard) or `bg-black/80` (darker, for emphasis). Add `backdrop-blur-sm` for softer effect.

### Tabs

```
TabsList: bg-muted rounded-lg p-1
TabsTrigger: rounded-md px-3 py-1 text-sm font-medium
  data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow
```

### Select, Dropdown Menu

Use shadcn defaults. Dropdown content: `rounded-lg bg-popover shadow-[0px_15px_30px_0px_rgba(10,10,31,0.05)] border p-1`.

### Sheet (Sidebar)

Navy background with red active states. See Sidebar Tokens in §1.

Mobile sidebar sheet: `w-[280px] bg-secondary border-none p-0`.

### Avatar

```tsx
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar'

<Avatar className="h-10 w-10">
  <AvatarImage src="..." alt="User name" />
  <AvatarFallback className="bg-secondary text-white text-xs font-bold">
    {initials}
  </AvatarFallback>
</Avatar>
```

| Size | Class | Usage |
|------|-------|-------|
| Default | `h-10 w-10` | Profile displays |
| Small | `h-8 w-8` | Compact lists |
| Header | `h-9 w-9` | Dashboard header |

Fallback: always `bg-secondary text-white text-xs font-bold` with 2-letter initials.

### Tooltip

Use Radix `<Tooltip>` via shadcn. Wrap interactive elements that need explanation:

```tsx
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'

<TooltipProvider>
  <Tooltip>
    <TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent>
      <p>Tooltip text</p>
    </TooltipContent>
  </Tooltip>
</TooltipProvider>
```

Content styling: `rounded-lg bg-popover text-popover-foreground border shadow-md px-3 py-1.5 text-sm`.

### Links

**Internal navigation** — use Next.js `<Link>`:

```tsx
<Link href="/dashboard/articles" className="text-primary hover:text-primary/80 transition-colors">
  View articles
</Link>
```

**External links** — always include security attributes and visual indicator:

```tsx
<a
  href="https://example.com"
  target="_blank"
  rel="noopener noreferrer"
  className="text-primary hover:text-primary/80 underline font-medium transition-colors inline-flex items-center gap-1"
>
  External site
  <ExternalLink className="w-3 h-3" />
</a>
```

### CopyButton

```tsx
import { CopyButton } from '@/components/ui/CopyButton'

<CopyButton text={valueToCopy} />
```

Displays "Copy" → "Copied!" with 2-second feedback. Styling: `bg-primary text-primary-foreground rounded-[8px]`.

### Separator

`bg-border h-[1px]` (horizontal) or `w-[1px]` (vertical).

### Switch

shadcn default. Off: `bg-[hsl(var(--switch-background))]`. On: `bg-primary`.

### Label

`text-sm font-medium leading-none`. Pair with inputs.

### Scroll Area

shadcn default with custom scrollbar: `w-[6px] rounded-full bg-[#1C1C47] hover:bg-primary`.

### Toast (Sonner)

```tsx
<Toaster position="bottom-right" richColors closeButton />
```

Use `toast.success()`, `toast.error()`, `toast.info()` from `sonner`. Sonner handles styling.

### Spinner

```tsx
<Loader2 className="h-4 w-4 animate-spin" />
```

Import `Loader2` from `lucide-react`.

### Accordion

Two accordion variants exist:

| Variant | Component | Usage |
|---------|-----------|-------|
| Standard | `src/components/ui/accordion.tsx` | FAQ sections, collapsible content |
| Wizard | `src/components/ui/wizard-accordion.tsx` | Multi-step workflows (see §10) |

---

## 9. Data Display

### Card Grid Pattern

Primary data display pattern — no HTML tables in the codebase. All data uses responsive card grids.

```tsx
<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
  {items.map(item => (
    <Link href={`/dashboard/items/${item.id}`} key={item.id}>
      <div className="group flex flex-col rounded-lg border bg-card overflow-hidden
        hover:shadow-xl transition-all duration-300">
        {/* Image with aspect ratio */}
        <div className="relative aspect-[16/9] bg-muted overflow-hidden">
          <Image src={item.image} alt={item.title} fill className="object-cover" />
          {/* Badges overlaid on image */}
          <div className="absolute bottom-4 left-4 right-4 flex flex-wrap gap-2">
            <span className="bg-white/20 backdrop-blur-sm text-white rounded-[16px]
              text-[10px] font-semibold px-2 py-0.5">
              {status}
            </span>
          </div>
        </div>
        {/* Content area */}
        <div className="p-4 flex flex-col flex-1">
          <h3 className="font-display font-bold text-base line-clamp-2">{title}</h3>
          <p className="text-sm text-muted-foreground mt-2 flex-1">{description}</p>
          <div className="mt-4 flex items-center justify-between text-xs text-muted-foreground">
            <span>{meta}</span>
          </div>
        </div>
      </div>
    </Link>
  ))}
</div>
```

### Grid Column Patterns

| Content | Mobile | Tablet | Desktop |
|---------|--------|--------|---------|
| Articles, library | 1 col | 2 col | 3 col |
| Templates | 1 col | 2 col | 3-4 col |
| Settings cards | 1 col | 1-2 col | 2 col |

---

## 10. Form & Wizard Patterns

### Field Groups

```tsx
<div className="space-y-4">
  <div>
    <Label htmlFor="name">Name</Label>
    <Input id="name" placeholder="Enter name" className="mt-1.5" />
  </div>
  <div>
    <Label htmlFor="desc">Description</Label>
    <Textarea id="desc" placeholder="Enter description" className="mt-1.5" />
  </div>
</div>
```

Always pair `<Label>` with inputs using matching `htmlFor`/`id`. Gap between field groups: `space-y-4`.

### Filter Dropdowns

```tsx
<label className="block text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">
  Category
</label>
<select className="w-full rounded-lg border bg-background px-3 py-2 text-sm
  focus:outline-none focus:ring-2 focus:ring-ring">
  <option value="">All</option>
</select>
```

### Wizard Accordion (Multi-Step Forms)

Custom accordion for complex workflows with step state tracking:

```tsx
<WizardAccordion
  steps={steps}
  currentStepIndex={current}
  maxStepReached={furthest}
  onStepClick={handleNavigate}
  renderContent={(stepId) => <StepContent />}
  onChangeClick={handleChange}
/>
```

**Step states:**

| State | Circle | Title | Behavior |
|-------|--------|-------|----------|
| Active | `bg-primary text-white` | `text-sm font-bold font-display` | Open, full width |
| Completed | `bg-secondary text-white` (checkmark) | Normal + summary text | Closed, "Change" button visible |
| Pending | `bg-muted text-muted-foreground` (number) | `opacity-60` | Disabled |

Change button: `border text-xs px-2.5 py-1 rounded-full hover:border-primary hover:text-primary`.

### Progress Bars

For long-running operations:

```
Container: h-2 bg-muted rounded-full overflow-hidden
Fill: bg-primary rounded-full transition-all duration-500 ease-out
```

Item-level status icons:

| State | Icon |
|-------|------|
| Done | `w-6 h-6 rounded-full bg-emerald-500` + checkmark |
| Failed | `w-6 h-6 rounded-full bg-destructive` + X icon |
| Processing | `Loader2 h-5 w-5 text-primary animate-spin` |
| Queued | `w-6 h-6 rounded-full bg-muted text-muted-foreground` + number |

---

## 11. Images & Media

### Next.js Image Component

Use `next/image` for all image display. Add `priority` for above-the-fold hero images.

### Aspect Ratios

| Context | Class | Usage |
|---------|-------|-------|
| Hero / article | `aspect-video` or `aspect-[16/9]` | Article hero images, video thumbnails |
| Card images | `aspect-[16/9]` | Grid card images |
| Square | `aspect-square` | Avatars, icons |
| Thumbnail | `aspect-[4/3]` | Compact previews |

### Image Container Pattern

```tsx
<div className="relative aspect-[16/9] bg-muted overflow-hidden rounded-lg">
  <Image src="..." alt="..." fill className="object-cover" />
</div>
```

Always include `bg-muted` as fallback background while loading. Use `overflow-hidden` on the container to clip.

### Image Overlays

Dark gradient for text over images:

```
bg-gradient-to-t from-black/90 via-black/50 to-transparent
```

Position: `absolute bottom-0 left-0 right-0 p-6 pt-24`.

---

## 12. Gradients & Overlays

### Predefined Gradients

| Context | Classes | Usage |
|---------|---------|-------|
| Image overlay (dark) | `bg-gradient-to-t from-black/90 via-black/50 to-transparent` | Text over images |
| Auth page bg | `bg-gradient-to-b from-gray-50 to-gray-100` | Auth layouts |
| Subtle background | `bg-gradient-to-br from-primary/5 to-primary/10` | Info/help section highlight |
| None | Use solid `bg-card` or `bg-muted` | Standard containers |

### Backdrop Blur

| Level | Class | Usage |
|-------|-------|-------|
| Light | `backdrop-blur-sm` (2px) | Popovers, badge overlays on images |
| Header | `backdrop-blur-[10px]` | Marketing header (`bg-white/90`) |

**Rule**: Avoid heavy blur (`backdrop-blur-xl`). Use solid backgrounds (`bg-card`, `bg-muted/50`) instead.

### Shimmer Effect

CSS utility in `globals.css` for hover shimmer sweep:

```
.wizard-card-shimmer — gradient sweep left→right on hover, 0.6s ease-out
```

Apply to selectable cards in wizards/pickers.

---

## 13. Icons

**Lucide React only.** No custom icons, no other libraries.

| Context | Size | Class |
|---------|------|-------|
| Inline with text | 16px | `h-4 w-4` |
| Inside buttons | 16-20px | `h-4 w-4` or `h-5 w-5` |
| Standalone | 24px | `h-6 w-6` |
| Hero / empty states | 48px | `h-12 w-12` |

Default stroke width: 2 (Lucide default).

---

## 14. Motion

### Duration Tokens

Only use these three durations:

| Token | Value | Tailwind | Usage |
|-------|-------|----------|-------|
| Fast | 150ms | `duration-150` | Micro-interactions: toggle, checkbox, button press |
| Normal | 300ms | `duration-300` | Standard: hover, dropdown, panel transitions |
| Slow | 500ms | `duration-500` | Page transitions, modals, entrance animations |

Do NOT use `duration-200`, `duration-700`, or `duration-1000`.

### Default Transition

```
transition-all duration-300 ease-out
```

Also available as `.transition-smooth` utility class in `globals.css`.

### Rules

- Animate `transform` and `opacity` only — never `width`, `height`, `top`, `left`
- Entrance: `fade-in` + `translateY(8-16px)`
- Exit: faster than entrance (80% of entrance duration)
- Always respect `prefers-reduced-motion` (handled globally in `globals.css`)
- Hover lift: `hover:-translate-y-1` with shadow increase
- Do NOT animate: layout shifts, color changes on static elements, background images

### Custom Animations

Defined in `tailwind.config.ts`. All respect `prefers-reduced-motion` automatically.

| Animation | Class | Duration | Effect | Usage |
|-----------|-------|----------|--------|-------|
| Float | `animate-float` | 6s loop | Vertical float ±20px | Floating decorations, hero elements |
| Float subtle | `animate-float-subtle` | 5s loop | Subtle float ±4px | Gentle card motion |
| Pulse soft | `animate-pulse-soft` | 4s loop | Opacity 0.4→0.7 | Status badges, processing indicators |
| Reveal | `animate-reveal` | 0.8s once | Fade + slide up 20px | Section entrance animations |
| Premium reveal | `animate-premium-reveal` | 1.2s once | Fade + slide + scale + blur | Hero reveals, premium transitions |
| Shimmer | `animate-shimmer` | 2s loop | Gradient sweep L→R | Skeleton loading shimmer |
| Ticker | `animate-ticker` | 20s loop | Horizontal scroll -50% | Marquee (brand logos) |

### Custom Utility Classes

| Class | Effect | Defined in |
|-------|--------|------------|
| `.transition-smooth` | `transition-all duration-300 ease-out` | `globals.css` |
| `.border-glow-hover` | Subtle primary glow on hover | `globals.css` |
| `.wizard-card-shimmer` | Gradient sweep on hover (0.6s) | `globals.css` |

---

## 15. Scrollbars

Custom scrollbars configured globally in `globals.css`. No per-element styling needed.

| Property | Value |
|----------|-------|
| Width | 6px (`scrollbar-width: thin`) |
| Thumb color | `#1C1C47` (navy light) |
| Thumb hover | `#FF3C51` (brand red) |
| Track | Transparent |
| Thumb radius | Fully rounded (9999px) |

---

## 16. Accessibility

### Focus Management

All interactive elements must have visible focus indicators:

```
focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-ring
```

Use `focus-visible` (not `focus`) to avoid showing focus rings on mouse click.

### Skip Links

Marketing layout includes a skip link. Dashboard should too:

```tsx
<a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:z-[100]
  focus:bg-primary focus:px-4 focus:py-2 focus:text-white focus:rounded-md focus:m-2">
  Skip to main content
</a>
```

### Reduced Motion

Handled globally in `globals.css` — all animations and transitions are disabled for users with `prefers-reduced-motion: reduce`. No manual checking needed per component.

### Color & Contrast

- Never use color alone to convey meaning — always pair with text labels or icons
- Red `#FF3C51` on white: use only for text ≥16px bold or ≥18px regular (see §1)
- For smaller red text: use `#DA1241` (destructive) which passes WCAG AA
- Status colors always combine background + text + border (see §1 Status Colors)

### Touch Targets

All interactive elements: `min-h-[44px] min-w-[44px]`. Minimum gap between adjacent targets: 8px.

### Semantic HTML

- Use `<button>` for actions, `<a>`/`<Link>` for navigation — never `<div onClick>`
- Decorative images: `alt="" aria-hidden="true"`
- Icon-only buttons: always include `aria-label`
- Form inputs: always pair with `<Label htmlFor="...">`

---

## 17. Loading, Empty, and Error States

### Skeleton Loading

```
animate-pulse bg-muted rounded-lg
```

Match the layout of the content being loaded. Use `h-4`, `h-6`, `h-8` with varying `w-[%]` for text lines. Preserve card shells, skeleton the interior. If content loads in <1s, show nothing (no skeleton flash).

### Empty States

```
flex flex-col items-center justify-center text-center max-w-[400px] mx-auto py-12
```

Structure: `[Icon h-12 w-12 text-muted-foreground]` → `[Heading font-display text-lg font-semibold]` → `[Description text-sm text-muted-foreground]` → `[CTA Button]`

- First use: "Create your first [item]" + primary CTA
- No results: "No [items] found" + clear filters link
- Empty states are never dead ends — always provide a next action

### Error States

| Level | Pattern |
|-------|---------|
| Field | `text-destructive text-sm` below input, `border-destructive` on input |
| Section | `bg-destructive/5 border border-destructive/20 rounded-lg p-4` with retry CTA |
| Page | Centered error with icon + heading + description + retry button |
| Toast | `toast.error("message")` via Sonner |

**Rule**: Always use semantic tokens for errors — `text-destructive`, `bg-destructive/5`, `border-destructive/20`. Never use `text-red-800`, `bg-red-50`, or `border-red-200`.

### Loading Buttons

Replace label with `<Loader2 className="h-4 w-4 animate-spin" />`. Maintain button width with `min-w-[original]`.

---

## 18. Data Visualization

### Chart Color Palette

| Index | Name | Hex | Usage |
|-------|------|-----|-------|
| 1 | Red | `#FF3C51` | Primary data series |
| 2 | Navy | `#12122E` | Secondary series |
| 3 | Teal | `#1A7F7F` | Third series |
| 4 | Purple | `#7B3FF2` | Fourth series |
| 5 | Amber | `#FFD600` | Fifth series |
| 6 | Slate | `#6A7282` | Sixth / "other" |

- Area fills: 60% opacity of the line color
- Lines and points: 100% opacity
- Never use color alone to convey meaning — always pair with labels
- Sequential data: single-hue gradient (light → dark)
- Diverging data: two-hue gradient (red → neutral → teal)

---

## 19. Copy & Content

- **Sentence case everywhere** — headings, buttons, nav, labels. Never ALL CAPS except overline/eyebrow text
- **Button labels**: verb or verb + noun, max 3 words. "Create video", "Save", "Delete workspace" — not "Click here" or "Submit"
- **Destructive labels**: be specific — "Delete workspace" not just "Delete"
- **Truncation**: `truncate` + `title` attr for single-line. `line-clamp-2` or `line-clamp-3` for multi-line. Never truncate: errors, buttons, nav labels
- **Error messages**: calm, specific, actionable. "Could not save. Check your connection and try again."
- **Success messages**: brief, confirmatory. "Workspace created" — no "Congratulations!"
- **Empty states**: helpful, encouraging. "No videos yet. Create your first video to get started."
- **Loading**: silent — use skeleton screens, never "Loading..." text

---

## 20. Mobile

### Touch Targets

All interactive elements: `min-h-[44px] min-w-[44px]`. Minimum gap between targets: 8px.

### Responsive Behavior

| Component | Mobile (< md) | Desktop (lg+) |
|-----------|--------------|---------------|
| Navigation | Hamburger → Sheet drawer | Hover-expand sidebar |
| Grid | 1 column, full-width cards | 2-4 columns with gaps |
| Tables | Card view or horizontal scroll | Full table |
| Modals | Full screen (`inset-0`) | Centered, `max-w-lg` |
| Forms | Single column, large inputs | Two-column where logical |
| CTAs | Full width (`w-full`) | Auto width |

### Responsive Padding Scale

```
px-5 sm:px-8 md:px-12 lg:px-24
```

### Responsive Typography

```
text-3xl md:text-4xl lg:text-5xl xl:text-6xl
```

### Breakpoints

| Name | Min width | Usage |
|------|----------|-------|
| Default | 0px | Mobile-first base |
| `sm:` | 640px | Small tablets |
| `md:` | 768px | Tablets, layout shift |
| `lg:` | 1024px | Desktop, major layout changes |
| `xl:` | 1280px | Wide desktop |

Test at: 320px, 768px, 1024px, 1440px, 2560px.

---

## 21. Anti-Patterns

| DO NOT | DO INSTEAD | WHY |
|--------|-----------|-----|
| `bg-red-500`, `bg-blue-600` | `bg-primary`, `bg-destructive` | Raw Tailwind colors bypass the theme |
| `text-neutral-700`, `bg-neutral-100` | `text-muted-foreground`, `bg-muted` | Neutral scale not in this system |
| `text-gray-500`, `text-gray-700` | `text-muted-foreground` | Use semantic tokens only |
| `bg-white` | `bg-card` or `bg-background` | Hardcoded white breaks dark mode readiness |
| `text-black` | `text-foreground` | Use semantic tokens for text |
| `text-red-800`, `bg-red-50` | `text-destructive`, `bg-destructive/5` | Use semantic error tokens |
| `bg-white/40 backdrop-blur-xl` | `bg-card` or `bg-muted/50` | No glassmorphism |
| `bg-white` on dark surfaces | `bg-white/10` or `bg-white/20` | Preserves dark surface hierarchy |
| `font-sans` on headings | `font-display` | Headings use Saira, not Montserrat |
| `font-['Saira_Semi_Condensed']` | `font-display` | Raw font-family bypasses token system |
| `font-['Montserrat']` | `font-sans` | Raw font-family bypasses token system |
| `text-[13px]`, `text-[9px]` | `text-sm` (14px) or `text-xs` (12px) | Non-standard sizes break the scale |
| `text-[18px]`, `text-[16px]` | `text-lg` (18px), `text-base` (16px) | Use Tailwind classes, not arbitrary values |
| `px-[81px]`, `py-[90px]` | `px-20`, `py-24` | Use Tailwind spacing scale |
| `gap-[40px]` | `gap-10` | Use Tailwind spacing scale |
| `rounded-xl` on cards | `rounded-lg` | Single radius for containers (10px) |
| `rounded-md` on buttons | `rounded-[8px]` | Button radius is 8px |
| `shadow-2xl` on cards | Use card shadow from §5 | Homepage shadows are canonical |
| `duration-200`, `duration-700` | `duration-150`, `duration-300`, `duration-500` | Only three duration tokens allowed |
| `"Loading..."` text | Skeleton with `animate-pulse bg-muted` | Silent loading via skeletons |
| `next/dynamic` with `{ ssr: false }` | Direct import of `'use client'` component | Breaks in Server Components |
| Copy classes from existing files | Follow DESIGN.md | This document is the source of truth |
| `marketing-*` tokens in product code | `bg-primary`, `bg-background`, `text-foreground` | These are legacy tokens from the old marketing site, no longer used |
| `editorial-*` tokens in product code | `bg-primary`, `bg-background`, `text-foreground` | Editorial tokens belong only inside `(marketing)/` — see DESIGN-MARKETING.md |
| `<div onClick>` for actions | `<button>` or `<Button>` | Semantic HTML for accessibility |
| Arbitrary z-index values | Use tiers from §6 | Predictable stacking order |

---

## 22. Quick Reference

| What | Value |
|------|-------|
| Primary red | `#FF3C51` → `bg-primary` |
| Navy | `#12122E` → `bg-secondary` |
| Page background | `bg-background` |
| Card surface | `bg-card` |
| Muted background | `bg-muted` |
| Body text | `text-foreground` |
| Secondary text | `text-muted-foreground` |
| Error text | `text-destructive` |
| Heading font | `font-display` (Saira Semi Condensed) |
| Body font | `font-sans` (Montserrat) |
| Button radius | `rounded-[8px]` |
| Card radius | `rounded-lg` (10px) |
| Default transition | `transition-all duration-300 ease-out` |
| Card shadow | `shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)]` |
| Button shadow | `shadow-[0px_10px_15px_rgba(255,60,81,0.2),0px_4px_6px_rgba(255,60,81,0.2)]` |
| Responsive padding | `px-5 sm:px-8 md:px-12 lg:px-24` |
| Touch target min | `min-h-[44px] min-w-[44px]` |
| Icon lib | Lucide React only |
| Toast | Sonner: `position="bottom-right" richColors closeButton` |
| Class merge | `cn()` from `@/lib/utils` |
| Z-index modal | `z-50` |
| Z-index sidebar | `z-40` |
| Z-index header | `z-30` |
| Focus ring | `focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-ring` |
| Scrollbar thumb | `#1C1C47` → hover `#FF3C51`, 6px wide |
| Grid (3-col) | `grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5` |
| Image aspect | `aspect-[16/9] bg-muted overflow-hidden` |
