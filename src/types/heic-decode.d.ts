// ENG-1117 — heic-decode ships no types. Only the primary-image decode is used.
declare module 'heic-decode' {
  interface DecodedHeic {
    width: number
    height: number
    /** RGBA, four bytes per pixel. */
    data: Uint8ClampedArray
  }
  function decode(args: { buffer: Uint8Array | ArrayBuffer }): Promise<DecodedHeic>
  export default decode
}
