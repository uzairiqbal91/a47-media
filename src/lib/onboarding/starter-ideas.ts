/**
 * ENG-2250 — one-tap starter ideas for a new user's first creation.
 *
 * 61 of 97 people who finished onboarding never made anything (ENG-2248), and step 2 was an
 * empty box. These ideas each fit the free week (the video ones run as the 5-second MiniMax clip
 * from ENG-2249) and are written for who signs up: small businesses and creators in Malaysia
 * and the UAE. Andre's picks (22 Nov): a product or small-business ad, a creator social post,
 * and a fun show-off piece. Drafts until Andre approves the staging results.
 */
import type { CreatorMode } from '@/lib/onboarding/creator-onboarding'

export interface StarterIdea {
  /** Short chip text. */
  label: string
  prompt: string
}

export const STARTER_IDEAS: Record<CreatorMode, readonly StarterIdea[]> = {
  video: [
    {
      label: 'Café ad',
      prompt: 'Teh tarik poured from high above into a glass in a cosy Kuala Lumpur café, slow motion, warm morning light, steam rising',
    },
    {
      label: 'Creator post',
      prompt: 'A content creator on a Dubai rooftop at golden hour turns to the camera and smiles, city skyline behind, handheld vlog style',
    },
    {
      label: 'Just for fun',
      prompt: 'A tiny astronaut cat floating through a candy-coloured galaxy, playful and cinematic',
    },
  ],
  image: [
    {
      label: 'Product shot',
      prompt: 'A bottle of rose perfume on wet black marble, soft studio light, luxury product advert',
    },
    {
      label: 'Menu photo',
      prompt: 'Nasi lemak on a banana leaf, top-down flat lay, bright natural light, food menu style',
    },
    {
      label: 'Just for fun',
      prompt: 'A neon-lit Kuala Lumpur night market painted as a dreamy watercolour',
    },
  ],
  voice: [
    {
      label: 'Shop jingle',
      prompt: 'An upbeat, happy jingle for a bubble tea shop opening',
    },
    {
      label: 'Café sound',
      prompt: 'Calm morning café ambience with soft rain on the window',
    },
    {
      label: 'Just for fun',
      prompt: 'An epic movie-trailer whoosh and boom',
    },
  ],
}
