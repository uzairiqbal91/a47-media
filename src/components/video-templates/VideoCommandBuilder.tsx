'use client'

import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Copy, Check, LinkIcon, Plus, Minus } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { PresenterSelector } from './PresenterSelector'
import { VoiceSelector } from './VoiceSelector'

// System presenters that SKILL.md knows by slug (have full config: prompts, HeyGen IDs)
const SYSTEM_PRESENTER_SLUGS = new Set(['ali', 'aisha'])

const BROLL_OPTIONS = [
  { value: 'ai', label: 'AI Generated' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'hybrid', label: 'Hybrid' },
] as const

const MODE_OPTIONS = [
  { value: 'checkpoint', label: 'Checkpoint' },
  { value: 'auto', label: 'Auto' },
] as const

const LIPSYNC_OPTIONS = [
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
] as const

interface VideoCommandBuilderProps {
  /** Base command (default: '/video news-presenter') */
  baseCommand?: string
  /** Flags appended after presenter/voice (e.g. ['--format weekly-replay']). */
  trailingFlags?: string[]
  /** Default flags from manifest (e.g. {broll: "ai"}). User selections override these. */
  defaultFlags?: Record<string, string>
  /** Minimum number of article URLs required. Default: 1. */
  minUrls?: number
  /** Maximum number of article URLs allowed. Default: 1. When > 1, shows multi-URL input. */
  maxUrls?: number
  /** Whether to show presenter selector. Default: true. */
  supportsPresenter?: boolean
  /** Whether to show voice selector. Default: true. */
  supportsVoice?: boolean
  /** Whether to show B-roll mode selector. */
  supportsBroll?: boolean
  /** Whether to show processing mode selector. */
  supportsMode?: boolean
  /** Whether to show lipsync resolution selector. */
  supportsLipsyncResolution?: boolean
  /** Whether to show the "Resume from script" section (for checkpoint-mode templates). */
  supportsFromScript?: boolean
  /** Whether to show the "Skip review" toggle (--no-review flag). */
  supportsNoReview?: boolean
  /** Whether to show the "Skip Premiere" toggle (--no-premiere flag). */
  supportsNoPremiere?: boolean
}

export function VideoCommandBuilder({
  baseCommand,
  trailingFlags,
  defaultFlags,
  minUrls = 1,
  maxUrls = 1,
  supportsPresenter = true,
  supportsVoice = true,
  supportsBroll,
  supportsMode,
  supportsLipsyncResolution,
  supportsFromScript,
  supportsNoReview,
  supportsNoPremiere,
}: VideoCommandBuilderProps) {
  const isMultiUrl = maxUrls > 1
  const [articleUrl, setArticleUrl] = useState('')
  const [articleUrls, setArticleUrls] = useState<string[]>(['', '']) // start with 2 for multi-url mode
  const [selectedPresenter, setSelectedPresenter] = useState('ali')
  const [selectedPresenterUrl, setSelectedPresenterUrl] = useState<string | null>(null)
  const [selectedVoice, setSelectedVoice] = useState('liam')
  const [resolvedVoiceId, setResolvedVoiceId] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [fromScriptPath, setFromScriptPath] = useState('')
  const [copiedResume, setCopiedResume] = useState(false)
  const copiedTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const copiedResumeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Pipeline option state
  const [brollMode, setBrollMode] = useState(defaultFlags?.broll ?? 'hybrid')
  const [processingMode, setProcessingMode] = useState('checkpoint')
  const [lipsyncResolution, setLipsyncResolution] = useState('1080p')
  const [noReview, setNoReview] = useState(false)
  const [noPremiere, setNoPremiere] = useState(false)

  const base = baseCommand ?? '/video news-presenter'
  const trailing = trailingFlags ?? []
  const flags = defaultFlags ?? {}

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

  const command = useMemo(() => {
    if (!canGenerate) return ''
    const parts = [base]
    if (isMultiUrl) {
      for (const u of validUrls) {
        parts.push(`"${u.replace(/[\\"`$]/g, c => '\\' + c)}"`)
      }
    } else {
      const safeUrl = articleUrl.trim().replace(/[\\"`$]/g, c => '\\' + c)
      parts.push(`"${safeUrl}"`)
    }

    // Presenter (only if template supports it):
    // - Ali (default) → omit flag entirely
    // - Aisha (system) → use slug: --presenter aisha
    // - Custom (user-created) → use portrait URL
    if (supportsPresenter && selectedPresenter && selectedPresenter !== 'ali') {
      if (SYSTEM_PRESENTER_SLUGS.has(selectedPresenter)) {
        parts.push(`--presenter ${selectedPresenter}`)
      } else if (selectedPresenterUrl) {
        const safePortraitUrl = selectedPresenterUrl.replace(/[\\"`$]/g, c => '\\' + c)
        parts.push(`--presenter "${safePortraitUrl}"`)
      }
    }

    // Voice (only if template supports it): output resolved ElevenLabs ID for custom, omit for Liam (default)
    if (supportsVoice && selectedVoice && selectedVoice !== 'liam' && resolvedVoiceId) {
      parts.push(`--voice ${resolvedVoiceId}`)
    }

    // Trailing flags from template (e.g. --format weekly-replay)
    parts.push(...trailing)

    // Merge defaultFlags with user-controlled option overrides
    const mergedFlags = { ...flags }
    if (supportsBroll) {
      mergedFlags.broll = brollMode
    }
    if (supportsMode) {
      mergedFlags.mode = processingMode
    }
    if (supportsLipsyncResolution) {
      mergedFlags['lipsync-resolution'] = lipsyncResolution
    }

    // Emit all merged flags
    for (const [key, val] of Object.entries(mergedFlags)) {
      parts.push(`--${key} ${val}`)
    }

    // Boolean flags (no value)
    if (supportsNoReview && noReview) {
      parts.push('--no-review')
    }
    if (supportsNoPremiere && noPremiere) {
      parts.push('--no-premiere')
    }

    return parts.join(' \\\n  ')
  }, [articleUrl, validUrls, selectedPresenter, selectedPresenterUrl, selectedVoice, resolvedVoiceId, canGenerate, base, trailing, flags, supportsPresenter, supportsVoice, isMultiUrl, supportsBroll, supportsMode, supportsLipsyncResolution, brollMode, processingMode, lipsyncResolution, supportsNoReview, noReview, supportsNoPremiere, noPremiere])

  const resumeCommand = useMemo(() => {
    if (!canGenerate || !fromScriptPath.trim()) return ''
    const parts = [base]
    if (isMultiUrl) {
      for (const u of validUrls) {
        parts.push(`"${u.replace(/[\\"`$]/g, c => '\\' + c)}"`)
      }
    } else {
      const safeUrl = articleUrl.trim().replace(/[\\"`$]/g, c => '\\' + c)
      parts.push(`"${safeUrl}"`)
    }
    const safePath = fromScriptPath.trim().replace(/[\\"`$]/g, c => '\\' + c)
    parts.push(`--from-script "${safePath}"`)
    return parts.join(' \\\n  ')
  }, [canGenerate, base, articleUrl, validUrls, fromScriptPath, isMultiUrl])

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

  const showOptions = supportsBroll || supportsMode || supportsLipsyncResolution || supportsNoReview || supportsNoPremiere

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

      {/* Pipeline Options — pill selectors for B-roll, mode, lipsync */}
      {showOptions && (
        <div className="space-y-4">
          {supportsBroll && (
            <div className="space-y-1.5">
              <Label className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
                B-Roll Source
              </Label>
              <div className="flex gap-1.5">
                {BROLL_OPTIONS.map(opt => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setBrollMode(opt.value)}
                    className={cn(
                      'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                      brollMode === opt.value
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {supportsMode && (
            <div className="space-y-1.5">
              <Label className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
                Processing Mode
              </Label>
              <div className="flex gap-1.5">
                {MODE_OPTIONS.map(opt => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setProcessingMode(opt.value)}
                    className={cn(
                      'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                      processingMode === opt.value
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {supportsLipsyncResolution && (
            <div className="space-y-1.5">
              <Label className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
                Lipsync Resolution
              </Label>
              <div className="flex gap-1.5">
                {LIPSYNC_OPTIONS.map(opt => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setLipsyncResolution(opt.value)}
                    className={cn(
                      'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                      lipsyncResolution === opt.value
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Boolean toggle flags */}
          {(supportsNoReview || supportsNoPremiere) && (
            <div className="flex flex-wrap gap-3">
              {supportsNoReview && (
                <button
                  type="button"
                  onClick={() => setNoReview(v => !v)}
                  className={cn(
                    'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                    noReview
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                  )}
                >
                  Skip Review
                </button>
              )}
              {supportsNoPremiere && (
                <button
                  type="button"
                  onClick={() => setNoPremiere(v => !v)}
                  className={cn(
                    'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                    noPremiere
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                  )}
                >
                  Skip Premiere
                </button>
              )}
            </div>
          )}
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
      {supportsFromScript && canGenerate && processingMode === 'checkpoint' && (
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
