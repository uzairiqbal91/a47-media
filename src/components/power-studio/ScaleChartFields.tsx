'use client'

import { useEffect, useState } from 'react'
import { productSizeFromOptions, withProductSizeOptions } from '@/lib/studio/product-size'
import {
  buildScaleChartPrompt,
  DEFAULT_PERSON_HEIGHT_CM,
  isScaleChartPose,
  pickScaleChartPose,
  resolveScaleChartSpec,
  SCALE_CHART_POSE_LABEL,
  SCALE_CHART_POSES,
} from '@/lib/studio/scale-chart'
import type { PowerNodeOptionValue } from './power-studio-graph'

type Options = Record<string, PowerNodeOptionValue>

const fieldClass =
  'nodrag nopan w-full rounded-control border border-input bg-background px-2.5 py-2 text-sm text-foreground placeholder:text-placeholder'

const AXES = [
  { key: 'heightCm', label: 'Height' },
  { key: 'widthCm', label: 'Width' },
  { key: 'depthCm', label: 'Depth' },
] as const

function readCm(raw: string): number | null {
  const value = Number(raw.replace(',', '.'))
  return Number.isFinite(value) && value > 0 ? Math.round(value * 10) / 10 : null
}

/** A cm box that keeps what is typed ("7." stays "7.") and saves the number. */
function CmInput({
  label,
  value,
  placeholder,
  onValue,
}: {
  label: string
  value: number | null
  placeholder?: string
  onValue: (cm: number | null) => void
}) {
  const [text, setText] = useState(value === null ? '' : String(value))
  useEffect(() => {
    setText(current => (readCm(current) === value ? current : value === null ? '' : String(value)))
  }, [value])
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      className={fieldClass}
      value={text}
      placeholder={placeholder}
      onChange={event => {
        setText(event.target.value)
        onValue(readCm(event.target.value))
      }}
    />
  )
}

/**
 * ENG-1191 — Scale chart settings: product name, real size (filled from the wired product's link,
 * editable), pose (auto-picked, changeable) and the person's height.
 */
export function ScaleChartFields({
  options,
  productOptions,
  onChange,
}: {
  options: Options
  /** Options on the product block wired into Product, where ENG-1188 saved the size from the link. */
  productOptions: Options | undefined
  onChange: (next: Options) => void
}) {
  const own = productSizeFromOptions(options)
  const fromProduct = productSizeFromOptions(productOptions)
  const size = own ?? fromProduct
  const productName = typeof options.productName === 'string' ? options.productName : ''
  const wiredName = typeof productOptions?.productName === 'string' ? productOptions.productName.trim() : ''
  const autoPose = pickScaleChartPose(productName.trim() || wiredName || 'product', size)
  const spec = resolveScaleChartSpec(options, productOptions)
  const prompt = spec ? buildScaleChartPrompt(spec) : null

  function setAxis(key: (typeof AXES)[number]['key'], cm: number | null) {
    const base = own ?? fromProduct ?? { heightCm: null, widthCm: null, depthCm: null, source: 'user' as const }
    onChange(withProductSizeOptions(options, { ...base, [key]: cm, source: 'user' }))
  }

  function setOption(key: string, value: PowerNodeOptionValue | null) {
    const next = { ...options }
    if (value === null) delete next[key]
    else next[key] = value
    onChange(next)
  }

  return (
    <div className="grid gap-3" aria-label="Scale chart settings">
      <label className="grid gap-1 text-sm">
        <span className="text-muted-foreground">Product name</span>
        <input
          aria-label="Product name"
          className={fieldClass}
          value={productName}
          placeholder="e.g. backpack"
          onChange={event => setOption('productName', event.target.value || null)}
        />
      </label>
      <fieldset className="grid gap-1 text-sm">
        <legend className="mb-1 text-muted-foreground">Product size (cm)</legend>
        <div className="grid grid-cols-3 gap-2">
          {AXES.map(axis => (
            <label key={axis.key} className="grid gap-1">
              <span className="text-xs text-muted-foreground">{axis.label}</span>
              <CmInput
                label={`Product ${axis.label.toLowerCase()} in cm`}
                value={size?.[axis.key] ?? null}
                onValue={cm => setAxis(axis.key, cm)}
              />
            </label>
          ))}
        </div>
        <span className="text-xs text-muted-foreground">
          {own?.source === 'user'
            ? 'Your numbers.'
            : size
              ? 'Read from the product link. Change them if they look wrong.'
              : 'Type at least one side.'}
        </span>
      </fieldset>
      <label className="grid gap-1 text-sm">
        <span className="text-muted-foreground">Pose</span>
        <select
          aria-label="Pose"
          className={fieldClass}
          value={isScaleChartPose(options.pose) ? options.pose : ''}
          onChange={event => setOption('pose', event.target.value || null)}
        >
          <option value="">Auto ({SCALE_CHART_POSE_LABEL[autoPose]})</option>
          {SCALE_CHART_POSES.map(pose => (
            <option key={pose} value={pose}>
              {SCALE_CHART_POSE_LABEL[pose]}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        <span className="text-muted-foreground">Person’s height (cm)</span>
        <CmInput
          label="Person’s height in cm"
          value={typeof options.personHeightCm === 'number' ? options.personHeightCm : null}
          placeholder={String(DEFAULT_PERSON_HEIGHT_CM)}
          onValue={cm => setOption('personHeightCm', cm)}
        />
      </label>
      {prompt ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Prompt it will send</summary>
          <p aria-label="Scale chart prompt" className="mt-1 whitespace-pre-wrap rounded-control bg-muted px-3 py-2 text-xs leading-snug text-foreground">
            {prompt}
          </p>
        </details>
      ) : null}
    </div>
  )
}
