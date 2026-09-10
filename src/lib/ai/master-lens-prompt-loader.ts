import fs from 'node:fs'
import path from 'node:path'

/**
 * Load the Master Lens Synthesizer system prompt from disk at module load.
 *
 * Source of truth lives beside this loader in `prompt-assets/master-lens.md` so non-engineers
 * (AMs, editors) can review and propose edits via PR without touching code.
 * Reads once on import; throws at server-start if the file is missing.
 *
 * Server-only — do not import from Client Components. The `fs` read happens
 * at module-evaluation time, which only works on the Node.js runtime.
 *
 * On Vercel, the `docs/` directory is part of the deployed project, so this
 * server-side file read works in the same deployment as local development.
 */
function loadMasterLensSystemPrompt(): string {
  const filePath = path.join(process.cwd(), 'src', 'lib', 'ai', 'prompt-assets', 'master-lens.md')
  try {
    return fs.readFileSync(filePath, 'utf8')
  } catch (err) {
    throw new Error(
      `Failed to load master-lens-sysprompt.md from ${filePath}: ${(err as Error).message}. ` +
        `Ensure the file is committed and included in the Vercel deployment.`
    )
  }
}

export const MASTER_LENS_SYNTHESIS_PROMPT = loadMasterLensSystemPrompt()
