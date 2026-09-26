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

export interface StepPiece {
  id?: string
  src: string
  x: number
  y: number
  w: number
  h: number
  bars?: { x: number; y: number; w: number; h: number }[]
}

export const EXAMPLES: Example[] = [
  {
    "id": "rooftop",
    "title": "Rooftop golden hour",
    "type": "Image",
    "rail": "posts",
    "tag": "Post",
    "len": "16:9",
    "ratio": "16:9",
    "model": "Seedream 5.0 Pro",
    "prompt": "Editorial photoreal rooftop café at golden hour. Glass of milky tea with visible steam, hazy modern Asian city skyline beyond the railing. Soft natural light, calm, low contrast, no people, no logos, no text."
  },
  {
    "id": "kitchen",
    "title": "Kitchen taste test",
    "type": "Video",
    "rail": "ugc",
    "tag": "UGC ad",
    "len": "0:06",
    "ratio": "9:16",
    "model": "Kling 3.0",
    "prompt": "Editorial photoreal someone at a kitchen counter mid-bite from an unbranded snack bag. Soft daylight, calm lifestyle, realistic person, no logos, no text. Slow gentle camera motion suitable for a landing-page loop. Keep soft natural light, calm, no logos, no text."
  },
  {
    "id": "necklace",
    "title": "Necklace macro",
    "type": "Image",
    "rail": "product",
    "tag": "Product hero",
    "len": "1:1",
    "ratio": "1:1",
    "model": "Nano Banana Pro",
    "prompt": "Editorial photoreal macro of a thin gold necklace on black velvet, one soft light. Calm luxury product still, no logos, no text."
  },
  {
    "id": "cat",
    "title": "Cat, movie star",
    "type": "Video",
    "rail": "posts",
    "tag": "Post",
    "len": "0:05",
    "ratio": "9:16",
    "model": "Kling 3.0 Turbo",
    "prompt": "Editorial photoreal grey cat wearing tiny sunglasses on a sun lounger, empty negative space at the top of frame. Soft daylight, playful calm, no people, no logos, no text. Slow gentle camera motion suitable for a landing-page loop. Keep soft natural light, calm, no logos, no text."
  },
  {
    "id": "launch",
    "title": "Drop-day voiceover",
    "type": "Voice",
    "rail": "voice",
    "tag": "Voice",
    "len": "0:15",
    "ratio": "Audio",
    "model": "Seed Audio 1.0",
    "prompt": "Warm, upbeat voice, unhurried: “The new flavour drops Friday. Bright, a little sour, and very cold.”"
  },
  {
    "id": "knafeh",
    "title": "Cheese pull",
    "type": "Image",
    "rail": "posts",
    "tag": "Post",
    "len": "9:16",
    "ratio": "9:16",
    "model": "GPT Image 2.5",
    "prompt": "Editorial photoreal knafeh dessert lifted from a tray with a long cheese pull and glossy syrup. Soft warm light, appetizing calm, no people, no logos, no text."
  },
  {
    "id": "run",
    "title": "Night run",
    "type": "Video",
    "rail": "story",
    "tag": "Story-style ad",
    "len": "0:05",
    "ratio": "9:16",
    "model": "To confirm",
    "todo": true,
    "prompt": "A runner pushes through a rain-soaked city street at night, neon bokeh behind, the camera slowly closing in on a determined face."
  },
  {
    "id": "perfume",
    "title": "Perfume macro",
    "type": "Video",
    "rail": "product",
    "tag": "Product hero",
    "len": "0:08",
    "ratio": "9:16",
    "model": "To confirm",
    "todo": true,
    "prompt": "Macro of a faceted glass perfume bottle on dark fabric, warm light glinting through the glass, a slow reveal from a close-up to the full bottle."
  },
  {
    "id": "flatlay",
    "title": "Café flat lay",
    "type": "Image",
    "rail": "posts",
    "tag": "Post",
    "len": "9:16",
    "ratio": "9:16",
    "model": "GPT Image 2.5",
    "prompt": "Editorial photoreal top-down flat lay: iced coffee, croissant, folded newspaper on marble. Soft natural light, calm café morning, no people, no logos, no readable newspaper headlines, no text overlays."
  },
  {
    "id": "car",
    "title": "Serum in the car",
    "type": "Image",
    "rail": "ugc",
    "tag": "UGC ad",
    "len": "9:16",
    "ratio": "9:16",
    "model": "Nano Banana Pro",
    "prompt": "Editorial photoreal passenger-seat POV. A hand holds an unbranded serum bottle toward camera inside a car. Soft daylight through windshield, calm beauty UGC feel, no face, no logos, no text."
  },
  {
    "id": "podcast",
    "title": "Podcast intro",
    "type": "Voice",
    "rail": "voice",
    "tag": "Voice",
    "len": "0:10",
    "ratio": "Audio",
    "model": "Seed Audio 1.0",
    "prompt": "Calm, low voice introducing a weekly design podcast. Relaxed pace, a small smile in the delivery."
  },
  {
    "id": "sneakerbox",
    "title": "Sneaker reveal",
    "type": "Video",
    "rail": "product",
    "tag": "Product hero",
    "len": "0:05",
    "ratio": "9:16",
    "model": "To confirm",
    "todo": true,
    "prompt": "Hands lift a black sneaker out of its box under a single spotlight in a dark studio, slow push-in."
  },
  {
    "id": "dune",
    "title": "Dune at sunrise",
    "type": "Video",
    "rail": "posts",
    "tag": "Post",
    "len": "0:06",
    "ratio": "16:9",
    "model": "Seedance 2.5",
    "prompt": "Editorial photoreal wide aerial sunrise: white 4x4 cresting a red sand dune. Soft golden light, calm adventure travel, no people visible, no logos, no text. Slow gentle camera motion suitable for a landing-page loop. Keep soft natural light, calm, no logos, no text."
  },
  {
    "id": "day",
    "title": "Opening up",
    "type": "Image",
    "rail": "story",
    "tag": "Story-style ad",
    "len": "9:16",
    "ratio": "9:16",
    "model": "Nano Banana Pro",
    "prompt": "Editorial photoreal early morning: café owner unlocking a small shop door on a quiet street in an Asian or Gulf city. Soft dawn light, calm, realistic person, face can be visible but not celebrity lookalike, no logos, no text."
  },
  {
    "id": "sprinkler",
    "title": "Sprinkler afternoon",
    "type": "Video",
    "rail": "posts",
    "tag": "Post",
    "len": "0:07",
    "ratio": "1:1",
    "model": "To confirm",
    "todo": true,
    "prompt": "Two kids run through a garden sprinkler at golden hour, the spray backlit, handheld and warm."
  },
  {
    "id": "poster",
    "title": "Summer poster",
    "type": "Image",
    "rail": "posts",
    "tag": "Post",
    "len": "9:16",
    "ratio": "9:16",
    "model": "Nano Banana Pro",
    "prompt": "Editorial photoreal single watermelon slice on pale blue linen, generous empty space at the top. Soft natural light, calm minimal food still, no people, no logos, no text."
  },
  {
    "id": "recipe",
    "title": "Recipe narration",
    "type": "Voice",
    "rail": "voice",
    "tag": "Voice",
    "len": "0:30",
    "ratio": "Audio",
    "model": "Seed Audio 1.0",
    "prompt": "Friendly, bright voice reading a three-step recipe for a 30-second cooking video. Short pauses between the steps."
  },
  {
    "id": "unboxing",
    "title": "Unboxing reveal",
    "type": "Image",
    "rail": "ugc",
    "tag": "UGC ad",
    "len": "9:16",
    "ratio": "9:16",
    "model": "GPT Image 2.5",
    "prompt": "Editorial photoreal vertical shot. A hand holding a plain kraft cardboard box toward camera over a kitchen counter, lid half open. Soft daylight, calm, no face, no logos, no text."
  },
  {
    "id": "pour",
    "title": "Pour over ice",
    "type": "Image",
    "rail": "product",
    "tag": "Product hero",
    "len": "9:16",
    "ratio": "9:16",
    "model": "Seedream 5.0 Pro",
    "prompt": "Editorial photoreal cold brew coffee pouring over ice in a tall glass, backlit, dark background. Soft highlights, calm, no people, no logos, no text."
  },
  {
    "id": "sneaker",
    "title": "Sneaker turntable",
    "type": "Image",
    "rail": "product",
    "tag": "Product hero",
    "len": "1:1",
    "ratio": "1:1",
    "model": "Seedream 5.0 Pro",
    "prompt": "Editorial photoreal plain white sneaker on a turntable, soft peach backdrop. Soft studio light, calm product shot, no logos, no text."
  },
  {
    "id": "desk",
    "title": "Tidy desk",
    "type": "Image",
    "rail": "posts",
    "tag": "Post",
    "len": "16:9",
    "ratio": "16:9",
    "model": "Seedream 5.0",
    "prompt": "Editorial photoreal tidy wooden desk with one laptop, a plant, and a lamp in bright daylight. Soft calm work-from-home still, no people, no logos, no readable screen text."
  },
  {
    "id": "bakery",
    "title": "Sold out by noon",
    "type": "Image",
    "rail": "story",
    "tag": "Story-style ad",
    "len": "9:16",
    "ratio": "9:16",
    "model": "GPT Image 2.5",
    "prompt": "Editorial photoreal queue outside a small neighborhood bakery, handwritten sold out sign. Soft morning light, calm street scene, realistic people mostly from side or back, no logos of real brands, no other text besides the handmade sign."
  },
  {
    "id": "label",
    "title": "Label close-up",
    "type": "Image",
    "rail": "product",
    "tag": "Product hero",
    "len": "1:1",
    "ratio": "1:1",
    "model": "Seedream 5.0 Pro",
    "prompt": "Editorial photoreal blank matte label on an amber glass bottle, grey backdrop. Soft product still, calm, no logos, no text on label."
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
  "rooftop": {
    "poster": "/landing/rooftop.jpg",
    "w": 1000,
    "h": 563
  },
  "kitchen": {
    "poster": "/landing/kitchen.jpg",
    "clip": "/landing/kitchen.mp4",
    "w": 540,
    "h": 960,
    "dur": 6
  },
  "necklace": {
    "poster": "/landing/necklace.jpg",
    "w": 1000,
    "h": 1000
  },
  "cat": {
    "poster": "/landing/cat.jpg",
    "clip": "/landing/cat.mp4",
    "w": 540,
    "h": 960,
    "dur": 5
  },
  "knafeh": {
    "poster": "/landing/knafeh.jpg",
    "w": 562,
    "h": 1000
  },
  "run": {
    "poster": "/landing/run.jpg",
    "clip": "/landing/run.mp4",
    "w": 540,
    "h": 960,
    "dur": 5
  },
  "perfume": {
    "poster": "/landing/perfume.jpg",
    "clip": "/landing/perfume.mp4",
    "w": 540,
    "h": 960,
    "dur": 8.1
  },
  "flatlay": {
    "poster": "/landing/flatlay.jpg",
    "w": 562,
    "h": 1000
  },
  "car": {
    "poster": "/landing/car.jpg",
    "w": 558,
    "h": 1000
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
    "dur": 6.1
  },
  "day": {
    "poster": "/landing/day.jpg",
    "w": 558,
    "h": 1000
  },
  "sprinkler": {
    "poster": "/landing/sprinkler.jpg",
    "clip": "/landing/sprinkler.mp4",
    "w": 960,
    "h": 960,
    "dur": 7
  },
  "poster": {
    "poster": "/landing/poster.jpg",
    "w": 558,
    "h": 1000
  }
}

// The Images / Video / Voice collages: Fish's cut-outs, placed as fractions of each square.
export const STEP_ART: Record<'images' | 'video' | 'voice' | 'rule', StepPiece[]> = {
  "images": [
    {
      "src": "/landing/step/images_collage-1.webp",
      "x": 6.38,
      "y": 7.337,
      "w": 60.925,
      "h": 83.892,
      "id": "images_collage/1"
    },
    {
      "src": "/landing/step/images_collage-2.webp",
      "x": 71.611,
      "y": 13.317,
      "w": 20.016,
      "h": 20.016,
      "id": "images_collage/2"
    },
    {
      "src": "/landing/step/images_collage-3.webp",
      "x": 71.611,
      "y": 34.689,
      "w": 20.096,
      "h": 20.016,
      "id": "images_collage/3"
    },
    {
      "src": "/landing/step/images_collage-4.webp",
      "x": 71.691,
      "y": 56.14,
      "w": 20.016,
      "h": 19.617,
      "id": "images_collage/4"
    },
    {
      "src": "/landing/step/images_collage-5.webp",
      "x": 47.209,
      "y": 69.856,
      "w": 31.26,
      "h": 23.206,
      "id": "images_collage/5"
    }
  ],
  "video": [
    {
      "src": "/landing/step/video_collage.webp",
      "x": 6.38,
      "y": 21.77,
      "w": 84.689,
      "h": 69.856,
      "id": "video_collage"
    },
    {
      "src": "/landing/step/steps.webp",
      "x": 5.263,
      "y": 42.185,
      "w": 89.474,
      "h": 23.525,
      "id": "steps"
    },
    {
      "src": "/landing/step/play.webp",
      "x": 18.82,
      "y": 13.078,
      "w": 64.115,
      "h": 75.758,
      "id": "play"
    },
    {
      "src": "/landing/step/runner.webp",
      "x": 13.397,
      "y": 4.386,
      "w": 70.415,
      "h": 94.179,
      "id": "runner"
    }
  ],
  "voice": [
    {
      "src": "/landing/step/head.webp",
      "x": 17.065,
      "y": 4.944,
      "w": 74.322,
      "h": 91.388,
      "id": "head"
    },
    {
      "src": "/landing/step/wave.webp",
      "x": 13.716,
      "y": 16.507,
      "w": 75.598,
      "h": 75.997,
      "bars": [
        {
          "x": 22.257,
          "y": 47.639,
          "w": 2.321,
          "h": 4.932
        },
        {
          "x": 28.797,
          "y": 45.226,
          "w": 2.215,
          "h": 9.549
        },
        {
          "x": 34.916,
          "y": 41.763,
          "w": 2.11,
          "h": 16.369
        },
        {
          "x": 41.034,
          "y": 37.461,
          "w": 2.215,
          "h": 25.079
        },
        {
          "x": 47.257,
          "y": 31.584,
          "w": 2.215,
          "h": 34.732
        },
        {
          "x": 53.586,
          "y": 24.449,
          "w": 2.215,
          "h": 49.423
        },
        {
          "x": 59.705,
          "y": 31.48,
          "w": 2.215,
          "h": 34.837
        },
        {
          "x": 65.928,
          "y": 37.461,
          "w": 2.215,
          "h": 25.079
        },
        {
          "x": 72.152,
          "y": 41.763,
          "w": 2.321,
          "h": 16.369
        },
        {
          "x": 78.586,
          "y": 45.226,
          "w": 2.11,
          "h": 9.969
        },
        {
          "x": 84.705,
          "y": 47.639,
          "w": 2.215,
          "h": 4.932
        }
      ],
      "id": "wave"
    },
    {
      "src": "/landing/step/column.webp",
      "x": 12.201,
      "y": 13.477,
      "w": 76.156,
      "h": 79.027,
      "id": "column"
    }
  ],
  "rule": [
    {
      "src": "/landing/step/bar.webp",
      "x": 19.219,
      "y": 47.767,
      "w": 61.563,
      "h": 5.821,
      "id": "bar"
    }
  ]
}
