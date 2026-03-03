'use client'

import { useState, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Search, Link2 } from 'lucide-react'
import { detectInputType } from '@/lib/search/detect-input-type'

interface ResearchInputPanelProps {
  onSubmit: (input: string) => void
}

const MAX_INPUT_LENGTH = 500

export function ResearchInputPanel({ onSubmit }: ResearchInputPanelProps) {
  const [input, setInput] = useState('')

  const trimmed = input.trim()
  const detected = trimmed.length >= 4 ? detectInputType(trimmed) : null
  const isUrl = detected?.type === 'url'
  const canSubmit = trimmed.length >= 3

  const handleSubmit = useCallback(() => {
    if (!canSubmit) return
    onSubmit(trimmed)
  }, [canSubmit, trimmed, onSubmit])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSubmit()
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h3 className="text-lg font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif] mb-1">
          What do you want to create about?
        </h3>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Type a topic, paste a URL, or describe what you want to write about.
        </p>
      </div>

      {/* Textarea */}
      <div className="relative">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value.slice(0, MAX_INPUT_LENGTH))}
          onKeyDown={handleKeyDown}
          placeholder='e.g. "Dubai restaurant trends 2026" or paste a news article URL'
          className="w-full h-32 px-4 py-3 rounded-lg border bg-background text-foreground placeholder:text-muted-foreground text-sm font-['Montserrat',sans-serif] resize-none focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
          autoFocus
        />

        {/* Input type indicator */}
        {trimmed.length >= 4 && (
          <div className="absolute bottom-3 left-3">
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium ${
              isUrl
                ? 'bg-blue-500/10 text-blue-600'
                : 'bg-primary/10 text-primary'
            }`}>
              {isUrl ? (
                <>
                  <Link2 className="w-3 h-3" />
                  URL detected
                </>
              ) : (
                <>
                  <Search className="w-3 h-3" />
                  Topic research
                </>
              )}
            </span>
          </div>
        )}
      </div>

      {/* Character count */}
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
          {trimmed.length}/{MAX_INPUT_LENGTH} characters
        </span>
      </div>

      {/* Submit button */}
      <Button
        variant="default"
        onClick={handleSubmit}
        disabled={!canSubmit}
        className="w-full"
        size="lg"
      >
        <Search className="w-4 h-4 mr-2" />
        Research
      </Button>
    </div>
  )
}
