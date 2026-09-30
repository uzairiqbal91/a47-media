// Content for the signed-out homepage, ported from Fish's landing prototype v38
// (A47 folder: 04_Design/prototypes/source/a47-landing.html). Every example is a real
// A47 output; files live in public/landing/. `todo` = prompt and model still to confirm.

export type ExampleType = 'Image' | 'Video' | 'Voice'
export type RailId = 'posts' | 'ugc' | 'product' | 'story' | 'voice'

export interface Example {
  id: string
  title: string
  type: ExampleType
  rail: RailId
  tag: string
  len: string
  ratio: '9:16' | '16:9' | '1:1' | 'Audio'
  model: string
  prompt: string
  todo?: boolean
}

export interface Rail {
  id: RailId
  label: string
  title: string
  text: string
}

export interface Faq {
  id?: string
  q: string
  a: string
}

export interface ExampleMedia {
  poster: string
  clip?: string
  mobile?: string
  w: number
  h: number
  dur?: number
}

export const EXAMPLES: Example[] = [
  {
    "id": "rooftop",
    "title": "Gallery walk",
    "type": "Video",
    "rail": "posts",
    "tag": "Post",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "prompt": "Global settings: Create a 5-second single-shot, photorealistic interior gallery scene at real walking speed. Wide 35mm lens perspective, muted true-to-life color, fine film grain, low golden-hour sunlight. A furnished gallery is seen through a doorway: dark pillars frame both left and right edges; a printed armchair with its pattern locked and stable, a plum sofa, marble tables, busts, urns, books with fixed readable lettering, olive branches, and two lit candles. Preserve the exact arrangement and rigid geometry of all furniture and decor.\n\n0–5s: The camera performs one slow, steady forward walk through the doorway into the gallery, with subtle natural handheld sway only. The dark foreground pillars slide past the frame edges, creating strong foreground parallax. All furniture remains completely stationary: the printed armchair pattern does not shift, the plum sofa, marble tables, busts, urns, books, and wall sunbeam patterns remain fixed. Both candle flames flicker gently; the olive branches make one brief, light stir, then become still. Calm documentary pacing, no cuts, no transitions, no additional actions.\n\nSound design: quiet interior room tone, soft distant outdoor ambience, faint footsteps on the gallery floor synchronized to the forward walk, subtle fabric and floor creaks, delicate candle-flame crackle, and a very restrained warm ambient musical bed with no vocals or dialogue. 4K HD, realistic material detail, stable exposure, natural golden-hour shadows, crisp but organic texture. Maintain stable architecture and object placement; no warping, melting, flickering furniture, shifting patterns, changing book text, duplicated objects, object clipping, distorted perspective, or unstable camera motion."
  },
  {
    "id": "kitchen",
    "title": "Plated dish",
    "type": "Video",
    "rail": "ugc",
    "tag": "UGC ad",
    "len": "0:05",
    "ratio": "16:9",
    "model": "Seedance 2.0",
    "prompt": "45-degree close-up of a chef's hands placing a final micro-garnish on a beautifully plated dish with tweezers, thin wisps of steam curling upward, warm ambient restaurant light, rich appetizing colours, shallow depth of field, slow motion, fine-dining mood."
  },
  {
    "id": "necklace",
    "title": "Tea leaves",
    "type": "Video",
    "rail": "product",
    "tag": "Product hero",
    "len": "0:07",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "prompt": "Tea Leaves tumble in ultra slow motion through the light shaft, rotating gently, some catching light and glinting. Camera drifts laterally, macro focus pulls softly between leaves."
  },
  {
    "id": "cat",
    "title": "Gold gown",
    "type": "Video",
    "rail": "posts",
    "tag": "Post",
    "len": "0:08",
    "ratio": "9:16",
    "model": "Kling 3.0",
    "prompt": "She takes two slow, poised steps toward the camera — unhurried old-Hollywood runway pacing, her hips and shoulders swaying gently with the gown's rhythm — and settles her weight elegantly on the second step, coming to a graceful stop. Her face stays completely stable throughout: gaze held steadily off to her left exactly as it is, chin level, expression unchanged, no turn toward the lens, no blink until the final moment — one slow blink as she stops. The satin gown performs: sheens traveling down the fabric with each step, the skirt swaying and settling, the small beaded clutch swinging gently at her hand and stilling as she stops. Behind her, the porter with the brass luggage cart continues walking slowly away down the corridor, receding into the warm depth, the cart's brass catching one glint. The art-deco sconces stay fixed, breathing softly in brightness, their starburst flares pulsing gently once as she passes the nearest pair; the framed pictures, patterned carpet, and elevator remain locked. A faint warmth of golden haze drifts almost imperceptibly through the corridor's depth. No camera movement — locked frame, letting her approach fill it. Stately, magnetic, entrance-scene pacing. No warping of her face, hands, the gown, or the clutch; no color shifts; no new objects."
  },
  {
    "id": "launch",
    "title": "Drop-day voiceover",
    "type": "Voice",
    "rail": "voice",
    "tag": "Voice",
    "len": "0:06",
    "ratio": "Audio",
    "model": "Seed Audio 1.0",
    "prompt": "A close product spot. No music. Ice shifts in a glass, one short pour, then quiet.\n\nA woman in her late twenties, clear American accent, bright, close to the mic, smiling, says it in one breath at a natural commercial pace: \"The new flavour drops Friday. Bright, a little sour, and very cold.\"\nTarget duration: 6 seconds."
  },
  {
    "id": "knafeh",
    "title": "Camp tea",
    "type": "Video",
    "rail": "posts",
    "tag": "Post",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "prompt": "Slow cinematic push-in past drifting ember sparks in the near foreground: fire flames breathe, steam curls from the tea as the glass fills, the mare shifts once and stills at the camp's edge, distant villa lights shimmer across the lagoon, stars steady overhead. Silhouettes never resolve into faces. Preserve everything exactly. Gentle 7-second push. Edit: longest hold in the film. After the sprint and the ascent, this stillness is the luxury."
  },
  {
    "id": "run",
    "title": "Polo strike",
    "type": "Video",
    "rail": "story",
    "tag": "Story-style ad",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "prompt": "High-speed feel close-up, mallet swings through and strikes the ball which rockets out of frame, turf fragments and golden dust bursting and hanging in backlit air, slight speed-ramp sensation from impact, 2 seconds, motion strength high (0.7). One clean strike only, ball exits frame right."
  },
  {
    "id": "perfume",
    "title": "Liquid metal",
    "type": "Video",
    "rail": "product",
    "tag": "Product hero",
    "len": "0:05",
    "ratio": "16:9",
    "model": "Seedance 2.0",
    "prompt": "Abstract flowing liquid-metal shapes morphing and folding in on themselves, glossy chrome with crisp HDRI studio reflections, dark seamless background, slow elegant motion, premium 3D motion-design aesthetic, high contrast."
  },
  {
    "id": "flatlay",
    "title": "Lemon and salt",
    "type": "Video",
    "rail": "posts",
    "tag": "Post",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "prompt": "A thin stream of crystal-clear water pours down onto a mound of coarse pink Himalayan salt surrounded by fresh mint leaves and bright yellow lemon slices on a rustic wooden surface. Water droplets splash and bounce off the mint, causing the leaves to quiver gently from the impact. Tiny droplets scatter into the air, catching warm golden sunlight streaming from the upper left, creating soft lens flare and sparkling highlights. The water flows in realistic high-speed motion with visible surface tension and micro-splashes. Camera executes a very slow dolly-in toward the salt mound, maintaining shallow depth of field with the background softly blurred. Lighting is natural and warm, evoking fresh morning sunlight. The atmosphere is organic, alive, and radiant. SFX: gentle trickling water sound, soft splashing as droplets hit the leaves, subtle ambient nature tones. 4K UHD, photorealistic textures, rich color saturation, sharp macro detail on water droplets and salt crystals, no distortion, stable framing, no clipping artifacts."
  },
  {
    "id": "car",
    "title": "Palm ride",
    "type": "Video",
    "rail": "ugc",
    "tag": "UGC ad",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "prompt": "Ground-skimming tracking shot at riding speed, spokes spinning with motion blur, palm shadow stripes strobing rhythmically over wheel and path, pedal stroke cycling smoothly, path texture streaming beneath, 2 seconds, motion strength high (0.7). Wheel rotation direction must match travel direction."
  },
  {
    "id": "podcast",
    "title": "Podcast intro",
    "type": "Voice",
    "rail": "voice",
    "tag": "Voice",
    "len": "0:07",
    "ratio": "Audio",
    "model": "Seed Audio 1.0",
    "prompt": "[A soft, low piano bed under the whole piece, quieter than the voice.]\n\nA man in his thirties, low calm voice, clear American accent, close to the mic, no laugh, says:\n[0.4s:3.0s] \"You're listening to Studio Notes.\"\n[3.2s:6.6s] \"Each week, one design idea, told without the rush.\"\nTarget duration: 7 seconds."
  },
  {
    "id": "sneakerbox",
    "title": "Sneaker pivot",
    "type": "Video",
    "rail": "product",
    "tag": "Product hero",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "prompt": "The lower body completes a sharp spin pivot, fabric wrapping around the waist then releasing and settling with a whip, sneaker squeaking through the pivot point, dust kicking through the floodlight beam. Camera static on the ground, the rotation does everything."
  },
  {
    "id": "dune",
    "title": "Marina at dusk",
    "type": "Video",
    "rail": "posts",
    "tag": "Post",
    "len": "0:10",
    "ratio": "16:9",
    "model": "Seedance 2.5",
    "prompt": "A slow, smooth push-in camera movement toward a serene evening city skyline. The entire scene maintains a calm, prosperous, unhurried evening rhythm with a stable sky gradient and perfectly rigid, unmoving buildings. At the lower right, traffic flows steadily along the highway lanes, with headlights and taillights gliding continuously in their respective lanes without multiplying. At mid-left, a single boat glides slowly forward, leaving a gently lengthening wake behind it while water reflections shimmer softly in place. All docked boats remain securely pinned in their berths, holding their exact shapes and positions. Throughout the shot, scattered tower windows brighten gradually, with brightness being the only changing property.\n\nAudio: Ambient city hum mixed with the gentle lapping of water against boat hulls, faint distant traffic drones, and a soft, low-frequency evening musical drone.\n\n4K HD, cinematic lighting, photorealistic, rich details, stable architecture, natural water physics, no flickering, no visual artifacts."
  },
  {
    "id": "day",
    "title": "Terrace door",
    "type": "Video",
    "rail": "story",
    "tag": "Story-style ad",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Seedance 2.0",
    "prompt": "Handheld observational shot from inside the room, the father slides the glass door fully open in one smooth motion and steps one pace onto the terrace, sheer curtain stirs in the incoming breeze, blue light intensity rises slightly on the marble floor, camera holds position with gentle handheld sway, no pan, 4 seconds, quiet domestic realism."
  },
  {
    "id": "sprinkler",
    "title": "Desert resort",
    "type": "Video",
    "rail": "posts",
    "tag": "Post",
    "len": "0:05",
    "ratio": "16:9",
    "model": "Seedance 2.0",
    "prompt": "Cinematic aerial drone shot, opening skimming just above glassy turquoise water as the low sun scatters gold across gentle ripples. Sleek white yachts and traditional wooden dhows rest at anchor, long reflections stretching across the calm sea. The drone glides into a smooth forward push and gentle rising arc — water gives way to pristine white sand, then reveals a sweeping modern minimalist resort: clean architectural lines, infinity pools spilling toward the shore, palm-lined boardwalks, sun loungers catching warm light. Beyond it, ochre desert dunes roll to the horizon where two safari jeeps trail soft plumes of dust. Golden hour light rakes across everything, casting long soft shadows and glowing highlights. Teal-and-amber cinematic grade, anamorphic lens with subtle flare, light atmospheric haze, rich depth of field. Movement is fluid and weightless, the reveal unfolding gracefully. Aspirational, expansive, quietly luxurious — a destination that feels both untouched and effortlessly refined. Shot on cinema camera, photorealistic, ultra-detailed, 24fps."
  },
  {
    "id": "poster",
    "title": "Markhor",
    "type": "Video",
    "rail": "posts",
    "tag": "Post",
    "len": "0:10",
    "ratio": "16:9",
    "model": "Seedance 2.0",
    "prompt": "Establishing shot of a colossal MARKHOR (wild mountain goat with massive curved horns) in profile, walking slowly from left to right across frame. The markhor is IMPOSSIBLY LARGE—its body is the size of a mountain itself. Its hooves touch the peaks below it. The creature moves with deliberate, powerful strides. Cool slate blue and cyan color grading. The markhor's dark silhouette is edged with cool highlights. Misty clouds swirl around its massive frame. The sky is deep blue transitioning to lighter cyan. Golden light breaks through clouds in the distance, catching the texture of the markhor's fur and horns. Extremely cinematic, godly scale, majestic energy. Camera is static or very slowly pushes forward as the creature walks. 8K quality, cool tones throughout."
  }
]

export const RAILS: Rail[] = [
  {
    "id": "posts",
    "label": "Posts & reels",
    "title": "Everyday posts that look like your feed",
    "text": "Food, travel and small moments, shot the way your best posts already look. Start from one, change the place and the details."
  },
  {
    "id": "ugc",
    "label": "UGC ads",
    "title": "Phone-shot clips of someone using the product",
    "text": "The kind of ad brands pay creators for: an unboxing, a taste test, a quick review to camera."
  },
  {
    "id": "product",
    "label": "Product hero",
    "title": "One product, shot like a studio did it",
    "text": "Macro, turntable and pour shots with clean light. No studio, no shoot day."
  },
  {
    "id": "story",
    "label": "Story-style ads",
    "title": "A small story in two or three scenes",
    "text": "Before and after, a morning routine, a first busy day. Short cuts that make people watch to the end."
  },
  {
    "id": "voice",
    "label": "Voiceover",
    "title": "A voice for your clip, in the tone you describe",
    "text": "Describe the voice and the pace, paste your script. Use it on its own or add it to a video."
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
    "a": "Every new account gets $20 of credit to try every model. Each create button shows what that clip costs before you press it."
  },
  {
    "q": "Do I need to know how to write prompts?",
    "a": "No. Pick any clip on this page and its prompt drops into the box. Change a few words and create."
  },
  {
    "q": "Can I start from my own photo?",
    "a": "Yes. Add a photo as the first frame and A47 animates from it, or use it as the reference for an image."
  },
  {
    "q": "Is my work private?",
    "a": "Yes. Only you can see the images and videos you make."
  },
  {
    "q": "Which models does A47 use?",
    "a": "Images on Seedream, Nano Banana Pro and GPT Image; video on Seedance and Kling; voice on Seed Audio. Every example on this page names the model it was made with."
  },
  {
    "q": "Can I use what I make for my brand or my clients?",
    "a": "We’re confirming the commercial-use terms for each model before launch."
  },
  {
    "q": "Will my videos fit Reels, TikTok and Shorts?",
    "a": "Choose 9:16 before you create and your clip is ready for Reels, TikTok and Shorts. 4:5 for the feed, 16:9 for YouTube."
  },
  {
    "q": "What happens if a generation fails?",
    "a": "You won’t be charged for a clip that fails."
  },
  {
    "q": "What is Mission Control?",
    "a": "Our next product. It plans, drafts and schedules your Instagram, and nothing goes out until you approve it. Join the waitlist to hear first."
  }
]

// id → still + optional clip (written by the prototype's build-media.py).
export const EXAMPLE_MEDIA: Record<string, ExampleMedia> = {
  "launch": {
    "poster": "",
    "clip": "/landing/launch.mp3",
    "w": 1,
    "h": 1,
    "dur": 6
  },
  "podcast": {
    "poster": "",
    "clip": "/landing/podcast.mp3",
    "w": 1,
    "h": 1,
    "dur": 7
  },
  "rooftop": {
    "poster": "/landing/rooftop.jpg",
    "clip": "/landing/rooftop.mp4",
    "w": 540,
    "h": 960,
    "dur": 5.1
  },
  "kitchen": {
    "poster": "/landing/kitchen.jpg",
    "clip": "/landing/kitchen.mp4",
    "w": 960,
    "h": 540,
    "dur": 5.1
  },
  "necklace": {
    "poster": "/landing/necklace.jpg",
    "clip": "/landing/necklace.mp4",
    "w": 540,
    "h": 960,
    "dur": 7
  },
  "cat": {
    "poster": "/landing/cat.jpg",
    "clip": "/landing/cat.mp4",
    "w": 540,
    "h": 960,
    "dur": 8
  },
  "knafeh": {
    "poster": "/landing/knafeh.jpg",
    "clip": "/landing/knafeh.mp4",
    "w": 540,
    "h": 960,
    "dur": 5.1
  },
  "run": {
    "poster": "/landing/run.jpg",
    "clip": "/landing/run.mp4",
    "w": 540,
    "h": 960,
    "dur": 5.1
  },
  "perfume": {
    "poster": "/landing/perfume.jpg",
    "clip": "/landing/perfume.mp4",
    "w": 960,
    "h": 540,
    "dur": 5.1
  },
  "flatlay": {
    "poster": "/landing/flatlay.jpg",
    "clip": "/landing/flatlay.mp4",
    "w": 540,
    "h": 960,
    "dur": 5.1
  },
  "car": {
    "poster": "/landing/car.jpg",
    "clip": "/landing/car.mp4",
    "w": 540,
    "h": 960,
    "dur": 5.1
  },
  "sneakerbox": {
    "poster": "/landing/sneakerbox.jpg",
    "clip": "/landing/sneakerbox.mp4",
    "w": 540,
    "h": 960,
    "dur": 5.1
  },
  "dune": {
    "poster": "/landing/dune.jpg",
    "clip": "/landing/dune.mp4",
    "w": 960,
    "h": 540,
    "dur": 10
  },
  "day": {
    "poster": "/landing/day.jpg",
    "clip": "/landing/day.mp4",
    "w": 540,
    "h": 960,
    "dur": 5.1
  },
  "sprinkler": {
    "poster": "/landing/sprinkler.jpg",
    "clip": "/landing/sprinkler.mp4",
    "w": 960,
    "h": 540,
    "dur": 5.1
  },
  "poster": {
    "poster": "/landing/poster.jpg",
    "clip": "/landing/poster.mp4",
    "w": 960,
    "h": 540,
    "dur": 10
  }
}
