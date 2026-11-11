'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * ENG-1959 — the prompt on an Ad review video's "How it was made": the one sent to the video model,
 * with a toggle to the plan's prompt before enhance, and a copy button for whichever is showing.
 */
export function MadePrompt({ sent, plan }: { sent: string | null; plan: string | null }) {
  const [showPlan, setShowPlan] = useState(false)
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  const text = showPlan ? plan : sent
  const label = showPlan ? 'Plan prompt, before enhance' : 'Prompt sent to the video model'

  async function copy() {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-foreground">{label}</h3>
        <div className="flex flex-wrap gap-2">
          {plan && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 sm:min-h-9"
              aria-pressed={showPlan}
              onClick={() => {
                setShowPlan((v) => !v)
                setCopied(false)
              }}
            >
              {showPlan ? 'Show prompt sent' : 'Show plan prompt'}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 sm:min-h-9"
            disabled={!text}
            onClick={copy}
            aria-label={`Copy ${showPlan ? 'plan prompt' : 'prompt sent'}`}
          >
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
      </div>
      {text ? (
        <pre
          className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-sm border bg-muted p-3 text-xs text-foreground"
          data-testid="made-prompt"
        >
          {text}
        </pre>
      ) : (
        <p className="text-sm text-muted-foreground">Not recorded.</p>
      )}
      <p className="sr-only" aria-live="polite">
        {copied ? 'Copied to the clipboard.' : ''}
      </p>
    </div>
  )
}
