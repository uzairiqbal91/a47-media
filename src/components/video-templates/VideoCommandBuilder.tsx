'use client'

import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Slider } from '@/components/ui/slider'
import { Copy, Check, LinkIcon, Plus, Minus } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { PresenterSelector } from './PresenterSelector'
import { VoiceSelector } from './VoiceSelector'
import type { PipelineFlag, TextPromptInput } from './a47-internal-templates-types'

// System presenters that SKILL.md knows by slug (have full config: prompts, HeyGen IDs)
const SYSTEM_PRESENTER_SLUGS = new Set(['ali', 'aisha'])

// `null` means "auto" — used by PipelineFlagNumber when no value is entered.
type FlagValue = string | number | boolean | null

interface VideoCommandBuilderProps {
  /** Base command (default: '/video news-presenter') */
  baseCommand?: string
  /** Flags appended after presenter/voice (e.g. ['--format weekly-replay']). */
  trailingFlags?: string[]
  /** Minimum number of article URLs required. Default: 1. */
  minUrls?: number
  /** Maximum number of article URLs allowed. Default: 1. When > 1, shows multi-URL input. */
  maxUrls?: number
  /**
   * Free-text prompt input. When provided, replaces URL inputs with a textarea
   * and the prompt becomes the positional command argument.
   */
  textPrompt?: TextPromptInput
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
  textPrompt,
  supportsPresenter = true,
  supportsVoice = true,
  supportsFromScript,
  pipelineFlags: pipelineFlagsProp,
}: VideoCommandBuilderProps) {
  const pipelineFlags = useMemo(() => pipelineFlagsProp ?? [], [pipelineFlagsProp])

  const isTextPrompt = Boolean(textPrompt)
  const isMultiUrl = !isTextPrompt && maxUrls > 1
  const [articleUrl, setArticleUrl] = useState('')
  const [articleUrls, setArticleUrls] = useState<string[]>(
    () => Array.from({ length: Math.max(minUrls, 2) }, () => '')
  )
  const [promptText, setPromptText] = useState('')
  const [selectedPresenter, setSelectedPresenter] = useState('ali')
  const [selectedPresenterUrl, setSelectedPresenterUrl] = useState<string | null>(null)
  const [selectedVoice, setSelectedVoice] = useState('liam')
  const [resolvedVoiceId, setResolvedVoiceId] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [fromScriptPath, setFromScriptPath] = useState('')
  const [copiedResume, setCopiedResume] = useState(false)
  const copiedTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const copiedResumeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Unified state for all dynamic pipeline flags. `null` represents an empty
  // number input (the "auto" default for `type: 'number'` flags).
  const [flagState, setFlagState] = useState<Record<string, FlagValue>>(() => {
    const initial: Record<string, FlagValue> = {}
    for (const flag of pipelineFlags) {
      // text flags may omit `default` in the manifest — fall back to empty string
      initial[flag.key] = flag.type === 'text' ? (flag.default ?? '') : flag.default
    }
    return initial
  })

  const handleFlagChange = useCallback((key: string, value: FlagValue) => {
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
  const promptMinLength = textPrompt?.minLength ?? 0
  const trimmedPromptLength = promptText.trim().length
  const canGenerate = isTextPrompt
    ? trimmedPromptLength >= Math.max(promptMinLength, 1)
    : isMultiUrl
      ? validUrls.length >= minUrls
      : Boolean(articleUrl.trim())

  /** Check if a flag's showWhen/hideWhen conditions are met. */
  const isFlagVisible = useCallback((flag: PipelineFlag): boolean => {
    if (flag.hideWhen && flagState[flag.hideWhen.key] === flag.hideWhen.equals) return false
    if (!flag.showWhen) return true
    return flagState[flag.showWhen.key] === flag.showWhen.equals
  }, [flagState])

  /** Build the positional argument(s) of a command (shared between main + resume). */
  const buildUrlParts = useCallback((): string[] => {
    const parts: string[] = []
    if (isTextPrompt) {
      const safePrompt = promptText.trim().replace(/\r?\n/g, ' ').replace(/[\\"`$]/g, c => '\\' + c)
      parts.push(`"${safePrompt}"`)
    } else if (isMultiUrl) {
      for (const u of validUrls) {
        parts.push(`"${u.replace(/[\\"`$]/g, c => '\\' + c)}"`)
      }
    } else {
      const safeUrl = articleUrl.trim().replace(/[\\"`$]/g, c => '\\' + c)
      parts.push(`"${safeUrl}"`)
    }
    return parts
  }, [isTextPrompt, promptText, isMultiUrl, validUrls, articleUrl])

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
      switch (flag.type) {
        case 'toggle':
          if (value === true) parts.push(flag.flag)
          break
        case 'number':
          // null / undefined / empty means "auto" — omit the flag entirely.
          if (value === null || value === undefined || value === '') continue
          parts.push(`${flag.flag} ${value}`)
          break
        case 'text': {
          // Empty / whitespace-only means "unset" — omit the flag entirely.
          const text = typeof value === 'string' ? value.trim() : ''
          if (text === '') continue
          // Collapse newlines, then shell-escape and quote (same pattern as URLs).
          const safe = text.replace(/\r?\n/g, ' ').replace(/[\\"`$]/g, c => '\\' + c)
          parts.push(`${flag.flag} "${safe}"`)
          break
        }
        case 'select':
        case 'slider':
          parts.push(`${flag.flag} ${value}`)
          break
        default: {
          // Exhaustiveness assertion — adding a new PipelineFlag variant must add a case.
          const _exhaustive: never = flag
          if (process.env.NODE_ENV === 'development') {
            console.warn('Unknown pipelineFlag in buildPipelineFlagParts', _exhaustive)
          }
          return parts
        }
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
      case 'select': {
        const selectedOption = flag.choices.find(opt => opt.value === flagState[flag.key])
        const previewVideoUrl = selectedOption?.previewVideoUrl
        const previewImageUrl = selectedOption?.previewImageUrl
        const hasOptionPreview = Boolean(previewVideoUrl || previewImageUrl)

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
            {hasOptionPreview && (
              <div className="mt-2 overflow-hidden rounded-md border border-border bg-muted max-w-[180px]">
                {previewVideoUrl ? (
                  <video
                    src={previewVideoUrl}
                    poster={previewImageUrl}
                    controls
                    muted
                    loop
                    playsInline
                    preload="metadata"
                    className="aspect-[9/16] w-full bg-black object-cover"
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={previewImageUrl}
                    alt={selectedOption ? `${selectedOption.label} preview` : 'Option preview'}
                    className="aspect-[9/16] w-full bg-black object-cover"
                  />
                )}
              </div>
            )}
          </div>
        )
      }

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

      case 'number': {
        const raw = flagState[flag.key]
        const inputValue = raw === null || raw === undefined ? '' : String(raw)
        return (
          <div className="space-y-1.5" key={flag.key}>
            <div className="group relative inline-block">
              <Label className="cursor-default font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
                {flag.label}
              </Label>
              <FlagTooltip description={flag.description} />
            </div>
            <Input
              type="number"
              min={flag.min}
              max={flag.max}
              step={flag.step ?? 1}
              placeholder={flag.default === null ? 'auto' : String(flag.default)}
              value={inputValue}
              onChange={(e) => {
                const v = e.target.value
                if (v === '') {
                  handleFlagChange(flag.key, null)
                } else {
                  const n = Number(v)
                  handleFlagChange(flag.key, Number.isNaN(n) ? null : n)
                }
              }}
              className="h-10 max-w-[160px]"
            />
          </div>
        )
      }

      case 'text': {
        const raw = flagState[flag.key]
        const inputValue = typeof raw === 'string' ? raw : ''
        return (
          <div className="space-y-1.5" key={flag.key}>
            <div className="group relative inline-block">
              <Label className="cursor-default font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
                {flag.label}
              </Label>
              <FlagTooltip description={flag.description} />
            </div>
            <Input
              type="text"
              placeholder={flag.placeholder ?? ''}
              value={inputValue}
              onChange={(e) => handleFlagChange(flag.key, e.target.value)}
              className="h-10"
            />
          </div>
        )
      }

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
      {/* Free-text prompt (e.g. film template) — supersedes URL inputs when present. */}
      {textPrompt ? (
        <div className="space-y-1.5">
          <Label htmlFor="text-prompt" className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
            {textPrompt.label}
          </Label>
          <Textarea
            id="text-prompt"
            placeholder={textPrompt.placeholder}
            value={promptText}
            onChange={(e) => setPromptText(e.target.value)}
            minLength={textPrompt.minLength}
            rows={5}
            className="font-sans text-sm"
          />
          {promptMinLength > 0 && trimmedPromptLength > 0 && trimmedPromptLength < promptMinLength && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              Add at least {promptMinLength - trimmedPromptLength} more character{promptMinLength - trimmedPromptLength === 1 ? '' : 's'} to generate the command.
            </p>
          )}
        </div>
      ) : isMultiUrl ? (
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
