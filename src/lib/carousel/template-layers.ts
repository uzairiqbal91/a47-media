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
  defaultFontWeight?: string   // CSS font-weight ('normal', '500', '600', 'bold')
  defaultLineHeight?: number   // Konva lineHeight multiplier (e.g., 1.0, 1.2)
  defaultTextAlign?: 'left' | 'center' | 'right'
  defaultVerticalAlign?: 'top' | 'middle' | 'bottom'
  defaultOpacity?: number
  defaultColor?: string
  minFontSize?: number           // floor for auto-scale (defaults to max(12, defaultFontSize * 0.3))
  maxFontSize?: number           // ceiling for auto-scale (defaults to defaultFontSize * 1.5)
  zIndex: number
  editable: boolean
  contentKey?: string        // maps to carousel_copy.slides[i].content[key]
  imageSource?: 'input' | 'static'
  staticAssetUrl?: string
  /** Solid fill color for shape-type layers rendered as Konva Rect (e.g. banner bar) */
  fillColor?: string
}

export interface TemplateLayerMap {
  [templateId: string]: TemplateLayerDef[]
}

export const CANVAS_WIDTH = 1080
export const CANVAS_HEIGHT = 1350

/** Default A47 logo (public Supabase URL) */
const DEFAULT_LOGO_URL = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/A47/newsroom/white_transparent%20(1).png'

/** Shared logo layer — identical across all templates (60, 69, 140x99) */
const LOGO_LAYER: TemplateLayerDef = {
  name: 'logo',
  type: 'image',
  defaultPosition: { x: 60, y: 69 },
  defaultSize: { width: 140, height: 99 },
  zIndex: 10,
  editable: true,
  imageSource: 'static',
  staticAssetUrl: DEFAULT_LOGO_URL,
}

/**
 * Layer definitions per template. Includes editable text, images, and
 * static design elements (banner, logo) that users can reposition.
 */
export const TEMPLATE_LAYERS: TemplateLayerMap = {
  // ─── BREAKING NEWS ──────────────────────────────────────────────────

  breaking_news_text: [
    LOGO_LAYER,
    {
      name: 'banner_frame',
      type: 'shape',
      defaultPosition: { x: 46, y: 463 },
      defaultSize: { width: 385, height: 73 },
      zIndex: 1,
      editable: true,
      fillColor: '#FF3C51',
    },
    {
      name: 'banner_text',
      type: 'text',
      defaultPosition: { x: 60, y: 475 },
      defaultSize: { width: 1020, height: 60 },
      defaultFontSize: 36,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultColor: '#FFFFFF',
      defaultTextAlign: 'left',
      defaultVerticalAlign: 'middle',
      defaultLineHeight: 1.0,
      zIndex: 2,
      editable: true,
      contentKey: 'banner_text',
    },
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 565 },
      defaultSize: { width: 796, height: 305 },
      defaultFontSize: 75,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultLineHeight: 1.0,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 1,
      editable: true,
      contentKey: 'headline',
    },
    // Note: breaking_news_text has no credit layer in the workflow builder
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
      name: 'banner_frame',
      type: 'shape',
      defaultPosition: { x: 60, y: 832 },
      defaultSize: { width: 385, height: 60 },
      zIndex: 1,
      editable: true,
      fillColor: '#FF3C51',
    },
    {
      name: 'banner_text',
      type: 'text',
      defaultPosition: { x: 60, y: 832 },
      defaultSize: { width: 385, height: 60 },
      defaultFontSize: 36,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultColor: '#FFFFFF',
      defaultTextAlign: 'left',
      defaultVerticalAlign: 'middle',
      defaultLineHeight: 1.0,
      zIndex: 2,
      editable: true,
      contentKey: 'banner_text',
    },
    LOGO_LAYER,
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 922 },
      defaultSize: { width: 796, height: 305 },
      defaultFontSize: 75,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultLineHeight: 1.0,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'credit',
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
      name: 'banner_frame',
      type: 'shape',
      defaultPosition: { x: 60, y: 895 },
      defaultSize: { width: 385, height: 60 },
      zIndex: 1,
      editable: true,
      fillColor: '#FF3C51',
    },
    {
      name: 'banner_text',
      type: 'text',
      defaultPosition: { x: 60, y: 895 },
      defaultSize: { width: 385, height: 60 },
      defaultFontSize: 36,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultColor: '#FFFFFF',
      defaultTextAlign: 'left',
      defaultVerticalAlign: 'middle',
      defaultLineHeight: 1.0,
      zIndex: 2,
      editable: true,
      contentKey: 'banner_text',
    },
    LOGO_LAYER,
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 985 },
      defaultSize: { width: 960, height: 235 },
      defaultFontSize: 75,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultLineHeight: 1.0,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'credit',
    },
  ],

  breaking_news_shape: [
    {
      name: 'banner_frame',
      type: 'shape',
      defaultPosition: { x: 60, y: 933 },
      defaultSize: { width: 385, height: 60 },
      zIndex: 1,
      editable: true,
      fillColor: '#FF3C51',
    },
    {
      name: 'banner_text',
      type: 'text',
      defaultPosition: { x: 60, y: 933 },
      defaultSize: { width: 385, height: 60 },
      defaultFontSize: 36,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultColor: '#FFFFFF',
      defaultTextAlign: 'left',
      defaultVerticalAlign: 'middle',
      defaultLineHeight: 1.0,
      zIndex: 2,
      editable: true,
      contentKey: 'banner_text',
    },
    LOGO_LAYER,
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 1018 },
      defaultSize: { width: 960, height: 221 },
      defaultFontSize: 75,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultLineHeight: 1.0,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'credit',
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
    LOGO_LAYER,
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 876 },
      defaultSize: { width: 796, height: 274 },
      defaultFontSize: 65,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultLineHeight: 1.0,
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
      defaultFontSize: 36,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'subtitle',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 5,
      editable: true,
      contentKey: 'credit',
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
    LOGO_LAYER,
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 1076 },
      defaultSize: { width: 960, height: 179 },
      defaultFontSize: 36,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'credit',
    },
  ],

  news_carousel_4: [
    LOGO_LAYER,
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 329 },
      defaultSize: { width: 798, height: 135 },
      defaultFontSize: 65,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultLineHeight: 1.0,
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
      defaultFontSize: 40,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '600',
      defaultLineHeight: 1.2,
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
    LOGO_LAYER,
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 1016 },
      defaultSize: { width: 960, height: 239 },
      defaultFontSize: 36,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'credit',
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
    LOGO_LAYER,
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 1016 },
      defaultSize: { width: 960, height: 239 },
      defaultFontSize: 36,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'credit',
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
    LOGO_LAYER,
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 224, y: 906 },
      defaultSize: { width: 796, height: 217 },
      defaultFontSize: 75,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultLineHeight: 1.0,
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
      defaultFontSize: 30,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'subtitle',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 5,
      editable: true,
      contentKey: 'credit',
    },
  ],

  lifestyle_2: [
    LOGO_LAYER,
    {
      name: 'quote_text',
      type: 'text',
      defaultPosition: { x: 60, y: 378 },
      defaultSize: { width: 796, height: 527 },
      defaultFontSize: 60,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '500',
      defaultLineHeight: 1.0,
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
      defaultFontSize: 36,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '700',
      defaultLineHeight: 1.2,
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
      defaultFontSize: 30,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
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
    LOGO_LAYER,
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 247 },
      defaultSize: { width: 632, height: 222 },
      defaultFontSize: 75,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultLineHeight: 1.0,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 2,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'credit',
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
    LOGO_LAYER,
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 929 },
      defaultSize: { width: 960, height: 172 },
      defaultFontSize: 36,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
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
      defaultFontSize: 40,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '700',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'date',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 5,
      editable: true,
      contentKey: 'credit',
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
    LOGO_LAYER,
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 929 },
      defaultSize: { width: 960, height: 172 },
      defaultFontSize: 36,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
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
      defaultFontSize: 40,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '700',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'date',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 5,
      editable: true,
      contentKey: 'credit',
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
    LOGO_LAYER,
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 929 },
      defaultSize: { width: 960, height: 172 },
      defaultFontSize: 36,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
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
      defaultFontSize: 40,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '700',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'date',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 5,
      editable: true,
      contentKey: 'credit',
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
    LOGO_LAYER,
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 232 },
      defaultSize: { width: 632, height: 89 },
      defaultFontSize: 75,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultLineHeight: 1.0,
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
      defaultFontSize: 45,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '600',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'subtitle',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 5,
      editable: true,
      contentKey: 'credit',
    },
  ],

  instagram_post_12: [
    LOGO_LAYER,
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 465 },
      defaultSize: { width: 960, height: 89 },
      defaultFontSize: 75,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultLineHeight: 1.0,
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
      defaultFontSize: 36,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 2,
      editable: true,
      contentKey: 'subtitle',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'credit',
    },
  ],

  // ─── CIRCLE SHAPE ───────────────────────────────────────────────────

  circle_shape_2: [
    LOGO_LAYER,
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
      defaultFontSize: 60,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultLineHeight: 1.0,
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
      defaultFontSize: 30,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'body_text',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'credit',
    },
  ],

  circle_shape_3: [
    LOGO_LAYER,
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
      defaultFontSize: 60,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultLineHeight: 1.0,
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
      defaultFontSize: 30,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'body_text',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 4,
      editable: true,
      contentKey: 'credit',
    },
  ],

  circle_shape_4: [
    LOGO_LAYER,
    {
      name: 'headline',
      type: 'text',
      defaultPosition: { x: 224, y: 300 },
      defaultSize: { width: 798, height: 65 },
      defaultFontSize: 65,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultLineHeight: 1.0,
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
      defaultFontSize: 30,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 2,
      editable: true,
      contentKey: 'body_text',
    },
  ],

  // ─── WEATHER ────────────────────────────────────────────────────────

  weather_color_overlay: [
    LOGO_LAYER,
    {
      name: 'banner',
      type: 'text',
      defaultPosition: { x: 224, y: 472 },
      defaultSize: { width: 632, height: 60 },
      defaultFontSize: 36,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultLineHeight: 1.0,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 1,
      editable: true,
      contentKey: 'banner',
    },
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 224, y: 562 },
      defaultSize: { width: 632, height: 315 },
      defaultFontSize: 75,
      defaultFontFamily: 'Saira SemiCondensed',
      defaultFontWeight: '700',
      defaultLineHeight: 1.0,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 2,
      editable: true,
      contentKey: 'headline',
    },
    {
      name: 'credit',
      type: 'text',
      defaultPosition: { x: 27, y: 1310 },
      defaultSize: { width: 500, height: 25 },
      defaultFontSize: 15,
      defaultFontFamily: 'Montserrat',
      defaultFontWeight: '500',
      defaultLineHeight: 1.2,
      defaultTextAlign: 'left',
      defaultColor: '#F5F6FC',
      zIndex: 3,
      editable: true,
      contentKey: 'credit',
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

/**
 * Convert Figma template layers from the database to the carousel editor's
 * TemplateLayerDef format. This allows the carousel editor to work with
 * user-uploaded Figma templates, not just hardcoded TEMPLATE_LAYERS.
 */
export function figmaLayersToTemplateLayers(
  layers: {
    layer_key: string
    name: string
    layer_type: string
    x: number
    y: number
    width: number
    height: number
    opacity: number
    requires_input: boolean
    input_name: string | null
    asset_url: string | null
    fill_color: string | null
    font_family: string | null
    font_weight: number | null
    font_size: number | null
    text_color: string | null
    text_align: string | null
    line_height: number | null
    letter_spacing: number | null
    min_words: number | null
    max_words: number | null
    max_characters: number | null
  }[]
): TemplateLayerDef[] {
  return layers.map((layer, index) => {
    const type: 'text' | 'image' | 'shape' = (['text', 'image', 'shape'].includes(layer.layer_type)
      ? layer.layer_type
      : 'shape') as 'text' | 'image' | 'shape'

    const def: TemplateLayerDef = {
      name: layer.name,
      type,
      defaultPosition: { x: layer.x, y: layer.y },
      defaultSize: { width: layer.width, height: layer.height },
      defaultOpacity: layer.opacity,
      zIndex: index,
      editable: layer.requires_input,
      ...(layer.input_name ? { contentKey: layer.input_name } : {}),
      ...(layer.fill_color ? { fillColor: layer.fill_color } : {}),
    }

    if (type === 'text') {
      def.defaultFontSize = layer.font_size || 16
      def.defaultFontFamily = layer.font_family || 'Inter'
      def.defaultFontWeight = layer.font_weight ? String(layer.font_weight) : 'normal'
      def.defaultColor = layer.text_color || '#000000'
      def.defaultTextAlign = (layer.text_align || 'left') as 'left' | 'center' | 'right'
      def.defaultLineHeight = layer.line_height || 1.2
      if (layer.requires_input) {
        def.contentKey = layer.input_name || layer.layer_key
      }
    }

    if (type === 'image') {
      if (layer.requires_input) {
        def.imageSource = 'input'
      } else if (layer.asset_url) {
        def.imageSource = 'static'
        def.staticAssetUrl = layer.asset_url
      }
    }

    return def
  })
}
