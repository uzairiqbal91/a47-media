import { cn } from '@/lib/utils'

interface A47LogoProps {
  variant?: 'icon' | 'full'
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

const sizes = {
  sm: 'text-lg',
  md: 'text-xl',
  lg: 'text-2xl',
}

export function A47Logo({ variant = 'icon', size = 'md', className }: A47LogoProps) {
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <span
        className={cn(
          sizes[size],
          'font-sans font-black leading-none tracking-[-0.08em] text-primary'
        )}
      >
        A47
      </span>
      {variant === 'full' && (
        <span className="whitespace-nowrap text-sm font-semibold text-current">
          Media
        </span>
      )}
    </div>
  )
}
