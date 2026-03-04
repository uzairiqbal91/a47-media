/**
 * Client-side layer definitions for the Konva canvas editor.
 *
 * Extracted from worker/deploy/vps-comfyui/carousel_workflow_builder.js.
 * Must be kept in sync — mismatches produce visible preview-vs-render
 * discrepancies that are immediately detectable.
 *
 * Canvas coordinate space: 1080 x 1350 (absolute pixels).
 */

export interface TemplateLayerDef {
  name: string
  type: 'text' | 'image' | 'shape'
  defaultPosition: { x: number; y: number }
  defaultSize: { width: number; height: number }
  defaultFontSize?: number
  defaultFontFamily?: string
  defaultTextAlign?: 'left' | 'center' | 'right'
  defaultOpacity?: number
  defaultColor?: string
  zIndex: number
  editable: boolean
  contentKey?: string        // maps to carousel_copy.slides[i].content[key]
  imageSource?: 'input' | 'static'
  staticAssetUrl?: string
}

export interface TemplateLayerMap {
  [templateId: string]: TemplateLayerDef[]
}

export const CANVAS_WIDTH = 1080
export const CANVAS_HEIGHT = 1350

/**
 * Layer definitions per template. Only includes layers that are meaningful
 * for the editor canvas (text, images, overlays). Decorative elements like
 * divider lines, arrows, and logos are rendered by ComfyUI and shown in
 * the background image — no need to make them interactive.
 */
export const TEMPLATE_LAYERS: TemplateLayerMap = {
  // ─── BREAKING NEWS ──────────────────────────────────────────────────

  breaking_news_text: [
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 565 },
      defaultSize: { width: 796, height: 305 },
      defaultFontSize: 48,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 1,
      editable: true,
      contentKey: 'headline',
    },
  ],

  breaking_news_sad: [
    {
      name: 'base_image',
      type: 'image',
      defaultPosition: { x: 0, y: 0 },
      defaultSize: { width: 1080, height: 1350 },
      zIndex: 0,
      editable: true,
      imageSource: 'input',
    },
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 922 },
      defaultSize: { width: 796, height: 305 },
      defaultFontSize: 48,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 2,
      editable: true,
      contentKey: 'headline',
    },
  ],

  breaking_news_neutral: [
    {
      name: 'base_image',
      type: 'image',
      defaultPosition: { x: 0, y: 0 },
      defaultSize: { width: 1080, height: 1350 },
      zIndex: 0,
      editable: true,
      imageSource: 'input',
    },
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 985 },
      defaultSize: { width: 960, height: 235 },
      defaultFontSize: 48,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 2,
      editable: true,
      contentKey: 'headline',
    },
  ],

  breaking_news_shape: [
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 1018 },
      defaultSize: { width: 960, height: 221 },
      defaultFontSize: 48,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 2,
      editable: true,
      contentKey: 'headline',
    },
  ],

  // ─── NEWS CAROUSEL ──────────────────────────────────────────────────

  news_carousel_1: [
    {
      name: 'base_image',
      type: 'image',
      defaultPosition: { x: 0, y: 0 },
      defaultSize: { width: 1080, height: 1350 },
      zIndex: 0,
      editable: true,
      imageSource: 'input',
    },
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 876 },
      defaultSize: { width: 796, height: 274 },
      defaultFontSize: 48,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'subtitle',
      type: 'text',
      defaultPosition: { x: 60, y: 1210 },
      defaultSize: { width: 800, height: 43 },
      defaultFontSize: 24,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'subtitle',
    },
  ],

  news_carousel_2: [
    {
      name: 'base_image',
      type: 'image',
      defaultPosition: { x: 0, y: 0 },
      defaultSize: { width: 1080, height: 1350 },
      zIndex: 0,
      editable: true,
      imageSource: 'input',
    },
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 1076 },
      defaultSize: { width: 960, height: 179 },
      defaultFontSize: 48,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
  ],

  news_carousel_4: [
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 329 },
      defaultSize: { width: 798, height: 135 },
      defaultFontSize: 36,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 1,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'subtitle',
      type: 'text',
      defaultPosition: { x: 60, y: 494 },
      defaultSize: { width: 796, height: 527 },
      defaultFontSize: 28,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 2,
      editable: true,
      contentKey: 'subtitle',
    },
  ],

  news_carousel_5: [
    {
      name: 'base_image',
      type: 'image',
      defaultPosition: { x: 0, y: 0 },
      defaultSize: { width: 1080, height: 1350 },
      zIndex: 0,
      editable: true,
      imageSource: 'input',
    },
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 1016 },
      defaultSize: { width: 960, height: 239 },
      defaultFontSize: 48,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
  ],

  news_carousel_6: [
    {
      name: 'base_image',
      type: 'image',
      defaultPosition: { x: 0, y: 0 },
      defaultSize: { width: 1080, height: 1350 },
      zIndex: 0,
      editable: true,
      imageSource: 'input',
    },
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 1016 },
      defaultSize: { width: 960, height: 239 },
      defaultFontSize: 48,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
  ],

  // ─── LIFESTYLE ──────────────────────────────────────────────────────

  lifestyle_1: [
    {
      name: 'base_image',
      type: 'image',
      defaultPosition: { x: 0, y: 0 },
      defaultSize: { width: 1080, height: 1350 },
      zIndex: 0,
      editable: true,
      imageSource: 'input',
    },
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 224, y: 906 },
      defaultSize: { width: 796, height: 217 },
      defaultFontSize: 42,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'subtitle',
      type: 'text',
      defaultPosition: { x: 224, y: 1153 },
      defaultSize: { width: 796, height: 96 },
      defaultFontSize: 24,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'subtitle',
    },
  ],

  lifestyle_2: [
    {
      name: 'quote_text',
      type: 'text',
      defaultPosition: { x: 60, y: 378 },
      defaultSize: { width: 796, height: 527 },
      defaultFontSize: 32,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#12122E',
      zIndex: 1,
      editable: true,
      contentKey: 'quote_text',
    },
    {
      name: 'speaker_name',
      type: 'text',
      defaultPosition: { x: 60, y: 994 },
      defaultSize: { width: 798, height: 43 },
      defaultFontSize: 24,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#12122E',
      zIndex: 2,
      editable: true,
      contentKey: 'speaker_name',
    },
    {
      name: 'speaker_title',
      type: 'text',
      defaultPosition: { x: 60, y: 1037 },
      defaultSize: { width: 798, height: 43 },
      defaultFontSize: 20,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#12122E',
      zIndex: 3,
      editable: true,
      contentKey: 'speaker_title',
    },
  ],

  // ─── TIMELINE ───────────────────────────────────────────────────────

  timeline_1: [
    {
      name: 'base_image',
      type: 'image',
      defaultPosition: { x: 0, y: 0 },
      defaultSize: { width: 1080, height: 1350 },
      zIndex: 0,
      editable: true,
      imageSource: 'input',
    },
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 247 },
      defaultSize: { width: 632, height: 222 },
      defaultFontSize: 42,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 2,
      editable: true,
      contentKey: 'headline',
    },
  ],

  timeline_2: [
    {
      name: 'base_image',
      type: 'image',
      defaultPosition: { x: 0, y: 0 },
      defaultSize: { width: 1080, height: 1350 },
      zIndex: 0,
      editable: true,
      imageSource: 'input',
    },
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 929 },
      defaultSize: { width: 960, height: 172 },
      defaultFontSize: 36,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'date_label',
      type: 'text',
      defaultPosition: { x: 70, y: 837 },
      defaultSize: { width: 400, height: 48 },
      defaultFontSize: 24,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'date',
    },
  ],

  timeline_3: [
    {
      name: 'base_image',
      type: 'image',
      defaultPosition: { x: 0, y: 0 },
      defaultSize: { width: 1080, height: 1350 },
      zIndex: 0,
      editable: true,
      imageSource: 'input',
    },
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 929 },
      defaultSize: { width: 960, height: 172 },
      defaultFontSize: 36,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'date_label',
      type: 'text',
      defaultPosition: { x: 70, y: 837 },
      defaultSize: { width: 400, height: 48 },
      defaultFontSize: 24,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'date',
    },
  ],

  timeline_4: [
    {
      name: 'base_image',
      type: 'image',
      defaultPosition: { x: 0, y: 0 },
      defaultSize: { width: 1080, height: 1350 },
      zIndex: 0,
      editable: true,
      imageSource: 'input',
    },
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 929 },
      defaultSize: { width: 960, height: 172 },
      defaultFontSize: 36,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'date_label',
      type: 'text',
      defaultPosition: { x: 70, y: 837 },
      defaultSize: { width: 400, height: 48 },
      defaultFontSize: 24,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'date',
    },
  ],

  // ─── INSTAGRAM ──────────────────────────────────────────────────────

  instagram_post_9: [
    {
      name: 'base_image',
      type: 'image',
      defaultPosition: { x: 0, y: 0 },
      defaultSize: { width: 1080, height: 1350 },
      zIndex: 0,
      editable: true,
      imageSource: 'input',
    },
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 232 },
      defaultSize: { width: 632, height: 89 },
      defaultFontSize: 48,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultTextAlign: 'left',
      defaultColor: '#FF3C51',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'subtitle',
      type: 'text',
      defaultPosition: { x: 60, y: 351 },
      defaultSize: { width: 796, height: 72 },
      defaultFontSize: 28,
      defaultFontFamily: 'Montserrat',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'subtitle',
    },
  ],

  instagram_post_12: [
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 465 },
      defaultSize: { width: 960, height: 89 },
      defaultFontSize: 48,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultTextAlign: 'left',
      defaultColor: '#FF3C51',
      zIndex: 1,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'subtitle',
      type: 'text',
      defaultPosition: { x: 60, y: 584 },
      defaultSize: { width: 796, height: 301 },
      defaultFontSize: 28,
      defaultFontFamily: 'Montserrat',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 2,
      editable: true,
      contentKey: 'subtitle',
    },
  ],

  // ─── CIRCLE SHAPE ───────────────────────────────────────────────────

  circle_shape_2: [
    {
      name: 'base_image',
      type: 'image',
      defaultPosition: { x: 247, y: -194 },
      defaultSize: { width: 1086, height: 1086 },
      zIndex: 0,
      editable: true,
      imageSource: 'input',
    },
    {
      name: 'headline',
      type: 'text',
      defaultPosition: { x: 60, y: 915 },
      defaultSize: { width: 960, height: 72 },
      defaultFontSize: 36,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 2,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'body_text',
      type: 'text',
      defaultPosition: { x: 60, y: 1017 },
      defaultSize: { width: 960, height: 252 },
      defaultFontSize: 24,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'body_text',
    },
  ],

  circle_shape_3: [
    {
      name: 'base_image',
      type: 'image',
      defaultPosition: { x: 375, y: 623 },
      defaultSize: { width: 909, height: 909 },
      zIndex: 0,
      editable: true,
      imageSource: 'input',
    },
    {
      name: 'headline',
      type: 'text',
      defaultPosition: { x: 60, y: 206 },
      defaultSize: { width: 960, height: 72 },
      defaultFontSize: 36,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 2,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'body_text',
      type: 'text',
      defaultPosition: { x: 60, y: 308 },
      defaultSize: { width: 960, height: 252 },
      defaultFontSize: 24,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'body_text',
    },
  ],

  circle_shape_4: [
    {
      name: 'headline',
      type: 'text',
      defaultPosition: { x: 224, y: 300 },
      defaultSize: { width: 798, height: 65 },
      defaultFontSize: 36,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 1,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'body_text',
      type: 'text',
      defaultPosition: { x: 224, y: 395 },
      defaultSize: { width: 632, height: 684 },
      defaultFontSize: 24,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 2,
      editable: true,
      contentKey: 'body_text',
    },
  ],

  // ─── END SLIDES (static — no editable layers) ──────────────────────

  end_slide_1: [],
  end_slide_2: [],
  end_slide_3: [],
  end_slide_4: [],
}

/**
 * Get layer definitions for a template, falling back to empty array
 * for unknown templates (e.g. newly added templates not yet mapped here).
 */
export function getTemplateLayers(templateId: string): TemplateLayerDef[] {
  return TEMPLATE_LAYERS[templateId] ?? []
}
