'use client'

import { useEffect, useReducer } from 'react'
import { useRouter } from 'next/navigation'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { ArrowRight, Loader2, Palette, Sparkles } from 'lucide-react'
import {
  analyzeBrand,
  fetchSystemTemplates,
  generateTemplates as generateTemplatesApi,
  saveTemplate as saveTemplateApi,
  uploadLogo,
} from './generate-dialog/api'
import { reducer, initialState } from './generate-dialog/reducer'
import { BrandPreviewStep } from './generate-dialog/BrandPreviewStep'
import { TemplatePreviewCard } from './generate-dialog/TemplatePreviewCard'

const MAX_LOGO_BYTES = 10 * 1024 * 1024
const ALLOWED_LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onTemplateCreated: () => void
}

export function GenerateTemplateDialog({ open, onOpenChange, onTemplateCreated }: Props) {
  const router = useRouter()
  const [state, dispatch] = useReducer(reducer, initialState)

  // Run brand analysis when the dialog opens.
  useEffect(() => {
    if (!open) return
    dispatch({ type: 'RESET' })

    const controller = new AbortController()
    analyzeBrand(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        if (!data.hasBrandKnowledge) {
          dispatch({ type: 'ANALYZE_NO_BRAND' })
        } else {
          dispatch({ type: 'ANALYZE_SUCCESS', brandProfile: data.brandProfile ?? null })
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        dispatch({ type: 'ANALYZE_FAILURE', error: err instanceof Error ? err.message : 'Failed to connect to the server' })
      })

    return () => controller.abort()
  }, [open])

  // Lazy-load system templates when user switches to 'base' mode.
  useEffect(() => {
    if (state.generationMode !== 'base') return
    if (state.systemTemplates !== null || state.loadingSystemTemplates) return

    dispatch({ type: 'SYSTEM_TEMPLATES_LOADING' })
    const controller = new AbortController()
    fetchSystemTemplates(controller.signal)
      .then((templates) => {
        if (!controller.signal.aborted) {
          dispatch({ type: 'SYSTEM_TEMPLATES_LOADED', templates })
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          dispatch({ type: 'SYSTEM_TEMPLATES_ERROR', error: err instanceof Error ? err.message : 'Failed to load base templates' })
        }
      })

    return () => controller.abort()
  }, [state.generationMode, state.systemTemplates, state.loadingSystemTemplates])

  const handleLogoUpload = async (file: File) => {
    if (file.size > MAX_LOGO_BYTES) {
      dispatch({ type: 'LOGO_UPLOAD_ERROR', error: 'Logo must be under 10MB' })
      return
    }
    if (!ALLOWED_LOGO_TYPES.includes(file.type)) {
      dispatch({ type: 'LOGO_UPLOAD_ERROR', error: 'Logo must be PNG, JPEG, WebP, or GIF' })
      return
    }
    dispatch({ type: 'LOGO_UPLOAD_START' })
    try {
      const url = await uploadLogo(file)
      dispatch({ type: 'LOGO_UPLOAD_SUCCESS', logoUrl: url })
    } catch (err) {
      dispatch({ type: 'LOGO_UPLOAD_ERROR', error: err instanceof Error ? err.message : 'Failed to upload logo' })
    }
  }

  const handleGenerate = async (baseTemplateId?: string) => {
    if (!state.brandProfile) return
    dispatch({ type: 'GENERATE_START' })
    try {
      const templates = await generateTemplatesApi(state.brandProfile, state.options, baseTemplateId)
      dispatch({ type: 'GENERATE_SUCCESS', templates })
    } catch (err) {
      dispatch({ type: 'GENERATE_FAILURE', error: err instanceof Error ? err.message : 'Failed to generate templates' })
    }
  }

  const handleSave = async (index: number) => {
    const template = state.templates[index]
    if (!template) return
    dispatch({ type: 'SAVE_START', index })
    try {
      await saveTemplateApi(template)
      onOpenChange(false)
      onTemplateCreated()
    } catch (err) {
      dispatch({ type: 'SAVE_FAILURE', error: err instanceof Error ? err.message : 'Failed to save template' })
    }
  }

  const dialogWidth =
    state.step === 'preview-select' ? 'max-w-3xl' :
    (state.step === 'brand-preview' && state.generationMode === 'base') ? 'max-w-2xl' :
    'max-w-lg'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`${dialogWidth} max-h-[85vh] !flex !flex-col gap-0`}>
        <DialogHeader className="shrink-0 pb-4">
          <DialogTitle className="flex items-center gap-2 font-display">
            <Sparkles className="w-5 h-5 text-primary" />
            {state.step === 'no-brand' ? 'No Brand Knowledge Found' :
             state.step === 'preview-select' ? 'Choose a Template' :
             'AI Template Generator'}
          </DialogTitle>
          <DialogDescription>
            {state.step === 'analyzing' && 'Analyzing your brand knowledge...'}
            {state.step === 'brand-preview' && 'Review your brand elements and choose how to generate templates.'}
            {state.step === 'generating' && 'Creating template variations from your brand...'}
            {state.step === 'preview-select' && 'Select a template to save to your library.'}
            {state.step === 'no-brand' && 'Add brand knowledge to generate branded templates.'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto min-h-0 -mx-6 px-6 pb-1">
          {state.error && (
            <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-4 py-3 mb-4">
              <p className="text-sm text-destructive">{state.error}</p>
              {!state.brandProfile && state.step === 'brand-preview' && (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  onClick={() => {
                    onOpenChange(false)
                    setTimeout(() => onOpenChange(true), 100)
                  }}
                >
                  Try Again
                </Button>
              )}
            </div>
          )}

          {state.step === 'analyzing' && (
            <div className="flex flex-col items-center justify-center py-12">
              <Loader2 className="w-8 h-8 animate-spin text-primary mb-4" />
              <p className="text-sm text-muted-foreground">Analyzing your brand knowledge...</p>
            </div>
          )}

          {state.step === 'no-brand' && (
            <div className="flex flex-col items-center py-8">
              <Palette className="w-12 h-12 text-muted-foreground/40 mb-4" />
              <p className="text-sm text-muted-foreground text-center max-w-sm mb-6">
                No brand knowledge found. Add your brand colors, logo, or upload social media posts to get started.
              </p>
              <Button
                onClick={() => {
                  onOpenChange(false)
                  router.push('/dashboard/templates?tab=brand-kit')
                }}
                className="gap-2"
              >
                <ArrowRight className="w-4 h-4" />
                Go to Brand Kit
              </Button>
            </div>
          )}

          {state.step === 'brand-preview' && state.brandProfile && (
            <BrandPreviewStep
              brandProfile={state.brandProfile}
              options={state.options}
              generationMode={state.generationMode}
              systemTemplates={state.systemTemplates}
              loadingSystemTemplates={state.loadingSystemTemplates}
              logoUploading={state.logoUploading}
              onUpdateBrand={(bp) => dispatch({ type: 'UPDATE_BRAND', brandProfile: bp })}
              onUpdateOptions={(patch) => dispatch({ type: 'UPDATE_OPTIONS', options: patch })}
              onSetGenerationMode={(mode) => dispatch({ type: 'SET_GENERATION_MODE', mode })}
              onLogoUpload={handleLogoUpload}
              onLogoRemove={() => dispatch({ type: 'LOGO_REMOVE' })}
              onGenerateAi={() => handleGenerate()}
              onGenerateBase={(id) => handleGenerate(id)}
            />
          )}

          {state.step === 'generating' && (
            <div className="flex flex-col items-center justify-center py-12">
              <Loader2 className="w-8 h-8 animate-spin text-primary mb-4" />
              <p className="text-sm text-muted-foreground">
                Generating template{state.options.templateCount > 1 && state.generationMode === 'ai' ? ` (${state.options.templateCount} variations)` : ''}...
              </p>
              <p className="text-xs text-muted-foreground/60 mt-1">This may take 10-20 seconds</p>
            </div>
          )}

          {state.step === 'preview-select' && state.templates.length > 0 && (
            <div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {state.templates.map((template, idx) => (
                  <TemplatePreviewCard
                    key={idx}
                    template={template}
                    onSelect={() => handleSave(idx)}
                    isSaving={state.savingIndex === idx}
                    disabled={state.savingIndex !== null}
                  />
                ))}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="mt-4 w-full"
                onClick={() => dispatch({ type: 'BACK_TO_OPTIONS' })}
                disabled={state.savingIndex !== null}
              >
                Back to Options
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
