'use client'

import { createContext, useContext, type ReactNode } from 'react'

/**
 * Phase 1.5 (D2) — carries the staff agentic ad-hoc-create href (or null for non-staff) resolved once
 * server-side in the dashboard layout, so the scattered "Create" entry points can repoint without each
 * re-resolving staff-ness + the personal workspace. Entry points read it via {@link useAdHocCreateHref},
 * passing their own wizard link as the non-staff fallback.
 */
const AdHocCreateContext = createContext<string | null>(null)

export function AdHocCreateProvider({ href, children }: { href: string | null; children: ReactNode }) {
  return <AdHocCreateContext.Provider value={href}>{children}</AdHocCreateContext.Provider>
}

/** The ad-hoc "Create" href: the staff agentic home when available, else the caller's wizard fallback. */
export function useAdHocCreateHref(fallback: string): string {
  return useContext(AdHocCreateContext) ?? fallback
}

/** The raw staff agentic home (or null for non-staff). Use when the fallback varies per item (e.g. a
 *  per-article wizard link inside a map, where a per-item useAdHocCreateHref call would break the
 *  rules of hooks): call this once, then `agenticHome ?? perItemFallback` inline. */
export function useAgenticHome(): string | null {
  return useContext(AdHocCreateContext)
}
