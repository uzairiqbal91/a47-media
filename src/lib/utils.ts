import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

/**
 * The A47 type styles from `globals.css` (`.type-*`). Each sets family, weight, size, line-height and
 * tracking at once, so one of them replaces any earlier `text-sm` / `font-medium` / `leading-*` /
 * `tracking-*` the way a later `text-sm` would. Keep in step with the `.type-*` block in globals.css.
 */
const TYPE_STYLES = [
  'display-lg',
  'heading-lg',
  'heading-md',
  'heading-sm',
  'title-lg',
  'title-md',
  'body-lg',
  'body-md',
  'body-sm',
  'body-xs',
  'label-md',
  'label-sm',
  'nav-md',
  'caption',
  'eyebrow',
  'tab',
  'micro',
] as const

/**
 * `cn` merges Tailwind classes so the last one wins (tailwind-merge). Out of the box tailwind-merge
 * only knows Tailwind's own names, so the project's custom ones slipped through as unrelated classes
 * and the shadcn base kept winning by source order: `cn('rounded-sm', 'rounded-control')` left both,
 * and A47 fields and buttons rendered 4px corners (ENG-1604 finding, 23 Oct). This config teaches it:
 *
 *   - `rounded-card` / `rounded-control` / `rounded-pill` (tailwind.config.ts › borderRadius)
 *   - `type-*` (globals.css), which conflicts with font-size, weight, leading, tracking and family
 */
const twMerge = extendTailwindMerge<'type-style'>({
  extend: {
    theme: {
      borderRadius: ['card', 'control', 'pill'],
    },
    classGroups: {
      'type-style': [{ type: [...TYPE_STYLES] }],
    },
    conflictingClassGroups: {
      'type-style': ['font-size', 'font-weight', 'leading', 'tracking', 'font-family'],
      'font-size': ['type-style'],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Re-export existing utilities so @/lib/utils imports keep working
export { createLogger, logger } from './utils/logger'
