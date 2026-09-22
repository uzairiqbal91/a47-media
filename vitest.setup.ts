import '@testing-library/jest-dom';

// jsdom's Blob has no `stream()`. Node's undici `Response` reads `body.stream()`, so
// `new Response(new Blob(...))` throws before upload tests can see the request.
if (typeof Blob !== 'undefined' && typeof Blob.prototype.stream !== 'function') {
  Blob.prototype.stream = function stream(this: Blob) {
    const blob = this;
    return new ReadableStream({
      async start(controller) {
        controller.enqueue(new Uint8Array(await blob.arrayBuffer()));
        controller.close();
      },
    });
  };
}

// jsdom doesn't implement these browser APIs. Framer Motion (useInView / useScroll)
// and matchMedia-based hooks (useReducedMotion) need them present in component tests.
if (typeof window !== 'undefined') {
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  if (typeof window.IntersectionObserver === 'undefined') {
    class IntersectionObserverStub {
      readonly root = null;
      readonly rootMargin = '';
      readonly thresholds: ReadonlyArray<number> = [];
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
    window.IntersectionObserver = IntersectionObserverStub as unknown as typeof IntersectionObserver;
    globalThis.IntersectionObserver = IntersectionObserverStub as unknown as typeof IntersectionObserver;
  }
  if (typeof window.ResizeObserver === 'undefined') {
    class ResizeObserverStub {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    window.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
    globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
  }
  // ── Node 25 ships a hollow global `localStorage` that SHADOWS jsdom's ──
  //
  // Not a missing API like the three above — a broken one that wins. Node 25 exposes
  // `globalThis.localStorage`, but without a `--localstorage-file` path every method on it is
  // `undefined`, and vitest's jsdom environment hands that object to `window.localStorage`:
  //
  //   window.localStorage           -> object
  //   window.localStorage.setItem   -> undefined
  //   window.localStorage.clear     -> undefined
  //   globalThis.localStorage === window.localStorage -> true
  //
  // Any test that touches storage therefore dies on `x is not a function`, and the process prints
  // "`--localstorage-file` was provided without a valid path" on every run. `DashboardNav` (the
  // collapsed-rail preference) was simply the first suite in the repo to store anything, so it took
  // the whole of `main` red for a defect that had been sitting in the environment.
  //
  // GUARDED ON `setItem`, NOT on the object's presence: the broken global is truthy, so an
  // existence check would never fire. When a future Node or jsdom hands over a real Storage this
  // stub steps aside rather than replacing a working implementation with a fake one.
  //
  // `sessionStorage` is deliberately covered by the same guard even though Node 25's copy of it
  // currently works. The two are one API; a stub that fixes whichever half is broken today cannot
  // be wrong-footed by the halves swapping tomorrow.
  const installStorageStub = (key: 'localStorage' | 'sessionStorage') => {
    const existing = (window as unknown as Record<string, unknown>)[key] as Storage | undefined;
    if (existing && typeof existing.setItem === 'function') return;

    const entries = new Map<string, string>();
    const stub: Storage = {
      get length() {
        return entries.size;
      },
      key(index: number) {
        return Array.from(entries.keys())[index] ?? null;
      },
      getItem(name: string) {
        // `?? null`, never `undefined`: callers branch on `=== null`, and a missing key that reads
        // as `undefined` makes "never stored" and "stored the string 'undefined'" indistinguishable.
        return entries.get(String(name)) ?? null;
      },
      setItem(name: string, value: unknown) {
        // Real Storage stringifies. A stub that keeps the live reference lets a test pass on an
        // object it never actually serialised, which is the bug class the stub is meant to expose.
        entries.set(String(name), String(value));
      },
      removeItem(name: string) {
        entries.delete(String(name));
      },
      clear() {
        entries.clear();
      },
    };

    // `defineProperty` on BOTH: jsdom defines these as accessors on the window, so a plain
    // assignment is silently dropped, and `globalThis` is where Node's copy lives — leaving that
    // one in place would let any module reaching for the bare global get the broken object back.
    for (const target of [window, globalThis] as const) {
      Object.defineProperty(target, key, {
        value: stub,
        configurable: true,
        writable: true,
      });
    }
  };
  installStorageStub('localStorage');
  installStorageStub('sessionStorage');

  // jsdom has no layout engine: Range/Element getClientRects are missing entirely and
  // ProseMirror's coordsAtPos (selection-anchored popovers) throws without them. Zero-rect
  // stubs keep coordinates deterministic in tests.
  const zeroRect = () =>
    ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  if (typeof Range !== 'undefined' && typeof Range.prototype.getClientRects !== 'function') {
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = zeroRect;
  }
  if (typeof Element !== 'undefined' && typeof Element.prototype.getClientRects !== 'function') {
    Element.prototype.getClientRects = () => [] as unknown as DOMRectList;
  }
}
