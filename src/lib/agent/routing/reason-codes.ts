export const ROUTING_REASON_CODES = [
  'explicit_route_requested',
  'short_duration_requested',
  'long_or_multiscene_request',
  'reference_image_supplied',
  'missing_subject',
  'route_not_eligible',
  'explicit_media_requested',
  'written_content_requested',
  'written_video_script_requested',
  'multi_slide_requested',
  'single_graphic_requested',
  'spoken_audio_requested',
  'actual_video_requested',
  'text_default_applied',
  'missing_output_format',
  'conflicting_media_signals',
] as const

export type RoutingReasonCode = (typeof ROUTING_REASON_CODES)[number]

const ROUTING_REASON_SUMMARIES: Record<RoutingReasonCode, string> = {
  explicit_route_requested: 'The operator explicitly requested this production route.',
  short_duration_requested: 'The requested duration fits a single generated scene.',
  long_or_multiscene_request: 'The request needs a reviewable multi-scene storyboard.',
  reference_image_supplied: 'The request includes a reference image for a scene-based video.',
  missing_subject: 'The request does not contain a usable production subject or brief.',
  route_not_eligible: 'The requested route is unavailable under the current inputs or policy.',
  explicit_media_requested: 'The operator explicitly requested this media family.',
  written_content_requested: 'The operator requested a written content output.',
  written_video_script_requested: 'The operator requested written video copy, not a produced video.',
  multi_slide_requested: 'The operator requested a multi-slide or swipeable visual.',
  single_graphic_requested: 'The operator requested one picture — a graphic, image, infographic, diagram, cover, illustration or poster (ENG-708: any single-picture ask is a Graphic).',
  spoken_audio_requested: 'The operator requested a spoken or audio production.',
  actual_video_requested: 'The operator requested an actual produced video.',
  text_default_applied: 'The normalized request explicitly permits the written-content default.',
  missing_output_format: 'The request does not identify which output format should be produced.',
  conflicting_media_signals: 'The normalized request contains incompatible output-format signals.',
}

export function routingReasonSummary(code: RoutingReasonCode): string {
  return ROUTING_REASON_SUMMARIES[code]
}
