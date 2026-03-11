const SUPABASE_URL = process.env.SUPABASE_URL || '';
const BUCKET = process.env.SUPABASE_BUCKET || '';

export interface PresenterConfig {
  name: string;
  voice: string;
  portraitUrl: string;
  videoPromptBase: string;
  negativePrompt: string;
}

export const PRESENTERS: Record<'ali' | 'aisha', PresenterConfig> = {
  ali: {
    name: 'Ali',
    voice: 'elevenlabs:onwK4e9ZLuTAKqWW03F9',
    portraitUrl: `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/A47/Ali/portrait-gemini-v2.png`,
    videoPromptBase:
      'A young Arab man with short black hair and neat fade, wearing a dark charcoal crew-neck t-shirt, speaking directly to camera, quiet indoor room, soft window light from left, close-up selfie framing, straight-on angle, 9:16 vertical, camera fixed',
    negativePrompt:
      'over-sharpened skin, waxy skin, extra teeth, double chin, crossed eyes, flickering, jittering, frame skipping, identity drift between frames, morphing face, warping background, temporal noise, abrupt motion, blurry transitions, phone visible, hand visible, selfie stick',
  },
  aisha: {
    name: 'Aisha',
    voice: 'Chelsie',
    portraitUrl: `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/A47/Aisha/portrait.png`,
    videoPromptBase:
      'A young Arab woman with dark brown eyes and black hair in a low neat bun, wearing a cream off-white crew-neck top, speaking directly to camera, quiet indoor room, soft window light from right, close-up selfie framing, straight-on angle, 9:16 vertical, camera fixed',
    negativePrompt:
      'over-sharpened skin, waxy skin, extra teeth, double chin, crossed eyes, flickering, jittering, frame skipping, identity drift between frames, morphing face, warping background, temporal noise, abrupt motion, blurry transitions, phone visible, hand visible, selfie stick',
  },
};

export function getPresenter(name: string): PresenterConfig {
  const key = name.toLowerCase() as keyof typeof PRESENTERS;
  const presenter = PRESENTERS[key];
  if (!presenter) {
    console.warn(`[presenters] Unknown presenter "${name}", falling back to Ali`);
    return PRESENTERS.ali;
  }
  return presenter;
}

export interface PresenterPayload {
  slug: string;
  name: string;
  voice: string;
  videoPromptBase: string;
  negativePrompt: string;
  backgroundPromptFragment?: string;
  compositeUrl?: string | null;
}

/**
 * Build a PresenterConfig from the payload sent by the frontend.
 * Falls back to hardcoded Ali if no payload is provided.
 */
export function getPresenterFromPayload(payload?: PresenterPayload | null): PresenterConfig {
  if (!payload) {
    return PRESENTERS.ali;
  }
  return {
    name: payload.name,
    voice: payload.voice,
    // Always use the hardcoded portrait — compositeUrl is the old background-composite system (hidden)
    portraitUrl: PRESENTERS[payload.slug.toLowerCase() as keyof typeof PRESENTERS]?.portraitUrl || PRESENTERS.ali.portraitUrl,
    videoPromptBase: payload.videoPromptBase + (payload.backgroundPromptFragment
      ? `, ${payload.backgroundPromptFragment}`
      : ', quiet indoor room, soft window light from left'),
    negativePrompt: payload.negativePrompt || PRESENTERS.ali.negativePrompt,
  };
}
