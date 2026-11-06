// `.ts` unit tests that need a browser (jsdom) — ENG-1963.
//
// The unit suite runs as two Vitest projects (see `vitest.config.ts`):
//   - `dom`:  every `*.test.tsx` / `*.spec.tsx`, plus the `.ts` files listed here — jsdom, with
//             `vitest.setup.dom.ts` (jest-dom matchers, matchMedia/observer/storage stubs).
//   - `node`: every other test — plain Node, which is much cheaper per file.
//
// Add a `.ts` test here only when it genuinely touches the DOM (document, window, storage,
// Testing Library hooks…). A test that fails with "document is not defined" or "window is not
// defined" under the `node` project belongs on this list.
export const DOM_TS_TEST_FILES: string[] = [
  '__tests__/config/vitest-setup-storage.test.ts',
  '__tests__/lib/clients/use-debounced-save.test.ts',
  '__tests__/lib/mission-control/fold-state.test.ts',
  'src/components/creation/use-blob-download.test.ts',
  'src/hooks/use-signed-link-refresh.test.ts',
  'src/hooks/use-social-connections.test.ts',
  'src/lib/agent/client/__tests__/a47-workflow-chat-transport.test.ts',
  'src/lib/analytics/__tests__/gtag.test.ts',
  'src/lib/clients/__tests__/transcript-submitted-latch.test.ts',
  'src/lib/dashboard/__tests__/creation-prefill.test.ts',
  'src/lib/downloads.test.ts',
]
