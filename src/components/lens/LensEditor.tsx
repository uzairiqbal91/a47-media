'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/Button'
import { LensTestFlow } from './LensTestFlow'

interface LensEditorProps {
  lensId: string
  lensName: string
  currentVersionId: string
  currentVersionNumber: number
  initialMarkdown: string
  initialJson?: any
}

export function LensEditor({
  lensId,
  lensName,
  currentVersionId,
  currentVersionNumber,
  initialMarkdown,
  initialJson
}: LensEditorProps) {
  const router = useRouter()
  const [markdown, setMarkdown] = useState(initialMarkdown)
  const [isSaving, setIsSaving] = useState(false)
  const [hasChanges, setHasChanges] = useState(false)
  const [showTestFlow, setShowTestFlow] = useState(false)

  const handleMarkdownChange = (value: string) => {
    setMarkdown(value)
    setHasChanges(value !== initialMarkdown)
  }

  const handleTestLens = () => {
    setShowTestFlow(true)
  }

  const handleApproveTest = async () => {
    // If test is approved, save the lens
    await handleSave()
  }

  const handleRejectTest = () => {
    // Close test flow and allow user to continue editing
    setShowTestFlow(false)
  }

  const handleSave = async () => {
    if (!hasChanges) return

    setIsSaving(true)

    try {
      const supabase = createClient()

      // Set all versions to not current
      await supabase
        .from('lens_versions')
        .update({ is_current: false })
        .eq('lens_id', lensId)

      // Create new version
      const { error } = await supabase
        .from('lens_versions')
        .insert({
          lens_id: lensId,
          version_number: currentVersionNumber + 1,
          markdown_content: markdown,
          json_payload: initialJson,
          is_current: true
        })

      if (error) throw error

      // Redirect to lens detail page
      router.push(`/dashboard/lens/${lensId}`)
      router.refresh()
    } catch (error) {
      console.error('Error saving lens:', error)
      alert('Failed to save lens. Please try again.')
      setIsSaving(false)
    }
  }

  return (
    <>
      {/* Header */}
      <div className="mb-6 flex items-center justify-between">
        <div>
          <Link
            href={`/dashboard/lens/${lensId}`}
            className="inline-flex items-center gap-2 text-neutral-600 hover:text-brand mb-3 transition-colors"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Back to Lens
          </Link>
          <h1 className="text-3xl font-bold text-neutral-900 mb-1">
            Edit: {lensName}
          </h1>
          <p className="text-neutral-600">
            Make changes to your House Lens content
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Link href={`/dashboard/lens/${lensId}`}>
            <Button variant="ghost" size="lg">
              Cancel
            </Button>
          </Link>
          <Button
            variant="outline"
            size="lg"
            onClick={handleTestLens}
            disabled={!hasChanges}
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
            </svg>
            Test Changes
          </Button>
          <Button
            variant="primary"
            size="lg"
            onClick={handleSave}
            disabled={!hasChanges || isSaving}
            isLoading={isSaving}
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
            {isSaving ? 'Saving...' : 'Save as New Version'}
          </Button>
        </div>
      </div>

      {/* Test Flow Section */}
      {showTestFlow && (
        <div className="mb-6 bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-8">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-xl font-bold text-neutral-900">Test Your Edited Lens</h2>
            <button
              onClick={() => setShowTestFlow(false)}
              className="text-neutral-500 hover:text-neutral-700 transition-colors"
            >
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
          <LensTestFlow
            lensMarkdown={markdown}
            onApprove={handleApproveTest}
            onReject={handleRejectTest}
            showActions={true}
          />
        </div>
      )}

      {/* Editor */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 overflow-hidden">
        {/* Toolbar */}
        <div className="bg-white/60 border-b border-neutral-200 px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <span className="text-sm font-semibold text-neutral-700">
              Markdown Editor
            </span>
            <span className="text-xs text-neutral-500">
              Version {currentVersionNumber} → {currentVersionNumber + 1}
            </span>
          </div>

          {hasChanges && (
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-600">
              <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
              </svg>
              Unsaved Changes
            </span>
          )}
        </div>

        {/* Editor Area */}
        <div className="p-6">
          <textarea
            value={markdown}
            onChange={(e) => handleMarkdownChange(e.target.value)}
            className="w-full h-[600px] p-6 font-mono text-sm bg-neutral-50 border-2 border-neutral-200 rounded-xl focus:border-brand focus:outline-none transition-colors resize-none"
            placeholder="Enter your House Lens content in markdown format..."
          />
        </div>

        {/* Footer Info */}
        <div className="bg-white/60 border-t border-neutral-200 px-6 py-4">
          <div className="flex items-start gap-3">
            <svg className="w-5 h-5 text-blue-500 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div>
              <p className="text-sm font-semibold text-neutral-900 mb-1">
                Editing Tips
              </p>
              <ul className="text-xs text-neutral-600 space-y-1">
                <li>• Use markdown syntax for formatting (# for headers, ** for bold, * for italics)</li>
                <li>• Changes will be saved as version {currentVersionNumber + 1}</li>
                <li>• Previous versions remain accessible in the version history</li>
              </ul>
            </div>
          </div>
        </div>
      </div>

      {/* Preview Section (Optional Enhancement) */}
      <div className="mt-6 bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 overflow-hidden">
        <div className="bg-white/60 border-b border-neutral-200 px-6 py-4">
          <h2 className="text-lg font-bold text-neutral-900">Preview</h2>
        </div>
        <div className="p-6">
          <div className="prose prose-neutral max-w-none">
            <div className="whitespace-pre-wrap text-sm bg-white rounded-xl p-6 border border-neutral-200 max-h-96 overflow-y-auto">
              {markdown || 'Your lens content will appear here...'}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
