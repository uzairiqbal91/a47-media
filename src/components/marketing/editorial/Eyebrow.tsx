import { cn } from '@/lib/utils'

type Props = {
  children: React.ReactNode
  className?: string
}

export function Eyebrow({ children, className }: Props) {
  return (
    <p
      className={cn(
        'font-editorial-sans text-xs font-medium uppercase tracking-[0.2em] text-editorial-muted',
        className,
      )}
    >
      {children}
    </p>
  )
}
