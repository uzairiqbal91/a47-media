/**
 * `/dashboard/help` content — the FAQ page's data, sourced from the same renderers the Help
 * Assistant's prompt uses.
 *
 * R10: the two help surfaces cannot disagree about a price or a model, because they are not two
 * copies of the same facts — they are one object read twice. Before this, the page hardcoded the
 * five credit packages (now extra-usage packs), the per-format costs, and a video spec that described a model users can
 * no longer select.
 *
 * The page is reachable from the workspace sidebar as well as the dashboard nav, so it must read
 * correctly for someone with no dashboard nav in front of them. It is not staff-gated: keep it
 * self-serve in tier.
 */
import {
  renderPlanPrices,
  renderVideoModels,
  renderVideoCapabilities,
  renderVideoCosts,
  renderImageModels,
  renderImageCapabilities,
  renderImageCosts,
  renderImageAutoMode,
  renderVoiceModels,
  renderVoiceCosts,
  renderAudioSceneCapabilities,
  renderAudioSceneCosts,
  renderMusicCosts,
  renderNewAccountBalance,
  renderUsagePlans,
} from '@/lib/help/knowledge-facts'

export type HelpTopic = 'images' | 'videos' | 'voice' | 'library' | 'credits' | 'security'

export interface HelpTopicMeta {
  id: HelpTopic
  label: string
  description: string
}

export const HELP_TOPICS: readonly HelpTopicMeta[] = [
  { id: 'images', label: 'Images', description: 'Create, edit, and enhance images.' },
  { id: 'videos', label: 'Videos', description: 'Generate, refine, and export videos.' },
  { id: 'voice', label: 'Audio', description: 'Create music, sound scenes, and voiceovers.' },
  { id: 'library', label: 'Library', description: 'Manage and organize your creations.' },
  { id: 'credits', label: 'Plan & usage', description: 'Weekly usage, extra usage, and billing.' },
  { id: 'security', label: 'Account & security', description: 'Profile, sign-in, and data privacy.' },
]

export interface FaqEntry {
  id: string
  topic: HelpTopic
  question: string
  summary: string
  /** Prose. Never holds a price, a model name, or a usage amount — those go in `bullets`. */
  answer: string
  /** Rendered facts, one bullet per line, shown as a list under the answer. */
  bullets?: string[]
  action?: {
    label: string
    href: string
  }
  guide?: {
    label: string
    href: string
  }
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
  return [entry.question, entry.summary, entry.answer, ...(entry.bullets ?? []), entry.guide?.label].filter(Boolean).join('\n')
}

export const FAQ_ENTRIES: readonly FaqEntry[] = [
  {
    id: 'generation-time',
    topic: 'videos',
    popular: true,
    question: 'Why is my generation taking longer?',
    summary: 'What affects wait times and what to do while a creation is processing.',
    answer:
      'Generation time depends on the media type, model, duration, resolution, and current provider capacity. Keep the page open while the creation is processing; its status updates in the results area. Avoid submitting the same request again, because each request uses usage. If a creation fails, the app records the result and applies any available refund automatically.',
    action: { label: 'View video creations', href: '/dashboard/ai-videos' },
  },
  {
    id: 'generate-video',
    topic: 'videos',
    question: 'How do I generate an AI video?',
    summary: 'Create a video from a prompt or reference image, then review the result.',
    answer:
      'Open Create, select Video, and describe the scene, subject, movement, lighting, and camera direction you want. Add a reference image when you need visual consistency, then choose the available duration and resolution options. Review the price shown in the form before generating. Your result stays in the studio while it processes and appears in Library when complete.',
    bullets: bulletsFrom(renderVideoModels()),
    action: { label: 'Create a video', href: '/dashboard/ai-videos' },
  },
  {
    id: 'generate-image',
    topic: 'images',
    question: 'How do I generate an AI image?',
    summary: 'Turn a prompt and optional references into one or more images.',
    answer: `Open Create and select Image. Use Prompt → Configure → review the compact preview → Generate. ${renderImageAutoMode()}`,
    // Model roster only. The cost line belongs to the "How much do videos and images cost?" entry;
    // repeating it here would print the same bullet twice on one page.
    bullets: bulletsFrom(renderImageModels('studio')),
    action: { label: 'Create images', href: '/dashboard/ai-images' },
  },
  {
    id: 'image-model-options',
    topic: 'images',
    question: 'Which image model should I choose?',
    summary: 'Compare reference images, output shape, quality, and batch limits before generating.',
    answer:
      `${renderImageAutoMode()} In Manual, choose the model whose reference-image limit and output controls match what you are trying to make. Reference images are optional for all current image models, and the controls below update whenever the selected model changes.`,
    bullets: bulletsFrom(renderImageCapabilities()),
    action: { label: 'Compare image models', href: '/dashboard/ai-images' },
  },
  {
    id: 'credits-basics',
    topic: 'credits',
    question: 'How does usage work?',
    summary: 'Understand your weekly usage, extra usage, and when usage comes back.',
    answer:
      'Generating images, videos, and audio uses usage, counted in dollars. Each week you get your plan\'s usage; after it runs out, extra usage is used. The usage you have left appears in the navigation, and the creation form shows the exact price before you submit. An eligible failed generation records its refund in usage activity. Review activity or add extra usage from Settings → Billing.',
    bullets: [renderNewAccountBalance(), ...bulletsFrom(renderUsagePlans())],
    action: { label: 'Manage usage', href: '/dashboard/settings?tab=credits' },
  },
  {
    id: 'generation-costs',
    topic: 'credits',
    question: 'How much do images, videos, and audio cost?',
    summary: 'Compare current generation costs before starting a request.',
    answer:
      'Images are priced per image, video is priced per second and scales with resolution, Voiceover is priced by characters, Sound Scene is priced by requested duration, and Music is priced by track length when available. The generate screen shows the exact figure before you confirm.',
    bullets: [
      ...bulletsFrom(renderImageCosts()),
      ...bulletsFrom(renderVideoCosts()),
      ...bulletsFrom(renderVoiceCosts()),
      ...bulletsFrom(renderAudioSceneCosts()),
      ...bulletsFrom(renderMusicCosts()),
    ],
    action: { label: 'View usage options', href: '/dashboard/settings?tab=credits' },
  },
  {
    id: 'generate-voice',
    topic: 'voice',
    question: 'How do I generate audio?',
    summary: 'Use Audio Studio to create music, a mixed Sound Scene, or a narrated Voiceover.',
    answer:
      'Open Create and select Audio. Audio Studio contains Sound Scene and Voiceover, with Sound Scene selected by default when the feature is enabled. Music is also available for enabled accounts. Sound Scene turns a direct brief into one mixed audio track with speech, ambience, and sound effects; you can add compatible audio references and choose the requested duration. When Image is available, you can use one image instead of audio references to guide the scene. Switch to Voiceover to paste or write a script and choose a voice; Voiceover keeps character billing. The form shows the price before you submit. When processing completes, play or download the MP3 from Audio Studio or Library. If a request is still being checked, keep the saved request and do not submit it again.',
    bullets: [
      ...bulletsFrom(renderAudioSceneCapabilities()),
      ...bulletsFrom(renderAudioSceneCosts()),
      ...bulletsFrom(renderMusicCosts()),
      ...bulletsFrom(renderVoiceModels()),
      ...bulletsFrom(renderVoiceCosts()),
    ],
    action: { label: 'Create audio', href: '/dashboard/ai-audio' },
    guide: { label: 'Seed Audio tips from ByteDance', href: 'https://seed.bytedance.com/en/blog/from-speech-to-audio-creation-introducing-the-seed-audio-1-0-audio-creation-model' },
  },
  {
    id: 'generate-music',
    topic: 'voice',
    question: 'How do I create music?',
    summary: 'Make a song or instrumental track in Audio Studio when Music is available.',
    answer:
      'Open Create → Audio and choose Music. Select Song or Background music, then choose a 30-second clip or a longer track. Describe the genre, mood, instruments, and musical direction. For a song, let Lyria write the lyrics or provide your own; a short clip may not fit every line. Background music is instrumental. Review the price before generating, then play or download the finished MP3 from Audio Studio or Library. If a request is still being checked, keep the saved request and do not submit it again. Music is currently available only to enabled accounts.',
    bullets: bulletsFrom(renderMusicCosts()),
    action: { label: 'Open Music', href: '/dashboard/ai-audio?mode=music' },
    guide: { label: 'Google’s Lyria prompt guide', href: 'https://ai.google.dev/gemini-api/docs/lyria-prompt-guide' },
  },
  {
    id: 'buy-credits',
    topic: 'credits',
    question: 'How do I buy more usage?',
    summary: 'Choose a plan, or add extra usage on top of your plan.',
    answer:
      'Open Settings → Billing. Choose a plan and continue to Stripe checkout; your week starts the day your plan starts. On a plan you can buy extra usage, which is used after your weekly usage runs out, and turn on auto-reload. Use Manage plan to switch plans, update your card or cancel.',
    bullets: bulletsFrom(renderPlanPrices()),
    action: { label: 'Buy extra usage', href: '/dashboard/settings?tab=credits' },
  },
  {
    id: 'generation-failure',
    topic: 'credits',
    popular: true,
    question: 'What happens if my generation fails?',
    summary: 'See how failed creations and eligible usage refunds are recorded.',
    answer:
      'When a generation fails, the app records the outcome and its refund status. If usage was returned, the refund appears under Settings → Usage. Check usage activity before retrying so you do not submit the same request twice. If the outcome is unclear, include the creation ID when contacting support.',
    action: { label: 'View usage activity', href: '/dashboard/settings?tab=usage' },
  },
  {
    id: 'video-options',
    topic: 'videos',
    question: 'Which video model should I choose?',
    summary: 'Compare reference inputs, modes, durations, resolutions, and audio controls before generating.',
    answer:
      'Video models support different kinds of input. Some start from text, some require a source image or reference images, and others accept frames, audio, or a motion video. Select the model whose input type matches your goal; the form only shows controls supported by that model. The current capability guide is:',
    bullets: bulletsFrom(renderVideoCapabilities()),
    action: { label: 'Compare video options', href: '/dashboard/ai-videos' },
  },
  {
    id: 'image-video-reference',
    topic: 'images',
    question: 'Can I use AI images as reference for video generation?',
    summary: 'Carry the look of an image into a new video request.',
    answer:
      'Yes. In AI Images, open a completed image and select "Use as Reference" to set it as the reference for your next generation. Reference images can also be attached directly in AI Videos to guide the visual style.',
    action: { label: 'Open your image creations', href: '/dashboard/ai-images' },
  },
  {
    id: 'library-history',
    topic: 'library',
    question: 'Where can I find past generations?',
    summary: 'Find completed images, videos, and audio in one place.',
    answer:
      'Open Library from navigation to review your generated images, videos, and audio in one place. Use the media tabs to switch type, then open or download an item.',
    action: { label: 'Open Library', href: '/dashboard/library' },
  },
  {
    id: 'video-prompt-tips',
    topic: 'videos',
    question: 'Tips for creating great AI videos',
    summary: 'Write clearer prompts and use references for more controlled results.',
    answer:
      'Be specific in your prompt — describe the scene, subject, lighting, camera angle, and mood, in short clear sentences. Generate a few variations and compare. Creating reference visuals in AI Images first, then using them to guide video generation, gives you far more control over the look.',
    action: { label: 'Create a video', href: '/dashboard/ai-videos' },
  },
  {
    id: 'security-and-privacy',
    topic: 'security',
    question: 'Is my data secure?',
    summary: 'Learn how access to your account and creations is protected.',
    answer:
      'Your account requires authenticated access, and database rules scope your saved content to your user. Prompts and reference media are sent to the selected generation providers so they can create the requested output. Avoid putting passwords, secrets, or sensitive personal data in a prompt or upload.',
    action: { label: 'Review account security', href: '/dashboard/settings?tab=security' },
  },
  {
    id: 'credits-and-refunds',
    topic: 'credits',
    popular: true,
    question: 'How usage and refunds work',
    summary: 'Track charges, refunds, and the usage you have left.',
    answer:
      'Your usage updates when a generation starts. If a generation fails, the app records the outcome and handles any available refund through the existing refund process. Refunded usage goes back to this week first, then to extra usage. Review transactions in Settings → Usage for the current record.',
    action: { label: 'View usage activity', href: '/dashboard/settings?tab=usage' },
  },
  {
    id: 'download-or-reuse',
    topic: 'library',
    popular: true,
    question: 'Download or reuse a creation',
    summary: 'Save finished media or continue creating from an existing result.',
    answer:
      'Open a completed creation in Library to download the original media, reuse its prompt, or continue in the relevant studio. The available actions reflect the media type and its real generation details.',
    action: { label: 'Browse Library', href: '/dashboard/library' },
  },
]

export const GETTING_STARTED_STEPS: readonly GettingStartedStep[] = [
  {
    step: 1,
    title: 'Create images',
    description: 'Generate a new image from a prompt or reference.',
    link: '/dashboard/ai-images',
  },
  {
    step: 2,
    title: 'Create videos',
    description: 'Turn a prompt or reference image into video.',
    link: '/dashboard/ai-videos',
  },
  {
    step: 3,
    title: 'Create audio',
    description: 'Create music, a sound scene, or a voiceover.',
    link: '/dashboard/ai-audio',
  },
  {
    step: 4,
    title: 'Open your library',
    description: 'Find, download, and reuse finished creations.',
    link: '/dashboard/library',
  },
  {
    step: 5,
    title: 'Manage usage',
    description: 'Review activity, refunds, and extra usage.',
    link: '/dashboard/settings?tab=credits',
  },
]
