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
  renderContentCosts,
  renderVideoModels,
  renderVideoCosts,
  renderImageModels,
  renderImageCosts,
  renderAvatarCosts,
  renderNewAccountBalance,
} from '@/lib/help/knowledge-facts'
import { MAX_BATCH_SIZE } from '@/lib/ai/ai-image-models'
import { PRICING_TIERS } from '@/lib/credits/constants'

export interface FaqEntry {
  question: string
  /** Prose. Never holds a price, a model name, or a credit cost — those go in `bullets`. */
  answer: string
  /** Rendered facts, one bullet per line, shown as a list under the answer. */
  bullets?: string[]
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
    question: 'How do I generate an AI video?',
    answer:
      'Go to AI Videos from the sidebar. Describe the video you want — be specific about the scene, subject, lighting, and camera angle — then pick a model and its options and click Generate. Each model has its own duration and resolution range, and the credit cost is shown before you confirm. Videos usually take a few minutes.',
    bullets: bulletsFrom(renderVideoModels()),
  },
  {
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
    question: 'What are credits and how do they work?',
    answer:
      'Credits are the currency for every generation on the platform — videos, images, avatars, stories, reels, and content workflow outputs. Your balance is in the header. The exact charge is shown on the generate screen before you confirm, and when you run low you can top up from Settings → Billing.',
    bullets: [renderNewAccountBalance()],
  },
  {
    question: 'How much do videos and images cost?',
    answer:
      'Video is priced per second and scales with resolution; images are priced per image. Where a cost depends on what you supply, the generate screen shows the exact figure before you confirm.',
    bullets: [...bulletsFrom(renderVideoCosts()), ...bulletsFrom(renderImageCosts())],
  },
  {
    question: 'What do AI Avatar videos cost?',
    answer:
      "Avatar videos are priced per second of audio, because the script's spoken length is what sets the video length — so there is no flat per-video price. The exact charge appears before you confirm.",
    bullets: bulletsFrom(renderAvatarCosts()),
  },
  {
    question: 'What do content workflow outputs cost?',
    answer:
      'Content produced through the editorial workflow is priced per output format. Refining an output costs the same as producing it.',
    bullets: bulletsFrom(renderContentCosts()),
  },
  {
    question: 'How do I buy more credits?',
    answer:
      'Go to Settings → Billing tab and choose a credit package. Payment is via Stripe and credits are added to your balance instantly.',
    bullets: bulletsFrom(renderPricingTiers()),
  },
  {
    question: 'What happens if my generation fails?',
    answer:
      "If a generation fails, your credits are refunded automatically. You'll see the refund in your transaction history under Settings → Billing. Try again with the same or a modified prompt.",
  },
  {
    question: 'What video options are available?',
    answer:
      'Options vary by model — aspect ratio, duration, resolution, and how many clips you can generate at once are all set per model, and the form shows what the selected model supports. The current roster and its duration and resolution ranges:',
    bullets: bulletsFrom(renderVideoModels()),
  },
  {
    question: 'Can I use AI images as reference for video generation?',
    answer:
      'Yes. In AI Images, open a completed image and select "Use as Reference" to set it as the reference for your next generation. Reference images can also be attached directly in AI Videos to guide the visual style.',
  },
  {
    question: 'How do I create an AI avatar video?',
    answer:
      'Go to AI Avatars from the sidebar. Choose an avatar source — a stock preset, a generated portrait, or your own uploaded photo (uploads need a consent attestation) — write the script, pick a voice, and generate. The result is a vertical talking-avatar video; uploaded photos are cropped automatically.',
  },
  {
    question: 'What is Story Studio?',
    answer:
      'Story Studio turns an idea into a multi-scene short video: idea → beats → scenes → references → shots → a stitched episode. Pick a genre, visual style, aspect ratio, and language up front; the studio generates keyframes and renders each shot, then hands you an assembly prompt you can run locally with ffmpeg. Work in either the step-by-step Wizard or the node Canvas.',
  },
  {
    question: 'What are Reels?',
    answer:
      'Reels turns a script or URL into a finished vertical short — a UGC-style presenter ad, a faceless voiceover reel, or a paper-collage news explainer. The reel is assembled locally via an ffmpeg handover; no server render is needed.',
  },
  {
    question: 'What is the House Lens?',
    answer:
      'The House Lens is your brand voice profile — Brand Voice & Personality, Target Audience, Topics Covered, Tone & Style, Editorial Perspective, and Content Goals. Build one by answering questions or by uploading sample articles. Archiving a lens is a soft delete: it disappears from selection but existing content is preserved, and archiving is blocked while the lens is a default or still in use.',
  },
  {
    question: 'Tips for creating great AI videos',
    answer:
      'Be specific in your prompt — describe the scene, subject, lighting, camera angle, and mood, in short clear sentences. Generate a few variations and compare. Creating reference visuals in AI Images first, then using them to guide video generation, gives you far more control over the look.',
  },
  {
    question: 'Is my data secure?',
    answer:
      'Yes. All data is stored with Row Level Security (RLS) so you can only access your own content. Authentication runs through Supabase Auth. We never share your content or data with third parties.',
  },
]

export const GETTING_STARTED_STEPS: readonly GettingStartedStep[] = [
  {
    step: 1,
    title: 'Generate Your First AI Video',
    description:
      'Go to AI Videos from the sidebar. Write a descriptive prompt — scene, subject, lighting, camera angle — then pick a model and its options and click Generate.',
    link: '/dashboard/ai-videos',
  },
  {
    step: 2,
    title: 'Create AI Images',
    description:
      'Go to AI Images to generate reference visuals or standalone images. Choose a model, refine with negative prompts, and attach reference images to guide the style.',
    link: '/dashboard/ai-images',
  },
  {
    step: 3,
    title: 'Make an AI Avatar',
    description:
      'Go to AI Avatars to turn a script into a vertical talking-avatar video. Choose a stock preset, a generated portrait, or upload your own photo, then pick a voice and generate.',
    link: '/dashboard/ai-avatars',
  },
  {
    step: 4,
    title: 'Build a Story in Story Studio',
    description:
      'Go to Story Studio to develop an idea into a multi-scene short — beats, scenes, references, shots, and a stitched episode. Pick a genre, visual style, and aspect ratio, then generate.',
    link: '/dashboard/story-studio',
  },
  {
    step: 5,
    title: 'Produce a Reel',
    description:
      'Go to Reels to turn a script or URL into a finished vertical short — a presenter ad, a faceless voiceover reel, or a paper-collage explainer, assembled locally with ffmpeg.',
    link: '/dashboard/reels',
  },
  {
    step: 6,
    title: 'Manage Your Credits',
    description: `Your credit balance is shown in the header. Track usage in Settings → Billing and top up when you need to — packages start at $${PRICING_TIERS[0].price} for ${PRICING_TIERS[0].credits} credits.`,
    link: '/dashboard/settings',
  },
]
