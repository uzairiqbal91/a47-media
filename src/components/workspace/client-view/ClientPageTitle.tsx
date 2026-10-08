import type { ReactNode } from 'react'

/** Page title for the client view: Fraunces, no subtitle (Fish, 5 Oct). */
export function ClientPageTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <h1 className="type-heading-sm lg:type-heading-md text-foreground" tabIndex={-1}>
        {children}
      </h1>
      {actions ? <div className="flex flex-wrap items-center gap-3">{actions}</div> : null}
    </div>
  )
}
