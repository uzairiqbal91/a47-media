export const GENJUTSU_RESTYLE_STYLES_BUCKET = 'genjutsu-restyle-styles'

export type GenjutsuRestyleStyle = {
  /** Preset id sent with the restyle job. Also the storage file name. */
  id: string
  /** Name shown next to the picture. */
  name: string
}

/**
 * Restyle looks a customer can pick. Captured 5 Oct 2026.
 * The picture for each id is `{id}.webp` in {@link GENJUTSU_RESTYLE_STYLES_BUCKET}.
 * Felt Puppet Stop Motion had a Netflix wordmark painted out before it was stored.
 */
export const GENJUTSU_RESTYLE_STYLES: readonly GenjutsuRestyleStyle[] = [
  { id: 'c2143317-f28d-4c3c-a0b8-39bd547e08a7', name: 'Cel-Shaded CG Anime' },
  { id: 'f1d0c30d-a2ec-4c33-a892-d8d158e2d093', name: 'Chunky Textured Low-Poly' },
  { id: '3dc6d454-808d-4e27-8a4e-4751da818324', name: 'Comic 3D' },
  { id: '368c6a65-4a48-4e3a-80c7-c460455b5e17', name: 'Expressive 2D Animation' },
  { id: '89484749-e1b9-40c9-979e-fc578c3aad6d', name: 'Expressive Gouache Fashion' },
  { id: 'bf6aee41-83a8-433c-b5a5-2309c7bd5b26', name: 'Felt Puppet Stop Motion' },
  { id: '523cf5be-67fc-46d6-bfdb-56ccc3e2a8f6', name: 'Graphic Cel' },
  { id: 'c3268f8d-4cc0-423c-975d-ca1bf7df385a', name: 'Grotesque Street CGI' },
  { id: '067b27d4-8d8f-44d1-a24b-0f4c28012e4b', name: 'Hand-Painted Cel Animation' },
  { id: '2b5b68c4-9253-4d79-9d05-81e7718d8d7a', name: 'Knitted Yarn World' },
  { id: '41d02f6d-1d5d-4efa-9942-9fe71de9429b', name: 'Neon Graphic Cinematic 3D' },
  { id: 'e54beac7-ca48-4034-856b-0a6f2b05081a', name: 'Nighttime Anime Pixel Art' },
  { id: '55aee79b-bb36-40e3-b957-205e6867a3d9', name: 'Outline-free Cel' },
  { id: '85bc9e2c-f896-41d7-b280-53f2f5e321ac', name: 'Painterly Cinematic 3D' },
  { id: '083abd05-afbd-4cda-857f-7f2d2082e9b2', name: 'Painterly Sculpted Animation' },
  { id: '255f5244-b43d-43fc-9c28-7138f8c12984', name: 'Retro Game 3D' },
  { id: '6bce8e75-df92-487f-a4f0-a324a6a297f3', name: 'Rounded Toy CGI' },
  { id: 'f7786536-123b-47b8-ab65-ee0647df1509', name: 'Sculptural 3D Fashion' },
  { id: 'f2b4e920-3b1e-4931-8a86-b06566005145', name: 'Textured Gouache Character Illustration' },
  { id: 'e82b7bbb-c8bf-4d70-a866-e7b15e744a2b', name: 'Warm Painterly 3D Animation' },
]

const STYLE_IDS = new Set(GENJUTSU_RESTYLE_STYLES.map((style) => style.id))

export function isGenjutsuRestyleStyleId(id: string): boolean {
  return STYLE_IDS.has(id)
}

/** Public picture address for one style. `supabaseUrl` is that environment's project URL. */
export function genjutsuRestyleStylePreviewUrl(supabaseUrl: string, id: string): string {
  const base = supabaseUrl.replace(/\/$/, '')
  return `${base}/storage/v1/object/public/${GENJUTSU_RESTYLE_STYLES_BUCKET}/${id}.webp`
}
