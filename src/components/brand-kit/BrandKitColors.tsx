'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { BrandColors } from '@/types/brand-kit'
import { DEFAULT_BRAND_COLORS } from '@/types/brand-kit'
import { Loader2, CheckCircle2, AlertCircle } from 'lucide-react'

interface BrandKitColorsProps {
  colors: BrandColors
  onColorsChange: (colors: BrandColors) => void
}

export function BrandKitColors({ colors, onColorsChange }: BrandKitColorsProps) {
  const [isSaving, setIsSaving] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const handleColorChange = (key: keyof BrandColors, value: string) => {
    onColorsChange({ ...colors, [key]: value })
  }

  const handleSave = async () => {
    setIsSaving(true)
    setMessage(null)

    try {
      const response = await fetch('/api/brand-kit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ colors }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to save colors')
      }

      setMessage({ type: 'success', text: 'Colors saved successfully!' })
    } catch (error: any) {
      setMessage({ type: 'error', text: error.message || 'Failed to save colors' })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="rounded-lg border bg-card overflow-hidden">
      <div className="p-6 space-y-6">
        <div>
          <h3 className="text-lg font-display font-bold text-foreground mb-1">Brand Colors</h3>
          <p className="text-muted-foreground text-sm">
            Define your brand color palette. These colors will be referenced when generating visual content.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {(['primary', 'secondary', 'accent', 'background', 'text'] as const).map((colorKey) => (
            <div key={colorKey} className="space-y-2">
              <label className="block text-sm font-semibold text-foreground capitalize">
                {colorKey}
              </label>
              <div className="flex gap-3">
                <input
                  type="color"
                  value={colors[colorKey]}
                  onChange={(e) => handleColorChange(colorKey, e.target.value)}
                  className="w-12 h-12 rounded-lg border cursor-pointer"
                />
                <input
                  type="text"
                  value={colors[colorKey]}
                  onChange={(e) => handleColorChange(colorKey, e.target.value)}
                  placeholder="#000000"
                  className="flex-1 px-4 py-3 border rounded-xl focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent font-mono text-sm"
                />
              </div>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={() => onColorsChange(DEFAULT_BRAND_COLORS)}
          className="text-sm text-muted-foreground hover:text-primary transition-colors"
        >
          Reset to defaults
        </button>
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
          {isSaving ? 'Saving...' : 'Save Colors'}
        </Button>
      </div>
    </div>
  )
}
