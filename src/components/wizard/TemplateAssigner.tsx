'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import { Check, LayoutGrid, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getTemplates } from '@/lib/figma/api'
import type { TemplateListItem } from '@/lib/figma/api'

export interface SlideTemplateAssignment {
  slideIndex: number
  templateId: string
}

interface TemplateAssignerProps {
  slideCount: number
  assignments: SlideTemplateAssignment[]
  onChange: (assignments: SlideTemplateAssignment[]) => void
}

export function TemplateAssigner({
  slideCount,
  assignments,
  onChange,
}: TemplateAssignerProps) {
  const [templates, setTemplates] = useState<TemplateListItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [activeSlotIndex, setActiveSlotIndex] = useState<number | null>(0)

  // Fetch user's Figma templates
  useEffect(() => {
    let cancelled = false
    async function fetchTemplates() {
      try {
        const data = await getTemplates()
        if (!cancelled) {
          setTemplates(data)
          setIsLoading(false)
        }
      } catch (err) {
        if (!cancelled) {
          setError('Failed to load templates')
          setIsLoading(false)
        }
      }
    }
    fetchTemplates()
    return () => { cancelled = true }
  }, [])

  // Map templateId -> assignment for quick lookup
  const assignmentMap = useMemo(() => {
    const map = new Map<number, string>()
    for (const a of assignments) {
      map.set(a.slideIndex, a.templateId)
    }
    return map
  }, [assignments])

  // Find template by ID
  const templateById = useMemo(() => {
    const map = new Map<string, TemplateListItem>()
    for (const t of templates) map.set(t.id, t)
    return map
  }, [templates])

  const allAssigned = assignments.length === slideCount

  const handleAssignTemplate = useCallback((templateId: string) => {
    if (activeSlotIndex === null) return

    const newAssignments = assignments.filter(a => a.slideIndex !== activeSlotIndex)
    newAssignments.push({ slideIndex: activeSlotIndex, templateId })
    newAssignments.sort((a, b) => a.slideIndex - b.slideIndex)
    onChange(newAssignments)

    // Auto-advance to next unassigned slot
    const nextUnassigned = Array.from({ length: slideCount }, (_, i) => i)
      .find(i => i !== activeSlotIndex && !newAssignments.some(a => a.slideIndex === i))
    setActiveSlotIndex(nextUnassigned ?? null)
  }, [activeSlotIndex, assignments, onChange, slideCount])

  const handleApplyToAll = useCallback((templateId: string) => {
    const newAssignments = Array.from({ length: slideCount }, (_, i) => ({
      slideIndex: i,
      templateId,
    }))
    onChange(newAssignments)
    setActiveSlotIndex(null)
  }, [onChange, slideCount])

  const handleClearSlot = useCallback((slotIndex: number) => {
    onChange(assignments.filter(a => a.slideIndex !== slotIndex))
    setActiveSlotIndex(slotIndex)
  }, [assignments, onChange])

  if (isLoading) {
    return (
      <div className="py-6">
        <div className="flex items-center gap-3">
          <div className="animate-spin h-5 w-5 border-2 border-primary border-t-transparent rounded-full" />
          <span className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
            Loading your templates...
          </span>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="py-6">
        <p className="text-sm text-destructive font-['Montserrat',sans-serif]">{error}</p>
      </div>
    )
  }

  if (templates.length === 0) {
    return null // No Figma templates — fall through to old flow
  }

  return (
    <div className="py-6 space-y-5">
      <div className="h-px bg-border" />

      <div>
        <div className="flex items-center gap-2 mb-1">
          <LayoutGrid className="w-4 h-4 text-primary" />
          <h4 className="text-sm font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
            Assign Templates to Slides
          </h4>
        </div>
        <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
          Choose a Figma template for each slide. Click a slot, then pick a template.
        </p>
      </div>

      {/* Slide Slots */}
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: slideCount }, (_, i) => {
          const assignedId = assignmentMap.get(i)
          const template = assignedId ? templateById.get(assignedId) : null
          const isActive = activeSlotIndex === i

          return (
            <div
              key={i}
              role="button"
              tabIndex={0}
              onClick={() => setActiveSlotIndex(isActive ? null : i)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setActiveSlotIndex(isActive ? null : i) }}
              className={`relative flex flex-col items-center gap-1 p-2 rounded-lg border transition-all min-w-[64px] cursor-pointer ${
                isActive
                  ? 'border-primary bg-primary/5'
                  : assignedId
                    ? 'border-border bg-muted/30'
                    : 'border-dashed border-muted-foreground/30 bg-background'
              }`}
            >
              <span className="text-[10px] font-semibold text-muted-foreground uppercase">
                {i + 1}
              </span>
              {template ? (
                <>
                  {template.preview_url ? (
                    <img
                      src={template.preview_url}
                      alt={template.name}
                      className="w-10 h-10 rounded object-cover"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded bg-muted flex items-center justify-center">
                      <Check className="w-4 h-4 text-primary" />
                    </div>
                  )}
                  <span className="text-[9px] text-muted-foreground truncate max-w-[60px]">
                    {template.name}
                  </span>
                  <button
                    onClick={(e) => { e.stopPropagation(); handleClearSlot(i) }}
                    className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-destructive text-white flex items-center justify-center text-[10px] hover:bg-destructive/80"
                  >
                    ×
                  </button>
                </>
              ) : (
                <div className="w-10 h-10 rounded border border-dashed border-muted-foreground/20 flex items-center justify-center">
                  <span className="text-muted-foreground/40 text-lg">+</span>
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* Template Grid */}
      {activeSlotIndex !== null && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-muted-foreground font-['Montserrat',sans-serif]">
              Select template for Slide {activeSlotIndex + 1}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[280px] overflow-y-auto pr-1">
            {templates.map(t => {
              const isAssignedHere = assignmentMap.get(activeSlotIndex) === t.id

              return (
                <div
                  key={t.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleAssignTemplate(t.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleAssignTemplate(t.id) }}
                  className={`group relative flex flex-col rounded-lg border overflow-hidden transition-all cursor-pointer ${
                    isAssignedHere
                      ? 'border-primary ring-1 ring-primary'
                      : 'border-border hover:border-primary/50'
                  }`}
                >
                  {t.preview_url ? (
                    <img
                      src={t.preview_url}
                      alt={t.name}
                      className="w-full aspect-[4/5] object-cover bg-muted"
                    />
                  ) : (
                    <div className="w-full aspect-[4/5] bg-muted flex items-center justify-center">
                      <LayoutGrid className="w-8 h-8 text-muted-foreground/30" />
                    </div>
                  )}
                  <div className="px-2 py-1.5">
                    <p className="text-xs font-medium text-foreground truncate font-['Montserrat',sans-serif]">
                      {t.name}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {t.input_field_count} field{t.input_field_count !== 1 ? 's' : ''} · {t.width}×{t.height}
                    </p>
                  </div>

                  {/* Apply to All button on hover */}
                  <button
                    onClick={(e) => { e.stopPropagation(); handleApplyToAll(t.id) }}
                    className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity bg-foreground/80 text-background text-[10px] px-1.5 py-0.5 rounded-md flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" />
                    All
                  </button>

                  {isAssignedHere && (
                    <div className="absolute top-1 left-1 w-5 h-5 bg-primary rounded-full flex items-center justify-center">
                      <Check className="w-3 h-3 text-white" />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Status */}
      {allAssigned && (
        <div className="flex items-center gap-2 text-xs text-primary font-medium font-['Montserrat',sans-serif]">
          <Check className="w-4 h-4" />
          All {slideCount} slides assigned
        </div>
      )}
    </div>
  )
}
