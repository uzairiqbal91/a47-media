/**
 * ENG-1266 (V2) — the faces a video style kit is drawn in when the brand has no font of its own
 * (Andre, 13 Oct: "a free look-alike of the reference's font"). Joined to the ONE shared satori font
 * cache (`registerOverlayFonts`; reentrancy rule in `overlay-text-layer.tsx`), under names prefixed
 * "A47 " so they never collide with a tenant's uploaded face of the same family name.
 *
 * Family classes: sans → Inter (800 for the heaviest heads), condensed → Bebas Neue, serif → the
 * house Fraunces (bold) or a light Fraunces for thin numerals, monospace → JetBrains Mono. A brand's
 * own registered heading face wins for headlines and end-card titles.
 */
import { gunzipSync } from 'node:zlib'

import { registerOverlayFonts } from '@/lib/content/overlay-text-layer'
import { FRAUNCES_SERIF_FACE } from '@/lib/content/carousel-font-registry'
import {
  FRAUNCES_300_GZIP_B64,
  INTER_400_GZIP_B64,
  INTER_700_GZIP_B64,
  INTER_800_GZIP_B64,
  JBMONO_500_GZIP_B64,
} from '@/lib/content/fonts/video-kit-fonts-data'

import type { KitTextSlot } from './video-kit'

export const KIT_FACE = {
  inter: 'A47 Inter',
  interHeavy: 'A47 Inter Heavy',
  mono: 'A47 Mono',
  frauncesLight: 'A47 Fraunces Light',
} as const

let registered = false

function toArrayBuffer(b: Buffer): ArrayBuffer {
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

/** Decode and register the look-alike faces once per process (lazy: ~100 KB gunzip). */
export function ensureVideoKitFonts(): void {
  if (registered) return
  const decode = (b64: string) => toArrayBuffer(gunzipSync(Buffer.from(b64, 'base64')))
  const heavy = decode(INTER_800_GZIP_B64)
  const mono = decode(JBMONO_500_GZIP_B64)
  const light = decode(FRAUNCES_300_GZIP_B64)
  registerOverlayFonts([
    { name: KIT_FACE.inter, data: decode(INTER_400_GZIP_B64), weight: 400 },
    { name: KIT_FACE.inter, data: decode(INTER_700_GZIP_B64), weight: 700 },
    // The cache knows two weights; each single-weight face is registered at both so a bold or
    // regular request never falls through to Montserrat.
    { name: KIT_FACE.interHeavy, data: heavy, weight: 400 },
    { name: KIT_FACE.interHeavy, data: heavy, weight: 700 },
    { name: KIT_FACE.mono, data: mono, weight: 400 },
    { name: KIT_FACE.mono, data: mono, weight: 700 },
    { name: KIT_FACE.frauncesLight, data: light, weight: 400 },
    { name: KIT_FACE.frauncesLight, data: light, weight: 700 },
  ])
  registered = true
}

const BRAND_FACE_SLOTS = new Set<KitTextSlot['content']>(['headline', 'cta_title'])

/** The face a slot is drawn in. PURE. */
export function kitFontFace(slot: Pick<KitTextSlot, 'family' | 'weight' | 'content'>, brandHeadingFont?: string): string {
  if (brandHeadingFont && BRAND_FACE_SLOTS.has(slot.content)) return brandHeadingFont
  switch (slot.family) {
    case 'condensed_sans':
      return 'Bebas Neue'
    case 'serif':
      return slot.weight < 500 ? KIT_FACE.frauncesLight : FRAUNCES_SERIF_FACE.family
    case 'monospace':
      return KIT_FACE.mono
    default:
      return slot.weight >= 800 ? KIT_FACE.interHeavy : KIT_FACE.inter
  }
}
