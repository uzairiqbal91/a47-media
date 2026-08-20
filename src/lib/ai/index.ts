// Wizard prompts (angles, storyboard, content)
export { GENERATE_ANGLES, GENERATE_STORYBOARD, GENERATE_CONTENT } from './wizard-prompts'

// Carousel prompts
export { GENERATE_CAROUSEL_STRUCTURE_DYNAMIC, GENERATE_CAROUSEL_COPY } from './carousel-prompts'

// Infographic prompts
export { GENERATE_INFOGRAPHIC_PROMPT } from './infographic-prompts'

// Hero image prompts (editorial illustrations for text content)
export { buildHeroImagePrompt } from './hero-image-prompts'

// Lens prompts
export {
  SAMPLE_EXTRACTION_PROMPT,
  QA_GENERATION_PROMPT,
  TEST_TRANSFORM_PROMPT,
  CARD_SUMMARY_PROMPT,
  CLIENT_INTERVIEW_QUESTIONS_PROMPT,
  CLIENT_INTERVIEW_TRANSCRIPT_EXTRACTION_PROMPT,
  CLIENT_INTERVIEW_LENS_PROMPT,
} from './lens-prompts'

// NOTE: MASTER_LENS_SYNTHESIS_PROMPT and CONFIG_SEEDER_PROMPT are intentionally
// NOT re-exported here. Both loaders read from disk at module-evaluation time
// (`import fs from 'node:fs'`), and re-exporting them caused Turbopack to drag
// `node:fs` into client chunks via this barrel (e.g. ContentWizard pulled it
// transitively and failed chunk codegen in Next 16.2.6). Import directly from
// the server-only loader paths instead:
//   import { MASTER_LENS_SYNTHESIS_PROMPT } from '@/lib/ai/master-lens-prompt-loader'
//   import { CONFIG_SEEDER_PROMPT } from '@/lib/ai/config-seeder-prompt-loader'

// Editorial Guideline prompts — Operational Question Generator + Transcript Extractor
export {
  OPERATIONAL_QUESTION_GENERATOR_PROMPT,
  OPERATIONAL_TRANSCRIPT_EXTRACTOR_PROMPT,
} from './editorial-guideline-prompts'

// Search prompts (keyword search + deep research + summary + brand search + topic creation)
export { SEARCH_SYSTEM_PROMPT, DEEP_RESEARCH_SYSTEM, buildDeepResearchUser, SUMMARY_AGENT_SYSTEM, GENERATE_BRAND_QUERIES_PROMPT, BRAND_SEARCH_SYSTEM_PROMPT, TOPIC_RESEARCH_SYSTEM_PROMPT, TOPIC_SYNTHESIS_PROMPT, BRAND_SYNTHESIS_SYSTEM_PROMPT } from './search-prompts'

// Text format-specific prompts
export {
  GENERATE_BLOG_POST_LONG,
  GENERATE_BLOG_POST_SHORT,
  GENERATE_LINKEDIN_POST,
  GENERATE_NEWSLETTER,
  GENERATE_TWEET_THREAD,
  getTextFormatPrompt,
  getTextFormatMaxTokens,
  GENERATE_FREEFORM_TEXT,
  getFreeformTextMaxTokens,
} from './text-prompts'

// Audio format-specific prompts
export {
  GENERATE_AUDIO_SHORT,
  GENERATE_AUDIO_ESSAY,
  GENERATE_PODCAST_SCRIPT,
  GENERATE_NEWS_ROUNDUP_PODCAST,
  ARTICLE_SELECTION_PROMPT,
  getAudioFormatPrompt,
  getAudioFormatMaxTokens,
  getTTSInstructions,
} from './audio-prompts'

// Article extraction prompts
export { ARTICLE_EXTRACTION_PROMPT } from './article-prompts'

// Video-specific storyboard prompt (dynamic builder + backward-compatible static export)
export { buildVideoStoryboardPrompt, GENERATE_VIDEO_STORYBOARD } from './video-storyboard-prompt'

// Help Assistant prompt — assembled per request from a narrative + facts derived from the
// constants that drive the UI. There is deliberately no static export: a constant prompt is
// what let this content drift out of sync with the product in the first place.
export { buildHelpSystemPrompt, type HelpPromptContext } from './help-prompts'

// YouTube analysis prompts
export { YOUTUBE_FRAME_ANALYSIS_PROMPT, YOUTUBE_SYNTHESIS_PROMPT, WATCH_VIDEO_SYSTEM } from './youtube-prompts'

// Document analysis prompts
export { DOCUMENT_IMAGE_ANALYSIS_PROMPT, DOCUMENT_SYNTHESIS_PROMPT, WEB_PAGE_SYNTHESIS_PROMPT, SOCIAL_MEDIA_SYNTHESIS_PROMPT, SOCIAL_POST_VISION_PROMPT, SOCIAL_POST_SYNTHESIS_PROMPT } from './document-prompts'

// Prompt safety (injection defense)
export {
  sanitizeForPrompt,
  wrapUserContent,
  wrapDocumentContent,
  PromptDocumentBudgetError,
} from './prompt-safety'

// OpenRouter client
export { callOpenRouter, callOpenRouterImageGen, callOpenRouterVision, callOpenRouterVideo, parseAIResponse, VISION_MODEL, GEMINI_FLASH_MODEL, GEMINI_FLASH_LATEST_MODEL, GEMINI_VIDEO_MODEL, OPENROUTER_PROVIDER_GOOGLE_AI_STUDIO, OPENROUTER_PROVIDER_GOOGLE_VERTEX, HAIKU_MODEL, PERPLEXITY_SONAR_MODEL, GROK_SEARCH_MODEL } from './openrouter'
export type { OpenRouterProviderRouting } from './openrouter'

// Topic-aware web search (enhance-prompt pre-pass)
export { needsWebSearch } from './topic-classifier'
export { searchTopicContext } from './search-topic-context'

// Article topic classification (interest-based feed personalization)
export { classifyArticleTopics } from './article-classifier'

// TTS provider abstraction
export { getProvider, getVoiceIdFromConfig, getProviderName, validateVoiceConfig } from './tts-provider'
export type { TTSProvider, TTSOptions, VoiceConfig } from './tts-provider'

// ElevenLabs TTS
export { ElevenLabsProvider, prepareElevenLabsText } from './elevenlabs-tts'
