'use client'

import { useEffect } from 'react'
import { Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import { AutoPrint } from './AutoPrint'
import '@/app/dashboard/clients/print.css'

/**
 * Shared printable view for Sample / Q&A / Master lens print routes (U12).
 *
 * Visible on-screen as a clean read-only document with a sticky toolbar that
 * exposes a "Download as PDF" button. At print time the toolbar disappears
 * (`.no-print`) and the printed surface uses `print.css` page rules to drop
 * the dashboard chrome's margins.
 *
 * The workflow expected from U10's version-history accordion: clicking the
 * Download link opens this page in a new tab with `?print=1`, the
 * `<AutoPrint>` effect fires `window.print()`, and the user picks
 * "Save as PDF" in the browser print dialog. Zero new dependencies.
 *
 * NOTE: the route lives inside `/dashboard/.../print`, so the dashboard
 * layout's header/nav still wrap this component on screen. We don't try to
 * escape it — `.no-print` + `@page { margin: 0 }` keep the actual PDF clean.
 */

interface PrintableLensViewProps {
  publicationName: string
  lensTypeLabel: 'Sample Lens' | 'Q&A Lens' | 'Master Lens'
  versionNumber: number
  creatorName: string | null
  generatedAt: string
  markdown: string
  isDefinitive: boolean
  autoPrint: boolean
}

export function PrintableLensView({
  publicationName,
  lensTypeLabel,
  versionNumber,
  creatorName,
  generatedAt,
  markdown,
  isDefinitive,
  autoPrint,
}: PrintableLensViewProps) {
  const generatedDateLabel = new Date(generatedAt).toLocaleDateString()

  // Toggle a body-level class so print.css can target the dashboard layout's
  // ancestors (aside/header/main wrappers) and release their viewport-clipping
  // sizing at print time. Without this the PDF captures only the visible
  // viewport instead of the full document.
  useEffect(() => {
    document.body.classList.add('lens-print-mode')
    return () => {
      document.body.classList.remove('lens-print-mode')
    }
  }, [])

  return (
    <div className="printable-lens min-h-screen bg-white text-black">
      {/* Sticky toolbar — hidden at print time via `.no-print`. */}
      <div className="no-print sticky top-0 z-10 bg-white border-b border-gray-200 px-6 py-3 flex items-center justify-between">
        <div className="text-sm text-gray-600">
          <span className="font-semibold text-gray-900">{publicationName}</span>
          <span aria-hidden="true"> · </span>
          <span>{lensTypeLabel}</span>
          <span aria-hidden="true"> · </span>
          <span>v{versionNumber}</span>
          {isDefinitive && (
            <span className="ml-2 text-[10px] uppercase tracking-wide bg-emerald-500/10 text-emerald-700 px-1.5 py-0.5 rounded">
              Definitive
            </span>
          )}
        </div>
        <Button
          onClick={() => {
            if (typeof window !== 'undefined' && typeof window.print === 'function') {
              window.print()
            }
          }}
          size="sm"
          variant="default"
        >
          <Printer className="w-4 h-4 mr-2" />
          Download as PDF
        </Button>
      </div>

      {/* Printable content */}
      <article className="printable-content max-w-3xl mx-auto px-8 py-12">
        <header className="mb-8 border-b border-gray-300 pb-6">
          <h1 className="text-3xl font-bold mb-2 text-black">
            {publicationName}
          </h1>
          <p className="text-lg text-gray-700">
            {lensTypeLabel} · Version {versionNumber}
            {isDefinitive ? ' · Definitive' : ''}
          </p>
        </header>

        <GuideRenderer markdown={markdown} />

        <footer className="mt-12 pt-6 border-t border-gray-300 text-xs text-gray-600 print-footer">
          <p>
            {publicationName} — {lensTypeLabel} v{versionNumber}
          </p>
          {creatorName && <p>Created by {creatorName}</p>}
          <p>Generated {generatedDateLabel}</p>
        </footer>
      </article>

      {autoPrint && <AutoPrint />}
    </div>
  )
}
