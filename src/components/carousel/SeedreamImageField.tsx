'use client'

import { useState, useCallback } from 'react'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Sparkles, Loader2, RefreshCw, Image as ImageIcon } from 'lucide-react'

interface GeneratedImage {
  url: string
  prompt: string
}

interface SeedreamImageFieldProps {
  currentImageUrl: string | null
  onImageSelect: (url: string) => void
}

export function SeedreamImageField({ currentImageUrl, onImageSelect }: SeedreamImageFieldProps) {
  const [prompt, setPrompt] = useState('')
  const [isGenerating, setIsGenerating] = useState(false)
  const [history, setHistory] = useState<GeneratedImage[]>([])
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [remaining, setRemaining] = useState<number | null>(null)

  const handleGenerate = useCallback(async () => {
    if (!prompt.trim() || isGenerating) return

    setIsGenerating(true)
    setError(null)

    try {
      const res = await fetch('/api/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: prompt.trim() }),
      })

      const data = await res.json()

      if (!res.ok) {
        setError(data.error || 'Image generation failed')
        return
      }

      const newImage: GeneratedImage = { url: data.image_url, prompt: prompt.trim() }
      setHistory(prev => [newImage, ...prev].slice(0, 4))
      setSelectedIndex(0)
      setRemaining(data.remaining)
      onImageSelect(data.image_url)
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setIsGenerating(false)
    }
  }, [prompt, isGenerating, onImageSelect])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      handleGenerate()
    }
  }

  const handleSelectHistory = (index: number) => {
    setSelectedIndex(index)
    onImageSelect(history[index].url)
  }

  return (
    <div className="space-y-3">
      <label className="text-sm font-medium text-foreground flex items-center gap-1.5">
        <ImageIcon className="w-4 h-4" />
        Slide Image
      </label>

      <Tabs defaultValue={currentImageUrl ? 'current' : 'generate'} className="w-full">
        <TabsList className="w-full">
          <TabsTrigger value="current" className="flex-1 text-xs">
            Current Image
          </TabsTrigger>
          <TabsTrigger value="generate" className="flex-1 text-xs">
            <Sparkles className="w-3 h-3 mr-1" />
            Generate with AI
          </TabsTrigger>
        </TabsList>

        <TabsContent value="current">
          {currentImageUrl ? (
            <div className="rounded-lg overflow-hidden border bg-muted">
              <img
                src={currentImageUrl}
                alt="Current slide image"
                className="w-full h-auto max-h-48 object-contain"
              />
            </div>
          ) : (
            <div className="rounded-lg border border-dashed bg-muted/50 p-6 text-center">
              <p className="text-sm text-muted-foreground">No image assigned to this slide</p>
            </div>
          )}
        </TabsContent>

        <TabsContent value="generate" className="space-y-3">
          {/* Prompt input */}
          <div>
            <textarea
              value={prompt}
              onChange={e => setPrompt(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Describe the image you want (e.g., 'A professional office setting with warm lighting')"
              className="w-full px-3 py-2 text-sm rounded-lg border bg-background resize-none focus:outline-none focus:ring-2 focus:ring-primary/50"
              rows={3}
              disabled={isGenerating}
            />
            <p className="text-xs text-muted-foreground mt-1">
              {navigator.platform?.includes('Mac') ? 'Cmd' : 'Ctrl'}+Enter to generate
            </p>
          </div>

          {/* Generate button */}
          <button
            onClick={handleGenerate}
            disabled={isGenerating || !prompt.trim()}
            className="w-full px-4 py-2 bg-primary text-white rounded-lg text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Generating...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Generate Image
              </>
            )}
          </button>

          {/* Error message */}
          {error && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2">
              <p className="text-sm text-red-700">{error}</p>
            </div>
          )}

          {/* Rate limit counter */}
          {remaining !== null && (
            <p className={`text-xs ${remaining <= 5 ? 'text-amber-600 font-medium' : 'text-muted-foreground'}`}>
              {remaining} generation{remaining !== 1 ? 's' : ''} remaining today
            </p>
          )}

          {/* Gallery strip */}
          {history.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">Recent generations</p>
              <div className="flex gap-2">
                {history.map((img, i) => (
                  <button
                    key={`${img.url}-${i}`}
                    onClick={() => handleSelectHistory(i)}
                    className={`flex-shrink-0 w-16 h-16 rounded-lg overflow-hidden border-2 transition-all ${
                      i === selectedIndex
                        ? 'border-primary shadow-md ring-2 ring-primary/20'
                        : 'border-transparent hover:border-foreground/20'
                    }`}
                    title={img.prompt}
                  >
                    <img src={img.url} alt={`Generated ${i + 1}`} className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Loading placeholder for first generation */}
          {isGenerating && history.length === 0 && (
            <div className="rounded-lg border border-dashed bg-muted/50 p-8 flex flex-col items-center gap-2">
              <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
              <p className="text-sm text-muted-foreground">Generating your image...</p>
              <p className="text-xs text-muted-foreground">This typically takes 5-10 seconds</p>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
