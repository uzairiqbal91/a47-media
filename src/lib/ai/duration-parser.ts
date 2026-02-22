/**
 * Parse duration from format spec_details into seconds.
 *
 * Handles:
 *  - Numeric `duration_seconds` field (preferred)
 *  - Numeric `duration_min` / `duration_max` fields (uses max as target)
 *  - String with explicit units: "60 seconds", "2 minutes"
 *  - Range: "30-60" (averages, treated as seconds)
 *  - Bare number: "45" (always treated as seconds)
 *  - Default: 60 seconds
 */
export function parseDurationSeconds(specDetails: Record<string, unknown>): number {
  if (typeof specDetails?.duration_seconds === 'number') return specDetails.duration_seconds;

  // Handle duration_min / duration_max (common in format_specs table)
  const dMax = typeof specDetails?.duration_max === 'number' ? specDetails.duration_max : null;
  const dMin = typeof specDetails?.duration_min === 'number' ? specDetails.duration_min : null;
  if (dMax !== null && dMin !== null) return dMax;
  if (dMax !== null) return dMax;
  if (dMin !== null) return dMin;

  const durStr = String(specDetails?.duration || '');

  // Explicit minutes
  const minMatch = durStr.match(/(\d+)\s*(?:min|minute)/i);
  if (minMatch) return parseInt(minMatch[1]) * 60;

  // Explicit seconds
  const secMatch = durStr.match(/(\d+)\s*(?:sec|second|s\b)/i);
  if (secMatch) return parseInt(secMatch[1]);

  // Range (always seconds)
  const rangeMatch = durStr.match(/(\d+)\s*-\s*(\d+)/);
  if (rangeMatch) return Math.round((parseInt(rangeMatch[1]) + parseInt(rangeMatch[2])) / 2);

  // Bare number (always seconds)
  const bareMatch = durStr.match(/(\d+)/);
  if (bareMatch) return parseInt(bareMatch[1]);

  return 60;
}
