// Discriminated union describing one renderable storyboard section.
// Variant payloads stay loosely typed (`any`) because the storyboard schema
// shifts per format and is produced by the AI pipeline upstream.
/* eslint-disable @typescript-eslint/no-explicit-any */
export type StoryboardSectionData =
  | { type: 'summary'; angleName: string; formatName: string; frameworkName: string; frameworkRationale?: string; formatType: string }
  | { type: 'list'; items: string[] }
  | { type: 'video-act'; act: any; actIndex: number }
  | { type: 'audio-segment'; segment: any; segmentIndex: number }
  | { type: 'text-intro'; intro: any }
  | { type: 'text-section'; section: any; sectionIndex: number }
  | { type: 'text-conclusion'; conclusion: any }
  | { type: 'graphic-slide'; slide: any; slideIndex: number }
  | { type: 'supplementary'; variant: 'retention-hooks' | 'b-roll' | 'sound-design' | 'segues' | 'seo-notes'; items: any[] }
  | { type: 'visual-hierarchy'; hierarchy: any }
  | { type: 'design-specs'; specs: any }
