'use client'

/**
 * Creator New Direction · the auth pages' classes (A1–A6, look only: copy and behaviour are today's).
 * Each page takes its field, button and banner classes from here. `live` is today's markup, string for
 * string, so with the flag off every page renders exactly as before; `a47` is the new look (tokens:
 * border/control #8C9198 outlines, radius/control, type styles, action/primary buttons).
 */

import { buttonKindVariants } from '@/components/ui/button'
import { fieldKindVariants } from '@/components/ui/input'
import { useNewDirection } from '@/lib/dashboard/new-direction-context'

const live = {
  title: 'font-heading text-2xl font-bold tracking-tight text-foreground lg:text-3xl',
  subtitle: 'text-sm text-muted-foreground',
  body: 'mt-3 text-sm leading-relaxed text-muted-foreground',
  label: 'text-sm font-medium text-foreground',
  input: 'h-11 rounded-sm px-4 text-sm',
  inputWithToggle: 'h-11 rounded-sm px-4 pr-11 text-sm',
  inputWithToggleReset: 'h-11 rounded-lg px-4 pr-11 text-sm',
  toggle: 'absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground',
  google: 'mb-6 flex h-11 w-full items-center justify-center gap-2 rounded-sm border-border bg-card font-semibold text-foreground transition-all duration-200 hover:bg-muted/50',
  dividerLabel: 'bg-background px-4 text-muted-foreground',
  errorBox: 'mb-6 flex items-start gap-3 rounded-sm border border-destructive/20 bg-destructive/5 p-4',
  errorBoxReset: 'mb-6 flex items-start gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-4',
  errorText: 'text-sm text-destructive',
  submit: 'h-11 w-full rounded-sm bg-primary font-semibold text-primary-foreground transition-colors duration-150 hover:bg-primary/90 disabled:opacity-70',
  primaryCta: 'h-11 w-full rounded-sm font-semibold transition-colors duration-150 hover:bg-primary/90',
  outlineCta: 'h-11 w-full rounded-sm border-border font-semibold',
  link: 'font-semibold text-primary transition-colors hover:text-primary/80',
  smallLink: 'text-xs font-semibold text-primary transition-colors hover:text-primary/80',
  backLink: 'mb-8 inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground',
  footnote: 'mt-8 text-center text-sm text-muted-foreground',
}

// The A47 Text field (ui/input `kind="field"`); the auth pages pass it as className on <Input>.
const field = fieldKindVariants({ kind: 'field' })
const primary = `${buttonKindVariants({ kind: 'primary' })} w-full`

const a47: typeof live = {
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

/** The classes for this render, plus `nd` for the few things that aren't a class (focusable eye toggle). */
export function useAuthLook() {
  const nd = useNewDirection()
  return { nd, ...(nd ? a47 : live) }
}
