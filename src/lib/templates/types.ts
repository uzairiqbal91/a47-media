/**
 * PipelineFlag schema — single source of truth for the manifest contract.
 *
 * Imported by:
 *   - scripts/fetch-manifest.ts (build-time validation + codegen)
 *   - src/components/video-templates/* (runtime renderer)
 *
 * Keep React types out of this file so the build script can import without
 * pulling in 'use client' boundaries.
 */

export type PipelineFlagChoice = {
  value: string
  label: string
  previewVideoUrl?: string
  previewImageUrl?: string
}

/** A select-type pipeline flag rendered as pill buttons. */
export type PipelineFlagSelect = {
  key: string
  flag: string
  label: string
  type: 'select'
  choices: PipelineFlagChoice[]
  default: string
  description?: string
  showWhen?: { key: string; equals: string | boolean }
  hideWhen?: { key: string; equals: string | boolean }
}

/** A slider-type pipeline flag rendered as a range input. */
export type PipelineFlagSlider = {
  key: string
  flag: string
  label: string
  type: 'slider'
  min: number
  max: number
  step: number
  default: number
  description?: string
  showWhen?: { key: string; equals: string | boolean }
  hideWhen?: { key: string; equals: string | boolean }
}

/** A toggle-type pipeline flag rendered as a switch (boolean --no-* flags). */
export type PipelineFlagToggle = {
  key: string
  flag: string
  label: string
  type: 'toggle'
  default: boolean
  description?: string
  showWhen?: { key: string; equals: string | boolean }
  hideWhen?: { key: string; equals: string | boolean }
}

/**
 * A number-input pipeline flag rendered as a number input.
 * `default: null` means "auto" — the flag is omitted from the command unless
 * the user enters a value, and the input renders empty with a placeholder.
 */
export type PipelineFlagNumber = {
  key: string
  flag: string
  label: string
  type: 'number'
  default: number | null
  min?: number
  max?: number
  step?: number
  description?: string
  showWhen?: { key: string; equals: string | boolean }
  hideWhen?: { key: string; equals: string | boolean }
}

/**
 * A free-text pipeline flag rendered as a single-line text input. Empty value
 * means "unset" — the flag is omitted from the emitted command. Used for
 * inputs that can't be enumerated (e.g. AP search query, region filter, GUID).
 */
export type PipelineFlagText = {
  key: string
  flag: string
  label: string
  type: 'text'
  default?: string
  placeholder?: string
  description?: string
  showWhen?: { key: string; equals: string | boolean }
  hideWhen?: { key: string; equals: string | boolean }
}

/** Discriminated union — the runtime renderer narrows on `type`. */
export type PipelineFlag =
  | PipelineFlagSelect
  | PipelineFlagSlider
  | PipelineFlagToggle
  | PipelineFlagNumber
  | PipelineFlagText
