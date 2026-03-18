'use client'

import { useState, useCallback } from 'react'
import { useWorkspace } from '@/components/workspace/WorkspaceProvider'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { toast } from 'sonner'
import type { AgentConfig } from '@/lib/workspace/workspace-types'

const FORMAT_OPTIONS = [
  { value: 'carousel', label: 'Carousel' },
  { value: 'video', label: 'Video' },
  { value: 'text', label: 'Text' },
  { value: 'audio', label: 'Audio' },
  { value: 'infographic', label: 'Infographic' },
] as const

type ContentFormat = AgentConfig['preferredFormats'][number]

const DEFAULTS: AgentConfig = {
  autoApproveEnabled: false,
  autoApproveThreshold: 90,
  reviewThreshold: 70,
  preferredFormats: [],
  maxDailyTokenBudget: 100000,
  enabledTools: [],
  customInstructions: '',
}

function mergeWithDefaults(raw: Partial<AgentConfig> | null | undefined): AgentConfig {
  return { ...DEFAULTS, ...raw }
}

export default function WorkspaceConfigPage() {
  const { workspace } = useWorkspace()
  const [config, setConfig] = useState<AgentConfig>(() =>
    mergeWithDefaults(workspace.agent_config)
  )
  const [saving, setSaving] = useState(false)

  const updateField = useCallback(<K extends keyof AgentConfig>(key: K, value: AgentConfig[K]) => {
    setConfig((prev) => ({ ...prev, [key]: value }))
  }, [])

  const toggleFormat = useCallback((format: ContentFormat) => {
    setConfig((prev) => {
      const formats = prev.preferredFormats.includes(format)
        ? prev.preferredFormats.filter((f) => f !== format)
        : [...prev.preferredFormats, format]
      return { ...prev, preferredFormats: formats }
    })
  }, [])

  const handleSave = useCallback(async () => {
    // Validate thresholds
    if (config.reviewThreshold >= config.autoApproveThreshold) {
      toast.error('Review threshold must be lower than auto-approve threshold')
      return
    }

    setSaving(true)
    try {
      const res = await fetch(`/api/workspaces/${workspace.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent_config: config }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to save')
      }

      toast.success('Agent config saved')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save agent config')
    } finally {
      setSaving(false)
    }
  }, [config, workspace.id])

  return (
    <div className="flex-1 flex flex-col p-6 md:p-8 max-w-2xl">
      <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-2xl font-semibold text-foreground mb-1">
        Agent Config
      </h1>
      <p className="font-['Montserrat',sans-serif] text-sm text-muted-foreground mb-8">
        Configure how the AI agent behaves for this workspace.
      </p>

      {/* ── Auto-Approve ── */}
      <section className="bg-card border rounded-lg p-5 mb-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-base font-semibold text-foreground">
              Auto-Approve
            </h2>
            <p className="font-['Montserrat',sans-serif] text-xs text-muted-foreground mt-0.5">
              Automatically approve content that scores above the threshold.
            </p>
          </div>
          <Switch
            checked={config.autoApproveEnabled}
            onCheckedChange={(checked) => updateField('autoApproveEnabled', checked)}
          />
        </div>

        <Separator className="mb-4" />

        <div className="space-y-5">
          <div>
            <div className="flex items-center justify-between mb-2">
              <Label className="font-['Montserrat',sans-serif] text-sm text-foreground">
                Auto-Approve Threshold
              </Label>
              <span className="font-['Montserrat',sans-serif] text-sm font-medium text-foreground tabular-nums">
                {config.autoApproveThreshold}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={config.autoApproveThreshold}
              onChange={(e) => updateField('autoApproveThreshold', Number(e.target.value))}
              className="w-full accent-primary"
            />
            <p className="font-['Montserrat',sans-serif] text-xs text-muted-foreground mt-1">
              Content scoring at or above this value will be auto-approved.
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <Label className="font-['Montserrat',sans-serif] text-sm text-foreground">
                Review Threshold
              </Label>
              <span className="font-['Montserrat',sans-serif] text-sm font-medium text-foreground tabular-nums">
                {config.reviewThreshold}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={config.reviewThreshold}
              onChange={(e) => updateField('reviewThreshold', Number(e.target.value))}
              className="w-full accent-primary"
            />
            <p className="font-['Montserrat',sans-serif] text-xs text-muted-foreground mt-1">
              Content scoring below this value will be flagged for human review.
            </p>
          </div>
        </div>
      </section>

      {/* ── Preferred Content Formats ── */}
      <section className="bg-card border rounded-lg p-5 mb-6">
        <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-base font-semibold text-foreground mb-1">
          Preferred Content Formats
        </h2>
        <p className="font-['Montserrat',sans-serif] text-xs text-muted-foreground mb-4">
          Select formats the agent should prioritize when generating content.
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {FORMAT_OPTIONS.map((opt) => {
            const checked = config.preferredFormats.includes(opt.value)
            return (
              <label
                key={opt.value}
                className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                  checked
                    ? 'border-primary bg-primary/5'
                    : 'border-border bg-card hover:bg-muted/50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleFormat(opt.value)}
                  className="accent-primary h-4 w-4"
                />
                <span className="font-['Montserrat',sans-serif] text-sm text-foreground">
                  {opt.label}
                </span>
              </label>
            )
          })}
        </div>
      </section>

      {/* ── Token Budget ── */}
      <section className="bg-card border rounded-lg p-5 mb-6">
        <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-base font-semibold text-foreground mb-1">
          Daily Token Budget
        </h2>
        <p className="font-['Montserrat',sans-serif] text-xs text-muted-foreground mb-4">
          Maximum tokens the agent can consume per day for this workspace.
        </p>

        <div className="flex items-center gap-3">
          <input
            type="number"
            min={0}
            step={10000}
            value={config.maxDailyTokenBudget}
            onChange={(e) => updateField('maxDailyTokenBudget', Math.max(0, Number(e.target.value)))}
            className="font-['Montserrat',sans-serif] w-44 rounded-md border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
          <span className="font-['Montserrat',sans-serif] text-sm text-muted-foreground">
            tokens / day
          </span>
        </div>
      </section>

      {/* ── Custom Instructions ── */}
      <section className="bg-card border rounded-lg p-5 mb-8">
        <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-base font-semibold text-foreground mb-1">
          Custom Instructions
        </h2>
        <p className="font-['Montserrat',sans-serif] text-xs text-muted-foreground mb-4">
          Additional guidance for the AI agent when working on this workspace.
        </p>

        <textarea
          value={config.customInstructions ?? ''}
          onChange={(e) => {
            if (e.target.value.length <= 2000) {
              updateField('customInstructions', e.target.value)
            }
          }}
          rows={5}
          placeholder="e.g. Always use formal tone. Prefer short-form video for social media content."
          className="font-['Montserrat',sans-serif] w-full rounded-md border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40 resize-none"
        />
        <div className="flex justify-end mt-1.5">
          <span
            className={`font-['Montserrat',sans-serif] text-xs tabular-nums ${
              (config.customInstructions?.length ?? 0) >= 1900
                ? 'text-destructive'
                : 'text-muted-foreground'
            }`}
          >
            {config.customInstructions?.length ?? 0}/2000
          </span>
        </div>
      </section>

      {/* ── Save ── */}
      <div className="flex justify-end">
        <Button onClick={handleSave} disabled={saving} className="min-w-[120px]">
          {saving ? 'Saving...' : 'Save Changes'}
        </Button>
      </div>
    </div>
  )
}
