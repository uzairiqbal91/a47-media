'use client'

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Storyboard summary card: angle / framework / format / type + optional rationale. */
export function SummarySection({ angleName, frameworkName, formatName, formatType, frameworkRationale }: {
  angleName: string
  frameworkName: string
  formatName: string
  formatType: string
  frameworkRationale?: string
}) {
  return (
    <div className="space-y-4">
      <div className="bg-primary/5 rounded-xl p-5 border border-primary/20">
        <div className="grid grid-cols-2 gap-4 text-sm">
          <div>
            <p className="text-xs font-semibold text-primary mb-1 font-sans">Angle</p>
            <p className="font-bold text-foreground font-display">{angleName}</p>
          </div>
          <div>
            <p className="text-xs font-semibold text-primary mb-1 font-sans">Framework</p>
            <p className="font-bold text-foreground font-display">{frameworkName}</p>
          </div>
          <div>
            <p className="text-xs font-semibold text-primary mb-1 font-sans">Format</p>
            <p className="font-bold text-foreground font-display">{formatName}</p>
          </div>
          <div>
            <p className="text-xs font-semibold text-primary mb-1 font-sans">Type</p>
            <p className="font-bold text-foreground uppercase font-display">{formatType}</p>
          </div>
        </div>
      </div>
      {frameworkRationale && (
        <div className="bg-editorial-callout rounded-xl p-4 border border-border">
          <p className="text-xs font-semibold text-editorial-teal mb-1 font-sans">Why this framework:</p>
          <p className="text-sm text-foreground leading-relaxed font-sans">{frameworkRationale}</p>
        </div>
      )}
    </div>
  )
}

/** Simple bullet list. */
export function ListSection({ items }: { items: string[] }) {
  return (
    <ul className="space-y-2">
      {items.map((item, i) => (
        <li key={i} className="flex items-start gap-2 text-sm text-foreground font-sans">
          <span className="text-primary mt-1">•</span>
          <span>{item}</span>
        </li>
      ))}
    </ul>
  )
}

/** Graphic visual-hierarchy summary (entry / focal / flow). */
export function VisualHierarchySection({ hierarchy }: { hierarchy: any }) {
  return (
    <div className="bg-muted rounded-xl p-5 border border-border">
      <div className="grid grid-cols-1 gap-3 text-sm">
        <div>
          <span className="font-semibold text-muted-foreground">Entry Point: </span>
          <span className="text-foreground">{hierarchy.entry_point}</span>
        </div>
        <div>
          <span className="font-semibold text-muted-foreground">Focal Point: </span>
          <span className="text-foreground">{hierarchy.primary_focal_point}</span>
        </div>
        <div>
          <span className="font-semibold text-muted-foreground">Flow: </span>
          <span className="text-foreground">{hierarchy.flow_direction}</span>
        </div>
      </div>
    </div>
  )
}

/** Graphic design specs (palette / typography / icon style / consistency). */
export function DesignSpecsSection({ specs }: { specs: any }) {
  return (
    <div className="bg-teal-50 rounded-xl p-5 border border-teal-200 space-y-3 text-sm">
      <div>
        <span className="font-semibold text-teal-700">Colors: </span>
        <div className="flex items-center gap-2 mt-1">
          {specs.color_palette?.map((color: string, i: number) => (
            <div key={i} className="flex items-center gap-1">
              <div className="w-6 h-6 rounded border" style={{ backgroundColor: color }} />
              <span className="text-xs text-teal-900">{color}</span>
            </div>
          ))}
        </div>
      </div>
      <div>
        <span className="font-semibold text-teal-700">Typography: </span>
        <span className="text-teal-900">{specs.typography}</span>
      </div>
      <div>
        <span className="font-semibold text-teal-700">Icon Style: </span>
        <span className="text-teal-900">{specs.icon_style}</span>
      </div>
      {specs.consistency_notes && (
        <div>
          <span className="font-semibold text-teal-700">Consistency: </span>
          <span className="text-teal-900">{specs.consistency_notes}</span>
        </div>
      )}
    </div>
  )
}

/** Supplementary lists (retention hooks, b-roll, sound design, segues, SEO notes). */
export function SupplementarySection({ variant, items }: { variant: string; items: any[] }) {
  const config: Record<string, { bg: string; border: string; text: string; icon: string }> = {
    'retention-hooks': { bg: 'bg-green-50', border: 'border-green-200', text: 'text-green-800', icon: '🎯' },
    'b-roll': { bg: 'bg-muted', border: 'border-border', text: 'text-muted-foreground', icon: '🎬' },
    'sound-design': { bg: 'bg-muted', border: 'border-border', text: 'text-muted-foreground', icon: '🔊' },
    'segues': { bg: 'bg-blue-50', border: 'border-blue-200', text: 'text-blue-800', icon: '🔄' },
    'seo-notes': { bg: 'bg-green-50', border: 'border-green-200', text: 'text-green-800', icon: '📈' },
  }
  const c = config[variant] || config['retention-hooks']

  if (variant === 'sound-design') {
    return (
      <div className={`${c.bg} rounded-xl p-5 border ${c.border}`}>
        <div className="space-y-2">
          {items.map((design: any, i: number) => (
            <div key={i} className="text-sm">
              <span className="font-mono text-xs text-muted-foreground">{design.timing}</span>
              <span className="mx-2 text-muted-foreground">→</span>
              <span className="text-foreground">{design.element}</span>
            </div>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className={`${c.bg} rounded-xl p-5 border ${c.border}`}>
      <ul className="space-y-1.5 text-sm">
        {items.map((item: any, i: number) => (
          <li key={i} className={`${c.text} flex items-start gap-2`}>
            <span className="mt-0.5">{c.icon}</span>
            <span>{typeof item === 'string' ? item : item.element || JSON.stringify(item)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
