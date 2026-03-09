import type { VideoStructure } from './types.js';
import { logger } from './logger.js';

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MODEL = 'anthropic/claude-sonnet-4.5';
const TEMPERATURE = 0.5;
const MAX_TOKENS = 4096;
const WORD_BUDGET_TOLERANCE = 0.05; // ±5%

// ── Types ────────────────────────────────────────────────────────────

export interface RefinerInput {
  videoStructure: VideoStructure;
  newsContent: string;
  selectedAngle?: {
    angle_id: string;
    one_sentence_thesis?: string;
    key_focus?: string[];
  } | null;
  lensMarkdown: string;
  presenterSlug?: string;
  durationSec: number;
  workerMode: string;
}

export interface RefinerResult {
  refined: boolean;
  totalWordsBefore: number;
  totalWordsAfter: number;
  wordBudgetDrift: number;
  elapsedMs: number;
  inputTokens: number;
  outputTokens: number;
  beatsDraft: string[];
  beatsRefined: string[];
}

interface RefinedBeat {
  beat_number: number;
  narration: string;
  word_count: number;
  onCamNarration?: string;
  brollNarration?: string;
}

// ── System Prompt ────────────────────────────────────────────────────

function buildSystemPrompt(presenterSlug?: string, workerMode?: string): string {
  const presenterSection = presenterSlug === 'aisha'
    ? 'PRESENTER: Aisha — sharp observer, connects dots others miss, talks like she\'s letting you in on something she noticed.'
    : presenterSlug === 'ali'
      ? 'PRESENTER: Ali — direct, cuts through noise, leads with data, talks like he\'s telling you something he just figured out.'
      : workerMode === 'voiceover'
        ? 'NARRATOR: Warm authority, like a knowledgeable documentary narrator who respects the viewer\'s intelligence.'
        : '';

  return `You are a script editor for short-form news video. Your job is to make draft narration sound natural when spoken aloud.

VOICE TARGET:
You're rewriting for a smart friend explaining news over coffee. Direct, warm, occasionally surprising, always clear.

${presenterSection}

WHAT TO FIX:
- Stiff or formal phrasing → conversational and direct
- Every sentence same length/rhythm → vary between short punchy fragments and flowing sentences
- Smooth robotic transitions → natural conversational connectors ("So here's the thing...", "OK but...", "And look...")
- Emotionally flat reactions → genuine responses ("And the number is wild.", "That's... a lot.")
- Perfect grammar throughout → allow natural speech fragments for punch

TTS FORMATTING (apply these — the next step is text-to-speech):
- Numbers MUST be spelled out: "two hundred billion" not "200B", "sixty-five percent" not "65%"
- Spell out abbreviations: "G.D.P." not "GDP", "C.E.O." not "CEO" (dots help TTS pronounce letter by letter)
- Contractions ALWAYS: "That's" not "that is", "it's" not "it is", "don't" not "do not"
- Use "..." for deliberate pauses: "Ten billion dollars... gone."

BANNED WORDS: massive, shocking, game-changing, unprecedented, breaking, exclusive, bombshell, experts say, slam, blast, skyrocket, plummet

HARD CONSTRAINTS:
- Do NOT change facts, data points, or quotes from the article
- Do NOT change the editorial angle or thesis
- Do NOT add new information not in the draft
- PRESERVE the scene structure (same number of beats)
- Total word count across all beats must stay within ±5% of the draft total. You may redistribute words between beats.
- Match the creator lens voice, tone, and vocabulary`;
}

// ── User Prompt ──────────────────────────────────────────────────────

function buildUserPrompt(input: RefinerInput): { prompt: string; totalDraftWords: number; beatDrafts: string[] } {
  const allBeats = input.videoStructure.acts.flatMap((act) => act.beats);
  const beatDrafts = allBeats.map((b) => b.narration);

  const totalDraftWords = beatDrafts.reduce((sum, text) => sum + countWords(text), 0);

  // Detect if any beats have split narration
  const hasSplitNarration = allBeats.some((b) => b.onCamNarration?.trim() || b.brollNarration?.trim());

  const beatsSection = allBeats.map((beat, i) => {
    const words = countWords(beat.narration);
    let section = `Beat ${i + 1} (duration: ${beat.timing}, words: ${words}):\n${beat.narration}`;
    if (hasSplitNarration && beat.onCamNarration && beat.brollNarration) {
      section += `\n  onCamNarration: ${beat.onCamNarration}`;
      section += `\n  brollNarration: ${beat.brollNarration}`;
    }
    return section;
  }).join('\n\n');

  const angleSection = input.selectedAngle
    ? `EDITORIAL ANGLE:\nThesis: ${input.selectedAngle.one_sentence_thesis || 'N/A'}\nKey Focus: ${input.selectedAngle.key_focus?.join(', ') || 'N/A'}`
    : '';

  const prompt = `PRESENTER: ${input.presenterSlug || 'none'}
TARGET DURATION: ${input.durationSec}s
TOTAL WORD BUDGET: ${totalDraftWords} words (±5%)

ARTICLE CONTEXT:
${input.newsContent.slice(0, 3000)}

${angleSection}

CREATOR LENS:
${input.lensMarkdown.slice(0, 1500)}

DRAFT NARRATION BEATS:
${beatsSection}

Rewrite each beat's narration for natural spoken delivery. Return JSON:
{ "beats": [{ "beat_number": 1, "narration": "refined full text", "word_count": N${hasSplitNarration ? ', "onCamNarration": "on-camera sentence(s)", "brollNarration": "b-roll narration"' : ''} }, ...] }${hasSplitNarration ? '\nIMPORTANT: Each beat has split narration (onCamNarration + brollNarration). Refine BOTH separately. narration = onCamNarration + brollNarration combined. Preserve the split — onCamNarration must be complete sentence(s) the presenter says on camera.' : ''}`;

  return { prompt, totalDraftWords, beatDrafts };
}

// ── OpenRouter Call ──────────────────────────────────────────────────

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

  const response = await fetch(OPENROUTER_API_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'X-Title': 'A47 Script Refiner',
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: TEMPERATURE,
      max_tokens: MAX_TOKENS,
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(30_000),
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
}

// ── Helpers ──────────────────────────────────────────────────────────

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function parseRefinerResponse(raw: string): RefinedBeat[] {
  let cleaned = raw.trim();
  if (cleaned.startsWith('```json')) cleaned = cleaned.slice(7);
  else if (cleaned.startsWith('```')) cleaned = cleaned.slice(3);
  if (cleaned.endsWith('```')) cleaned = cleaned.slice(0, -3);
  cleaned = cleaned.trim();

  const parsed = JSON.parse(cleaned) as { beats: RefinedBeat[] };
  if (!parsed.beats || !Array.isArray(parsed.beats)) {
    throw new Error('Invalid refiner response: missing beats array');
  }
  return parsed.beats;
}

// ── Public API ───────────────────────────────────────────────────────

export async function refineScript(input: RefinerInput): Promise<RefinerResult> {
  const startMs = Date.now();
  const systemPrompt = buildSystemPrompt(input.presenterSlug, input.workerMode);
  const { prompt: userPrompt, totalDraftWords, beatDrafts } = buildUserPrompt(input);

  const allBeats = input.videoStructure.acts.flatMap((act) => act.beats);

  logger.info(
    { beatCount: allBeats.length, totalDraftWords, durationSec: input.durationSec },
    'Starting script refinement',
  );

  // First attempt
  let result = await callOpenRouter(systemPrompt, userPrompt);
  let totalInputTokens = result.inputTokens;
  let totalOutputTokens = result.outputTokens;
  let refinedBeats = parseRefinerResponse(result.content);

  // Validate word budget
  let totalRefinedWords = refinedBeats.reduce((sum, b) => sum + countWords(b.narration), 0);
  let drift = Math.abs(totalRefinedWords - totalDraftWords) / totalDraftWords;

  // Retry once if word budget exceeded
  if (drift > WORD_BUDGET_TOLERANCE) {
    logger.warn(
      { totalDraftWords, totalRefinedWords, drift: (drift * 100).toFixed(1) },
      'Word budget exceeded — retrying with feedback',
    );

    const retryPrompt = `${userPrompt}

IMPORTANT: Your previous attempt had ${totalRefinedWords} words but the budget is ${totalDraftWords} words (±5%). You were off by ${(drift * 100).toFixed(1)}%. Please rewrite to hit the word budget.`;

    result = await callOpenRouter(systemPrompt, retryPrompt);
    totalInputTokens += result.inputTokens;
    totalOutputTokens += result.outputTokens;

    try {
      refinedBeats = parseRefinerResponse(result.content);
      totalRefinedWords = refinedBeats.reduce((sum, b) => sum + countWords(b.narration), 0);
      drift = Math.abs(totalRefinedWords - totalDraftWords) / totalDraftWords;
    } catch {
      logger.warn('Retry parse failed — falling back to draft narration');
      return {
        refined: false,
        totalWordsBefore: totalDraftWords,
        totalWordsAfter: totalDraftWords,
        wordBudgetDrift: 0,
        elapsedMs: Date.now() - startMs,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        beatsDraft: beatDrafts,
        beatsRefined: beatDrafts,
      };
    }
  }

  // If still out of bounds after retry, fall back to draft
  if (drift > WORD_BUDGET_TOLERANCE) {
    logger.warn(
      { totalDraftWords, totalRefinedWords, drift: (drift * 100).toFixed(1) },
      'Word budget still exceeded after retry — falling back to draft narration',
    );
    return {
      refined: false,
      totalWordsBefore: totalDraftWords,
      totalWordsAfter: totalDraftWords,
      wordBudgetDrift: 0,
      elapsedMs: Date.now() - startMs,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      beatsDraft: beatDrafts,
      beatsRefined: beatDrafts,
    };
  }

  // Validate beat count matches
  if (refinedBeats.length !== allBeats.length) {
    logger.warn(
      { expected: allBeats.length, got: refinedBeats.length },
      'Beat count mismatch — falling back to draft narration',
    );
    return {
      refined: false,
      totalWordsBefore: totalDraftWords,
      totalWordsAfter: totalDraftWords,
      wordBudgetDrift: 0,
      elapsedMs: Date.now() - startMs,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      beatsDraft: beatDrafts,
      beatsRefined: beatDrafts,
    };
  }

  // Apply refined narration back to the video structure (mutate in place)
  const beatsRefined: string[] = [];
  let beatIndex = 0;
  for (const act of input.videoStructure.acts) {
    for (const beat of act.beats) {
      const refined = refinedBeats[beatIndex];
      if (refined?.narration) {
        beat.narration = refined.narration;
        beatsRefined.push(refined.narration);
        // Apply split narration fields if present
        if (refined.onCamNarration) {
          beat.onCamNarration = refined.onCamNarration;
        }
        if (refined.brollNarration) {
          beat.brollNarration = refined.brollNarration;
        }
      } else {
        beatsRefined.push(beat.narration);
      }
      beatIndex++;
    }
  }

  logger.info(
    { totalDraftWords, totalRefinedWords, drift: (drift * 100).toFixed(1), elapsedMs: Date.now() - startMs },
    'Script refinement complete',
  );

  return {
    refined: true,
    totalWordsBefore: totalDraftWords,
    totalWordsAfter: totalRefinedWords,
    wordBudgetDrift: drift * 100,
    elapsedMs: Date.now() - startMs,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    beatsDraft: beatDrafts,
    beatsRefined,
  };
}
