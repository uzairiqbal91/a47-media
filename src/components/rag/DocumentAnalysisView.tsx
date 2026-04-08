'use client'

import { useState } from 'react'
import {
  X,
  FileText,
  Image,
  Presentation,
  Globe,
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
  Compass,
  Instagram,
  Camera,
  ShoppingBag,
  Wand2,
} from 'lucide-react'
import type { DocumentAnalysis, DocumentVisualAnalysis, SocialPostVisualAnalysis } from '@/types/brand-rag'

interface DocumentAnalysisViewProps {
  analysis: DocumentAnalysis
  onClose: () => void
}

const FILE_TYPE_LABELS: Record<string, { label: string; icon: typeof FileText }> = {
  pdf: { label: 'PDF Document', icon: FileText },
  docx: { label: 'Word Document', icon: FileText },
  pptx: { label: 'PowerPoint', icon: Presentation },
  image: { label: 'Image', icon: Image },
  url: { label: 'Web Page', icon: Globe },
}

/** Detect if this analysis is from a social media post (different vision schema) */
function isSocialPostAnalysis(analysis: DocumentAnalysis): boolean {
  return analysis.synthesis?.document_type === 'social_media_post'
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
  const { synthesis, visual_analysis, text_content, text_stats, recreation_prompts } = analysis
  const fileConfig = FILE_TYPE_LABELS[analysis.file_type] || FILE_TYPE_LABELS.pdf
  const FileIcon = fileConfig.icon
  const isPost = isSocialPostAnalysis(analysis)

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
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Voice &amp; Tone</span>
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

          {/* ── Social Post Visual Analysis (Instagram / Facebook posts) ── */}
          {visual_analysis && isPost && (() => {
            const va = visual_analysis as SocialPostVisualAnalysis
            const products = va.products_detected || []
            const signals = va.visual_brand_signals || {}
            return (
              <Section title="Post Visual Analysis" icon={Camera}>
                <div className="space-y-4">
                  {/* Post type */}
                  {va.post_type && (
                    <div className="flex items-center gap-2">
                      <Instagram className="w-3.5 h-3.5 text-muted-foreground" />
                      <span className="text-xs font-medium text-muted-foreground">Post Type:</span>
                      <span className="px-2.5 py-0.5 bg-primary/10 text-primary rounded-full text-xs font-medium">
                        {va.post_type.replace(/_/g, ' ')}
                      </span>
                    </div>
                  )}

                  {/* Products detected */}
                  {products.length > 0 && (
                    <div>
                      <div className="flex items-center gap-1.5 mb-2">
                        <ShoppingBag className="w-3.5 h-3.5 text-muted-foreground" />
                        <span className="text-xs font-medium text-muted-foreground">Products Detected</span>
                      </div>
                      <div className="space-y-2">
                        {products.map((p, i) => (
                          <div key={i} className="bg-muted/50 rounded-lg p-3 text-sm space-y-1">
                            <div className="font-medium text-foreground">{p.product}</div>
                            {p.category && <div className="text-xs text-muted-foreground">Category: {p.category}</div>}
                            {p.how_presented && (
                              <div className="text-xs text-foreground/80">
                                <span className="font-medium">How shown:</span> {p.how_presented}
                              </div>
                            )}
                            {p.presentation_style && (
                              <span className="inline-block px-2 py-0.5 bg-primary/10 text-primary rounded-full text-xs">
                                {p.presentation_style.replace(/_/g, ' ')}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Visual mood */}
                  {va.visual_mood && (
                    <div className="bg-muted/50 rounded-lg p-3">
                      <span className="text-xs font-medium text-muted-foreground block mb-0.5">Visual Mood</span>
                      <span className="text-sm text-foreground italic">{va.visual_mood}</span>
                    </div>
                  )}

                  {/* Visual brand signals */}
                  {Object.keys(signals).length > 0 && (
                    <div className="space-y-2">
                      {signals.photography_style && (
                        <div className="flex items-start gap-2">
                          <Camera className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                          <div>
                            <span className="text-xs text-muted-foreground block">Photography Style</span>
                            <span className="text-sm text-foreground">
                              {signals.photography_style}{signals.lighting ? ` · ${signals.lighting}` : ''}
                            </span>
                          </div>
                        </div>
                      )}
                      {signals.composition && (
                        <div className="flex items-start gap-2">
                          <Layout className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                          <div>
                            <span className="text-xs text-muted-foreground block">Composition</span>
                            <span className="text-sm text-foreground">{signals.composition}</span>
                          </div>
                        </div>
                      )}
                      {signals.dominant_colors && (signals.dominant_colors as string[]).length > 0 && (
                        <div>
                          <span className="text-xs font-medium text-muted-foreground block mb-1.5">Dominant Colors</span>
                          <div className="flex flex-wrap gap-1.5">
                            {(signals.dominant_colors as string[]).map((c: string, i: number) => (
                              <span key={i} className="px-2.5 py-1 bg-muted text-foreground rounded-full text-xs">{c}</span>
                            ))}
                          </div>
                        </div>
                      )}
                      {signals.text_overlays && (signals.text_overlays as string[]).length > 0 && (
                        <div>
                          <span className="text-xs font-medium text-muted-foreground block mb-1.5">Text in Image</span>
                          <div className="flex flex-wrap gap-1.5">
                            {(signals.text_overlays as string[]).map((t: string, i: number) => (
                              <span key={i} className="px-2.5 py-1 bg-muted text-foreground rounded-full text-xs">&ldquo;{t}&rdquo;</span>
                            ))}
                          </div>
                        </div>
                      )}
                      {signals.brand_marks && (
                        <div className="flex items-start gap-2">
                          <Palette className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                          <div>
                            <span className="text-xs text-muted-foreground block">Brand Marks</span>
                            <span className="text-sm text-foreground">{signals.brand_marks}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Target audience signal */}
                  {va.target_audience_signal && (
                    <div className="flex items-start gap-2">
                      <Target className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                      <div>
                        <span className="text-xs text-muted-foreground block">Target Audience Signal</span>
                        <span className="text-sm text-foreground">{va.target_audience_signal}</span>
                      </div>
                    </div>
                  )}

                  {/* Content strategy signal */}
                  {va.content_strategy_signal && (
                    <div className="bg-muted/50 rounded-lg p-3">
                      <span className="text-xs font-medium text-muted-foreground block mb-0.5">Content Strategy Signal</span>
                      <span className="text-sm text-foreground">{va.content_strategy_signal}</span>
                    </div>
                  )}

                  {/* Key observations */}
                  {va.key_observations && (va.key_observations as string[]).length > 0 && (
                    <div>
                      <span className="text-xs font-medium text-muted-foreground block mb-1.5">Key Observations</span>
                      <ul className="space-y-1">
                        {(va.key_observations as string[]).map((obs: string, i: number) => (
                          <li key={i} className="text-sm text-foreground flex items-start gap-2">
                            <span className="text-primary mt-1">&#8226;</span>{obs}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Actionable insights */}
                  {va.actionable_insights && (va.actionable_insights as string[]).length > 0 && (
                    <div>
                      <span className="text-xs font-medium text-muted-foreground block mb-1.5">Actionable Insights</span>
                      <ul className="space-y-1">
                        {(va.actionable_insights as string[]).map((ins: string, i: number) => (
                          <li key={i} className="text-sm text-foreground flex items-start gap-2">
                            <span className="text-primary mt-1">&#8226;</span>{ins}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </Section>
            )
          })()}

          {/* ── Standard Visual Analysis (images, PPTX) ── */}
          {visual_analysis && !isPost && (() => {
            const va = visual_analysis as DocumentVisualAnalysis
            return (
            <Section title="Visual Analysis" icon={Eye}>
              <div className="space-y-3">
                {va.description && (
                  <p className="text-sm text-foreground">{va.description}</p>
                )}
                {va.content_summary && (
                  <div className="bg-muted/50 rounded-lg p-3">
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Content Summary</span>
                    <span className="text-sm text-foreground">{va.content_summary}</span>
                  </div>
                )}
                {va.brand_colors && va.brand_colors.length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1.5">Brand Colors</p>
                    <div className="flex flex-wrap gap-2">
                      {va.brand_colors.map((color, i) => (
                        <div key={i} className="flex items-center gap-1.5">
                          <div className="w-6 h-6 rounded-md border border-border" style={{ backgroundColor: color }} />
                          <span className="text-xs text-muted-foreground font-mono">{color}</span>
                        </div>
                      ))}
                    </div>
                    {va.color_analysis && (
                      <p className="text-xs text-muted-foreground mt-1.5">{va.color_analysis}</p>
                    )}
                  </div>
                )}
                {va.typography && (
                  <div className="flex items-start gap-2">
                    <Type className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                    <div>
                      <span className="text-xs text-muted-foreground block">Typography</span>
                      <span className="text-sm text-foreground">{va.typography}</span>
                    </div>
                  </div>
                )}
                {va.logos_and_icons && (
                  <div className="flex items-start gap-2">
                    <Palette className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                    <div>
                      <span className="text-xs text-muted-foreground block">Logos &amp; Icons</span>
                      <span className="text-sm text-foreground">{va.logos_and_icons}</span>
                    </div>
                  </div>
                )}
                {va.layout_style && (
                  <div className="flex items-start gap-2">
                    <Layout className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                    <div>
                      <span className="text-xs text-muted-foreground block">Layout Style</span>
                      <span className="text-sm text-foreground">{va.layout_style}</span>
                    </div>
                  </div>
                )}
                {va.imagery_style && (
                  <div>
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Imagery Style</span>
                    <span className="text-sm text-foreground">{va.imagery_style}</span>
                  </div>
                )}
                {va.mood_and_tone && (
                  <div>
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Mood &amp; Tone</span>
                    <span className="text-sm text-foreground">{va.mood_and_tone}</span>
                  </div>
                )}
                {va.brand_personality && (
                  <div className="flex items-start gap-2">
                    <Sparkles className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                    <div>
                      <span className="text-xs text-muted-foreground block">Brand Personality</span>
                      <span className="text-sm text-foreground">{va.brand_personality}</span>
                    </div>
                  </div>
                )}
                {va.emotional_impact && (
                  <div className="flex items-start gap-2">
                    <Heart className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                    <div>
                      <span className="text-xs text-muted-foreground block">Emotional Impact</span>
                      <span className="text-sm text-foreground">{va.emotional_impact}</span>
                    </div>
                  </div>
                )}
                {va.visual_hierarchy && (
                  <div>
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Visual Hierarchy</span>
                    <span className="text-sm text-foreground">{va.visual_hierarchy}</span>
                  </div>
                )}
                {va.style_keywords && va.style_keywords.length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1.5">Style Keywords</p>
                    <div className="flex flex-wrap gap-1.5">
                      {va.style_keywords.map((kw, i) => (
                        <span key={i} className="px-2.5 py-1 bg-primary/10 text-primary rounded-full text-xs font-medium">{kw}</span>
                      ))}
                    </div>
                  </div>
                )}
                {va.key_text_detected && va.key_text_detected.length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1.5">Key Text Detected</p>
                    <div className="flex flex-wrap gap-1.5">
                      {va.key_text_detected.map((text, i) => (
                        <span key={i} className="px-2.5 py-1 bg-muted text-foreground rounded-full text-xs">{text}</span>
                      ))}
                    </div>
                  </div>
                )}
                {va.suggested_use_cases && (
                  <div className="bg-muted/50 rounded-lg p-3">
                    <span className="text-xs font-medium text-muted-foreground block mb-0.5">Suggested Use Cases</span>
                    <span className="text-sm text-foreground">{va.suggested_use_cases}</span>
                  </div>
                )}
              </div>
            </Section>
            )
          })()}

          {/* Recreation Prompts (AI-generated from visual analysis) */}
          {recreation_prompts && (recreation_prompts.image_prompt || recreation_prompts.video_prompt) && (
            <Section title="Recreation Prompts" icon={Wand2}>
              <div className="space-y-3">
                {recreation_prompts.image_prompt && (
                  <div className="bg-muted/50 rounded-lg p-3">
                    <span className="text-xs font-medium text-muted-foreground block mb-1">Image Prompt</span>
                    <p className="text-sm text-foreground leading-relaxed">{recreation_prompts.image_prompt}</p>
                  </div>
                )}
                {recreation_prompts.video_prompt && (
                  <div className="bg-muted/50 rounded-lg p-3">
                    <span className="text-xs font-medium text-muted-foreground block mb-1">Video Prompt</span>
                    <p className="text-sm text-foreground leading-relaxed">{recreation_prompts.video_prompt}</p>
                  </div>
                )}
                <p className="text-xs text-muted-foreground italic">
                  These prompts are stored in the vector database and will be used as style reference when generating social posts.
                </p>
              </div>
            </Section>
          )}

          {/* Topics */}
          {synthesis?.key_topics && synthesis.key_topics.length > 0 && (
            <Section title="Key Topics" icon={Compass} defaultOpen={false}>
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
