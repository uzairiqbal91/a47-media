'use client'

/**
 * Creator New Direction · the auth pages' classes (A1–A6, look only: copy and behaviour are today's).
 * Each page takes its field, button and banner classes from here (tokens: border/control #8C9198
 * outlines, radius/control, type styles, action/primary buttons).
 */

import { buttonKindVariants } from '@/components/ui/button'
import { fieldKindVariants } from '@/components/ui/input'

// The A47 Text field (ui/input `kind="field"`); the auth pages pass it as className on <Input>.
const field = fieldKindVariants({ kind: 'field' })
const primary = `${buttonKindVariants({ kind: 'primary' })} w-full`

const a47 = {
  title: 'type-heading-lg text-foreground',
  subtitle: 'type-body-md text-muted-foreground',
  body: 'type-body-md mt-3 text-muted-foreground',
  label: 'type-label-md text-foreground',
  input: field,
  inputWithToggle: `${field} pr-12`,
  inputWithToggleReset: `${field} pr-12`,
  toggle: 'absolute right-1 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-control text-muted-foreground hover-fine:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  google: 'a47-press type-label-md mb-6 flex h-11 w-full items-center justify-center gap-2 rounded-control border border-input bg-card text-foreground hover:bg-card hover-fine:bg-muted focus-visible:ring-ring',
  dividerLabel: 'bg-card px-4 text-muted-foreground',
  errorBox: 'mb-6 flex items-start gap-3 rounded-control border border-destructive/30 bg-destructive/5 p-3',
  errorBoxReset: 'mb-6 flex items-start gap-3 rounded-control border border-destructive/30 bg-destructive/5 p-3',
  errorText: 'type-body-sm text-destructive',
  submit: primary,
  primaryCta: primary,
  outlineCta: `${buttonKindVariants({ kind: 'secondary' })} w-full`,
  link: 'type-label-md text-primary underline-offset-4 hover:underline',
  smallLink: 'type-label-sm text-primary underline-offset-4 hover:underline',
  backLink: 'type-label-md mb-8 inline-flex items-center gap-1.5 text-muted-foreground hover-fine:text-foreground',
  footnote: 'type-body-sm mt-8 text-center text-muted-foreground',
}

/** The auth pages' classes. */
export function useAuthLook() {
  return a47
}
