'use client'

import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Slider } from '@/components/ui/slider'
import { Copy, Check, LinkIcon, Plus, Minus } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { PresenterSelector } from './PresenterSelector'
import { VoiceSelector } from './VoiceSelector'
import type { PipelineFlag } from './a47-internal-templates-types'

// System presenters that SKILL.md knows by slug (have full config: prompts, HeyGen IDs)
const SYSTEM_PRESENTER_SLUGS = new Set(['ali', 'aisha'])

interface VideoCommandBuilderProps {
  /** Base command (default: '/video news-presenter') */
  baseCommand?: string
  /** Flags appended after presenter/voice (e.g. ['--format weekly-replay']). */
  trailingFlags?: string[]
  /** Minimum number of article URLs required. Default: 1. */
  minUrls?: number
  /** Maximum number of article URLs allowed. Default: 1. When > 1, shows multi-URL input. */
  maxUrls?: number
  /** Whether to show presenter selector. Default: true. */
  supportsPresenter?: boolean
  /** Whether to show voice selector. Default: true. */
  supportsVoice?: boolean
  /** Whether to show the "Resume from script" section (for checkpoint-mode templates). */
  supportsFromScript?: boolean
  /** Dynamic pipeline flags from manifest — rendered as selects, sliders, or toggles. */
  pipelineFlags?: PipelineFlag[]
}

export function VideoCommandBuilder({
  baseCommand,
  trailingFlags,
  minUrls = 1,
  maxUrls = 1,
  supportsPresenter = true,
  supportsVoice = true,
  supportsFromScript,
  pipelineFlags: pipelineFlagsProp,
}: VideoCommandBuilderProps) {
  const pipelineFlags = useMemo(() => pipelineFlagsProp ?? [], [pipelineFlagsProp])

  const isMultiUrl = maxUrls > 1
  const [articleUrl, setArticleUrl] = useState('')
  const [articleUrls, setArticleUrls] = useState<string[]>(
    () => Array.from({ length: Math.max(minUrls, 2) }, () => '')
  )
  const [selectedPresenter, setSelectedPresenter] = useState('ali')
  const [selectedPresenterUrl, setSelectedPresenterUrl] = useState<string | null>(null)
  const [selectedVoice, setSelectedVoice] = useState('liam')
  const [resolvedVoiceId, setResolvedVoiceId] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [fromScriptPath, setFromScriptPath] = useState('')
  const [copiedResume, setCopiedResume] = useState(false)
  const copiedTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const copiedResumeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Unified state for all dynamic pipeline flags
  const [flagState, setFlagState] = useState<Record<string, string | number | boolean>>(() => {
    const initial: Record<string, string | number | boolean> = {}
    for (const flag of pipelineFlags) {
      initial[flag.key] = flag.default
    }
    return initial
  })

  const handleFlagChange = useCallback((key: string, value: string | number | boolean) => {
    setFlagState(prev => ({ ...prev, [key]: value }))
  }, [])

  const base = baseCommand ?? '/video news-presenter'
  const trailing = trailingFlags ?? []

  // Voice ID resolution: fetch ElevenLabs ID when custom voice is selected
  useEffect(() => {
    if (!selectedVoice || selectedVoice === 'liam') {
      setResolvedVoiceId(null)
      return
    }
    let cancelled = false
    async function resolve() {
      try {
        const res = await fetch(`/api/video-voices/${selectedVoice}/resolve`)
        if (cancelled) return
        if (res.ok) {
          const { voiceId } = await res.json()
          setResolvedVoiceId(voiceId)
        }
      } catch {
        // Network error — voice ID won't be in command
      }
    }
    resolve()
    return () => { cancelled = true }
  }, [selectedVoice])

  // Clean up copy timeouts on unmount
  useEffect(() => {
    return () => {
      if (copiedTimeoutRef.current) clearTimeout(copiedTimeoutRef.current)
      if (copiedResumeTimeoutRef.current) clearTimeout(copiedResumeTimeoutRef.current)
    }
  }, [])

  const validUrls = useMemo(
    () => (isMultiUrl ? articleUrls.map(u => u.trim()).filter(Boolean) : []),
    [isMultiUrl, articleUrls]
  )
  const canGenerate = isMultiUrl
    ? validUrls.length >= minUrls
    : Boolean(articleUrl.trim())

  /** Check if a flag's showWhen/hideWhen conditions are met. */
  const isFlagVisible = useCallback((flag: PipelineFlag): boolean => {
    if (flag.hideWhen && flagState[flag.hideWhen.key] === flag.hideWhen.equals) return false
    if (!flag.showWhen) return true
    return flagState[flag.showWhen.key] === flag.showWhen.equals
  }, [flagState])

  /** Build the URL portion of a command (shared between main + resume). */
  const buildUrlParts = useCallback((): string[] => {
    const parts: string[] = []
    if (isMultiUrl) {
      for (const u of validUrls) {
        parts.push(`"${u.replace(/[\\"`$]/g, c => '\\' + c)}"`)
      }
    } else {
      const safeUrl = articleUrl.trim().replace(/[\\"`$]/g, c => '\\' + c)
      parts.push(`"${safeUrl}"`)
    }
    return parts
  }, [isMultiUrl, validUrls, articleUrl])

  /** Build presenter + voice flags (shared between main + resume). */
  const buildPresenterVoiceParts = useCallback((): string[] => {
    const parts: string[] = []
    if (supportsPresenter && selectedPresenter && selectedPresenter !== 'ali') {
      if (SYSTEM_PRESENTER_SLUGS.has(selectedPresenter)) {
        parts.push(`--presenter ${selectedPresenter}`)
      } else if (selectedPresenterUrl) {
        const safePortraitUrl = selectedPresenterUrl.replace(/[\\"`$]/g, c => '\\' + c)
        parts.push(`--presenter "${safePortraitUrl}"`)
      }
    }
    if (supportsVoice && selectedVoice && selectedVoice !== 'liam' && resolvedVoiceId) {
      parts.push(`--voice ${resolvedVoiceId}`)
    }
    return parts
  }, [supportsPresenter, selectedPresenter, selectedPresenterUrl, supportsVoice, selectedVoice, resolvedVoiceId])

  /** Build pipeline flag parts from dynamic flagState. */
  const buildPipelineFlagParts = useCallback((): string[] => {
    const parts: string[] = []
    for (const flag of pipelineFlags) {
      if (!isFlagVisible(flag)) continue
      const value = flagState[flag.key]
      if (flag.type === 'toggle') {
        if (value === true) parts.push(flag.flag)
      } else {
        parts.push(`${flag.flag} ${value}`)
      }
    }
    return parts
  }, [pipelineFlags, flagState, isFlagVisible])

  const command = useMemo(() => {
    if (!canGenerate) return ''
    const parts = [base, ...buildUrlParts(), ...buildPresenterVoiceParts()]
    // Trailing flags from template (e.g. --format weekly-replay)
    parts.push(...trailing)
    // Dynamic pipeline flags
    parts.push(...buildPipelineFlagParts())
    return parts.join(' \\\n  ')
  }, [canGenerate, base, buildUrlParts, buildPresenterVoiceParts, trailing, buildPipelineFlagParts])

  const resumeCommand = useMemo(() => {
    if (!canGenerate || !fromScriptPath.trim()) return ''
    const parts = [base, ...buildUrlParts(), ...buildPresenterVoiceParts()]
    parts.push(...trailing)
    parts.push(...buildPipelineFlagParts())
    const safePath = fromScriptPath.trim().replace(/[\\"`$]/g, c => '\\' + c)
    parts.push(`--from-script "${safePath}"`)
    return parts.join(' \\\n  ')
  }, [canGenerate, base, buildUrlParts, buildPresenterVoiceParts, trailing, buildPipelineFlagParts, fromScriptPath])

  const handleCopy = useCallback(async () => {
    if (!command) return
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
      if (copiedTimeoutRef.current) clearTimeout(copiedTimeoutRef.current)
      copiedTimeoutRef.current = setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('Failed to copy. Please select and copy manually.')
    }
  }, [command])

  const handleCopyResume = useCallback(async () => {
    if (!resumeCommand) return
    try {
      await navigator.clipboard.writeText(resumeCommand)
      setCopiedResume(true)
      if (copiedResumeTimeoutRef.current) clearTimeout(copiedResumeTimeoutRef.current)
      copiedResumeTimeoutRef.current = setTimeout(() => setCopiedResume(false), 2000)
    } catch {
      toast.error('Failed to copy. Please select and copy manually.')
    }
  }, [resumeCommand])

  const handlePresenterSelect = useCallback((slug: string, thumbnailUrl: string | null) => {
    setSelectedPresenter(slug)
    setSelectedPresenterUrl(thumbnailUrl)
  }, [])

  const handleVoiceSelect = useCallback((slug: string) => {
    setSelectedVoice(slug)
  }, [])

  // Check if the mode flag exists and is set to 'checkpoint' (for fromScript visibility)
  const modeValue = flagState['mode']
  const showFromScript = supportsFromScript && canGenerate && modeValue === 'checkpoint'

  /** Tooltip shown on label hover when a description is present. */
  function FlagTooltip({ description }: { description?: string }) {
    if (!description) return null
    return (
      <div className="pointer-events-none absolute bottom-full left-0 z-50 mb-1.5 hidden w-60 rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md group-hover:block">
        {description}
      </div>
    )
  }

  /** Render a single dynamic pipeline flag control. */
  function renderFlag(flag: PipelineFlag) {
    if (!isFlagVisible(flag)) return null

    switch (flag.type) {
      case 'select':
        return (
          <div className="space-y-1.5" key={flag.key}>
            <div className="group relative inline-block">
              <Label className="cursor-default font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
                {flag.label}
              </Label>
              <FlagTooltip description={flag.description} />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {flag.choices.map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleFlagChange(flag.key, opt.value)}
                  className={cn(
                    'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                    flagState[flag.key] === opt.value
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )

      case 'toggle':
        return (
          <div className="flex items-center justify-between" key={flag.key}>
            <div className="group relative">
              <Label className="cursor-default font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
                {flag.label}
              </Label>
              <FlagTooltip description={flag.description} />
            </div>
            <Switch
              checked={flagState[flag.key] === true}
              onCheckedChange={(checked) => handleFlagChange(flag.key, checked)}
            />
          </div>
        )

      case 'slider':
        return (
          <div className="space-y-2" key={flag.key}>
            <div className="flex items-center justify-between">
              <div className="group relative">
                <Label className="cursor-default font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
                  {flag.label}
                </Label>
                <FlagTooltip description={flag.description} />
              </div>
              <span className="text-xs font-mono text-muted-foreground">
                {Number(flagState[flag.key]).toFixed(1)}x
              </span>
            </div>
            <Slider
              value={[Number(flagState[flag.key])]}
              min={flag.min}
              max={flag.max}
              step={flag.step}
              onValueChange={([val]) => handleFlagChange(flag.key, val)}
            />
          </div>
        )

      default: {
        // Exhaustiveness assertion — adding a new PipelineFlag variant must add a case.
        const _exhaustive: never = flag
        if (process.env.NODE_ENV === 'development') {
          console.warn('Unknown pipelineFlag variant', _exhaustive)
        }
        return null
      }
    }
  }

  return (
    <div className="space-y-6">
      {/* Article URL(s) */}
      {isMultiUrl ? (
        <div className="space-y-2">
          <div className="flex items-baseline justify-between">
            <Label className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
              Article URLs <span className="text-primary normal-case font-normal">({minUrls}–{maxUrls} stories)</span>
            </Label>
          </div>
          <div className="space-y-2">
            {articleUrls.map((url, i) => (
              <div key={i} className="flex items-center gap-2">
                <div className="relative flex-1">
                  <LinkIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder={`Story ${i + 1} URL`}
                    value={url}
                    onChange={(e) => {
                      const next = [...articleUrls]
                      next[i] = e.target.value
                      setArticleUrls(next)
                    }}
                    className="h-11 pl-9"
                  />
                </div>
                {articleUrls.length > minUrls && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 flex-shrink-0 text-muted-foreground hover:text-destructive"
                    onClick={() => setArticleUrls(articleUrls.filter((_, j) => j !== i))}
                  >
                    <Minus className="h-4 w-4" />
                  </Button>
                )}
              </div>
            ))}
          </div>
          {articleUrls.length < maxUrls && (
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs"
              onClick={() => setArticleUrls([...articleUrls, ''])}
            >
              <Plus className="h-3.5 w-3.5" />
              Add story
            </Button>
          )}
          {validUrls.length > 0 && validUrls.length < minUrls && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              Add at least {minUrls} article URLs to generate the command.
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor="article-url" className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
            Article URL
          </Label>
          <div className="relative">
            <LinkIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              id="article-url"
              placeholder="https://example.com/article"
              value={articleUrl}
              onChange={(e) => setArticleUrl(e.target.value)}
              className="h-11 pl-9"
            />
          </div>
        </div>
      )}

      {/* Presenter & Voice Selection — only shown when template supports them */}
      {(supportsPresenter || supportsVoice) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {supportsPresenter && (
            <PresenterSelector
              selected={selectedPresenter}
              onSelect={handlePresenterSelect}
            />
          )}
          {supportsVoice && (
            <VoiceSelector
              selected={selectedVoice}
              onSelect={handleVoiceSelect}
            />
          )}
        </div>
      )}

      {/* Dynamic Pipeline Options — rendered from pipelineFlags schema */}
      {pipelineFlags.length > 0 && (
        <div className="space-y-4">
          {pipelineFlags.map(renderFlag)}
        </div>
      )}

      {/* Generated Command */}
      {canGenerate && command && (
        <div className="space-y-1.5">
          <Label className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
            Generated Command
          </Label>
          <div className="relative rounded-xl border border-border bg-secondary/5 p-4 shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)]">
            <pre className="text-sm font-mono text-foreground whitespace-pre-wrap break-all pr-12">
              {command}
            </pre>
            <Button
              variant="ghost"
              size="icon"
              className="absolute top-3 right-3 h-8 w-8"
              onClick={handleCopy}
            >
              {copied ? (
                <Check className="h-4 w-4 text-emerald-500" />
              ) : (
                <Copy className="h-4 w-4 text-muted-foreground" />
              )}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Copy this command and paste it into Claude Code to generate a video.
          </p>
        </div>
      )}

      {/* Resume from Script — only for templates with checkpoint script review */}
      {showFromScript && (
        <div className="space-y-3 rounded-xl border border-dashed border-border p-4">
          <div>
            <p className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
              Resume from Script Review
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              After reviewing your <span className="font-mono">script_review.docx</span>, paste the file path below to generate the resume command.
            </p>
          </div>
          <div className="relative">
            <Input
              placeholder="output/video/slug/script_review.docx"
              value={fromScriptPath}
              onChange={(e) => setFromScriptPath(e.target.value)}
              className="h-10 font-mono text-xs"
            />
          </div>
          {resumeCommand && (
            <div className="relative rounded-xl border border-border bg-secondary/5 p-4 shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)]">
              <pre className="text-sm font-mono text-foreground whitespace-pre-wrap break-all pr-12">
                {resumeCommand}
              </pre>
              <Button
                variant="ghost"
                size="icon"
                className="absolute top-3 right-3 h-8 w-8"
                onClick={handleCopyResume}
              >
                {copiedResume ? (
                  <Check className="h-4 w-4 text-emerald-500" />
                ) : (
                  <Copy className="h-4 w-4 text-muted-foreground" />
                )}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
