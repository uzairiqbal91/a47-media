/**
 * ENG-571 — turn `review-pack.json` into the blind review page.
 *
 *   npx tsx scripts/model-bakeoff/build-review-page.ts [--out=<path>]
 *
 * The page shows one pair at a time: the brief, then two unlabelled drafts. Which side is the
 * candidate is decided by the pack's seeded shuffle and is NOT in the page — neither in the markup
 * nor in a comment — so a reviewer who opens the source cannot be nudged. Picks are written to the
 * artifact's `db` store, one document per pair, and read back with `read_db` to compare against the
 * AI judge.
 *
 * Drafts and briefs are real client article bodies, source excerpts and operator messages, so the
 * embedded data is `\u003c`-escaped: a `</script>` in any of them would otherwise end the script
 * block and take the page apart.
 */
import { writeFileSync } from 'node:fs'
import { arg, outPath, readJson } from './lib'
import type { ReviewPack } from './review-pack'

/**
 * Embed data in a <script> block safely.
 *
 * The drafts are set with `textContent`, so HTML escaping is not what protects the page — this is.
 * A `</script>` anywhere in a real client article, a source excerpt or an operator message would
 * terminate the block early and take the page apart. `\u003c` is the same string to `JSON.parse`
 * and inert to the HTML parser. `\u2028`/`\u2029` are line terminators in JS but not in JSON.
 */
const embed = (value: unknown): string =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')

function main(): void {
  const pack = readJson<ReviewPack>(outPath('review-pack.json'))
  const out = arg('out') ?? outPath('review-page.html')

  // Only what the reviewer may see. `truth` never leaves the pack file.
  const shown = pack.pairs.map((p) => ({ pairId: p.pairId, brief: p.brief, left: p.left, right: p.right }))

  const html = `<title>Which Draft Reads Better</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Condensed:wght@600;700&family=IBM+Plex+Sans:wght@400;500;600&display=swap">
<style>
  :root {
    --ground:#EDF0F3; --surface:#FFFFFF; --surface-2:#F6F8FA;
    --ink:#172029; --ink-2:#3D4956; --muted:#5F6B78;
    --rule:#D3D9E0; --rule-strong:#AEB8C3;
    --accent:#1E4D8B; --accent-soft:#E3ECF7;
    --pick:#1F6F50; --pick-soft:#DFF0E7;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --ground:#0F1418; --surface:#171E25; --surface-2:#1E262E;
      --ink:#E4E9EE; --ink-2:#C3CCD5; --muted:#97A3AF;
      --rule:#2A343E; --rule-strong:#3D4956;
      --accent:#7FB0EE; --accent-soft:#1B2D42;
      --pick:#72C39C; --pick-soft:#16302A;
    }
  }
  :root[data-theme="dark"] {
    --ground:#0F1418; --surface:#171E25; --surface-2:#1E262E;
    --ink:#E4E9EE; --ink-2:#C3CCD5; --muted:#97A3AF;
    --rule:#2A343E; --rule-strong:#3D4956;
    --accent:#7FB0EE; --accent-soft:#1B2D42;
    --pick:#72C39C; --pick-soft:#16302A;
  }
  * { box-sizing:border-box; }
  body { background:var(--ground); color:var(--ink); font-family:"IBM Plex Sans",system-ui,sans-serif; font-size:15px; line-height:1.55; }
  .page { max-width:1180px; margin:0 auto; padding:28px 20px 72px; }
  h1,h2,h3 { font-family:"IBM Plex Sans Condensed","Arial Narrow",sans-serif; margin:0; text-wrap:balance; }
  h1 { font-size:30px; font-weight:700; line-height:1.1; }
  h2 { font-size:19px; font-weight:600; }
  p { margin:0; }
  .eyebrow { font-size:12px; font-weight:600; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); }

  header.top { border-bottom:2px solid var(--ink); padding-bottom:18px; margin-bottom:22px; }
  header.top p { color:var(--ink-2); margin-top:8px; max-width:70ch; }

  .bar { display:flex; align-items:center; gap:14px; flex-wrap:wrap; margin:18px 0 12px; }
  .track { flex:1; min-width:180px; height:6px; background:var(--rule); border-radius:3px; overflow:hidden; }
  .track > i { display:block; height:100%; background:var(--accent); width:0%; transition:width .25s ease; }
  .count { font-variant-numeric:tabular-nums; color:var(--muted); font-size:13px; white-space:nowrap; }

  .brief { border:1px solid var(--rule-strong); background:var(--surface); padding:14px 16px; margin-bottom:16px; }
  .brief h2 { margin-bottom:8px; }
  .brief pre { margin:0; white-space:pre-wrap; word-break:break-word; font-family:inherit; font-size:14px; color:var(--ink-2); max-height:230px; overflow-y:auto; }

  .pair { display:grid; grid-template-columns:1fr 1fr; gap:16px; }
  .draft { border:1px solid var(--rule-strong); background:var(--surface); display:flex; flex-direction:column; min-width:0; }
  .draft > .hd { padding:10px 14px; border-bottom:1px solid var(--rule); background:var(--surface-2); font-family:"IBM Plex Sans Condensed",sans-serif; font-weight:600; font-size:16px; }
  .draft > pre { margin:0; padding:14px; white-space:pre-wrap; word-break:break-word; font-family:inherit; font-size:14.5px; max-height:52vh; overflow-y:auto; }
  .draft.chosen { border-color:var(--pick); box-shadow:inset 0 0 0 2px var(--pick); }
  .draft.chosen > .hd { background:var(--pick-soft); color:var(--pick); }

  .choices { display:flex; gap:10px; flex-wrap:wrap; margin-top:18px; }
  button { font:inherit; font-weight:600; padding:11px 18px; border:1px solid var(--rule-strong); background:var(--surface); color:var(--ink); border-radius:4px; cursor:pointer; }
  button:hover { border-color:var(--accent); color:var(--accent); }
  button:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
  button[disabled] { opacity:.45; cursor:default; }
  button.nav { font-weight:500; color:var(--muted); }
  .status { margin-top:14px; font-size:13.5px; color:var(--muted); min-height:1.4em; }
  .done { border:1px solid var(--pick); background:var(--pick-soft); color:var(--pick); padding:14px 16px; margin-top:18px; font-weight:500; }
  [hidden] { display:none !important; }
  @media (max-width:820px) { .pair { grid-template-columns:1fr; } .draft > pre { max-height:38vh; } }
</style>

<div class="page">
  <header class="top">
    <div class="eyebrow">A47 Newsroom · model assessment · blind check</div>
    <h1 style="margin-top:6px">Which draft reads better?</h1>
    <p>Ten pairs. Each was written from the same brief by two different AI models, and which side is
    which is hidden — from you and from the page. Pick the one you would rather publish. This is the
    check on the automated scoring: if your picks match it, the scores can be trusted for the drafts
    nobody read. There is no wrong answer and you can change any pick.</p>
  </header>

  <div class="bar">
    <div class="track"><i id="fill"></i></div>
    <div class="count" id="count">Pair 1 of ${shown.length}</div>
    <button class="nav" id="prev" type="button">Back</button>
    <button class="nav" id="next" type="button">Skip</button>
  </div>

  <section class="brief">
    <h2>The brief both drafts were given</h2>
    <pre id="brief"></pre>
  </section>

  <div class="pair">
    <article class="draft" id="d-left"><div class="hd">Draft A</div><pre id="left"></pre></article>
    <article class="draft" id="d-right"><div class="hd">Draft B</div><pre id="right"></pre></article>
  </div>

  <div class="choices">
    <button type="button" data-pick="left">A is better</button>
    <button type="button" data-pick="tie">About the same</button>
    <button type="button" data-pick="right">B is better</button>
  </div>
  <p class="status" id="status"></p>
  <div class="done" id="done" hidden>All ten answered. Nothing else to do — the results are saved and
  will be compared against the automated scoring.</div>
</div>

<script>
const PAIRS = ${embed(shown)};
const picks = {};
/** Picks made before the storage grant resolved, flushed when it does. */
const pending = {};
let i = 0, db = null;

const el = (id) => document.getElementById(id);
function render() {
  const p = PAIRS[i];
  el('brief').textContent = p.brief;
  el('left').textContent = p.left;
  el('right').textContent = p.right;
  el('count').textContent = 'Pair ' + (i + 1) + ' of ' + PAIRS.length;
  el('fill').style.width = (Object.keys(picks).length / PAIRS.length * 100) + '%';
  const chosen = picks[p.pairId];
  el('d-left').classList.toggle('chosen', chosen === 'left');
  el('d-right').classList.toggle('chosen', chosen === 'right');
  el('prev').disabled = i === 0;
  el('next').disabled = i >= PAIRS.length - 1;
  el('status').textContent = chosen
    ? (chosen === 'tie' ? 'Saved: about the same.' : 'Saved: Draft ' + (chosen === 'left' ? 'A' : 'B') + '.')
    : '';
  el('done').hidden = Object.keys(picks).length < PAIRS.length;
}

async function save(pairId, choice) {
  // Answered before the storage grant resolved. Queue it rather than drop it: the page renders
  // immediately by design, so the FIRST pair is the one most likely to land in that window, and a
  // silently discarded pick still lights up the "all ten answered" banner from the in-memory map.
  if (!db) { pending[pairId] = choice; return; }
  try {
    await db.doc('picks/' + pairId).set({ pairId, choice, answeredAt: new Date().toISOString() });
  } catch (e) {
    el('status').textContent = 'Pick recorded on screen, but saving failed. Tell Claude which ones you picked.';
  }
}

document.querySelectorAll('[data-pick]').forEach((b) => {
  b.addEventListener('click', () => {
    const p = PAIRS[i];
    picks[p.pairId] = b.dataset.pick;
    render();
    save(p.pairId, b.dataset.pick);
    if (i < PAIRS.length - 1) { i += 1; setTimeout(render, 180); }
  });
});
el('prev').addEventListener('click', () => { if (i > 0) { i -= 1; render(); } });
el('next').addEventListener('click', () => { if (i < PAIRS.length - 1) { i += 1; render(); } });

render();

// Storage lights up when the viewer grants it; the page is fully usable before that resolves.
Promise.resolve(window.claude && window.claude.use ? window.claude.use('db') : null).then(async (ns) => {
  db = ns;
  if (!db) { el('status').textContent = 'Saving is unavailable in this view — your picks stay on screen only.'; return; }
  try {
    const snap = await db.collection('picks').get();
    snap.docs.forEach((d) => { const v = d.data(); if (v && v.pairId) picks[v.pairId] = v.choice; });
    render();
  } catch (e) { /* nothing saved yet */ }
  // Flush anything answered while we were waiting. AFTER the merge above, so a pick made on this
  // visit wins over an older stored one for the same pair.
  for (const pairId of Object.keys(pending)) {
    const choice = pending[pairId];
    delete pending[pairId];
    picks[pairId] = choice;
    await save(pairId, choice);
  }
  render();
});
</script>
`
  writeFileSync(out, html)
  console.log(`[review-page] ${shown.length} pairs → ${out}`)
  console.log(`[review-page] candidate ${pack.candidate} vs baseline ${pack.baseline}; truth stays in review-pack.json`)
}

main()
