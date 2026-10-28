/* GENERATED from tokens/a47.tokens.json by scripts/tokens/build-tokens.ts — Figma sync for A47 New Direction (EqAXCLtFdZJ3NY6hgVVzaI).
   Do not edit: change the JSON and run `npm run tokens:build`. `npm run tokens:check` fails on a hand edit.
   Run this whole file with the Figma MCP use_figma tool. It writes each token into its collection's first mode, sets
   the WEB code syntax, then reads every variable back and returns the differences (empty = in sync).
   Set DRY_RUN to true to only report. Variables in Figma that the JSON doesn't name are listed, never deleted. */
const DRY_RUN = false;
const TOKENS = [
 {"collection":"A47 / Space","name":"space/4","type":"FLOAT","value":4,"web":"4px"},
 {"collection":"A47 / Space","name":"space/8","type":"FLOAT","value":8,"web":"8px"},
 {"collection":"A47 / Space","name":"space/12","type":"FLOAT","value":12,"web":"12px"},
 {"collection":"A47 / Space","name":"space/16","type":"FLOAT","value":16,"web":"16px"},
 {"collection":"A47 / Space","name":"space/24","type":"FLOAT","value":24,"web":"24px"},
 {"collection":"A47 / Space","name":"space/32","type":"FLOAT","value":32,"web":"32px"},
 {"collection":"A47 / Space","name":"space/48","type":"FLOAT","value":48,"web":"48px"},
 {"collection":"A47 / Space","name":"space/64","type":"FLOAT","value":64,"web":"64px"},
 {"collection":"A47 / Theme","name":"font/body","type":"STRING","value":"Inter"},
 {"collection":"A47 / Theme","name":"motion/duration/fast","type":"FLOAT","value":120,"web":"var(--motion-fast)"},
 {"collection":"A47 / Theme","name":"motion/duration/base","type":"FLOAT","value":200,"web":"var(--motion-base)"},
 {"collection":"A47 / Theme","name":"motion/duration/slow","type":"FLOAT","value":320,"web":"var(--motion-slow)"},
 {"collection":"A47 / Theme","name":"motion/ease/out","type":"STRING","value":"cubic-bezier(0.23, 1, 0.32, 1)","web":"var(--ease-out)"},
 {"collection":"A47 / Theme","name":"motion/ease/in-out","type":"STRING","value":"cubic-bezier(0.77, 0, 0.175, 1)","web":"var(--ease-in-out)"},
 {"collection":"A47 / Theme","name":"surface/background","type":"COLOR","value":{"r":0.9686,"g":0.9725,"b":0.9765,"a":1},"web":"hsl(var(--background))"},
 {"collection":"A47 / Theme","name":"surface/panel","type":"COLOR","value":{"r":1,"g":1,"b":1,"a":1},"web":"hsl(var(--card))"},
 {"collection":"A47 / Theme","name":"surface/field","type":"COLOR","value":{"r":0.9333,"g":0.9412,"b":0.949,"a":1},"web":"hsl(var(--muted))"},
 {"collection":"A47 / Theme","name":"surface/stage","type":"COLOR","value":{"r":0.1412,"g":0.1412,"b":0.1412,"a":1},"web":"hsl(var(--stage))"},
 {"collection":"A47 / Theme","name":"surface/stage-deep","type":"COLOR","value":{"r":0.1412,"g":0.1412,"b":0.1412,"a":1},"alias":"surface/stage","web":"hsl(var(--stage-deep))"},
 {"collection":"A47 / Theme","name":"surface/stage-mesh","type":"COLOR","value":{"r":0.3608,"g":0.4,"b":0.4392,"a":1},"web":"hsl(var(--stage-mesh))"},
 {"collection":"A47 / Theme","name":"surface/stage-raised","type":"COLOR","value":{"r":0.0784,"g":0.0784,"b":0.0784,"a":1},"web":"hsl(var(--stage-card))"},
 {"collection":"A47 / Theme","name":"surface/stage-control","type":"COLOR","value":{"r":0.9686,"g":0.9725,"b":0.9765,"a":0.14},"web":"hsl(var(--stage-control))"},
 {"collection":"A47 / Theme","name":"surface/overlay","type":"COLOR","value":{"r":0,"g":0,"b":0,"a":0.6},"web":"hsl(var(--overlay))"},
 {"collection":"A47 / Theme","name":"text/primary","type":"COLOR","value":{"r":0.1412,"g":0.1412,"b":0.1412,"a":1},"web":"hsl(var(--foreground))"},
 {"collection":"A47 / Theme","name":"text/muted","type":"COLOR","value":{"r":0.3725,"g":0.3882,"b":0.4078,"a":1},"web":"hsl(var(--muted-foreground))"},
 {"collection":"A47 / Theme","name":"text/placeholder","type":"COLOR","value":{"r":0.4118,"g":0.4275,"b":0.4471,"a":1},"web":"hsl(var(--placeholder))"},
 {"collection":"A47 / Theme","name":"text/on-stage","type":"COLOR","value":{"r":0.9686,"g":0.9725,"b":0.9765,"a":1},"web":"hsl(var(--stage-foreground))"},
 {"collection":"A47 / Theme","name":"text/on-stage-muted","type":"COLOR","value":{"r":0.9686,"g":0.9725,"b":0.9765,"a":0.72},"web":"hsl(var(--stage-muted))"},
 {"collection":"A47 / Theme","name":"text/on-action","type":"COLOR","value":{"r":1,"g":1,"b":1,"a":1},"web":"hsl(var(--primary-foreground))"},
 {"collection":"A47 / Theme","name":"border/default","type":"COLOR","value":{"r":0.8863,"g":0.898,"b":0.9137,"a":1},"web":"hsl(var(--border))"},
 {"collection":"A47 / Theme","name":"border/control","type":"COLOR","value":{"r":0.549,"g":0.5686,"b":0.5961,"a":1},"web":"hsl(var(--input))"},
 {"collection":"A47 / Theme","name":"border/on-stage","type":"COLOR","value":{"r":0.9686,"g":0.9725,"b":0.9765,"a":0.08},"web":"hsl(var(--stage-border))"},
 {"collection":"A47 / Theme","name":"border/on-stage-control","type":"COLOR","value":{"r":0.9686,"g":0.9725,"b":0.9765,"a":0.4},"web":"hsl(var(--stage-input))"},
 {"collection":"A47 / Theme","name":"action/primary","type":"COLOR","value":{"r":0.5922,"g":0.1922,"b":0.149,"a":1},"web":"hsl(var(--primary-dark))"},
 {"collection":"A47 / Theme","name":"action/primary-hover","type":"COLOR","value":{"r":0.1412,"g":0.1412,"b":0.1412,"a":1},"web":"hsl(var(--secondary))"},
 {"collection":"A47 / Theme","name":"accent/brand","type":"COLOR","value":{"r":0.5922,"g":0.1922,"b":0.149,"a":1},"web":"hsl(var(--primary))"},
 {"collection":"A47 / Theme","name":"accent/wash","type":"COLOR","value":{"r":0.5922,"g":0.1922,"b":0.149,"a":0.08},"web":"hsl(var(--accent))"},
 {"collection":"A47 / Theme","name":"accent/on-stage","type":"COLOR","value":{"r":0.851,"g":0.451,"b":0.3725,"a":1},"web":"hsl(var(--stage-accent))"},
 {"collection":"A47 / Theme","name":"focus/ring","type":"COLOR","value":{"r":0.5922,"g":0.1922,"b":0.149,"a":1},"web":"hsl(var(--ring))"},
 {"collection":"A47 / Theme","name":"status/destructive","type":"COLOR","value":{"r":0.7059,"g":0.1373,"b":0.0941,"a":1},"web":"hsl(var(--destructive))"},
 {"collection":"A47 / Theme","name":"status/destructive-on-stage","type":"COLOR","value":{"r":0.9765,"g":0.4392,"b":0.4,"a":1},"web":"hsl(var(--stage-destructive))"},
 {"collection":"A47 / Theme","name":"status/success","type":"COLOR","value":{"r":0.0235,"g":0.4627,"b":0.2784,"a":1},"web":"hsl(var(--success))"},
 {"collection":"A47 / Theme","name":"status/success-on-stage","type":"COLOR","value":{"r":0.2784,"g":0.8039,"b":0.5373,"a":1},"web":"hsl(var(--stage-success))"},
 {"collection":"A47 / Theme","name":"status/warning","type":"COLOR","value":{"r":0.7098,"g":0.2784,"b":0.0314,"a":1},"web":"hsl(var(--warning))"},
 {"collection":"A47 / Theme","name":"status/warning-on-stage","type":"COLOR","value":{"r":0.9922,"g":0.6902,"b":0.1333,"a":1},"web":"hsl(var(--stage-warning))"},
 {"collection":"A47 / Theme","name":"chart/1","type":"COLOR","value":{"r":0.1647,"g":0.4706,"b":0.8392,"a":1},"web":"hsl(var(--chart-1))"},
 {"collection":"A47 / Theme","name":"chart/2","type":"COLOR","value":{"r":0.9294,"g":0.6314,"b":0,"a":1},"web":"hsl(var(--chart-2))"},
 {"collection":"A47 / Theme","name":"chart/3","type":"COLOR","value":{"r":0.1059,"g":0.6863,"b":0.4784,"a":1},"web":"hsl(var(--chart-3))"},
 {"collection":"A47 / Theme","name":"chart/4","type":"COLOR","value":{"r":0.3843,"g":0.3137,"b":0.8392,"a":1},"web":"hsl(var(--chart-4))"},
 {"collection":"A47 / Theme","name":"chart/5","type":"COLOR","value":{"r":0.8353,"g":0.3176,"b":0.5059,"a":1},"web":"hsl(var(--chart-5))"},
 {"collection":"A47 / Theme","name":"chart/6","type":"COLOR","value":{"r":0.0549,"g":0.5608,"b":0.6392,"a":1},"web":"hsl(var(--chart-6))"},
 {"collection":"A47 / Theme","name":"chart/other","type":"COLOR","value":{"r":0.7216,"g":0.7412,"b":0.7647,"a":1},"web":"hsl(var(--chart-other))"},
 {"collection":"A47 / Theme","name":"port/text","type":"COLOR","value":{"r":0.6588,"g":0.7529,"b":0.7922,"a":1},"web":"hsl(var(--port-text))"},
 {"collection":"A47 / Theme","name":"port/image","type":"COLOR","value":{"r":1,"g":0.9098,"b":0.6392,"a":1},"web":"hsl(var(--port-image))"},
 {"collection":"A47 / Theme","name":"port/video","type":"COLOR","value":{"r":0.851,"g":0.451,"b":0.3725,"a":1},"alias":"accent/on-stage","web":"hsl(var(--port-video))"},
 {"collection":"A47 / Theme","name":"port/video-text","type":"COLOR","value":{"r":0.9373,"g":0.6627,"b":0.5882,"a":1},"web":"hsl(var(--port-video-text))"},
 {"collection":"A47 / Theme","name":"sidebar/background","type":"COLOR","value":{"r":1,"g":1,"b":1,"a":1},"alias":"surface/panel","web":"hsl(var(--sidebar-background))"},
 {"collection":"A47 / Theme","name":"sidebar/foreground","type":"COLOR","value":{"r":0.3725,"g":0.3882,"b":0.4078,"a":1},"alias":"text/muted","web":"hsl(var(--sidebar-foreground))"},
 {"collection":"A47 / Theme","name":"sidebar/primary","type":"COLOR","value":{"r":0.5922,"g":0.1922,"b":0.149,"a":1},"alias":"accent/brand","web":"hsl(var(--sidebar-primary))"},
 {"collection":"A47 / Theme","name":"sidebar/accent","type":"COLOR","value":{"r":0.9333,"g":0.9412,"b":0.949,"a":1},"alias":"surface/field","web":"hsl(var(--sidebar-accent))"},
 {"collection":"A47 / Theme","name":"sidebar/border","type":"COLOR","value":{"r":0.8863,"g":0.898,"b":0.9137,"a":1},"alias":"border/default","web":"hsl(var(--sidebar-border))"},
 {"collection":"A47 / Theme","name":"opacity/node-border","type":"FLOAT","value":0.18,"web":"var(--node-border-alpha)"},
 {"collection":"A47 / Theme","name":"radius/card","type":"FLOAT","value":8,"web":"var(--radius)"},
 {"collection":"A47 / Theme","name":"radius/control","type":"FLOAT","value":8,"web":"var(--radius-control)"},
 {"collection":"A47 / Theme","name":"radius/pill","type":"FLOAT","value":999,"web":"var(--radius-pill)"},
 {"collection":"A47 / Theme","name":"font/heading","type":"STRING","value":"Fraunces","web":"var(--font-heading)"}
];

const scopesFor = (t) => t.type === 'COLOR' ? ['ALL_FILLS', 'STROKE_COLOR', 'EFFECT_COLOR'] : t.name.startsWith('opacity/') ? ['OPACITY'] : t.name.startsWith('radius/') ? ['CORNER_RADIUS'] : t.type === 'FLOAT' ? ['GAP', 'WIDTH_HEIGHT'] : ['FONT_FAMILY', 'TEXT_CONTENT'];
const close = (a, b) => Math.abs(a - b) < 0.002;
const same = (t, v) => {
  if (t.alias) return v && v.type === 'VARIABLE_ALIAS' ? v.id : false;
  if (t.type === 'COLOR') return v && 'r' in v && close(v.r, t.value.r) && close(v.g, t.value.g) && close(v.b, t.value.b) && close('a' in v ? v.a : 1, t.value.a);
  if (typeof t.value === 'number') return typeof v === 'number' && Math.abs(v - t.value) < 1e-4; // Figma stores float32
  return v === t.value;
};
const show = (v) => (v && typeof v === 'object' ? ('r' in v ? '#' + [v.r, v.g, v.b].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('').toUpperCase() + (v.a !== undefined && v.a < 1 ? ' @' + Math.round(v.a * 100) + '%' : '') : v.type === 'VARIABLE_ALIAS' ? 'alias ' + v.id : JSON.stringify(v)) : JSON.stringify(v));

const collections = await figma.variables.getLocalVariableCollectionsAsync();
const report = { written: [], created: [], codeSyntax: [], mismatches: [], extraInFigma: [] };
const all = {};
for (const c of collections) for (const id of c.variableIds) { const v = await figma.variables.getVariableByIdAsync(id); all[c.name + '::' + v.name] = { v, c }; }

for (const t of TOKENS) {
  const c = collections.find((x) => x.name === t.collection);
  if (!c) { report.mismatches.push(t.collection + ' collection missing'); continue; }
  const mode = c.modes[0].modeId;
  let entry = all[t.collection + '::' + t.name];
  if (!entry) {
    if (DRY_RUN) { report.created.push(t.name + ' (would create)'); continue; }
    const v = figma.variables.createVariable(t.name, c, t.type);
    v.scopes = scopesFor(t);
    entry = all[t.collection + '::' + t.name] = { v, c };
    report.created.push(t.name);
  }
  const v = entry.v;
  const current = v.valuesByMode[mode];
  let want = t.value;
  if (t.alias) {
    const target = all[t.collection + '::' + t.alias];
    if (!target) { report.mismatches.push(t.name + ': alias target ' + t.alias + ' missing'); continue; }
    want = { type: 'VARIABLE_ALIAS', id: target.v.id };
  }
  const ok = t.alias ? current && current.type === 'VARIABLE_ALIAS' && current.id === want.id : same(t, current);
  if (!ok) {
    report.written.push(t.name + ': ' + show(current) + ' → ' + show(want));
    if (!DRY_RUN) v.setValueForMode(mode, want);
  }
  if (t.web && (v.codeSyntax || {}).WEB !== t.web) {
    report.codeSyntax.push(t.name + ': ' + ((v.codeSyntax || {}).WEB || '—') + ' → ' + t.web);
    if (!DRY_RUN) v.setVariableCodeSyntax('WEB', t.web);
  }
}

// Read back.
const names = new Set(TOKENS.map((t) => t.collection + '::' + t.name));
for (const t of TOKENS) {
  const entry = all[t.collection + '::' + t.name];
  if (!entry) continue;
  const v = await figma.variables.getVariableByIdAsync(entry.v.id);
  const c = collections.find((x) => x.name === t.collection);
  const now = v.valuesByMode[c.modes[0].modeId];
  const ok = t.alias ? now && now.type === 'VARIABLE_ALIAS' && now.id === all[t.collection + '::' + t.alias].v.id : same(t, now);
  if (!ok && !DRY_RUN) report.mismatches.push(t.name + ': Figma ' + show(now) + ' ≠ JSON ' + show(t.value));
}
for (const key of Object.keys(all)) if (!names.has(key) && TOKENS.some((t) => key.startsWith(t.collection + '::'))) report.extraInFigma.push(key.split('::')[1]);
return { dryRun: DRY_RUN, tokens: TOKENS.length, ...report, inSync: DRY_RUN ? report.written.length + report.created.length + report.codeSyntax.length === 0 : report.mismatches.length === 0 };
