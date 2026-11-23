// Copy for /pricing (ENG-1301). Source: Andre's pricing brief (12 Oct, ~/A47/04_Design/
// Pricing-Page_Content-Brief_v1_2026-10-12.md), word for word, laid out as Fish's S2 "Night studio"
// from the pricing canvas (16 Oct). Labels Fish added on the canvas are marked "Fish". Prices must
// match the About page (about-content.ts) word for word. No em dashes anywhere (SOP).
import { YEARLY_MONTHS_PAID } from '@/lib/billing/plans'

export const META = {
  title: 'A47 Media Pricing | AI Studio Plans and Content Team',
  description:
    "A47 Creator Suite is free to start, with plans from $49 a month. Mission Control, A47 Media's done-for-you content team, is priced for your volume.",
}

export const H1 = 'A47 Media Pricing'
export const SUBLINE =
  "There are two ways to get your content made: A47 Media's content team can do it for you, or you can make it yourself in A47 Creator Suite."

// Fish (16 Oct, canvas edit): the two jump links became a switch. Fish, 19 Oct: Individual Plan / Business Plan.
export const SIDES = [
  { key: 'studio', label: 'Individual Plan', target: 'studio' },
  { key: 'mc', label: 'Business Plan', target: 'mission-control' },
] as const
export type Side = (typeof SIDES)[number]['key']

export const MISSION_CONTROL = {
  // Fish, 19 Oct: the section title, centred at h3 size.
  h2: "Get content that's done for you",
  // Fish, 19 Oct (sketch): the band reads MISSION CONTROL in big capitals, centred.
  kick: 'Business Plan',
  title: 'Mission Control',
  who: 'B2B companies whose marketing team is one person.',
  // Fish, 19 Oct: replaces the brief's "Pricing depends on how much content you need. Talk to us for a quote."
  priceLine: 'Pricing varies according to your project needs. Schedule a free consultation today to see how it works for you.',
  get: [
    'Daily LinkedIn posts and Instagram carousels, made for you (video reels coming soon)',
    "Stories picked every morning from your industry's news",
    'Every story traced to a published source before you see it',
    'Your voice and brand learned in one onboarding interview',
    'Your feedback turned into house rules that every new post follows',
    'An A47 editor looking after your account',
  ],
  // Fish, 19 Oct: steps 1 and 2 in Fish's words; step 4 rewritten to read like a conversation. The
  // heading follows Fish's sketch.
  startHeading: 'How it works',
  start: [
    'Help us understand your company and the social channels you post on.',
    'Conduct an in-depth one-on-one interview where we learn your voice, audience and off-limits topics to set up your accounts.',
    'Your first week of posts is free.',
    // \u2011 is a non-breaking hyphen, so a phone never splits "3-month".
    "After your free week, we start a 3\u2011month pilot together. After that, it's simply month to month.",
  ],
  // Fish, 19 Oct: "Start your free week" with "View demo" beside it.
  cta: { label: 'Start your free week', href: '/contact' },
  demo: { label: 'View demo', href: '/mission-control/demo' },
}

// Fish, 19 Oct: just a title (centred, h3 size); the intro line and the video footnote are gone from the page.
// `intro` stays for the JSON-LD description only.
export const STUDIO = {
  h2: 'Get creative with our creator suite',
  intro: 'Every plan includes every model and feature, and higher plans include more usage each week.',
}

export type Weekly = { images: number; short: number; premium: number }
export type Plan = { name: string; price: number; bestFor: string; weekly: Weekly | null; highlight?: string }

// Weekly examples divide each plan's weekly limit by Andre's per-piece prices (12 Oct): about $0.27
// an image, $0.90 a short video, $2.86 a premium video. If those change, update these numbers.
export const PLANS: Plan[] = [
  { name: 'Free', price: 0, bestFor: 'Trying A47 Creator Suite', weekly: null },
  { name: 'Editor', price: 49, bestFor: 'Weekly content for a brand', weekly: { images: 37, short: 11, premium: 3 } },
  { name: 'Producer', price: 99, bestFor: 'Daily content or small teams', weekly: { images: 79, short: 23, premium: 7 }, highlight: 'Best for daily content' },
  { name: 'Publisher', price: 300, bestFor: 'Agencies and high volume', weekly: { images: 255, short: 76, premium: 24 } },
]
// Fish, 19 Oct: every card opens its list with "All models", like Pika and OpenArt. It replaces the
// "Every plan includes" block (model logos + voice / sound / camera chips).
export const ALL_MODELS = 'All models'
// The Free plan's weekly amount (Fish, 19 Oct): about $1 a week at Andre's per-piece prices, the same
// "free usage every week" onboarding shows. The confirmed-email note is gone from the card (Fish).
export const FREE_WEEKLY = { images: 4, short: 1 }

export function planButton(plan: Plan) {
  // Fish, 19 Oct: "Get Started" on every paid plan, "Start For Free" on Free.
  if (plan.price === 0) return { label: 'Start For Free', href: '/auth/sign-up' }
  // ENG-2251: the plan picked here is still picked after sign-up, on Plan & usage.
  const next = `/dashboard/settings?tab=billing&plan=${plan.name.toLowerCase()}`
  return { label: 'Get Started', href: `/auth/sign-up?next=${encodeURIComponent(next)}` }
}
export function priceLabel(plan: Plan) {
  return `$${plan.price}`
}

/** ENG-2257: the yearly price in dollars, from the same months-paid as checkout (plans.ts). */
export function yearlyPrice(plan: Plan): number | null {
  return plan.price > 0 ? plan.price * YEARLY_MONTHS_PAID : null
}

/** ENG-2257: "or $490 a year (2 months free)" under a paid plan's monthly price. */
export function yearlyLabel(plan: Plan): string | null {
  const yearly = yearlyPrice(plan)
  if (yearly === null) return null
  return `or $${yearly.toLocaleString('en-US')} a year (${12 - YEARLY_MONTHS_PAID} months free)`
}

// The brief's sentence, kept for the JSON-LD and anyone reading the HTML without styles.
export const EVERY_PLAN_INCLUDES =
  'AI video (Seedance, Kling, MiniMax), AI images (Nano Banana Pro, Seedream 5.0 Pro, GPT Image 2.5), voiceovers in sixteen voices, scene sound, and twelve camera moves.'

// "Runs on" strip under the plans (Fish, 16 Oct; label from the landing's model strip).
export const RUNS_ON = [
  { logo: '/pricing/logos/bytedance-seed.png', alt: 'ByteDance Seed', size: 'sd' },
  { logo: '/pricing/logos/kling.svg', alt: 'Kling', size: '' },
  { logo: '/pricing/logos/minimax.png', alt: 'MiniMax', size: 'mm' },
  // Fish, 19 Oct: Google's G (Fish's file) with "Nano Banana" set beside it, no version number.
  { logo: '/pricing/logos/google-g.png', alt: 'Google', size: 'gg', label: 'Nano Banana' },
  { logo: '/pricing/logos/openai.svg', alt: 'OpenAI', size: 'oa' },
] as { logo: string; alt: string; size: string; label?: string }[]

export const USAGE = [
  { title: 'Weekly refresh', body: 'Your usage resets every seven days, counted from the day your plan started. Unused usage does not carry over.' },
  { title: 'If you run out', body: 'Upgrade to a higher plan, or wait for your weekly refresh.' },
  { title: 'Monthly or yearly', body: 'Pay monthly, or yearly and get 2 months free. Prices are in USD. If you cancel, you keep your plan until the end of the period you paid for.' },
]

// Fish, 19 Oct: the FAQs speak to the reader ("you"). The page calls the self-serve product A47 Creator Suite
// everywhere (Fish, 19 Oct), not A47 Studio.
// "How much does A47 Media cost?" is removed. The FAQPage schema uses the same answers.
export const FAQ = [
  {
    q: 'Is there a free plan for A47 Creator Suite?',
    a: "Yes. A47 Creator Suite's Free plan lets you try every model and feature, with a small weekly usage amount. Paid plans start at $49 a month if you run out of weekly usage.",
  },
  {
    q: 'What is the difference between the A47 Creator Suite plans?',
    a: 'Only how much you can make each week. Every plan includes every model and feature; higher plans let you make more, from about 37 images a week on Editor to about 255 on Publisher.',
  },
  {
    q: 'What happens if I run out of usage?',
    a: 'Your usage refreshes every seven days. If you run out before then, you can upgrade to a higher plan or wait for your weekly refresh.',
  },
  {
    q: 'Can I cancel A47 Creator Suite at any time?',
    a: 'Yes. Pay monthly, or yearly with 2 months free. If you cancel, you keep your plan until the end of the month or year you paid for.',
  },
  {
    q: 'How does Mission Control pricing work?',
    a: "We start with an onboarding interview, set up your accounts and make your first week of posts for free. Then you get a 3-month pilot, followed by month-to-month billing, at a price set for how much content you need.",
  },
]

// Stand-in reel cut from six real A47 outputs (16 Oct) until Fish sends the A47 showreel.
export const REEL = { src: '/pricing/reel.mp4', poster: '/pricing/reel-poster.jpg' }
