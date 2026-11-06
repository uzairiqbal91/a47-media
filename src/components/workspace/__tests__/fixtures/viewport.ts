/**
 * Drive the phone/desktop split in a test.
 *
 * `useIsPhoneViewport` reads `window.matchMedia`, and `vitest.setup.dom.ts` stubs it to `matches: false`
 * for every test — so a phone-treatment test has to replace it. Seven files had a byte-identical
 * copy of this before it was extracted; the risk was not the duplication itself but that one copy
 * would quietly drift and its file would start testing the desktop branch while claiming otherwise.
 */
export function setPhone(isPhone: boolean): void {
  window.matchMedia = ((query: string) => ({
    matches: isPhone,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}
