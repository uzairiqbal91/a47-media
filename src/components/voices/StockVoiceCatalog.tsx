'use client'

import { useEffect, useState } from 'react'
import { AlertCircle, Loader2, Mic2 } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { StockVoice } from '@/types/database'

interface StockVoicesResponse {
  voices: StockVoice[]
}

interface StockVoiceCatalogProps {
  provider?: string
  title?: string
  description?: string
}

export function StockVoiceCatalog({
  provider,
  title = 'Stock Voice Catalog',
  description = 'Preview all available stock voices used in audio generation.',
}: StockVoiceCatalogProps) {
  const [voices, setVoices] = useState<StockVoice[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadVoices = async () => {
    setLoading(true)
    setError(null)
    try {
      const url = provider
        ? `/api/voices/stock?provider=${encodeURIComponent(provider)}`
        : '/api/voices/stock'
      const res = await fetch(url)
      const data = await res.json() as StockVoicesResponse | { error?: string }

      if (!res.ok) {
        throw new Error(('error' in data && data.error) || 'Failed to load stock voices')
      }

      setVoices(Array.isArray((data as StockVoicesResponse).voices) ? (data as StockVoicesResponse).voices : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load stock voices')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadVoices()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider])

  return (
    <section className="space-y-4">
      <div>
        <h3 className="text-lg font-display font-semibold text-foreground">{title}</h3>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>

      {loading && (
        <div className="flex items-center justify-center h-40 rounded-lg border bg-card">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
        </div>
      )}

      {!loading && error && (
        <Card className="border-destructive/20 bg-destructive/5">
          <CardContent className="p-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-destructive flex-shrink-0 mt-0.5" />
              <div className="space-y-2">
                <p className="text-sm font-medium text-foreground">{error}</p>
                <Button size="sm" variant="outline" onClick={loadVoices}>Try Again</Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {!loading && !error && voices.length === 0 && (
        <Card className="border-dashed">
          <CardContent className="p-8 flex flex-col items-center text-center">
            <Mic2 className="w-10 h-10 text-muted-foreground/50 mb-3" />
            <p className="text-sm font-medium text-foreground mb-1">No voices available</p>
            <p className="text-xs text-muted-foreground">
              {provider
                ? `No ${provider} voice samples have been seeded yet.`
                : 'Run the voice sample generation script to seed catalog previews.'}
            </p>
          </CardContent>
        </Card>
      )}

      {!loading && !error && voices.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {voices.map((voice) => (
            <Card key={voice.voice_id} className="border border-border bg-card">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-base font-semibold text-foreground">{voice.voice_label}</h4>
                    <p className="text-xs text-muted-foreground">{voice.description}</p>
                  </div>
                  <div className="flex gap-1.5">
                    <Badge variant="secondary" className="capitalize">{voice.gender}</Badge>
                    {!provider && (
                      <Badge variant="outline" className="text-[10px]">{voice.provider}</Badge>
                    )}
                  </div>
                </div>

                <audio controls preload="none" className="w-full">
                  <source src={voice.public_url} type="audio/wav" />
                  Your browser does not support audio playback.
                </audio>

                <div className="text-xs text-muted-foreground space-y-1">
                  <p><span className="font-medium text-foreground">Voice ID:</span> {voice.voice_id}</p>
                  <p><span className="font-medium text-foreground">Model:</span> {voice.model}</p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </section>
  )
}
