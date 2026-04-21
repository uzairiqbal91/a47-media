'use client'

import { useState } from 'react'
import { ChevronDown, ChevronUp, Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { TemplateUploadForm } from './TemplateUploadForm'
import { InternalTemplatesSection } from './InternalTemplatesSection'

interface VideoTemplateCatalogProps {
  userId: string
  isAdmin?: boolean
}

const ADMIN_UPLOAD_PASSWORD = process.env.NEXT_PUBLIC_ADMIN_UPLOAD_PASSWORD ?? 'admin'

export function VideoTemplateCatalog({ userId, isAdmin = false }: VideoTemplateCatalogProps) {
  const [showUpload, setShowUpload] = useState(false)
  const [uploadPasswordInput, setUploadPasswordInput] = useState('')
  const [uploadUnlocked, setUploadUnlocked] = useState(false)
  const [uploadPasswordError, setUploadPasswordError] = useState(false)

  function handleUploadUnlock(e: React.FormEvent) {
    e.preventDefault()
    if (uploadPasswordInput === ADMIN_UPLOAD_PASSWORD) {
      setUploadUnlocked(true)
      setUploadPasswordError(false)
    } else {
      setUploadPasswordError(true)
      setUploadPasswordInput('')
    }
  }

  return (
    <div className="space-y-8">
      {/* A47 Internal Templates */}
      <InternalTemplatesSection />

      {/* Upload Section — admin only, password-protected */}
      {isAdmin && (
        <div className="border-t border-border pt-6">
          <button
            onClick={() => setShowUpload(!showUpload)}
            className="flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors font-sans"
          >
            {showUpload ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            <Lock className="w-3.5 h-3.5" />
            Upload Overlay Template (Admin)
          </button>

          {showUpload && (
            <div className="mt-4">
              {uploadUnlocked ? (
                // Overlay grid is intentionally hidden — no-op after upload (nothing to refresh).
                <TemplateUploadForm userId={userId} onUploaded={() => {}} />
              ) : (
                <form onSubmit={handleUploadUnlock} className="flex items-center gap-3 max-w-sm">
                  <Input
                    type="password"
                    placeholder="Admin password"
                    value={uploadPasswordInput}
                    onChange={(e) => {
                      setUploadPasswordInput(e.target.value)
                      setUploadPasswordError(false)
                    }}
                    className={uploadPasswordError ? 'border-destructive' : ''}
                    autoFocus
                  />
                  <Button type="submit" size="sm" variant="default">Unlock</Button>
                  {uploadPasswordError && (
                    <span className="text-xs text-destructive font-sans">Incorrect password</span>
                  )}
                </form>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
