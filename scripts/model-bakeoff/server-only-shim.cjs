/**
 * `import 'server-only'` is resolved by Next's bundler, not by Node. Outside Next (this harness runs
 * under tsx) the specifier does not exist and the import throws MODULE_NOT_FOUND before any code
 * runs. Preload this file (`npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs …`) to resolve
 * it to an empty module — the same thing `vitest.server-only-stub.ts` does for the test suite.
 */
const Module = require('node:module')
const path = require('node:path')

const stub = path.join(__dirname, 'server-only-stub.cjs')
const original = Module._resolveFilename
Module._resolveFilename = function resolveWithShim(request, ...rest) {
  if (request === 'server-only') return stub
  return original.call(this, request, ...rest)
}
