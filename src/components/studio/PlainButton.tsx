'use client'

import * as React from 'react'
import { Button, type ButtonProps } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { ui } from './theme'

/**
 * A clickable that is not drawn as a button: a model card, a thumbnail, a row, an inline link
 * (ENG-1663). It is `ui/button` with no kind and no shadcn variant, so it keeps the focus ring and
 * the disabled state and takes every colour and size from its own classes.
 */
export const PlainButton = React.forwardRef<HTMLButtonElement, Omit<ButtonProps, 'kind' | 'variant' | 'size'>>(
  ({ className, type = 'button', ...props }, ref) => (
    <Button ref={ref} type={type} variant={null} size={null} className={cn(ui.bare, className)} {...props} />
  ),
)
PlainButton.displayName = 'PlainButton'
