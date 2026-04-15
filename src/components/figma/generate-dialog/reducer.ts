import type { BrandProfile, GeneratedTemplate, GenerationMode, Step, SystemTemplate, TemplateOptions } from './types'
import { DEFAULT_OPTIONS } from './types'

export interface DialogState {
  step: Step
  brandProfile: BrandProfile | null
  templates: GeneratedTemplate[]
  error: string | null
  savingIndex: number | null
  logoUploading: boolean
  generationMode: GenerationMode
  systemTemplates: SystemTemplate[] | null
  loadingSystemTemplates: boolean
  options: TemplateOptions
}

export const initialState: DialogState = {
  step: 'analyzing',
  brandProfile: null,
  templates: [],
  error: null,
  savingIndex: null,
  logoUploading: false,
  generationMode: 'ai',
  systemTemplates: null,
  loadingSystemTemplates: false,
  options: { ...DEFAULT_OPTIONS },
}

export type Action =
  | { type: 'RESET' }
  | { type: 'ANALYZE_SUCCESS'; brandProfile: BrandProfile | null }
  | { type: 'ANALYZE_NO_BRAND' }
  | { type: 'ANALYZE_FAILURE'; error: string }
  | { type: 'UPDATE_BRAND'; brandProfile: BrandProfile }
  | { type: 'UPDATE_OPTIONS'; options: Partial<TemplateOptions> }
  | { type: 'SET_GENERATION_MODE'; mode: GenerationMode }
  | { type: 'SYSTEM_TEMPLATES_LOADING' }
  | { type: 'SYSTEM_TEMPLATES_LOADED'; templates: SystemTemplate[] }
  | { type: 'SYSTEM_TEMPLATES_ERROR'; error: string }
  | { type: 'LOGO_UPLOAD_START' }
  | { type: 'LOGO_UPLOAD_SUCCESS'; logoUrl: string }
  | { type: 'LOGO_UPLOAD_ERROR'; error: string }
  | { type: 'LOGO_REMOVE' }
  | { type: 'GENERATE_START' }
  | { type: 'GENERATE_SUCCESS'; templates: GeneratedTemplate[] }
  | { type: 'GENERATE_FAILURE'; error: string }
  | { type: 'SAVE_START'; index: number }
  | { type: 'SAVE_FAILURE'; error: string }
  | { type: 'BACK_TO_OPTIONS' }
  | { type: 'CLEAR_ERROR' }

export function reducer(state: DialogState, action: Action): DialogState {
  switch (action.type) {
    case 'RESET':
      return { ...initialState }

    case 'ANALYZE_SUCCESS': {
      const bp = action.brandProfile
      if (!bp) return { ...state, step: 'brand-preview' }
      // Seed defaults from brand knowledge.
      const nextOptions: TemplateOptions = { ...state.options }
      if (bp.suggestedTone) nextOptions.contentTone = bp.suggestedTone
      if (bp.colors.length > 0) {
        nextOptions.headlineColor = bp.colors[0]
        nextOptions.accentColor = bp.colors[0]
      }
      return { ...state, step: 'brand-preview', brandProfile: bp, options: nextOptions }
    }

    case 'ANALYZE_NO_BRAND':
      return { ...state, step: 'no-brand' }

    case 'ANALYZE_FAILURE':
      return { ...state, step: 'brand-preview', error: action.error }

    case 'UPDATE_BRAND':
      return { ...state, brandProfile: action.brandProfile }

    case 'UPDATE_OPTIONS':
      return { ...state, options: { ...state.options, ...action.options } }

    case 'SET_GENERATION_MODE':
      return { ...state, generationMode: action.mode, systemTemplates: null }

    case 'SYSTEM_TEMPLATES_LOADING':
      return { ...state, loadingSystemTemplates: true }

    case 'SYSTEM_TEMPLATES_LOADED':
      return { ...state, loadingSystemTemplates: false, systemTemplates: action.templates }

    case 'SYSTEM_TEMPLATES_ERROR':
      return { ...state, loadingSystemTemplates: false, error: action.error }

    case 'LOGO_UPLOAD_START':
      return { ...state, logoUploading: true, error: null }

    case 'LOGO_UPLOAD_SUCCESS':
      return {
        ...state,
        logoUploading: false,
        brandProfile: state.brandProfile
          ? { ...state.brandProfile, logoUrl: action.logoUrl }
          : state.brandProfile,
      }

    case 'LOGO_UPLOAD_ERROR':
      return { ...state, logoUploading: false, error: action.error }

    case 'LOGO_REMOVE':
      return {
        ...state,
        brandProfile: state.brandProfile
          ? { ...state.brandProfile, logoUrl: undefined }
          : state.brandProfile,
      }

    case 'GENERATE_START':
      return { ...state, step: 'generating', error: null }

    case 'GENERATE_SUCCESS':
      return { ...state, step: 'preview-select', templates: action.templates }

    case 'GENERATE_FAILURE':
      return { ...state, step: 'brand-preview', error: action.error }

    case 'SAVE_START':
      return { ...state, savingIndex: action.index, error: null }

    case 'SAVE_FAILURE':
      return { ...state, savingIndex: null, error: action.error }

    case 'BACK_TO_OPTIONS':
      return { ...state, step: 'brand-preview', templates: [] }

    case 'CLEAR_ERROR':
      return { ...state, error: null }

    default:
      return state
  }
}
