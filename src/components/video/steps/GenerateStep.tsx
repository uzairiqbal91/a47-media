'use client'

import { Button } from '@/components/ui/button'
import { Loader2, Play, AlertCircle, CheckCircle2, Download } from 'lucide-react'

interface GenerateStepProps {
  wizardData: { script: string }
  articleTitle: string
  generating: boolean
  polling: boolean
  saving: boolean
  error: string | null
  result: {
    video_id: string
    status: string
    video_url?: string
    thumbnail_url?: string
  } | null
  onGenerate: () => void
}

export function GenerateStep({
  wizardData,
  articleTitle,
  generating,
  polling,
  saving,
  error,
  result,
  onGenerate,
}: GenerateStepProps) {
  const isProcessing = generating || polling || saving
  const isCompleted = result?.status === 'completed' && result?.video_url

  return (
    <div className="space-y-6">
      <div>
        <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg text-foreground mb-1">
          Generate Video
        </h3>
        <p className="text-sm text-muted-foreground">
          Review your settings and generate the video
        </p>
      </div>

      {/* Summary */}
      <div className="bg-muted/50 rounded-lg p-4 space-y-2">
        <h4 className="text-sm font-semibold text-foreground">Summary</h4>
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Article:</span> {articleTitle}
        </p>
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Script:</span>{' '}
          {wizardData.script.slice(0, 120)}
          {wizardData.script.length > 120 ? '...' : ''}
        </p>
      </div>

      {/* Status Area */}
      <div className="flex flex-col items-center justify-center py-8 gap-4">
        {!isProcessing && !isCompleted && !error && (
          <>
            <Play className="w-12 h-12 text-primary" />
            <Button
              onClick={onGenerate}
              size="lg"
              className="gap-2 bg-primary hover:bg-primary/85 text-lg px-8"
            >
              <Play className="w-5 h-5" />
              Generate Video
            </Button>
            <p className="text-xs text-muted-foreground text-center">
              This typically takes 2-5 minutes
            </p>
          </>
        )}

        {generating && (
          <>
            <Loader2 className="w-12 h-12 animate-spin text-primary" />
            <p className="text-sm font-medium text-foreground">Submitting to HeyGen...</p>
          </>
        )}

        {polling && (
          <>
            <Loader2 className="w-12 h-12 animate-spin text-primary" />
            <div className="text-center">
              <p className="text-sm font-medium text-foreground">Generating your video...</p>
              <p className="text-xs text-muted-foreground mt-1">
                This may take a few minutes. Please don't close this dialog.
              </p>
            </div>
          </>
        )}

        {saving && (
          <>
            <Loader2 className="w-12 h-12 animate-spin text-primary" />
            <p className="text-sm font-medium text-foreground">Saving video...</p>
          </>
        )}

        {error && (
          <div className="flex flex-col items-center gap-3 text-center">
            <AlertCircle className="w-12 h-12 text-destructive" />
            <p className="text-sm text-destructive">{error}</p>
            <Button variant="outline" onClick={onGenerate} className="gap-2">
              Try Again
            </Button>
          </div>
        )}

        {isCompleted && (
          <div className="flex flex-col items-center gap-4 w-full">
            <CheckCircle2 className="w-12 h-12 text-green-500" />
            <p className="text-sm font-medium text-foreground">Video generated successfully!</p>

            {/* Video Player */}
            <div className="w-full rounded-lg overflow-hidden border bg-card">
              <video
                src={result!.video_url}
                controls
                className="w-full"
                poster={result!.thumbnail_url || undefined}
              />
            </div>

            <a
              href={result!.video_url}
              download
              target="_blank"
              rel="noopener noreferrer"
            >
              <Button variant="outline" className="gap-2">
                <Download className="w-4 h-4" />
                Download Video
              </Button>
            </a>
          </div>
        )}
      </div>
    </div>
  )
}
