'use client'

import { useState } from 'react'
import {
  X,
  Play,
  Clock,
  Eye,
  User,
  Palette,
  FileText,
  Lightbulb,
  Quote,
  ChevronDown,
  ChevronUp,
  Star,
  Film,
  MessageSquare,
  Headphones,
  LayoutList,
  Mic,
  Music,
  Volume2,
  Zap,
  Monitor,
} from 'lucide-react'
import type { YouTubeAnalysis } from '@/types/brand-rag'

interface YouTubeAnalysisViewProps {
  analysis: YouTubeAnalysis
  onClose: () => void
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

function Section({ title, icon: Icon, children, defaultOpen = true }: {
  title: string
  icon: typeof Play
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

export function YouTubeAnalysisView({ analysis, onClose }: YouTubeAnalysisViewProps) {
  const { metadata, transcript, visual_analysis, synthesis } = analysis

  const wordCount = transcript?.text ? transcript.text.split(/\s+/).filter(Boolean).length : 0
  const estimatedDurationMin = wordCount > 0 ? Math.round(wordCount / 150) : 0

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="bg-card rounded-2xl shadow-xl max-w-3xl w-full max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-start gap-4 p-6 border-b border-border">
          {metadata.thumbnail && (
            <img
              src={metadata.thumbnail}
              alt={metadata.title}
              className="w-32 h-20 object-cover rounded-lg shrink-0"
            />
          )}
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-semibold text-foreground line-clamp-2">{metadata.title}</h2>
            <div className="flex items-center gap-4 mt-1.5 text-xs text-muted-foreground">
              {metadata.channel && (
                <span className="flex items-center gap-1"><User className="w-3 h-3" />{metadata.channel}</span>
              )}
              {metadata.duration > 0 && (
                <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{formatDuration(metadata.duration)}</span>
              )}
              {metadata.view_count > 0 && (
                <span className="flex items-center gap-1"><Eye className="w-3 h-3" />{metadata.view_count.toLocaleString()} views</span>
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

          {/* Content Analysis */}
          {synthesis?.content_analysis && (
            <Section title="Content Analysis" icon={Lightbulb}>
              <div className="space-y-3">
                {(synthesis.content_analysis.main_topics?.length ?? 0) > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1.5">Topics</p>
                    <div className="flex flex-wrap gap-1.5">
                      {synthesis.content_analysis.main_topics!.map((topic: string, i: number) => (
                        <span key={i} className="px-2.5 py-1 bg-muted text-foreground rounded-full text-xs">{topic}</span>
                      ))}
                    </div>
                  </div>
                )}
                {(synthesis.content_analysis.key_points?.length ?? 0) > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1.5">Key Points</p>
                    <ul className="space-y-1">
                      {synthesis.content_analysis.key_points!.map((point: string, i: number) => (
                        <li key={i} className="text-sm text-foreground flex items-start gap-2">
                          <span className="text-primary mt-1">&#8226;</span>{point}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="flex gap-6 text-sm">
                  {synthesis.content_analysis.content_type && (
                    <div><span className="text-xs text-muted-foreground">Type:</span> <span className="text-foreground">{synthesis.content_analysis.content_type}</span></div>
                  )}
                  {synthesis.content_analysis.tone && (
                    <div><span className="text-xs text-muted-foreground">Tone:</span> <span className="text-foreground">{synthesis.content_analysis.tone}</span></div>
                  )}
                  {synthesis.content_analysis.target_audience && (
                    <div><span className="text-xs text-muted-foreground">Audience:</span> <span className="text-foreground">{synthesis.content_analysis.target_audience}</span></div>
                  )}
                </div>
              </div>
            </Section>
          )}

          {/* Audio & Sound Style */}
          {synthesis?.audio_style && (
            <Section title="Audio & Sound Style" icon={Headphones}>
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3 text-sm">
                  {synthesis.audio_style.music_type && (
                    <div className="flex items-start gap-2">
                      <Music className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                      <div>
                        <span className="text-xs text-muted-foreground block">Music Type</span>
                        <span className="text-foreground">{synthesis.audio_style.music_type}</span>
                      </div>
                    </div>
                  )}
                  {synthesis.audio_style.voice_style && (
                    <div className="flex items-start gap-2">
                      <Mic className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                      <div>
                        <span className="text-xs text-muted-foreground block">Voice Style</span>
                        <span className="text-foreground">{synthesis.audio_style.voice_style}</span>
                      </div>
                    </div>
                  )}
                  {synthesis.audio_style.audio_quality && (
                    <div className="flex items-start gap-2">
                      <Volume2 className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                      <div>
                        <span className="text-xs text-muted-foreground block">Audio Quality</span>
                        <span className="text-foreground">{synthesis.audio_style.audio_quality}</span>
                      </div>
                    </div>
                  )}
                  {synthesis.audio_style.speaking_pace && (
                    <div className="flex items-start gap-2">
                      <Zap className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                      <div>
                        <span className="text-xs text-muted-foreground block">Speaking Pace</span>
                        <span className="text-foreground">{synthesis.audio_style.speaking_pace}</span>
                      </div>
                    </div>
                  )}
                  {synthesis.audio_style.energy_level && (
                    <div className="flex items-start gap-2">
                      <Zap className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                      <div>
                        <span className="text-xs text-muted-foreground block">Energy Level</span>
                        <span className="text-foreground">{synthesis.audio_style.energy_level}</span>
                      </div>
                    </div>
                  )}
                  {synthesis.audio_style.background_music_usage && (
                    <div className="flex items-start gap-2">
                      <Music className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                      <div>
                        <span className="text-xs text-muted-foreground block">Background Music</span>
                        <span className="text-foreground">{synthesis.audio_style.background_music_usage}</span>
                      </div>
                    </div>
                  )}
                </div>
                {(synthesis.audio_style.sound_effects?.length ?? 0) > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1.5">Sound Effects</p>
                    <div className="flex flex-wrap gap-1.5">
                      {synthesis.audio_style.sound_effects!.map((effect: string, i: number) => (
                        <span key={i} className="px-2.5 py-1 bg-muted text-foreground rounded-full text-xs">{effect}</span>
                      ))}
                    </div>
                  </div>
                )}
                {synthesis.audio_style.audio_branding && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Audio Branding</p>
                    <p className="text-sm text-foreground">{synthesis.audio_style.audio_branding}</p>
                  </div>
                )}
              </div>
            </Section>
          )}

          {/* Visual Analysis */}
          {visual_analysis && (
            <Section title="Visual Style" icon={Film}>
              <div className="space-y-3">
                {visual_analysis.visual_style && (
                  <p className="text-sm text-foreground">{visual_analysis.visual_style}</p>
                )}
                {(visual_analysis.color_palette?.length ?? 0) > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1.5">Color Palette</p>
                    <div className="flex gap-2">
                      {visual_analysis.color_palette!.map((color: string, i: number) => (
                        <div key={i} className="flex items-center gap-1.5">
                          <div className="w-6 h-6 rounded-md border border-border" style={{ backgroundColor: color }} />
                          <span className="text-xs text-muted-foreground font-mono">{color}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {visual_analysis.composition && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Composition</p>
                    <p className="text-sm text-foreground">{visual_analysis.composition}</p>
                  </div>
                )}
                {(visual_analysis.text_overlays?.length ?? 0) > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1.5">Text Overlays</p>
                    <div className="space-y-1">
                      {visual_analysis.text_overlays!.map((overlay: { text: string; style: string; position: string }, i: number) => (
                        <div key={i} className="text-sm text-foreground flex items-start gap-2">
                          <Monitor className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                          <span>&ldquo;{overlay.text}&rdquo; — {overlay.style}, {overlay.position}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {visual_analysis.transitions && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Transitions</p>
                    <p className="text-sm text-foreground">{visual_analysis.transitions}</p>
                  </div>
                )}
                {visual_analysis.mood_and_energy && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Mood & Energy</p>
                    <p className="text-sm text-foreground">{visual_analysis.mood_and_energy}</p>
                  </div>
                )}
                {(visual_analysis.scene_types?.length ?? 0) > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1.5">Scene Types</p>
                    <div className="flex flex-wrap gap-1.5">
                      {visual_analysis.scene_types!.map((scene: { type: string; percentage: number }, i: number) => (
                        <span key={i} className="px-2.5 py-1 bg-blue-50 text-blue-700 rounded-full text-xs">
                          {scene.type} ({scene.percentage}%)
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {visual_analysis.production_quality && (
                  <div className="flex items-center gap-2">
                    <Star className="w-4 h-4 text-amber-500" />
                    <span className="text-sm text-foreground">
                      Production Quality: {visual_analysis.production_quality.score}/10
                      {visual_analysis.production_quality.notes && ` — ${visual_analysis.production_quality.notes}`}
                    </span>
                  </div>
                )}
                {visual_analysis.presenter_info && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Presenter</p>
                    <p className="text-sm text-foreground">{visual_analysis.presenter_info}</p>
                  </div>
                )}
                {visual_analysis.graphics_and_branding && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Branding</p>
                    <p className="text-sm text-foreground">{visual_analysis.graphics_and_branding}</p>
                  </div>
                )}
              </div>
            </Section>
          )}

          {/* Content Structure */}
          {synthesis?.content_structure && (
            <Section title="Content Structure" icon={LayoutList} defaultOpen={false}>
              <div className="space-y-2 text-sm">
                {synthesis.content_structure.intro_style && (
                  <div className="flex items-start gap-2">
                    <span className="text-xs font-medium text-muted-foreground bg-muted px-2 py-0.5 rounded shrink-0">Intro</span>
                    <span className="text-foreground">{synthesis.content_structure.intro_style}</span>
                  </div>
                )}
                {synthesis.content_structure.body_format && (
                  <div className="flex items-start gap-2">
                    <span className="text-xs font-medium text-muted-foreground bg-muted px-2 py-0.5 rounded shrink-0">Body</span>
                    <span className="text-foreground">{synthesis.content_structure.body_format}</span>
                  </div>
                )}
                {synthesis.content_structure.outro_style && (
                  <div className="flex items-start gap-2">
                    <span className="text-xs font-medium text-muted-foreground bg-muted px-2 py-0.5 rounded shrink-0">Outro</span>
                    <span className="text-foreground">{synthesis.content_structure.outro_style}</span>
                  </div>
                )}
                {synthesis.content_structure.call_to_action && (
                  <div className="flex items-start gap-2">
                    <span className="text-xs font-medium text-muted-foreground bg-muted px-2 py-0.5 rounded shrink-0">CTA</span>
                    <span className="text-foreground">{synthesis.content_structure.call_to_action}</span>
                  </div>
                )}
                {synthesis.content_structure.estimated_sections && (
                  <div className="flex items-start gap-2">
                    <span className="text-xs font-medium text-muted-foreground bg-muted px-2 py-0.5 rounded shrink-0">Timeline</span>
                    <span className="text-foreground">{synthesis.content_structure.estimated_sections}</span>
                  </div>
                )}
              </div>
            </Section>
          )}

          {/* Production Style */}
          {synthesis?.production_style && (
            <Section title="Production Style" icon={Palette} defaultOpen={false}>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div><span className="text-xs text-muted-foreground block">Quality</span><span className="text-foreground">{synthesis.production_style.overall_quality}</span></div>
                <div><span className="text-xs text-muted-foreground block">Format</span><span className="text-foreground">{synthesis.production_style.format}</span></div>
                <div><span className="text-xs text-muted-foreground block">Pacing</span><span className="text-foreground">{synthesis.production_style.pacing}</span></div>
                <div><span className="text-xs text-muted-foreground block">Editing</span><span className="text-foreground">{synthesis.production_style.editing_style}</span></div>
              </div>
            </Section>
          )}

          {/* Brand Elements */}
          {synthesis?.brand_elements && (
            <Section title="Brand Elements" icon={Palette} defaultOpen={false}>
              <div className="space-y-2 text-sm">
                {synthesis.brand_elements.visual_identity && (
                  <div><span className="text-xs text-muted-foreground block">Visual Identity</span><span className="text-foreground">{synthesis.brand_elements.visual_identity}</span></div>
                )}
                {synthesis.brand_elements.verbal_identity && (
                  <div><span className="text-xs text-muted-foreground block">Verbal Identity</span><span className="text-foreground">{synthesis.brand_elements.verbal_identity}</span></div>
                )}
                {synthesis.brand_elements.music_and_sound && (
                  <div><span className="text-xs text-muted-foreground block">Music & Sound</span><span className="text-foreground">{synthesis.brand_elements.music_and_sound}</span></div>
                )}
              </div>
            </Section>
          )}

          {/* Key Quotes */}
          {synthesis?.key_quotes && synthesis.key_quotes.length > 0 && (
            <Section title="Key Quotes" icon={Quote} defaultOpen={false}>
              <div className="space-y-2">
                {synthesis.key_quotes.map((quote: string, i: number) => (
                  <blockquote key={i} className="text-sm text-muted-foreground italic border-l-2 border-primary/30 pl-3">
                    &ldquo;{quote}&rdquo;
                  </blockquote>
                ))}
              </div>
            </Section>
          )}

          {/* Recommendations */}
          {synthesis?.recommendations && synthesis.recommendations.length > 0 && (
            <Section title="Recommendations" icon={MessageSquare} defaultOpen={false}>
              <ul className="space-y-1.5">
                {synthesis.recommendations.map((rec: string, i: number) => (
                  <li key={i} className="text-sm text-foreground flex items-start gap-2">
                    <span className="text-primary mt-1">&#8226;</span>{rec}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {/* Transcript */}
          {transcript?.text && (
            <Section title={`Transcript`} icon={FileText} defaultOpen={false}>
              <div className="space-y-2">
                <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                  <span>{wordCount.toLocaleString()} words</span>
                  <span>{transcript.segments?.length ?? 0} segments</span>
                  {estimatedDurationMin > 0 && (
                    <span>~{estimatedDurationMin} min speaking time</span>
                  )}
                </div>
                <p className="text-sm text-foreground/80 leading-relaxed whitespace-pre-wrap max-h-64 overflow-y-auto scrollbar-thin">
                  {transcript.text}
                </p>
              </div>
            </Section>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-border flex items-center justify-between">
          <span className="text-xs text-muted-foreground">
            Analyzed {analysis.analyzed_at ? new Date(analysis.analyzed_at).toLocaleDateString() : '—'} &middot; {analysis.frame_count ?? 0} frames extracted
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
