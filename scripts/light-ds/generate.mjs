// Light Design System generator.
//
// Reads src/index.css (Eshwar's Play Area — the dark look as built) and writes
// src/light-ds.css: a colour-only layer carrying the same selectors in the
// same order, each scoped to <html data-ds="light"> through :where() so it adds
// no specificity. Layout, type, spacing and copy never appear here; the light
// look can only differ from the Play Area in colour.
//
//   node scripts/light-ds/generate.mjs            regenerate src/light-ds.css
//   node scripts/light-ds/generate.mjs --report   also list what the mapping decided
//
// The palette is scripts/light-ds/tokens.json; the few rules the mapping can't
// derive are scripts/light-ds/extra.css. vite.config.ts re-runs this whenever
// index.css or either of those changes, so the light look never lags the dark.
import { createRequire } from "node:module";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");
/* postcss ships with Vite; resolve it from there so it needs no entry of its own in package.json */
const require = createRequire(join(REPO, "package.json"));
const postcss = (() => { try { return require("postcss"); } catch { return createRequire(require.resolve("vite/package.json"))("postcss"); } })();
const SRC = join(REPO, "src", "index.css");
const OUT = join(REPO, "src", "light-ds.css");
const SCOPE_ATTR = '[data-ds="light"]';
const REPORT = process.argv.includes("--report");

/* ───────── the light palette (edit tokens.json, re-run) ───────── */
const T = JSON.parse(readFileSync(join(HERE, "tokens.json"), "utf8"));

/* ───────── colour maths ───────── */
const s2l = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const l2s = (v) => { v = Math.max(0, Math.min(1, v)); return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)); };
const lum = ([r, g, b]) => 0.2126 * s2l(r) + 0.7152 * s2l(g) + 0.0722 * s2l(b);
const Lstar = (Y) => (Y <= 216 / 24389 ? (Y * 24389) / 27 : 116 * Math.cbrt(Y) - 16);
const YofL = (L) => (L > 8 ? ((L + 16) / 116) ** 3 : (L * 27) / 24389);
const contrastW = (rgb) => 1.05 / (lum(rgb) + 0.05);
const toOklab = ([r, g, b]) => {
  const R = s2l(r), G = s2l(g), B = s2l(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const fromOklab = ([L, a, b]) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return { rgb: lin.map(l2s), inGamut: lin.every((v) => v >= -0.002 && v <= 1.002) };
};
const fitGamut = (L, a, b) => { let k = 1; for (let i = 0; i < 40; i++) { const o = fromOklab([L, a * k, b * k]); if (o.inGamut) return o.rgb; k *= 0.94; } return fromOklab([L, 0, 0]).rgb; };
const hex2 = (n) => n.toString(16).padStart(2, "0");
const fmt = ([r, g, b], a) => (a >= 0.999 ? `#${hex2(r)}${hex2(g)}${hex2(b)}` : `rgba(${r}, ${g}, ${b}, ${+a.toFixed(3)})`);
const parseHex = (h) => { h = h.slice(1); if (h.length <= 4) h = [...h].map((c) => c + c).join(""); const n = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); return { rgb: n, a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 }; };
const parse = (tok) => {
  const t = tok.toLowerCase();
  if (t === "white") return { rgb: [255, 255, 255], a: 1 };
  if (t === "black") return { rgb: [0, 0, 0], a: 1 };
  if (t[0] === "#") return parseHex(t);
  const m = t.match(/rgba?\(([^)]*)\)/); if (!m) return null;
  const p = m[1].split(/[\s,/]+/).filter(Boolean);
  if (p.length < 3 || p.some((x) => /var|calc/.test(x))) return null;
  const a = p[3] == null ? 1 : p[3].endsWith("%") ? parseFloat(p[3]) / 100 : parseFloat(p[3]);
  return { rgb: p.slice(0, 3).map((x) => Math.round(parseFloat(x))), a };
};
const isNeutral = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b) <= 10;
const key = (rgb) => rgb.join(",");
const hexRgb = (h) => parseHex(h).rgb;

const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)|\b(?:white|black)\b/g;
/* ───────── the mapping ───────── */
const PIN_NEUTRAL = new Map(Object.entries(T.neutral).map(([k, v]) => [key(hexRgb(k)), hexRgb(v.light)]));
const PIN_TEXT = new Map(Object.entries(T.chromaticText).map(([k, v]) => [key(hexRgb(k)), hexRgb(v.light)]));
const mirrorNeutral = (rgb) => {
  const p = PIN_NEUTRAL.get(key(rgb)); if (p) return p;
  const v = l2s(YofL(Math.max(0, Math.min(100, 103.74 - Lstar(lum(rgb))))));
  return [v, v, v];
};
const deepenForText = (rgb) => {
  const p = PIN_TEXT.get(key(rgb)); if (p) return p;
  if (contrastW(rgb) >= 4.5) return rgb;
  let [L, a, b] = toOklab(rgb);
  for (let i = 0; i < 200; i++) { L -= 0.004; const out = fitGamut(L, a, b); if (contrastW(out) >= 4.55) return out; }
  return rgb;
};
const mirrorChromatic = (rgb) => { const [L, a, b] = toOklab(rgb); return fitGamut(Math.min(0.97, 1.03 - L), a * 0.55, b * 0.55); };

const SCRIM = /overlay|backdrop|scrim|veil/;
/* selectors whose element sits on a strong accent fill: white text/icons stay white */
const ON_ACCENT = new RegExp(T.onAccentSelectors.join("|"));
const NOT_ON_ACCENT = /:disabled|\.is-disabled|\[disabled|aria-disabled/;
const KEEP = new RegExp(T.keepSelectors.join("|") || "$^");
const onAccent = (sel) => sel.split(",").every((s) => ON_ACCENT.test(s) && !NOT_ON_ACCENT.test(s));

/* A rule is a STATE when every selector in it is a hover / pressed / selected / open form. */
const STATE_RE = /:hover|:active|:focus|\.(?:is-)?(?:active|open|selected|current|hi|pressed|checked|dragging)(?![\w-])|\.menu-open(?![\w-])|\.in-range(?![\w-])|\[aria-(?:selected|current|expanded|pressed|checked)/;
const isState = (sel) => postcss.list.comma(sel).every((s) => STATE_RE.test(s));
/* A rule is FLOATING when every selector in it is one of the floating panels in tokens.json. */
const norm = (s) => s.replace(/\s+/g, " ").trim();
const FLOAT_SET = new Set(T.floating.selectors.map(norm));
const FLOAT_HIT = new Set();
const isFloat = (sel) => { const parts = postcss.list.comma(sel).map(norm); const ok = parts.every((s) => FLOAT_SET.has(s)); if (ok) parts.forEach((s) => FLOAT_HIT.add(s)); return ok; };
const FLOAT_VARS = new Set(T.floating.vars);
const OPAQUE_SURFACE = /#0d0d0d\b|#1b1b1b\b|var\(--(?:panel-bg|tip-bg|search-bg|prm-surface)\)/;
const PIN_VAR = T.vars;
let IS_STATE = false, IS_FLOAT = false;

/* Surfaces: a mirrored neutral fill darkens white by (255 - grey) x alpha levels.
   Light keeps T.surface.scale of that, floored so a resting wash and a state
   wash both stay visible (see tokens.json "surface"). */
const WASH_BASE = 255 - 122;
function compress(m, a) {
  const base = 255 - m[0];
  if (base <= 2 || a <= 0) return [m, a];
  if (a < 1 && a > T.surface.maxAlpha) return [m, a];
  if (a >= 1 && m[0] < 200) return [m, a];
  const d = base * Math.min(a, 1);
  const floor = WASH_BASE * (IS_STATE ? T.surface.stateFloor : T.surface.restFloor);
  const d2 = Math.max(Math.min(d, floor), d * T.surface.scale);
  if (a >= 1) { const g = Math.round(255 - d2); return [[g, g, g], 1]; }
  return [m, d2 / base];
}

let STRONG_FILL = false;
const strongFill = (rule) => { let hit = false; rule.each((d) => { if (d.type !== "decl" || !/^background(-color|-image)?$/.test(d.prop)) return; for (const t of d.value.match(COLOR_RE) || []) { const c = parse(t); if (c && !isNeutral(c.rgb) && c.a >= 0.6) { const [L, a, b] = toOklab(c.rgb); if (Math.hypot(a, b) > 0.09 && L < 0.8) hit = true; } } }); return hit; };
const report = { strongFill: new Set(), scrim: new Set(), wells: new Set(), whiteBg: new Set(), onAccent: new Set(), blackBg: new Set(), darkChroma: new Set(), unparsed: new Set() };

function mapColor(tok, cls, sel, prop) {
  const c = parse(tok); if (!c) { report.unparsed.add(tok); return tok; }
  const { rgb, a } = c;
  if (a === 0 && !isNeutral(rgb)) return tok;
  if (KEEP.test(sel)) return tok;
  if (isNeutral(rgb)) {
    const L = Lstar(lum(rgb));
    if (cls === "shadow") return L < 25 ? fmt([0, 0, 0], Math.max(0.04, a * T.shadowAlphaScale)) : fmt(mirrorNeutral(rgb), a);
    if ((cls === "text" || cls === "svg") && L > 60 && onAccent(sel)) { report.onAccent.add(sel); return tok; }
    if ((cls === "text" || cls === "svg") && L > 60 && STRONG_FILL && !NOT_ON_ACCENT.test(sel)) { report.strongFill.add(sel); return tok; }
    if (cls === "bg" && L < 6 && a < 1 && a > 0) {
      if (SCRIM.test(sel)) { report.scrim.add(`${sel}  ${tok}`); return fmt(hexRgb(T.scrim.color), a * T.scrim.alphaScale); }
      report.wells.add(`${sel}  ${tok}`);
    }
    if (cls === "bg" && L > 85 && a > 0.5) {
      report.whiteBg.add(`${sel}  [${prop}] ${tok}`);
      if (onAccent(sel)) return tok;
    }
    if (cls === "bg" && L < 3 && a === 1) report.blackBg.add(`${sel}  [${prop}] ${tok}`);
    if (cls === "bg") { const [m2, a2] = compress(mirrorNeutral(rgb), a); return fmt(m2, a2); }
    return fmt(mirrorNeutral(rgb), a);
  }
  // chromatic
  if (cls === "text" || cls === "svg") { if (onAccent(sel)) return tok; return fmt(deepenForText(rgb), a); }
  if (cls === "var") { const p = PIN_TEXT.get(key(rgb)); return /text|error|warning|yellow|ink/.test(prop) && p ? fmt(p, a) : tok; }
  if ((cls === "bg" || cls === "border") && a > 0.5 && Lstar(lum(rgb)) < 36) { report.darkChroma.add(`${sel}  [${prop}] ${tok}`); return fmt(mirrorChromatic(rgb), a); }
  return tok;
}

const hasColor = (v) => { COLOR_RE.lastIndex = 0; return COLOR_RE.test(v); };
/* hex colours inside an SVG data URL (dashed outlines, glyphs) map as strokes */
const mapDataUrl = (v, sel, prop) => v.replace(/%23([0-9a-fA-F]{3,8})\b/g, (m, h) => { if (/mask/.test(prop)) return m; const out = mapColor("#" + h, "border", sel, prop); return out.startsWith("#") ? "%23" + out.slice(1) : m; });
const mapAll = (v, cls, sel, prop) => mapDataUrl(v, sel, prop).replace(COLOR_RE, (t) => mapColor(t, cls, sel, prop));
const splitTop = (v) => { const out = []; let d = 0, cur = ""; for (const ch of v) { if (ch === "(") d++; if (ch === ")") d--; if (ch === "," && d === 0) { out.push(cur.trim()); cur = ""; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; };
const topTokens = (layer) => { const out = []; let d = 0, cur = ""; for (const ch of layer) { if (ch === "(") d++; if (ch === ")") d--; if (/\s/.test(ch) && d === 0) { if (cur) out.push(cur); cur = ""; } else cur += ch; } if (cur) out.push(cur); return out; };

/* the primary / danger / go button gradients are rebuilt, not mapped */
const BTN = [
  { re: /rgba\(\s*138,\s*49,\s*20,\s*0?\.75\s*\)/, v: T.buttons.primary.rest }, { re: /rgba\(\s*138,\s*49,\s*20,\s*0?\.85\s*\)/, v: T.buttons.primary.hover },
  { re: /rgba\(\s*112,\s*0,\s*9,\s*0?\.75\s*\)/, v: T.buttons.danger.rest }, { re: /rgba\(\s*112,\s*0,\s*9,\s*0?\.85\s*\)/, v: T.buttons.danger.hover },
  { re: /rgba\(\s*0,\s*87,\s*43,\s*0?\.75\s*\)/, v: T.buttons.go.rest }, { re: /rgba\(\s*0,\s*87,\s*43,\s*0?\.85\s*\)/, v: T.buttons.go.hover },
];

const shadowValue = (v, sel, prop) => splitTop(v).map((layer) => {
  const ring = /\binset\b/.test(layer) || /^(?:0(?:px)?\s+){3}\S+/.test(layer.replace(COLOR_RE, "").trim()) || /^(?:0(?:px)?\s+){2}0(?:px)?\s+[\d.]+px/.test(layer.replace(COLOR_RE, "").trim());
  return mapAll(layer, ring ? "border" : "shadow", sel, prop);
}).join(", ");

const ALWAYS = /^(color|fill|stroke|caret-color|-webkit-text-fill-color|text-decoration-color|background-color|background-image|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?-color|outline-color|box-shadow|text-shadow|accent-color|scrollbar-color|column-rule-color)$/;
const clsOf = (p) => (/^(color|caret-color|-webkit-text-fill-color|text-decoration-color)$/.test(p) ? "text" : /^(fill|stroke)$/.test(p) ? "svg" : /border|outline|column-rule/.test(p) ? "border" : "bg");

function emit(d, out, sel) {
  const p = d.prop.toLowerCase(), v = d.value, imp = d.important;
  const add = (prop, value) => out.append({ prop, value, important: imp });
  if (/mask/.test(p)) return;
  if (p.startsWith("--")) {
    if (PIN_VAR[d.prop]) return add(d.prop, PIN_VAR[d.prop]);
    if (!hasColor(v)) return;
    if (IS_FLOAT && FLOAT_VARS.has(d.prop)) return add(d.prop, T.floating.fill);
    for (const b of BTN) if (b.re.test(v)) return add(d.prop, b.v);
    if (/shadow/.test(p)) return add(d.prop, shadowValue(v, sel, p));
    // a custom property holding a gradient-over-ground or a plain colour
    const was = IS_STATE; IS_STATE = was || /hover|active|selected|pressed/.test(p);
    const mapped = mapAll(v, /text|ink|fg/.test(p) ? "text" : /border|line|hairline|divider|focus|error|warning/.test(p) ? (/(error|warning|focus)/.test(p) ? "var" : "border") : /bg|surface|wash|fill|hover|solid/.test(p) ? "bg" : "var", sel, p);
    IS_STATE = was;
    return add(d.prop, mapped);
  }
  if (IS_FLOAT && /^background(-color)?$/.test(p) && OPAQUE_SURFACE.test(v)) {
    if (p === "background") add("background-image", "none");
    return add("background-color", T.floating.fill);
  }
  if (p === "background") {
    if (/^var\([^)]*\)$/.test(v.trim()) || /^(inherit|unset|initial|revert)$/.test(v.trim())) return add("background", v);
    for (const b of BTN) if (b.re.test(v)) { add("background-image", b.v); return add("background-color", "transparent"); }
    const layers = splitTop(v); const images = []; let color = "transparent";
    layers.forEach((layer, i) => {
      let img = "none";
      for (const t of topTokens(layer)) {
        if (/^(?:repeating-)?(?:linear|radial|conic)-gradient\(|^url\(|^image-set\(/.test(t)) img = t;
        else if (i === layers.length - 1 && (hasColor(t) || /^(transparent|currentcolor)$/i.test(t) || (/^var\(/.test(t) && topTokens(layer).length === 1 && layers.length > 1))) color = t;
        else if (/^var\(/.test(t) && img === "none") img = t; // a var() layer holding an image/wash
      }
      images.push(img);
    });
    if (images.some((x) => /^var\(/.test(x))) return add("background", mapAll(v, "bg", sel, p));
    add("background-image", mapAll(images.join(", "), "bg", sel, p));
    return add("background-color", mapAll(color, "bg", sel, p));
  }
  if (/^(border|border-(top|right|bottom|left|block|inline)(-(start|end))?|outline|column-rule)$/.test(p)) {
    const toks = topTokens(v); const c = toks.find((t) => hasColor(t) || /^(transparent|currentcolor)$/i.test(t));
    if (!c) {
      // var()-coloured: restate it, so an earlier light rule of equal weight can't outrank it
      const vars = toks.filter((t) => /^var\(/.test(t));
      if (vars.length && toks.length > 1) add(p + "-color", vars[vars.length - 1]);
      return; // a plain reset (none / 0) needs nothing
    }
    return add(p + "-color", mapAll(c, "border", sel, p));
  }
  if (p === "box-shadow" || p === "text-shadow") return add(p, shadowValue(v, sel, p));
  if (p === "filter" || p === "backdrop-filter") { if (/drop-shadow/.test(v) && hasColor(v)) add(p, mapAll(v, "shadow", sel, p)); return; }
  if (ALWAYS.test(p)) return add(p, mapAll(v, clsOf(p), sel, p));
  if (hasColor(v) && /gradient|color|background|border|outline|fill|stroke|shadow/.test(p)) add(p, mapAll(v, clsOf(p), sel, p));
}

function walk(src, dst) {
  src.each((n) => {
    if (n.type === "rule") {
      const r = postcss.rule({ selector: n.selector });
      STRONG_FILL = strongFill(n); IS_STATE = isState(n.selector); IS_FLOAT = isFloat(n.selector);
      n.each((d) => { if (d.type === "decl") emit(d, r, n.selector.replace(/\s+/g, " ")); });
      if (r.nodes && r.nodes.length) dst.append(r);
    } else if (n.type === "atrule") {
      if (/keyframes$/.test(n.name)) {
        let any = false; n.walkDecls((d) => { if (hasColor(d.value)) any = true; });
        if (!any) return;
        const k = n.clone();
        k.walkDecls((d) => { if (/shadow/.test(d.prop)) d.value = shadowValue(d.value, "@keyframes " + n.params, d.prop); else if (hasColor(d.value) && !/mask/.test(d.prop)) d.value = mapAll(d.value, clsOf(d.prop), "@keyframes " + n.params, d.prop); });
        dst.append(k);
      } else if (/^(media|supports|container|layer)$/.test(n.name)) {
        const a = postcss.atRule({ name: n.name, params: n.params }); walk(n, a);
        if (a.nodes && a.nodes.length) dst.append(a);
      }
    }
  });
}

/* ───────── scope: every rule answers only under <html data-ds="light">, at no added specificity ───────── */
const scopeSel = (sel) => postcss.list.comma(sel).map((raw) => {
  const s = raw.trim();
  if (/^:root(?![\w-])/.test(s)) return s.replace(/^:root/, `:root:where(${SCOPE_ATTR})`);
  if (/^html(?![\w-])/.test(s)) return s.replace(/^html/, `html:where(${SCOPE_ATTR})`);
  const scoped = `:where(html${SCOPE_ATTR}) ${s}`;
  // `*…` also covers <html> itself in the source (the page scrollbar)
  return /^\*/.test(s) ? `${scoped}, ${s.replace(/^\*/, `html:where(${SCOPE_ATTR})`)}` : scoped;
}).join(",\n");
const scope = (tree) => tree.walkRules((r) => { if (r.parent.type === "atrule" && /keyframes$/.test(r.parent.name)) return; r.selector = scopeSel(r.selector); });

const root = postcss.parse(readFileSync(SRC, "utf8"));
const out = postcss.root();
walk(root, out);
scope(out);
const extra = postcss.parse(readFileSync(join(HERE, "extra.css"), "utf8"));
scope(extra);
const css = `/* GENERATED — do not edit. Light Design System: Eshwar's Play Area in light mode.
   Built from src/index.css by scripts/light-ds/generate.mjs (palette: tokens.json,
   hand-written additions: extra.css). Change those and run \`npm run light-ds\`;
   the dev server and the build re-run it on their own. Colour only. */
:root:where(${SCOPE_ATTR}) { color-scheme: light; }
${out.toString()}

/* ── hand-written additions (scripts/light-ds/extra.css) ── */
${extra.toString()}
`;
const before = existsSync(OUT) ? readFileSync(OUT, "utf8") : "";
if (before !== css) writeFileSync(OUT, css);
let rules = 0, decls = 0; out.walkRules(() => rules++); out.walkDecls(() => decls++);
console.log(`light-ds.css: ${rules} rules, ${decls} declarations, ${(css.length / 1024).toFixed(0)} KB${before === css ? " (unchanged)" : ""}`);
const missed = [...FLOAT_SET].filter((s) => !FLOAT_HIT.has(s));
if (missed.length) console.warn("light-ds: floating selectors in tokens.json that match no rule in index.css:\n  " + missed.join("\n  "));
if (REPORT) for (const [k, s] of Object.entries(report)) { console.log(`\n== ${k} (${s.size})`); [...s].slice(0, 60).forEach((x) => console.log("  " + x.slice(0, 150))); }
