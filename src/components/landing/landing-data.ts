// Content for the signed-out homepage, ported from Fish's landing redesign R5
// (A47 folder: 04_Design/prototypes/source/a47-landing-redesign.html, final R5 of 2 Oct).
// Most examples are the team's set from PR #1270 (ENG-664). They keep production's title,
// prompt, model, length and ratio under new ids (the old ids had changed meaning), and where
// those clips came from is still being traced, so the page never says they were made in A47.
// Sneaker reveal, Serum review and Spice souk are Fish's own A47 outputs. Files live in
// public/landing/ (studio media in public/landing/studio/).
//
// The prototype's build notes aren't shipped, so every line they qualified has to be true on its
// own. Checked against the product code (ENG-1015): the models named in the studios and the FAQ are
// all in the pickers; Image makes up to 4 per prompt on Seedream (Quantity, ImagePromptBar) and edits a
// selected point or box with Seedream 5.0 Pro (Edit image); Video has the twelve camera moves, start and
// end pictures and Gemini's Edit video; Power Studio extends a clip. No video model offers 4:5. Three
// studio captions say how their demo was made: V1 credits each pane, V3 was joined outside A47, and
// I1's four images are four runs.

export type ExampleType = 'Image' | 'Video' | 'Voice'

export interface Example {
  id: string
  title: string
  type: ExampleType
  tag: string
  len: string
  ratio: '9:16' | '16:9' | '1:1' | 'Audio'
  /** The model production credits. Empty when none is listed (Café rush), so no model line shows. */
  model: string
  prompt: string
  /** The prompt was written for a start picture, so it can't remake the clip on its own: no one-click recipe. */
  fromPicture?: boolean
  /** Replaces "Made on <model>" when the example joins two outputs. */
  credit?: string
  /** How the example was put together, shown under its model in the recipe. */
  derived?: string
  voiceover?: { voice: string; script: string }
}

export interface UseCase {
  id: 'launch' | 'vlog' | 'ugc' | 'commentary'
  title: string
  description: string
  /** The example the use case shows. */
  recipe: string
  /** The example speaks, so the showcase offers a sound button (muted until pressed). */
  sound?: boolean
}

export interface Faq {
  id?: string
  q: string
  a: string
}

export interface ExampleMedia {
  poster?: string
  clip?: string
  w: number
  h: number
  dur?: number
  /** A voice's waveform: 16 peaks from the file, 0–1. */
  peaks?: number[]
}

export interface StudioItem {
  title: string
  sub?: string
  /** The camera move or role a pane shows (its label). */
  role?: string
  text?: string
  model?: string
  /** The text is the opening of a longer prompt, so it ends in an ellipsis. */
  more?: boolean
  poster?: string
  clip?: string
  audio?: string
  /** An audio item's picture: a voice's portrait, a scene's cover. */
  image?: string
  alt?: string
  w?: number
  h?: number
  dur?: number
  peaks?: number[]
  /** Where a pane crops around when it fills the frame: a CSS object-position (studio-media.json "focus"). */
  focus?: string
}

export interface StudioSlot {
  kind: 'single' | 'pair' | 'grid' | 'audio'
  labels?: [string, string]
  /** A visible credit line that replaces the plain "Made on <model>": the panes weren't all made on one
   *  model (V1), or the demo wasn't one output from the prompt shown (V3, I1), so it says how it was made. */
  caption?: string
  items: StudioItem[]
}

export type StudioSlotId = 'v1' | 'v2' | 'v3' | 'i1' | 'i2' | 'i3' | 'a1' | 'a2'

export const EXAMPLES: Example[] = [
  {
    "id": "sneakerpivot",
    "title": "Sneaker pivot",
    "type": "Video",
    "tag": "Product shot",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "prompt": "The lower body completes a sharp spin pivot, fabric wrapping around the waist then releasing and settling with a whip, sneaker squeaking through the pivot point, dust kicking through the floodlight beam. Camera static on the ground, the rotation does everything."
  },
  {
    "id": "launch",
    "title": "Drop-day voiceover",
    "type": "Voice",
    "tag": "Voiceover",
    "len": "0:06",
    "ratio": "Audio",
    "model": "Seed Audio 1.0",
    "prompt": "A close product spot. No music. Ice shifts in a glass, one short pour, then quiet.\n\nA woman in her late twenties, clear American accent, bright, close to the mic, smiling, says it in one breath at a natural commercial pace: \"The new flavour drops Friday. Bright, a little sour, and very cold.\"\nTarget duration: 6 seconds."
  },
  {
    "id": "palmride",
    "title": "Palm ride",
    "type": "Video",
    "tag": "Reel",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "prompt": "Ground-skimming tracking shot at riding speed, spokes spinning with motion blur, palm shadow stripes strobing rhythmically over wheel and path, pedal stroke cycling smoothly, path texture streaming beneath, 2 seconds, motion strength high (0.7). Wheel rotation direction must match travel direction."
  },
  {
    "id": "caferush",
    "title": "Café rush",
    "type": "Video",
    "tag": "Reel",
    "len": "0:05",
    "ratio": "16:9",
    "model": "",
    "prompt": "Handheld-style sweeping move through a buzzing specialty café — barista working the machine, people laughing at tables, sunlight streaming through large windows, warm film tone, natural fast movement, lively and authentic atmosphere."
  },
  {
    "id": "marinadusk",
    "title": "Marina at dusk",
    "type": "Video",
    "tag": "Post",
    "len": "0:10",
    "ratio": "16:9",
    "model": "Seedance 2.5",
    "prompt": "A slow, smooth push-in camera movement toward a serene evening city skyline. The entire scene maintains a calm, prosperous, unhurried evening rhythm with a stable sky gradient and perfectly rigid, unmoving buildings. At the lower right, traffic flows steadily along the highway lanes, with headlights and taillights gliding continuously in their respective lanes without multiplying. At mid-left, a single boat glides slowly forward, leaving a gently lengthening wake behind it while water reflections shimmer softly in place. All docked boats remain securely pinned in their berths, holding their exact shapes and positions. Throughout the shot, scattered tower windows brighten gradually, with brightness being the only changing property.\n\nAudio: Ambient city hum mixed with the gentle lapping of water against boat hulls, faint distant traffic drones, and a soft, low-frequency evening musical drone.\n\n4K HD, cinematic lighting, photorealistic, rich details, stable architecture, natural water physics, no flickering, no visual artifacts."
  },
  {
    "id": "lemonsalt",
    "title": "Lemon and salt",
    "type": "Video",
    "tag": "Post",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "prompt": "A thin stream of crystal-clear water pours down onto a mound of coarse pink Himalayan salt surrounded by fresh mint leaves and bright yellow lemon slices on a rustic wooden surface. Water droplets splash and bounce off the mint, causing the leaves to quiver gently from the impact. Tiny droplets scatter into the air, catching warm golden sunlight streaming from the upper left, creating soft lens flare and sparkling highlights. The water flows in realistic high-speed motion with visible surface tension and micro-splashes. Camera executes a very slow dolly-in toward the salt mound, maintaining shallow depth of field with the background softly blurred. Lighting is natural and warm, evoking fresh morning sunlight. The atmosphere is organic, alive, and radiant. SFX: gentle trickling water sound, soft splashing as droplets hit the leaves, subtle ambient nature tones. 4K UHD, photorealistic textures, rich color saturation, sharp macro detail on water droplets and salt crystals, no distortion, stable framing, no clipping artifacts."
  },
  {
    "id": "podcast",
    "title": "Podcast intro",
    "type": "Voice",
    "tag": "Voiceover",
    "len": "0:07",
    "ratio": "Audio",
    "model": "Seed Audio 1.0",
    "prompt": "[A soft, low piano bed under the whole piece, quieter than the voice.]\n\nA man in his thirties, low calm voice, clear American accent, close to the mic, no laugh, says:\n[0.4s:3.0s] \"You're listening to Studio Notes.\"\n[3.2s:6.6s] \"Each week, one design idea, told without the rush.\"\nTarget duration: 7 seconds."
  },
  {
    "id": "gallerywalk",
    "title": "Gallery walk",
    "type": "Video",
    "tag": "Ad",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "prompt": "Global settings: Create a 5-second single-shot, photorealistic interior gallery scene at real walking speed. Wide 35mm lens perspective, muted true-to-life color, fine film grain, low golden-hour sunlight. A furnished gallery is seen through a doorway: dark pillars frame both left and right edges; a printed armchair with its pattern locked and stable, a plum sofa, marble tables, busts, urns, books with fixed readable lettering, olive branches, and two lit candles. Preserve the exact arrangement and rigid geometry of all furniture and decor.\n\n0–5s: The camera performs one slow, steady forward walk through the doorway into the gallery, with subtle natural handheld sway only. The dark foreground pillars slide past the frame edges, creating strong foreground parallax. All furniture remains completely stationary: the printed armchair pattern does not shift, the plum sofa, marble tables, busts, urns, books, and wall sunbeam patterns remain fixed. Both candle flames flicker gently; the olive branches make one brief, light stir, then become still. Calm documentary pacing, no cuts, no transitions, no additional actions.\n\nSound design: quiet interior room tone, soft distant outdoor ambience, faint footsteps on the gallery floor synchronized to the forward walk, subtle fabric and floor creaks, delicate candle-flame crackle, and a very restrained warm ambient musical bed with no vocals or dialogue. 4K HD, realistic material detail, stable exposure, natural golden-hour shadows, crisp but organic texture. Maintain stable architecture and object placement; no warping, melting, flickering furniture, shifting patterns, changing book text, duplicated objects, object clipping, distorted perspective, or unstable camera motion."
  },
  {
    "id": "plateddish",
    "title": "Plated dish",
    "type": "Video",
    "tag": "Post",
    "len": "0:05",
    "ratio": "16:9",
    "model": "Seedance 2.0",
    "prompt": "45-degree close-up of a chef's hands placing a final micro-garnish on a beautifully plated dish with tweezers, thin wisps of steam curling upward, warm ambient restaurant light, rich appetizing colours, shallow depth of field, slow motion, fine-dining mood."
  },
  {
    "id": "terracedoor",
    "title": "Terrace door",
    "type": "Video",
    "tag": "Story",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "fromPicture": true,
    "prompt": "Handheld observational shot from inside the room, the father slides the glass door fully open in one smooth motion and steps one pace onto the terrace, sheer curtain stirs in the incoming breeze, blue light intensity rises slightly on the marble floor, camera holds position with gentle handheld sway, no pan, 4 seconds, quiet domestic realism."
  },
  {
    "id": "desertresort",
    "title": "Desert resort",
    "type": "Video",
    "tag": "Ad",
    "len": "0:05",
    "ratio": "16:9",
    "model": "Seedance 2.0",
    "prompt": "Cinematic aerial drone shot, opening skimming just above glassy turquoise water as the low sun scatters gold across gentle ripples. Sleek white yachts and traditional wooden dhows rest at anchor, long reflections stretching across the calm sea. The drone glides into a smooth forward push and gentle rising arc — water gives way to pristine white sand, then reveals a sweeping modern minimalist resort: clean architectural lines, infinity pools spilling toward the shore, palm-lined boardwalks, sun loungers catching warm light. Beyond it, ochre desert dunes roll to the horizon where two safari jeeps trail soft plumes of dust. Golden hour light rakes across everything, casting long soft shadows and glowing highlights. Teal-and-amber cinematic grade, anamorphic lens with subtle flare, light atmospheric haze, rich depth of field. Movement is fluid and weightless, the reveal unfolding gracefully. Aspirational, expansive, quietly luxurious — a destination that feels both untouched and effortlessly refined. Shot on cinema camera, photorealistic, ultra-detailed, 24fps."
  },
  {
    "id": "goldgown",
    "title": "Gold gown",
    "type": "Video",
    "tag": "Story",
    "len": "0:08",
    "ratio": "9:16",
    "model": "Kling 3.0",
    "fromPicture": true,
    "prompt": "She takes two slow, poised steps toward the camera — unhurried old-Hollywood runway pacing, her hips and shoulders swaying gently with the gown's rhythm — and settles her weight elegantly on the second step, coming to a graceful stop. Her face stays completely stable throughout: gaze held steadily off to her left exactly as it is, chin level, expression unchanged, no turn toward the lens, no blink until the final moment — one slow blink as she stops. The satin gown performs: sheens traveling down the fabric with each step, the skirt swaying and settling, the small beaded clutch swinging gently at her hand and stilling as she stops. Behind her, the porter with the brass luggage cart continues walking slowly away down the corridor, receding into the warm depth, the cart's brass catching one glint. The art-deco sconces stay fixed, breathing softly in brightness, their starburst flares pulsing gently once as she passes the nearest pair; the framed pictures, patterned carpet, and elevator remain locked. A faint warmth of golden haze drifts almost imperceptibly through the corridor's depth. No camera movement — locked frame, letting her approach fill it. Stately, magnetic, entrance-scene pacing. No warping of her face, hands, the gown, or the clutch; no color shifts; no new objects."
  },
  {
    "id": "liquidmetal",
    "title": "Liquid metal",
    "type": "Video",
    "tag": "Reel",
    "len": "0:05",
    "ratio": "16:9",
    "model": "Seedance 2.0",
    "prompt": "Abstract flowing liquid-metal shapes morphing and folding in on themselves, glossy chrome with crisp HDRI studio reflections, dark seamless background, slow elegant motion, premium 3D motion-design aesthetic, high contrast."
  },
  {
    "id": "camptea",
    "title": "Camp tea",
    "type": "Video",
    "tag": "Post",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "fromPicture": true,
    "prompt": "Slow cinematic push-in past drifting ember sparks in the near foreground: fire flames breathe, steam curls from the tea as the glass fills, the mare shifts once and stills at the camp's edge, distant villa lights shimmer across the lagoon, stars steady overhead. Silhouettes never resolve into faces. Preserve everything exactly. Gentle 7-second push. Edit: longest hold in the film. After the sprint and the ascent, this stillness is the luxury."
  },
  {
    "id": "markhor",
    "title": "Markhor",
    "type": "Video",
    "tag": "Reel",
    "len": "0:10",
    "ratio": "16:9",
    "model": "Seedance 2.0",
    "prompt": "Establishing shot of a colossal MARKHOR (wild mountain goat with massive curved horns) in profile, walking slowly from left to right across frame. The markhor is IMPOSSIBLY LARGE—its body is the size of a mountain itself. Its hooves touch the peaks below it. The creature moves with deliberate, powerful strides. Cool slate blue and cyan color grading. The markhor's dark silhouette is edged with cool highlights. Misty clouds swirl around its massive frame. The sky is deep blue transitioning to lighter cyan. Golden light breaks through clouds in the distance, catching the texture of the markhor's fur and horns. Extremely cinematic, godly scale, majestic energy. Camera is static or very slowly pushes forward as the creature walks. 8K quality, cool tones throughout."
  },
  {
    "id": "polostrike",
    "title": "Polo strike",
    "type": "Video",
    "tag": "Reel",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "prompt": "High-speed feel close-up, mallet swings through and strikes the ball which rockets out of frame, turf fragments and golden dust bursting and hanging in backlit air, slight speed-ramp sensation from impact, 2 seconds, motion strength high (0.7). One clean strike only, ball exits frame right."
  },
  {
    "id": "tealeaves",
    "title": "Tea leaves",
    "type": "Video",
    "tag": "Product shot",
    "len": "0:07",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "prompt": "Tea Leaves tumble in ultra slow motion through the light shaft, rotating gently, some catching light and glinting. Camera drifts laterally, macro focus pulls softly between leaves."
  },
  {
    "id": "sneakerreveal",
    "title": "Sneaker reveal",
    "type": "Video",
    "tag": "Ad",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Seedance 2.0 Mini",
    "prompt": "Vertical drop-launch social ad, FOMO urgency. Hands rapidly unboxing a limited sneaker from tissue paper under harsh spotlight, quick cuts energy in one continuous shot feel, night drop aesthetic, streetwear hype, photoreal, no logos or text."
  },
  {
    "id": "serumreview",
    "title": "Serum review",
    "type": "Video",
    "tag": "Ad",
    "len": "0:10",
    "ratio": "9:16",
    "model": "Seedance 2.5",
    "fromPicture": true,
    "prompt": "She talks to the camera like a real product review, holding the phone herself with a slight natural handheld sway. She tilts the bottle toward the lens so the light catches the glass, squeezes one drop onto the back of her hand, rubs it in, and looks back at the camera. She says: \"Okay, two weeks in. My skin has honestly never felt this calm.\" Natural lip movement and pauses, no jump cuts. Soft daylight, true-to-life colour. Keep her face and the bathroom exactly as in the picture. No captions, no text, no logos."
  },
  {
    "id": "spicesouk",
    "title": "Spice souk",
    "type": "Video",
    "tag": "Voiceover",
    "len": "0:10",
    "ratio": "9:16",
    "model": "Seedance 2.5",
    "credit": "Made on Seedance 2.5 + Ethan (Qwen voice)",
    "derived": "Two A47 outputs: the voice was laid over the clip outside A47",
    "voiceover": {
      "voice": "Ethan, warm and energetic (Qwen voice)",
      "script": "Six p.m. at the old spice souk. Saffron, dried lime and cardamom by the scoop. Come before the crowds, and bring cash."
    },
    "prompt": "Handheld gimbal walk through a covered spice souk in an old Gulf city at golden hour. Open sacks of saffron, dried lemons, cardamom and red chilli line both sides, with brass scoops resting in the piles. Warm light falls in shafts through gaps in the wooden roof, with fine dust in the light. Shopkeepers stand softly out of focus; a few shoppers pass from behind. Warm, muted colours, calm documentary travel film. Realistic people, not celebrity lookalikes. No readable signs, no logos, no text. The camera moves slowly forward at chest height."
  }
]

// The four use cases in the scroll-driven showcase, under "Be creative without boundaries".
export const USE_CASES: UseCase[] = [
  {
    "id": "launch",
    "title": "Product launch",
    "description": "Put the new collection on a model and show it moving, before you book a shoot.",
    "recipe": "goldgown"
  },
  {
    "id": "vlog",
    "title": "Cinematic vlogs",
    "description": "Warm, handheld moments that feel like a film, made from one sentence.",
    "recipe": "caferush"
  },
  {
    "id": "ugc",
    "title": "UGC videos",
    "description": "A close-up review to camera, the kind of clip brands pay creators for.",
    "recipe": "serumreview",
    "sound": true
  },
  {
    "id": "commentary",
    "title": "Commentaries",
    "description": "Pick a voice, paste your script and get a voiceover for any clip.",
    "recipe": "spicesouk",
    "sound": true
  }
]

export const FAQS: Faq[] = [
  {
    "q": "What is A47?",
    "a": "A47 turns a sentence, a photo or a clip you like into a video, an image or a voiceover. Pick a model yourself or let Auto choose."
  },
  {
    "id": "faq-free",
    "q": "Is it free? What does $20 get me?",
    "a": "Every new account gets $20 of credit to try every model. Each create button shows what that clip costs before you press it, and a clip that fails costs nothing."
  },
  {
    "q": "Do I need to know how to write prompts?",
    "a": "No. Pick any example at the top of this page and its prompt drops into the box, ready to change and create."
  },
  {
    "q": "Can I use my own photos, products and clips?",
    "a": "Yes. Start a video from your own picture, put your product photo into a new scene, or edit and extend a clip you made in A47."
  },
  {
    "q": "Is my work private?",
    "a": "Yes. Only you can see the images and videos you make."
  },
  {
    "q": "Which models are in each studio?",
    "a": "Video runs on Seedance 2.5, Seedance 2.0, Kling 3.0, Kling 3.0 Omni and Kling 3.0 Turbo, and Image on Nano Banana Pro, Seedream 5.0 Pro and GPT Image 2.5. Audio makes sound scenes on Seed Audio 1.0, with voices from ILMU and Qwen."
  },
  {
    "q": "Can I use what I make for my brand or my clients?",
    "a": "We’re confirming the commercial-use terms for each model."
  },
  {
    "q": "Will my videos fit Reels, TikTok and Shorts?",
    "a": "Choose 9:16 before you create and your clip is ready for Reels, TikTok and Shorts. Use 16:9 for YouTube."
  },
  {
    "q": "What is Mission Control?",
    "a": "Our next product: it plans, drafts and schedules your socials, and nothing goes out until you approve it. The demo shows how it works."
  }
]

// id → still + optional clip (written by the prototype's build-media.py, media-r5.json).
export const EXAMPLE_MEDIA: Record<string, ExampleMedia> = {
  "sneakerpivot": {
    "poster": "/landing/sneakerpivot.jpg",
    "clip": "/landing/sneakerpivot.mp4",
    "w": 540,
    "h": 960,
    "dur": 5
  },
  "launch": {
    "poster": "/landing/launch.jpg",
    "clip": "/landing/launch.mp3",
    "w": 1,
    "h": 1,
    "dur": 6,
    "peaks": [0.38, 0.24, 0.06, 0.06, 0.95, 0.86, 1, 0.58, 0.44, 0.79, 0.88, 0.82, 0.59, 0.5, 0.53, 0.59]
  },
  "palmride": {
    "poster": "/landing/palmride.jpg",
    "clip": "/landing/palmride.mp4",
    "w": 540,
    "h": 960,
    "dur": 5
  },
  "caferush": {
    "poster": "/landing/caferush.jpg",
    "clip": "/landing/caferush.mp4",
    "w": 960,
    "h": 540,
    "dur": 5
  },
  "marinadusk": {
    "poster": "/landing/marinadusk.jpg",
    "clip": "/landing/marinadusk.mp4",
    "w": 960,
    "h": 540,
    "dur": 10
  },
  "lemonsalt": {
    "poster": "/landing/lemonsalt.jpg",
    "clip": "/landing/lemonsalt.mp4",
    "w": 540,
    "h": 960,
    "dur": 5
  },
  "podcast": {
    "poster": "/landing/podcast.jpg",
    "clip": "/landing/podcast.mp3",
    "w": 1,
    "h": 1,
    "dur": 7,
    "peaks": [0.3, 1, 0.74, 0.52, 0.06, 0.87, 0.32, 0.86, 0.65, 0.91, 0.86, 0.44, 0.74, 0.8, 0.71, 0.17]
  },
  "gallerywalk": {
    "poster": "/landing/gallerywalk.jpg",
    "clip": "/landing/gallerywalk.mp4",
    "w": 540,
    "h": 960,
    "dur": 5
  },
  "plateddish": {
    "poster": "/landing/plateddish.jpg",
    "clip": "/landing/plateddish.mp4",
    "w": 960,
    "h": 540,
    "dur": 5
  },
  "terracedoor": {
    "poster": "/landing/terracedoor.jpg",
    "clip": "/landing/terracedoor.mp4",
    "w": 540,
    "h": 960,
    "dur": 5
  },
  "desertresort": {
    "poster": "/landing/desertresort.jpg",
    "clip": "/landing/desertresort.mp4",
    "w": 960,
    "h": 540,
    "dur": 5
  },
  "goldgown": {
    "poster": "/landing/goldgown.jpg",
    "clip": "/landing/goldgown.mp4",
    "w": 540,
    "h": 960,
    "dur": 8
  },
  "liquidmetal": {
    "poster": "/landing/liquidmetal.jpg",
    "clip": "/landing/liquidmetal.mp4",
    "w": 960,
    "h": 540,
    "dur": 5
  },
  "camptea": {
    "poster": "/landing/camptea.jpg",
    "clip": "/landing/camptea.mp4",
    "w": 540,
    "h": 960,
    "dur": 5
  },
  "markhor": {
    "poster": "/landing/markhor.jpg",
    "clip": "/landing/markhor.mp4",
    "w": 960,
    "h": 540,
    "dur": 10
  },
  "polostrike": {
    "poster": "/landing/polostrike.jpg",
    "clip": "/landing/polostrike.mp4",
    "w": 540,
    "h": 960,
    "dur": 5
  },
  "tealeaves": {
    "poster": "/landing/tealeaves.jpg",
    "clip": "/landing/tealeaves.mp4",
    "w": 540,
    "h": 960,
    "dur": 7
  },
  "sneakerreveal": {
    "poster": "/landing/sneakerreveal.jpg",
    "clip": "/landing/sneakerreveal.mp4",
    "w": 540,
    "h": 960,
    "dur": 5
  },
  "serumreview": {
    "poster": "/landing/serumreview.jpg",
    "clip": "/landing/serumreview.mp4",
    "w": 536,
    "h": 960,
    "dur": 10
  },
  "spicesouk": {
    "poster": "/landing/spicesouk.jpg",
    "clip": "/landing/spicesouk.mp4",
    "w": 540,
    "h": 960,
    "dur": 9.7
  }
}

// The three studio sections: each point's real example (build-studio-media.py, studio-media.json).
export const STUDIO: Record<StudioSlotId, StudioSlot> = {
  "v1": {
    "kind": "single",
    "caption": "Drone push-in: made on Kling 3.0 Omni. Push-in: Seedance 2.5. Drone rise: Seedance 2.0.",
    "items": [
      {
        "title": "White 4x4 on a dune",
        "role": "Drone push-in",
        "text": "Red sand dunes at sunset with long soft shadows across the ripples. A lone white 4x4 is parked on the crest of the tallest dune and is the subject. Warm low sun from the side, a light haze on the horizon, muted sand and peach tones, low contrast. Nothing in the scene moves except a faint drift of sand blowing off the crest. Editorial photoreal travel film. No people visible, no logos, no number plates, no text. Camera: drone push-in flying toward the subject from a high aerial start.",
        "model": "Kling 3.0 Omni",
        "poster": "/landing/studio/v1-1.jpg",
        "clip": "/landing/studio/v1-1.mp4",
        "w": 540,
        "h": 960,
        "dur": 5
      },
      {
        "title": "Marina at dusk",
        "role": "Push-in",
        "focus": "45% 50%",
        "poster": "/landing/studio/v1-2.jpg",
        "clip": "/landing/studio/v1-2.mp4",
        "w": 960,
        "h": 540,
        "dur": 10
      },
      {
        "title": "Desert resort",
        "role": "Drone rise",
        "focus": "100% 50%",
        "poster": "/landing/studio/v1-3.jpg",
        "clip": "/landing/studio/v1-3.mp4",
        "w": 960,
        "h": 540,
        "dur": 5
      }
    ]
  },
  "v2": {
    "kind": "pair",
    "labels": [
      "Your picture",
      "The clip"
    ],
    "items": [
      {
        "title": "Opening up",
        "focus": "60% 50%",
        "poster": "/landing/studio/v2-1.jpg",
        "w": 558,
        "h": 1000
      },
      {
        "title": "The shutter goes up",
        "text": "Animate this picture. The shopkeeper turns the key in the lock, bends down and lifts the metal roller shutter with both hands. It rolls up with a rattle, and warm yellow light from inside the small café spills out onto the brick pavement. The pigeons in the foreground keep pecking; two people walk slowly far down the lane. Soft pink dawn light, calm, muted colours, low contrast. Keep his face, clothes and the street exactly as in the picture. No new text, no logos. The camera stays completely still, locked off at the picture's framing.",
        "model": "Kling 3.0",
        "focus": "60% 50%",
        "poster": "/landing/studio/v2-2.jpg",
        "clip": "/landing/studio/v2-2.mp4",
        "w": 536,
        "h": 960,
        "dur": 5
      }
    ]
  },
  "v3": {
    "kind": "pair",
    "labels": [
      "Your clip",
      "Extended"
    ],
    "caption": "Made on Seedance 2.5 from the clip's last frame, then joined outside A47.",
    "items": [
      {
        "title": "Perfume macro",
        "model": "Seedance 2.5",
        "focus": "50% 50%",
        "poster": "/landing/studio/v3-1.jpg",
        "clip": "/landing/studio/v3-1.mp4",
        "w": 540,
        "h": 960,
        "dur": 8
      },
      {
        "title": "Perfume macro, carried on",
        "text": "Continue the shot without a cut. The camera slowly pulls back and rises a little, and the whole faceted glass perfume bottle comes into view: amber liquid, a polished gold cap, standing on folded dark silk. A slow warm highlight slides across the facets from left to right while the bokeh behind drifts gently. Warm amber light on a deep black background, calm luxury product film. Keep the same bottle, glass cuts and colour as the first clip. No logos, no engraving, no text.",
        "model": "Seedance 2.5",
        "focus": "50% 50%",
        "poster": "/landing/studio/v3-2.jpg",
        "clip": "/landing/studio/v3-2.mp4",
        "w": 540,
        "h": 960,
        "dur": 13.1
      }
    ]
  },
  "i1": {
    "kind": "grid",
    "caption": "Made on Nano Banana Pro in four runs",
    "items": [
      {
        "title": "Straw tote by the sea",
        "text": "Editorial photoreal summer still for an Instagram post. A woven straw tote bag sits on a whitewashed stone bench beside the sea. A folded silk scarf in terracotta and cream is knotted on its handle, and a pair of tortoiseshell sunglasses rests beside it on the bench. Late-morning sun, crisp soft shadows, a pale blue sea and sky behind, the shadow of a palm frond across the white wall. Muted warm palette: sand, cream, terracotta, soft blue. Calm, airy lifestyle mood. No people, no logos or brand marks on the bag or the sunglasses, no text.",
        "model": "Nano Banana Pro",
        "poster": "/landing/studio/i1-1.jpg",
        "w": 558,
        "h": 1000
      },
      {
        "title": "From above",
        "poster": "/landing/studio/i1-2.jpg",
        "w": 558,
        "h": 1000
      },
      {
        "title": "Golden hour",
        "poster": "/landing/studio/i1-3.jpg",
        "w": 558,
        "h": 1000
      },
      {
        "title": "Closer",
        "poster": "/landing/studio/i1-4.jpg",
        "w": 558,
        "h": 1000
      }
    ]
  },
  "i2": {
    "kind": "pair",
    "labels": [
      "Your product",
      "The new scene"
    ],
    "items": [
      {
        "title": "Necklace macro",
        "focus": "85% 50%",
        "poster": "/landing/studio/i2-1.jpg",
        "w": 1000,
        "h": 1000
      },
      {
        "title": "Worn with a cream knit",
        "text": "Use the reference picture as the product: the same thin gold cable chain with one small polished gold drop-shaped pendant, same colour and scale. A woman in her late twenties wears it with a soft cream cable-knit sweater with a relaxed round neckline. Close crop from just below her lips to her collarbone, so her face is out of frame; the pendant sits in the centre of the frame on bare skin just above the neckline. Soft window light from the left, warm natural skin tones, real skin texture, calm and quiet. Editorial photoreal jewellery post. Keep the necklace exactly as in the reference: no extra charms, no thicker chain, no stones. No logos, no text.",
        "model": "Nano Banana Pro",
        "focus": "50% 50%",
        "poster": "/landing/studio/i2-2.jpg",
        "w": 558,
        "h": 1000
      }
    ]
  },
  "i3": {
    "kind": "pair",
    "labels": [
      "Before",
      "One area changed"
    ],
    "items": [
      {
        "title": "Milky tea on a rooftop",
        "focus": "55% 50%",
        "poster": "/landing/studio/i3-1.jpg",
        "w": 800,
        "h": 1000
      },
      {
        "title": "Iced matcha, same rooftop",
        "text": "Edit ONLY the glass and its steam; do not change the railing, skyline, table, framing, or any other part of the photo.\n\nA tall glass of iced matcha latte: a layer of bright green matcha over cold milk, clear ice cubes, light condensation on the glass, no steam. Same glass size, position and angle, same golden-hour light, reflections and soft focus as the rest of the photo.",
        "model": "Seedream 5.0 Pro",
        "focus": "55% 50%",
        "poster": "/landing/studio/i3-2.jpg",
        "w": 800,
        "h": 1000
      }
    ]
  },
  "a1": {
    "kind": "audio",
    "items": [
      {
        "title": "Maia",
        "sub": "Intellect and gentleness",
        "text": "Welcome to A47 News. Here is your daily briefing on the stories that matter most, delivered with clarity and insight.",
        "model": "Qwen voice (DashScope)",
        "audio": "/landing/studio/a1-1.mp3",
        "image": "/landing/studio/a1-1.jpg",
        "dur": 9,
        "peaks": [0.97, 1, 0.33, 0.58, 0.26, 0.54, 0.38, 0.61, 0.27, 0.57, 0.38, 0.35, 0.32, 0.18, 0.06, 0.06, 0.06, 0.06, 0.48, 0.49, 0.44, 0.56, 0.79, 0.65, 0.37, 0.29, 0.3, 0.34, 0.35, 0.17, 0.24, 0.28, 0.37, 0.46, 0.57, 0.59, 0.36, 0.46, 0.4, 0.35, 0.28, 0.1, 0.06, 0.06, 0.06, 0.06, 0.06, 0.46, 0.6, 0.75, 0.19, 0.3, 0.1, 0.51, 0.78, 0.77, 0.32, 0.35, 0.53, 0.44, 0.4, 0.37, 0.26, 0.13]
      },
      {
        "title": "Serena",
        "sub": "Gentle young woman",
        "text": "Welcome to A47 News. Here is your daily briefing on the stories that matter most, delivered with clarity and insight.",
        "model": "Qwen voice (DashScope)",
        "audio": "/landing/studio/a1-2.mp3",
        "image": "/landing/studio/a1-2.jpg",
        "dur": 9.6,
        "peaks": [0.39, 0.77, 0.63, 0.8, 0.47, 0.46, 0.5, 0.39, 0.74, 0.57, 0.13, 0.55, 0.56, 0.35, 0.46, 0.43, 0.31, 0.06, 0.06, 0.06, 0.61, 0.6, 0.48, 0.79, 0.56, 0.48, 0.42, 0.4, 0.43, 0.5, 0.54, 0.38, 0.68, 0.66, 0.51, 0.36, 0.5, 0.39, 0.36, 0.51, 0.51, 0.38, 0.55, 0.39, 0.1, 0.06, 0.06, 0.06, 0.75, 1, 0.9, 0.54, 0.47, 0.61, 0.77, 0.66, 0.41, 0.47, 0.32, 0.4, 0.16, 0.41, 0.2, 0.06]
      },
      {
        "title": "Ethan",
        "sub": "Warm and energetic",
        "text": "Welcome to A47 News. Here is your daily briefing on the stories that matter most, delivered with clarity and insight.",
        "model": "Qwen voice (DashScope)",
        "audio": "/landing/studio/a1-3.mp3",
        "image": "/landing/studio/a1-3.jpg",
        "dur": 7.3,
        "peaks": [0.13, 0.92, 1, 0.61, 0.59, 0.44, 0.87, 0.24, 0.86, 0.47, 0.38, 0.48, 0.39, 0.46, 0.42, 0.27, 0.39, 0.59, 0.46, 0.44, 0.5, 0.26, 0.52, 0.4, 0.29, 0.44, 0.36, 0.41, 0.26, 0.41, 0.35, 0.14, 0.49, 0.52, 0.36, 0.47, 0.47, 0.45, 0.46, 0.45, 0.54, 0.51, 0.1, 0.06, 0.06, 0.06, 0.06, 0.42, 0.6, 0.36, 0.33, 0.36, 0.22, 0.11, 0.47, 0.44, 0.22, 0.36, 0.15, 0.35, 0.2, 0.29, 0.11, 0.06]
      }
    ]
  },
  "a2": {
    "kind": "audio",
    "items": [
      {
        "title": "The final minute",
        "text": "The final minute of a championship football match in a vast stadium. Continuous crowd roar, sharp boot impacts, referee whistle, and urgent broadcast energy. No background music.",
        "model": "Seed Audio 1.0",
        "more": true,
        "audio": "/landing/studio/a2-1.mp3",
        "image": "/landing/studio/a2-1.jpg",
        "alt": "A football strikes the net in a floodlit stadium",
        "dur": 30,
        "peaks": [0.11, 0.15, 0.42, 0.43, 0.13, 0.18, 0.17, 0.09, 0.33, 0.36, 0.36, 0.35, 0.09, 0.13, 0.35, 0.33, 0.11, 0.2, 0.38, 0.42, 0.39, 0.44, 0.13, 0.41, 0.46, 0.49, 0.17, 0.22, 0.32, 0.27, 0.45, 0.44, 0.29, 0.26, 0.25, 0.45, 0.52, 0.49, 0.63, 0.68, 1, 0.58, 0.42, 0.38, 0.36, 0.34, 0.31, 0.53, 0.6, 0.43, 0.4, 0.45, 0.51, 0.48, 0.46, 0.28, 0.28, 0.47, 0.41, 0.43, 0.22, 0.35, 0.35, 0.36]
      },
      {
        "title": "Canopy at dawn",
        "text": "A cinematic wildlife documentary at dawn in a Bornean rainforest. Layer dripping leaves, cicadas, hornbills, distant gibbons, and a soft orchestral bed of marimba, bass flute, and warm strings below the narration.",
        "model": "Seed Audio 1.0",
        "more": true,
        "audio": "/landing/studio/a2-2.mp3",
        "image": "/landing/studio/a2-2.jpg",
        "alt": "A young orangutan crosses a branch while its mother watches at sunrise",
        "dur": 45,
        "peaks": [0.2, 0.17, 0.15, 0.91, 0.63, 0.69, 0.53, 0.49, 0.76, 0.84, 0.51, 0.37, 0.72, 0.61, 0.45, 0.52, 0.4, 0.61, 0.42, 0.39, 0.06, 0.16, 0.1, 0.11, 0.09, 0.08, 0.17, 0.85, 0.92, 0.83, 0.67, 0.16, 0.06, 0.06, 0.87, 0.67, 0.46, 0.89, 0.93, 0.28, 0.08, 1, 0.85, 0.47, 0.51, 0.15, 0.3, 0.08, 0.06, 0.09, 0.64, 0.56, 0.23, 0.06, 0.08, 0.06, 0.06, 0.06, 0.59, 0.76, 0.07, 0.36, 0.36, 0.32]
      }
    ]
  }
}

// The Image studio's hover cards (ENG-1408, Fish signed prototype v6 on 27 Nov). Each card acts out its verb in
// its own frame: Make rings the picture you keep, Place drops the new scene over the product, Retouch wipes the
// change in up to a line you move. The lines describe the pictures as they are (Fish, 27 Nov); quotes are the
// real prompts, word for word. Nothing here moves at rest.
export const IMAGE_CARDS = {
  i1: {
    rest: 'Four takes on one summer still: a bag, a scarf and sunglasses on a bench.',
    lines: [
      'A straw tote and silk scarf on a white bench by the sea.',
      'The tote on its side on a stone bench above the shore.',
      'A canvas bag and rust scarf under olive trees at sunset.',
      'Close on a wooden bench: the tote, sunglasses and a plaid scarf.',
    ],
  },
  i2: {
    quote: '“Keep the necklace exactly as in the reference: no extra charms, no thicker chain, no stones.”',
    sceneFocus: '50% 52%',
  },
  i3: {
    quote: '“Edit ONLY the glass and its steam; do not change the railing, skyline, table, framing, or any other part of the photo.”',
    focus: '55% 72%',
  },
} as const
