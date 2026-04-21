'use client'

import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Copy, Check, LinkIcon, Plus, Minus } from 'lucide-react'
import { toast } from 'sonner'
import { PresenterSelector } from './PresenterSelector'
import { VoiceSelector } from './VoiceSelector'

// System presenters that SKILL.md knows by slug (have full config: prompts, HeyGen IDs)
const SYSTEM_PRESENTER_SLUGS = new Set(['ali', 'aisha'])
const DEFAULT_TRAILING_FLAGS = ['--broll ai', '--layout black-bars']

interface VideoCommandBuilderProps {
  userId: string
  /** Base command (default: '/video news-presenter') */
  baseCommand?: string
  /** Flags appended after presenter/voice. Default: ['--broll ai', '--layout black-bars']. Pass [] to omit. */
  trailingFlags?: string[]
  /** Minimum number of article URLs required. Default: 1. */
  minUrls?: number
  /** Maximum number of article URLs allowed. Default: 1. When > 1, shows multi-URL input. */
  maxUrls?: number
}

export function VideoCommandBuilder({ userId, baseCommand, trailingFlags, minUrls = 1, maxUrls = 1 }: VideoCommandBuilderProps) {
  const isMultiUrl = maxUrls > 1
  const [articleUrl, setArticleUrl] = useState('')
  const [articleUrls, setArticleUrls] = useState<string[]>(['', '']) // start with 2 for multi-url mode
  const [selectedPresenter, setSelectedPresenter] = useState('ali')
  const [selectedPresenterUrl, setSelectedPresenterUrl] = useState<string | null>(null)
  const [selectedVoice, setSelectedVoice] = useState('liam')
  const [resolvedVoiceId, setResolvedVoiceId] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const copiedTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const base = baseCommand ?? '/video news-presenter'
  const trailing = trailingFlags ?? DEFAULT_TRAILING_FLAGS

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

  // Clean up copy timeout on unmount
  useEffect(() => {
    return () => {
      if (copiedTimeoutRef.current) clearTimeout(copiedTimeoutRef.current)
    }
  }, [])

  const validUrls = isMultiUrl
    ? articleUrls.map(u => u.trim()).filter(Boolean)
    : []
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

    // Presenter:
    // - Ali (default) → omit flag entirely
    // - Aisha (system) → use slug: --presenter aisha
    // - Custom (user-created) → use portrait URL
    if (selectedPresenter && selectedPresenter !== 'ali') {
      if (SYSTEM_PRESENTER_SLUGS.has(selectedPresenter)) {
        parts.push(`--presenter ${selectedPresenter}`)
      } else if (selectedPresenterUrl) {
        const safePortraitUrl = selectedPresenterUrl.replace(/[\\"`$]/g, c => '\\' + c)
        parts.push(`--presenter "${safePortraitUrl}"`)
      }
    }

    // Voice: output resolved ElevenLabs ID for custom, omit for Liam (default)
    if (selectedVoice && selectedVoice !== 'liam' && resolvedVoiceId) {
      parts.push(`--voice ${resolvedVoiceId}`)
    }

    parts.push(...trailing)
    return parts.join(' \\\n  ')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [articleUrl, articleUrls, selectedPresenter, selectedPresenterUrl, selectedVoice, resolvedVoiceId, canGenerate, base, trailing, isMultiUrl])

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

  const handlePresenterSelect = useCallback((slug: string, thumbnailUrl: string | null) => {
    setSelectedPresenter(slug)
    setSelectedPresenterUrl(thumbnailUrl)
  }, [])

  const handleVoiceSelect = useCallback((slug: string) => {
    setSelectedVoice(slug)
  }, [])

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

      {/* Presenter & Voice Selection */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <PresenterSelector
          selected={selectedPresenter}
          onSelect={handlePresenterSelect}
          userId={userId}
        />
        <VoiceSelector
          selected={selectedVoice}
          onSelect={handleVoiceSelect}
          userId={userId}
        />
      </div>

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
    </div>
  )
}
