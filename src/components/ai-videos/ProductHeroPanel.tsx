'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  applyProductHeroEdits,
  PRODUCT_HERO_MOVES,
  type ProductHeroMove,
  type ProductHeroPlan,
  type ProductHeroRatio,
} from '@/lib/ai/product-hero-brief'
import { cn } from '@/lib/utils'

const MOVE_LABELS: Record<ProductHeroMove, string> = {
  'slow push-in': 'Push-in',
  'slow orbit': 'Orbit',
  'locked macro': 'Locked',
}

/** Paste a product link. Shows one shot plan before any video spend. */
export function ProductHeroPanel() {
  const [url, setUrl] = useState('')
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [plan, setPlan] = useState<ProductHeroPlan | null>(null)

  async function readPage() {
    const trimmed = url.trim()
    if (!/^https?:\/\//i.test(trimmed)) {
      setError('Paste one product URL.')
      setPlan(null)
      return
    }
    setReading(true)
    setError(null)
    try {
      const response = await fetch('/api/ai-videos/product-hero-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed }),
      })
      const body = await response.json().catch(() => ({})) as ProductHeroPlan & { error?: string }
      if (!response.ok) {
        setPlan(null)
        setError(body.error || 'This page could not be opened.')
        return
      }
      setPlan(body)
    } catch {
      setPlan(null)
      setError('This page could not be opened.')
    } finally {
      setReading(false)
    }
  }

  function edit(next: Parameters<typeof applyProductHeroEdits>[1]) {
    setPlan((current) => (current ? applyProductHeroEdits(current, next) : current))
  }

  return (
    <section id="product-hero" aria-label="Product link" className="scroll-mt-24 space-y-3 border-b border-border px-4 py-4">
      <div>
        <h3 className="text-sm font-medium text-foreground">Product link</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">One product page. The shot plan is free.</p>
      </div>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void readPage()
        }}
      >
        <input
          aria-label="Product URL"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://"
          inputMode="url"
          className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <Button type="submit" size="sm" disabled={reading} aria-label="Read" aria-busy={reading} className="h-9 shrink-0">
          {reading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Read'}
        </Button>
      </form>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {plan && (
        <div className="space-y-3" aria-label="Shot plan">
          <p className="text-xs font-medium text-foreground">{plan.productName}</p>
          <label className="block text-xs text-muted-foreground">
            Surface
            <input
              aria-label="Surface"
              value={plan.surface}
              onChange={(event) => edit({ surface: event.target.value })}
              className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 text-sm text-foreground"
            />
          </label>
          <label className="block text-xs text-muted-foreground">
            Light
            <input
              aria-label="Light"
              value={plan.light}
              onChange={(event) => edit({ light: event.target.value })}
              className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 text-sm text-foreground"
            />
          </label>
          <div>
            <p className="text-xs text-muted-foreground">Camera move</p>
            <div className="mt-1 flex gap-1" role="group" aria-label="Camera move">
              {PRODUCT_HERO_MOVES.map((move) => (
                <button
                  key={move}
                  type="button"
                  aria-pressed={plan.cameraMove === move}
                  onClick={() => edit({ cameraMove: move })}
                  className={cn(
                    'rounded-md px-2 py-1 text-xs font-medium',
                    plan.cameraMove === move ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {MOVE_LABELS[move]}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div role="group" aria-label="Shape">
              {(['9:16', '1:1'] as ProductHeroRatio[]).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  aria-pressed={plan.ratio === ratio}
                  onClick={() => edit({ ratio })}
                  className={cn(
                    'rounded-md px-2 py-1 text-xs font-medium',
                    plan.ratio === ratio ? 'bg-primary/10 text-primary' : 'text-muted-foreground',
                  )}
                >
                  {ratio === '9:16' ? 'Vertical' : 'Square'}
                </button>
              ))}
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={plan.hand}
              aria-label="Hand"
              onClick={() => edit({ hand: !plan.hand })}
              className={cn('text-xs font-medium', plan.hand ? 'text-primary' : 'text-muted-foreground')}
            >
              {plan.hand ? 'Hand places it' : 'No hand'}
            </button>
          </div>
          <p className="text-xs text-muted-foreground">Nothing has been charged.</p>
        </div>
      )}
    </section>
  )
}
