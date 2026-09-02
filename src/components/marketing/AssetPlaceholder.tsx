import { cn } from '@/lib/utils'

export interface AssetPlaceholderProps {
  /** What asset belongs here. Shown as the label; mirror it in the punch-list. */
  label: string
  /** Optional second line — dimensions, source, or a note. */
  hint?: string
  /** Tailwind aspect-ratio class for the slot (e.g. 'aspect-video', 'aspect-square'). */
  aspectClassName?: string
  className?: string
}

/**
 * Tasteful on-brand stand-in for a not-yet-supplied asset (the design tokens and component contract editorial
 * tokens — flat, hairline, restrained). Renders at the slot's dimensions and is
 * clearly labeled, so a missing asset never shows a broken image. Tracked in
 * the adjacent marketing asset implementation.
 */
export function AssetPlaceholder({
  label,
  hint,
  aspectClassName = 'aspect-video',
  className,
}: AssetPlaceholderProps) {
  return (
    <div
      role="img"
      aria-label={`Placeholder, ${label}`}
      data-asset-placeholder
      className={cn(
        'flex flex-col items-center justify-center gap-3 rounded-sm border border-dashed border-editorial-rule bg-editorial-callout px-6 py-8 text-center text-editorial-muted',
        aspectClassName,
        className
      )}
    >
      <span aria-hidden="true" className="block h-px w-8 bg-editorial-rule" />
      <span className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.2em]">
        {label}
      </span>
      {hint ? (
        <span className="font-editorial-sans text-[13px] leading-snug text-editorial-muted/80">
          {hint}
        </span>
      ) : null}
    </div>
  )
}
