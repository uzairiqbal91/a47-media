/**
 * `/dashboard/help` content. Prices, model capabilities, and MCP tools come from shared product
 * constants through knowledge-facts.ts so catalog changes also update the guides.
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
  renderMcpTools,
} from '@/lib/help/knowledge-facts'

export type HelpTopic = 'images' | 'videos' | 'voice' | 'power-studio' | 'mcp' | 'library' | 'credits' | 'security'

export interface HelpTopicMeta {
  id: HelpTopic
  label: string
  description: string
}

export const HELP_TOPICS: readonly HelpTopicMeta[] = [
  { id: 'images', label: 'Images', description: 'Create, edit, and enhance images.' },
  { id: 'videos', label: 'Videos', description: 'Generate, refine, and export videos.' },
  { id: 'voice', label: 'Audio', description: 'Create music, sound scenes, and voiceovers.' },
  { id: 'power-studio', label: 'Power Studio', description: 'Build connected image and video workflows on a canvas.' },
  { id: 'mcp', label: 'MCP & integrations', description: 'Connect AI tools to your A47 media and usage.' },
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
    id: 'power-studio-start',
    topic: 'power-studio',
    question: 'How do I get started in Power Studio?',
    summary: 'Start with a template or build your own connected canvas on a computer.',
    answer:
      'Open Power Studio from navigation on a laptop or desktop. Choose a template for a guided starting point, or start with a blank canvas. A block is one step, such as a prompt, an uploaded picture, or a video generator. Connect blocks to pass prompts and media between steps, then select a block to see its settings and run controls.',
    action: { label: 'Open Power Studio', href: '/dashboard/power-studio' },
  },
  {
    id: 'power-studio-blocks',
    topic: 'power-studio',
    question: 'How do I connect and run Power Studio blocks?',
    summary: 'Add prompts and media, connect compatible inputs, and run each generation step.',
    answer:
      'Open Add blocks and choose a tool, image model, or video model. Add a Prompt, Upload image, or Upload video block as needed, then drag a connection from its output to a compatible input on the next block. Run the source generation first if the next step needs its finished media. Select the destination block, review its settings, missing-input guidance, and displayed usage, then choose Run Model. The connected Prompt supplies the text unless you type an override in the destination block. Each new run can spend usage; connecting blocks does not run the whole canvas automatically.',
    action: { label: 'Build a canvas', href: '/dashboard/power-studio' },
  },
  {
    id: 'power-studio-templates',
    topic: 'power-studio',
    question: 'Which Power Studio template should I use?',
    summary: 'Choose UGC ad, Product hero, Extend a clip, or Reframe when available.',
    answer:
      'UGC ad builds a video of a person holding your product and talking to camera. Product hero focuses on the product itself with a guided shot. Extend a clip continues an existing video. Reframe changes the shape of a clip using AI fill and appears when that feature is enabled. Preview a template, provide the requested product or source media and brief, then review the connected blocks and usage before running. You can add or adjust blocks as you develop the project.',
    action: { label: 'Browse templates', href: '/dashboard/power-studio' },
  },
  {
    id: 'power-studio-consistency',
    topic: 'power-studio',
    question: 'How do I keep a character or product consistent?',
    summary: 'Use Character lock, Cyber casting, and Scale chart as references for later steps.',
    answer:
      'Character lock creates a character reference showing the same character from different sides. Adding it also adds a connected Cyber casting block, which can turn the character picture into a casting clip. Review the picture and casting clip before connecting them as references to a compatible video block. Scale chart uses a person and product reference with size information to guide their relative scale. These references help guide consistency; review each result before reusing it in another shot.',
    action: { label: 'Open consistency tools', href: '/dashboard/power-studio' },
  },
  {
    id: 'power-studio-extend',
    topic: 'power-studio',
    question: 'How do I extend a video in Power Studio?',
    summary: 'Upload a source clip and describe what should happen next.',
    answer:
      'Choose Extend a clip in Power Studio. Upload a video or choose an uploaded clip from this project, select the added length, and describe what happens next. The app checks the source length and shows usage before you run. Keep the source connected while the extension is being made. The result on the generation block contains the new continuation; keep your original clip if you want to join the two in an editor.',
    action: { label: 'Extend a clip', href: '/dashboard/power-studio/extend' },
  },
  {
    id: 'power-studio-finishing',
    topic: 'power-studio',
    question: 'How do I reframe, upscale, or remove a background?',
    summary: 'Connect source media to the finishing tools available in Add blocks.',
    answer:
      'When enabled, Reframe fills new picture around a video to fit a different shape. Smart crop, when separately available, crops the picture and can follow a face instead of adding new picture. Upscale creates a higher-resolution video. Remove background cuts out the subject of an image or video; connecting a video changes the block to video processing. Find the available tool under Add blocks, connect your source media, and select the block to choose its settings. Review its displayed usage and start control before processing. A tool that is absent from Add blocks is not enabled in your current app.',
    action: { label: 'Open finishing tools', href: '/dashboard/power-studio' },
  },
  {
    id: 'power-studio-prompts',
    topic: 'power-studio',
    question: 'Can Power Studio help me improve a prompt?',
    summary: 'Use Improve prompt or the prompt chat to refine your instructions.',
    answer:
      'Select a prompt or generation block and use Improve prompt when available. Review the usage shown on the control before using it, then read the revised text before running a generation. Revert lets you return to a previous prompt when one is available. The prompt chat can help refine instructions for the connected media model. Prompt assistance has its own usage; generating an image or video is a separate run.',
    action: { label: 'Work on a prompt', href: '/dashboard/power-studio' },
  },
  {
    id: 'power-studio-saving',
    topic: 'power-studio',
    question: 'How do I save a Power Studio project and reuse a result?',
    summary: 'Check the save status, reopen projects, and choose earlier takes.',
    answer:
      'Project changes and names save automatically. Wait for Saved before leaving; if the page says it could not save, keep it open while it retries. A local canvas labelled not saved does not have project saving, so do not rely on reopening it. Return to Power Studio to open a saved project or use its menu to rename or delete it. Generation blocks keep earlier takes so you can select a result to preview or pass to a connected step. Finished generations are also available in Library for download and reuse.',
    action: { label: 'View Power Studio projects', href: '/dashboard/power-studio' },
  },
  {
    id: 'power-studio-phone',
    topic: 'power-studio',
    question: 'Can I use Power Studio on my phone?',
    summary: 'The canvas needs a wider screen; use the handoff link to continue on a computer.',
    answer:
      'Power Studio templates and the canvas need a laptop or desktop screen. On a phone, copy the link from the handoff screen and open it on your computer while signed in to the same account. For video creation on your phone, choose Make a video on this phone to open the regular Video studio.',
    action: { label: 'Create a video on this device', href: '/dashboard/ai-videos' },
  },
  {
    id: 'mcp-connect',
    topic: 'mcp',
    question: 'How do I connect an AI tool to A47?',
    summary: 'Use MCP to create and retrieve A47 media from an AI chat.',
    answer:
      'MCP (Model Context Protocol) lets an AI tool use your A47 account from chat. Open Settings → API & MCP, choose your client, and follow Connect with MCP. Copy the Server URL shown there so you connect to the same A47 site you are using. Claude.ai uses Open in Claude, followed by A47 sign-in and Allow. ChatGPT connections also use A47 sign-in instead of an API key. Clients using an API key have their own setup instructions in the same section. After connecting, try asking “Show my A47 library” to check the connection without starting a paid generation.',
    action: { label: 'Set up MCP', href: '/dashboard/settings?tab=api' },
  },
  {
    id: 'mcp-api-keys',
    topic: 'mcp',
    question: 'How do I create or revoke an MCP API key?',
    summary: 'Save a new key once and revoke it when an integration no longer needs access.',
    answer:
      'Open Settings → API & MCP, enter a Key name, and choose Create key. Copy your new key into a password manager before choosing I’ve saved it or leaving the page; A47 shows the full key only once. Use the client setup instructions below to connect it. A key acts on the account that created it and can spend that account’s usage. Signing out of A47 does not disable the key. To stop tools using it, choose Revoke on that key, then confirm with Revoke key. Keep keys out of chats, screenshots, and committed configuration files.',
    action: { label: 'Manage API keys', href: '/dashboard/settings?tab=api' },
  },
  {
    id: 'mcp-client-setup',
    topic: 'mcp',
    question: 'Where are the Cursor, Claude Code, and Codex setup instructions?',
    summary: 'Copy the current client configuration and optional A47 Generate skill from Settings.',
    answer:
      'In Settings → API & MCP, choose your client under Connect with MCP. Cursor offers Add to Cursor after you create a key, plus a copyable configuration. Claude includes a separate Claude Code terminal command that uses your key. Codex provides the environment-variable, command, and configuration options. Copy these instructions from Settings so they use the current site’s URL. You can also download the A47 Generate skill and save it at the location shown for your client, then use /a47-generate in a new chat. The For an AI tool link provides this site’s machine-readable connection instructions.',
    action: { label: 'View client setup', href: '/dashboard/settings?tab=api' },
  },
  {
    id: 'mcp-tools',
    topic: 'mcp',
    question: 'Which tools does A47 MCP provide?',
    summary: 'Create images, videos, voice readings, and sound scenes, or retrieve your media.',
    answer:
      'Ask for a creation in plain language, browse your library, or request a link to a finished file. The tool reference below is shared with Settings and the downloadable A47 Generate skill, including the current defaults and usage information. Publishing is outside this connection’s scope.',
    bullets: bulletsFrom(renderMcpTools()),
    action: { label: 'View MCP settings', href: '/dashboard/settings?tab=api' },
  },
  {
    id: 'mcp-references',
    topic: 'mcp',
    question: 'How do I use a reference photo or browse my library in chat?',
    summary: 'Choose a library picture or attach a photo, then review the reference card.',
    answer:
      'Ask to use a picture from your A47 library or attach a photo in the current message. In clients that support interactive cards, choose a reference picture or upload one, review the displayed usage, then choose Generate. If the card is unavailable, the assistant can offer numbered choices. Library galleries appear inside chat when the client supports them; terminal clients show a text list and can retrieve a link to the selected file. A photo attached to a video request is used as a starting frame. If your photo cannot be accessed, reattach it or choose the intended reference rather than letting the assistant substitute another picture.',
    action: { label: 'Browse your library', href: '/dashboard/library' },
  },
  {
    id: 'mcp-usage',
    topic: 'mcp',
    question: 'How does MCP usage and cancellation work?',
    summary: 'File lookups are free; generation uses your A47 account’s usage.',
    answer:
      'Looking up library files, listing models or voices, and quoting a video are free. Creating media spends the same A47 usage as the app. Video options beyond the default require a cost quote and confirmation, and voice readings also require confirmation of the quoted usage. Ask to cancel an unfinished generation if needed; when several jobs are unfinished, specify which one. A job cancelled before it starts returns its usage. Work that has already started may finish, and stopping a job that has run too long does not return usage. Review the recorded result under Settings → Usage before retrying.',
    action: { label: 'Review MCP usage', href: '/dashboard/settings?tab=usage' },
  },
  {
    id: 'mcp-troubleshooting',
    topic: 'mcp',
    question: 'Why is my MCP connection or generation not working?',
    summary: 'Check the account, connection, usage, and saved job before starting again.',
    answer:
      'If A47 tools are missing, check that your client enabled the connection and that its Server URL matches Settings → API & MCP. For key-based setup, check the key is active and available to the client; follow the client instructions after changing its configuration. For sign-in setup, reconnect with the intended A47 account. If a tool reports insufficient usage or cannot spend usage, check your plan and access before retrying. Not ready means the creation is still processing: use the returned Check link or ask for that same job’s status rather than starting another generation. If it still fails, send support the client name, error, and creation ID, without sharing your key.',
    action: { label: 'Check connection settings', href: '/dashboard/settings?tab=api' },
  },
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
