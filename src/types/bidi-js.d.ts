/** bidi-js 1.0.3 ships no types; only what `rtl-text.ts` uses is declared. */
declare module 'bidi-js' {
  interface Bidi {
    getEmbeddingLevels(text: string, baseDirection?: 'ltr' | 'rtl'): { levels: Uint8Array }
    getMirroredCharacter(char: string): string | null
  }
  export default function bidiFactory(): Bidi
}
