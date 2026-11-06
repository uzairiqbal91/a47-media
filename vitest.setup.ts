// Shared setup for BOTH unit projects (see vitest.config.ts): the `node` project and the `dom`
// project. Keep this file free of DOM assumptions — browser stubs and the jest-dom matchers live in
// `vitest.setup.dom.ts`, which only the `dom` project loads.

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
