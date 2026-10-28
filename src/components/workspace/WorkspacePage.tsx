'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * The page frame Fish signed for the client view (5 Oct): one column up to 1280 px, the same left
 * edge and top gap on every page. ENG-1722: the staff tabs use it too, so switching tabs no longer
 * moves the title.
 */
export const WORKSPACE_PAGE_FRAME = 'mx-auto w-full max-w-[1280px] px-4 py-5 lg:px-16 lg:py-12'

const FramedContext = createContext(false)

/**
 * Wraps a page in the frame once. Inside another `WorkspacePage` (the client view's shell frames
 * every route) it adds nothing, so a screen both sides share, like Brand Setup, is never padded twice.
 */
export function WorkspacePage({ children, className }: { children: ReactNode; className?: string }) {
  const framed = useContext(FramedContext)
  if (framed) return className ? <div className={className}>{children}</div> : <>{children}</>
  return (
    <FramedContext.Provider value>
      <div className={cn(WORKSPACE_PAGE_FRAME, className)}>{children}</div>
    </FramedContext.Provider>
  )
}

/**
 * Page title: Fraunces, actions on the right. The client view shows no description (Fish, 5 Oct);
 * staff tabs may add one line under the title.
 */
export function WorkspacePageTitle({
  children,
  description,
  actions,
}: {
  children: ReactNode
  description?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="type-heading-sm lg:type-heading-md text-foreground" tabIndex={-1}>
          {children}
        </h1>
        {description ? <p className="mt-1 type-body-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-3">{actions}</div> : null}
    </div>
  )
}
