// Pure formatting helper for the countUp stat animation. Kept free of React /
// Framer / window so the formatting contract is unit-testable in isolation
// (the design tokens and component contract stat block — numbers show thousands separators).

export interface FormatCountOptions {
  /** Trailing string, e.g. "+" or "%" or " min". */
  suffix?: string
  /** Leading string, e.g. "$". */
  prefix?: string
  /** Intl locale for grouping separators. Defaults to en-US. */
  locale?: string
}

/**
 * Format a (possibly fractional, in-flight) count value as display text with
 * locale thousands separators and an optional prefix/suffix. Always rounds to
 * an integer so the animated value never shows decimals.
 */
export function formatCount(value: number, options: FormatCountOptions = {}): string {
  const { suffix = '', prefix = '', locale = 'en-US' } = options
  const rounded = Math.round(value)
  return `${prefix}${rounded.toLocaleString(locale)}${suffix}`
}
