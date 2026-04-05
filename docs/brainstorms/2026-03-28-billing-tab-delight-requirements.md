---
date: 2026-03-28
topic: billing-tab-delight
---

# Billing Tab Delight & Purchase Encouragement

## Problem Frame

The billing tab is the most-visited settings section, but the purchase experience is flat — operators click "Buy Credits," go through Stripe, return to a toast notification and a silent number change. There's no emotional payoff that reinforces the value of the purchase or encourages future top-ups. The goal is to make the billing experience feel magical and rewarding at every stage.

## Requirements

- R1. **Before purchase — shimmer border on Most Popular tier**: An animated gradient that travels along the border of the highlighted pricing card, drawing the eye without being distracting. CSS-only, lightweight.
- R2. **Before purchase — credit balance hero enhancement**: The Zap icon and balance number should feel alive — subtle idle animation that signals this is a dynamic, important number. Not flashy, just present.
- R3. **During purchase — button micro-interaction**: When the "Buy Credits" button is clicked, a brief satisfying micro-interaction before the Stripe redirect (e.g., the button briefly pulses or the Zap icon energizes).
- R4. **After purchase — split-flap balance counter**: When returning from Stripe, the balance number animates from old → new using a split-flap / departure board style animation where digits cascade and tick into place. This is the centerpiece moment.
- R5. **After purchase — sparkle/confetti burst**: A brief particle/confetti burst radiates from the balance number when the split-flap lands on the new value. Celebratory but brief (1-2 seconds).
- R6. **After purchase — "Powered up!" message**: A fun success message appears below the balance (e.g., "Powered up! +{amount} credits") that fades in and then out after a few seconds, replacing the current plain toast.
- R7. **After purchase — Zap icon energy pulse**: The Zap icon in the hero briefly pulses with energy/glow when the new balance lands.
- R8. **Respect prefers-reduced-motion**: All animations should be disabled or simplified for users with reduced motion preference.

## Success Criteria

- The post-purchase return from Stripe feels celebratory and rewarding, not silent
- The Most Popular tier visually stands out from other tiers without being gaudy
- The credit balance hero feels like a living dashboard element, not static text
- All animations are smooth at 60fps and do not cause layout shift
- No external animation library dependencies beyond what's already in the project (Framer Motion is available)

## Scope Boundaries

- No changes to the Stripe checkout flow itself
- No changes to the pricing tiers, amounts, or business logic
- No changes to the transaction history section
- No sound effects
- No persistent animations that loop forever — everything should settle into a static state

## Key Decisions

- **Intensity level: Celebratory & fun** — split-flap + confetti + "Powered up!" message. Not over-the-top (no slot machine random digits), not too subtle (more than just a glow).
- **Most Popular tier: Shimmer border** — animated gradient along the border, CSS-only. No background pulse.
- **Framework**: Use Framer Motion (already available in the project) for the split-flap and particle effects. CSS animations for the shimmer border and idle effects.

## Outstanding Questions

### Deferred to Planning
- [Affects R4][Technical] Best approach for the split-flap digit animation — individual digit components with staggered animation, or a single counter component? Framer Motion's `animate` with spring physics may be simpler than a true split-flap DOM approach.
- [Affects R5][Needs research] Confetti/particle implementation — use canvas-confetti library (tiny, popular), Framer Motion particles, or custom CSS particles? Need to evaluate bundle size impact.
- [Affects R1][Technical] Shimmer border technique — `background: linear-gradient` with `background-position` animation on a pseudo-element, or `@property` animated gradient? Browser support considerations.

## Next Steps

→ `/ce:plan` for structured implementation planning
