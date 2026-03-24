// Figma integration barrel exports
// Single import source for all Figma-related functionality

// Types
export type { FigmaCanvasTemplate, DraftFigmaTemplate, Layer, LayerType, DbFigmaTemplate, DbFigmaTemplateLayer } from './types'
export { mapDbToTemplate } from './types'

// API functions
export {
  getTemplates,
  getTemplate,
  updateTemplate,
  deleteTemplate,
  convertTemplate,
  uploadRenderedImage,
  layersToDbFormat,
  ApiError,
} from './api'

export type {
  TemplateListItem,
  ConvertResponse,
} from './api'

// Layer detection
export { detectLayers } from './layer-detector'
export type { DetectedLayer, DetectedAsset, DetectionResult } from './layer-detector'

// Template conversion
export { convertFigmaToTemplate } from './template-converter'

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
