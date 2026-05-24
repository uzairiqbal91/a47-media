import { cn } from '@/lib/utils'

interface A47LogoProps {
  variant?: 'icon' | 'full'
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

const sizes = {
  sm: { box: 'w-8 h-8', text: 'text-xs', label: 'text-sm' },
  md: { box: 'w-10 h-10', text: 'text-sm', label: 'text-base' },
  lg: { box: 'w-12 h-12', text: 'text-base', label: 'text-lg' },
}

export function A47Logo({ variant = 'icon', size = 'md', className }: A47LogoProps) {
  const s = sizes[size]

  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <div
        className={cn(
          s.box,
          'rounded-sm bg-primary flex items-center justify-center flex-shrink-0'
        )}
      >
        <span className={cn(s.text, 'font-display font-bold text-white leading-none')}>
          A47
        </span>
      </div>
      {variant === 'full' && (
        <span className={cn(s.label, 'font-display font-semibold text-current whitespace-nowrap')}>
          A47 Media
        </span>
      )}
    </div>
  )
}
