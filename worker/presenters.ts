const SUPABASE_URL = process.env.SUPABASE_URL || '';
const BUCKET = process.env.SUPABASE_BUCKET || '';

export interface PresenterConfig {
  name: string;
  voice: string;
  portraitUrl: string;
  videoPromptBase: string;
  negativePrompt: string;
  heygenPhotoId?: string; // Pre-uploaded HeyGen talking photo ID (for Engine IV)
}

export const PRESENTERS: Record<'ali' | 'aisha', PresenterConfig> = {
  ali: {
    name: 'Ali',
    voice: 'elevenlabs:TX3LPaxmHKxFdv7VOQHJ',
    portraitUrl: `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/A47/Ali/portrait-heygen-v1.png`,
    videoPromptBase:
      'A young Arab man with short black hair and neat fade, wearing a dark navy blazer over a white crew-neck t-shirt, standing and speaking directly to camera in a podcast studio, warm cinematic lighting from left, half-body framing from waist up, straight-on angle, 9:16 vertical, camera fixed',
    negativePrompt:
      'over-sharpened skin, waxy skin, extra teeth, double chin, crossed eyes, flickering, jittering, frame skipping, identity drift between frames, morphing face, warping background, temporal noise, abrupt motion, blurry transitions, phone visible, hand visible, selfie stick',
    heygenPhotoId: process.env.HEYGEN_PHOTO_ID_ALI || '352f7fe68c6a4b63a53a187e3cee21ee', // Production HeyGen account — override via env var in other environments
  },
  aisha: {
    name: 'Aisha',
    voice: 'Chelsie',
    portraitUrl: `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/A47/Aisha/portrait-heygen-v1.png`,
    videoPromptBase:
      'A young Arab woman with dark brown eyes and black hair in a low neat bun, wearing a tailored beige blazer over a cream silk blouse, standing and speaking directly to camera in a podcast studio, warm cinematic lighting from right, half-body framing from waist up, straight-on angle, 9:16 vertical, camera fixed',
    negativePrompt:
      'over-sharpened skin, waxy skin, extra teeth, double chin, crossed eyes, flickering, jittering, frame skipping, identity drift between frames, morphing face, warping background, temporal noise, abrupt motion, blurry transitions, phone visible, hand visible, selfie stick',
    heygenPhotoId: process.env.HEYGEN_PHOTO_ID_AISHA || 'cddc5c1478e94d0cb7e7f661a4fae47a', // Production HeyGen account — override via env var in other environments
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
  const hardcoded = PRESENTERS[payload.slug.toLowerCase() as keyof typeof PRESENTERS] || PRESENTERS.ali;
  return {
    name: payload.name,
    voice: payload.voice,
    // Always use the hardcoded portrait — compositeUrl is the old background-composite system (hidden)
    portraitUrl: hardcoded.portraitUrl,
    videoPromptBase: payload.videoPromptBase + (payload.backgroundPromptFragment
      ? `, ${payload.backgroundPromptFragment}`
      : ', quiet indoor room, soft window light from left'),
    negativePrompt: payload.negativePrompt || PRESENTERS.ali.negativePrompt,
    heygenPhotoId: hardcoded.heygenPhotoId,
  };
}
