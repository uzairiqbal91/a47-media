// Copy for /pricing (ENG-1301). Source: Andre's pricing brief (12 Oct, ~/A47/04_Design/
// Pricing-Page_Content-Brief_v1_2026-10-12.md), word for word, laid out as Fish's S2 "Night studio"
// from the pricing canvas (16 Oct). Labels Fish added on the canvas are marked "Fish". Prices must
// match the About page (about-content.ts) word for word. No em dashes anywhere (SOP).

export const META = {
  title: 'A47 Media Pricing | AI Studio Plans and Content Team',
  description:
    "A47 Studio is free to start, with plans from $19 a month. Mission Control, A47 Media's done-for-you content team, is priced for your volume.",
}

export const H1 = 'A47 Media Pricing'
export const SUBLINE =
  "There are two ways to get your content made: A47 Media's content team can do it for you, or you can make it yourself in A47 Studio."

// Fish (16 Oct, canvas edit): the two jump links became a switch, Creator Suite first.
export const SIDES = [
  { key: 'studio', label: 'Creator Suite', target: 'studio' },
  { key: 'mc', label: 'Business', target: 'mission-control' },
] as const
export type Side = (typeof SIDES)[number]['key']

export const MISSION_CONTROL = {
  h2: 'Mission Control: your content team, done for you',
  who: 'B2B companies whose marketing team is one person.',
  priceLine: 'Pricing depends on how much content you need. Talk to us for a quote.',
  get: [
    'Daily LinkedIn posts and Instagram carousels, made for you (video reels coming soon)',
    "Stories picked every morning from your industry's news",
    'Every story traced to a published source before you see it',
    'Your voice and brand learned in one onboarding interview',
    'Your feedback turned into house rules that every new post follows',
    'An A47 editor looking after your account',
  ],
  start: [
    'Tell A47 Media about your company and the channels you post on.',
    'In one onboarding interview, your editor learns your voice, audience and off-limits topics, then sets up your accounts.',
    'Your first week of posts is free.',
    'Billing starts after that week: a 3-month pilot, then month to month.',
  ],
  cta: { label: 'Get your first week, done for you', href: '/contact' },
}

export const STUDIO = {
  h2: 'A47 Studio: make it yourself',
  intro: 'Every plan includes every model and feature, and higher plans include more usage each week.',
  footnote:
    'Short video = an 8-second MiniMax clip. Premium video = a 5-second Seedance 2.5 clip at 720p. Examples are either/or; mix them however you like.',
}

export type Weekly = { images: number; short: number; premium: number }
export type Plan = { name: string; price: number; bestFor: string; weekly: Weekly | null; highlight?: string }

// Weekly examples divide each plan's weekly limit by Andre's per-piece prices (12 Oct): about $0.27
// an image, $0.90 a short video, $2.86 a premium video. If those change, update these numbers.
export const PLANS: Plan[] = [
  { name: 'Free', price: 0, bestFor: 'Trying A47 Studio', weekly: null },
  { name: 'Creator', price: 19, bestFor: 'Solo creators', weekly: { images: 13, short: 4, premium: 1 } },
  { name: 'Editor', price: 49, bestFor: 'Weekly content for a brand', weekly: { images: 37, short: 11, premium: 3 } },
  { name: 'Producer', price: 99, bestFor: 'Daily content or small teams', weekly: { images: 79, short: 23, premium: 7 }, highlight: 'Best for daily content' },
  { name: 'Publisher', price: 300, bestFor: 'Agencies and high volume', weekly: { images: 255, short: 76, premium: 24 } },
]
export const FREE_LINE = 'Try every model and feature for free'
// The Free plan needs a confirmed email address (Andre's decisions table, 12 Oct).
export const FREE_NOTE = 'Needs a confirmed email address.'
export const PICKED_BY_DEFAULT = 3 // Producer

export function planButton(plan: Plan) {
  return { label: plan.price === 0 ? 'Start free' : `Choose ${plan.name}`, href: '/auth/sign-up' }
}
export function priceLabel(plan: Plan) {
  return `$${plan.price}`
}

// "Every plan includes", split into the two model groups with the makers' official logos (Fish,
// 16 Oct: logos from the official sites, ~/A47/05_Brand/model-logos/README.md has every source).
export type Model = { name: string; logo: string; maker: string; shape?: 'wide' | 'square' | 'tall' }
export const MODEL_GROUPS: { label: string; models: Model[] }[] = [
  {
    label: 'AI video',
    models: [
      { name: 'Seedance', logo: '/pricing/logos/bytedance-seed.png', maker: 'ByteDance Seed' },
      { name: 'Kling', logo: '/pricing/logos/kling.svg', maker: 'Kling' },
      { name: 'MiniMax', logo: '/pricing/logos/minimax.png', maker: 'MiniMax', shape: 'tall' },
    ],
  },
  {
    label: 'AI images',
    models: [
      { name: 'Nano Banana Pro', logo: '/pricing/logos/nano-banana.svg', maker: 'Google DeepMind Nano Banana', shape: 'square' },
      { name: 'Seedream 5.0 Pro', logo: '/pricing/logos/bytedance-seed.png', maker: 'ByteDance Seed' },
      { name: 'GPT Image 2.5', logo: '/pricing/logos/openai.svg', maker: 'OpenAI' },
    ],
  },
]
export const ALSO_INCLUDED = ['Voiceovers in sixteen voices', 'Scene sound', 'Twelve camera moves']
// The brief's sentence, kept for the JSON-LD and anyone reading the HTML without styles.
export const EVERY_PLAN_INCLUDES =
  'AI video (Seedance, Kling, MiniMax), AI images (Nano Banana Pro, Seedream 5.0 Pro, GPT Image 2.5), voiceovers in sixteen voices, scene sound, and twelve camera moves.'

// "Runs on" strip under the plans (Fish, 16 Oct; label from the landing's model strip).
export const RUNS_ON = [
  { logo: '/pricing/logos/bytedance-seed.png', alt: 'ByteDance Seed', size: 'sd' },
  { logo: '/pricing/logos/kling.svg', alt: 'Kling', size: '' },
  { logo: '/pricing/logos/minimax.png', alt: 'MiniMax', size: 'mm' },
  { logo: '/pricing/logos/nano-banana.svg', alt: 'Nano Banana by Google DeepMind', size: 'sq' },
  { logo: '/pricing/logos/openai.svg', alt: 'OpenAI', size: 'oa' },
] as const

export const USAGE = [
  { title: 'Weekly refresh', body: 'Your usage resets every seven days, counted from the day your plan started. Unused usage does not carry over.' },
  { title: 'If you run out', body: 'Upgrade to a higher plan, or wait for your weekly refresh.' },
  { title: 'Monthly billing', body: 'Plans are paid monthly in USD. If you cancel, you keep your plan until the end of the month you paid for.' },
]

// The brief's six FAQs, word for word; the FAQPage schema uses the same answers.
export const FAQ = [
  {
    q: 'How much does A47 Media cost?',
    a: "A47 Studio is free to start, with paid plans at $19 (Creator), $49 (Editor), $99 (Producer) and $300 (Publisher) a month. Mission Control, A47 Media's done-for-you content team, is priced for each client's volume; companies contact A47 Media for a quote.",
  },
  {
    q: 'Is there a free plan?',
    a: "Yes. A47 Studio's Free plan lets anyone try every model and feature, with a small weekly usage amount, and needs a confirmed email address. Paid plans start at $19 a month for more weekly usage.",
  },
  {
    q: 'What is the difference between the A47 Studio plans?',
    a: 'Only the amount of weekly usage. Every A47 Studio plan includes every model and feature; higher plans can make more each week, from about 13 images on Creator to about 255 on Publisher.',
  },
  {
    q: 'What happens if I run out of usage?',
    a: 'A47 Studio usage refreshes every seven days. If a user runs out before then, they can upgrade to a higher plan or wait for the weekly refresh.',
  },
  {
    q: 'Can I cancel A47 Studio at any time?',
    a: 'Yes. A47 Studio plans are billed monthly with no annual commitment. A user who cancels keeps the plan until the end of the month they paid for.',
  },
  {
    q: 'How does Mission Control pricing work?',
    a: "Mission Control starts with an onboarding interview, account setup and a free first week of posts. It then runs as a 3-month pilot, followed by month-to-month billing, at a price set for each company's volume.",
  },
]

// Stand-in reel cut from six real A47 outputs (16 Oct) until Fish sends the A47 showreel.
export const REEL = { src: '/pricing/reel.mp4', poster: '/pricing/reel-poster.jpg' }
