import type { ReactNode } from 'react'
import { isCreatorNewDirectionEnabled } from '@/lib/dashboard/creator-new-direction'
import { NewDirectionProvider } from '@/lib/dashboard/new-direction-context'

/** Adds no markup: it only tells the (client) auth pages whether the A47 look is on. */
export default function AuthRouteLayout({ children }: { children: ReactNode }) {
  return <NewDirectionProvider value={isCreatorNewDirectionEnabled()}>{children}</NewDirectionProvider>
}
