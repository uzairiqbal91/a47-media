import type { VideoStructure, SceneInstruction, VideoBeat, VideoTypeConfig, VideoWorkerMode, OverlayIntent } from './types.js';
import type { ScriptExpansionLog } from './run-logger.js';
import { getPresenterFromPayload } from './presenters.js';
import { logger } from './logger.js';

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';

// ── Effects Reference (fetched from Supabase at runtime) ────────────

const EFFECTS_REF_URL = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/A47/config/effects-reference.md';

const FALLBACK_EFFECTS_REF = `Available overlay types: title-card, lower-third, data-card, caption, logo-bug.
- title-card: Full-screen title text. Props: text, startSec, endSec, animation (stagger/typewriter/fade), springPreset (pop/snappy/bouncy/smooth/elastic), dimBackground, accentColor, fontSize. Use for hooks and key statements. Duration: 2-4s.
- lower-third: Animated name bar at bottom. Props: name, role, startSec, endSec, accentColor. Use when presenter first appears. Duration: 3-5s, start 1-2s after presenter begins speaking.
- data-card: Animated number counter. Props: value, label, unit, prefix, startSec, endSec, animateCounter, counterDuration, accentColor. Use for key statistics. Duration: 3-5s. ONE at a time.
- caption: Karaoke-style word captions. Props: style (highlight/pill/plain), highlightColor, fontSize. No timing needed — auto-generated from TTS. Use highlight for entertainment, pill for news/explainers, plain for formal.
- logo-bug: Corner branding badge (AUTO-ADDED by system — do NOT include in overlayIntents).
TIMING: Use relative seconds from scene start (startSec/endSec). Captions have no timing — just pick the style.
OVERLAP RULES: Never overlap title-card + data-card (both center screen). Safe to overlap: caption (bottom) + logo-bug (corner) + lower-third (bottom-left).`;

async function fetchEffectsReference(): Promise<string> {
  try {
    const response = await fetch(EFFECTS_REF_URL, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    logger.info({ length: text.length }, 'Effects reference fetched from Supabase');
    return text;
  } catch (error) {
    logger.warn({ error: (error as Error).message }, 'Failed to fetch effects reference, using fallback');
    return FALLBACK_EFFECTS_REF;
  }
}
const MODEL = 'anthropic/claude-sonnet-4.5';
const TEMPERATURE = 0.4;
const MAX_TOKENS = 8192;
const MAX_RETRIES = 3;

interface ExpanderInput {
  videoStructure: VideoStructure;
  newsTitle: string;
  newsContent: string;
  lensMarkdown: string;
  durationSec: number;
  selectedAngle?: {
    angle_id: string;
    narrative_strategy: string[];
    narrative_framework: { name: string; rationale: string };
    one_sentence_thesis?: string;
    key_focus?: string[];
    suggested_hook?: string;
    key_quote?: string;
    emotional_arc?: string;
  } | null;
  videoType?: VideoTypeConfig | null;
  presenterConfig?: { slug: string; name: string; voice: string; videoPromptBase: string; negativePrompt: string; backgroundPromptFragment: string; compositeUrl: string | null } | null;
}

interface OpenRouterResult {
  content: string;
  inputTokens: number;
  outputTokens: number;
}

async function callOpenRouter(
  systemPrompt: string,
  userPrompt: string,
): Promise<OpenRouterResult> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error('OPENROUTER_API_KEY not set');

  let lastError: Error | null = null;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const response = await fetch(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'X-Title': 'A47 Video Worker',
        },
        body: JSON.stringify({
          model: MODEL,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: TEMPERATURE,
          max_tokens: MAX_TOKENS,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(`OpenRouter error: ${response.status} - ${JSON.stringify(errorData)}`);
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      return {
        content: data.choices?.[0]?.message?.content ?? '',
        inputTokens: data.usage?.prompt_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? 0,
      };
    } catch (error) {
      lastError = error as Error;
      logger.warn({ attempt, error: (error as Error).message }, 'OpenRouter attempt failed');
      if (attempt < MAX_RETRIES - 1) {
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
  }

  throw new Error(`OpenRouter failed after ${MAX_RETRIES} attempts: ${lastError?.message}`);
}

function parseJSON(text: string): unknown {
  let cleaned = text.trim();
  if (cleaned.startsWith('```json')) cleaned = cleaned.slice(7);
  else if (cleaned.startsWith('```')) cleaned = cleaned.slice(3);
  if (cleaned.endsWith('```')) cleaned = cleaned.slice(0, -3);
  cleaned = cleaned.trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\[[\s\S]*\]/);
    if (match) return JSON.parse(match[0]);
    throw new Error('Failed to parse AI response as JSON');
  }
}

// ── Shared rules (all modes) ────────────────────────────────────────

const SHARED_RULES = `10. LENS COMPLIANCE: The LENS CONTEXT contains the creator's brand voice. All dialogue/text MUST match the lens tone, vocabulary, stance, and style. The lens is NOT optional guidance — it IS the voice.
11. ANGLE COMPLIANCE: The EDITORIAL ANGLE defines the story's framing. Each scene must serve the angle's narrative strategy.
16. B-ROLL IMAGE PROMPTS (brollImagePrompts rules):
    - Describe concrete subjects: buildings, objects, landscapes, data, documents, infrastructure
    - NO faces, NO people, NO text overlays, NO photography terms (lens, aperture, f-stop)
    - Include setting, time of day, materials, scale, composition
    - Each prompt = one clear visual scene tied to the story beat
17. B-ROLL VIDEO QUERIES (brollVideoQueries rules):
    Generate EXACTLY 4 queries per scene, organized as 2 TIERS:

    TIER 1 — SPECIFIC (first 2 queries):
    - Include exact entity names, people, locations, event names from the article
    - Examples: "ADIPEC 2025 Abu Dhabi exhibition", "Elon Musk Tesla factory tour"
    - These should find highly relevant, event-specific footage

    TIER 2 — BROAD (next 2 queries):
    - General visual concepts related to the story beat
    - Examples: "energy conference exhibition floor", "electric car assembly line"
    - These should find decent generic footage as fallback

    RULES FOR ALL QUERIES:
    - 3-6 words, YouTube-searchable
    - Each query must show a DIFFERENT visual subject (no variations of same shot)
    - Use action words: "footage", "timelapse", "aerial", "press conference"
    - Order: [specific1, specific2, broad1, broad2]`;

// ── Presenter mode system prompt ────────────────────────────────────

const PRESENTER_SYSTEM_PROMPT = `You are a video production assistant for A47 News, a short-form news platform. You convert approved video storyboard beats into pipeline-ready scene instructions.

Each beat from the storyboard becomes a scene instruction with:
- Specific TTS voice instructions (delivery style, pacing, emotion)
- DashScope-compatible video prompt (physical appearance + expression + framing)
- B-roll search queries for visual cutaways
- Duration allocation

RULES:
1. Default presenter is Ali unless the beat explicitly mentions Aisha
2. Ali uses voice "Neil", Aisha uses voice "Chelsie"
3. On-cam duration is 5 seconds per scene (lip-synced I2V clip) — longer clips reduce cut frequency and hide hand/pose discontinuities
4. B-roll fills the remaining audio duration after on-cam
5. Video prompts must include physical appearance + expression + environment + framing
6. brollQueries: short searchable image terms (2-5 words) for logging/reference only
7. brollImagePrompts: descriptive scene descriptions for AI image generation.
   Each prompt should describe WHAT the viewer sees — specific subjects, settings, and
   compositions tied to the story beat. Focus on concrete visuals, not abstract concepts.
   Do NOT include photography style terms (lens, lighting, framing) — those are added
   automatically. Do NOT describe people's faces — b-roll should show environments,
   objects, buildings, landscapes, data visualizations, or aerial views.
   Examples:
     GOOD: "Dubai Marina skyline at golden hour, modern glass towers reflecting warm sunset light over calm water"
     GOOD: "Close-up of cycling team jersey with UAE colors, hanging in professional team pit area"
     GOOD: "Aerial view of a busy container port with stacked shipping containers in rows"
     BAD:  "economic growth" (too abstract)
     BAD:  "a man looking worried about trade" (no faces in b-roll)
     BAD:  "85mm lens photo of skyline" (style terms added by wrapper)
8. Each scene needs 2-3 brollQueries with matching brollImagePrompts (same count)
9. Scene IDs follow pattern: s{N}-{beat_type} (e.g. s1-hook, s2-context)
${SHARED_RULES}
12. DIALOGUE PASSTHROUGH: The storyboard's narration field contains FINAL TTS-ready dialogue.
    You MUST copy it EXACTLY into the "dialogue" field of each SceneInstruction.
    DO NOT rewrite, expand, compress, or paraphrase the narration. Not even slightly.
    The narration has been precisely word-budget-calibrated to match the target duration.
    Any change to the dialogue will break the audio-video timing alignment.
13. TTS DELIVERY: Write ttsInstructions that match the beat type and presenter personality. Examples: Hook = "urgent intensity, punchy delivery", Context = "measured, authoritative pace", Close = "warm, forward-looking tone". Be specific about pacing, emphasis, and emotional register.
13b. AUDIO NOTES → TTS INSTRUCTIONS: Each storyboard beat may include an "audio_notes" field with delivery guidance (emotion, pacing, emphasis). When present and non-empty, use it as the PRIMARY seed for your ttsInstructions. Augment with your own judgment about the scene's position in the video arc, but match the delivery style described in audio_notes. When audio_notes is empty or absent, generate ttsInstructions independently as you do now.
14. VIDEO PROMPT FORMULA (7 elements, all required in videoPrompt):
    1) Identity: ethnicity, age, hair, distinguishing features
    2) Wardrobe: specific clothing item + color
    3) Expression + motion: "about to smile" or "mid-sentence, brow slightly raised"
    4) Pacing marker: "speaking at measured pace" or "delivering with energy"
    5) Environment: indoor/outdoor, lighting direction, background
    6) Framing: "close-up selfie framing, straight-on angle, 9:16 vertical"
    7) Camera: "camera fixed" (always — no camera movement)
15. EXPRESSION LIFECYCLE: Expressions must evolve across the video. First scene = anticipation ("about to speak"), middle scenes = active delivery ("mid-explanation, engaged"), final scene = resolution ("after delivering insight, slight nod"). Never repeat the same expression in consecutive scenes.
17. OVERLAY EFFECTS: You MUST select visual effects for each scene using the Effects Reference provided in the user prompt.
    Output an "overlayIntents" array on each SceneInstruction with the effects for that scene.
    Use RELATIVE timing (startSec/endSec from scene start, NOT absolute frames).
    For captions: just specify style (highlight/pill/plain) — no timing needed (auto-generated from TTS).
    Do NOT include logo-bug — it's auto-added for the full video.
    Do NOT include title-card — title cards are disabled for now.
    REQUIRED for every video: caption intent on every scene.
    REQUIRED for presenter mode: lower-third on the first scene (introduce the presenter).
    Use data-card when the beat contains a key statistic worth highlighting.
17b. ON-SCREEN TEXT → DATA CARDS: Each storyboard beat may include an "on_screen_text" field with a key statistic for overlay display. When present, non-empty, and containing a number or statistic, generate a data-card overlayIntent for that scene. Extract the numeric value (with prefix like $ or unit like %) and a short label. If you were already planning a data-card from narration analysis AND on_screen_text also has a statistic, prefer the on_screen_text version. When on_screen_text is empty or absent, decide on data-cards from narration analysis as you do now.

Return a JSON array of SceneInstruction objects.`;

// ── Voiceover mode system prompt ────────────────────────────────────

const VOICEOVER_SYSTEM_PROMPT = `You are a video production assistant for A47 News. You convert approved video storyboard beats into pipeline-ready scene instructions for VOICEOVER mode.

VOICEOVER MODE: Professional narration over cinematic b-roll imagery. NO presenter on camera. Every second is b-roll with voiceover audio.

Each beat becomes a scene instruction with:
- Narration text for TTS (voiceover, not on-camera dialogue)
- TTS voice instructions (delivery style, pacing, emotion)
- B-roll image prompts (3-5 per scene — more than presenter mode since EVERY second is b-roll)
- Duration allocation

RULES:
1. onCamDurationSec MUST be 0 for every scene (no presenter on camera)
2. videoPrompt should be empty string "" (no I2V generation needed)
3. presenter field: set to "ali" for default voice selection, but this is for voice ONLY (no visual)
4. Ali uses voice "Neil", Aisha uses voice "Chelsie"
5. brollQueries: short searchable image terms (2-5 words)
6. brollImagePrompts: 3-5 detailed scene descriptions per scene (more than presenter mode)
   Visual variety: alternate between wide establishing shots, close-up details, data visualizations, and aerial views.
   Do NOT include photography style terms. Do NOT describe people's faces.
7. Scene IDs follow pattern: s{N}-{beat_type}
${SHARED_RULES}
12. DIALOGUE PASSTHROUGH: The storyboard's narration field contains FINAL TTS-ready narration.
    You MUST copy it EXACTLY into the "dialogue" field of each SceneInstruction.
    DO NOT rewrite, expand, compress, or paraphrase the narration. Not even slightly.
    The narration has been precisely word-budget-calibrated to match the target duration.
    Any change to the dialogue will break the audio-video timing alignment.
13. TTS DELIVERY: Write for a disembodied narrator — authoritative but warm, like a documentary narrator. Include pacing cues where needed.
13b. AUDIO NOTES → TTS INSTRUCTIONS: Each storyboard beat may include an "audio_notes" field with delivery guidance (emotion, pacing, emphasis). When present and non-empty, use it as the PRIMARY seed for your ttsInstructions. Augment with your own judgment about the scene's position in the video arc, but match the delivery style described in audio_notes. When audio_notes is empty or absent, generate ttsInstructions independently as you do now.
14. OVERLAY EFFECTS: You MUST select visual effects for each scene using the Effects Reference provided in the user prompt.
    Output an "overlayIntents" array on each SceneInstruction with the effects for that scene.
    Use RELATIVE timing (startSec/endSec from scene start, NOT absolute frames).
    For captions: just specify style (highlight/pill/plain) — no timing needed (auto-generated from TTS).
    Do NOT include logo-bug — it's auto-added for the full video.
    Do NOT include title-card — title cards are disabled for now.
    REQUIRED for every video: caption intent on every scene.
    Use data-card when the beat contains a key statistic worth highlighting.
14b. ON-SCREEN TEXT → DATA CARDS: Each storyboard beat may include an "on_screen_text" field with a key statistic for overlay display. When present, non-empty, and containing a number or statistic, generate a data-card overlayIntent for that scene. Extract the numeric value (with prefix like $ or unit like %) and a short label. If you were already planning a data-card from narration analysis AND on_screen_text also has a statistic, prefer the on_screen_text version. When on_screen_text is empty or absent, decide on data-cards from narration analysis as you do now.

Return a JSON array of SceneInstruction objects.`;

// ── Kinetic mode system prompt ──────────────────────────────────────

const KINETIC_SYSTEM_PROMPT = `You are a video production assistant for A47 News. You convert approved video storyboard beats into pipeline-ready scene instructions for KINETIC TEXT CARD mode.

KINETIC MODE: Bold text cards with atmospheric backgrounds. NO voiceover, NO presenter. Text on screen IS the content.

Each beat becomes a scene instruction with:
- textCards array: each card has a headline (5-15 words MAX) and optional subtitle
- 1 background image prompt per scene (moody, atmospheric — NOT literal illustration)
- Duration allocation (3-8 seconds per card)

RULES:
1. onCamDurationSec MUST be 0 for every scene (no presenter)
2. dialogue should be empty string "" (no TTS needed)
3. ttsVoice and ttsInstructions should be empty strings
4. videoPrompt should be empty string "" (no I2V)
5. presenter field: set to "ali" (unused but required by schema)
6. brollImagePrompts: exactly 1 background image description per scene
   - Moody, atmospheric backgrounds that set emotional tone
   - Dark/muted backgrounds work best for text readability
   - Abstract or environmental: cityscapes at night, close-up textures, gradients
   - NO faces, NO text in the background image itself
7. brollQueries: 1 matching query per scene
8. textCards: array of card objects for this scene. Each card:
   - headline: 5-15 words MAX (must be scannable in 3 seconds)
   - subtitle: optional, 3-8 words for supporting context
9. Scene IDs follow pattern: s{N}-{beat_type}
${SHARED_RULES}
12. DIALOGUE PASSTHROUGH: The storyboard's narration field contains FINAL text card content.
    You MUST parse it into textCards (headline + subtitle) exactly as written in the narration.
    DO NOT rewrite, expand, compress, or paraphrase the content. Not even slightly.
    The narration format is: "HEADLINE: [text] | SUBTITLE: [text]"
    Extract these into the textCards array for each scene.

Return a JSON array of SceneInstruction objects. Each MUST include the textCards field.`;

// ── Build system prompt based on mode ───────────────────────────────

function buildSystemPrompt(videoType?: VideoTypeConfig | null): string {
  const mode: VideoWorkerMode = videoType?.worker_mode || 'presenter';

  let basePrompt: string;
  switch (mode) {
    case 'voiceover':
      basePrompt = VOICEOVER_SYSTEM_PROMPT;
      break;
    case 'kinetic':
      basePrompt = KINETIC_SYSTEM_PROMPT;
      break;
    default:
      basePrompt = PRESENTER_SYSTEM_PROMPT;
  }

  // Append DB expander_rules if provided and not placeholder
  const expanderRules = videoType?.expander_rules || '';
  if (expanderRules && !expanderRules.includes('_PLACEHOLDER') && expanderRules.length > 50) {
    return `${basePrompt}\n\n---\nADDITIONAL TYPE-SPECIFIC RULES:\n${expanderRules}`;
  }

  return basePrompt;
}

// ── Build user prompt output schema based on mode ───────────────────

function buildOutputSchema(mode: VideoWorkerMode): string {
  if (mode === 'kinetic') {
    return `Return a JSON array where each element has these exact fields:
{
  "id": "s1-hook",
  "beatRef": "1.1",
  "dialogue": "",
  "ttsVoice": "",
  "ttsInstructions": "",
  "videoPrompt": "",
  "brollQueries": ["query1"],
  "brollImagePrompts": ["atmospheric background description"],
  "brollVideoQueries": ["specific query 1", "specific query 2", "broad query 1", "broad query 2"],
  "onCamDurationSec": 0,
  "presenter": "ali",
  "textCards": [{"headline": "Bold text here", "subtitle": "Optional context"}]
}`;
  }

  if (mode === 'voiceover') {
    return `Return a JSON array where each element has these exact fields:
{
  "id": "s1-hook",
  "beatRef": "1.1",
  "dialogue": "narration text for voiceover",
  "ttsVoice": "Neil",
  "ttsInstructions": "delivery style guidance for TTS",
  "videoPrompt": "",
  "brollQueries": ["query1", "query2", "query3"],
  "brollImagePrompts": ["scene description 1", "scene description 2", "scene description 3"],
  "brollVideoQueries": ["specific entity query 1", "specific entity query 2", "broad visual query 1", "broad visual query 2"],
  "onCamDurationSec": 0,
  "presenter": "ali",
  "overlayIntents": [
    { "type": "caption", "style": "pill" }
  ]
}
OVERLAY INTENTS RULES:
- Every scene MUST have a caption intent (pick style: highlight/pill/plain)
- Use data-card when the beat contains a key statistic
- Timing is relative to scene start (startSec=0 means start of that scene)
- Do NOT include logo-bug or title-card (auto-added / disabled)`;
  }

  // presenter (default)
  return `Return a JSON array where each element has these exact fields:
{
  "id": "s1-hook",
  "beatRef": "1.1",
  "dialogue": "exact narration text from the beat",
  "ttsVoice": "Neil",
  "ttsInstructions": "delivery style guidance for TTS",
  "videoPrompt": "full DashScope video prompt with appearance + expression + framing",
  "brollQueries": ["query1", "query2"],
  "brollImagePrompts": ["detailed scene description for AI image gen 1", "detailed scene description 2"],
  "brollVideoQueries": ["specific entity query 1", "specific entity query 2", "broad visual query 1", "broad visual query 2"],
  "onCamDurationSec": 5,
  "presenter": "ali",
  "overlayIntents": [
    { "type": "lower-third", "name": "ALI KHALED", "role": "Reporter", "startSec": 1, "endSec": 5 },
    { "type": "caption", "style": "pill" }
  ]
}
OVERLAY INTENTS RULES:
- Every scene MUST have a caption intent (pick style: highlight/pill/plain)
- First scene SHOULD have a lower-third (presenter intro)
- Use data-card when the beat contains a key statistic
- Timing is relative to scene start (startSec=0 means start of that scene)
- Do NOT include logo-bug or title-card (auto-added / disabled)`;
}

// ── Public API ──────────────────────────────────────────────────────

export interface ExpanderResult {
  scenes: SceneInstruction[];
  expansionLog: ScriptExpansionLog;
}

export async function expandStoryboard(input: ExpanderInput): Promise<ExpanderResult> {
  const startMs = Date.now();
  const workerMode: VideoWorkerMode = input.videoType?.worker_mode || 'presenter';

  logger.info(
    { beats: input.videoStructure.acts.flatMap((a) => a.beats).length, durationSec: input.durationSec, mode: workerMode },
    'Expanding storyboard into scene instructions',
  );

  const allBeats: VideoBeat[] = input.videoStructure.acts.flatMap((act) => act.beats);

  const systemPrompt = buildSystemPrompt(input.videoType);

  // Fetch effects reference for presenter/voiceover modes (not kinetic)
  let effectsRef = '';
  if (workerMode !== 'kinetic') {
    effectsRef = await fetchEffectsReference();
  }

  // Resolve presenter from payload (user-selected) or fallback to storyboard/ali
  const presenter = getPresenterFromPayload(input.presenterConfig);
  const presenterName = presenter.name;
  const presenterVoice = presenter.voice;

  const presenterSection = workerMode === 'presenter' ? `
ASSIGNED PRESENTER: ${presenterName} (voice: ${presenterVoice})
PRESENTER VISUAL PROMPT: ${presenter.videoPromptBase}
Use this EXACT visual description for ALL scenes. Do NOT switch presenters mid-video.
` : '';

  const userPrompt = `Expand these ${allBeats.length} video storyboard beats into pipeline-ready SceneInstruction JSON.

VIDEO MODE: ${workerMode.toUpperCase()}
ASSIGNED PRESENTER: ${presenterName} (voice: ${presenterVoice})

NEWS TITLE: ${input.newsTitle}
TARGET DURATION: ${input.durationSec}s

SOURCE ARTICLE (use as source of truth for facts, quotes, and data points — do NOT invent data):
${input.newsContent.slice(0, 4000)}

CREATOR LENS (Brand Voice — match this tone, vocabulary, and perspective in ALL dialogue):
${input.lensMarkdown}
${input.selectedAngle ? `
EDITORIAL ANGLE:
Thesis: ${input.selectedAngle.one_sentence_thesis || 'N/A'}
Strategy: ${input.selectedAngle.narrative_strategy?.join(' → ') || 'N/A'}
Framework: ${input.selectedAngle.narrative_framework?.name || 'N/A'} — ${input.selectedAngle.narrative_framework?.rationale || 'N/A'}
Key Focus: ${input.selectedAngle.key_focus?.join(', ') || 'N/A'}
Hook: ${input.selectedAngle.suggested_hook || 'N/A'}
Key Quote: ${input.selectedAngle.key_quote || 'N/A'}
Emotional Arc: ${input.selectedAngle.emotional_arc || 'N/A'}

IMPORTANT: Every scene's dialogue must serve this editorial angle. The angle determines WHAT to emphasize, HOW to frame facts, and WHAT emotion to evoke.
` : ''}${presenterSection}
STORYBOARD BEATS:
${JSON.stringify(allBeats, null, 2)}
${effectsRef ? `
EFFECTS REFERENCE (use this to select overlayIntents for each scene):
${effectsRef}
` : ''}
${buildOutputSchema(workerMode)}`;

  const { content: rawResponse, inputTokens, outputTokens } = await callOpenRouter(systemPrompt, userPrompt);
  const parsed = parseJSON(rawResponse) as SceneInstruction[];

  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('Script expansion returned empty or invalid result');
  }

  // Force dialogue passthrough — override if AI deviated from storyboard narration
  for (let i = 0; i < Math.min(parsed.length, allBeats.length); i++) {
    const storyboardNarration = allBeats[i].narration?.trim();
    if (storyboardNarration && parsed[i].dialogue?.trim() !== storyboardNarration) {
      logger.warn({
        sceneId: parsed[i].id,
        expected: storyboardNarration.slice(0, 60),
        got: parsed[i].dialogue?.slice(0, 60),
      }, 'Expander rewrote dialogue — forcing storyboard narration');
      parsed[i].dialogue = storyboardNarration;
    }
  }

  logger.info({ sceneCount: parsed.length, mode: workerMode }, 'Storyboard expanded');

  const expansionLog: ScriptExpansionLog = {
    model: MODEL,
    temperature: TEMPERATURE,
    maxTokens: MAX_TOKENS,
    systemPrompt,
    userPrompt,
    rawResponse,
    parsedScenes: parsed.map((s) => ({
      id: s.id,
      beatRef: s.beatRef,
      dialogue: s.dialogue,
      ttsVoice: s.ttsVoice,
      ttsInstructions: s.ttsInstructions,
      videoPrompt: s.videoPrompt,
      brollQueries: s.brollQueries,
      brollImagePrompts: s.brollImagePrompts || [],
      brollVideoQueries: s.brollVideoQueries || [],
      onCamDurationSec: s.onCamDurationSec,
      presenter: s.presenter,
      overlayIntents: s.overlayIntents || [],
    })),
    sceneCount: parsed.length,
    elapsedMs: Date.now() - startMs,
    inputTokens,
    outputTokens,
  };

  return { scenes: parsed, expansionLog };
}
