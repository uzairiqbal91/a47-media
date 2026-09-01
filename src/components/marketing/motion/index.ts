// Marketing motion library (the design tokens and component contract, brief §5).
// Runtime split: pinnedFlow (scrub-driven) uses GSAP + ScrollTrigger; everything
// else uses the already-installed Framer Motion. All utilities honor
// prefers-reduced-motion via the shared src/hooks/useReducedMotion hook.

export { CountUp, type CountUpProps } from './countUp'
export { FadeUpOnScroll, type FadeUpOnScrollProps } from './fadeUpOnScroll'
export { DrawOnScroll, type DrawOnScrollProps } from './drawOnScroll'
export { Parallax, type ParallaxProps } from './parallax'
export { Marquee, type MarqueeProps } from './marquee'
export { PinnedFlow, type PinnedFlowProps } from './pinnedFlow'

// Pure helpers (testable without React/Framer).
export { formatCount, type FormatCountOptions } from './formatCount'
export { hasPlayed, markPlayed, resetPlayed } from './sessionOnce'
