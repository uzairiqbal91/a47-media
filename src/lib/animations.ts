import type { Transition } from 'motion/react'

export const accordionTransition: Transition = {
  duration: 0.4,
  ease: [0.23, 1, 0.32, 1],
}

export const panelSwap: Transition = {
  duration: 0.35,
  ease: [0.23, 1, 0.32, 1],
}
