/**
 * Stand-in for the `server-only` marker package under Vitest — see the alias in `vitest.config.ts`.
 *
 * The real package exists to make a CLIENT bundle fail loudly at build time. Tests run on Node,
 * where that distinction does not apply and the import is pure ceremony. Without this stub the
 * specifier does not resolve at all and any module carrying the marker cannot be imported by a
 * test, which is how `carousel-ocr-worker.ts` reached production untested (ENG-427).
 */
export {}
