# A47 Media — Product & Brand Context

> The strategic/identity brief: who this is for, how it should feel, and how it should sound.
> The self-serve creator UI follows the approved mockups and [`docs/product/consumer-ui-redesign-spec.md`](docs/product/consumer-ui-redesign-spec.md). Marketing retains its dedicated editorial implementation.

## Register

A47 ships **two surfaces with distinct visual registers**:

- **Marketing** (`src/app/(marketing)/**`) — **brand register**: design *is* the product. Magazine pacing, big type, generous air, one signature motion per section.
- **Product** (`/dashboard`, `/mission-control`, `/w/[workspaceId]`, `/auth`) — **product register**: design *serves* the operator. The creator dashboard is a modern, image-led creative workbench with compact navigation, practical controls, rounded utility surfaces, and restrained orange brand accents. Mission Control and workspaces retain their existing information architecture until explicitly redesigned.

Identify the register from the surface in focus. Do not project the marketing magazine treatment onto creator tools.

## Product Purpose

A47 Media is the **agentic newsroom for digital publishers**. It runs a publisher's entire content operation on a team of six AI agents — monitoring sources, verifying facts, writing in the masthead's voice, producing every format (video, audio, text, graphics), and publishing everywhere. Source to verified, on-brand, multi-format story at **$0.20 each, with no editors in the loop**. An agency relationship with a software cost structure: the output of a 50-person newsroom at the headcount of two.

## Users

- **Product surface** — two tiers sharing one interface (split on `is_staff`). **Staff operators** run the agentic newsroom: monitoring news, managing client workspaces through Mission Control, and shipping multi-format content through the compliance gate. **Creator-tier users** reach for the self-serve AI studio tools (video, images, avatars, story, reels) for ad-hoc work. Both are power users who need efficiency, speed, and control; the interface should make them feel **in command of a sophisticated newsroom**, not babysitting a tool.
- **Marketing surface** — publishers, editors-in-chief, and investors evaluating A47. They buy from operators they can see and customers they can name. They read like editors, not like SaaS buyers.

## Brand Personality

**A serious media company with a purpose-built creative product.** Marketing can retain magazine polish; the creator surface should feel immediate, visual, capable, and calm. Use the orange brand accent to orient and activate, not to decorate every surface.

## Aesthetic Direction

- **Visual tone**: Marketing remains magazine-grade. The creator product is clean, bright, image-led, compact, and tactile, with soft neutral surfaces, thin separators, clear hierarchy, and a warm orange accent.
- **References**: Bloomberg Businessweek, Wired, The Information, *Stripe Press*, an annual report from a serious publication. Confident editorial typography, real numbers, real logos, real stories.
- **Anti-references**: Generic SaaS dashboards (cookie-cutter blue, drop shadows, glassmorphism, gradient-mesh heroes, the big-number hero-metric template); coral/navy startup confetti; stock photography and "AI brain" clichés; enterprise-legacy density (tiny grey text, tab soup).
- **Theme**: Light mode only. Dark-mode tokens exist in CSS but are not actively used.
- **North star**: the live marketing site at `a47media.com` (`src/app/(marketing)/page.tsx`) is the visual benchmark for the entire app.

## Design Principles

1. **The right register for the job** — Marketing can feel editorial; creator tools should make creation, browsing, and reuse fast and obvious.

2. **Service over software** — Every visual communicates what A47 does for the publisher, not how the software works. Say "we run / we ship / we produce," never "the platform enables."

3. **Restraint over reach** — Use the accent for active destinations and primary actions. Keep motion purposeful and avoid decorative visual noise.

4. **Systematic, not ad-hoc** — Use product-scoped semantic tokens and shared primitives. The creator shell, studios, library, and settings must feel like one application.

5. **Specifics and proof** — A real number, a real logo, a real story beats a stock photo every time. Numbers always carry their unit ("$0.20 a story," "50,000+ stories," "40 min"). Show the operators and name the customers.

6. **Motion with purpose** — Animate to communicate: entrance reveals, hover feedback, state transitions. Editorial pace, no bounce. Hover deepens a border or darkens a fill — it does not lift and shadow. Respect `prefers-reduced-motion`.

## Voice

Two-beat declarative headlines (*"Verified before it's written."*) remain appropriate for marketing. Product copy is brief, direct, and action-led. Use sentence case, calm confidence, and publisher language; avoid hype words and decorative punctuation.

## Technical Stack

- **Framework**: Next.js 16 (App Router) + React 19 + TypeScript
- **Component library**: shadcn/ui (new-york variant) + Radix primitives (product); editorial component library in `src/components/marketing/editorial/` (marketing)
- **Styling**: Tailwind CSS with CSS-variable tokens, class merging via `cn()` from `@/lib/utils`
- **Icons**: Lucide React (product); agent identity marks + monochrome platform logos (marketing)
- **Fonts**: Inter for creator product UI. Fraunces remains available to marketing and to isolated mockup-approved display moments; it is no longer the default product heading face.
- **Motion**: CSS transitions + tailwindcss-animate (product) + GSAP & Framer Motion (marketing)
- **Charts**: custom and scoped to the surface that owns them.
- **Toast**: Sonner (`position="bottom-right" richColors closeButton`)

## Creator UI Source of Truth

For the creator dashboard, the approved mockups in `ui-redesign-mockups/` and [`docs/product/consumer-ui-redesign-spec.md`](docs/product/consumer-ui-redesign-spec.md) are authoritative. Production data truth, accessibility, and existing behavioral contracts still take precedence over generated-image artifacts.
