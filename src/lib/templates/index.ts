// Template utilities barrel export

// Template fetching and grouping
export {
  getTemplatesForCarousel,
  groupTemplatesBySlideType,
} from './getTemplatesForCarousel'

export type { TemplateForAI } from './getTemplatesForCarousel'

// Template formatting for AI prompts
export {
  formatTemplatesForPrompt,
  formatTemplatesAsJSON,
} from './formatTemplatesForPrompt'

// Re-export commonly-used types for convenience
export type {
  CarouselTemplate,
  TemplateSelectionCriteria,
  TemplateTextLimit,
  TemplateInputField,
  TemplateStatus,
  SlideType,
  StoryTone,
  ContentSignal,
} from '@/types/database'
