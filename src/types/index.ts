// Central barrel export for all types
// Provides single import source for commonly-used types across the application

// ============================================
// BRAND KIT TYPES
// ============================================
export type {
  BrandKitTemplate,
  TemplateCategory,
  BrandColors,
  BrandKit,
  BrandKitFormState,
  BrandKitUpdateRequest,
  BrandKitResponse,
  TemplateFormState,
} from './brand-kit'

export {
  DEFAULT_BRAND_COLORS,
  TEMPLATE_CATEGORIES,
  MAX_TEMPLATES,
  MAX_GUIDELINES_LENGTH,
  MAX_AVATAR_SIZE,
  ALLOWED_AVATAR_TYPES,
} from './brand-kit'

// ============================================
// FIGMA TYPES (commonly used)
// ============================================
export type {
  FigmaCanvasTemplate,
  DraftFigmaTemplate,
  Layer,
  LayerType,
} from '../lib/figma/types'

// ============================================
// DATABASE TYPES
// ============================================
export type {
  Publisher,
  Lens,
  LensVersion,
  LensJson,
  NewsArticle,
  FormatSpec,
  Run,
  Artifact,
  ContentOutput,
} from './database'

// Storyboard types
export type {
  VideoBeat,
  VideoAct,
  VideoStructure,
  AudioSegment,
  SoundDesignElement,
  AudioStructure,
  TextTitle,
  TextIntroduction,
  TextSubsection,
  TextSection,
  TextConclusion,
  TextStructure,
  VisualHierarchy,
  GraphicSlide,
  DesignSpecs,
  GraphicStructure,
  KeyFact,
  StoryboardGenerationMeta,
  StoryboardQualityChecks,
  NarrativeFramework,
  Storyboard,
} from './database'

// Automation types
export type {
  AutomationStatus,
  ScheduleType,
  TrendingVelocityFilter,
  RecencyHours,
  SelectionCriteria,
  Automation,
  AutomationWithRelations,
} from './database'

// Notification types
export type {
  NotificationType,
  NotificationPreview,
  Notification,
} from './database'

// Infographic types
export type {
  InfographicImageMetadata,
} from './database'

// Carousel types
export type {
  CarouselSlideStructure,
  CarouselStructure,
  CarouselSlideCopy,
  CarouselCopy,
} from './database'

// Template types
export type {
  CarouselTemplate,
  TemplateStatus,
  SlideType,
  StoryTone,
  ContentSignal,
  TemplateSelectionCriteria,
  TemplateTextLimit,
  TemplateInputField,
} from './database'

// ============================================
// PRESENTER / VOICE TYPES
// ============================================
export type {
  Presenter,
  PresenterBackground,
  PresenterComposite,
  TtsVoice,
  ElevenLabsModel,
  VideoVoice,
} from './database'

// ============================================
// VIDEO TYPES
// ============================================
export type {
  HeyGenAvatar,
  HeyGenLocale,
  HeyGenVoice,
  VideoWizardData,
  VideoRecord,
  VideoStatus,
  VideoGenerationPayload,
  VideoGenerationResponse,
  WizardStepProps,
  AspectRatio,
  AvatarExpression,
  TalkingStyle,
} from './video'

export type { WizardStep as VideoWizardStep } from './video'

export {
  WIZARD_STEPS,
  WIZARD_STEP_LABELS,
  ASPECT_RATIOS,
  DEFAULT_WIZARD_DATA,
} from './video'

// ============================================
// VIDEO OVERLAY TEMPLATE TYPES
// ============================================
export type {
  VideoOverlayTemplate,
  VideoOverlayTemplateCategory,
  VideoOverlayTemplateStatus,
  VideoOverlayTemplateField,
  VideoTemplateSelection,
} from './ae-template'
