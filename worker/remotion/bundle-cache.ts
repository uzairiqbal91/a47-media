/**
 * Remotion Bundle Cache
 *
 * Caches the Remotion webpack bundle at startup so it's reused across renders.
 * Saves 15-30s per render by avoiding repeated bundle() calls.
 *
 * Feature flag: ENABLE_BUNDLE_CACHE (default: true)
 * When disabled, falls back to per-render bundling (original behavior).
 */

import path from 'path';
import { mkdirSync, existsSync } from 'fs';
import { bundle } from '@remotion/bundler';
import { logger } from '../logger.js';

// Extract the non-string overload type from bundle()
type BundleOptions = Exclude<Parameters<typeof bundle>[0], string>;

const BUNDLE_CACHE_ENABLED = process.env.ENABLE_BUNDLE_CACHE !== 'false';

let cachedBundleLocation: string | null = null;
let bundlePromise: Promise<string> | null = null;

// Stable public dir that persists between renders (assets copied in/out per render)
const REMOTION_DIR = decodeURIComponent(path.dirname(new URL(import.meta.url).pathname));
const STABLE_PUBLIC_DIR = path.resolve(REMOTION_DIR, '.public-stable');

export function getStablePublicDir(): string {
  if (!existsSync(STABLE_PUBLIC_DIR)) {
    mkdirSync(STABLE_PUBLIC_DIR, { recursive: true });
  }
  return STABLE_PUBLIC_DIR;
}

function getEntryPoint(): string {
  return path.resolve(REMOTION_DIR, 'index.tsx');
}

// Matches the inline webpackOverride pattern used in render.ts
const webpackOverride: BundleOptions['webpackOverride'] = (webpackConfig) => ({
  ...webpackConfig,
  resolve: {
    ...webpackConfig.resolve,
    extensionAlias: {
      '.js': ['.tsx', '.ts', '.jsx', '.js'],
      '.mjs': ['.mts', '.mjs'],
      ...webpackConfig.resolve?.extensionAlias,
    },
  },
});

/**
 * Returns cached bundle location, or bundles on first call.
 * Thread-safe: concurrent calls share the same promise.
 */
export async function getCachedBundle(): Promise<string> {
  if (!BUNDLE_CACHE_ENABLED) {
    // Feature flag off — bundle fresh every time (original behavior)
    return bundleFresh();
  }

  if (cachedBundleLocation) return cachedBundleLocation;
  if (bundlePromise) return bundlePromise; // Prevent concurrent bundle() calls

  bundlePromise = (async () => {
    const publicDir = getStablePublicDir();
    const entryPoint = getEntryPoint();

    const start = Date.now();
    logger.info('Remotion: Caching bundle at startup...');

    const loc = await bundle({
      entryPoint,
      publicDir,
      enableCaching: true,
      webpackOverride,
    });

    const elapsed = ((Date.now() - start) / 1000).toFixed(1);
    logger.info({ elapsed: `${elapsed}s`, location: loc }, 'Remotion bundle cached');
    return loc;
  })();

  cachedBundleLocation = await bundlePromise;
  bundlePromise = null;
  return cachedBundleLocation;
}

/**
 * Bundle fresh (no cache) — used when feature flag is off.
 */
async function bundleFresh(): Promise<string> {
  const entryPoint = getEntryPoint();
  const publicDir = getStablePublicDir();

  return bundle({
    entryPoint,
    publicDir,
    webpackOverride,
  });
}

/**
 * Returns the public dir inside the cached bundle where Remotion's staticFile() resolves.
 * Per-render assets must be copied here (not to STABLE_PUBLIC_DIR).
 */
export async function getBundlePublicDir(): Promise<string> {
  const bundleLoc = await getCachedBundle();
  return path.join(bundleLoc, 'public');
}

/**
 * Pre-warm bundle cache at server startup (non-blocking).
 */
export async function warmupBundle(): Promise<void> {
  if (!BUNDLE_CACHE_ENABLED) {
    logger.info('Remotion bundle cache DISABLED (ENABLE_BUNDLE_CACHE=false)');
    return;
  }
  await getCachedBundle();
}
