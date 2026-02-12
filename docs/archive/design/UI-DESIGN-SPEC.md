# UI Design Specification Guide

## Publisher Lens Design System v1.0

This comprehensive guide documents the design system for the A47 Publisher Lens platform. Follow these specifications to ensure visual consistency, maintain brand identity, and create cohesive user experiences across all components and pages.

---

## Table of Contents

1. [Design Philosophy](#design-philosophy)
2. [Color System](#color-system)
3. [Typography](#typography)
4. [Spacing & Layout](#spacing--layout)
5. [Components](#components)
6. [Visual Effects](#visual-effects)
7. [Grid & Layout Patterns](#grid--layout-patterns)
8. [Icons & Graphics](#icons--graphics)
9. [Custom UI Elements](#custom-ui-elements)
10. [Visual Hierarchy](#visual-hierarchy)
11. [Interaction Patterns](#interaction-patterns)
12. [Accessibility](#accessibility)
13. [Usage Examples](#usage-examples)

---

## Design Philosophy

The Publisher Lens design system embodies:

- **Premium Enterprise Aesthetic**: Sophisticated glassmorphism effects, polished animations, and institutional credibility
- **Precision Typography**: Extreme letter spacing on micro labels, serif italic emphasis, carefully crafted type scales
- **Subtle Interactivity**: Floating animations, smooth hover transforms, 3D perspective effects
- **Brand Authority**: Professional teal primary color, refined neutral grayscale, measured color application
- **Information Density**: Compact labels, efficient spacing, clear visual hierarchy
- **Performance-Focused**: Hardware-accelerated CSS transforms, optimized blur effects
- **Responsive Excellence**: Mobile-first approach with adaptive layouts across all breakpoints

### Core Principles

1. **Clarity over Decoration**: Every visual element serves a functional purpose
2. **Consistency breeds Trust**: Uniform patterns across all touchpoints
3. **Accessibility is Essential**: WCAG AA compliance minimum for all text and interactive elements
4. **Performance Matters**: Optimize animations and effects for 60fps interactions
5. **Brand First**: Maintain brand identity while ensuring usability

---

## Color System

### Brand Colors

Our primary brand color establishes trust, professionalism, and technological sophistication.

```css
/* Primary Brand */
--brand: #007367;           /* Primary teal - CTAs, active states, emphasis */
--brand-light: #008c7d;     /* Hover states, lighter accents */
--brand-dark: #005a51;      /* Pressed states, darker variants */
--brand-surface: #e6f1f0;   /* Subtle backgrounds, light tints */
```

**Usage:**
- Primary CTAs and buttons
- Active navigation states
- Interactive element highlights
- Brand emphasis in typography
- Success indicators

**Tailwind Classes:**
```css
bg-brand
text-brand
border-brand
hover:bg-brand-dark
focus:ring-brand
```

### Neutral Scale

A comprehensive grayscale palette for text, backgrounds, and UI chrome.

```css
neutral-50:  #F9FAFB  /* Lightest backgrounds */
neutral-100: #F3F4F6  /* Subtle backgrounds, dividers */
neutral-200: #E5E7EB  /* Borders, disabled states */
neutral-300: #D1D5DB  /* Placeholder text, secondary borders */
neutral-400: #9CA3AF  /* Label text, tertiary content */
neutral-500: #6B7280  /* Body text, descriptions */
neutral-600: #4B5563  /* Secondary headings */
neutral-700: #374151  /* Primary headings (alternative) */
neutral-800: #1F2937  /* Dark UI elements */
neutral-900: #111827  /* Primary headings, body text */
neutral-950: #0a0a0a  /* Footer backgrounds, darkest elements */
```

**Color Hierarchy:**
1. `neutral-900` - Primary text, headings
2. `neutral-500` - Body text, descriptions
3. `neutral-400` - Labels, metadata, secondary info
4. `neutral-200` - Borders, dividers
5. `neutral-100` - Subtle backgrounds

### Accent Colors

Semantic colors for feedback, states, and visual variety.

**Emerald (Success)**
```css
emerald-400: #34d399  /* Success icons, active states */
emerald-500: #10b981  /* Primary success color */
emerald-600: #059669  /* Darker success states */
```

**Rose (Error/Warning)**
```css
rose-50:  #fff1f2   /* Light error backgrounds */
rose-400: #fb7185   /* Error icons */
rose-600: #e11d48   /* Primary error color */
```

**Amber (Warning/Pending)**
```css
amber-50:  #fffbeb  /* Pending backgrounds */
amber-400: #fbbf24  /* Warning icons */
amber-600: #d97706  /* Primary warning color */
```

**Red (Live/Active)**
```css
red-400: #f87171   /* Pulse effects */
red-500: #ef4444   /* Live indicators */
```

### Opacity Patterns

Transparency values for glassmorphism and layering effects.

**Light Glass Surfaces:**
```css
white/40  /* Light glassmorphic cards */
white/50  /* Standard glass overlay */
white/60  /* Prominent glass surfaces */
white/70  /* High-contrast glass */
white/80  /* Near-opaque surfaces */
```

**Dark Glass Surfaces:**
```css
neutral-900/85  /* Dark mode glass */
black/90        /* Deep overlay */
```

**Borders:**
```css
white/10   /* Subtle borders on dark backgrounds */
white/20   /* Standard glass borders */
white/40   /* Prominent borders */
white/60   /* High-contrast borders */
white/80   /* Near-solid borders */
```

**Background Tints:**
```css
brand/5    /* Subtle brand tint */
brand/10   /* Light brand background */
brand/20   /* Visible brand tint */
```

**Shadows:**
```css
brand/10   /* Subtle brand shadow */
brand/20   /* Standard brand shadow */
brand/30   /* Prominent brand shadow */
black/5    /* Subtle elevation */
black/10   /* Standard elevation */
```

---

## Typography

### Font Families

**UPDATE (v1.1): Unified Inter Typography System**

After careful consideration for performance and consistency, we've standardized on Inter for all typography needs:

```css
/* Universal Font Stack - Clean, modern, highly readable */
font-sans: 'Inter', system-ui, sans-serif;
font-heading: 'Inter', system-ui, sans-serif;
font-serif: 'Inter', system-ui, serif; /* Fallback to Inter for consistency */
```

**Benefits of Inter-Only System:**
- **Performance**: Single font family reduces page load time
- **Consistency**: Unified visual language across all text elements
- **Readability**: Inter is optimized for screen reading at all sizes
- **Variable Font**: Supports all weights seamlessly
- **Brand Differentiation**: Achieved through color, spacing, and effects rather than font variety

**Font Loading:**
Inter is included via Next.js font optimization or can be loaded via:
```html
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;700;900&display=swap" rel="stylesheet">
```

### Heading Scale

Use the `font-heading` family for all section titles and major headings.

```css
/* Massive Headlines (Hero sections) */
text-8xl: 6rem (96px)      /* line-height: 1 */
text-7xl: 4.5rem (72px)    /* line-height: 1 */
text-6xl: 3.75rem (60px)   /* line-height: 1 */
text-5xl: 3rem (48px)      /* line-height: 1 */

/* Section Titles */
text-4xl: 2.25rem (36px)   /* line-height: 2.5rem */
text-3xl: 1.875rem (30px)  /* line-height: 2.25rem */
text-2xl: 1.5rem (24px)    /* line-height: 2rem */

/* Component Headings */
text-xl: 1.25rem (20px)    /* line-height: 1.75rem */
text-lg: 1.125rem (18px)   /* line-height: 1.75rem */
text-base: 1rem (16px)     /* line-height: 1.5rem */
text-sm: 0.875rem (14px)   /* line-height: 1.25rem */
```

**Usage Examples:**
```tsx
{/* Hero Headline */}
<h1 className="text-5xl md:text-7xl font-heading font-bold tracking-tighter">
  Transform News Into Content
</h1>

{/* Section Title */}
<h2 className="text-4xl md:text-6xl font-heading font-bold tracking-tight">
  Multi-Format Content
</h2>

{/* Subsection Title */}
<h3 className="text-2xl md:text-3xl font-heading font-bold">
  Editorial Assistant
</h3>
```

### Body Text Scale

Use `font-sans` (Montserrat) for all body content.

```css
/* Large Body Text */
text-xl: 1.25rem (20px)    /* Introductory paragraphs */
text-lg: 1.125rem (18px)   /* Standard body text */
text-base: 1rem (16px)     /* Default body text */
text-sm: 0.875rem (14px)   /* Compact body text */
text-xs: 0.75rem (12px)    /* Small labels, captions */

/* Micro Text (Labels, Badges) */
text-[13px]: 0.8125rem     /* Chat messages */
text-[11px]: 0.6875rem     /* Compact labels */
text-[10px]: 0.625rem      /* Uppercase labels */
text-[9px]: 0.5625rem      /* Micro badges */
text-[8px]: 0.5rem         /* Status tags */
text-[7px]: 0.4375rem      /* Annotations */
```

### Font Weights

```css
font-normal: 400   /* Regular body text */
font-medium: 500   /* Emphasized body text */
font-bold: 700     /* Headings, strong emphasis */
font-black: 900    /* Uppercase labels, badges */
```

### Letter Spacing

Letter spacing creates visual rhythm and improves readability.

**Headings:**
```css
tracking-tighter: -0.05em  /* Large headings (5xl+) */
tracking-tight: -0.025em   /* Standard headings (2xl-4xl) */
```

**Body Text:**
```css
tracking-normal: 0em       /* Default body text */
```

**Labels & Badges:**
```css
tracking-wide: 0.025em
tracking-wider: 0.05em
tracking-widest: 0.1em
tracking-[0.2em]: 0.2em    /* Uppercase buttons */
tracking-[0.25em]: 0.25em
tracking-[0.3em]: 0.3em
tracking-[0.4em]: 0.4em
tracking-[0.5em]: 0.5em    /* Extreme spacing for micro labels */
```

**Usage Pattern:**
```tsx
{/* Uppercase Label */}
<span className="text-[10px] font-black uppercase tracking-[0.2em] text-neutral-400">
  VERIFIED SOURCE
</span>
```

### Line Heights

```css
leading-[0.85]: 0.85       /* Ultra-tight for massive headings */
leading-[0.9]: 0.9
leading-[0.95]: 0.95
leading-none: 1            /* Display text */
leading-tight: 1.25        /* Headings */
leading-snug: 1.375        /* Subheadings */
leading-normal: 1.5        /* Default */
leading-relaxed: 1.625     /* Body text, improved readability */
```

### Typography Patterns

**Uppercase Label Pattern:**
```tsx
<div className="text-[10px] font-black uppercase tracking-[0.2em] text-neutral-400">
  Label Text
</div>
```

**Hero Headline Pattern:**
```tsx
<h1 className="text-5xl md:text-7xl font-heading font-bold tracking-tighter leading-[0.9]">
  Main Headline
</h1>
```

**Italic Emphasis Pattern:**
```tsx
<span className="font-serif italic text-brand">
  emphasized text
</span>
```

**Body Text Pattern:**
```tsx
<p className="text-xl text-neutral-500 font-medium leading-relaxed">
  Body paragraph with excellent readability.
</p>
```

---

## Spacing & Layout

### Container Widths

Constrain content width for optimal readability and visual rhythm.

```css
max-w-[1400px]  /* Primary content container */
max-w-[1600px]  /* Footer container (wider) */
max-w-4xl       /* 56rem (896px) - content areas */
max-w-2xl       /* 42rem (672px) - text blocks */
max-w-lg        /* 32rem (512px) - narrow content */
max-w-sm        /* 24rem (384px) - compact content */
```

**Usage:**
```tsx
{/* Page Container */}
<div className="max-w-[1400px] mx-auto px-6 md:px-12">
  {/* Content */}
</div>
```

### Section Padding

Vertical spacing between major page sections.

```css
/* Vertical Spacing */
py-32: 8rem (128px)   /* Major sections */
py-24: 6rem (96px)    /* Medium sections */
py-16: 4rem (64px)    /* Compact sections */
py-12: 3rem (48px)    /* Small sections */
py-8: 2rem (32px)     /* Minimal sections */

/* Horizontal Page Padding */
px-6: 1.5rem (24px)          /* Mobile */
md:px-12: 3rem (48px)        /* Desktop */
```

**Usage:**
```tsx
<section className="py-32 px-6 md:px-12">
  <div className="max-w-[1400px] mx-auto">
    {/* Section content */}
  </div>
</section>
```

### Component Padding

Internal spacing within components.

```css
/* Cards */
p-12: 3rem (48px)    /* Large feature cards */
p-10: 2.5rem (40px)  /* Dashboard panels */
p-8: 2rem (32px)     /* Standard cards */
p-6: 1.5rem (24px)   /* Compact cards */
p-4: 1rem (16px)     /* Small elements */

/* Buttons */
px-12 py-6           /* Hero CTAs */
px-10 py-5           /* Large buttons */
px-8 py-4            /* Medium buttons */
px-6 py-2.5          /* Small buttons */
px-3 py-1            /* Badge buttons */
```

### Gap Spacing

Spacing between child elements in flex/grid layouts.

```css
gap-24: 6rem (96px)    /* Major section gaps */
gap-16: 4rem (64px)    /* Large gaps */
gap-12: 3rem (48px)    /* Standard section gaps */
gap-10: 2.5rem (40px)  /* Medium gaps */
gap-8: 2rem (32px)     /* Standard card gaps */
gap-6: 1.5rem (24px)   /* Compact gaps */
gap-5: 1.25rem (20px)
gap-4: 1rem (16px)     /* Small gaps */
gap-3: 0.75rem (12px)
gap-2: 0.5rem (8px)    /* Minimal gaps */
```

### Margins

Spacing between components and sections.

```css
/* Section Header Margins */
mb-20: 5rem (80px)     /* After section titles */
mb-24: 6rem (96px)     /* Large section breaks */
mt-40: 10rem (160px)   /* Major section transitions */

/* Vertical Rhythm */
space-y-12: 3rem       /* Between major content blocks */
space-y-8: 2rem        /* Between related items */
space-y-6: 1.5rem      /* Between list items */
space-y-4: 1rem        /* Between compact items */
```

### Responsive Breakpoints

Mobile-first responsive design approach.

```css
/* Breakpoint Values */
sm: 640px    /* Small tablets */
md: 768px    /* Tablets */
lg: 1024px   /* Desktops */
xl: 1280px   /* Large desktops */
2xl: 1536px  /* Extra large screens */

/* Usage Pattern */
className="text-4xl md:text-6xl lg:text-7xl"
className="px-6 md:px-12"
className="grid md:grid-cols-2 lg:grid-cols-3"
```

---

## Components

### Button Component

The Button component supports multiple variants and sizes with consistent styling.

**File:** `components/ui/Button.tsx`

#### Variants

```typescript
// Primary - Main CTAs
variant="primary"
className="bg-neutral-900 text-white hover:bg-neutral-800"

// Secondary - Brand CTAs
variant="secondary"
className="bg-brand text-white hover:bg-brand-dark"

// Outline - Glassmorphic style
variant="outline"
className="bg-white/40 backdrop-blur-md border border-white/80 hover:border-brand/40"

// Ghost - Minimal style
variant="ghost"
className="bg-transparent text-neutral-400 hover:text-brand"
```

#### Sizes

```typescript
// Small - Compact buttons, badges
size="sm"
className="px-6 py-2.5 rounded-full text-[10px] font-black uppercase tracking-[0.2em]"

// Medium - Standard buttons
size="md"
className="px-8 py-4 rounded-3xl text-sm"

// Large - Hero CTAs
size="lg"
className="px-10 py-5 rounded-[32px] text-base"
```

#### Base Styles

All buttons share these common styles:

```css
transition-all duration-500
active:scale-95
shadow-xl shadow-black/10
relative overflow-hidden
```

#### Usage Examples

```tsx
{/* Primary CTA */}
<Button variant="primary" size="lg">
  Get Started
</Button>

{/* Secondary CTA */}
<Button variant="secondary" size="md">
  Learn More
</Button>

{/* Outline Button */}
<Button variant="outline" size="sm">
  Explore
</Button>

{/* Ghost Button */}
<Button variant="ghost" size="sm">
  Cancel
</Button>
```

### Card Patterns

#### Glassmorphic Card

Premium frosted glass effect for feature showcases.

```tsx
<div className="bg-white/40 backdrop-blur-3xl rounded-[40px] border border-white/80 shadow-2xl shadow-black/5 p-12">
  {/* Card content */}
</div>
```

**Key Properties:**
- `bg-white/40` - Semi-transparent background
- `backdrop-blur-3xl` - Strong blur effect (64px)
- `rounded-[40px]` - Large border radius
- `border-white/80` - High-contrast border
- `shadow-2xl shadow-black/5` - Subtle elevation

#### Dark Glass Card

Dark mode glassmorphic variant.

```tsx
<div className="bg-neutral-900/85 backdrop-blur-md border border-white/10 rounded-[32px] text-white p-10">
  {/* Card content */}
</div>
```

#### Standard Card

Traditional card style with subtle elevation.

```tsx
<div className="bg-white rounded-3xl border border-neutral-100 shadow-sm hover:shadow-xl transition-all p-8">
  {/* Card content */}
</div>
```

#### Interactive Card

Hoverable card with state transitions.

```tsx
<div className="p-6 rounded-3xl border border-neutral-200 transition-all duration-500 hover:bg-white/80 hover:border-brand/30 cursor-pointer group">
  {/* Card content */}
</div>
```

### Navigation

Fixed navigation with scroll-triggered glassmorphism.

**Initial State:**
```tsx
<nav className="fixed top-0 w-full py-8 px-6 md:px-12 transition-all z-50">
```

**Scrolled State:**
```tsx
<nav className="fixed top-0 w-full py-3 px-6 md:px-12 transition-all z-50">
  <div className="glass rounded-full px-8 py-3 shadow-lg shadow-black/5">
    {/* Nav content */}
  </div>
</nav>
```

**Nav Links:**
```tsx
<a href="#section" className="text-[10px] font-bold tracking-[0.2em] uppercase text-neutral-400 hover:text-brand transition-all">
  Link Text
</a>
```

### Status Indicators

#### Live Pulse

Animated pulse indicator for live status.

```tsx
<span className="relative flex h-2 w-2">
  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
  <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500" />
</span>
```

#### Status Badges

```tsx
{/* Verified */}
<span className="bg-brand text-white px-3.5 py-1.5 rounded-full text-[8px] font-black uppercase tracking-[0.25em]">
  Verified
</span>

{/* Pending */}
<span className="bg-amber-50 text-amber-600 px-3.5 py-1.5 rounded-full text-[8px] font-black uppercase tracking-[0.25em]">
  Pending
</span>

{/* Active */}
<span className="bg-brand/10 text-brand px-3.5 py-1.5 rounded-full text-[8px] font-black uppercase tracking-[0.25em]">
  Active
</span>

{/* Offline */}
<span className="bg-neutral-100 text-neutral-400 px-3.5 py-1.5 rounded-full text-[8px] font-black uppercase tracking-[0.25em]">
  Offline
</span>
```

### Input Fields

Standard input field with glassmorphic styling.

```tsx
<input
  type="text"
  placeholder="Enter text..."
  className="bg-white/40 border border-white/60 rounded-xl px-4 py-2.5 text-xs focus:outline-none focus:border-brand/40 transition-colors"
/>
```

**Textarea:**
```tsx
<textarea
  placeholder="Enter description..."
  className="bg-white/40 border border-white/60 rounded-xl px-4 py-2.5 text-xs focus:outline-none focus:border-brand/40 transition-colors resize-none"
  rows={4}
/>
```

### Tab Navigation

```tsx
{/* Active Tab */}
<button className="text-brand border-b-[2.5px] border-brand pb-2 text-xs font-bold uppercase tracking-wider">
  Active Tab
</button>

{/* Inactive Tab */}
<button className="text-neutral-400 hover:text-neutral-600 pb-2 text-xs font-bold uppercase tracking-wider transition-colors">
  Inactive Tab
</button>
```

---

## Visual Effects

### Glassmorphism

Core glass effect classes defined in `index.html`:

```css
.glass {
  background: rgba(255, 255, 255, 0.7);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid rgba(255, 255, 255, 0.4);
}

.glass-dark {
  background: rgba(17, 24, 39, 0.85);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  border: 1px solid rgba(255, 255, 255, 0.1);
}
```

**Backdrop Blur Utilities:**
```css
backdrop-blur-sm: 4px     /* Subtle blur */
backdrop-blur-md: 12px    /* Standard blur */
backdrop-blur-xl: 24px    /* Strong blur */
backdrop-blur-2xl: 40px   /* Very strong blur */
backdrop-blur-3xl: 64px   /* Maximum blur */
```

**Usage:**
```tsx
{/* Light Glass */}
<div className="bg-white/50 backdrop-blur-2xl border border-white/60">

{/* Dark Glass */}
<div className="bg-neutral-900/80 backdrop-blur-xl border border-white/10">
```

### Shadow System

#### Standard Shadows

```css
shadow-sm: 0 1px 2px rgba(0,0,0,0.05)               /* Subtle */
shadow-xl: 0 20px 25px -5px rgba(0,0,0,0.1)        /* Standard elevation */
shadow-2xl: 0 25px 50px -12px rgba(0,0,0,0.25)     /* Deep elevation */
```

#### Custom Shadows

```css
/* Brand Shadows */
shadow-[0_40px_80px_-20px_rgba(0,115,103,0.3)]
shadow-[0_64px_96px_-32px_rgba(0,115,103,0.4)]
shadow-[0_80px_160px_-40px_rgba(0,115,103,0.12)]
shadow-[0_100px_200px_-50px_rgba(0,0,0,0.15)]
```

#### Shadow Color Modifiers

```css
shadow-black/5    /* Subtle elevation */
shadow-black/10   /* Standard cards */
shadow-brand/10   /* Brand CTAs */
shadow-brand/20   /* Primary buttons */
shadow-brand/30   /* Hero elements */
```

#### Glow Effects

```css
/* Success Glow */
shadow-[0_0_8px_#10b981]

/* Brand Glow */
shadow-[0_0_10px_rgba(0,115,103,0.4)]

/* Status Indicator Glow */
shadow-[0_0_12px_rgba(0,115,103,0.3)]
```

**Usage:**
```tsx
{/* Card with elevation */}
<div className="shadow-2xl shadow-black/5">

{/* Button with brand glow */}
<button className="shadow-xl shadow-brand/20">
```

### Border Radius Scale

```css
/* Pill Shapes */
rounded-full: 9999px              /* Perfect circles/pills */

/* Large Rounded */
rounded-[56px]: 56px              /* Pricing cards */
rounded-[48px]: 48px              /* Major containers */
rounded-[40px]: 40px              /* Dashboard preview */
rounded-[32px]: 32px              /* Cards, buttons */

/* Standard Rounded */
rounded-3xl: 1.5rem (24px)        /* Standard cards */
rounded-2xl: 1rem (16px)          /* Medium elements */
rounded-xl: 0.75rem (12px)        /* Small elements */
rounded-lg: 0.5rem (8px)          /* Compact elements */

/* Minimal Rounded */
rounded-[4px]: 4px                /* Sharp modern look */
rounded-[2px]: 2px                /* Badges */
```

### Animations

#### Keyframe Animations

Defined in `index.html`:

```css
/* Float Animation */
@keyframes float {
  0%, 100% { transform: translateY(0px); }
  50% { transform: translateY(-20px); }
}

/* Float Subtle */
@keyframes float-subtle {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-4px); }
}

/* Pulse Soft */
@keyframes pulse-soft {
  0%, 100% { opacity: 0.4; }
  50% { opacity: 0.7; }
}

/* Reveal */
@keyframes reveal {
  0% { opacity: 0; transform: translateY(20px); }
  100% { opacity: 1; transform: translateY(0); }
}

/* Premium Reveal */
@keyframes premium-reveal {
  0% {
    opacity: 0;
    transform: translateY(15px) scale(0.98);
    filter: blur(10px);
  }
  100% {
    opacity: 1;
    transform: translateY(0) scale(1);
    filter: blur(0);
  }
}

/* Scan */
@keyframes scan {
  0%, 100% { top: 0%; }
  50% { top: 100%; }
}

/* Shimmer */
@keyframes shimmer {
  0% { background-position: -200% 0; }
  100% { background-position: 200% 0; }
}
```

#### Animation Classes

```css
animate-float: 6s ease-in-out infinite
animate-float-subtle: 5s ease-in-out infinite
animate-pulse-soft: 4s ease-in-out infinite
animate-reveal: 0.8s cubic-bezier(0, 0, 0.2, 1) forwards
animate-premium-reveal: 1.2s cubic-bezier(0.16, 1, 0.3, 1) forwards
animate-scan: 3s ease-in-out infinite
animate-shimmer: 2s linear infinite
animate-spin: 1s linear infinite
animate-ping: 1s cubic-bezier(0, 0, 0.2, 1) infinite
animate-pulse: 2s cubic-bezier(0.4, 0, 0.6, 1) infinite
```

#### Stagger Delays

For sequential animation entrance:

```css
.animate-stagger-1 { animation-delay: 100ms; }
.animate-stagger-2 { animation-delay: 200ms; }
.animate-stagger-3 { animation-delay: 300ms; }
.animate-stagger-4 { animation-delay: 400ms; }
```

**Usage:**
```tsx
<div className="animate-premium-reveal animate-stagger-1">First element</div>
<div className="animate-premium-reveal animate-stagger-2">Second element</div>
<div className="animate-premium-reveal animate-stagger-3">Third element</div>
```

#### Transition Patterns

```css
/* Standard Transitions */
transition-all duration-300        /* Quick interactions */
transition-all duration-500        /* Standard interactions */
transition-all duration-700        /* Slow, dramatic transitions */

/* Specialized Transitions */
transition-colors duration-300     /* Color changes only */
transition-opacity duration-1000   /* Fade effects */
transition-transform duration-500  /* Movement only */

/* Easing Functions */
ease-in-out                                    /* Standard easing */
ease-out                                       /* Deceleration */
ease-[cubic-bezier(0.25,1,0.5,1)]            /* Custom smooth */
ease-[cubic-bezier(0.34,1.56,0.64,1)]        /* Spring effect */
```

### Hover State Patterns

#### Scale Effects

```css
hover:scale-105      /* Cards, badges */
hover:scale-110      /* Icons, small elements */
active:scale-95      /* Button press */
active:scale-90      /* Heavy press effect */
```

#### Transform Effects

```css
hover:-translate-y-1              /* Lift effect */
hover:translate-x-1               /* Slide effect */
group-hover:rotate-180            /* Icon rotations */
group-hover:translate-y-full      /* Slide overlay */
```

#### Background Transitions

```css
hover:bg-white/80
hover:bg-brand/10
hover:bg-neutral-50
hover:bg-neutral-800
```

#### Border Transitions

```css
hover:border-brand/30
hover:border-brand/40
border-transparent hover:border-neutral-200
```

**Complete Hover Pattern:**
```tsx
<div className="
  transition-all duration-500
  hover:scale-105
  hover:shadow-xl
  hover:border-brand/30
  cursor-pointer
">
```

---

## Grid & Layout Patterns

### Grid Layouts

#### Section Grids

```tsx
{/* Two-Column Layout */}
<div className="grid lg:grid-cols-2 gap-24">

{/* Three-Column Layout */}
<div className="grid md:grid-cols-3 gap-10">

{/* Four-Column Layout */}
<div className="grid md:grid-cols-2 lg:grid-cols-4 gap-8">

{/* Stats Grid */}
<div className="grid grid-cols-2 md:grid-cols-4 gap-8">

{/* 12-Column Layout */}
<div className="grid lg:grid-cols-12 gap-16">
  <div className="lg:col-span-4">Sidebar</div>
  <div className="lg:col-span-8">Main Content</div>
</div>
```

### Flex Patterns

#### Common Layouts

```tsx
{/* Header/Navigation */}
<div className="flex items-center justify-between">

{/* Centered Content */}
<div className="flex items-center justify-center">

{/* Vertical Stack */}
<div className="flex flex-col space-y-6">

{/* Horizontal Row */}
<div className="flex items-center gap-4">

{/* Responsive Flex */}
<div className="flex flex-col md:flex-row gap-8">
```

#### Alignment

```css
/* Vertical Alignment */
items-start         /* Top align */
items-center        /* Center align */
items-end           /* Bottom align */
items-baseline      /* Text baseline */
items-stretch       /* Full height */

/* Horizontal Alignment */
justify-start       /* Left align */
justify-center      /* Center content */
justify-end         /* Right align */
justify-between     /* Space between */
justify-around      /* Space around */
justify-evenly      /* Even spacing */
```

### Responsive Behavior

#### Display Utilities

```tsx
{/* Show on desktop only */}
<div className="hidden lg:flex">

{/* Show on tablet+ */}
<div className="hidden md:flex">

{/* Show on mobile only */}
<div className="flex md:hidden">

{/* Responsive visibility */}
<div className="block md:hidden lg:block">
```

#### Responsive Sizing

```tsx
{/* Width */}
<div className="w-full md:w-1/2 lg:w-1/3">

{/* Font Size */}
<h1 className="text-4xl md:text-6xl lg:text-8xl">

{/* Padding */}
<div className="px-6 md:px-12 lg:px-16">

{/* Vertical Spacing */}
<div className="py-8 md:py-16 lg:py-32">
```

---

## Icons & Graphics

### Icon Sizing

```css
w-3 h-3: 0.75rem (12px)    /* Micro icons */
w-4 h-4: 1rem (16px)       /* Small icons */
w-5 h-5: 1.25rem (20px)    /* Standard icons */
w-6 h-6: 1.5rem (24px)     /* Medium icons */
w-8 h-8: 2rem (32px)       /* Large icons */
w-12 h-12: 3rem (48px)     /* Extra large icons */
w-16 h-16: 4rem (64px)     /* Hero icons */
```

### SVG Styling

**Standard SVG Pattern:**
```tsx
<svg
  className="w-5 h-5"
  fill="none"
  viewBox="0 0 24 24"
  stroke="currentColor"
  strokeLinecap="round"
  strokeLinejoin="round"
>
  {/* SVG paths */}
</svg>
```

**Stroke Widths:**
```tsx
strokeWidth={1.5}  /* Standard */
strokeWidth={2}    /* Medium */
strokeWidth={2.5}  /* Bold */
strokeWidth={3}    /* Heavy */
```

**Color Inheritance:**
Icons inherit text color via `stroke="currentColor"`:
```tsx
<div className="text-brand">
  <svg stroke="currentColor">...</svg>  {/* Will be brand color */}
</div>
```

### Badge & Dot Indicators

```tsx
{/* Small Dot */}
<span className="w-1 h-1 rounded-full bg-brand" />

{/* Medium Dot with Pulse */}
<span className="w-1.5 h-1.5 rounded-full bg-brand animate-pulse" />

{/* Large Dot */}
<span className="w-2 h-2 rounded-full bg-brand" />

{/* Status Ring with Glow */}
<span className="w-2.5 h-2.5 rounded-full bg-brand shadow-[0_0_12px_rgba(0,115,103,0.3)]" />
```

### Logo Usage

**File:** `components/ui/Logo.tsx`

```tsx
{/* Standard Logo */}
<Logo className="w-32 h-auto" />

{/* Small Logo */}
<Logo className="w-24 h-auto" />

{/* Large Logo */}
<Logo className="w-40 h-auto" />
```

**Brand Mark (Icon Only):**
```tsx
<BrandMark className="w-8 h-8" />  {/* Standard */}
<BrandMark className="w-5 h-5" />  {/* Small */}
```

---

## Custom UI Elements

### Scrollbar Customization

Custom scrollbar styling in `index.html`:

```css
::-webkit-scrollbar {
  width: 6px;
}

::-webkit-scrollbar-track {
  background: transparent;
}

::-webkit-scrollbar-thumb {
  background: #e2e8f0;  /* neutral-200 */
  border-radius: 10px;
}

::-webkit-scrollbar-thumb:hover {
  background: #cbd5e1;  /* neutral-300 */
}

/* Hide scrollbar utility */
.no-scrollbar::-webkit-scrollbar {
  display: none;
}
```

**Usage:**
```tsx
<div className="overflow-auto no-scrollbar">
  {/* Scrollable content without visible scrollbar */}
</div>
```

### Custom Cursor System

**File:** `components/ui/Cursor.tsx`

Custom cursor replaces default browser cursor for enhanced interactivity.

**Cursor Dot:**
```css
w-2.5 h-2.5
bg-brand
rounded-full
mix-blend-difference
-ml-1.25 -mt-1.25
pointer-events-none
```

**Cursor Ring (on hover):**
```css
w-12 h-12
border border-brand/50
rounded-full
bg-brand/10
transition-all duration-300 ease-out
scale-100  /* on hover */
scale-0    /* default */
```

**Hover Targets:**
- `<a>` elements
- `<button>` elements
- `.cursor-pointer` class
- `.group/vessel` class

---

## Visual Hierarchy

### Information Architecture

The design system uses five distinct tiers of visual hierarchy:

1. **Navigation Tier**
   - Fixed glassmorphic navigation
   - Micro uppercase labels (10px, tracking 0.2em)
   - Neutral-400 with brand hover states

2. **Hero Tier**
   - Massive headings (7xl-8xl, 72-96px)
   - Serif italic brand emphasis
   - Primary CTAs with brand shadows

3. **Section Tier**
   - Large headings (4xl-6xl, 36-60px)
   - Brand color accents
   - Supporting body text (xl, 20px)

4. **Content Tier**
   - Cards and interactive elements
   - Structured data presentation
   - Standard text sizes (base-lg, 16-18px)

5. **Footer Tier**
   - Dark background (neutral-950)
   - Organized link columns
   - Minimal spacing

### Emphasis Techniques

#### Primary Emphasis

Used for main headlines and critical CTAs:

```tsx
<h1 className="text-7xl md:text-8xl font-heading font-bold tracking-tighter text-neutral-900">
  Main Headline
</h1>

<span className="font-serif italic text-brand font-normal">
  Brand Emphasis
</span>

<Button variant="secondary" size="lg" className="shadow-xl shadow-brand/20">
  Primary CTA
</Button>
```

**Characteristics:**
- Largest font sizes (7xl-8xl)
- Brand color (`text-brand`)
- Serif italic font
- Heavy font weights (bold/black)

#### Secondary Emphasis

Used for section titles and subheadings:

```tsx
<h2 className="text-4xl md:text-6xl font-heading font-bold tracking-tight text-neutral-900">
  Section Title
</h2>

<h3 className="text-2xl md:text-3xl font-heading font-bold text-neutral-900">
  Subsection Title
</h3>
```

**Characteristics:**
- Medium-large sizes (4xl-6xl)
- Near-black color (neutral-900)
- Font-heading family
- Tight letter spacing

#### Tertiary Emphasis

Used for body text and descriptions:

```tsx
<p className="text-xl text-neutral-500 font-medium leading-relaxed">
  Supporting body text with excellent readability.
</p>

<p className="text-lg text-neutral-500 leading-relaxed">
  Standard paragraph text.
</p>
```

**Characteristics:**
- Standard sizes (lg-xl)
- Mid-gray color (neutral-500)
- Font-medium weight
- Relaxed line height

#### De-emphasized Content

Used for labels, metadata, and secondary information:

```tsx
<span className="text-[10px] font-black uppercase tracking-[0.2em] text-neutral-400">
  Label Text
</span>

<p className="text-sm text-neutral-400">
  Caption or metadata
</p>
```

**Characteristics:**
- Micro text (9px-10px)
- Light gray (neutral-400)
- Font-black with extreme tracking
- Uppercase transformation

### Color Hierarchy

Colors establish information priority and interactive affordances:

1. **Brand (#007367)** - CTAs, active states, key emphasis
2. **Neutral-900** - Primary text, major headings
3. **Neutral-500** - Body text, descriptions
4. **Neutral-400** - Labels, metadata, secondary info
5. **White** - Backgrounds, surfaces, inversions
6. **Emerald** - Success states, positive feedback
7. **Amber** - Warnings, pending states
8. **Rose** - Errors, negative states, alerts

---

## Interaction Patterns

### Hover States

#### Cards

```tsx
<div className="
  transition-all duration-500
  hover:scale-105
  hover:shadow-2xl
  hover:border-brand/30
  cursor-pointer
">
```

#### Buttons

```tsx
<button className="
  bg-brand text-white
  hover:bg-brand-dark
  active:scale-95
  transition-all duration-300
">
```

#### Links

```tsx
<a className="
  text-neutral-400
  hover:text-brand
  transition-colors duration-300
">
```

#### Icons

```tsx
<svg className="
  w-6 h-6
  group-hover:scale-110
  group-hover:rotate-180
  transition-all duration-500
">
```

### Active/Click States

**Button Press:**
```css
active:scale-95     /* Standard press */
active:scale-90     /* Heavy press */
```

**Complete Pattern:**
```tsx
<button className="
  transition-all duration-300
  hover:scale-105
  active:scale-95
">
  Click Me
</button>
```

### Loading States

#### Spinner

```tsx
<div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand" />
```

#### Pulse Indicator

```tsx
<span className="animate-pulse bg-brand/20 rounded-lg" />
```

#### Scanning Line

```tsx
<div className="absolute inset-0 overflow-hidden">
  <div className="absolute w-full h-[2px] bg-gradient-to-r from-transparent via-brand to-transparent animate-scan" />
</div>
```

### Focus States

Keyboard navigation and accessibility:

```tsx
<input className="
  border border-neutral-200
  focus:outline-none
  focus:border-brand/40
  focus:ring-2
  focus:ring-brand/20
  transition-all
" />

<button className="
  focus:outline-none
  focus:ring-2
  focus:ring-brand
  focus:ring-offset-2
">
```

### Disabled States

```tsx
<button
  disabled
  className="
    opacity-50
    cursor-not-allowed
    pointer-events-none
  "
>
  Disabled Button
</button>

<input
  disabled
  className="
    bg-neutral-100
    text-neutral-400
    cursor-not-allowed
  "
/>
```

---

## Accessibility

### Contrast Ratios

All color combinations meet WCAG AA standards minimum:

**AAA Compliance:**
- `neutral-900` on white background (contrast 16.7:1)
- White text on `neutral-900` (contrast 16.7:1)
- White text on `brand` (#007367) (contrast 4.8:1)

**AA Compliance (Large Text):**
- `neutral-500` on white background (contrast 4.6:1)
- `brand` on white for large text (contrast 4.5:1)

**Failing Combinations to Avoid:**
- `neutral-400` on white for body text (use for labels/metadata only)
- `brand` on white for small text (use for headings or increase weight)

### Interactive Elements

#### Minimum Touch Target

All interactive elements meet the 44x44px minimum:

```tsx
{/* Button meets minimum */}
<button className="px-8 py-4">  {/* Height: 56px, Width: flexible */}

{/* Icon button with padding */}
<button className="p-3">  {/* 48x48px minimum */}
  <svg className="w-6 h-6" />
</button>
```

#### Focus Indicators

Always provide visible focus states:

```tsx
<button className="focus:ring-2 focus:ring-brand focus:ring-offset-2">
```

#### Color + Icon

Never rely on color alone:

```tsx
{/* Good: Icon + Color */}
<div className="flex items-center gap-2 text-emerald-500">
  <CheckIcon className="w-4 h-4" />
  <span>Verified</span>
</div>

{/* Bad: Color only */}
<span className="text-emerald-500">Verified</span>
```

### Semantic HTML

Use proper HTML elements for better accessibility:

```tsx
{/* Navigation */}
<nav>
  <ul>
    <li><a href="#section">Link</a></li>
  </ul>
</nav>

{/* Headings hierarchy */}
<h1>Page Title</h1>
<h2>Section Title</h2>
<h3>Subsection Title</h3>

{/* Buttons vs Links */}
<button onClick={handleClick}>Action</button>  {/* For actions */}
<a href="/page">Navigate</a>                   {/* For navigation */}
```

### ARIA Labels

Provide labels for icon-only buttons and meaningful descriptions:

```tsx
<button aria-label="Close dialog">
  <XIcon className="w-5 h-5" />
</button>

<div role="status" aria-live="polite">
  Loading content...
</div>
```

### Keyboard Navigation

Ensure all interactive elements are keyboard accessible:

```tsx
{/* Custom interactive element */}
<div
  role="button"
  tabIndex={0}
  onClick={handleClick}
  onKeyDown={(e) => e.key === 'Enter' && handleClick()}
>
```

---

## Usage Examples

### Hero Section Pattern

```tsx
<section className="py-32 px-6 md:px-12">
  <div className="max-w-[1400px] mx-auto">
    <div className="text-center max-w-4xl mx-auto">
      {/* Eyebrow Label */}
      <div className="text-[10px] font-black uppercase tracking-[0.2em] text-neutral-400 mb-6">
        Introducing Publisher Lens
      </div>

      {/* Hero Headline */}
      <h1 className="text-5xl md:text-7xl font-heading font-bold tracking-tighter leading-[0.9] mb-8">
        Transform News Into{' '}
        <span className="font-serif italic text-brand">Your</span>{' '}
        Content
      </h1>

      {/* Supporting Text */}
      <p className="text-xl text-neutral-500 font-medium leading-relaxed mb-12">
        AI-powered platform that converts verified news into publish-ready
        content across video, audio, text, and graphics—all in your unique brand voice.
      </p>

      {/* CTA Group */}
      <div className="flex items-center justify-center gap-4">
        <Button variant="secondary" size="lg">
          Get Started
        </Button>
        <Button variant="outline" size="lg">
          Watch Demo
        </Button>
      </div>
    </div>
  </div>
</section>
```

### Feature Card Pattern

```tsx
<div className="bg-white/40 backdrop-blur-3xl rounded-[40px] border border-white/80 shadow-2xl shadow-black/5 p-12 transition-all duration-500 hover:scale-105 hover:border-brand/30 group">
  {/* Icon */}
  <div className="w-12 h-12 rounded-2xl bg-brand/10 flex items-center justify-center mb-6 group-hover:scale-110 transition-transform">
    <svg className="w-6 h-6 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
    </svg>
  </div>

  {/* Title */}
  <h3 className="text-2xl font-heading font-bold mb-4">
    AI-Powered Automation
  </h3>

  {/* Description */}
  <p className="text-neutral-500 leading-relaxed mb-6">
    Transform verified news articles into publish-ready content
    in minutes with advanced AI processing.
  </p>

  {/* Link */}
  <a href="#" className="text-brand font-bold text-sm inline-flex items-center gap-2 group-hover:gap-3 transition-all">
    Learn More
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
    </svg>
  </a>
</div>
```

### Stats Display Pattern

```tsx
<div className="grid grid-cols-2 md:grid-cols-4 gap-8">
  {[
    { value: '15min', label: 'Time to Publish' },
    { value: '90%', label: 'Brand Consistency' },
    { value: '10+', label: 'Content Formats' },
    { value: '24/7', label: 'AI Availability' }
  ].map((stat, index) => (
    <div key={index} className="text-center">
      <div className="text-4xl md:text-5xl font-heading font-bold text-neutral-900 mb-2">
        {stat.value}
      </div>
      <div className="text-sm text-neutral-500">
        {stat.label}
      </div>
    </div>
  ))}
</div>
```

### Form Pattern

```tsx
<form className="space-y-6">
  {/* Input Group */}
  <div>
    <label className="block text-xs font-bold uppercase tracking-wider text-neutral-400 mb-2">
      Email Address
    </label>
    <input
      type="email"
      placeholder="you@company.com"
      className="w-full bg-white/40 border border-white/60 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-brand/40 transition-colors"
    />
  </div>

  {/* Textarea */}
  <div>
    <label className="block text-xs font-bold uppercase tracking-wider text-neutral-400 mb-2">
      Message
    </label>
    <textarea
      placeholder="Tell us about your content needs..."
      rows={4}
      className="w-full bg-white/40 border border-white/60 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-brand/40 transition-colors resize-none"
    />
  </div>

  {/* Submit Button */}
  <Button variant="secondary" size="lg" className="w-full">
    Send Message
  </Button>
</form>
```

### Status Indicator Pattern

```tsx
<div className="flex items-center gap-3">
  {/* Live Pulse */}
  <span className="relative flex h-2 w-2">
    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
    <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500" />
  </span>

  {/* Status Text */}
  <span className="text-sm text-neutral-600">
    Live Newsroom Active
  </span>

  {/* Status Badge */}
  <span className="bg-brand text-white px-3 py-1 rounded-full text-[8px] font-black uppercase tracking-[0.25em]">
    Verified
  </span>
</div>
```

### Modal/Dialog Pattern

```tsx
<div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-6">
  <div className="bg-white rounded-[32px] shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-auto">
    {/* Header */}
    <div className="flex items-center justify-between p-8 border-b border-neutral-100">
      <h2 className="text-2xl font-heading font-bold">
        Dialog Title
      </h2>
      <button
        aria-label="Close dialog"
        className="w-8 h-8 rounded-full hover:bg-neutral-100 flex items-center justify-center transition-colors"
      >
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>

    {/* Body */}
    <div className="p-8">
      <p className="text-neutral-500 leading-relaxed">
        Dialog content goes here...
      </p>
    </div>

    {/* Footer */}
    <div className="flex items-center justify-end gap-3 p-8 border-t border-neutral-100">
      <Button variant="ghost" size="md">
        Cancel
      </Button>
      <Button variant="secondary" size="md">
        Confirm
      </Button>
    </div>
  </div>
</div>
```

### Toast Notification Pattern

```tsx
<div className="fixed bottom-6 right-6 z-50 animate-reveal">
  <div className="bg-white rounded-2xl shadow-xl border border-neutral-100 p-4 flex items-start gap-3 max-w-md">
    {/* Success Icon */}
    <div className="w-8 h-8 rounded-full bg-emerald-500/10 flex items-center justify-center flex-shrink-0">
      <svg className="w-5 h-5 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
      </svg>
    </div>

    {/* Content */}
    <div className="flex-1 pt-0.5">
      <div className="font-bold text-sm mb-1">
        Content Generated Successfully
      </div>
      <div className="text-xs text-neutral-500">
        Your article has been processed and is ready for review.
      </div>
    </div>

    {/* Close Button */}
    <button className="text-neutral-400 hover:text-neutral-600 transition-colors">
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
      </svg>
    </button>
  </div>
</div>
```

---

## File References

### Core Files

- **HTML Template**: `/index.html` - TailwindCSS CDN, custom CSS, font loading
- **Main App**: `/App.tsx` - Layout structure, navigation, hero patterns
- **Type Definitions**: `/types.ts` - TypeScript interfaces

### UI Components

- **Button**: `/components/ui/Button.tsx`
- **Logo**: `/components/ui/Logo.tsx`
- **Cursor**: `/components/ui/Cursor.tsx`

### Feature Components

- **Dashboard Preview**: `/components/DashboardPreview.tsx` - Glassmorphic cards
- **Workflow Section**: `/components/WorkflowSection.tsx` - 3D transforms, HUD design
- **Live Demo**: `/components/LiveDemo.tsx` - Window UI, editor patterns
- **Multi-Format**: `/components/MultiFormat.tsx` - Radial layouts
- **Pricing**: `/components/Pricing.tsx` - Dark section patterns
- **Integrations**: `/components/Integrations.tsx` - Grid cards
- **Footer**: `/components/Footer.tsx` - Dark theme
- **Trusted By**: `/components/TrustedBy.tsx` - Marquee animations

### Configuration

- **Vite Config**: `/vite.config.ts` - Build configuration
- **TypeScript Config**: `/tsconfig.json` - TypeScript settings

---

## Component Library Implementation

### Core UI Components (v1.1)

The design system now includes a comprehensive component library:

#### Button Component (`/components/ui/Button.tsx`)
- **Variants**: primary, secondary, outline, ghost
- **Sizes**: xs, sm, md, lg
- **Features**: Loading states, icon support (left/right), full width option
- **Teal Integration**: Focus rings and hover states use brand colors

#### Card Component (`/components/ui/Card.tsx`)
- **Variants**: glass, standard, interactive, dark, brand
- **Sizes**: sm, md, lg
- **Specialized Cards**: FeatureCard, StatCard, ContentCard
- **Composable Parts**: CardHeader, CardContent, CardFooter

#### Form Components (`/components/ui/Form.tsx`)
- **Input**: Glass and standard variants with icon support
- **Textarea**: Resizable with glass effects
- **Select**: Custom styled dropdown
- **Checkbox**: Glassmorphic styling
- **RadioGroup**: Standard and card variants
- **Toggle**: Switch component with smooth transitions

#### Status Components (`/components/ui/Status.tsx`)
- **Badge**: 6 variants with dot indicators
- **LiveIndicator**: Animated pulse with color options
- **StatusDot**: Online/offline states
- **ProgressRing**: Circular progress indicator
- **Spinner**: Loading animation
- **Skeleton**: Content loading placeholders
- **StatusMessage**: Alert/notification system

### Configuration Updates

#### Tailwind Config (`/tailwind.config.ts`)
- ✅ Teal brand colors (#007367)
- ✅ Complete neutral palette (50-950)
- ✅ Extended animations (premium-reveal, scan, shimmer)
- ✅ Brand-colored shadows and glows
- ✅ Custom spacing and container widths
- ✅ Letter spacing utilities for micro typography

#### Global Styles (`/app/globals.css`)
- ✅ Comprehensive glassmorphism utilities
- ✅ Teal CSS variables
- ✅ Performance optimizations (GPU acceleration)
- ✅ Accessibility support (reduced-motion)
- ✅ Custom scrollbar styling

## Version History

**v1.1** (2025-01-26)
- Migrated to Inter-only typography system
- Implemented complete component library
- Updated all colors to teal brand (#007367)
- Added comprehensive glassmorphism utilities
- Enhanced animation system
- Added accessibility features

**v1.0** (2025-01-22)
- Initial design system documentation
- Complete color, typography, and spacing specifications
- Component library patterns
- Visual effects and animation system
- Accessibility guidelines
- Usage examples

---

## Contributing

When adding new components or modifying the design system:

1. **Follow Established Patterns**: Reference existing components for consistency
2. **Document New Patterns**: Add new patterns to this guide when introduced
3. **Test Accessibility**: Verify WCAG AA compliance for all additions
4. **Maintain Performance**: Optimize animations and effects for 60fps
5. **Update Examples**: Add usage examples for new components

---

## Support

For questions about the design system or to propose changes:

1. Review this specification guide first
2. Check existing components for reference implementations
3. Consult project documentation in `/docs/`
4. Maintain brand consistency in all implementations

---

**Publisher Lens Design System v1.0**
Last Updated: January 22, 2025
Maintained by: A47 Newsroom Platform Team
