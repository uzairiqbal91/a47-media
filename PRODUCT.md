# A47 Media — Product & Brand Context

> The strategic/identity brief: who this is for, how it should feel, how it should sound.
> For exact values (colors, type scales, component classes, tokens), see **DESIGN.md** — the single source of truth. When code conflicts with DESIGN.md, DESIGN.md wins.

## Register

A47 ships **two surfaces that share one visual system** (the Editorial system — see DESIGN.md):

- **Marketing** (`src/app/(marketing)/**`) — **brand register**: design *is* the product. Magazine pacing, big type, generous air, one signature motion per section.
- **Product** (`/dashboard`, `/mission-control`, `/w/[workspaceId]`, `/auth`) — **product register**: design *serves* the operator. Denser and faster, but the same cream/ink/rust palette, the same Fraunces + Inter, the same flat hairline surfaces.

Identify the register from the surface in focus. Both render the editorial palette; only density and posture change.

## Product Purpose

A47 Media is the **agentic newsroom for digital publishers**. It runs a publisher's entire content operation on a team of six AI agents — monitoring sources, verifying facts, writing in the masthead's voice, producing every format (video, audio, text, graphics), and publishing everywhere. Source to verified, on-brand, multi-format story at **$0.20 each, with no editors in the loop**. An agency relationship with a software cost structure: the output of a 50-person newsroom at the headcount of two.

> **Current product boundary (August 20, 2026):** Story Studio, Reels/Paper Explainer, and AI Avatars are retired and unsupported. Legacy routes and code may remain during removal, but these capabilities are not part of the product, must not be marketed or onboarded, and receive no feature support. Supported self-serve media tools are AI Videos, AI Images, and AI Voice.

## Users

- **Product surface** — two tiers sharing one interface (split on `is_staff`). **Staff operators** run the agentic newsroom: monitoring news, managing client workspaces through Mission Control, and shipping multi-format content through the compliance gate. **Creator-tier users** reach for the supported self-serve AI studio tools (video, images, and voice) for ad-hoc work. Both are power users who need efficiency, speed, and control; the interface should make them feel **in command of a sophisticated newsroom**, not babysitting a tool.
- **Marketing surface** — publishers, editors-in-chief, and investors evaluating A47. They buy from operators they can see and customers they can name. They read like editors, not like SaaS buyers.

## Brand Personality

**A publication that happens to ship a product** — never a product that happens to have a marketing site. Editorial restraint over SaaS hype, magazine polish over startup color confetti, calm confidence over performative noise. Mature, exact, and quietly self-assured. The rust accent is the one place the brand raises its voice, so it raises it rarely.

## Aesthetic Direction

- **Visual tone**: Magazine-grade and flat. Warm cream surfaces, near-black ink, hairline rules, a single rust accent. Generous whitespace on marketing; purposeful density on the product where data demands it. Motion is slow, deliberate, and informational — it communicates state, never decorates.
- **References**: Bloomberg Businessweek, Wired, The Information, *Stripe Press*, an annual report from a serious publication. Confident editorial typography, real numbers, real logos, real stories.
- **Anti-references**: Generic SaaS dashboards (cookie-cutter blue, drop shadows, glassmorphism, gradient-mesh heroes, the big-number hero-metric template); coral/navy startup confetti; stock photography and "AI brain" clichés; enterprise-legacy density (tiny grey text, tab soup).
- **Theme**: Light mode only. Dark-mode tokens exist in CSS but are not actively used.
- **North star**: the live marketing site at `a47media.com` (`src/app/(marketing)/page.tsx`) is the visual benchmark for the entire app.

## Design Principles

1. **Editorial over SaaS** — Marketing: would this appear in a magazine? Product: does this make the operator faster and more in control *without* breaking the magazine feel? No decorative flourishes, no glassmorphism, no gradients, no shadows.

2. **Service over software** — Every visual communicates what A47 does for the publisher, not how the software works. Say "we run / we ship / we produce," never "the platform enables."

3. **Restraint over reach** — One accent (rust) per composition, one animation per section, one CTA per viewport. Rust earns its saturation by being rare: if two things on a screen are rust, one is wrong. Empty space is a feature.

4. **Systematic, not ad-hoc** — Use semantic tokens (`bg-primary`, `text-muted-foreground`) and editorial tokens (`bg-editorial-rust`), never raw Tailwind colors. One type scale, one spacing grid, flat hairline surfaces everywhere. Consistency compounds into trust.

5. **Specifics and proof** — A real number, a real logo, a real story beats a stock photo every time. Numbers always carry their unit ("$0.20 a story," "50,000+ stories," "40 min"). Show the operators and name the customers.

6. **Motion with purpose** — Animate to communicate: entrance reveals, hover feedback, state transitions. Editorial pace, no bounce. Hover deepens a border or darkens a fill — it does not lift and shadow. Respect `prefers-reduced-motion`.

## Voice

Two-beat declarative headlines (*"Verified before it's written."*). Sentence case everywhere except eyebrows. Publisher language (masthead, byline, file, ship, desk), not marketer language (enterprise, brand, content team). Calm confidence, never hype words (revolutionary, powerful, AI-driven, seamless). No emojis. No exclamation marks in headlines. No em-dash `--` — use a real `—`. Full voice rules and the off-voice/on-voice table live in DESIGN.md §11.

## Technical Stack

- **Framework**: Next.js 16 (App Router) + React 19 + TypeScript
- **Component library**: shadcn/ui (new-york variant) + Radix primitives (product); editorial component library in `src/components/marketing/editorial/` (marketing)
- **Styling**: Tailwind CSS with CSS-variable tokens, class merging via `cn()` from `@/lib/utils`
- **Icons**: Lucide React (product); agent identity marks + monochrome platform logos (marketing)
- **Fonts**: Fraunces (`font-display` / `font-editorial-serif`) for headlines, Inter (`font-sans` / `font-editorial-sans`) for body/UI; kicker is Inter 600 uppercase. Saira/Montserrat retired from the UI (carousel `@font-face` faces preserved for render parity only)
- **Motion**: CSS transitions + tailwindcss-animate (product) + GSAP & Framer Motion (marketing)
- **Charts**: custom; editorial data-viz palette (rust/ink/teal) defined in DESIGN.md
- **Toast**: Sonner (`position="bottom-right" richColors closeButton`)

## Design System Source of Truth

All visual specifications live in **DESIGN.md** at project root. When code conflicts with DESIGN.md, DESIGN.md wins.
