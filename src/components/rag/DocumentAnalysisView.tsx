'use client'

import { useState } from 'react'
import {
  X,
  FileText,
  Image,
  Presentation,
  Lightbulb,
  Palette,
  MessageSquare,
  ChevronDown,
  ChevronUp,
  Type,
  Layout,
  Eye,
  Target,
  Sparkles,
  Heart,
  Tags,
  Compass,
} from 'lucide-react'
import type { DocumentAnalysis } from '@/types/brand-rag'

interface DocumentAnalysisViewProps {
  analysis: DocumentAnalysis
  onClose: () => void
}

const FILE_TYPE_LABELS: Record<string, { label: string; icon: typeof FileText }> = {
  pdf: { label: 'PDF Document', icon: FileText },
  docx: { label: 'Word Document', icon: FileText },
  pptx: { label: 'PowerPoint', icon: Presentation },
  image: { label: 'Image', icon: Image },
}

function Section({ title, icon: Icon, children, defaultOpen = true }: {
  title: string
  icon: typeof FileText
  children: React.ReactNode
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)

  return (
    <div className="border border-border rounded-xl overflow-hidden">
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-center gap-3 px-4 py-3 bg-muted/50 hover:bg-muted transition-colors text-left"
      >
        <Icon className="w-4 h-4 text-muted-foreground shrink-0" />
        <span className="text-sm font-medium text-foreground flex-1">{title}</span>
        {open ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
      </button>
      {open && <div className="px-4 py-3">{children}</div>}
    </div>
  )
}

export function DocumentAnalysisView({ analysis, onClose }: DocumentAnalysisViewProps) {
  const { synthesis, visual_analysis, text_content, text_stats } = analysis
  const fileConfig = FILE_TYPE_LABELS[analysis.file_type] || FILE_TYPE_LABELS.pdf
  const FileIcon = fileConfig.icon

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="bg-card rounded-2xl shadow-xl max-w-3xl w-full max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-start gap-4 p-6 border-b border-border">
          <div className="w-12 h-12 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
            <FileIcon className="w-6 h-6 text-primary" />
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-semibold text-foreground line-clamp-2">{analysis.file_name}</h2>
            <div className="flex items-center gap-4 mt-1.5 text-xs text-muted-foreground">
              <span>{fileConfig.label}</span>
              {text_stats && (
                <>
                  <span>{text_stats.words.toLocaleString()} words</span>
                  <span>{text_stats.characters.toLocaleString()} chars</span>
                </>
              )}
              {synthesis?.document_type && (
                <span className="px-2 py-0.5 bg-muted rounded-full text-xs">{synthesis.document_type.replace(/_/g, ' ')}</span>
              )}
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 text-muted-foreground hover:text-foreground transition-colors shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {/* Summary */}
          {synthesis?.summary && (
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4">
              <p className="text-sm text-foreground leading-relaxed">{synthesis.summary}</p>
            </div>
          )}

          {/* Key Insights */}
          {synthesis?.key_insights && synthesis.key_insights.length > 0 && (
            <Section title="Key Insights" icon={Lightbulb}>
              <ul className="space-y-1.5">
                {synthesis.key_insights.map((insight, i) => (
                  <li key={i} className="text-sm text-foreground flex items-start gap-2">
                    <span className="text-primary mt-1">&#8226;</span>{insight}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {/* Brand Elements */}
          {synthesis?.brand_elements && (
            <Section title="Brand Elements" icon={Target}>
              <div className="space-y-3 text-sm">
                {synthesis.brand_elements.voice_and_tone && synthesis.brand_elements.voice_and_tone !== 'Not applicable' && (
                  <div>
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Voice & Tone</span>
                    <span className="text-foreground">{synthesis.brand_elements.voice_and_tone}</span>
                  </div>
                )}
                {synthesis.brand_elements.visual_identity && synthesis.brand_elements.visual_identity !== 'Not applicable' && (
                  <div>
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Visual Identity</span>
                    <span className="text-foreground">{synthesis.brand_elements.visual_identity}</span>
                  </div>
                )}
                {synthesis.brand_elements.key_messaging && synthesis.brand_elements.key_messaging !== 'Not applicable' && (
                  <div>
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Key Messaging</span>
                    <span className="text-foreground">{synthesis.brand_elements.key_messaging}</span>
                  </div>
                )}
                {synthesis.brand_elements.target_audience && synthesis.brand_elements.target_audience !== 'Not applicable' && (
                  <div>
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Target Audience</span>
                    <span className="text-foreground">{synthesis.brand_elements.target_audience}</span>
                  </div>
                )}
              </div>
            </Section>
          )}

          {/* Brand Personality & Style Direction */}
          {((synthesis?.brand_personality_traits?.length ?? 0) > 0 || synthesis?.style_direction) && (
            <Section title="Brand Personality & Style" icon={Sparkles}>
              <div className="space-y-3">
                {(synthesis?.brand_personality_traits?.length ?? 0) > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1.5">Personality Traits</p>
                    <div className="flex flex-wrap gap-1.5">
                      {synthesis!.brand_personality_traits!.map((trait, i) => (
                        <span key={i} className="px-3 py-1.5 bg-primary/10 text-primary rounded-full text-xs font-medium">{trait}</span>
                      ))}
                    </div>
                  </div>
                )}
                {synthesis?.style_direction && (
                  <div className="bg-muted/50 rounded-lg p-3">
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Style Direction</span>
                    <span className="text-sm text-foreground italic">{synthesis.style_direction}</span>
                  </div>
                )}
              </div>
            </Section>
          )}

          {/* Visual Analysis */}
          {visual_analysis && (
            <Section title="Visual Analysis" icon={Eye}>
              <div className="space-y-3">
                {visual_analysis.description && (
                  <p className="text-sm text-foreground">{visual_analysis.description}</p>
                )}
                {visual_analysis.content_summary && (
                  <div className="bg-muted/50 rounded-lg p-3">
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Content Summary</span>
                    <span className="text-sm text-foreground">{visual_analysis.content_summary}</span>
                  </div>
                )}
                {visual_analysis.brand_colors && visual_analysis.brand_colors.length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1.5">Brand Colors</p>
                    <div className="flex flex-wrap gap-2">
                      {visual_analysis.brand_colors.map((color, i) => (
                        <div key={i} className="flex items-center gap-1.5">
                          <div className="w-6 h-6 rounded-md border border-border" style={{ backgroundColor: color }} />
                          <span className="text-xs text-muted-foreground font-mono">{color}</span>
                        </div>
                      ))}
                    </div>
                    {visual_analysis.color_analysis && (
                      <p className="text-xs text-muted-foreground mt-1.5">{visual_analysis.color_analysis}</p>
                    )}
                  </div>
                )}
                {visual_analysis.typography && (
                  <div className="flex items-start gap-2">
                    <Type className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                    <div>
                      <span className="text-xs text-muted-foreground block">Typography</span>
                      <span className="text-sm text-foreground">{visual_analysis.typography}</span>
                    </div>
                  </div>
                )}
                {visual_analysis.logos_and_icons && (
                  <div className="flex items-start gap-2">
                    <Palette className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                    <div>
                      <span className="text-xs text-muted-foreground block">Logos & Icons</span>
                      <span className="text-sm text-foreground">{visual_analysis.logos_and_icons}</span>
                    </div>
                  </div>
                )}
                {visual_analysis.layout_style && (
                  <div className="flex items-start gap-2">
                    <Layout className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                    <div>
                      <span className="text-xs text-muted-foreground block">Layout Style</span>
                      <span className="text-sm text-foreground">{visual_analysis.layout_style}</span>
                    </div>
                  </div>
                )}
                {visual_analysis.imagery_style && (
                  <div>
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Imagery Style</span>
                    <span className="text-sm text-foreground">{visual_analysis.imagery_style}</span>
                  </div>
                )}
                {visual_analysis.mood_and_tone && (
                  <div>
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Mood & Tone</span>
                    <span className="text-sm text-foreground">{visual_analysis.mood_and_tone}</span>
                  </div>
                )}
                {visual_analysis.brand_personality && (
                  <div className="flex items-start gap-2">
                    <Sparkles className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                    <div>
                      <span className="text-xs text-muted-foreground block">Brand Personality</span>
                      <span className="text-sm text-foreground">{visual_analysis.brand_personality}</span>
                    </div>
                  </div>
                )}
                {visual_analysis.emotional_impact && (
                  <div className="flex items-start gap-2">
                    <Heart className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                    <div>
                      <span className="text-xs text-muted-foreground block">Emotional Impact</span>
                      <span className="text-sm text-foreground">{visual_analysis.emotional_impact}</span>
                    </div>
                  </div>
                )}
                {visual_analysis.visual_hierarchy && (
                  <div>
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Visual Hierarchy</span>
                    <span className="text-sm text-foreground">{visual_analysis.visual_hierarchy}</span>
                  </div>
                )}
                {visual_analysis.style_keywords && visual_analysis.style_keywords.length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1.5">Style Keywords</p>
                    <div className="flex flex-wrap gap-1.5">
                      {visual_analysis.style_keywords.map((kw, i) => (
                        <span key={i} className="px-2.5 py-1 bg-primary/10 text-primary rounded-full text-xs font-medium">{kw}</span>
                      ))}
                    </div>
                  </div>
                )}
                {visual_analysis.key_text_detected && visual_analysis.key_text_detected.length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1.5">Key Text Detected</p>
                    <div className="flex flex-wrap gap-1.5">
                      {visual_analysis.key_text_detected.map((text, i) => (
                        <span key={i} className="px-2.5 py-1 bg-muted text-foreground rounded-full text-xs">{text}</span>
                      ))}
                    </div>
                  </div>
                )}
                {visual_analysis.suggested_use_cases && (
                  <div className="bg-muted/50 rounded-lg p-3">
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Suggested Use Cases</span>
                    <span className="text-sm text-foreground">{visual_analysis.suggested_use_cases}</span>
                  </div>
                )}
              </div>
            </Section>
          )}

          {/* Topics */}
          {synthesis?.key_topics && synthesis.key_topics.length > 0 && (
            <Section title="Key Topics" icon={Lightbulb} defaultOpen={false}>
              <div className="flex flex-wrap gap-1.5">
                {synthesis.key_topics.map((topic, i) => (
                  <span key={i} className="px-2.5 py-1 bg-muted text-foreground rounded-full text-xs">{topic}</span>
                ))}
              </div>
            </Section>
          )}

          {/* Actionable Takeaways */}
          {synthesis?.actionable_takeaways && synthesis.actionable_takeaways.length > 0 && (
            <Section title="Actionable Takeaways" icon={Target} defaultOpen={false}>
              <ul className="space-y-1.5">
                {synthesis.actionable_takeaways.map((takeaway, i) => (
                  <li key={i} className="text-sm text-foreground flex items-start gap-2">
                    <span className="text-primary mt-1">&#8226;</span>{takeaway}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {/* Recommendations */}
          {synthesis?.recommendations && synthesis.recommendations.length > 0 && (
            <Section title="Recommendations" icon={MessageSquare} defaultOpen={false}>
              <ul className="space-y-1.5">
                {synthesis.recommendations.map((rec, i) => (
                  <li key={i} className="text-sm text-foreground flex items-start gap-2">
                    <span className="text-primary mt-1">&#8226;</span>{rec}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {/* Extracted Text */}
          {text_content && (
            <Section title="Extracted Text" icon={FileText} defaultOpen={false}>
              <div className="space-y-2">
                {text_stats && (
                  <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                    <span>{text_stats.words.toLocaleString()} words</span>
                    <span>{text_stats.characters.toLocaleString()} characters</span>
                  </div>
                )}
                <p className="text-sm text-foreground/80 leading-relaxed whitespace-pre-wrap max-h-64 overflow-y-auto scrollbar-thin">
                  {text_content}
                </p>
              </div>
            </Section>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-border flex items-center justify-between">
          <span className="text-xs text-muted-foreground">
            Analyzed {new Date(analysis.analyzed_at).toLocaleDateString()}
          </span>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-muted text-foreground rounded-lg text-sm font-medium hover:bg-muted/80 transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
