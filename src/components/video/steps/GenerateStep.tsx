'use client'

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Loader2, Play, AlertCircle, CheckCircle2, Download, RefreshCw, AlertTriangle } from 'lucide-react'

interface GenerateStepProps {
  wizardData: { script: string }
  articleTitle: string
  generating: boolean
  polling: boolean
  pollingStartTime: number | null
  saving: boolean
  error: string | null
  result: {
    video_id: string
    status: string
    video_url?: string
    thumbnail_url?: string
  } | null
  onGenerate: () => void
  saveError: string | null
  onRetrySave: () => void
  generatedVideoUrl: string | null
}

function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}m ${seconds.toString().padStart(2, '0')}s`
}

export function GenerateStep({
  wizardData,
  articleTitle,
  generating,
  polling,
  pollingStartTime,
  saving,
  error,
  result,
  onGenerate,
  saveError,
  onRetrySave,
  generatedVideoUrl,
}: GenerateStepProps) {
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    if (!polling || !pollingStartTime) {
      setElapsed(0)
      return
    }
    const interval = setInterval(() => {
      setElapsed(Date.now() - pollingStartTime)
    }, 1000)
    return () => clearInterval(interval)
  }, [polling, pollingStartTime])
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
              {elapsed > 0 && (
                <p className="text-sm font-mono text-primary mt-1">{formatElapsed(elapsed)}</p>
              )}
              <p className="text-xs text-muted-foreground mt-1">
                This may take a few minutes. Please don&apos;t close this dialog.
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
            <p className="text-sm font-medium text-foreground">
              {saveError ? 'Video generated, but saving failed' : 'Video generated and saved to your library!'}
            </p>

            {/* Save Error Banner */}
            {saveError && (
              <div className="w-full rounded-lg border border-destructive/20 bg-destructive/5 p-4 space-y-3">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-destructive mt-0.5 shrink-0" />
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-destructive">Save failed</p>
                    <p className="text-xs text-muted-foreground">{saveError}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={onRetrySave}
                    className="gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry Save
                  </Button>
                  {generatedVideoUrl && (
                    <a
                      href={generatedVideoUrl}
                      download
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Button variant="outline" size="sm" className="gap-1.5">
                        <Download className="w-3.5 h-3.5" />
                        Download Now
                      </Button>
                    </a>
                  )}
                </div>
                <p className="text-[10px] text-muted-foreground">
                  The video link will expire. Please save or download it now.
                </p>
              </div>
            )}

            {/* Video Player */}
            <div className="w-full rounded-lg overflow-hidden border bg-card">
              <video
                src={result!.video_url}
                controls
                className="w-full"
                poster={result!.thumbnail_url || undefined}
              />
            </div>

            {!saveError && (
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
            )}
          </div>
        )}
      </div>
    </div>
  )
}
