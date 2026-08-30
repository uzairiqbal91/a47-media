export interface InspirationItem {
  id: string
  title: string
  alt: string
  prompt: string
  type: 'image' | 'video'
  previewSrc?: string
  posterSrc?: string
  width: number
  height: number
  publishedAt: string
  rank: number
  featured?: boolean
  placeholder?: boolean
}

export const inspirationCatalog: readonly InspirationItem[] = [
  { id: 'coastal-dispatch', title: 'Coastal dispatch', alt: 'Placeholder for an editorial image about a coastal dispatch', prompt: 'An editorial photograph of a quiet coastal newsroom at blue hour, sea mist, restrained magazine composition.', type: 'image', width: 960, height: 1280, publishedAt: '2026-08-28T09:00:00.000Z', rank: 1, featured: true, placeholder: true },
  { id: 'after-hours-edition', title: 'After-hours edition', alt: 'Placeholder for an after-hours editorial video', prompt: 'A cinematic slow pan across a newspaper desk after midnight, practical lamp light, rain on the window.', type: 'video', width: 1280, height: 720, publishedAt: '2026-08-27T09:00:00.000Z', rank: 2, placeholder: true },
  { id: 'city-rain', title: 'City rain', alt: 'Placeholder for an editorial image of a city in rain', prompt: 'A street-level editorial image of a city in rain, reflected signage, composed with generous negative space.', type: 'image', width: 960, height: 1280, publishedAt: '2026-08-26T09:00:00.000Z', rank: 3, placeholder: true },
  { id: 'field-notes', title: 'Field notes', alt: 'Placeholder for an editorial field-notes video', prompt: 'A documentary-style overhead shot of marked-up field notes and a recorder on a worn desk.', type: 'video', width: 720, height: 960, publishedAt: '2026-08-25T09:00:00.000Z', rank: 4, placeholder: true },
  { id: 'morning-brief', title: 'Morning brief', alt: 'Placeholder for an editorial morning brief image', prompt: 'A crisp editorial still life of a morning news brief, coffee, papers, and a soft window shadow.', type: 'image', width: 1200, height: 900, publishedAt: '2026-08-24T09:00:00.000Z', rank: 5, placeholder: true },
  { id: 'signal-fire', title: 'Signal fire', alt: 'Placeholder for an editorial signal-fire video', prompt: 'A stylised editorial video of a distant signal fire at dusk, grainy documentary texture.', type: 'video', width: 1280, height: 720, publishedAt: '2026-08-23T09:00:00.000Z', rank: 6, placeholder: true },
]
