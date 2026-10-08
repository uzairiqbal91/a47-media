import type { ReactNode } from 'react'
import { isCreatorNewDirectionEnabled } from '@/lib/dashboard/creator-new-direction'

/**
 * One theme for every Power Studio screen (landing, canvas, Extend).
 * Same wrapper as Video / Image / Audio Studio: with New Direction on, the whole route reads the A47
 * tokens (rust actions, port colours, radii), not only the stage. Without it, the Live look stays.
 */
export default function PowerStudioLayout({ children }: { children: ReactNode }) {
  const newDirection = isCreatorNewDirectionEnabled()
  return (
    <div
      data-power-studio-theme={newDirection ? 'a47' : 'live'}
      className={newDirection ? 'theme-creator theme-a47 flex h-full min-h-0 flex-col' : 'flex h-full min-h-0 flex-col'}
    >
      {children}
    </div>
  )
}
