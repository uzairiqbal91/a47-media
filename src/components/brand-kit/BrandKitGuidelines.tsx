'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { MAX_GUIDELINES_LENGTH } from '@/types/brand-kit'
import { Loader2, CheckCircle2, AlertCircle } from 'lucide-react'

interface BrandKitGuidelinesProps {
  guidelines: string
  onGuidelinesChange: (guidelines: string) => void
}

const MIN_TEXTAREA_HEIGHT_PX = 200 // ~12 rows

export function BrandKitGuidelines({ guidelines, onGuidelinesChange }: BrandKitGuidelinesProps) {
  const [isSaving, setIsSaving] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const rafRef = useRef<number | null>(null)

  // RAF-debounced to coalesce rapid keystrokes into one layout pass per frame.
  const autoResize = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      const el = textareaRef.current
      if (!el) return
      el.style.height = 'auto'
      el.style.height = `${Math.max(MIN_TEXTAREA_HEIGHT_PX, el.scrollHeight)}px`
    })
  }, [])

  useEffect(() => {
    autoResize()
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [guidelines, autoResize])

  const handleSave = async () => {
    setIsSaving(true)
    setMessage(null)

    try {
      const response = await fetch('/api/brand-kit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guidelines }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to save guidelines')
      }

      setMessage({ type: 'success', text: 'Guidelines saved successfully!' })
    } catch (error: any) {
      setMessage({ type: 'error', text: error.message || 'Failed to save guidelines' })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="rounded-lg border bg-card overflow-hidden">
      <div className="p-6 space-y-6">
        <div>
          <h3 className="text-lg font-display font-bold text-foreground mb-1">Brand Guidelines</h3>
          <p className="text-muted-foreground text-sm">
            Add your brand guidelines here. This is optional — if left empty, it will be ignored during content generation.
          </p>
        </div>

        <div>
          <textarea
            ref={textareaRef}
            value={guidelines}
            onChange={(e) => onGuidelinesChange(e.target.value)}
            maxLength={MAX_GUIDELINES_LENGTH}
            placeholder="Enter your brand guidelines here. Include information about:

- Logo usage and placement rules
- Typography preferences (fonts, sizes)
- Visual style (photography style, illustration style)
- Do's and don'ts for brand representation
- Any specific design requirements"
            className="w-full px-4 py-3 border rounded-xl focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent resize-vertical"
            style={{ minHeight: MIN_TEXTAREA_HEIGHT_PX }}
          />
          {guidelines.length > 0 && (
            <p className="text-sm text-muted-foreground mt-2">
              {guidelines.length.toLocaleString()} / {MAX_GUIDELINES_LENGTH.toLocaleString()} characters
            </p>
          )}
        </div>
      </div>

      {/* Footer with save */}
      <div className="px-6 py-4 bg-muted/50 border-t flex items-center justify-between">
        <div className="flex-1">
          {message && (
            <div className={cn(
              'flex items-center gap-2 text-sm font-medium',
              message.type === 'success' ? 'text-green-700' : 'text-destructive'
            )}>
              {message.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <AlertCircle className="w-4 h-4" />
              )}
              {message.text}
            </div>
          )}
        </div>
        <Button onClick={handleSave} disabled={isSaving} size="sm">
          {isSaving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
          {isSaving ? 'Saving...' : 'Save Guidelines'}
        </Button>
      </div>
    </div>
  )
}
