import type { AudioScenePromptPart, AudioSceneReferenceSelection } from '@/lib/ai/audio-scene-model'
import type { ShowcaseUseCase } from '@/lib/dashboard/showcase-use-cases'

interface InspirationBase {
  id: string
  title: string
  alt: string
  prompt: string
  width: number
  height: number
  publishedAt: string
  rank: number
  featured?: boolean
  placeholder?: false
  /** Set on a staff-approved showcase card so Create opens the video model, not an image. */
  videoPrefill?: {
    model: string
    duration: number
    ratio: string | null
    generateAudio: boolean | null
    options?: Record<string, unknown>
  }
  /** ENG-1316: the Home section a published Showcase card sits in. Null or missing = "More from A47". */
  useCase?: ShowcaseUseCase | null
  /** Reference image asset URL (e.g. for Seedance 2.5 recreation or variation). */
  referenceUrl?: string
  /** Visible asset list used to generate or inspire this item. */
  assets?: {
    type: 'image' | 'video'
    url: string
    label?: string
  }[]
}

export interface ImageInspirationItem extends InspirationBase {
  type: 'image'
  previewSrc: string
  posterSrc?: never
}

export interface VideoInspirationItem extends InspirationBase {
  type: 'video'
  previewSrc: string
  posterSrc: string
  /** ENG-1316 Part B: the light 480p, 4 s, silent clip a grid card plays. The preview opens `previewSrc`. */
  cardVideoSrc?: string
  /** ENG-1316 Part B: the light still for a grid card. */
  cardPosterSrc?: string
}

export interface AudioInspirationReference extends AudioSceneReferenceSelection {
  label: string
}

export interface AudioInspirationItem extends InspirationBase {
  type: 'audio'
  posterSrc: string
  audioSrc: string
  durationSeconds: number
  promptParts: readonly AudioScenePromptPart[]
  references: readonly AudioInspirationReference[]
}

export type InspirationItem = ImageInspirationItem | VideoInspirationItem | AudioInspirationItem

function renderAudioPrompt(parts: readonly AudioScenePromptPart[]): string {
  const keys: string[] = []
  return parts.map((part) => {
    if (part.type === 'text') return part.text
    if (part.type === 'timing') return `[${(part.startMilliseconds / 1000).toFixed(1)}s:${(part.endMilliseconds / 1000).toFixed(1)}s]`
    let index = keys.indexOf(part.referenceKey)
    if (index === -1) index = keys.push(part.referenceKey) - 1
    return `@Audio${index + 1}`
  }).join('')
}

function audioInspiration(item: Omit<AudioInspirationItem, 'prompt' | 'type'>): AudioInspirationItem {
  return { ...item, type: 'audio', prompt: renderAudioPrompt(item.promptParts) }
}

const timing = (startSeconds: number, endSeconds: number): AudioScenePromptPart => ({
  type: 'timing',
  startMilliseconds: startSeconds * 1000,
  endMilliseconds: endSeconds * 1000,
})

export const inspirationCatalog: readonly InspirationItem[] = [
  { id: 'monumental-gateway', title: 'Monumental passage', alt: 'A colossal stone face forming a sunlit gateway in a lush valley', prompt: 'A colossal weathered stone face carved into a monumental gateway in a lush valley at sunrise, cinematic scale and atmospheric depth.', type: 'image', previewSrc: '/inspiration/images/monumental-gateway.webp', width: 1086, height: 1448, publishedAt: '2026-08-27T09:00:00.000Z', rank: 1, featured: true },
  { id: 'after-hours-edition', title: 'After-hours edition', alt: 'A woman in an orange jacket in a neon city at night', prompt: 'A confident woman in a bright orange technical jacket in a rain-soaked futuristic city, magenta and cyan neon reflections.', type: 'image', previewSrc: '/inspiration/images/neon-rider.webp', width: 1086, height: 1448, publishedAt: '2026-08-29T09:00:00.000Z', rank: 2, featured: true },
  { id: 'coastal-dispatch', title: 'Coastal dispatch', alt: 'A sea turtle gliding over a tropical coral reef', prompt: 'A graceful green sea turtle gliding through clear tropical water above a coral reef with shafts of sunlight.', type: 'image', previewSrc: '/inspiration/images/sea-turtle.webp', width: 1448, height: 1086, publishedAt: '2026-08-30T09:00:00.000Z', rank: 3, featured: true },
  { id: 'floral-portrait', title: 'In full bloom', alt: 'A studio portrait of a woman wearing a crown of coral and cream flowers', prompt: 'A striking studio portrait of a woman wearing an extravagant sculptural crown of coral, pink, and cream flowers against deep teal.', type: 'image', previewSrc: '/inspiration/images/floral-portrait.webp', width: 1086, height: 1448, publishedAt: '2026-08-26T09:00:00.000Z', rank: 4, featured: true },
  { id: 'pink-cloud', title: 'Soft horizon', alt: 'An enormous pink cloud reflected in a still blue sea', prompt: 'A single enormous cotton-candy pink cloud hovering over a perfectly reflective pale blue sea at dawn, surreal calm.', type: 'image', previewSrc: '/inspiration/images/pink-cloud.webp', width: 1448, height: 1086, publishedAt: '2026-08-25T09:00:00.000Z', rank: 5, featured: true },
  { id: 'fuzzy-skater', title: 'Kickflip', alt: 'A fuzzy green creature in a yellow beanie riding a skateboard', prompt: 'A charming lime-green fuzzy creature wearing a mustard knit beanie and cream sneakers, riding a skateboard through a sunny plaza.', type: 'image', previewSrc: '/inspiration/images/fuzzy-skater.webp', width: 1254, height: 1254, publishedAt: '2026-08-24T09:00:00.000Z', rank: 6, featured: true },
  { id: 'pink-building', title: 'Poolside modern', alt: 'A pastel pink art-deco hotel framed by palm trees', prompt: 'A pastel pink art-deco hotel with curved balconies and lush palm trees under a pale turquoise sky.', type: 'image', previewSrc: '/inspiration/images/pink-building.webp', width: 1086, height: 1448, publishedAt: '2026-08-23T09:00:00.000Z', rank: 7, featured: true },
  { id: 'martini-olives', title: 'Three olives', alt: 'A crystal martini glass with three green olives under a spotlight', prompt: 'An elegant crystal martini glass with three green olives on a dark burgundy tabletop, luxury beverage photography.', type: 'image', previewSrc: '/inspiration/images/martini-olives.webp', width: 1086, height: 1448, publishedAt: '2026-08-22T09:00:00.000Z', rank: 8, featured: true },
  { id: 'desert-roadster', title: 'Open velocity', alt: 'An orange roadster racing across a desert at golden hour', prompt: 'A sleek burnt-orange electric roadster racing across a wide salt desert at golden hour with a sweeping dust plume.', type: 'image', previewSrc: '/inspiration/images/desert-roadster.webp', width: 1448, height: 1086, publishedAt: '2026-08-21T09:00:00.000Z', rank: 9, featured: true },
  { id: 'fox-meadow', title: 'Field notes', alt: 'A red fox sitting among wildflowers in dawn mist', prompt: 'A red fox sitting alert among tall wildflowers in misty dawn light, intimate wildlife portrait.', type: 'image', previewSrc: '/inspiration/images/fox-meadow.webp', width: 1086, height: 1448, publishedAt: '2026-08-20T09:00:00.000Z', rank: 10, featured: true },
  { id: 'retro-diver', title: 'Below the blue', alt: 'A brass-helmeted diver in a glowing underwater cave', prompt: 'A retro-futurist deep-sea diver in a brushed brass helmet standing in a bioluminescent underwater cave.', type: 'image', previewSrc: '/inspiration/images/retro-diver.webp', width: 1086, height: 1448, publishedAt: '2026-08-19T09:00:00.000Z', rank: 11, featured: true },
  { id: 'sunlit-interior', title: 'Quiet light', alt: 'A warm modern living room crossed by late-afternoon shadows', prompt: 'A serene modern living room with warm oak, cream boucle seating, sculptural ceramics, and long late-afternoon shadows.', type: 'image', previewSrc: '/inspiration/images/sunlit-interior.webp', width: 1448, height: 1086, publishedAt: '2026-08-18T09:00:00.000Z', rank: 12, featured: true },
  { id: 'prismatic-eye', title: 'Spectrum', alt: 'A close-up eye reflecting a rainbow prism', prompt: 'An extreme macro photograph of a human eye reflecting a rainbow prism with fine iris detail and diagonal spectral light.', type: 'image', previewSrc: '/inspiration/images/prismatic-eye.webp', width: 1448, height: 1086, publishedAt: '2026-08-17T09:00:00.000Z', rank: 13, featured: true },
  { id: 'citrus-dream', title: 'Citrus dream', alt: 'Blood oranges floating above a cobalt tiled pool', prompt: 'A surreal still life of glossy blood oranges floating over a cobalt-blue tiled pool in crisp hard sunlight.', type: 'image', previewSrc: '/inspiration/images/citrus-dream.webp', width: 1254, height: 1254, publishedAt: '2026-08-16T09:00:00.000Z', rank: 14, featured: true },
  { id: 'garden-astronaut', title: 'Lunar garden', alt: 'An astronaut tending oversized flowers in a lunar greenhouse', prompt: 'An astronaut in a clean white suit tending oversized wildflowers inside a glass lunar greenhouse with Earth beyond.', type: 'image', previewSrc: '/inspiration/images/garden-astronaut.webp', width: 1086, height: 1448, publishedAt: '2026-08-15T09:00:00.000Z', rank: 15, featured: true },
  { id: 'ceramic-still-life', title: 'Object study', alt: 'Colorful sculptural ceramic vessels on travertine blocks', prompt: 'Sculptural matte ceramic vessels in terracotta, cream, and ultramarine on travertine blocks with soft studio shadows.', type: 'image', previewSrc: '/inspiration/images/ceramic-still-life.webp', width: 1448, height: 1086, publishedAt: '2026-08-14T09:00:00.000Z', rank: 16, featured: true },
  { id: 'snow-train', title: 'Night passage', alt: 'A warm-lit train crossing a snowy alpine viaduct', prompt: 'A sleek passenger train crossing a snowy alpine viaduct at blue hour with warm windows and falling snow.', type: 'image', previewSrc: '/inspiration/images/snow-train.webp', width: 1448, height: 1086, publishedAt: '2026-08-13T09:00:00.000Z', rank: 17, featured: true },
  { id: 'celestial-whale', title: 'Sky swimmer', alt: 'A blue whale swimming through a star-filled sky above clouds', prompt: 'An immense blue whale swimming through a star-filled midnight sky above quiet clouds, painterly and luminous.', type: 'image', previewSrc: '/inspiration/images/celestial-whale.webp', width: 1086, height: 1448, publishedAt: '2026-08-12T09:00:00.000Z', rank: 18, featured: true },
  { id: 'luminous-jellyfish', title: 'Electric drift', alt: 'Luminous jellyfish drifting through midnight-blue water', prompt: 'Translucent luminous jellyfish drifting through midnight-blue water with violet and cyan bioluminescence.', type: 'video', previewSrc: '/inspiration/videos/luminous-jellyfish.mp4', posterSrc: '/inspiration/posters/luminous-jellyfish.webp', width: 1086, height: 1448, publishedAt: '2026-08-11T09:00:00.000Z', rank: 19, featured: true },
  { id: 'scarlet-silk', title: 'Scarlet motion', alt: 'Scarlet silk billowing through a pale concrete gallery', prompt: 'An immense sheet of scarlet silk billowing through a stark pale concrete gallery in soft window light.', type: 'video', previewSrc: '/inspiration/videos/scarlet-silk.mp4', posterSrc: '/inspiration/posters/scarlet-silk.webp', width: 1448, height: 1086, publishedAt: '2026-08-10T09:00:00.000Z', rank: 20, featured: true },
  { id: 'night-road', title: 'Night circuit', alt: 'A futuristic motorcycle speeding along a wet city highway', prompt: 'A futuristic motorcycle speeding along a wet elevated highway at night with orange light streaks and electric blue city glow.', type: 'video', previewSrc: '/inspiration/videos/night-road.mp4', posterSrc: '/inspiration/posters/night-road.webp', width: 1672, height: 941, publishedAt: '2026-08-09T09:00:00.000Z', rank: 21, featured: true },
  { id: 'hummingbird', title: 'Hover', alt: 'A hummingbird hovering beside a coral trumpet flower', prompt: 'A ruby-throated hummingbird hovering beside a coral trumpet flower in a sunlit emerald garden.', type: 'video', previewSrc: '/inspiration/videos/hummingbird.mp4', posterSrc: '/inspiration/posters/hummingbird.webp', width: 1448, height: 1086, publishedAt: '2026-08-08T09:00:00.000Z', rank: 22, featured: true },
  { id: 'robot-dance', title: 'Solo spotlight', alt: 'A compact chrome robot dancing under a theatre spotlight', prompt: 'A friendly compact chrome robot dancing alone under a warm spotlight in a dark theatre with subtle amber haze.', type: 'video', previewSrc: '/inspiration/videos/robot-dance.mp4', posterSrc: '/inspiration/posters/robot-dance.webp', width: 1086, height: 1448, publishedAt: '2026-08-07T09:00:00.000Z', rank: 23, featured: true },
  { id: 'paper-city', title: 'Folded city', alt: 'A miniature city made from folded ivory and orange paper', prompt: 'An intricate miniature city made entirely from folded ivory and orange paper with tiny cars, trees, and long soft shadows.', type: 'video', previewSrc: '/inspiration/videos/paper-city.mp4', posterSrc: '/inspiration/posters/paper-city.webp', width: 1448, height: 1086, publishedAt: '2026-08-06T09:00:00.000Z', rank: 24, featured: true },
  { id: 'liquid-moon', title: 'Liquid moon', alt: 'A luminous moon melting over a black cliff above a midnight sea', prompt: 'A pearl-white moon melting like thick liquid over the edge of a dark obsidian cliff above a calm midnight sea, luminous moonlight, subtle mist, surreal cinematic realism.', type: 'image', previewSrc: '/inspiration/images/liquid-moon.webp', width: 1254, height: 1254, publishedAt: '2026-09-01T09:00:00.000Z', rank: 25, featured: true },
  { id: 'glass-desert', title: 'Glass desert', alt: 'Transparent glass dunes refracting the sunset around a tiny rover', prompt: 'Translucent glass dunes crossing a vast desert, each ridge refracting a low orange sun, with one tiny silver rover leaving a clean trail, cinematic science-fiction landscape photography.', type: 'image', previewSrc: '/inspiration/images/glass-desert.webp', width: 1448, height: 1086, publishedAt: '2026-09-01T08:00:00.000Z', rank: 26, featured: true },
  { id: 'sculptural-tailoring', title: 'Cut in contrast', alt: 'Two fashion models wearing sculptural cream and black tailoring', prompt: 'Two fashion models wearing dramatic sculptural cream and black tailoring in a stark modern gallery, full-body editorial portrait, hard side light, graphic shadows, pleated wool and matte silk.', type: 'image', previewSrc: '/inspiration/images/sculptural-tailoring.webp', width: 1448, height: 1086, publishedAt: '2026-09-01T07:00:00.000Z', rank: 27, featured: true },
  { id: 'paper-dragon', title: 'Unfold', alt: 'A red origami dragon flying from a sheet of paper', prompt: 'An elegant red paper dragon unfolding from a single sheet of origami and flying above a quiet cream tabletop, tactile stop-motion editorial illustration with crisp folds and soft window light.', type: 'image', previewSrc: '/inspiration/images/paper-dragon.webp', width: 1448, height: 1086, publishedAt: '2026-09-01T06:00:00.000Z', rank: 28, featured: true },
  { id: 'amber-perfume', title: 'Amber study', alt: 'An amber perfume bottle beside a black calla lily', prompt: 'An unbranded sculptural amber-glass perfume bottle beside one black calla lily on dark walnut, warm cream plaster wall, narrow side light, luxury product photography.', type: 'image', previewSrc: '/inspiration/images/amber-perfume.webp', width: 1254, height: 1254, publishedAt: '2026-09-01T05:00:00.000Z', rank: 29, featured: true },
  { id: 'architectural-pastries', title: 'Pastry geometry', alt: 'Architectural pastries arranged on a cream ceramic slab', prompt: 'Four architectural pastries shaped as clean arches, cylinders, and folded ribbons arranged on a cream ceramic slab, caramel and pistachio palette, refined editorial food photography.', type: 'image', previewSrc: '/inspiration/images/architectural-pastries.webp', width: 1448, height: 1086, publishedAt: '2026-09-01T04:00:00.000Z', rank: 30, featured: true },
  audioInspiration({
    id: 'midnight-casefile', title: 'Midnight casefile', alt: 'A private detective studies a photograph in a rain-darkened office',
    posterSrc: '/inspiration/audio-posters/midnight-casefile.webp', audioSrc: '/inspiration/audio/midnight-casefile.mp3',
    width: 1254, height: 1254, durationSeconds: 45, publishedAt: '2026-09-17T09:00:00.000Z', rank: 31, featured: true,
    references: [{ referenceKey: 'stock-voice:ilmu-male-1', label: 'Malaysian Male', clipStartSeconds: 0, clipDurationSeconds: 3 }],
    promptParts: [
      { type: 'text', text: 'A rain-soaked 1940s detective audiobook scene. Use the weathered storyteller timbre and measured delivery from ' },
      { type: 'reference', referenceKey: 'stock-voice:ilmu-male-1' },
      { type: 'text', text: '; do not repeat the reference wording or background. Low upright bass and brushed drums remain beneath the voice. Rain taps against office windows, a ceiling fan clicks, and distant traffic hisses on wet streets. ' },
      timing(2, 12),
      { type: 'text', text: 'Narrator, restrained and ominous: “By midnight, the city had washed every secret into the gutter. Every secret except hers.” ' },
      timing(13, 25),
      { type: 'text', text: 'Detective Mara Voss, dry and alert, says: “The lock was untouched. Whoever entered knew another way in.” A desk drawer slides open; a match strikes. ' },
      timing(27, 41),
      { type: 'text', text: 'Narrator lowers his voice: “Inside the drawer lay a theatre ticket, still warm, and a photograph taken tomorrow.” A low train horn sounds. Music resolves on one uneasy piano note; rain continues alone.' },
    ],
  }),
  audioInspiration({
    id: 'stormline-live', title: 'Stormline live', alt: 'A field reporter delivers a live update during a tropical storm in Kuala Lumpur',
    posterSrc: '/inspiration/audio-posters/stormline-live.webp', audioSrc: '/inspiration/audio/stormline-live.mp3',
    width: 1254, height: 1254, durationSeconds: 40, publishedAt: '2026-09-17T08:00:00.000Z', rank: 32, featured: true,
    references: [{ referenceKey: 'stock-voice:ilmu-female-1', label: 'Malaysian Female', clipStartSeconds: 0, clipDurationSeconds: 3 }],
    promptParts: [
      { type: 'text', text: 'A polished live breaking-news field report during a tropical storm in Kuala Lumpur. Use the clear Malaysian female broadcast timbre from ' },
      { type: 'reference', referenceKey: 'stock-voice:ilmu-female-1' },
      { type: 'text', text: '; retain only the voice character, not the reference words. Keep wind, steady rain, occasional distant thunder, and restrained newsroom pulse music below the speech. ' },
      timing(1, 9),
      { type: 'text', text: 'Studio anchor, calm and concise: “We are going live to Jalan Ampang, where flash flooding has closed two major intersections.” ' },
      timing(10, 29),
      { type: 'text', text: 'Field reporter, focused over the wind: “Water is rising quickly behind me, but emergency crews are moving residents to higher ground. Officials are asking drivers to avoid the city centre and never cross moving water.” A warning siren passes in the distance. ' },
      timing(30, 38),
      { type: 'text', text: 'Studio anchor: “Stay with us for verified updates. If you are nearby, follow official instructions and remain indoors.” Music lifts briefly, then ends cleanly.' },
    ],
  }),
  audioInspiration({
    id: 'canopy-at-dawn', title: 'Canopy at dawn', alt: 'A young orangutan crosses a branch while its mother watches at sunrise',
    posterSrc: '/inspiration/audio-posters/canopy-at-dawn.webp', audioSrc: '/inspiration/audio/canopy-at-dawn.mp3',
    width: 1254, height: 1254, durationSeconds: 45, publishedAt: '2026-09-17T07:00:00.000Z', rank: 33, featured: true, references: [],
    promptParts: [
      { type: 'text', text: 'A cinematic wildlife documentary at dawn in a Bornean rainforest. Layer dripping leaves, cicadas, hornbills, distant gibbons, and a soft orchestral bed of marimba, bass flute, and warm strings below the narration. ' },
      timing(2, 14),
      { type: 'text', text: 'Narrator, female, early 40s, intimate and quietly awed: “Before sunlight reaches the forest floor, the canopy is already awake, trading calls across a green world suspended in mist.” ' },
      timing(15, 29),
      { type: 'text', text: 'Leaves rustle overhead. Narrator continues: “A young orangutan tests a narrow branch. Her mother waits below, close enough to catch her, far enough to let courage do its work.” The branch bends and rebounds. ' },
      timing(31, 43),
      { type: 'text', text: 'A hornbill launches with heavy wingbeats. Narrator, smiling softly: “For one brief moment, the whole forest seems to breathe with them.” Music opens into a gentle major chord and dissolves into birdsong.' },
    ],
  }),
  audioInspiration({
    id: 'after-hours-mic', title: 'After-hours mic', alt: 'Two podcast hosts laugh together in a cosy bookshop studio',
    posterSrc: '/inspiration/audio-posters/after-hours-mic.webp', audioSrc: '/inspiration/audio/after-hours-mic.mp3',
    width: 1254, height: 1254, durationSeconds: 45, publishedAt: '2026-09-17T06:00:00.000Z', rank: 34, featured: true, references: [],
    promptParts: [
      { type: 'text', text: 'A natural late-night culture podcast recorded in a cosy independent bookshop. Low room tone, faint rain outside, close studio microphones, and mellow lo-fi jazz under the voices. Keep the music clearly below speech. ' },
      timing(1, 13),
      { type: 'text', text: 'Maya, female, quick-witted and warm: “Tonight’s question is dangerous: which fictional detective would be absolutely unbearable in a group chat?” ' },
      timing(14, 27),
      { type: 'text', text: 'Jon, male, relaxed with dry humour: “Sherlock. He would read every message instantly, reply three hours later, and somehow make the typing indicator feel judgmental.” Both hosts laugh naturally. ' },
      timing(28, 41),
      { type: 'text', text: 'Maya, smiling: “Correct. Poirot would at least use punctuation.” Jon replies: “And react to every clue with a tiny moustache emoji.” A page turns nearby; they laugh again. ' },
      timing(41, 45),
      { type: 'text', text: 'Maya: “Send us your pick. We’ll be back next Thursday.” A short brushed-drum outro fades.' },
    ],
  }),
  audioInspiration({
    id: 'quiet-hours-campaign', title: 'Quiet hours', alt: 'A sculptural bedside lamp glows in a calm bedroom at night',
    posterSrc: '/inspiration/audio-posters/quiet-hours-campaign.webp', audioSrc: '/inspiration/audio/quiet-hours-campaign.mp3',
    width: 1254, height: 1254, durationSeconds: 35, publishedAt: '2026-09-17T05:00:00.000Z', rank: 35, featured: true, references: [],
    promptParts: [
      { type: 'text', text: 'A premium cinematic commercial for an unbranded sleep lamp. Begin in a busy apartment at night with muted traffic, a ticking clock, and tense minimal electronic pulses. The sound design gradually becomes spacious and calm. ' },
      timing(2, 11),
      { type: 'text', text: 'Narrator, male, mid-30s, close and reassuring: “The day does not always know when to let you go.” A phone vibrates once, then is placed face down. ' },
      timing(12, 24),
      { type: 'text', text: 'A soft switch clicks. The electronic pulse melts into warm felt piano and slow breathing. Narrator: “So make a small ritual of returning—to softer light, quieter thoughts, and the room you call your own.” ' },
      timing(25, 34),
      { type: 'text', text: 'Curtains settle; distant traffic fades. Narrator, almost a whisper: “Dim the world. Keep the evening.” End with one warm piano chord and silence.' },
    ],
  }),
  audioInspiration({
    id: 'final-minute', title: 'The final minute', alt: 'A football strikes the net in a floodlit stadium',
    posterSrc: '/inspiration/audio-posters/final-minute.webp', audioSrc: '/inspiration/audio/final-minute.mp3',
    width: 1254, height: 1254, durationSeconds: 30, publishedAt: '2026-09-17T04:00:00.000Z', rank: 36, featured: true, references: [],
    promptParts: [
      { type: 'text', text: 'The final minute of a championship football match in a vast stadium. Continuous crowd roar, sharp boot impacts, referee whistle, and urgent broadcast energy. No background music. ' },
      timing(1, 10),
      { type: 'text', text: 'Commentator, male, British accent, fast and breathless: “One last attack. Rivera wins it in midfield—looks up—and sends the ball wide to Okafor!” The crowd swells. ' },
      timing(11, 22),
      { type: 'text', text: 'Commentator accelerates: “Okafor cuts inside, beats one, beats two—he shoots!” A hard kick, a split second of air, then the net snaps. The stadium erupts. ' },
      timing(22, 30),
      { type: 'text', text: 'Commentator shouts, voice cracking with joy: “GOAL! In the final seconds! They have done it!” A long whistle sounds beneath sustained cheering and chanting.' },
    ],
  }),
]
