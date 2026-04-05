'use client'

import { useCallback, useState } from 'react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

interface DragDropZoneProps {
  onFileSelect: (file: File, content: Record<string, unknown>) => void
  onSvgSelect?: (file: File, svgString: string) => void
  isLoading: boolean
}

export function DragDropZone({ onFileSelect, onSvgSelect, isLoading }: DragDropZoneProps) {
  const [isDragging, setIsDragging] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)

  const MAX_FILE_SIZE = 100 * 1024 * 1024 // 100MB

  const handleFile = useCallback(async (file: File) => {
    setError(null)

    const isSvg = file.name.toLowerCase().endsWith('.svg')
    const isJson = file.name.toLowerCase().endsWith('.json')

    if (!isJson && !isSvg) {
      setError('Please upload a .json or .svg file')
      return
    }

    if (file.size > MAX_FILE_SIZE) {
      setError(
        `File is too large (${(file.size / 1024 / 1024).toFixed(0)}MB). Maximum upload size is 100MB. ` +
        'Try exporting fewer frames from Figma, or reduce embedded image sizes in your design.'
      )
      return
    }

    try {
      const text = await file.text()

      if (isSvg) {
        if (!onSvgSelect) {
          setError('SVG uploads are not supported here')
          return
        }
        setSelectedFile(file)
        onSvgSelect(file, text)
      } else {
        const json = JSON.parse(text)
        setSelectedFile(file)
        onFileSelect(file, json)
      }
    } catch {
      setError(
        isJson
          ? 'Invalid JSON file. Please check the file and try again.'
          : 'Failed to read SVG file. Please check the file and try again.'
      )
    }
  }, [onFileSelect, onSvgSelect])

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
  }, [])

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)

    const file = e.dataTransfer.files[0]
    if (file) handleFile(file)
  }, [handleFile])

  const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) handleFile(file)
  }, [handleFile])

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  return (
    <div className="space-y-4">
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          'relative border-2 border-dashed rounded-2xl p-12 text-center transition-all duration-300',
          isDragging
            ? 'border-primary bg-primary/5'
            : 'border bg-card hover:border-foreground/20'
        )}
      >
        <input
          type="file"
          accept=".json,.svg"
          onChange={handleInputChange}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          disabled={isLoading}
        />

        <div className="flex flex-col items-center">
          <div className={cn(
            'w-16 h-16 rounded-2xl flex items-center justify-center mb-6 transition-colors',
            isDragging ? 'bg-primary/20' : 'bg-muted'
          )}>
            <svg className={cn('w-8 h-8', isDragging ? 'text-primary' : 'text-muted-foreground/60')} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
            </svg>
          </div>

          <h3 className="text-lg font-semibold text-foreground mb-2">
            Drop your template file here
          </h3>
          <p className="text-sm text-muted-foreground mb-4">
            Accepts .json (Figma plugin export) or .svg (Figma SVG export). Max 100MB.
          </p>
          <Button variant="outline" size="sm" className="pointer-events-none">
            Browse files
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-destructive/5 border border-destructive/20 transition-all duration-300">
          <svg className="w-5 h-5 text-destructive shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <p className="text-sm text-destructive">{error}</p>
        </div>
      )}

      {selectedFile && !error && (
        <div className="flex items-center gap-4 p-4 rounded-xl bg-white border border transition-all duration-300">
          <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
            <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-foreground truncate">{selectedFile.name}</p>
            <p className="text-xs text-muted-foreground">{formatFileSize(selectedFile.size)}</p>
          </div>
        </div>
      )}
    </div>
  )
}
