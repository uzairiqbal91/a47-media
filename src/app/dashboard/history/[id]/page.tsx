import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { FinalContentVersionedDisplay } from '@/components/history/FinalContentVersionedDisplay'
import { signDisplayLinks } from '@/lib/storage/sign-display-links'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'

interface PageProps {
  params: Promise<{ id: string }>
}

export default async function HistoryDetailPage({ params }: PageProps) {
  const { id: runId } = await params
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  const { data: run, error: runError } = await supabase
    .from('runs')
    .select(`
      *,
      news!runs_news_id_fkey (
        news_id,
        title,
        summary,
        category,
        date
      ),
      lens_versions!runs_lens_version_id_fkey (
        id,
        json_payload,
        is_definitive,
        lenses!lens_versions_lens_id_fkey (
          id,
          name,
          archived_at
        )
      ),
      format_specs!runs_format_spec_id_fkey (
        id,
        spec_name,
        format,
        spec_details
      )
    `)
    .eq('id', runId)
    .eq('publisher_id', user.id)
    .single()

  if (runError || !run) {
    notFound()
  }

  const { data: artifacts } = await supabase
    .from('artifacts')
    .select('*')
    .eq('run_id', runId)
    .eq('is_active', true)
    .order('created_at', { ascending: true })

  const { data: rawContentVersions } = await supabase
    .from('content_outputs')
    .select('*')
    .eq('run_id', runId)
    .order('version_number', { ascending: false })

  // Refresh audio signed URLs where present (signed URLs expire after 1 hour)
  const hasAudioFiles = !!rawContentVersions?.some(version => version.audio_file?.storage_path)
  const serviceClient = await createServiceClient()
  const signedContentVersions = await Promise.all((rawContentVersions || []).map(async (version) => {
    let audioFile = version.audio_file || null
    // ENG-2367: the row is its owner's to edit, so only their own file is signed.
    if (ownedStoragePath(user.id, audioFile?.storage_path) && hasAudioFiles) {
      const { data: signedUrlData } = await serviceClient.storage
        .from('audio-files')
        .createSignedUrl(audioFile.storage_path, 3600)
      if (signedUrlData?.signedUrl) {
        audioFile = { ...audioFile, file_url: signedUrlData.signedUrl }
      }
    }
    return { ...version, audio_file: audioFile }
  }))

  const cloneCoordinate = (voiceId: unknown) =>
    typeof voiceId === 'string' && voiceId.startsWith('clone:') ? voiceId.slice('clone:'.length) : null
  const cloneCoordinates = Array.from(new Set(signedContentVersions.flatMap((version) => [
    cloneCoordinate(version.audio_file?.voice_id),
    cloneCoordinate(version.audio_file?.guest_voice_id),
  ]).filter((id): id is string => Boolean(id))))
  const cloneNameByCoordinate = new Map<string, string>()
  if (cloneCoordinates.length > 0) {
    const { data: clonedVoices } = await serviceClient
      .from('cloned_voices')
      .select('name, dashscope_voice_id')
      .eq('publisher_id', user.id)
      .in('dashscope_voice_id', cloneCoordinates)
    for (const voice of clonedVoices ?? []) {
      if (voice.dashscope_voice_id && voice.name) {
        cloneNameByCoordinate.set(voice.dashscope_voice_id, voice.name)
      }
    }
  }
  const safeVoiceLabel = (voiceId: unknown) => {
    const coordinate = cloneCoordinate(voiceId)
    if (!coordinate) return voiceId
    const name = cloneNameByCoordinate.get(coordinate)
    return name ? `Cloned (${name})` : 'Cloned voice'
  }
  const labelledVersions = signedContentVersions.map((version) => version.audio_file
    ? {
        ...version,
        audio_file: {
          ...version.audio_file,
          voice_id: safeVoiceLabel(version.audio_file.voice_id),
          guest_voice_id: safeVoiceLabel(version.audio_file.guest_voice_id),
        },
      }
    : version)
  // ENG-588 step 2 — the slides, hero and article-body pictures go to the browser as 1-hour signed
  // links, minted after the owner check above and only for objects in this run's own folders (the
  // `A47` and `hero-images` buckets are going private). Nothing signed is stored; the screen fetches
  // again before they expire.
  const contentVersions = await signDisplayLinks(serviceClient, labelledVersions, {
    runIds: [run.id as string],
    articleField: 'content',
  })

  const anglesArtifact = artifacts?.find(a => a.artifact_type === 'angles')
  const stylesArtifact = artifacts?.find(a => a.artifact_type === 'styles')
  const storyboardArtifact = artifacts?.find(a => a.artifact_type === 'storyboard')

  const angleMenu = anglesArtifact?.content?.angle_menu || []
  const styleOptions = stylesArtifact?.content?.story_style_options || []
  const storyboard = storyboardArtifact?.content

  const article = run.news as any
  const lensVersion = run.lens_versions as any
  const lens = lensVersion?.lenses
  const lensPayload = lensVersion?.json_payload
  const format = run.format_specs as any

  const selectedAngle = angleMenu[run.selected_angle_index] || null
  const selectedStyle = styleOptions[run.selected_style_index] || null

  const getLensDescription = (payload: any): string => {
    if (!payload) return 'No description available'
    const brandVoice = payload.brand_voice || payload.brandVoice || ''
    if (!brandVoice) {
      const firstSection = Object.values(payload)[0]
      if (typeof firstSection === 'string') {
        return firstSection.split(' ').slice(0, 30).join(' ') + (firstSection.split(' ').length > 30 ? '...' : '')
      }
      return 'No description available'
    }
    return brandVoice.split(' ').slice(0, 30).join(' ') + (brandVoice.split(' ').length > 30 ? '...' : '')
  }

  const lensDescription = getLensDescription(lensPayload)

  return (
    <div className="max-w-5xl mx-auto">
      <div className="mb-8">
        <Link
          href="/mission-control"
          className="inline-flex items-center gap-2 text-muted-foreground hover:text-primary transition-colors mb-4"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to Library
        </Link>
        <h1 className="text-3xl font-bold text-foreground mb-2">
          Content Details
        </h1>
        <div className="flex items-center gap-3">
          <p className="text-muted-foreground">
            {new Date(run.completed_at || run.created_at).toLocaleDateString('en-US', {
              month: 'long',
              day: 'numeric',
              year: 'numeric',
              hour: 'numeric',
              minute: 'numeric',
            })}
          </p>
          {run.automation_id && (
            <span className="px-2 py-0.5 bg-editorial-callout text-editorial-teal rounded-lg text-xs font-medium">
              Automated
            </span>
          )}
        </div>
      </div>

      <div className="rounded-lg border bg-card p-6 mb-6">
        <div className="flex items-start justify-between mb-4">
          <h2 className="text-xl font-bold text-foreground">Source Article</h2>
          {article?.category && (
            <span className="px-3 py-1 bg-muted text-foreground rounded-lg text-sm font-medium">
              {article.category}
            </span>
          )}
        </div>
        <h3 className="text-lg font-semibold text-foreground mb-2">
          {article?.title || 'Untitled Article'}
        </h3>
        {article?.summary && (
          <p className="text-muted-foreground text-sm">{article.summary}</p>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
        <div className="rounded-lg border bg-card p-5">
          <div className="flex items-center gap-2 mb-3">
            <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
            </svg>
            <h2 className="text-sm font-bold text-foreground">House Lens</h2>
          </div>
          <p className="text-foreground font-semibold mb-2">
            {lens?.name || 'Unknown Lens'}
            {lens?.archived_at && (
              <span className="ml-2 text-xs font-normal text-muted-foreground">(Archived)</span>
            )}
          </p>
          <p className="text-xs text-muted-foreground leading-relaxed">{lensDescription}</p>
        </div>

        <div className="rounded-lg border bg-card p-5">
          <div className="flex items-center gap-2 mb-3">
            <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 4v16M17 4v16M3 8h4m10 0h4M3 12h18M3 16h4m10 0h4M4 20h16a1 1 0 001-1V5a1 1 0 00-1-1H4a1 1 0 00-1 1v14a1 1 0 001 1z" />
            </svg>
            <h2 className="text-sm font-bold text-foreground">Output Format</h2>
          </div>
          <p className="text-foreground font-semibold mb-1">{format?.spec_name || 'Unknown Format'}</p>
          <p className="text-xs text-muted-foreground">{format?.format}</p>
        </div>

        <details className="rounded-lg border bg-card group">
          <summary className="p-5 cursor-pointer list-none">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <svg className="w-5 h-5 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
                <h2 className="text-sm font-bold text-foreground">Selected Angle</h2>
              </div>
              <svg className="w-4 h-4 text-muted-foreground/60 transition-transform group-open:rotate-180" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </div>
            {selectedAngle && (
              <p className="text-foreground font-semibold mt-2 text-sm">{selectedAngle.angle_title || selectedAngle.title}</p>
            )}
          </summary>
          <div className="px-5 pb-5 pt-0">
            {selectedAngle ? (
              <>
                <p className="text-xs text-muted-foreground leading-relaxed mb-3">
                  {selectedAngle.one_sentence_thesis || selectedAngle.description || 'No description'}
                </p>
                {selectedAngle.key_focus && Array.isArray(selectedAngle.key_focus) && (
                  <div className="mb-3">
                    <p className="text-xs font-semibold text-muted-foreground mb-1">Key Focus:</p>
                    <ul className="text-xs text-muted-foreground space-y-1">
                      {selectedAngle.key_focus.map((focus: string, i: number) => (
                        <li key={i} className="flex items-start gap-1">
                          <span className="text-muted-foreground">•</span>
                          <span>{focus}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {selectedAngle.angle_type && (
                  <span className="inline-block px-2 py-0.5 bg-editorial-callout text-editorial-teal rounded text-xs font-medium">
                    {selectedAngle.angle_type}
                  </span>
                )}
              </>
            ) : (
              <p className="text-muted-foreground text-sm">No angle selected</p>
            )}
          </div>
        </details>

        <details className="rounded-lg border bg-card group">
          <summary className="p-5 cursor-pointer list-none">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <svg className="w-5 h-5 text-teal-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
                </svg>
                <h2 className="text-sm font-bold text-foreground">Narrative Framework</h2>
              </div>
              <svg className="w-4 h-4 text-muted-foreground/60 transition-transform group-open:rotate-180" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </div>
            {/* New runs: show framework from storyboard */}
            {storyboard?.narrative_framework?.name && (
              <p className="text-foreground font-semibold mt-2 text-sm">{storyboard.narrative_framework.name}</p>
            )}
            {/* Legacy runs: show style from artifact */}
            {!storyboard?.narrative_framework?.name && selectedStyle && (
              <p className="text-foreground font-semibold mt-2 text-sm">{selectedStyle.story_style || selectedStyle.name}</p>
            )}
          </summary>
          <div className="px-5 pb-5 pt-0">
            {/* New runs: show framework rationale */}
            {storyboard?.narrative_framework ? (
              <div className="text-xs text-muted-foreground leading-relaxed">
                <p>{storyboard.narrative_framework.rationale}</p>
              </div>
            ) : selectedStyle ? (
              <>
                <div className="text-xs text-muted-foreground leading-relaxed mb-3">
                  {Array.isArray(selectedStyle.description) ? (
                    <ul className="space-y-1">
                      {selectedStyle.description.map((point: string, i: number) => (
                        <li key={i} className="flex items-start gap-1">
                          <span className="text-teal-500">•</span>
                          <span>{point}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>{selectedStyle.description || 'No description'}</p>
                  )}
                </div>
                {selectedStyle.why_this_works && (
                  <div className="mb-3">
                    <p className="text-xs font-semibold text-muted-foreground mb-1">Why this works:</p>
                    <div className="text-xs text-muted-foreground">
                      {Array.isArray(selectedStyle.why_this_works) ? (
                        <ul className="space-y-1">
                          {selectedStyle.why_this_works.map((point: string, i: number) => (
                            <li key={i} className="flex items-start gap-1">
                              <span className="text-teal-500">•</span>
                              <span>{point}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p>{selectedStyle.why_this_works}</p>
                      )}
                    </div>
                  </div>
                )}
                {selectedStyle.is_recommended && (
                  <span className="inline-block px-2 py-0.5 bg-teal-50 text-teal-700 rounded text-xs font-medium">
                    Recommended
                  </span>
                )}
              </>
            ) : (
              <p className="text-muted-foreground text-sm">No narrative framework available</p>
            )}
          </div>
        </details>
      </div>

      {storyboard && (
        <details className="rounded-lg border bg-card mb-6 group">
          <summary className="p-6 cursor-pointer list-none flex items-center justify-between hover:bg-white/20 rounded-2xl transition-colors">
            <div className="flex items-center gap-3">
              <svg className="w-6 h-6 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h2a2 2 0 002-2M9 7a2 2 0 012-2h2a2 2 0 012 2m0 10V7m0 10a2 2 0 002 2h2a2 2 0 002-2V7a2 2 0 00-2-2h-2a2 2 0 00-2 2" />
              </svg>
              <h2 className="text-xl font-bold text-foreground">Storyboard</h2>
            </div>
            <svg className="w-5 h-5 text-muted-foreground transition-transform group-open:rotate-180" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </summary>
          <div className="px-6 pb-6 pt-2">
            {/* Narrative Strategy */}
            {storyboard.narrative_strategy && Array.isArray(storyboard.narrative_strategy) && (
              <div className="mb-4 p-4 bg-primary/5 rounded-xl border border-primary/20">
                <h4 className="font-semibold text-foreground mb-2 text-sm">Narrative Strategy</h4>
                <ul className="text-foreground text-sm space-y-1">
                  {storyboard.narrative_strategy.map((point: string, i: number) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="text-primary">•</span>
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Video Storyboard - video_structure.acts */}
            {storyboard.video_structure?.acts && Array.isArray(storyboard.video_structure.acts) && (
              <div className="space-y-4">
                {storyboard.video_structure.acts.map((act: any, actIndex: number) => (
                  <div key={actIndex} className="border border-border rounded-xl overflow-hidden">
                    <div className="bg-editorial-callout px-4 py-2 border-b border-border">
                      <div className="flex items-center justify-between">
                        <h4 className="font-semibold text-foreground">{act.act_name || `Act ${actIndex + 1}`}</h4>
                        {act.timing && <span className="text-xs text-muted-foreground font-mono">{act.timing}</span>}
                      </div>
                    </div>
                    <div className="p-4 space-y-3">
                      {act.beats?.map((beat: any, beatIndex: number) => (
                        <div key={beatIndex} className="p-3 bg-muted/50 rounded-lg">
                          <div className="flex items-start gap-3">
                            <div className="flex-shrink-0 w-7 h-7 rounded-full bg-muted text-muted-foreground flex items-center justify-center font-bold text-xs">
                              {beat.beat_number || beatIndex + 1}
                            </div>
                            <div className="flex-1 min-w-0">
                              {beat.timing && <span className="text-xs text-muted-foreground font-mono mb-1 block">{beat.timing}</span>}
                              {beat.narration && <p className="text-foreground text-sm mb-2">{beat.narration}</p>}
                              {beat.visual_description && (
                                <p className="text-xs text-muted-foreground mb-1"><span className="font-semibold">Visual:</span> {beat.visual_description}</p>
                              )}
                              {beat.shot_type && (
                                <span className="inline-block mr-2 px-2 py-0.5 bg-muted text-muted-foreground rounded text-xs">{beat.shot_type}</span>
                              )}
                              {beat.on_screen_text && (
                                <p className="text-xs text-muted-foreground mt-1"><span className="font-semibold">Text:</span> {beat.on_screen_text}</p>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Audio Storyboard - audio_structure.segments */}
            {storyboard.audio_structure?.segments && Array.isArray(storyboard.audio_structure.segments) && (
              <div className="space-y-3">
                {storyboard.audio_structure.segments.map((segment: any, index: number) => (
                  <div key={index} className="p-4 bg-muted/50 rounded-xl border">
                    <div className="flex items-start gap-3">
                      <div className="flex-shrink-0 w-8 h-8 rounded-full bg-green-100 text-green-700 flex items-center justify-center font-bold text-sm">
                        {index + 1}
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-2">
                          {segment.segment_title && (
                            <h4 className="font-semibold text-foreground">{segment.segment_title}</h4>
                          )}
                          {segment.timing && (
                            <span className="px-2 py-0.5 bg-green-50 text-green-700 rounded text-xs font-mono">{segment.timing}</span>
                          )}
                        </div>
                        {segment.script && (
                          <p className="text-foreground text-sm whitespace-pre-wrap">{segment.script}</p>
                        )}
                        {segment.pacing_cues && (
                          <p className="text-xs text-green-600 mt-2 italic">{segment.pacing_cues}</p>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Graphic Storyboard - graphic_structure.slides */}
            {storyboard.graphic_structure?.slides && Array.isArray(storyboard.graphic_structure.slides) && (
              <div className="space-y-3">
                {storyboard.graphic_structure.slides.map((slide: any, index: number) => (
                  <div key={index} className="p-4 bg-muted/50 rounded-xl border">
                    <div className="flex items-start gap-3">
                      <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold text-sm">
                        {slide.slide_number || index + 1}
                      </div>
                      <div className="flex-1">
                        {slide.headline && (
                          <h4 className="font-semibold text-foreground mb-1">{slide.headline}</h4>
                        )}
                        {slide.body_text && (
                          <p className="text-foreground text-sm mb-2">{slide.body_text}</p>
                        )}
                        {slide.visual_description && (
                          <p className="text-xs text-muted-foreground"><span className="font-semibold">Visual:</span> {slide.visual_description}</p>
                        )}
                        {slide.layout_notes && (
                          <p className="text-xs text-muted-foreground/60 mt-1 italic">{slide.layout_notes}</p>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Text Storyboard - text_structure */}
            {storyboard.text_structure && (
              <div className="space-y-3">
                {storyboard.text_structure.introduction && (
                  <div className="p-4 bg-blue-50 rounded-xl border border-blue-200">
                    <h4 className="font-semibold text-blue-900 mb-2">Introduction</h4>
                    {storyboard.text_structure.introduction.hook && (
                      <p className="text-blue-800 text-sm mb-1"><span className="font-semibold">Hook:</span> {storyboard.text_structure.introduction.hook}</p>
                    )}
                    {storyboard.text_structure.introduction.stakes && (
                      <p className="text-blue-800 text-sm mb-1"><span className="font-semibold">Stakes:</span> {storyboard.text_structure.introduction.stakes}</p>
                    )}
                    {storyboard.text_structure.introduction.preview && (
                      <p className="text-blue-800 text-sm"><span className="font-semibold">Preview:</span> {storyboard.text_structure.introduction.preview}</p>
                    )}
                  </div>
                )}
                {storyboard.text_structure.sections?.map((section: any, index: number) => (
                  <div key={index} className="p-4 bg-muted/50 rounded-xl border">
                    <div className="flex items-start gap-3">
                      <div className="flex-shrink-0 w-8 h-8 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-sm">
                        {index + 1}
                      </div>
                      <div className="flex-1">
                        {section.section_title && (
                          <h4 className="font-semibold text-foreground mb-2">{section.section_title}</h4>
                        )}
                        {section.outline && Array.isArray(section.outline) && (
                          <ul className="text-foreground text-sm space-y-1">
                            {section.outline.map((point: string, i: number) => (
                              <li key={i} className="flex items-start gap-2">
                                <span className="text-blue-500">•</span>
                                <span>{point}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
                {storyboard.text_structure.conclusion && (
                  <div className="p-4 bg-blue-50 rounded-xl border border-blue-200">
                    <h4 className="font-semibold text-blue-900 mb-2">Conclusion</h4>
                    {storyboard.text_structure.conclusion.summary && (
                      <p className="text-blue-800 text-sm mb-1">{storyboard.text_structure.conclusion.summary}</p>
                    )}
                    {storyboard.text_structure.conclusion.cta && (
                      <p className="text-blue-700 text-sm font-semibold mt-2">CTA: {storyboard.text_structure.conclusion.cta}</p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Fallback - show formatted content if no recognized structure */}
            {!storyboard.video_structure?.acts &&
             !storyboard.audio_structure?.segments &&
             !storyboard.graphic_structure?.slides &&
             !storyboard.text_structure && (
              <div className="space-y-3">
                {/* Try to render any array-like content intelligently */}
                {Object.entries(storyboard).filter(([key, value]) =>
                  Array.isArray(value) && key !== 'narrative_strategy' && key !== 'audience_starting_point'
                ).map(([key, value]: [string, any]) => (
                  <div key={key}>
                    <h4 className="font-semibold text-foreground mb-2 capitalize">{key.replace(/_/g, ' ')}</h4>
                    <div className="space-y-2">
                      {value.map((item: any, i: number) => (
                        <div key={i} className="p-3 bg-muted/50 rounded-lg border">
                          {typeof item === 'string' ? (
                            <p className="text-foreground text-sm">{item}</p>
                          ) : (
                            <div className="text-sm">
                              {Object.entries(item).map(([k, v]: [string, any]) => (
                                <p key={k} className="text-foreground">
                                  <span className="font-semibold text-muted-foreground capitalize">{k.replace(/_/g, ' ')}:</span>{' '}
                                  {typeof v === 'string' ? v : JSON.stringify(v)}
                                </p>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
                {/* If still nothing rendered, show JSON */}
                {Object.entries(storyboard).filter(([key, value]) =>
                  Array.isArray(value) && key !== 'narrative_strategy' && key !== 'audience_starting_point'
                ).length === 0 && (
                  <pre className="text-xs text-muted-foreground bg-muted/50 p-4 rounded-xl overflow-auto max-h-96">
                    {JSON.stringify(storyboard, null, 2)}
                  </pre>
                )}
              </div>
            )}
          </div>
        </details>
      )}

      <details className="rounded-lg border bg-card mb-6 group" open>
        <summary className="p-6 cursor-pointer list-none flex items-center justify-between hover:bg-white/20 rounded-2xl transition-colors">
          <div className="flex items-center gap-3">
            <svg className="w-6 h-6 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
            <h2 className="text-xl font-bold text-foreground">Final Content</h2>
          </div>
          <svg className="w-5 h-5 text-muted-foreground transition-transform group-open:rotate-180" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </summary>
        <div className="px-6 pb-6 pt-2">
          <FinalContentVersionedDisplay
            versions={contentVersions}
            formatSpecName={format?.spec_name || ''}
            formatCategory={format?.format || undefined}
            runId={runId}
            articleTitle={article?.title || null}
            articleSummary={article?.summary || null}
            articleCategory={article?.category || null}
          />
        </div>
      </details>

      <div className="flex items-center justify-between">
        <Link
          href="/mission-control"
          className="inline-flex items-center gap-2 px-6 py-3 bg-card border-2 border text-foreground rounded-xl font-semibold hover:border-primary hover:text-primary transition-all"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to Library
        </Link>

        <Link
          href="/dashboard/ai-videos"
          className="inline-flex items-center gap-2 px-6 py-3 bg-primary text-white rounded-xl font-semibold hover:bg-primary/90 transition-all"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
          </svg>
          Create New Content
        </Link>
      </div>
    </div>
  )
}
