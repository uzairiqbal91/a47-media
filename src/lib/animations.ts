import type { Transition, Variants } from 'motion/react'

export const accordionTransition: Transition = {
  duration: 0.4,
  ease: [0.23, 1, 0.32, 1],
}

export const panelSwap: Transition = {
  duration: 0.35,
  ease: [0.23, 1, 0.32, 1],
}

/** Stagger cascade for tag chips within a section card */
export const tagStaggerContainer: Variants = {
  hidden: {},
  visible: {
    transition: { staggerChildren: 0.075 },
  },
}

export const tagStaggerChip: Variants = {
  hidden: { opacity: 0, scale: 0.8, x: -8 },
  visible: {
    opacity: 1,
    scale: 1,
    x: 0,
    transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] },
  },
}

/** Stagger for section cards appearing on the right panel */
export const sectionCardStagger: Variants = {
  hidden: {},
  visible: {
    transition: { staggerChildren: 0.1 },
  },
}

export const sectionCardItem: Variants = {
  hidden: { opacity: 0, y: 12 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.3, ease: [0.23, 1, 0.32, 1] },
  },
}

/** Stagger cascade for card summary fields (audience → tone → topics → summary) */
export const cardFieldStagger: Variants = {
  hidden: {},
  visible: {
    transition: { staggerChildren: 0.15 },
  },
}

export const cardFieldItem: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.25, ease: [0.23, 1, 0.32, 1] },
  },
}

/** Carousel slide animation for CardSlider */
export const carouselSlide: Variants = {
  enter: (direction: number) => ({ x: direction > 0 ? 300 : -300, opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit: (direction: number) => ({ x: direction < 0 ? 300 : -300, opacity: 0 }),
}
