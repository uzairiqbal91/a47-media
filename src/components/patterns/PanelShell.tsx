import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

/**
 * patterns/PanelShell (design system C3, 22 Oct): the one create-panel frame. The white panel on the
 * left of every studio (Figma template 28:2: 432 wide, surface/panel, padding 24, gap 24, scrolls on
 * its own). StudioShell renders it; the feature panels (UGC ad, Product hero, Upscale, Layers) render
 * inside it. Extracted from shell/studio-shell.tsx in ENG-1714, classes unchanged.
 */
export interface PanelShellProps {
  /** The accessible name, e.g. "Image creation controls". */
  label: string
  /** Phone / tablet: the panel stacks over the stage and caps at 70vh. */
  responsive?: boolean
  className?: string
  children: ReactNode
}

export function panelShellClassName({ responsive = false, className }: { responsive?: boolean; className?: string }) {
  return cn(
    'flex shrink-0 flex-col gap-6 overflow-y-auto bg-card p-6',
    responsive ? 'max-h-[70vh] w-full lg:h-full lg:max-h-none lg:w-[432px]' : 'w-[432px]',
    className,
  )
}

export function PanelShell({ label, responsive = false, className, children }: PanelShellProps) {
  return (
    <section aria-label={label} className={panelShellClassName({ responsive, className })}>
      {children}
    </section>
  )
}
