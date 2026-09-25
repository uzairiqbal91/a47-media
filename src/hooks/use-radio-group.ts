'use client'

/**
 * A47 New Direction · roving-focus radio group (no dependency).
 * Goes to: src/hooks/use-radio-group.ts
 *
 * Used by: Home type chips (hero-prompt.tsx), the stage view toggle (stage-header.tsx). The create
 * panel's media tabs, Quantity options and filter chips should use it too when they are rebuilt.
 *
 * Behaviour (Figma › Pill: "role=radio in a radiogroup. Keyboard: arrows move, Space picks"):
 *  - one tab stop: the picked option (tabIndex 0), the rest -1;
 *  - ← → ↑ ↓ move focus (wrapping), Home / End jump; focus moves, the pick does not;
 *  - Space or Enter picks (native <button> click).
 * Note: WAI-ARIA's radio pattern also picks on arrow keys. The Figma note says arrows only move,
 * so that's what this does. Flip `pickOnArrow` if Fish prefers the APG behaviour.
 *
 * Why not Radix RadioGroup: @radix-ui/react-radio-group isn't installed, and adding a dependency
 * during the 27 Sep freeze is a risk for ~40 lines.
 */

import { useCallback, useRef, type KeyboardEvent } from 'react'

type Options<T extends string> = {
  options: readonly T[]
  value: T
  onChange: (value: T) => void
  pickOnArrow?: boolean
}

export function useRadioGroup<T extends string>({ options, value, onChange, pickOnArrow = false }: Options<T>) {
  const refs = useRef(new Map<T, HTMLButtonElement | null>())

  const move = useCallback(
    (from: T, step: number | 'first' | 'last') => {
      const index = options.indexOf(from)
      const nextIndex =
        step === 'first' ? 0 : step === 'last' ? options.length - 1 : (index + step + options.length) % options.length
      const next = options[nextIndex]
      refs.current.get(next)?.focus()
      if (pickOnArrow) onChange(next)
    },
    [onChange, options, pickOnArrow],
  )

  const getRadioProps = (option: T) => ({
    type: 'button' as const,
    role: 'radio' as const,
    'aria-checked': value === option,
    tabIndex: value === option ? 0 : -1,
    ref: (element: HTMLButtonElement | null) => {
      refs.current.set(option, element)
    },
    onClick: () => onChange(option),
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      const step =
        event.key === 'ArrowRight' || event.key === 'ArrowDown'
          ? 1
          : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
            ? -1
            : event.key === 'Home'
              ? 'first'
              : event.key === 'End'
                ? 'last'
                : null
      if (step === null) return
      event.preventDefault()
      move(option, step)
    },
  })

  return { getRadioProps }
}
