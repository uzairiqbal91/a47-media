'use client'

import React, { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import type { WizardData } from '@/types/wizard'
import type { Storyboard } from '@/types/database'
import { StoryboardSectionView, type StoryboardSectionData } from './right-panels/StoryboardSectionView'

interface Step6Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  nextStep: () => void
  prevStep: () => void
  onRightPanelUpdate: (content: React.ReactNode, key: string) => void
}

// -- TOC Item Type --
interface TocItem {
  id: string
  label: string
  badge?: string
  editable: boolean
}

// -- Generate TOC items from storyboard --
function getTocItems(storyboard: Storyboard, formatType: string): TocItem[] {
  const items: TocItem[] = [
    { id: 'summary', label: 'Summary', editable: false },
  ]

  if (storyboard.narrative_strategy?.length) {
    items.push({ id: 'narrative-strategy', label: 'Narrative Strategy', editable: false })
  }
  if (storyboard.audience_starting_point?.length) {
    items.push({ id: 'audience-starting-point', label: 'Audience Starting Point', editable: false })
  }

  if (formatType === 'video' && storyboard.video_structure) {
    storyboard.video_structure.acts.forEach((act, i) => {
      items.push({ id: `act-${i}`, label: act.act_name, badge: `${act.beats.length} beats`, editable: true })
    })
    if (storyboard.video_structure.retention_hooks?.length) {
      items.push({ id: 'retention-hooks', label: 'Retention Hooks', editable: false })
    }
    if (storyboard.video_structure.b_roll_opportunities?.length) {
      items.push({ id: 'b-roll', label: 'B-Roll', editable: false })
    }
  }

  if (formatType === 'audio' && storyboard.audio_structure) {
    storyboard.audio_structure.segments.forEach((seg, i) => {
      items.push({ id: `segment-${i}`, label: seg.segment_name, badge: `~${seg.duration_minutes}m`, editable: true })
    })
    if (storyboard.audio_structure.sound_design?.length) {
      items.push({ id: 'sound-design', label: 'Sound Design', editable: false })
    }
    if (storyboard.audio_structure.segue_suggestions?.length) {
      items.push({ id: 'segues', label: 'Segue Suggestions', editable: false })
    }
  }

  if (formatType === 'text' && storyboard.text_structure) {
    items.push({ id: 'text-intro', label: 'Introduction', badge: `~${storyboard.text_structure.introduction.word_count_target}w`, editable: true })
    storyboard.text_structure.sections.forEach((sec, i) => {
      items.push({ id: `text-section-${i}`, label: sec.title, badge: `~${sec.word_count_target}w`, editable: true })
    })
    items.push({ id: 'text-conclusion', label: 'Conclusion', badge: `~${storyboard.text_structure.conclusion.word_count_target}w`, editable: true })
    if (storyboard.text_structure.seo_notes?.length) {
      items.push({ id: 'seo-notes', label: 'SEO Notes', editable: false })
    }
  }

  if (formatType === 'graphic' && storyboard.graphic_structure) {
    items.push({ id: 'visual-hierarchy', label: 'Visual Hierarchy', editable: false })
    storyboard.graphic_structure.slides_or_sections.forEach((slide, i) => {
      items.push({ id: `slide-${i}`, label: `Slide ${slide.slide_number}: ${slide.section_name}`, editable: true })
    })
    items.push({ id: 'design-specs', label: 'Design Specs', editable: false })
  }

  return items
}

// -- Extract section data for StoryboardSectionView --
function getSectionData(
  sectionId: string,
  storyboard: Storyboard,
  formatType: string,
  angleName: string,
  formatName: string,
): StoryboardSectionData | null {
  if (sectionId === 'summary') {
    return {
      type: 'summary',
      angleName,
      formatName,
      frameworkName: storyboard.narrative_framework?.name || 'Auto-selected',
      frameworkRationale: storyboard.narrative_framework?.rationale,
      formatType,
    }
  }
  if (sectionId === 'narrative-strategy') {
    return { type: 'list', items: storyboard.narrative_strategy || [] }
  }
  if (sectionId === 'audience-starting-point') {
    return { type: 'list', items: storyboard.audience_starting_point || [] }
  }

  // Video
  if (sectionId.startsWith('act-') && storyboard.video_structure) {
    const i = parseInt(sectionId.split('-')[1])
    return { type: 'video-act', act: storyboard.video_structure.acts[i], actIndex: i }
  }
  if (sectionId === 'retention-hooks' && storyboard.video_structure) {
    return { type: 'supplementary', variant: 'retention-hooks', items: storyboard.video_structure.retention_hooks || [] }
  }
  if (sectionId === 'b-roll' && storyboard.video_structure) {
    return { type: 'supplementary', variant: 'b-roll', items: storyboard.video_structure.b_roll_opportunities || [] }
  }

  // Audio
  if (sectionId.startsWith('segment-') && storyboard.audio_structure) {
    const i = parseInt(sectionId.split('-')[1])
    return { type: 'audio-segment', segment: storyboard.audio_structure.segments[i], segmentIndex: i }
  }
  if (sectionId === 'sound-design' && storyboard.audio_structure) {
    return { type: 'supplementary', variant: 'sound-design', items: storyboard.audio_structure.sound_design || [] }
  }
  if (sectionId === 'segues' && storyboard.audio_structure) {
    return { type: 'supplementary', variant: 'segues', items: storyboard.audio_structure.segue_suggestions || [] }
  }

  // Text
  if (sectionId === 'text-intro' && storyboard.text_structure) {
    return { type: 'text-intro', intro: storyboard.text_structure.introduction }
  }
  if (sectionId.startsWith('text-section-') && storyboard.text_structure) {
    const i = parseInt(sectionId.split('-')[2])
    return { type: 'text-section', section: storyboard.text_structure.sections[i], sectionIndex: i }
  }
  if (sectionId === 'text-conclusion' && storyboard.text_structure) {
    return { type: 'text-conclusion', conclusion: storyboard.text_structure.conclusion }
  }
  if (sectionId === 'seo-notes' && storyboard.text_structure) {
    return { type: 'supplementary', variant: 'seo-notes', items: storyboard.text_structure.seo_notes || [] }
  }

  // Graphic
  if (sectionId === 'visual-hierarchy' && storyboard.graphic_structure) {
    return { type: 'visual-hierarchy', hierarchy: storyboard.graphic_structure.visual_hierarchy }
  }
  if (sectionId.startsWith('slide-') && storyboard.graphic_structure) {
    const i = parseInt(sectionId.split('-')[1])
    return { type: 'graphic-slide', slide: storyboard.graphic_structure.slides_or_sections[i], slideIndex: i }
  }
  if (sectionId === 'design-specs' && storyboard.graphic_structure) {
    return { type: 'design-specs', specs: storyboard.graphic_structure.design_specs }
  }

  return null
}

// -- Deep set helper (with prototype pollution guard) --
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function setDeep(obj: any, path: string, value: any) {
  const keys = path.split('.')
  if (keys.some(k => FORBIDDEN_KEYS.has(k))) return
  let current = obj
  for (let i = 0; i < keys.length - 1; i++) {
    current = current[keys[i]]
  }
  current[keys[keys.length - 1]] = value
}

export function Step6ReviewStoryboard({
  wizardData,
  updateWizardData,
  nextStep,
  prevStep,
  onRightPanelUpdate
}: Step6Props) {
  const [isGenerating, setIsGenerating] = useState(false)
  const [loadingStep, setLoadingStep] = useState(0)
  const [storyboard, setStoryboard] = useState<Storyboard | null>(wizardData.storyboard)
  const [error, setError] = useState<string | null>(null)

  // Section navigation
  const [selectedSectionId, setSelectedSectionId] = useState<string>('summary')

  // Edit state
  const [isEditing, setIsEditing] = useState(false)
  const [editedStoryboard, setEditedStoryboard] = useState<Storyboard | null>(null)

  // Version navigation state
  const [currentVersionNumber, setCurrentVersionNumber] = useState(1)
  const [totalVersions, setTotalVersions] = useState(1)
  const [allVersions, setAllVersions] = useState<any[]>([])

  // Detect format type
  const formatType = storyboard?.generation_meta?.format_type || wizardData.format?.format?.toLowerCase() || ''
  const displayStoryboard = editedStoryboard || storyboard

  // TOC items
  const tocItems = displayStoryboard ? getTocItems(displayStoryboard, formatType) : []

  // Auto-generate on mount
  useEffect(() => {
    if (!storyboard && !isGenerating && wizardData.runId) {
      generateStoryboard()
    }
  }, [])

  // Fetch versions
  useEffect(() => {
    if (wizardData.runId && !isGenerating) {
      fetchAllVersions()
    }
  }, [wizardData.runId, isGenerating])

  // Push section to right panel
  useEffect(() => {
    if (!displayStoryboard || isGenerating) return

    const angleName = wizardData.angles?.[wizardData.selectedAngle!]?.angle_title || wizardData.angles?.[wizardData.selectedAngle!]?.title || ''
    const formatName = wizardData.format?.spec_name || ''
    const sectionData = getSectionData(selectedSectionId, displayStoryboard, formatType, angleName, formatName)
    if (!sectionData) return

    const currentTocItem = tocItems.find(t => t.id === selectedSectionId)
    const currentIndex = tocItems.findIndex(t => t.id === selectedSectionId)

    onRightPanelUpdate(
      <StoryboardSectionView
        section={sectionData}
        sectionTitle={currentTocItem?.label || selectedSectionId}
        isEditing={isEditing}
        canEdit={currentTocItem?.editable || false}
        onStartEdit={handleStartEdit}
        onCancelEdit={handleCancelEdit}
        onSaveEdit={handleSaveEdit}
        onUpdateField={handleUpdateField}
        hasPrevious={currentIndex > 0}
        hasNext={currentIndex < tocItems.length - 1}
        onPrevious={() => navigateSection(-1)}
        onNext={() => navigateSection(1)}
      />,
      `storyboard-section-v${currentVersionNumber}`
    )
  }, [selectedSectionId, displayStoryboard, formatType, isEditing, currentVersionNumber, isGenerating, onRightPanelUpdate])

  // Push loading skeleton during generation
  useEffect(() => {
    if (isGenerating) {
      onRightPanelUpdate(
        <div className="p-6 space-y-4 animate-pulse">
          <div className="h-8 bg-muted rounded-lg w-3/4" />
          <div className="h-4 bg-muted rounded w-1/3" />
          <div className="h-24 bg-muted rounded-lg w-full mt-4" />
          <div className="h-20 bg-muted rounded-lg w-full" />
          <div className="h-20 bg-muted rounded-lg w-full" />
        </div>,
        'storyboard-generating'
      )
    }
  }, [isGenerating, onRightPanelUpdate])

  // -- Section Navigation --
  const navigateSection = useCallback((direction: number) => {
    const currentIndex = tocItems.findIndex(t => t.id === selectedSectionId)
    const nextIndex = currentIndex + direction
    if (nextIndex >= 0 && nextIndex < tocItems.length) {
      handleSelectSection(tocItems[nextIndex].id)
    }
  }, [tocItems, selectedSectionId])

  const handleSelectSection = useCallback((sectionId: string) => {
    if (isEditing) {
      const confirmed = window.confirm('You have unsaved changes. Discard and switch sections?')
      if (!confirmed) return
      setIsEditing(false)
      setEditedStoryboard(null)
    }
    setSelectedSectionId(sectionId)
  }, [isEditing])

  // -- Edit Handlers --
  const handleStartEdit = useCallback(() => {
    if (!storyboard) return
    setEditedStoryboard(JSON.parse(JSON.stringify(storyboard)))
    setIsEditing(true)
  }, [storyboard])

  const handleCancelEdit = useCallback(() => {
    setIsEditing(false)
    setEditedStoryboard(null)
  }, [])

  const handleUpdateField = useCallback((fieldPath: string, value: any) => {
    if (!editedStoryboard) return
    const updated = JSON.parse(JSON.stringify(editedStoryboard))

    // Build full path from section ID + field path
    let fullPath: string
    if (selectedSectionId.startsWith('act-')) {
      const actIndex = selectedSectionId.split('-')[1]
      fullPath = `video_structure.acts.${actIndex}.${fieldPath}`
    } else if (selectedSectionId.startsWith('segment-')) {
      const segIndex = selectedSectionId.split('-')[1]
      fullPath = `audio_structure.segments.${segIndex}.${fieldPath}`
    } else if (selectedSectionId === 'text-intro') {
      fullPath = `text_structure.introduction.${fieldPath}`
    } else if (selectedSectionId.startsWith('text-section-')) {
      const secIndex = selectedSectionId.split('-')[2]
      fullPath = `text_structure.sections.${secIndex}.${fieldPath}`
    } else if (selectedSectionId === 'text-conclusion') {
      fullPath = `text_structure.conclusion.${fieldPath}`
    } else if (selectedSectionId.startsWith('slide-')) {
      const slideIndex = selectedSectionId.split('-')[1]
      fullPath = `graphic_structure.slides_or_sections.${slideIndex}.${fieldPath}`
    } else {
      return
    }

    setDeep(updated, fullPath, value)
    setEditedStoryboard(updated)
  }, [editedStoryboard, selectedSectionId])

  const handleSaveEdit = useCallback(async () => {
    if (!editedStoryboard) return

    try {
      const supabase = createClient()
      const { error: updateError } = await supabase
        .from('artifacts')
        .update({ content: editedStoryboard })
        .eq('run_id', wizardData.runId)
        .eq('artifact_type', 'storyboard')
        .eq('is_active', true)

      if (updateError) throw updateError

      setStoryboard(editedStoryboard)
      updateWizardData({ storyboard: editedStoryboard })
      setIsEditing(false)
      setEditedStoryboard(null)
    } catch (error) {
      console.error('Error saving edits:', error)
      alert('Failed to save changes. Please try again.')
    }
  }, [editedStoryboard, wizardData.runId, updateWizardData])

  // -- Version Navigation --
  const fetchAllVersions = async () => {
    if (!wizardData.runId) return
    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('artifacts')
        .select('id, version_number, content, is_active, created_at')
        .eq('run_id', wizardData.runId)
        .eq('artifact_type', 'storyboard')
        .order('version_number', { ascending: true })

      if (error) throw error

      if (data && data.length > 0) {
        setAllVersions(data)
        setTotalVersions(data.length)
        const activeVersion = data.find(v => v.is_active)
        if (activeVersion) {
          setCurrentVersionNumber(activeVersion.version_number)
          setStoryboard(activeVersion.content)
          updateWizardData({ storyboard: activeVersion.content })
          setError(null)
        }
      }
    } catch (error) {
      console.error('Error fetching versions:', error)
    }
  }

  const handlePreviousVersion = () => {
    if (currentVersionNumber > 1) {
      const prev = allVersions.find(v => v.version_number === currentVersionNumber - 1)
      if (prev) {
        setCurrentVersionNumber(currentVersionNumber - 1)
        setStoryboard(prev.content)
        updateWizardData({ storyboard: prev.content })
        setSelectedSectionId('summary')
        setIsEditing(false)
        setEditedStoryboard(null)
      }
    }
  }

  const handleNextVersion = () => {
    if (currentVersionNumber < totalVersions) {
      const next = allVersions.find(v => v.version_number === currentVersionNumber + 1)
      if (next) {
        setCurrentVersionNumber(currentVersionNumber + 1)
        setStoryboard(next.content)
        updateWizardData({ storyboard: next.content })
        setSelectedSectionId('summary')
        setIsEditing(false)
        setEditedStoryboard(null)
      }
    }
  }

  // -- Generation --
  const generateStoryboard = async () => {
    setIsGenerating(true)
    setError(null)
    setLoadingStep(0)

    const progressInterval = setInterval(() => {
      setLoadingStep(prev => {
        if (prev >= 4) { clearInterval(progressInterval); return 4 }
        return prev + 1
      })
    }, 3000)

    try {
      const runId = wizardData.runId
      if (!runId) throw new Error('No run ID found. Please go back and try again.')

      const response = await fetch(`/api/runs/${runId}/storyboard`, { method: 'POST' })
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Failed to generate storyboard')
      }

      const result = await response.json()
      if (!result.success || !result.data) throw new Error('No storyboard generated. Please try again.')

      setStoryboard(result.data)
      updateWizardData({ storyboard: result.data })
      if (result.version) setCurrentVersionNumber(result.version)
      await fetchAllVersions()
      setSelectedSectionId('summary')
    } catch (error: any) {
      console.error('Error generating storyboard:', error)
      setError(error.message || 'Failed to generate storyboard. Please try again.')
    } finally {
      clearInterval(progressInterval)
      setLoadingStep(0)
      setIsGenerating(false)
    }
  }

  const handleContinue = async () => {
    try {
      const supabase = createClient()
      await supabase
        .from('runs')
        .update({ status: 'completed', completed_at: new Date().toISOString() })
        .eq('id', wizardData.runId)
      nextStep()
    } catch (error) {
      console.error('Error updating run:', error)
      alert('Failed to approve storyboard. Please try again.')
    }
  }

  return (
    <div className="p-8">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-foreground mb-2 font-['Saira_Semi_Condensed',sans-serif]">
          Review Content Storyboard
        </h3>
        <p className="text-muted-foreground font-['Montserrat',sans-serif]">
          Preview the production blueprint before generating final content
        </p>
      </div>

      {/* Error State */}
      {error && (
        <div className="bg-destructive/5 border border-destructive/20 rounded-xl p-6 mb-6">
          <div className="flex items-start gap-3">
            <svg className="w-6 h-6 text-destructive flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div className="flex-1">
              <p className="font-semibold text-destructive mb-1">Generation Failed</p>
              <p className="text-sm text-destructive/80">{error}</p>
              <Button variant="outline" size="sm" onClick={() => generateStoryboard()} className="mt-3">
                Try Again
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Loading State */}
      {isGenerating && (
        <div className="flex flex-col items-center justify-center py-20">
          <svg className="animate-spin h-12 w-12 text-primary mb-6" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
          <div className="space-y-3 mb-4">
            {[
              'Designing narrative approach',
              'Structuring narrative beats',
              'Anchoring to article facts',
              `Generating ${formatType || 'format'}-specific blueprint`,
            ].map((label, i) => (
              <div key={i} className={`flex items-center gap-3 ${loadingStep >= i + 1 ? 'opacity-100' : 'opacity-30'}`}>
                <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
                  loadingStep > i + 1 ? 'bg-green-500 text-white' :
                  loadingStep === i + 1 ? 'bg-primary text-white' :
                  'bg-muted text-muted-foreground'
                }`}>
                  {loadingStep > i + 1 ? '✓' : i + 1}
                </div>
                <p className="text-sm font-medium text-foreground">{label}</p>
              </div>
            ))}
          </div>
          <p className="text-sm text-muted-foreground mt-4">This usually takes 30-45 seconds</p>
        </div>
      )}

      {/* TOC Section List */}
      {!isGenerating && displayStoryboard && !error && (
        <>
          <div className="space-y-1 mb-6">
            {tocItems.map((item) => {
              const isActive = selectedSectionId === item.id
              return (
                <button
                  key={item.id}
                  onClick={() => handleSelectSection(item.id)}
                  className={`
                    w-full text-left px-3 py-2.5 rounded-lg transition-all text-sm
                    ${isActive
                      ? 'bg-primary/10 border-l-2 border-primary font-semibold text-foreground'
                      : 'border-l-2 border-transparent hover:bg-muted/50 text-muted-foreground'
                    }
                  `}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-['Montserrat',sans-serif]">{item.label}</span>
                    {item.badge && (
                      <span className="flex-shrink-0 text-[10px] font-medium bg-muted px-1.5 py-0.5 rounded text-muted-foreground">
                        {item.badge}
                      </span>
                    )}
                  </div>
                </button>
              )
            })}
          </div>

          {/* Mobile-only: full storyboard inline */}
          <div className="md:hidden mb-6 border rounded-xl overflow-hidden">
            {(() => {
              const angleName = wizardData.angles?.[wizardData.selectedAngle!]?.angle_title || ''
              const formatName = wizardData.format?.spec_name || ''
              const sectionData = getSectionData(selectedSectionId, displayStoryboard, formatType, angleName, formatName)
              if (!sectionData) return null
              const currentTocItem = tocItems.find(t => t.id === selectedSectionId)
              const currentIndex = tocItems.findIndex(t => t.id === selectedSectionId)
              return (
                <StoryboardSectionView
                  section={sectionData}
                  sectionTitle={currentTocItem?.label || ''}
                  isEditing={isEditing}
                  canEdit={currentTocItem?.editable || false}
                  onStartEdit={handleStartEdit}
                  onCancelEdit={handleCancelEdit}
                  onSaveEdit={handleSaveEdit}
                  onUpdateField={handleUpdateField}
                  hasPrevious={currentIndex > 0}
                  hasNext={currentIndex < tocItems.length - 1}
                  onPrevious={() => navigateSection(-1)}
                  onNext={() => navigateSection(1)}
                />
              )
            })()}
          </div>

          {/* Regenerate Button */}
          <div className="mb-4 text-center">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => generateStoryboard()}
              disabled={totalVersions >= 5}
              title={totalVersions >= 5 ? 'Maximum 5 versions reached' : undefined}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              {totalVersions >= 5 ? 'Max Versions (5)' : 'Regenerate'}
            </Button>
          </div>
        </>
      )}

      {/* Version Navigation */}
      {!isGenerating && storyboard && totalVersions > 1 && (
        <div className="flex items-center justify-center gap-4 py-3 mb-4">
          <button
            onClick={handlePreviousVersion}
            disabled={currentVersionNumber === 1}
            className="flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-medium text-muted-foreground hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Prev
          </button>
          <span className="text-sm font-semibold text-foreground">
            v{currentVersionNumber}/{totalVersions}
          </span>
          <button
            onClick={handleNextVersion}
            disabled={currentVersionNumber === totalVersions}
            className="flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-medium text-muted-foreground hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          >
            Next
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      )}

      {/* Navigation Buttons */}
      <div className="flex items-center justify-between pt-6 border-t">
        <Button variant="ghost" size="lg" onClick={prevStep}>
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back
        </Button>
        <Button
          variant="default"
          size="lg"
          onClick={handleContinue}
          disabled={!storyboard || isGenerating}
        >
          Approve & Generate
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </Button>
      </div>
    </div>
  )
}
