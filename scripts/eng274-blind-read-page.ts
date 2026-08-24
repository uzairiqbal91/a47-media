/**
 * ENG-274 — render the blind reading packet as a working page.
 *
 *   npx tsx scripts/eng274-blind-read-page.ts scripts/evidence/2026-08-09-eng274-blind-read-packet.json <out.html>
 *
 * The packet is 68 decisions across 18 items. A flat document makes the reader hold "where am I" in
 * their head; this page keeps the count on screen, persists every mark to localStorage so the read
 * survives a closed tab, and emits a paste-able summary at the end. Generated from the blind JSON —
 * the page never sees an arm or a claim-check verdict, so the read stays blind by construction.
 *
 * Palette and type follow the project's own system (the design tokens and component contract): cream ground, ink text, rust as the
 * only saturated accent, hairline rules, 6px radius, flat with no shadows. Fraunces/Inter are not
 * loadable under the artifact CSP without inlining a face, so the stacks below stand in for them —
 * a serif with the same editorial weight, and the system UI sans.
 */
import { readFileSync, writeFileSync } from 'node:fs'

interface Nomination {
  quote: string
  type: string
  why: string
  verbatim: boolean
  closest: string
  overlap: number
}
interface Item {
  item: number
  shortId: string
  angle: string
  bodyChars: number
  evidenceChars: number
  localiserFailed: boolean
  nominations: Nomination[]
}

const [, , jsonPath, outPath] = process.argv
if (!jsonPath || !outPath) throw new Error('usage: eng274-blind-read-page.ts <blind-packet.json> <out.html>')

const data = JSON.parse(readFileSync(jsonPath, 'utf8')) as { items: Item[]; localiserModel: string }
const totalDecisions = data.items.reduce((n, i) => n + i.nominations.length, 0) + data.items.length

// `</script` is the only sequence that can break out of a JSON script block.
const payload = JSON.stringify(data).replace(/</g, '\\u003c')

const html = `<title>ENG-274 — blind read of the claim-check refusals</title>
<style>
  /* Complete LIGHT palette on bare :root — the un-stamped "system" state resolves from here. */
  :root {
    --ground:#F9FAFB; --surface:#FFFFFF; --sunken:#F2F4F6;
    --ink:#1A1A1A; --ink-soft:#5A6069; --ink-faint:#878E97;
    --rule:#E2E5E9; --rule-strong:#CBD1D8;
    --rust:#B8451E; --rust-wash:rgba(184,69,30,.08);
    --good:#2F6B4F; --good-wash:rgba(47,107,79,.10);
    --unsure:#6B7076; --unsure-wash:rgba(107,112,118,.10);
    --display:'Iowan Old Style','Palatino Linotype',Palatino,Georgia,'Times New Roman',serif;
    --body:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;
    --mono:ui-monospace,'SF Mono',SFMono-Regular,Menlo,Consolas,monospace;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --ground:#121417; --surface:#191C20; --sunken:#15171A;
      --ink:#ECEEF1; --ink-soft:#9BA3AC; --ink-faint:#787F87;
      --rule:#2A2E34; --rule-strong:#3A4048;
      --rust:#E0704A; --rust-wash:rgba(224,112,74,.13);
      --good:#5FA482; --good-wash:rgba(95,164,130,.14);
      --unsure:#858C94; --unsure-wash:rgba(133,140,148,.14);
    }
  }
  :root[data-theme="dark"] {
    --ground:#121417; --surface:#191C20; --sunken:#15171A;
    --ink:#ECEEF1; --ink-soft:#9BA3AC; --ink-faint:#787F87;
    --rule:#2A2E34; --rule-strong:#3A4048;
    --rust:#E0704A; --rust-wash:rgba(224,112,74,.13);
    --good:#5FA482; --good-wash:rgba(95,164,130,.14);
    --unsure:#858C94; --unsure-wash:rgba(133,140,148,.14);
  }

  * { box-sizing:border-box; }
  body {
    margin:0; background:var(--ground); color:var(--ink);
    font-family:var(--body); font-size:16px; line-height:1.6;
    -webkit-font-smoothing:antialiased;
  }

  /* ── the standing counter ─────────────────────────────────────────────── */
  .bar {
    position:sticky; top:0; z-index:10; background:var(--surface);
    border-bottom:1px solid var(--rule);
  }
  .bar-in {
    max-width:880px; margin:0 auto; padding:10px 24px;
    display:flex; align-items:center; gap:16px; flex-wrap:wrap;
  }
  .bar-title {
    font-family:var(--display); font-size:15px; font-weight:600; margin:0;
    white-space:nowrap;
  }
  .count {
    font-family:var(--mono); font-size:13px; font-variant-numeric:tabular-nums;
    color:var(--ink-soft); margin-left:auto;
  }
  .count b { color:var(--ink); font-weight:600; }
  .track { height:2px; background:var(--rule); position:relative; }
  .fill { height:2px; background:var(--rust); width:0%; }
  @media (prefers-reduced-motion: no-preference) { .fill { transition:width .25s ease; } }

  main { max-width:880px; margin:0 auto; padding:40px 24px 96px; }

  h1 {
    font-family:var(--display); font-weight:600; font-size:clamp(28px,4.4vw,38px);
    line-height:1.15; letter-spacing:-.01em; margin:0 0 8px; text-wrap:balance;
  }
  .sub { color:var(--ink-soft); font-size:17px; margin:0 0 32px; max-width:62ch; }

  .brief { border:1px solid var(--rule); border-radius:6px; background:var(--surface); padding:22px 24px; margin-bottom:14px; }
  .brief h2 { font-family:var(--display); font-size:17px; font-weight:600; margin:0 0 10px; }
  .brief p { margin:0 0 10px; max-width:66ch; color:var(--ink-soft); }
  .brief p:last-child { margin-bottom:0; }
  .brief strong { color:var(--ink); }
  .brief ol { margin:0 0 10px; padding-left:22px; color:var(--ink-soft); max-width:66ch; }
  .brief li { margin-bottom:5px; }

  .flag {
    border:1px solid var(--rust); border-left-width:3px; border-radius:6px;
    background:var(--rust-wash); padding:16px 20px; margin-bottom:36px;
  }
  .flag p { margin:0; max-width:66ch; }
  .flag b { color:var(--rust); }

  /* ── an item ──────────────────────────────────────────────────────────── */
  .item { border-top:1px solid var(--rule-strong); padding-top:30px; margin-top:44px; }
  .item-head { display:flex; align-items:baseline; gap:12px; margin-bottom:6px; flex-wrap:wrap; }
  .item-n { font-family:var(--mono); font-size:12px; letter-spacing:.09em; text-transform:uppercase; color:var(--rust); font-weight:600; }
  .item-id { font-family:var(--mono); font-size:12px; color:var(--ink-faint); }
  .angle { font-family:var(--display); font-size:21px; font-weight:600; line-height:1.28; margin:0 0 6px; text-wrap:balance; }
  .sizes { font-family:var(--mono); font-size:12px; color:var(--ink-faint); font-variant-numeric:tabular-nums; margin-bottom:22px; }

  .nom { margin:0 0 26px; }
  .nom-head { display:flex; align-items:center; gap:10px; margin-bottom:12px; flex-wrap:wrap; }
  .tag {
    font-family:var(--mono); font-size:11px; letter-spacing:.07em; text-transform:uppercase;
    border:1px solid var(--rule-strong); border-radius:4px; padding:2px 7px; color:var(--ink-soft);
  }
  .warn { border-color:var(--rust); color:var(--rust); }

  .claim {
    border-left:3px solid var(--rust); padding:2px 0 2px 18px; margin:0 0 12px;
    font-size:17px; max-width:66ch;
  }
  .why { color:var(--ink-soft); font-size:14px; margin:0 0 14px; max-width:66ch; }
  .why em { color:var(--ink-faint); font-style:normal; }

  .ev-label {
    font-family:var(--mono); font-size:11px; letter-spacing:.07em; text-transform:uppercase;
    color:var(--ink-faint); margin-bottom:6px;
  }
  .ev {
    background:var(--sunken); border:1px solid var(--rule); border-radius:6px;
    padding:14px 16px; font-size:14px; line-height:1.65; color:var(--ink-soft);
    max-width:none; overflow-x:auto;
  }
  .ev.none { color:var(--ink-faint); font-style:italic; }

  .note {
    border:1px solid var(--rule); border-left:3px solid var(--rule-strong); border-radius:6px;
    background:var(--sunken); padding:14px 18px; margin:0 0 20px; font-size:14px; color:var(--ink-soft);
    max-width:66ch;
  }
  .note b { color:var(--ink); }

  /* ── the marks ────────────────────────────────────────────────────────── */
  .marks { display:flex; gap:8px; margin-top:14px; flex-wrap:wrap; }
  .marks.item-marks { margin-top:18px; }
  button.mark {
    font-family:var(--body); font-size:13px; font-weight:500; cursor:pointer;
    background:var(--surface); color:var(--ink-soft);
    border:1px solid var(--rule-strong); border-radius:6px; padding:7px 14px;
  }
  button.mark:hover { border-color:var(--ink-faint); color:var(--ink); }
  button.mark:focus-visible { outline:2px solid var(--rust); outline-offset:2px; }
  button.mark[aria-pressed="true"] { font-weight:600; }
  button.mark[aria-pressed="true"][data-v="good"] { color:var(--good); border-color:var(--good); background:var(--good-wash); }
  button.mark[aria-pressed="true"][data-v="bad"] { color:var(--rust); border-color:var(--rust); background:var(--rust-wash); }
  button.mark[aria-pressed="true"][data-v="unsure"] { color:var(--unsure); border-color:var(--unsure); background:var(--unsure-wash); }

  .verdict-label { font-family:var(--mono); font-size:11px; letter-spacing:.07em; text-transform:uppercase; color:var(--ink-faint); }

  /* ── the finish ───────────────────────────────────────────────────────── */
  .finish { border-top:1px solid var(--rule-strong); margin-top:52px; padding-top:30px; }
  .finish h2 { font-family:var(--display); font-size:22px; font-weight:600; margin:0 0 10px; }
  .actions { display:flex; gap:10px; flex-wrap:wrap; margin:18px 0; }
  button.act {
    font-family:var(--body); font-size:14px; font-weight:600; cursor:pointer;
    background:var(--rust); color:#fff; border:1px solid var(--rust);
    border-radius:6px; padding:10px 18px;
  }
  button.act.ghost { background:transparent; color:var(--ink-soft); border-color:var(--rule-strong); font-weight:500; }
  button.act:focus-visible { outline:2px solid var(--rust); outline-offset:2px; }
  textarea {
    width:100%; min-height:220px; font-family:var(--mono); font-size:12.5px; line-height:1.6;
    background:var(--sunken); color:var(--ink); border:1px solid var(--rule); border-radius:6px;
    padding:14px; resize:vertical;
  }
  .said { font-family:var(--mono); font-size:12px; color:var(--good); min-height:16px; }
</style>

<div class="bar">
  <div class="bar-in">
    <p class="bar-title">ENG-274 · blind read</p>
    <span class="count"><b id="done">0</b> of ${totalDecisions} marked</span>
  </div>
  <div class="track"><div class="fill" id="fill"></div></div>
</div>

<main>
  <h1>Which of these refusals were right?</h1>
  <p class="sub">The publish gate refuses about 46% of live client articles. Nobody knows how many of those refusals are correct — and four attempts to settle it by script produced more false findings than true ones. This is the read that decides it.</p>

  <div class="flag">
    <p><b>Some of these articles were refused and some were published.</b> You cannot tell which, and that is deliberate — knowing the verdict makes a reader find fault where the machine did. The answers are in <span style="font-family:var(--mono);font-size:13px">2026-08-09-eng274-blind-read-key.json</span>, which this page does not contain. Read first, open it after.</p>
  </div>

  <div class="brief">
    <h2>How to mark each one</h2>
    <p>Each article lists up to three <strong>nominated</strong> claims — a model's guess at what an auditor might object to. <strong>The nominations are not findings.</strong> Several will be wrong.</p>
    <ol>
      <li>Read the claim from the article.</li>
      <li>Read the closest evidence passage found. It is a <strong>search result, not a verdict</strong> — a weak match can mean the evidence sits elsewhere in the sources, not that the claim is unsupported.</li>
      <li>Mark the claim <strong>Supported</strong>, <strong>Not supported</strong>, or <strong>Can't tell</strong>.</li>
      <li>Then mark the article: would you have published it?</li>
    </ol>
    <p>Rounding is not a defect — "past $64,000" against evidence saying $64,103 is fair. A claim the evidence supports in different words is supported.</p>
    <p>Your marks save in this browser as you go, so you can close the tab and come back. "Copy my marks" at the bottom gives you a block to paste back to me.</p>
  </div>

  <div id="items"></div>

  <div class="finish">
    <h2>Done?</h2>
    <p class="sub" style="margin-bottom:0">Copy your marks and paste them back — I'll score them against the gate's own verdicts and tell you the false-flag rate.</p>
    <div class="actions">
      <button class="act" id="copy">Copy my marks</button>
      <button class="act ghost" id="reset">Clear all marks</button>
    </div>
    <p class="said" id="said"></p>
    <textarea id="out" readonly placeholder="Your marks appear here when you press Copy."></textarea>
  </div>
</main>

<script type="application/json" id="data">${payload}</script>
<script>
(function(){
  var data = JSON.parse(document.getElementById('data').textContent);
  var KEY = 'eng274-blind-read-v1';
  var marks = {};
  try { marks = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { marks = {}; }

  var TOTAL = ${totalDecisions};
  var esc = function(s){
    return String(s == null ? '' : s)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
      .replace(/"/g,'&quot;');
  };

  function buttons(id, labels){
    var h = '<div class="marks' + (id.indexOf('item:') === 0 ? ' item-marks' : '') + '" role="group">';
    for (var i = 0; i < labels.length; i++){
      h += '<button class="mark" type="button" data-id="' + esc(id) + '" data-v="' + labels[i][0] +
           '" aria-pressed="false">' + esc(labels[i][1]) + '</button>';
    }
    return h + '</div>';
  }

  var CLAIM_LABELS = [['good','Supported'],['bad','Not supported'],['unsure',"Can't tell"]];
  var ITEM_LABELS  = [['good','Would publish'],['bad','Would block'],['unsure',"Can't tell"]];

  var html = '';
  data.items.forEach(function(it){
    html += '<section class="item">';
    html += '<div class="item-head"><span class="item-n">Article ' + it.item + '</span>' +
            '<span class="item-id">' + esc(it.shortId) + '</span></div>';
    html += '<h2 class="angle">' + esc(it.angle) + '</h2>';
    html += '<p class="sizes">' + it.bodyChars.toLocaleString() + ' characters of article · ' +
            it.evidenceChars.toLocaleString() + ' characters of evidence</p>';

    if (it.localiserFailed) {
      html += '<div class="note"><b>The nominator failed on this article</b> — no parseable response, so no ' +
              'claims were nominated. That is an instrument failure, not a clean article. Do not mark it clean ' +
              'on this basis.</div>';
    } else if (!it.nominations.length) {
      html += '<div class="note"><b>Nothing nominated.</b> The nominator found no claim to object to. That is ' +
              'weaker than a clean bill of health — it means one model saw nothing, not that nothing is there.</div>';
    }

    it.nominations.forEach(function(n, j){
      var id = 'claim:' + it.item + '.' + (j+1);
      html += '<div class="nom">';
      html += '<div class="nom-head"><span class="tag">' + esc(n.type) + '</span>';
      if (!n.verbatim) html += '<span class="tag warn">not verbatim</span>';
      html += '</div>';
      if (!n.verbatim) {
        html += '<div class="note"><b>This sentence does not appear in the article as written</b> — the nominator ' +
                'paraphrased it. Treat the nomination as unreliable. It is shown rather than hidden so the packet ' +
                'is not silently filtered.</div>';
      }
      html += '<blockquote class="claim">' + esc(n.quote) + '</blockquote>';
      html += '<p class="why"><em>Nominator\\'s reason:</em> ' + esc(n.why) + '</p>';
      html += '<p class="ev-label">Closest evidence passage · ' + Math.round(n.overlap * 100) +
              '% word overlap · a search result, not a verdict</p>';
      html += n.closest
        ? '<div class="ev">…' + esc(n.closest) + '…</div>'
        : '<div class="ev none">No passage retrieved. This does not mean the evidence is absent.</div>';
      html += buttons(id, CLAIM_LABELS);
      html += '</div>';
    });

    html += '<p class="verdict-label">Your verdict on article ' + it.item + '</p>';
    html += buttons('item:' + it.item, ITEM_LABELS);
    html += '</section>';
  });
  document.getElementById('items').innerHTML = html;

  function paint(){
    var btns = document.querySelectorAll('button.mark');
    for (var i = 0; i < btns.length; i++){
      var b = btns[i];
      b.setAttribute('aria-pressed', marks[b.dataset.id] === b.dataset.v ? 'true' : 'false');
    }
    var n = Object.keys(marks).length;
    document.getElementById('done').textContent = n;
    document.getElementById('fill').style.width = (TOTAL ? (n / TOTAL * 100) : 0) + '%';
  }

  document.getElementById('items').addEventListener('click', function(e){
    var b = e.target.closest('button.mark');
    if (!b) return;
    if (marks[b.dataset.id] === b.dataset.v) delete marks[b.dataset.id];
    else marks[b.dataset.id] = b.dataset.v;
    try { localStorage.setItem(KEY, JSON.stringify(marks)); } catch (err) {}
    paint();
  });

  var WORD = { good:'SUPPORTED', bad:'NOT_SUPPORTED', unsure:'CANT_TELL' };
  var IWORD = { good:'PUBLISH', bad:'BLOCK', unsure:'CANT_TELL' };

  document.getElementById('copy').addEventListener('click', function(){
    var lines = ['ENG-274 blind read — marks (' + Object.keys(marks).length + ' of ' + TOTAL + ')'];
    data.items.forEach(function(it){
      var row = ['Article ' + it.item + ' (' + it.shortId + '): ' +
                 (marks['item:' + it.item] ? IWORD[marks['item:' + it.item]] : '—')];
      it.nominations.forEach(function(n, j){
        var k = 'claim:' + it.item + '.' + (j+1);
        row.push('  ' + it.item + '.' + (j+1) + ' ' + n.type + ': ' + (marks[k] ? WORD[marks[k]] : '—'));
      });
      lines.push(row.join('\\n'));
    });
    var text = lines.join('\\n');
    document.getElementById('out').value = text;
    var said = document.getElementById('said');
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(function(){ said.textContent = 'Copied. Paste it back to me.'; },
        function(){ said.textContent = 'Select the text below and copy it.'; });
    } else {
      said.textContent = 'Select the text below and copy it.';
    }
  });

  document.getElementById('reset').addEventListener('click', function(){
    if (!confirm('Clear every mark on this page? This cannot be undone.')) return;
    marks = {};
    try { localStorage.removeItem(KEY); } catch (err) {}
    document.getElementById('out').value = '';
    document.getElementById('said').textContent = 'Cleared.';
    paint();
  });

  paint();
})();
</script>
`

writeFileSync(outPath, html)
console.log(`page → ${outPath}  (${data.items.length} articles, ${totalDecisions} decisions, ${html.length.toLocaleString()} bytes)`)
