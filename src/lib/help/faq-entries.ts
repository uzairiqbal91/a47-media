/**
 * `/dashboard/help` content — the FAQ page's data, sourced from the same renderers the Help
 * Assistant's prompt uses.
 *
 * R10: the two help surfaces cannot disagree about a price or a model, because they are not two
 * copies of the same facts — they are one object read twice. Before this, the page hardcoded the
 * five credit packages, the per-format costs, and a video spec that described a model users can
 * no longer select.
 *
 * The page is reachable from the workspace sidebar as well as the dashboard nav, so it must read
 * correctly for someone with no dashboard nav in front of them. It is not staff-gated: keep it
 * self-serve in tier.
 */
import {
  renderPricingTiers,
  renderVideoModels,
  renderVideoCosts,
  renderImageModels,
  renderImageCosts,
  renderVoiceModels,
  renderVoiceCosts,
  renderNewAccountBalance,
} from '@/lib/help/knowledge-facts'
import { MAX_BATCH_SIZE } from '@/lib/ai/ai-image-models'

export type HelpTopic = 'images' | 'videos' | 'voice' | 'library' | 'credits' | 'security'

export interface HelpTopicMeta {
  id: HelpTopic
  label: string
  description: string
}

export const HELP_TOPICS: readonly HelpTopicMeta[] = [
  { id: 'images', label: 'Images', description: 'Create, edit, and enhance images.' },
  { id: 'videos', label: 'Videos', description: 'Generate, refine, and export videos.' },
  { id: 'voice', label: 'Voice', description: 'Create voiceovers and custom audio.' },
  { id: 'library', label: 'Library', description: 'Manage and organize your creations.' },
  { id: 'credits', label: 'Plan & credits', description: 'Billing, credits, and plan management.' },
  { id: 'security', label: 'Account & security', description: 'Profile, sign-in, and data privacy.' },
]

export interface FaqEntry {
  id: string
  topic: HelpTopic
  question: string
  /** Prose. Never holds a price, a model name, or a credit cost — those go in `bullets`. */
  answer: string
  /** Rendered facts, one bullet per line, shown as a list under the answer. */
  bullets?: string[]
  popular?: boolean
}

export interface GettingStartedStep {
  step: number
  title: string
  description: string
  link: string
}

/**
 * Split a rendered fact block into display bullets. Continuation lines (an indented follow-on
 * such as a worked example) fold into the bullet above them rather than becoming their own.
 */
/** Exported so tests can pin an entry's bullets to the exact renderer output rather than
 *  re-deriving the split and drifting from it. */
export function bulletsFrom(block: string): string[] {
  const bullets: string[] = []
  for (const line of block.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    if (trimmed.startsWith('- ')) {
      bullets.push(trimmed.slice(2))
    } else if (bullets.length > 0) {
      bullets[bullets.length - 1] += ` ${trimmed}`
    } else {
      bullets.push(trimmed)
    }
  }
  return bullets
}

/** Everything an entry says, for assertions and for grep-style checks. */
export function faqEntryText(entry: FaqEntry): string {
  return [entry.question, entry.answer, ...(entry.bullets ?? [])].join('\n')
}

export const FAQ_ENTRIES: readonly FaqEntry[] = [
  {
    id: 'generation-time',
    topic: 'videos',
    popular: true,
    question: 'Why is my generation taking longer?',
    answer:
      'Generation time depends on the selected model, requested output, and current provider capacity. Keep your prompt focused, use the options the studio supports, and check the result area for the current status before starting another request.',
  },
  {
    id: 'generate-video',
    topic: 'videos',
    question: 'How do I generate an AI video?',
    answer:
      'Go to AI Videos from the sidebar. Describe the video you want — be specific about the scene, subject, lighting, and camera angle — then pick a model and its options and click Generate. Each model has its own duration and resolution range, and the credit cost is shown before you confirm. Videos usually take a few minutes.',
    bullets: bulletsFrom(renderVideoModels()),
  },
  {
    id: 'generate-image',
    topic: 'images',
    question: 'How do I generate an AI image?',
    // The batch ceiling is per-model — see renderImageCosts. Keep the prose on the general case
    // and let the rendered cost bullet carry the per-model exceptions, so this answer cannot
    // promise a batch size the route refuses.
    answer: `Go to AI Images from the sidebar. Enter a prompt, choose a model and an image size, and generate — up to ${MAX_BATCH_SIZE} images per batch, though some models return a single image per request. Upload or select reference images to guide the style. A generated image can be reused as a reference for video generation.`,
    // Model roster only. The cost line belongs to the "How much do videos and images cost?" entry;
    // repeating it here would print the same bullet twice on one page.
    bullets: bulletsFrom(renderImageModels('studio')),
  },
  {
    id: 'credits-basics',
    topic: 'credits',
    question: 'What are credits and how do they work?',
    answer:
      'Credits are the currency for generating images, videos, and voiceovers. Your balance is in the header. The exact charge is shown on the generate screen before you confirm, and when you run low you can top up from Settings → Billing.',
    bullets: [renderNewAccountBalance()],
  },
  {
    id: 'generation-costs',
    topic: 'credits',
    question: 'How much do images, videos, and voiceovers cost?',
    answer:
      'Images are priced per image, video is priced per second and scales with resolution, and voice is priced by script length. The generate screen shows the exact figure before you confirm.',
    bullets: [
      ...bulletsFrom(renderImageCosts()),
      ...bulletsFrom(renderVideoCosts()),
      ...bulletsFrom(renderVoiceCosts()),
    ],
  },
  {
    id: 'generate-voice',
    topic: 'voice',
    question: 'How do I generate voice?',
    answer:
      'Go to AI Voice from the sidebar, paste or write your script, choose a voice, preview it if a sample is available, and generate. The cost updates from the script length before you confirm.',
    bullets: [...bulletsFrom(renderVoiceModels()), ...bulletsFrom(renderVoiceCosts())],
  },
  {
    id: 'buy-credits',
    topic: 'credits',
    question: 'How do I buy more credits?',
    answer:
      'Go to Settings → Billing tab and choose a credit package. Payment is via Stripe and credits are added to your balance instantly.',
    bullets: bulletsFrom(renderPricingTiers()),
  },
  {
    id: 'generation-failure',
    topic: 'credits',
    popular: true,
    question: 'What happens if my generation fails?',
    answer:
      "If a generation fails, your credits are refunded automatically. You'll see the refund in your transaction history under Settings → Billing. Try again with the same or a modified prompt.",
  },
  {
    id: 'video-options',
    topic: 'videos',
    question: 'What video options are available?',
    answer:
      'Options vary by model — aspect ratio, duration, resolution, and how many clips you can generate at once are all set per model, and the form shows what the selected model supports. The current roster and its duration and resolution ranges:',
    bullets: bulletsFrom(renderVideoModels()),
  },
  {
    id: 'image-video-reference',
    topic: 'images',
    question: 'Can I use AI images as reference for video generation?',
    answer:
      'Yes. In AI Images, open a completed image and select "Use as Reference" to set it as the reference for your next generation. Reference images can also be attached directly in AI Videos to guide the visual style.',
  },
  {
    id: 'library-history',
    topic: 'library',
    question: 'Where can I find past generations?',
    answer:
      'Open Library from the sidebar to review your generated images, videos, and voiceovers in one place. Use the media tabs to switch type, then open or download an item.',
  },
  {
    id: 'video-prompt-tips',
    topic: 'videos',
    question: 'Tips for creating great AI videos',
    answer:
      'Be specific in your prompt — describe the scene, subject, lighting, camera angle, and mood, in short clear sentences. Generate a few variations and compare. Creating reference visuals in AI Images first, then using them to guide video generation, gives you far more control over the look.',
  },
  {
    id: 'security-and-privacy',
    topic: 'security',
    question: 'Is my data secure?',
    answer:
      'Yes. All data is stored with Row Level Security (RLS) so you can only access your own content. Authentication runs through Supabase Auth. We never share your content or data with third parties.',
  },
  {
    id: 'credits-and-refunds',
    topic: 'credits',
    popular: true,
    question: 'How credits and refunds work',
    answer:
      'Your balance updates when a generation starts. If a generation fails, the app records the outcome and handles any available refund through the existing billing flow. Review transactions in Settings → Billing for the current record.',
  },
  {
    id: 'download-or-reuse',
    topic: 'library',
    popular: true,
    question: 'Download or reuse a creation',
    answer:
      'Open a completed creation in Library to download the original media, reuse its prompt, or continue in the relevant studio. The available actions reflect the media type and its real generation details.',
  },
]

export const GETTING_STARTED_STEPS: readonly GettingStartedStep[] = [
  {
    step: 1,
    title: 'Create AI Images',
    description:
      'Go to AI Images to generate reference visuals or standalone images. Choose a model, refine your prompt, and attach reference images to guide the style.',
    link: '/dashboard/ai-images',
  },
  {
    step: 2,
    title: 'Generate Your First AI Video',
    description:
      'Go to AI Videos from the sidebar. Write a descriptive prompt — scene, subject, lighting, camera angle — then pick a model and its options and click Generate.',
    link: '/dashboard/ai-videos',
  },
  {
    step: 3,
    title: 'Create a Voiceover',
    description:
      'Go to AI Voice, enter your script, choose and preview a voice, then generate your audio.',
    link: '/dashboard/ai-voice',
  },
  {
    step: 4,
    title: 'Review Your Library',
    description:
      'Open Library to find your generated images, videos, and voiceovers together.',
    link: '/dashboard/library',
  },
  {
    step: 5,
    title: 'Manage Your Credits',
    description: 'Your credit balance is shown in the header. Track usage in Settings → Billing and top up when you need to. Current package details are shown there before checkout.',
    link: '/dashboard/settings',
  },
]
