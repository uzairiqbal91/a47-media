'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, X as XIcon, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { EditorialGuidelineFieldControl } from './EditorialGuidelineFieldControl'
import {
  EDITORIAL_GUIDELINE_SECTION_SPEC,
  type FieldDescriptor,
  type SectionDescriptor,
} from '@/lib/clients/editorial-guideline-schema'
import type {
  EditorialGuidelinePayload,
  FieldOverride,
} from '@/lib/clients/editorial-guideline-types'
import { cn } from '@/lib/utils'
import { isProductRulesPayload, PRODUCT_RULES_SECTION_SPEC } from '@/lib/clients/product-brand-rules'

/**
 * Per-field accept / edit / reject merge dialog for the Operational
 * Transcript Extractor output (U7, R12).
 *
 * The Transcript Extractor (U4) returns an array of `FieldOverride` —
 * one per field the LLM could ground in the transcript. This dialog lets
 * the AM triage them one card at a time before any save fires.
 *
 * The dialog does NOT call the API. It hands the accepted overrides back
 * to the parent via `onApply`. The parent (the U8 `EditorialGuidelineStep`)
 * is responsible for translating the accepted overrides into a
 * section-grouped `Partial<EditorialGuidelinePayload>` patch and POSTing it
 * to the save endpoint with `edit_source: 'extractor_apply'`.
 *
 * Edits to a proposed value (the "Edit" workflow) replace
 * `override.proposed_value` with the AM's typed value before the array
 * is handed off — the dialog flattens the edit at apply time.
 *
 * Both state maps reset every time `open` flips to true so re-opening
 * with a different override set never retains stale accept/reject
 * decisions from a prior triage.
 */

const MAX_EVIDENCE_LENGTH = 200
type Acceptance = 'pending' | 'accept' | 'reject'

interface FieldLookup {
  section: SectionDescriptor
  field: FieldDescriptor
}

/** Build a flat map of every field in the spec so we can resolve `field_key`s in O(1). */
function buildSpecLookup(sections: ReadonlyArray<SectionDescriptor>): Map<string, FieldLookup> {
  const map = new Map<string, FieldLookup>()
  for (const section of sections) {
    for (const field of section.fields) {
      map.set(field.key, { section, field })
    }
  }
  return map
}

const SPEC_LOOKUP = buildSpecLookup(EDITORIAL_GUIDELINE_SECTION_SPEC)
// ENG-2209: a product brand's rules resolve proposals against the product fields.
const PRODUCT_SPEC_LOOKUP = buildSpecLookup(PRODUCT_RULES_SECTION_SPEC)

/** Truncate evidence snippet to a reasonable preview length. */
function truncateEvidence(snippet: string): string {
  if (snippet.length <= MAX_EVIDENCE_LENGTH) return snippet
  return snippet.slice(0, MAX_EVIDENCE_LENGTH).trimEnd() + '…'
}

export interface EditorialGuidelineMergeDialogProps {
  open: boolean
  onClose: () => void
  /** Proposals emitted by the Operational Transcript Extractor. */
  overrides: FieldOverride[]
  /** Current draft payload — used to display the "Current" column. */
  currentPayload: EditorialGuidelinePayload
  /**
   * Called with the accepted overrides (with any edited values applied).
   * The PARENT is responsible for grouping them into a section-keyed patch
   * and POSTing to the save endpoint. This callback should ONLY surface
   * the AM's accept/edit decision — no API responsibility here.
   */
  onApply: (acceptedOverrides: FieldOverride[]) => Promise<void>
}

export function EditorialGuidelineMergeDialog({
  open,
  onClose,
  overrides,
  currentPayload,
  onApply,
}: EditorialGuidelineMergeDialogProps) {
  // Per-override accept/reject/pending decision. Defaults to 'pending'.
  const [acceptanceMap, setAcceptanceMap] = useState<
    Record<string, Acceptance>
  >({})
  // User edits to the proposed value — keyed by field_key.
  const [editedValueMap, setEditedValueMap] = useState<
    Record<string, unknown>
  >({})
  const [isApplying, setIsApplying] = useState(false)

  // Refs to focus the proposed control when "Edit" is clicked. The control
  // renders a deeper subtree, so we focus the first focusable descendant.
  const proposedContainerRefs = useRef<Record<string, HTMLDivElement | null>>(
    {}
  )

  // Reset both maps every time the dialog re-opens. Without this, re-opening
  // would retain a prior session's accept/reject state — which is wrong:
  // the override array could be totally different now.
  useEffect(() => {
    if (open) {
      const fresh: Record<string, Acceptance> = {}
      for (const o of overrides) fresh[o.field_key] = 'pending'
      setAcceptanceMap(fresh)
      setEditedValueMap({})
      setIsApplying(false)
    }
  }, [open, overrides])

  const acceptCount = useMemo(() => {
    let count = 0
    for (const k of Object.keys(acceptanceMap)) {
      if (acceptanceMap[k] === 'accept') count++
    }
    return count
  }, [acceptanceMap])

  function setAcceptance(fieldKey: string, value: Acceptance) {
    setAcceptanceMap(prev => ({ ...prev, [fieldKey]: value }))
  }

  function acceptAll() {
    const next: Record<string, Acceptance> = {}
    for (const o of overrides) next[o.field_key] = 'accept'
    setAcceptanceMap(next)
  }

  function rejectAll() {
    const next: Record<string, Acceptance> = {}
    for (const o of overrides) next[o.field_key] = 'reject'
    setAcceptanceMap(next)
  }

  function focusProposed(fieldKey: string) {
    const container = proposedContainerRefs.current[fieldKey]
    if (!container) return
    const focusable = container.querySelector<HTMLElement>(
      'input, textarea, select, button:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
    if (focusable) focusable.focus()
  }

  async function handleApply() {
    if (acceptCount === 0 || isApplying) return
    setIsApplying(true)
    try {
      const accepted: FieldOverride[] = []
      for (const override of overrides) {
        if (acceptanceMap[override.field_key] !== 'accept') continue
        const edited = editedValueMap[override.field_key]
        const finalValue =
          edited === undefined ? override.proposed_value : edited
        accepted.push({ ...override, proposed_value: finalValue })
      }
      await onApply(accepted)
      onClose()
    } finally {
      setIsApplying(false)
    }
  }

  // Empty state — extractor returned nothing groundable.
  if (overrides.length === 0) {
    return (
      <Dialog open={open} onOpenChange={v => (!v ? onClose() : undefined)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>No proposals from the transcript</DialogTitle>
            <DialogDescription>
              The extractor could not ground any fields in the text.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={onClose}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Dialog open={open} onOpenChange={v => (!v ? onClose() : undefined)}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            Review extractor proposals ({overrides.length})
          </DialogTitle>
          <DialogDescription>
            Accept, edit, or reject each proposed value. Only accepted changes
            are applied. Empty fields can still be rejected.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[60vh] overflow-y-auto pr-1 space-y-4">
          {overrides.map(override => {
            const lookup = (isProductRulesPayload(currentPayload) ? PRODUCT_SPEC_LOOKUP : SPEC_LOOKUP).get(override.field_key)
            const acceptance =
              acceptanceMap[override.field_key] ?? 'pending'
            const editedValue = editedValueMap[override.field_key]
            const proposedDisplay =
              editedValue === undefined ? override.proposed_value : editedValue

            // If the spec is missing the field, render a defensive fallback.
            // (Shouldn't happen with a synced spec, but the extractor is an
            // LLM — never trust the upstream contract.)
            if (!lookup) {
              return (
                <UnknownFieldCard
                  key={override.field_key}
                  fieldKey={override.field_key}
                  acceptance={acceptance}
                  onReject={() => setAcceptance(override.field_key, 'reject')}
                  evidence={override.evidence_snippet}
                />
              )
            }

            const { section, field } = lookup
            const sectionValue = currentPayload.sections[section.id]
            const currentField = sectionValue?.fields[field.key]
            const currentValue = currentField?.value
            const currentMarker = currentField?.marker ?? 'INFERRED'
            const isCurrentEmpty =
              currentValue === undefined ||
              currentValue === null ||
              currentValue === '' ||
              (Array.isArray(currentValue) && currentValue.length === 0)

            return (
              <div
                key={override.field_key}
                className={cn(
                  'rounded-lg border bg-card p-4 space-y-3 transition-colors',
                  acceptance === 'accept' &&
                    'border-success/30 bg-success/[0.08]',
                  acceptance === 'reject' &&
                    'border-slate-200 bg-slate-50/40 opacity-70'
                )}
              >
                <div className="space-y-1">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground font-sans">
                    §{section.number} {section.title}
                  </p>
                  <p className="text-sm font-semibold text-foreground">
                    {field.label}
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-muted-foreground">
                      Current
                    </p>
                    {isCurrentEmpty ? (
                      <p className="text-sm text-muted-foreground italic">
                        —
                      </p>
                    ) : (
                      <EditorialGuidelineFieldControl
                        section={section}
                        field={field}
                        value={currentValue}
                        marker={currentMarker}
                        onChange={() => {
                          /* read-only preview, never fires */
                        }}
                        disabled
                      />
                    )}
                  </div>

                  <div
                    className="space-y-1"
                    ref={el => {
                      proposedContainerRefs.current[override.field_key] = el
                    }}
                  >
                    <p className="text-xs font-medium text-muted-foreground">
                      Proposed
                    </p>
                    <EditorialGuidelineFieldControl
                      section={section}
                      field={field}
                      value={proposedDisplay}
                      marker="confirmed by interview"
                      onChange={newValue =>
                        setEditedValueMap(prev => ({
                          ...prev,
                          [override.field_key]: newValue,
                        }))
                      }
                      disabled={acceptance === 'reject' || isApplying}
                    />
                  </div>
                </div>

                {override.evidence_snippet && (
                  <div className="bg-slate-50 border-l-2 border-slate-300 px-3 py-2">
                    <p className="text-xs italic text-muted-foreground">
                      “{truncateEvidence(override.evidence_snippet)}”
                    </p>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={acceptance === 'accept' ? 'default' : 'outline'}
                    onClick={() =>
                      setAcceptance(override.field_key, 'accept')
                    }
                    disabled={isApplying}
                    className="gap-1"
                    aria-pressed={acceptance === 'accept'}
                  >
                    <Check className="h-3 w-3" />
                    Accept
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setAcceptance(override.field_key, 'reject')
                    }
                    disabled={isApplying}
                    className="gap-1"
                    aria-pressed={acceptance === 'reject'}
                  >
                    <XIcon className="h-3 w-3" />
                    Reject
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => focusProposed(override.field_key)}
                    disabled={isApplying || acceptance === 'reject'}
                    className="gap-1"
                  >
                    <Pencil className="h-3 w-3" />
                    Edit
                  </Button>
                </div>
              </div>
            )
          })}
        </div>

        <DialogFooter className="border-t pt-4 mt-4">
          <div className="flex w-full items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={acceptAll}
              disabled={isApplying}
            >
              Accept all
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={rejectAll}
              disabled={isApplying}
            >
              Reject all
            </Button>
            <div className="flex-1" />
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              disabled={isApplying}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleApply}
              disabled={acceptCount === 0 || isApplying}
            >
              {isApplying
                ? 'Applying…'
                : `Apply ${acceptCount} accepted change${
                    acceptCount === 1 ? '' : 's'
                  }`}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ────────────────────────────────────────────────────────────
// Defensive fallback for an override whose field_key is unknown
// (extractor hallucinated a key — guarded card rather than a crash).
// ────────────────────────────────────────────────────────────

interface UnknownFieldCardProps {
  fieldKey: string
  acceptance: Acceptance
  onReject: () => void
  evidence: string
}

function UnknownFieldCard({
  fieldKey,
  acceptance,
  onReject,
  evidence,
}: UnknownFieldCardProps) {
  return (
    <div
      className={cn(
        'rounded-lg border-2 border-dashed border-warning/30 bg-warning/[0.08] p-4 space-y-2',
        acceptance === 'reject' && 'opacity-60'
      )}
    >
      <p className="text-xs uppercase tracking-wide text-warning font-sans">
        Unknown field
      </p>
      <p className="text-sm font-mono break-all">{fieldKey}</p>
      {evidence && (
        <p className="text-xs italic text-muted-foreground">
          “{truncateEvidence(evidence)}”
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onReject}
          aria-pressed={acceptance === 'reject'}
        >
          <XIcon className="h-3 w-3 mr-1" />
          Reject
        </Button>
        <span className="text-xs text-muted-foreground">
          This field is not in the current spec — cannot apply.
        </span>
      </div>
    </div>
  )
}
