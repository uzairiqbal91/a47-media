'use client'

import { useState, type KeyboardEvent } from 'react'
import { readFacts, FACT_CONFIRMED, type CompanyFact } from '@/lib/clients/company-facts'
import { Plus, X } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { StatusMarkerPill } from './StatusMarkerPill'
import { WiredFieldNotice } from './WiredFieldNotice'
import { cn } from '@/lib/utils'
import type {
  FieldDescriptor,
  SectionDescriptor,
} from '@/lib/clients/editorial-guideline-schema'
import type { StatusMarker } from '@/lib/clients/editorial-guideline-types'

/**
 * Single field renderer for the editorial guideline editor (U6).
 *
 * Switches on `field.control` and renders the appropriate input primitive
 * — text, textarea, tag-chip list, number, select, checkbox group, free
 * text, read-only static, or the §13 "Handled offline" placeholder. Each
 * variant emits a uniform `onChange(newValue)` callback so the editor
 * upstream can collapse them into a single patch object.
 *
 * Schema-driven by `FieldDescriptor` — adding a new field anywhere in
 * `EDITORIAL_GUIDELINE_SECTION_SPEC` requires no change here unless a
 * brand-new `FieldControlKind` is introduced.
 *
 * Each render slot composes: label + `<StatusMarkerPill>` + control +
 * optional helper text. Hierarchy follows the shared surface tokens.
 */
export interface EditorialGuidelineFieldControlProps {
  section: SectionDescriptor
  field: FieldDescriptor
  value: unknown
  marker: StatusMarker
  onChange: (newValue: unknown) => void
  disabled?: boolean
}

export function EditorialGuidelineFieldControl({
  section,
  field,
  value,
  marker,
  onChange,
  disabled = false,
}: EditorialGuidelineFieldControlProps) {
  const fieldId = `field-${field.key.replace(/\./g, '-')}`

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <label
          htmlFor={fieldId}
          className="text-sm font-medium text-foreground"
        >
          {field.label}
        </label>
        <StatusMarkerPill marker={marker} fieldLabel={field.label} />
      </div>

      <FieldControlBody
        fieldId={fieldId}
        section={section}
        field={field}
        value={value}
        onChange={onChange}
        disabled={disabled}
      />

      {field.helperText && (
        <p className="text-xs text-muted-foreground mt-1">{field.helperText}</p>
      )}

      {/*
        ENG-466 — what confirming this field actually DOES, for the fields that do something.
        Renders nothing for the majority that are notes. Placed after the helper text because
        helper text describes what to type; this describes the consequence of saving it.
      */}
      <WiredFieldNotice fieldKey={field.key} marker={marker} />
    </div>
  )
}

// ────────────────────────────────────────────────────────────
// Internal: the switch over control kind
// ────────────────────────────────────────────────────────────

interface FieldControlBodyProps {
  fieldId: string
  section: SectionDescriptor
  field: FieldDescriptor
  value: unknown
  onChange: (newValue: unknown) => void
  disabled: boolean
}

function FieldControlBody({
  fieldId,
  section: _section,
  field,
  value,
  onChange,
  disabled,
}: FieldControlBodyProps) {
  switch (field.control) {
    case 'single_line_text': {
      const stringValue = typeof value === 'string' ? value : ''
      const maxLen = field.validation?.maxLen
      return (
        <Input
          id={fieldId}
          value={stringValue}
          onChange={e => onChange(e.target.value)}
          disabled={disabled}
          maxLength={maxLen}
        />
      )
    }

    case 'multi_line_text': {
      const stringValue = typeof value === 'string' ? value : ''
      return (
        <Textarea
          id={fieldId}
          value={stringValue}
          onChange={e => onChange(e.target.value)}
          disabled={disabled}
          className="[field-sizing:content] resize-none min-h-[2.25rem] leading-relaxed"
        />
      )
    }

    case 'multi_string_list': {
      const items = Array.isArray(value)
        ? (value as unknown[]).filter(
            (item): item is string => typeof item === 'string'
          )
        : []
      return (
        <MultiStringListControl
          fieldId={fieldId}
          fieldLabel={field.label}
          items={items}
          disabled={disabled}
          onChange={onChange}
        />
      )
    }

    case 'number': {
      const numericValue =
        typeof value === 'number'
          ? String(value)
          : typeof value === 'string'
            ? value
            : ''
      return (
        <Input
          id={fieldId}
          type="number"
          value={numericValue}
          onChange={e => {
            const raw = e.target.value
            if (raw === '') {
              onChange(null)
              return
            }
            const parsed = Number(raw)
            onChange(Number.isFinite(parsed) ? parsed : raw)
          }}
          disabled={disabled}
        />
      )
    }

    case 'select': {
      const stringValue = typeof value === 'string' ? value : ''
      return (
        <Select
          value={stringValue || undefined}
          onValueChange={next => onChange(next)}
          disabled={disabled}
        >
          <SelectTrigger id={fieldId}>
            <SelectValue placeholder="Select…" />
          </SelectTrigger>
          <SelectContent className="theme-creator theme-a47">
            {(field.selectOptions ?? []).map(opt => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )
    }

    case 'multi_select': {
      const arr = Array.isArray(value)
        ? (value as unknown[]).filter(
            (v): v is string => typeof v === 'string'
          )
        : []
      const opts = field.selectOptions ?? []
      const toggle = (val: string) => {
        if (arr.includes(val)) {
          onChange(arr.filter(v => v !== val))
        } else {
          onChange([...arr, val])
        }
      }
      return (
        <div role="group" aria-label={field.label} className="flex flex-col gap-1.5">
          {opts.map(opt => {
            const checked = arr.includes(opt.value)
            const optId = `${fieldId}-${opt.value}`
            return (
              <label
                key={opt.value}
                htmlFor={optId}
                className={cn(
                  'flex items-center gap-2 text-sm font-sans',
                  disabled && 'opacity-50 cursor-not-allowed'
                )}
              >
                <input
                  id={optId}
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(opt.value)}
                  disabled={disabled}
                  className="h-4 w-4 rounded border-input text-primary focus:ring-1 focus:ring-ring"
                />
                <span>{opt.label}</span>
              </label>
            )
          })}
        </div>
      )
    }

    case 'free_text': {
      const stringValue = typeof value === 'string' ? value : ''
      return (
        <Textarea
          id={fieldId}
          value={stringValue}
          onChange={e => onChange(e.target.value)}
          disabled={disabled}
          className="min-h-[120px] leading-relaxed"
        />
      )
    }

    case 'read_only_static': {
      const display =
        value === null || value === undefined || value === ''
          ? '—'
          : String(value)
      return (
        <p id={fieldId} className="text-sm text-muted-foreground">
          {display}
        </p>
      )
    }

    case 'needs_tech_only': {
      return (
        <div
          id={fieldId}
          role="note"
          aria-label={`${field.label} — handled offline`}
          className="rounded-md border border-dashed border-border bg-muted px-3 py-2 text-sm text-muted-foreground"
        >
          Handled offline by the technical team.
        </div>
      )
    }

    case 'fact_list': {
      // ENG-404 U10 (R27; KD8) — one row per fact, each independently confirmable.
      //
      // CONFIRM IS ITS OWN CONTROL, distinct from editing, and that is the requirement rather than
      // a nicety. Everywhere else in this editor an edit flips the marker — which works when the
      // only way to accept a value is to have written it. Here the common case is the opposite: the
      // researched wording is CORRECT and the operator just needs to say so. With edit-to-confirm
      // only, they would have to retype a sentence they agree with, and the obvious shortcut —
      // touching the field and undoing it — would silently confirm.
      return (
        <FactListControl
          fieldId={fieldId}
          facts={readFacts(value)}
          disabled={disabled}
          onChange={onChange}
        />
      )
    }

    default: {
      // Exhaustiveness check — if a new control kind is added in U2 without
      // a matching case here, TypeScript will catch it at compile time.
      const _never: never = field.control
      void _never
      return null
    }
  }
}

// ────────────────────────────────────────────────────────────
// Internal: multi_string_list (tag-chip editor)
// ────────────────────────────────────────────────────────────

interface MultiStringListControlProps {
  fieldId: string
  fieldLabel: string
  items: string[]
  disabled: boolean
  onChange: (next: string[]) => void
}

function MultiStringListControl({
  fieldId,
  fieldLabel,
  items,
  disabled,
  onChange,
}: MultiStringListControlProps) {
  const [draft, setDraft] = useState('')

  function addItem() {
    const trimmed = draft.trim()
    if (!trimmed) return
    if (items.includes(trimmed)) {
      setDraft('')
      return
    }
    onChange([...items, trimmed])
    setDraft('')
  }

  function removeItem(idx: number) {
    onChange(items.filter((_, i) => i !== idx))
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      addItem()
    }
  }

  return (
    <div className="space-y-2">
      {items.length > 0 && (
        <ul
          aria-label={`${fieldLabel} entries`}
          className="flex flex-wrap gap-1.5"
        >
          {items.map((item, idx) => (
            <li key={`${item}-${idx}`}>
              {/*
                The chip itself is a non-interactive <span> wrapping a real
                <button> for removal. This avoids the nested-<button> hazard
                from the VoiceSelector learning (CLAUDE.md).
              */}
              <span className="inline-flex items-center gap-1 rounded-full border border-input bg-card px-2 py-0.5 text-xs">
                <span className="max-w-[20rem] truncate">{item}</span>
                <button
                  type="button"
                  onClick={() => removeItem(idx)}
                  disabled={disabled}
                  aria-label={`Remove ${item}`}
                  className="rounded-full p-0.5 hover:bg-muted disabled:opacity-50"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <Input
          id={fieldId}
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          placeholder="Add an entry and press Enter"
          aria-label={`${fieldLabel} — add entry`}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={addItem}
          disabled={disabled || !draft.trim()}
          aria-label={`Add to ${fieldLabel}`}
        >
          <Plus className="h-3 w-3" />
          Add
        </Button>
      </div>
    </div>
  )
}


// ────────────────────────────────────────────────────────────
// ENG-404 U10 — the company-fact rows
// ────────────────────────────────────────────────────────────

/**
 * A list of researched facts, each with its own citation, its own state, and its own controls.
 *
 * The three actions are exactly R27's: CONFIRM (accept as researched), EDIT (accept in the
 * operator's own words — an edit re-confirms), DELETE (remove it outright, which takes it from the
 * writer immediately). There is deliberately no "unconfirm": "I no longer vouch for this" is
 * already expressible by deleting it, and a third state would need a meaning at every reader.
 *
 * Mutations go through `onChange` and are re-validated SERVER-side; this component is an affordance,
 * not the gate. The confirming actor and timestamp are stamped from the verified session there
 * (`reconcileFactStamps`, called by `saveGuidelineInPlace`), never from anything this component
 * sends — every stamp field in the outgoing payload is discarded before storage. So this component
 * sends the MARKER and, for an edit, the words; nothing else about a confirmation is its to author.
 */
function FactListControl({
  fieldId,
  facts,
  disabled,
  onChange,
}: {
  fieldId: string
  facts: CompanyFact[]
  disabled?: boolean
  onChange: (next: unknown) => void
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')

  if (facts.length === 0) {
    return (
      <p id={fieldId} className="font-sans text-sm text-muted-foreground">
        No facts researched yet.
      </p>
    )
  }

  return (
    <ul id={fieldId} className="space-y-2">
      {facts.map((fact) => {
        const confirmed = fact.marker === FACT_CONFIRMED
        const isEditing = editingId === fact.id
        return (
          <li
            key={fact.id}
            className={[
              'rounded-md border px-3 py-2',
              confirmed ? 'border-border bg-card' : 'border-warning/30 bg-warning/[0.08]',
            ].join(' ')}
          >
            {isEditing ? (
              <div className="space-y-2">
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  rows={3}
                  className="w-full rounded-md border border-input bg-background px-2 py-1 font-sans text-sm"
                  aria-label={`Edit fact: ${fact.value}`}
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="rounded-sm bg-foreground px-2 py-1 font-sans text-xs text-background"
                    onClick={() => {
                      // An edit re-confirms with the OPERATOR's wording (R27). This carries the
                      // words and the marker ONLY — `confirmedBy`, `confirmedAt`,
                      // `confirmedByName` and `editedByHuman` are stripped and recomputed by
                      // `reconcileFactStamps` in the saver from the verified session, so the
                      // "confirmed by …" line appears once the save round-trips, not before.
                      onChange(
                        facts.map((f) =>
                          f.id === fact.id
                            ? { ...f, value: draft.trim(), marker: FACT_CONFIRMED }
                            : f,
                        ),
                      )
                      setEditingId(null)
                    }}
                    disabled={disabled || draft.trim().length === 0}
                  >
                    Save and confirm
                  </button>
                  <button
                    type="button"
                    className="font-sans text-xs text-muted-foreground underline underline-offset-2"
                    onClick={() => setEditingId(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <>
                <p className="font-sans text-sm text-foreground">{fact.value}</p>
                <p className="mt-1 font-sans text-xs text-muted-foreground">
                  {/* The citation is always visible. A claim a confirmer cannot check is a claim
                      they cannot meaningfully confirm. */}
                  <a
                    href={fact.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-2"
                  >
                    {fact.sourceUrl}
                  </a>
                  {confirmed && fact.confirmedByName && <> · confirmed by {fact.confirmedByName}</>}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {!confirmed && (
                    <button
                      type="button"
                      className="rounded-sm bg-foreground px-2 py-1 font-sans text-xs text-background"
                      onClick={() =>
                        onChange(
                          facts.map((f) =>
                            f.id === fact.id ? { ...f, marker: FACT_CONFIRMED } : f,
                          ),
                        )
                      }
                      disabled={disabled}
                    >
                      Confirm
                    </button>
                  )}
                  <button
                    type="button"
                    className="font-sans text-xs text-muted-foreground underline underline-offset-2"
                    onClick={() => {
                      setDraft(fact.value)
                      setEditingId(fact.id)
                    }}
                    disabled={disabled}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="font-sans text-xs text-muted-foreground underline underline-offset-2 hover:text-destructive"
                    onClick={() => onChange(facts.filter((f) => f.id !== fact.id))}
                    disabled={disabled}
                  >
                    Delete
                  </button>
                  {!confirmed && (
                    <span className="font-sans text-xs text-warning">
                      Not used until confirmed
                    </span>
                  )}
                </div>
              </>
            )}
          </li>
        )
      })}
    </ul>
  )
}
