import type { ReactNode } from 'react'

interface CreatorPageHeaderProps {
  title: string
  description?: string
  action?: ReactNode
  children?: ReactNode
}

export function CreatorPageHeader({
  title,
  description,
  action,
  children,
}: CreatorPageHeaderProps) {
  return (
    <header className="mb-6">
      <div className="flex min-h-11 items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground lg:text-[2rem]">
            {title}
          </h1>
          {description && (
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
              {description}
            </p>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {children && <div className="mt-4">{children}</div>}
    </header>
  )
}
