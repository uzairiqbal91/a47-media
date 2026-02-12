// Figma integration barrel exports
// Single import source for all Figma-related functionality

// Types
export type { FigmaCanvasTemplate, DraftFigmaTemplate, Layer, LayerType } from './types'

// API functions
export {
  getTemplates,
  getTemplate,
  updateTemplate,
  deleteTemplate,
  convertTemplate,
  renderTemplate,
  mapBackendToTemplate,
  mapListItemToTemplate,
  mapTemplateToBackend,
  ApiError,
} from './api'

export type {
  BackendLayer,
  BackendInputField,
  BackendTemplate,
  BackendTemplateListItem,
  ConvertResponse,
  RenderResponse,
} from './api'

// Content mapping utilities
export {
  mapContentToTemplateInputs,
  mapSlideToTemplateInputs,
} from './content-mapper'

// Template storage utilities
export {
  saveTemplateOverrides,
  loadTemplateOverrides,
  clearTemplateOverrides,
  mergeTemplateWithOverrides,
  encodeAutomationConfig,
  decodeAutomationConfig,
  applyAutomationConfig,
} from './template-storage'

export type { TemplateOverrides } from './template-storage'
