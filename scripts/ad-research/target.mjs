// ENG-2139: which Supabase project an ad-research script writes to. Staging unless BOTH
// `--production` is passed AND SUPABASE_PRODUCTION_SERVICE_ROLE_KEY is in the environment.
// The production key is never kept in .env.local: it is pasted at a hidden prompt for one run.
// Both addresses are fixed here, so no environment variable can point a script somewhere else.
// Pure (no I/O), so it is unit tested.

export const STAGING_REF = "tizwxetsanhgrwuzldim";
export const PRODUCTION_REF = "cfsktcwxalknmohpuocg";

/** The project ref inside a legacy JWT service key, or null for an opaque `sb_secret_` key. */
export function keyRef(key) {
  const payload = String(key ?? "").split(".")[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    return typeof json.ref === "string" ? json.ref : null;
  } catch {
    return null;
  }
}

function checkKeyBelongs(key, ref, name) {
  const found = keyRef(key);
  if (found && found !== ref) {
    throw new Error(`That key belongs to Supabase project ${found}, not ${name} (${ref}). Stopping before anything is written.`);
  }
}

/**
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} env
 * @returns {{ name: "staging" | "production", ref: string, url: string, key: string }}
 */
export function resolveTarget(argv, env) {
  const stagingKey = env.SUPABASE_STAGING_SERVICE_ROLE_KEY?.trim() || null;
  if (argv.includes("--production")) {
    const key = env.SUPABASE_PRODUCTION_SERVICE_ROLE_KEY?.trim();
    if (!key) {
      throw new Error(
        "--production needs SUPABASE_PRODUCTION_SERVICE_ROLE_KEY in the environment. Paste it at a hidden prompt (read -rs); never put it in .env.local.",
      );
    }
    if (stagingKey && key === stagingKey) throw new Error("The production key is the staging key. Stopping.");
    checkKeyBelongs(key, PRODUCTION_REF, "production");
    return { name: "production", ref: PRODUCTION_REF, url: `https://${PRODUCTION_REF}.supabase.co`, key };
  }
  const envUrl = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const key = stagingKey || (envUrl.includes(`${STAGING_REF}.supabase.co`) ? env.SUPABASE_SERVICE_ROLE_KEY?.trim() : null);
  if (!key) throw new Error("Set SUPABASE_STAGING_SERVICE_ROLE_KEY (the staging project's service key).");
  checkKeyBelongs(key, STAGING_REF, "staging");
  return { name: "staging", ref: STAGING_REF, url: `https://${STAGING_REF}.supabase.co`, key };
}

/** The line every script prints before its first write. */
export function targetLine(target) {
  return target.name === "production"
    ? `Target: PRODUCTION (Supabase project ${target.ref}). Writes go to the live ad library.`
    : `Target: staging (Supabase project ${target.ref}).`;
}
