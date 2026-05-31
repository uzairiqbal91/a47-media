'use client'

/** Small inline SVG glyph representing an aspect ratio (or a sparkle for 'adaptive'). */
export function RatioIcon({ ratio, className }: { ratio: string; className?: string }) {
  const dims: Record<string, { w: number; h: number }> = {
    '16:9':     { w: 16, h: 9  },
    '4:3':      { w: 4,  h: 3  },
    '1:1':      { w: 1,  h: 1  },
    '3:4':      { w: 3,  h: 4  },
    '9:16':     { w: 9,  h: 16 },
    '21:9':     { w: 21, h: 9  },
    'adaptive': { w: 10, h: 10 },
  }
  const d = dims[ratio] ?? { w: 1, h: 1 }
  const maxDim = 16
  const scale = maxDim / Math.max(d.w, d.h)
  const w = Math.round(d.w * scale)
  const h = Math.round(d.h * scale)
  const x = Math.round((maxDim - w) / 2)
  const y = Math.round((maxDim - h) / 2)

  if (ratio === 'adaptive') {
    return (
      <svg className={className} viewBox="0 0 16 16" fill="none">
        <path d="M8 2l1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3z" stroke="currentColor" strokeWidth={1.2} strokeLinejoin="round" />
      </svg>
    )
  }

  return (
    <svg className={className} viewBox="0 0 16 16" fill="none">
      <rect x={x} y={y} width={w} height={h} rx={1} stroke="currentColor" strokeWidth={1.5} />
    </svg>
  )
}
