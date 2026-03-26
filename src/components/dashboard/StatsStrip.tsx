'use client'

interface StatsStripProps {
  monthlyCount: number
  totalCount: number
  lensAligned?: number | null
}

export function StatsStrip({ monthlyCount, totalCount, lensAligned }: StatsStripProps) {
  return (
    <div className="glass-card rounded-xl px-6 py-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-2 text-sm">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-brand">{monthlyCount}</span>
          <span className="text-muted-foreground">pieces this month</span>
        </div>

        <div className="hidden sm:block w-px h-4 bg-border" />

        <div className="flex items-center gap-2">
          <span className="font-semibold text-foreground">{totalCount}</span>
          <span className="text-muted-foreground">total pieces</span>
        </div>

        {lensAligned !== null && lensAligned !== undefined && (
          <>
            <div className="hidden sm:block w-px h-4 bg-border" />
            <div className="flex items-center gap-2">
              <span className="font-semibold text-brand">{lensAligned}%</span>
              <span className="text-muted-foreground">lens aligned</span>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
