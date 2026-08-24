'use client'

import { useState, type KeyboardEvent } from 'react'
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
 * optional helper text. Hierarchy follows the design tokens and component contract surface tokens.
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
          <SelectContent>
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
          className="rounded-md border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
        >
          Handled offline by the technical team.
        </div>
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
