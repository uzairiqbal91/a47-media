'use client'

import { useState, useEffect, useCallback } from 'react'
import {
  Brain,
  RefreshCw,
  Loader2,
  AlertCircle,
  Sparkles,
  Target,
  MessageSquare,
  Heart,
  Users,
  BookOpen,
  AlertTriangle,
} from 'lucide-react'

interface BrandSynthesis {
  brand_identity?: {
    summary?: string
    industry?: string
    positioning?: string
  }
  voice_and_tone?: {
    characteristics?: string[]
    sample_phrases?: string[]
    dos?: string[]
    donts?: string[]
  }
  key_themes?: string[]
  target_audience?: {
    description?: string
    segments?: string[]
  }
  values_and_principles?: string[]
  content_guidelines?: {
    formats_mentioned?: string[]
    style_notes?: string[]
    topics_to_cover?: string[]
    topics_to_avoid?: string[]
  }
  gaps?: string[]
  document_coverage?: string
  generated_at?: string
  document_count?: number
  lens_used?: boolean
}

interface BrandSynthesisPanelProps {
  lensId: string | null
  hasDocuments: boolean
}

export function BrandSynthesisPanel({ lensId, hasDocuments }: BrandSynthesisPanelProps) {
  const [synthesis, setSynthesis] = useState<BrandSynthesis | null>(null)
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchSynthesis = useCallback(async () => {
    try {
      const res = await fetch('/api/rag/synthesis')
      const data = await res.json()
      if (data.success && data.synthesis) {
        setSynthesis(data.synthesis)
      }
    } catch (err) {
      console.error('Failed to fetch synthesis:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchSynthesis()
  }, [fetchSynthesis])

  const handleGenerate = async () => {
    setGenerating(true)
    setError(null)
    try {
      const res = await fetch('/api/rag/synthesis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lens_id: lensId }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        setError(data.error || 'Failed to generate synthesis')
        return
      }
      setSynthesis(data.synthesis)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setGenerating(false)
    }
  }

  if (loading) {
    return (
      <div className="bg-card rounded-2xl border p-6">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center">
            <Brain className="w-5 h-5 text-primary" />
          </div>
          <div className="h-5 bg-muted rounded w-48 animate-pulse" />
        </div>
      </div>
    )
  }

  if (!hasDocuments) return null

  // No synthesis yet — show generate CTA
  if (!synthesis) {
    return (
      <div className="bg-card rounded-2xl border p-6">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center">
              <Brain className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
                Brand Knowledge Summary
              </h3>
              <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
                See what the AI has learned about your brand
              </p>
            </div>
          </div>
        </div>

        <div className="mt-5 text-center py-6">
          <Sparkles className="w-10 h-10 text-muted-foreground/30 mx-auto mb-3" />
          <p className="text-sm text-muted-foreground mb-4 max-w-md mx-auto font-['Montserrat',sans-serif]">
            Generate an AI summary of your uploaded brand documents to see what the system
            knows about your brand identity, voice, and content strategy.
          </p>
          <button
            onClick={handleGenerate}
            disabled={generating}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl bg-primary text-white hover:bg-primary/90 disabled:opacity-50 transition-colors font-['Montserrat',sans-serif]"
          >
            {generating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Analyzing documents...
              </>
            ) : (
              <>
                <Brain className="w-4 h-4" />
                Generate Summary
              </>
            )}
          </button>
          {error && (
            <p className="text-sm text-destructive mt-3 flex items-center justify-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5" /> {error}
            </p>
          )}
        </div>
      </div>
    )
  }

  // Synthesis exists — display it
  const { brand_identity, voice_and_tone, key_themes, target_audience, values_and_principles, content_guidelines, gaps, document_coverage, generated_at } = synthesis

  return (
    <div className="bg-card rounded-2xl border p-6">
      {/* Header */}
      <div className="flex items-start justify-between mb-5">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center">
            <Brain className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h3 className="text-lg font-semibold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
              Brand Knowledge Summary
            </h3>
            <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
              What the AI knows about your brand
              {generated_at && (
                <span className="ml-1.5 text-xs text-muted-foreground/60">
                  &middot; Updated {new Date(generated_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                </span>
              )}
            </p>
          </div>
        </div>
        <button
          onClick={handleGenerate}
          disabled={generating}
          className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-primary transition-colors disabled:opacity-50"
        >
          {generating ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          {generating ? 'Updating...' : 'Regenerate'}
        </button>
      </div>

      {error && (
        <div className="mb-4 px-3 py-2 rounded-lg bg-destructive/5 border border-destructive/20 text-sm text-destructive flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      <div className="space-y-5">
        {/* Brand Identity */}
        {brand_identity?.summary && (
          <SynthesisSection icon={<Sparkles className="w-4 h-4" />} title="Brand Identity">
            <p className="text-sm text-foreground/80 leading-relaxed">{brand_identity.summary}</p>
            <div className="flex flex-wrap gap-2 mt-2">
              {brand_identity.industry && (
                <Tag>{brand_identity.industry}</Tag>
              )}
              {brand_identity.positioning && (
                <span className="text-xs text-muted-foreground italic">{brand_identity.positioning}</span>
              )}
            </div>
          </SynthesisSection>
        )}

        {/* Voice & Tone */}
        {voice_and_tone && hasContent(voice_and_tone.characteristics) && (
          <SynthesisSection icon={<MessageSquare className="w-4 h-4" />} title="Voice & Tone">
            <div className="flex flex-wrap gap-1.5">
              {voice_and_tone.characteristics?.map((trait, i) => (
                <Tag key={i}>{trait}</Tag>
              ))}
            </div>
            {hasContent(voice_and_tone.sample_phrases) && (
              <div className="mt-2 space-y-1">
                {voice_and_tone.sample_phrases?.map((phrase, i) => (
                  <p key={i} className="text-xs text-muted-foreground italic">&ldquo;{phrase}&rdquo;</p>
                ))}
              </div>
            )}
          </SynthesisSection>
        )}

        {/* Key Themes */}
        {hasContent(key_themes) && (
          <SynthesisSection icon={<Target className="w-4 h-4" />} title="Key Themes">
            <div className="flex flex-wrap gap-1.5">
              {key_themes?.map((theme, i) => (
                <Tag key={i} accent>{theme}</Tag>
              ))}
            </div>
          </SynthesisSection>
        )}

        {/* Target Audience */}
        {target_audience?.description && (
          <SynthesisSection icon={<Users className="w-4 h-4" />} title="Target Audience">
            <p className="text-sm text-foreground/80 leading-relaxed">{target_audience.description}</p>
            {hasContent(target_audience.segments) && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {target_audience.segments?.map((seg, i) => (
                  <Tag key={i}>{seg}</Tag>
                ))}
              </div>
            )}
          </SynthesisSection>
        )}

        {/* Values */}
        {hasContent(values_and_principles) && (
          <SynthesisSection icon={<Heart className="w-4 h-4" />} title="Values & Principles">
            <div className="flex flex-wrap gap-1.5">
              {values_and_principles?.map((value, i) => (
                <Tag key={i}>{value}</Tag>
              ))}
            </div>
          </SynthesisSection>
        )}

        {/* Content Guidelines */}
        {content_guidelines && (hasContent(content_guidelines.topics_to_cover) || hasContent(content_guidelines.style_notes)) && (
          <SynthesisSection icon={<BookOpen className="w-4 h-4" />} title="Content Guidelines">
            {hasContent(content_guidelines.style_notes) && (
              <ul className="text-sm text-foreground/80 space-y-1 list-disc list-inside">
                {content_guidelines.style_notes?.map((note, i) => (
                  <li key={i}>{note}</li>
                ))}
              </ul>
            )}
            {hasContent(content_guidelines.topics_to_cover) && (
              <div className="mt-2">
                <p className="text-xs font-medium text-muted-foreground mb-1">Topics to cover:</p>
                <div className="flex flex-wrap gap-1.5">
                  {content_guidelines.topics_to_cover?.map((t, i) => (
                    <Tag key={i} accent>{t}</Tag>
                  ))}
                </div>
              </div>
            )}
          </SynthesisSection>
        )}

        {/* Gaps */}
        {hasContent(gaps) && (
          <SynthesisSection icon={<AlertTriangle className="w-4 h-4" />} title="Knowledge Gaps">
            <ul className="text-sm text-muted-foreground space-y-1 list-disc list-inside">
              {gaps?.map((gap, i) => (
                <li key={i}>{gap}</li>
              ))}
            </ul>
          </SynthesisSection>
        )}

        {/* Coverage note */}
        {document_coverage && (
          <p className="text-xs text-muted-foreground/60 pt-2 border-t border-border font-['Montserrat',sans-serif]">
            {document_coverage}
          </p>
        )}
      </div>
    </div>
  )
}

function SynthesisSection({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="flex items-center gap-2 mb-2">
        <span className="text-primary">{icon}</span>
        <h4 className="text-sm font-semibold text-foreground font-['Saira_Semi_Condensed',sans-serif]">{title}</h4>
      </div>
      {children}
    </div>
  )
}

function Tag({ children, accent }: { children: React.ReactNode; accent?: boolean }) {
  return (
    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium ${
      accent
        ? 'bg-primary/10 text-primary border border-primary/20'
        : 'bg-muted text-foreground/70 border border-border'
    }`}>
      {children}
    </span>
  )
}

function hasContent(arr: unknown[] | undefined | null): boolean {
  return Array.isArray(arr) && arr.length > 0 && arr.some(item => item && String(item).trim() !== '' && String(item) !== 'Not found in documents')
}
