import type { ReactNode } from 'react'

/**
 * One theme for every Power Studio screen (landing, canvas, Extend).
 * Same wrapper as Video / Image / Audio Studio: the whole route reads the A47 tokens (rust actions,
 * port colours, radii), not only the stage. `theme-a47` itself sits on <html> (root layout).
 */
export default function PowerStudioLayout({ children }: { children: ReactNode }) {
  return (
    <div data-power-studio-theme="a47" className="theme-creator flex h-full min-h-0 flex-col">
      {children}
    </div>
  )
}
