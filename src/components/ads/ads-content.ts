// ENG-1811 — a47media.com/ads, the ad-testing studio's lead page. The words, the sample ads and the
// lead message live here so the page stays declarative and the message format is unit-tested.
// Every number on the page is sourced (checked 1 Nov 2026); keep the sources next to the figures.

export const LEAD_TO_EMAIL = 'andre@a47.ae'

export type SampleAd = {
  slug: string
  src: string
  poster: string
  format: string
  category: string
  brand: string
  hook: string
}

// Made-up brands. The page labels every one "Example brand" so nobody mistakes them for clients.
export const SAMPLE_ADS: SampleAd[] = [
  { slug: 'presenter', src: '/sample-reels/01-presenter-lumendew.mp4', poster: '/sample-reels/01-presenter-lumendew.jpg', format: 'Presenter testimonial', category: 'Skincare', brand: 'Lumen Dew', hook: 'I stopped buying five serums after this one.' },
  { slug: 'motion', src: '/sample-reels/02-motion-fizzwell.mp4', poster: '/sample-reels/02-motion-fizzwell.jpg', format: 'Product motion', category: 'Food & drink', brand: 'Fizzwell', hook: '3pm slump? Not today.' },
  { slug: 'versus', src: '/sample-reels/03-vs-kalm.mp4', poster: '/sample-reels/03-vs-kalm.jpg', format: 'Us vs them', category: 'Supplements', brand: 'Kalm', hook: 'Your old routine: six chalky capsules.' },
  { slug: 'problem', src: '/sample-reels/04-problem-pawse.mp4', poster: '/sample-reels/04-problem-pawse.jpg', format: 'Problem → solution', category: 'Pet', brand: 'Pawse', hook: 'Storm nights used to look like this.' },
  { slug: 'before-after', src: '/sample-reels/05-beforeafter-scrubpal.mp4', poster: '/sample-reels/05-beforeafter-scrubpal.jpg', format: 'Before / after', category: 'Home & kitchen', brand: 'ScrubPal', hook: 'Grout: gross to clean in 10 seconds.' },
  { slug: 'app', src: '/sample-reels/06-app-budgetbird.mp4', poster: '/sample-reels/06-app-budgetbird.jpg', format: 'App screen', category: 'Mobile app', brand: 'Budgetbird', hook: 'I found $312 I was wasting every month.' },
  { slug: 'unboxing', src: '/sample-reels/07-unboxing-northfold.mp4', poster: '/sample-reels/07-unboxing-northfold.jpg', format: 'Unboxing', category: 'Accessories', brand: 'Northfold', hook: 'The last wallet you’ll buy.' },
  // Copy v2 (2 Nov): the two formats the search clusters name ("meme ads" KD 0; green screen is the format
  // every UGC tool sells). Both still need making (Seedance 2.5 via the UGC template + hand edit, Fish signs);
  // until the clips exist, src is '' and the card shows the hook as text.
  { slug: 'meme', src: '', poster: '', format: 'Meme', category: 'Snacks', brand: 'Crumbo', hook: 'POV: the 3pm meeting after the 3pm snack.' },
  { slug: 'green-screen', src: '', poster: '', format: 'Green screen reaction', category: 'Skincare', brand: 'Softcell', hook: 'They said $9 moisturiser can’t do this.' },
]

export type Stat = { figure: string; line: string; source: string; href: string }

export const STATS: Stat[] = [
  {
    figure: '7–14 days',
    line: 'How long a top TikTok ad lasts before it wears out. On Meta, 3 to 6 weeks.',
    source: 'Segwise, 2026',
    href: 'https://segwise.ai/blog/meta-creative-strategy-ecommerce-2026',
  },
  {
    figure: '15–20',
    line: 'New ad versions the best-performing brands test every month.',
    source: 'Chatterbuzz',
    href: 'https://www.chatterbuzzmedia.com/blog/ugc-ads-that-convert/',
  },
  {
    figure: '70–80%',
    line: 'Share of Meta ad performance that comes from the creative, not budget or targeting.',
    source: 'AppsFlyer 2025, via Segwise',
    href: 'https://segwise.ai/blog/meta-creative-strategy-ecommerce-2026',
  },
  {
    figure: '$150–300',
    line: 'What a UGC creator typically charges for one video.',
    source: 'Influee, 2026 rates',
    href: 'https://influee.co/blog/ugc-price',
  },
]

export const STEPS = [
  {
    title: 'Send us your store or app',
    body: 'We read your products, your live ads and what your competitors are running this week, and send you the five angles we’ll make first.',
  },
  {
    title: 'Get 30 ads in 7 days',
    body: 'Six or more angles, several hooks each. Vertical for Reels and Stories, 4:5 for feed. Captions burned in, sound on.',
  },
  {
    title: 'Keep what wins',
    body: 'Run them on your normal test budget. Connect your ad account and we read the results with you: which angle won, which hook, and what to make next.',
  },
]

export const PLANS = [
  {
    name: 'Free samples',
    price: '$0',
    unit: '',
    lines: ['5 ads made for your brand', 'No call, no card', 'Yours to run, whatever you decide'],
    featured: false,
  },
  {
    name: 'Pilot',
    price: '$1,500',
    unit: 'once',
    lines: ['30 ads in 7 days', 'Six or more angles', 'A results read-out with you', 'About $50 an ad'],
    featured: true,
  },
  {
    name: 'Monthly',
    price: 'From $3,000',
    unit: 'a month',
    lines: ['60 to 100 ads a month', 'A fresh batch every week', 'Built from your winners', 'Month to month'],
    featured: false,
  },
]

export const FAQ = [
  {
    q: 'What is an AI UGC ad?',
    a: 'A short vertical ad in the style of a customer video (a person talking to camera, a demo, an unboxing) made with AI video, image and voice models instead of a creator and a phone. Ours are edited by hand, use your real product photos when you have them, and are labelled as AI where the platform asks for it.',
  },
  {
    q: 'How is this different from an AI UGC generator?',
    a: 'A generator gives you one avatar reading one script. We give you the angles and hooks to test, the edit, a read of what your competitors run, and a results read-out, every week. You never open a tool.',
  },
  {
    q: 'Are the ads made with AI?',
    a: 'Yes. We use the strongest video, image and voice models and edit every ad by hand. When you have real footage or photos, we mix them in.',
  },
  {
    q: 'Do you make meme ads?',
    a: 'Yes. Memes are one of the nine angles, and often the cheapest winner. We only use formats that are safe to run for a brand.',
  },
  {
    q: 'Who owns the ads?',
    a: 'You do, including the free samples. Run them, edit them or hand them to your agency.',
  },
  {
    q: 'Do you run our ad account?',
    a: 'No. You or your media buyer keep control of spend. We read the results with you and decide the next batch together.',
  },
  {
    q: 'Which platforms?',
    a: 'Meta first: Facebook and Instagram Reels, Stories and feed, in 9:16 and 4:5. Ask us about TikTok and YouTube Shorts.',
  },
  {
    q: 'What won’t you make?',
    a: 'No fake reviews, no medical or health claims, no real person’s face or voice without their consent. The presenters in our examples are generated. You approve every ad before it runs.',
  },
  {
    q: 'What do you need from us?',
    a: 'Your store or app link to start. Product photos and your current best ads help, but they’re optional for the samples.',
  },
  {
    q: 'How fast?',
    a: 'Samples in two working days. A pilot batch of 30 in seven days. Monthly plans get a batch every week.',
  },
]

/** FAQPage + Service structured data for /ads (copy v2 §0). */
export function adsSchema() {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'FAQPage',
        mainEntity: FAQ.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
      },
      {
        '@type': 'Service',
        name: 'AI UGC video ads',
        serviceType: 'Video ads agency',
        provider: { '@type': 'Organization', name: 'A47 Media', url: 'https://a47media.com' },
        areaServed: 'Worldwide',
        offers: PLANS.map((p) => ({ '@type': 'Offer', name: p.name, description: p.lines.join('. ') + '.' })),
      },
    ],
  }
}

export const SPEND_OPTIONS = ['Not running ads yet', 'Under $10K', '$10K–$50K', '$50K–$250K', '$250K+'] as const
export const PLATFORM_OPTIONS = ['Meta', 'TikTok', 'Both', 'Other'] as const

export type LeadInput = { email: string; store: string; spend: string; platform: string }
export type LeadField = 'email' | 'store' | 'spend' | 'platform'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** "https://www.Shop.com/path" → "shop.com"; returns '' when it doesn't look like a web address. */
export function storeDomain(raw: string): string {
  const value = raw.trim()
  if (!value) return ''
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
    const host = url.hostname.toLowerCase().replace(/^www\./, '')
    return host.includes('.') && !host.startsWith('.') && !host.endsWith('.') ? host : ''
  } catch {
    return ''
  }
}

/** The first problem with the lead, in the order the fields appear, or null when it can be sent. */
export function leadProblem(input: LeadInput): { field: LeadField; error: string } | null {
  if (!EMAIL_RE.test(input.email.trim())) return { field: 'email', error: 'Add your work email so we can send the samples.' }
  if (!storeDomain(input.store)) return { field: 'store', error: 'Add your store or app link, for example yourbrand.com.' }
  if (!(SPEND_OPTIONS as readonly string[]).includes(input.spend)) return { field: 'spend', error: 'Pick your monthly ad spend.' }
  if (!(PLATFORM_OPTIONS as readonly string[]).includes(input.platform)) return { field: 'platform', error: 'Pick where you advertise most.' }
  return null
}

/**
 * The contact form's fields for one lead (the page reuses /contact's server action, which emails the
 * team). "about" becomes the email subject; "message" is the body the team reads.
 */
export function leadContactFields(input: LeadInput): { email: string; about: string; message: string } {
  const domain = storeDomain(input.store)
  return {
    email: input.email.trim(),
    about: `Free sample ads: ${domain}`,
    message: [
      'New request from a47media.com/ads: 5 free sample ads.',
      '',
      `Store or app: ${input.store.trim()}`,
      `Monthly ad spend: ${input.spend}`,
      `Main platform: ${input.platform}`,
      '',
      'Reply to this email to answer them.',
    ].join('\n'),
  }
}
