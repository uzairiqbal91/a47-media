'use client'

import { useMemo } from 'react'
import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import {
  getSampleSectionSlice,
  SAMPLE_LENS_SECTIONS,
} from '@/lib/clients/sample-lens-parser'

/**
 * The sample voice, READ-ONLY (ENG-421 U6 / R9).
 *
 * ─── Why the editor is gone ───
 *
 * This is the system's first guess at how a client writes, made from three pasted samples before
 * anyone has spoken to them. It was editable per-section, with the same conflict-resolution
 * machinery the Master Lens cards carry — and editing it never accomplished anything durable: the
 * Master Lens is synthesised from the sample lens PLUS the interview, and every subsequent
 * regeneration re-derives it. An operator who corrected a sentence here watched their correction
 * disappear the moment the real voice guide was built.
 *
 * R9 makes that explicit: the sample voice is readable, not editable. Voice editing happens on the
 * Master Lens, and later in the Brand Book — surfaces whose edits actually survive.
 *
 * The section save ROUTE was deleted with the editor rather than left behind: an endpoint with no
 * caller is an endpoint whose behaviour nobody checks and whose next caller inherits assumptions
 * nobody remembers making.
 */

const SECTIONS = SAMPLE_LENS_SECTIONS.map((name) => ({ id: name, label: name }))

export interface SampleLensCardsProps {
  initialMd: string
}

export function SampleLensCards({ initialMd }: SampleLensCardsProps) {
  const sections = useMemo(
    () =>
      SECTIONS.map((section) => ({
        ...section,
        slice: getSampleSectionSlice(initialMd, section.id) ?? '',
      })).filter((section) => section.slice.trim().length > 0),
    [initialMd],
  )

  if (sections.length === 0) {
    return (
      <p className="font-sans text-sm text-muted-foreground">
        Nothing to show yet — this appears once the samples have been read.
      </p>
    )
  }

  return (
    <div className="space-y-4">
      {sections.map((section) => (
        <section
          key={section.id}
          data-testid={`sample-lens-section-${section.id}`}
          className="rounded-lg border border-border bg-card p-4"
        >
          <h4 className="font-display text-sm font-semibold text-foreground">{section.label}</h4>
          <div className="mt-2 text-sm">
            <GuideRenderer markdown={section.slice} />
          </div>
        </section>
      ))}
    </div>
  )
}
