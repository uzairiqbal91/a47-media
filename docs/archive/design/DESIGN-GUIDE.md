# A47 Media — Design Guide

Reference for all UI work. Use these values directly — don't deviate from the design system unless explicitly requested.

> **Related**: [Architecture](ARCHITECTURE.md) | Live site: [a47media.com](https://www.a47media.com/)

---

## Brand Colors

| Name | Hex | Usage |
|------|-----|-------|
| Red (Primary) | `#FF3C51` | CTAs, buttons, links, active states |
| Red (Hover) | `#E7000B` | Hover/pressed state for primary actions |
| Navy (Primary) | `#12122E` | Body text, dark UI surfaces, sidebar |
| Navy (Light) | `#1C1C47` | Secondary navy surfaces |
| Navy (Dark) | `#0A0A1F` | Darkest navy variant |
| Off-white | `#F5F6FC` | Light backgrounds, secondary buttons |
| Page Background | `#FAFAFC` | Marketing page background |
| Footer Background | `#EAEBF2` | Footer surface |
| Border | `#DDE0E3` | Dividers, subtle borders |
| Secondary Text | `#6A7282` | Muted/secondary text |
| Subtle Divider | `#E8E8ED` | Internal component dividers |

### Semantic Tokens (CSS Variables)

Defined in `globals.css` as HSL values, consumed via Tailwind:

```
--primary          → #FF3C51   (bg-primary, text-primary, border-primary)
--secondary        → #12122E   (bg-secondary, text-secondary)
--muted            → 240 6% 93%
--muted-foreground → 240 5% 47%
--destructive      → 348° 85% 46%
--card             → white
--border           → gray border token
```

**Rules:**
- Always use semantic tokens (`bg-primary`, `text-foreground`, `bg-muted`, `bg-card`, `border`) over hardcoded hex
- Never use `text-neutral-*`, `bg-neutral-*`, `border-neutral-*`
- Never use glassmorphism (`bg-white/40 backdrop-blur-xl`) — use `bg-card`, `bg-muted/50`
- Inside dark (navy) backgrounds, use `bg-white/10` or `bg-white/20` instead of `bg-muted`

### Marketing Accent Colors (Tinted Backgrounds)

Used on landing page cards only:

| Usage | Value |
|-------|-------|
| Purple tint | `#F4EDFF` |
| Red tint | `#FFEEED` |
| Teal tint | `#ECFEF9` |

---

## Typography

### Font Families

| Role | Family | CSS Variable | Tailwind |
|------|--------|-------------|---------|
| Headings / Display | Saira Semi Condensed | `--font-saira-sc` | `font-display` or `font-['Saira_Semi_Condensed',sans-serif]` |
| Body / Copy | Montserrat | `--font-montserrat` | `font-sans` or `font-['Montserrat',sans-serif]` |

Both are loaded via Google Fonts in `src/app/fonts.ts`.

### Heading Sizes

| Level | Mobile | Tablet (md) | Desktop (lg) | Weight | Font |
|-------|--------|-------------|--------------|--------|------|
| H1 (Hero) | 48px | 56px | 64px | 700 | Saira Semi Condensed |
| H2 (Section) | 36px | 48px | 64px | 700 | Saira Semi Condensed |
| H3 (Cards) | 32px | 32px | 32px | 700 | Saira Semi Condensed |

### Body Sizes

| Role | Size | Weight | Line Height |
|------|------|--------|------------|
| Body Large | 20px | 500 | 28px |
| Body Standard | 16px | 500–600 | 23px |
| Body Small | 14px | 400–600 | 20px |
| Meta / Tags | 12–14px | 600 | — |

### Letter Spacing

- **Body text**: Tight, ~`-0.02em` (approximately -0.38px to -0.44px)
- **Nav items**: `0.1984px`
- **Buttons**: `0.17px–0.24px`
- **Badges/tags**: varies `0.18px–0.37px`

---

## Spacing & Layout

### Container

- **Max width**: `1571px`
- **Padding (mobile)**: `px-4` (16px)
- **Padding (tablet)**: `px-6` (24px)
- **Padding (desktop)**: `px-[100px]` (100px)

### Section Vertical Spacing

| Context | Value |
|---------|-------|
| Between sections | 60px–80px |
| Between subsections | 32px–48px |
| Between components | 16px–24px |

### Breakpoints

| Name | Width |
|------|-------|
| Mobile (default) | < 768px |
| Tablet (`md:`) | ≥ 768px |
| Desktop (`lg:`) | ≥ 1024px |

---

## Border Radius

| Context | Value |
|---------|-------|
| Default (cards, modals) | `rounded-lg` = `0.625rem` (10px) |
| Buttons | `rounded-[8px]` |
| Dropdowns / overlays | `rounded-[20px]` |
| Dashboard / source cards | `rounded-[4px]` |
| Badges | `rounded-[20px]` (pill) |
| Inputs | `rounded-md` |

---

## Shadows

| Context | Value |
|---------|-------|
| Cards | `0px 15px 30px 0px rgba(0,0,0,0.07)` |
| Dropdowns | `0px 15px 30px 0px rgba(10,10,31,0.05)` |
| Primary button | `0px 10px 15px rgba(255,60,81,0.2), 0px 4px 6px rgba(255,60,81,0.2)` |
| Focus ring | `0 0 0 1px hsl(var(--primary)/0.1), 0 4px 16px hsl(var(--primary)/0.08)` |

---

## Components

### Buttons

**Primary**
```
bg-primary (#FF3C51)  text-white  font-bold
rounded-[8px]  px-6 py-3  text-lg
shadow: 0px 10px 15px rgba(255,60,81,0.2)
hover: brightness-110 + enhanced shadow
```

**Secondary**
```
border border-input  bg-[#F5F6FC]  text-secondary  font-bold
rounded-[8px]  px-6 py-3
hover: bg-[#EAEBF2]
```

**Ghost / Link**: underlined, `text-primary`

### Cards (Marketing)

```
bg-white  rounded-[10px]
shadow: 0px 15px 30px 0px rgba(0,0,0,0.07)
p-6 to p-8
hover: shadow enhancement + subtle scale
```

### Cards (Dashboard)

```
bg-card  rounded-[4px]  border
```

### Navigation Header

```
bg-white/90  backdrop-blur-[10px]
height: 79px  sticky  z-50
```

### Dropdowns / Mega-menus

```
bg-white  rounded-[20px]
shadow: 0px 15px 30px 0px rgba(10,10,31,0.05)
p-4 to p-6  min-w-[320px]
dividers: #E8E8ED  1px solid
```

### Badges / Tags

```
bg-secondary (#12122E)  text-white  font-bold
px-6 py-2  rounded-[20px]  text-sm
```

### Inputs

```
border border-input  bg-transparent
rounded-md  h-9  px-3 py-1
shadow-sm
focus: 1px ring primary color, 2px ring-offset
```

### Sidebar (Dashboard)

```
bg-secondary (#12122E)
text-white  active accent: #FF3C51
border: darker navy  240° 20% 28%
```

### Custom Scrollbar

```
width: 6px  border-radius: 9999px
color: #1C1C47  hover: #FF3C51
```

---

## Animations

### Keyframes (defined in `tailwind.config.ts`)

| Name | Duration | Description |
|------|----------|-------------|
| `float` | 6s ease-in-out infinite | Floating elements ±20px Y |
| `float-subtle` | 5s ease-in-out infinite | Subtle float ±4px Y |
| `pulse-soft` | 4s ease-in-out infinite | Opacity 0.4 → 0.7 |
| `reveal` | 0.8s cubic-bezier(0,0,0.2,1) | Fade + translateY entrance |
| `premium-reveal` | 1.2s cubic-bezier(0.16,1,0.3,1) | Blur + scale + fade entrance |
| `scan` | 3s ease-in-out infinite | Scan line top → bottom |
| `shimmer` | 2s linear infinite | Background position sweep |
| `ticker` | 20s linear infinite | Horizontal scroll loop |

### Standard Transition

```css
transition-all duration-300 ease-out
```

### Reduced Motion

All animations are disabled when `prefers-reduced-motion: reduce` is active.

---

## Do's and Don'ts

### Do
- Use semantic Tailwind tokens (`bg-primary`, `text-foreground`, `bg-muted`, `bg-card`, `border`)
- Use `Saira Semi Condensed` for all headings
- Use `Montserrat` for all body copy
- Use `rounded-[8px]` on buttons, `rounded-[10px]` on marketing cards
- Apply `transition-all duration-300 ease-out` to interactive elements
- Use `bg-white/10` or `bg-white/20` inside navy dark surfaces

### Don't
- Hardcode `text-neutral-*`, `bg-neutral-*`, `border-neutral-*` colors
- Use glassmorphism (`bg-white/40 backdrop-blur-xl`)
- Mix font families on the same text element
- Use border-radius values not listed in this guide without reason
- Skip hover/focus states on interactive elements

---

## Quick Reference

```
Primary Red:    #FF3C51   → bg-primary / text-primary
Navy:           #12122E   → bg-secondary / text-secondary
Page BG:        #FAFAFC   → marketing layout background
Heading font:   Saira Semi Condensed (700)
Body font:      Montserrat (400–600)
Button radius:  rounded-[8px]
Card radius:    rounded-[10px] (marketing)  rounded-[4px] (dashboard)
Transition:     transition-all duration-300 ease-out
```
