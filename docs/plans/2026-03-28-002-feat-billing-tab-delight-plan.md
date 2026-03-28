---
title: "feat: Add delight animations to billing tab purchase flow"
type: feat
status: completed
date: 2026-03-28
origin: docs/brainstorms/2026-03-28-billing-tab-delight-requirements.md
---

# Add Delight Animations to Billing Tab Purchase Flow

## Overview

Enchant the billing tab at three moments: before purchase (shimmer border on Most Popular card, alive credit hero), during purchase (button micro-interaction), and after purchase (split-flap balance counter, confetti burst, "Powered up!" message, Zap energy pulse). The goal is to make operators feel rewarded when buying credits, encouraging future top-ups.

## Problem Frame

The billing tab is the highest-traffic settings section. Currently, returning from Stripe produces a toast and a silent number change — no emotional payoff. The pricing grid doesn't visually encourage selection of the popular tier. Credits feel like a static number, not a dynamic resource. (see origin: docs/brainstorms/2026-03-28-billing-tab-delight-requirements.md)

## Requirements Trace

- R1. Shimmer border on Most Popular tier card — animated gradient along border, CSS-only
- R2. Credit balance hero enhancement — Zap icon + balance feel alive with subtle idle animation
- R3. Button micro-interaction — brief satisfying feedback before Stripe redirect
- R4. Split-flap balance counter — digits cascade from old → new value on successful purchase
- R5. Confetti/sparkle burst — brief particle effect radiating from balance on landing
- R6. "Powered up!" message — animated success text showing +{amount} credits
- R7. Zap icon energy pulse — brief glow/pulse when new balance lands
- R8. Respect prefers-reduced-motion — all animations disabled/simplified

## Scope Boundaries

- No changes to Stripe checkout flow or pricing tiers
- No changes to transaction history section
- No sound effects
- No persistent looping animations — everything settles to static
- No changes to business logic or API endpoints

## Context & Research

### Relevant Code and Patterns

- **`src/components/settings/BillingTab.tsx`** (247 lines) — target component. Balance stored as `useState(initialBalance)`, updated via `setBalance(data.balance)` after 3s delay on Stripe return.
- **`src/lib/animations.ts`** — shared Motion variants using `motion/react` imports. Ease curve: `[0.23, 1, 0.32, 1]`. Stagger intervals: 75-100ms. This file should be extended with new billing animation variants.
- **`.wizard-card-shimmer` in `globals.css`** (line 199) — existing shimmer pattern using `::after` pseudo-element gradient sweep. Reference for the pricing card shimmer, but needs adaptation from hover-triggered to continuous.
- **`animate-shimmer` in `tailwind.config.ts`** — existing `background-position` sweep keyframe (2s infinite linear). Could power the border shimmer.
- **`animate-pulse-soft`** — opacity 0.4-0.7 at 4s infinite. Reference for subtle idle animation on the Zap icon.
- **`motion` v12.34.1** — installed but unused in the codebase. This would be the first usage. Import from `motion/react` per `src/lib/animations.ts` convention.
- **`src/components/marketing/ParallaxWrapper.tsx`** — reduced-motion JS check pattern: `window.matchMedia('(prefers-reduced-motion: reduce)').matches`.
- **Global reduced-motion blanket** in `globals.css` (lines 178-185) — automatically disables CSS keyframe animations. JS-driven Motion animations need explicit opt-out.

### Institutional Learnings

- **CSS keyframes for continuous, Motion for one-time** — established convention. The shimmer border and idle Zap pulse should be CSS-only. The split-flap counter and confetti should use Motion or JS.
- **Do not combine AnimatePresence with createPortal** — exit animations silently fail (framer-motion #2692). Not relevant here since we're animating in-place, but worth noting.
- **Do not animate width** — causes layout reflow. Prefer transform/opacity per DESIGN.md section 14.
- **Stagger timing: 50-100ms** — established baseline, 80ms from 404 page pattern.
- **Null credits row possible** — new users may have no `credits` row. BillingTab already handles this (`initialBalance ?? 0`), but the counter animation should handle null → number gracefully (just show number, no animation).
- **DESIGN.md duration tokens** — Fast: 150ms (micro-interactions), Normal: 300ms (transitions), Slow: 500ms (entrance). Only these three allowed. The split-flap counter is a special celebration animation and may exceed 500ms total — this is acceptable as a one-time event, not a recurring UI transition.

## Key Technical Decisions

- **Split-flap approach: Per-digit Motion animation with staggered spring physics** — Rather than a true split-flap DOM effect (complex with upper/lower halves), use per-digit `<motion.span>` elements that animate vertically through numbers with a spring-physics feel and stagger. Simpler to implement, still reads as "departure board" due to the digit-by-digit cascade. The old value → new value transition only needs the final digits that changed, with unchanged leading digits staying static.
- **Confetti: `canvas-confetti` library (~3KB gzipped)** — Tiny, battle-tested, canvas-based (no DOM overhead), one-shot API. No React wrapper needed — just `import confetti from 'canvas-confetti'` and call it. Alternatives rejected: `react-confetti` (heavier, React-specific), custom CSS particles (limited control), `tsparticles` (overkill).
- **Shimmer border: CSS `@keyframes` on pseudo-element** — Extend the existing `animate-shimmer` keyframe pattern. A `::before` pseudo-element with a gradient overlay on the border area, continuously animated. CSS-only, zero JS overhead, auto-respects reduced-motion via global blanket.
- **New animation variants in `src/lib/animations.ts`** — Add `creditCounterDigit` and `creditCelebration` variants to the shared file, maintaining the established `[0.23, 1, 0.32, 1]` ease curve and `motion/react` import pattern.
- **Reduced motion: dual approach** — CSS animations (shimmer, idle pulse) handled by global blanket. JS animations (counter, confetti, button) check `window.matchMedia` and skip or simplify. Create a shared `useReducedMotion()` hook for reuse.

## Open Questions

### Resolved During Planning

- **Split-flap approach?** → Per-digit staggered animation using Motion's spring physics. Not a true mechanical split-flap (too complex for the value it adds).
- **Confetti library?** → `canvas-confetti` (~3KB). Tiny, no React wrapper needed, canvas-based.
- **Shimmer technique?** → CSS `@keyframes` on `::before` pseudo-element with gradient. Builds on existing `animate-shimmer` pattern.
- **Where to put animation variants?** → Extend `src/lib/animations.ts` for shared variants. Component-local for one-off effects.
- **Balance update timing for animation?** → The existing 3s delay after Stripe redirect provides a natural setup: show "Processing..." state during the delay, then trigger the counter animation when the new balance arrives.

### Deferred to Implementation

- **Exact confetti particle count and spread angle** — Tune visually during implementation. Start with ~50 particles, 70-degree spread, 0.6s duration.
- **Spring physics constants for digit animation** — Needs visual tuning. Start with `type: "spring", stiffness: 300, damping: 25` and iterate.
- **Whether unchanged leading digits need any visual treatment** — Could be fully static or have a very subtle "settle" animation. Decide during visual testing.

## High-Level Technical Design

> *This illustrates the intended approach and is directional guidance for review, not implementation specification. The implementing agent should treat it as context, not code to reproduce.*

```mermaid
stateDiagram-v2
    [*] --> Idle : Page load
    Idle --> StripeRedirect : Click "Buy Credits"
    StripeRedirect --> Processing : Return with ?success=true
    Processing --> Celebration : New balance fetched (3s)
    Celebration --> Idle : Animation complete (~2s)

    state Idle {
        [*] --> BalanceStatic
        [*] --> ShimmerBorder : Most Popular card
        [*] --> ZapIdle : Subtle pulse
    }

    state StripeRedirect {
        [*] --> ButtonPulse : Micro-interaction (150ms)
        ButtonPulse --> ExternalCheckout : Redirect
    }

    state Processing {
        [*] --> WaitingForBalance : "Processing..." overlay
    }

    state Celebration {
        [*] --> SplitFlap : Digits cascade old→new
        SplitFlap --> ConfettiBurst : On landing
        SplitFlap --> ZapPulse : Simultaneous
        SplitFlap --> PoweredUpText : Fade in below
    }
```

## Implementation Units

- [ ] **Unit 1: Add `canvas-confetti` dependency and `useReducedMotion` hook**

  **Goal:** Install the confetti library and create a reusable reduced-motion hook for JS-driven animations.

  **Requirements:** R5, R8

  **Dependencies:** None

  **Files:**
  - Modify: `package.json` (add `canvas-confetti` + `@types/canvas-confetti`)
  - Create: `src/hooks/useReducedMotion.ts`

  **Approach:**
  - Install `canvas-confetti` (~3KB gzipped, no React wrapper needed)
  - Create `useReducedMotion()` hook that returns a boolean, following the `ParallaxWrapper.tsx` pattern of checking `window.matchMedia('(prefers-reduced-motion: reduce)')`. Listen for changes via `addEventListener('change', ...)`.
  - This hook will be used by all JS-driven animation units.

  **Patterns to follow:**
  - `src/components/marketing/ParallaxWrapper.tsx` — reduced-motion check pattern
  - `src/lib/animations.ts` — shared animation utilities location

  **Test scenarios:**
  - Hook returns `true` when `prefers-reduced-motion: reduce` is set
  - Hook returns `false` by default
  - Hook updates when preference changes

  **Verification:**
  - `canvas-confetti` importable without type errors
  - `useReducedMotion` hook works in a client component

- [ ] **Unit 2: Shimmer border on Most Popular pricing card**

  **Goal:** Add a continuous animated shimmer gradient along the border of the Most Popular tier card, making it visually stand out and feel premium.

  **Requirements:** R1

  **Dependencies:** None (CSS-only, independent of Unit 1)

  **Files:**
  - Modify: `src/app/globals.css` (add shimmer border keyframe and utility class)
  - Modify: `src/components/settings/BillingTab.tsx` (apply shimmer class to popular tier)

  **Approach:**
  - Create a `.billing-shimmer-border` CSS class using a `::before` pseudo-element with a conical or linear gradient that rotates/sweeps along the card border. The card needs `position: relative` and `overflow: hidden` (already has `relative` from the badge positioning).
  - Use the existing `animate-shimmer` keyframe timing (2s infinite linear) as a starting point.
  - The gradient should use `hsl(var(--primary) / 0.3)` for the shimmer highlight against a transparent base.
  - Auto-disabled by the global `prefers-reduced-motion` blanket in globals.css.

  **Patterns to follow:**
  - `.wizard-card-shimmer` in `globals.css` — existing shimmer pseudo-element pattern
  - `animate-shimmer` keyframe in `tailwind.config.ts`

  **Test scenarios:**
  - Only the Most Popular card has the shimmer, not other tier cards
  - Shimmer is a subtle moving highlight, not a distracting flash
  - Shimmer is disabled when `prefers-reduced-motion: reduce` is set
  - Card content (text, badge, button) remains fully readable during shimmer

  **Verification:**
  - Visual: the popular tier card has a subtle continuous shimmer along its border
  - Other tier cards are unaffected
  - No layout shift from the shimmer pseudo-element

- [ ] **Unit 3: Credit balance hero idle animation**

  **Goal:** Make the credit balance hero feel alive with a subtle idle animation on the Zap icon, signaling this is a dynamic value.

  **Requirements:** R2

  **Dependencies:** None (CSS-only)

  **Files:**
  - Modify: `src/components/settings/BillingTab.tsx` (add idle animation classes to Zap container)
  - Possibly modify: `tailwind.config.ts` (if a new keyframe is needed beyond existing `animate-pulse-soft`)

  **Approach:**
  - Apply a soft glow pulse to the Zap icon container (`bg-primary/10` circle). Use the existing `animate-pulse-soft` (opacity 0.4-0.7, 4s) or a custom variation that pulses the `box-shadow` with primary color glow.
  - The balance number itself stays static during idle — it should feel stable, not jittery.
  - Auto-disabled by global reduced-motion blanket.

  **Patterns to follow:**
  - `animate-pulse-soft` in `tailwind.config.ts`
  - DESIGN.md section 14 motion rules

  **Test scenarios:**
  - Zap icon circle gently pulses/glows on idle
  - Balance number is NOT animated during idle
  - Animation is CSS-only (no JS overhead)
  - Disabled for reduced motion users

  **Verification:**
  - Visual: hero section feels alive but not distracting
  - Performance: no measurable impact (CSS animation only, GPU-composited)

- [ ] **Unit 4: Button micro-interaction on "Buy Credits" click**

  **Goal:** Add a brief satisfying micro-interaction when the "Buy Credits" button is clicked, before redirecting to Stripe.

  **Requirements:** R3

  **Dependencies:** Unit 1 (`useReducedMotion` hook)

  **Files:**
  - Modify: `src/components/settings/BillingTab.tsx` (wrap button or add motion props)

  **Approach:**
  - Use Motion's `whileTap` on the Buy Credits button: a quick scale-down (`scale: 0.95`) and brightness pulse, then the existing loading spinner takes over as Stripe redirect begins.
  - Duration: 150ms per DESIGN.md fast micro-interaction token.
  - If reduced motion is enabled, skip the scale animation — just show the loading spinner immediately.
  - Import `motion` from `motion/react` following the `src/lib/animations.ts` convention.

  **Patterns to follow:**
  - `src/lib/animations.ts` — Motion import pattern
  - DESIGN.md section 14 — 150ms for micro-interactions

  **Test scenarios:**
  - Button visually responds to click before redirect
  - Loading spinner still appears after the micro-interaction
  - Reduced motion: no scale animation, just spinner
  - No layout shift from the scale animation

  **Verification:**
  - Visual: clicking Buy Credits feels responsive and satisfying
  - The existing loading/redirect flow is not disrupted

- [ ] **Unit 5: Split-flap balance counter animation**

  **Goal:** When the new balance arrives after Stripe purchase, animate the number from old → new using a per-digit cascading animation that evokes an airport departure board.

  **Requirements:** R4

  **Dependencies:** Unit 1 (`useReducedMotion` hook)

  **Files:**
  - Create: `src/components/settings/AnimatedCreditCounter.tsx`
  - Modify: `src/components/settings/BillingTab.tsx` (replace static balance `<h3>` with counter component)
  - Modify: `src/lib/animations.ts` (add `creditCounterDigit` variant)

  **Approach:**
  - Create an `AnimatedCreditCounter` component that accepts `value: number` and `animate: boolean` props.
  - When `animate` is false (idle), render the number statically as a formatted string.
  - When `animate` transitions to true (new balance arrives), split the number into individual digits. For each digit that changed (comparing old → new), animate a vertical slide-through of numbers from old digit to new digit using `motion.span` with `translateY`. Stagger from right to left (ones → tens → hundreds) with 80ms stagger.
  - Use spring physics (`type: "spring"`) for a satisfying snap-into-place feel.
  - Unchanged leading digits remain static — only the changed portion cascades.
  - Add the shared variant `creditCounterDigit` to `src/lib/animations.ts`.
  - If reduced motion: skip the cascade, just display the new number immediately.
  - Handle edge case: null → number (first load) shows number without animation.

  **Patterns to follow:**
  - `src/lib/animations.ts` — variant structure, ease curve, stagger pattern
  - `src/components/marketing/AnimatedCounter.tsx` — conceptual reference (count from A to B), though implementation differs

  **Test scenarios:**
  - Balance goes from 100 → 250: ones, tens, hundreds cascade into place right-to-left
  - Balance goes from 950 → 1050: digit count changes (3 → 4 digits), leading "1" slides in
  - First load (null → 100): no animation, just display
  - Very large balance (10,000+): comma separators maintained during animation
  - Reduced motion: instant number change, no cascade
  - Animation completes within ~1.5s total

  **Verification:**
  - Visual: digits cascade like a departure board, snapping into place with spring physics
  - Numbers are always readable — no overlap or flicker during transition
  - Comma formatting preserved

- [ ] **Unit 6: Post-purchase celebration (confetti + Zap pulse + "Powered up!" message)**

  **Goal:** When the split-flap counter lands on the new value, fire a brief confetti burst, pulse the Zap icon with energy, and show a "Powered up!" success message.

  **Requirements:** R5, R6, R7

  **Dependencies:** Units 1 and 5 (confetti library, counter must trigger celebration callback)

  **Files:**
  - Modify: `src/components/settings/BillingTab.tsx` (orchestrate celebration sequence)
  - Modify: `src/components/settings/AnimatedCreditCounter.tsx` (add `onAnimationComplete` callback)

  **Approach:**
  - Add an `onAnimationComplete` callback to `AnimatedCreditCounter`. When the last digit finishes animating, fire the callback.
  - On callback:
    1. **Confetti burst**: Call `canvas-confetti` with origin at the balance element's position. ~50 particles, 70-degree spread, primary color (#FF3C51) + gold (#FFD600) particles, 0.6s duration. Use `confetti({ particleCount: 50, spread: 70, origin: { y: 0.3 }, colors: ['#FF3C51', '#FFD600', '#FFFFFF'] })`.
    2. **Zap pulse**: Toggle a CSS class on the Zap container that triggers a one-time glow pulse animation (scale 1→1.2→1, box-shadow glow, 500ms). Remove class after animation ends.
    3. **"Powered up!" text**: Fade in a `<motion.p>` below the balance showing "Powered up! +{amount} credits" in primary color. Fade out after 3 seconds.
  - Replace the current toast (`toast.success('Payment received!')`) with this celebration sequence.
  - If reduced motion: skip confetti and pulse animation. Just show the "Powered up!" text immediately (no fade animation).

  **Patterns to follow:**
  - `src/lib/animations.ts` — for the Powered Up text entrance animation
  - DESIGN.md section 14 — 500ms for entrance animations

  **Test scenarios:**
  - Confetti fires from the approximate location of the balance number
  - Confetti particles are brief (< 1 second) and don't interfere with interaction
  - "Powered up! +150 credits" text appears and auto-dismisses after 3s
  - Zap icon briefly glows and returns to idle state
  - Reduced motion: no confetti, no pulse, just text
  - Multiple rapid purchases don't stack confetti (guard against re-trigger)
  - Cancelled purchase: no celebration (only on `success=true`)

  **Verification:**
  - Visual: returning from Stripe feels celebratory — counter cascades, confetti pops, Zap pulses, message appears
  - All effects settle to idle within ~3 seconds
  - No console errors, no layout shift

## System-Wide Impact

- **Interaction graph:** BillingTab's Stripe redirect success handler is the only entry point. No other components trigger the celebration. The tab URL sync (`?tab=billing&success=true`) is unchanged.
- **Error propagation:** If confetti or animation fails, it should fail silently — the balance update is the critical path, celebrations are enhancement-only. Wrap celebration code in try/catch.
- **State lifecycle risks:** The 3s delay between Stripe return and balance fetch creates a natural "processing" window. The counter animation starts when `setBalance` fires — ensure the animation doesn't block or delay the state update.
- **API surface parity:** No API changes. The `/api/credits` endpoint and Stripe webhook are untouched.
- **Bundle size:** `canvas-confetti` adds ~3KB gzipped. `motion` is already installed (v12.34.1, ~15KB gzipped) but currently unused — this feature would add it to the client bundle for the first time. However, since BillingTab is behind dynamic settings routing, it's only loaded when the user visits settings.

## Risks & Dependencies

- **First Motion usage in codebase**: This establishes the pattern for all future Motion usage. The convention (import from `motion/react`, shared variants in `src/lib/animations.ts`, `useReducedMotion` hook) should be clean and reusable. If the pattern is awkward, it sets a bad precedent.
- **Bundle size from Motion first import**: Adding ~15KB gzipped to the settings page. Acceptable since it's behind dynamic routing, but worth noting. The rest of the codebase can tree-shake Motion until they need it.
- **Stripe redirect timing**: The 3s setTimeout before balance fetch is a race condition workaround (webhook may not have processed yet). If the fetch returns the old balance, the counter shouldn't animate to the same number. Guard: only trigger animation if `newBalance !== oldBalance`.
- **Canvas-confetti and SSR**: `canvas-confetti` accesses the DOM directly. Must only be called client-side. Import dynamically or guard with `typeof window !== 'undefined'`.

## Sources & References

- **Origin document:** [docs/brainstorms/2026-03-28-billing-tab-delight-requirements.md](docs/brainstorms/2026-03-28-billing-tab-delight-requirements.md)
- Related code: `src/components/settings/BillingTab.tsx`, `src/lib/animations.ts`, `src/app/globals.css`
- Animation reference: `src/components/marketing/AnimatedCounter.tsx`, `src/components/marketing/ParallaxWrapper.tsx`
- Design system: DESIGN.md section 14 (Motion)
- Library: `canvas-confetti` — https://github.com/catdad/canvas-confetti
