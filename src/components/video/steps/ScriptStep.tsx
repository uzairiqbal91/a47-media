'use client'

import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { Loader2, RefreshCw, Copy, Check, AlertCircle } from 'lucide-react'
import { useState } from 'react'
import type { VideoWizardData } from '@/types/video'

interface ScriptStepProps {
  wizardData: VideoWizardData
  updateWizardData: (updates: Partial<VideoWizardData>) => void
  loading: boolean
  error: string | null
  onRegenerate: () => void
}

export function ScriptStep({
  wizardData,
  updateWizardData,
  loading,
  error,
  onRegenerate,
}: ScriptStepProps) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    await navigator.clipboard.writeText(wizardData.script)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleScriptLimitToggle = (checked: boolean) => {
    updateWizardData({ scriptLimit: checked })
    onRegenerate()
  }

  const charCount = wizardData.script.length
  const wordCount = wizardData.script.trim() ? wizardData.script.trim().split(/\s+/).length : 0

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
        <p className="text-sm text-muted-foreground">Generating script...</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
        <AlertCircle className="w-8 h-8 text-destructive" />
        <p className="text-sm text-destructive">{error}</p>
        <Button variant="outline" onClick={onRegenerate} className="gap-2 mt-2">
          <RefreshCw className="w-4 h-4" />
          Try Again
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg text-foreground mb-1">
          Video Script
        </h3>
        <p className="text-sm text-muted-foreground">
          Review and edit the AI-generated script for your video
        </p>
      </div>

      {/* Controls */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Switch
            id="script-limit"
            checked={wizardData.scriptLimit}
            onCheckedChange={handleScriptLimitToggle}
          />
          <Label htmlFor="script-limit" className="text-sm">
            Short Script (700 chars)
          </Label>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleCopy} className="gap-1.5">
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <Button variant="outline" size="sm" onClick={onRegenerate} className="gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" />
            Regenerate
          </Button>
        </div>
      </div>

      {/* Textarea */}
      <textarea
        value={wizardData.script}
        onChange={(e) => updateWizardData({ script: e.target.value })}
        className="w-full min-h-[240px] p-4 rounded-lg border bg-card text-sm text-foreground resize-y focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
        placeholder="Your script will appear here..."
      />

      {/* Stats */}
      <div className="flex items-center gap-4 text-xs text-muted-foreground">
        <span>{charCount} characters</span>
        <span>{wordCount} words</span>
      </div>
    </div>
  )
}
