import { cn } from '@/lib/utils'

type Props = {
  children: React.ReactNode
  className?: string
}

// Small-caps muted label used above sections (§7.1.1 "We have worked with").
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
