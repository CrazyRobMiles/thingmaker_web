/* Posters: the settings that turn a picture into a few flat colours, ready
to print (public/js/poster.js, the poster maker, makes them). A picture
decoration with a poster (its `poster` setting, a name) is coloured by it
whenever it's built, so one poster can colour any number of pictures, and
changing it changes them all.

A poster's colours are each picked out of a picture by samples - colours
clicked on in it - and a range: every pixel within `range` (CIELAB
distance, about how different two colours look) of any of a colour's
samples is that colour, wherever it is in the picture. A pixel near more
than one goes to the nearest; one near none goes to the nearest colour
anyway, or to the colour the poster's `rest` names. Then the edges are
smoothed and patches too small to print are merged into what's round them.

A poster can be printed in the filaments loaded in a printer (`filaments`):
each colour then comes out in the filament that looks nearest it (CIEDE2000),
or the one chosen for it - so the poster looks as it will print, and what's
built from it is in exactly the filaments' colours.

Any colour can be replaced by another, however unlike it (its `output`:
replaceColour()), which is what makes a solarised picture. It's the
replacement that's then matched to the filaments.

A poster is kept in the posters folder as NAME.json: {format, name,
picture: the picture it was made on (where the samples are), width: pixels
across it's worked out at, soften: blur before matching (pixels), smooth:
edge-smoothing passes, speck: smallest patch (pixels), rest: "nearest" or a
colour's index, colours: [{name, range, samples: [{x, y, rgb: [r, g, b]}...]
(x and y from 0 to 1 across the picture), output: "#rrggbb", the colour
that replaces it, or null (the average of its pixels), filament: the slot (from 1) of the filament chosen
for it, or null (the nearest)}], filaments: {name, colours: [{colour:
"#rrggbb", type, name, off: true if it's not to be used}...]} (a palette's,
slot 1 first), or null}. Images are {width, height, channels, data} as
lib/imaging.js has them. */

export const FORMAT = "thingmaker-poster";
export const FOLDER = "posters";
export const DEFAULTS = { width: 800, soften: 1.0, smooth: 2, speck: 30, rest: "nearest" };
export const DEFAULT_RANGE = 20;
export const MAX_COLOURS = 16;

/** A poster's name made safe for a file name. */
export function safeName(name) {
  const safe = String(name ?? "").replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  if (!safe) throw new Error("a poster needs a name");
  return safe;
}

/** Where the poster named `name` is kept, in the thingmaker folder. */
export const posterFile = (name) => `${FOLDER}/${safeName(name)}.json`;

/** The poster in a file's text: its settings with the defaults filled in. */
export function parse(text) {
  const d = JSON.parse(text);
  if (!d || d.format !== FORMAT) throw new Error("it isn't a thingmaker poster");
  return recipe(d);
}

/** A poster's settings with the defaults filled in. */
export function recipe(r = {}) {
  return {
    format: FORMAT, name: r.name || "", picture: r.picture || "", ...DEFAULTS,
    ...Object.fromEntries(Object.keys(DEFAULTS).filter((k) => r[k] !== undefined).map((k) => [k, r[k]])),
    colours: (r.colours || []).map((c) => ({ name: c.name || "", range: c.range ?? DEFAULT_RANGE,
      samples: (c.samples || []).map((s) => ({ x: s.x, y: s.y, rgb: [...s.rgb] })), output: c.output || null, filament: c.filament || null })),
    filaments: r.filaments && (r.filaments.colours || []).length ? { name: r.filaments.name || "", colours: r.filaments.colours.map((f) =>
      ({ colour: f.colour.toLowerCase(), type: f.type || "", name: f.name || "", ...(f.off ? { off: true } : {}) })) } : null,
  };
}

/** The recipe `r` with other filaments ({name, colours}, or null for
none): a filament chosen for a colour stays so if the same colour's still in
its slot (if not, its colour's still the colour's replacement, so it's the
nearest to that), and one turned off does too in the same palette. Changes `r`. */
export function setFilaments(r, filaments) {
  const old = r.filaments ? r.filaments.colours : [];
  const next = recipe({ filaments }).filaments;
  const same = (i) => Boolean(next && old[i] && next.colours[i] && old[i].colour === next.colours[i].colour);
  if (next) next.colours.forEach((f, i) => {
    if (same(i) && old[i].off && r.filaments.name === next.name) f.off = true;
  });
  for (const c of r.colours) {
    if (!c.filament || same(c.filament - 1)) continue;
    if (!c.output && old[c.filament - 1]) c.output = old[c.filament - 1].colour;
    c.filament = null;
  }
  r.filaments = next;
}

/** Print the recipe `r`'s colour `i` as another: `to` is {slot} (one of its
filaments, from 1), {colour: "#rrggbb"}, or null for its own again. Changes `r`. */
export function replaceColour(r, i, to) {
  const c = r.colours[i];
  c.filament = (to && to.slot) || null;
  c.output = !to ? null : to.slot ? r.filaments.colours[to.slot - 1].colour : to.colour.toLowerCase();
}

/** Whether the recipe's colour `c` is printed as another chosen for it. */
export const isReplaced = (c) => Boolean(c.output || c.filament);

// -- colours --

const LIN = Float32Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/** [L, a, b] (CIELAB, D65) of an sRGB colour. */
export function lab(r, g, b) {
  const [R, G, B] = [LIN[Math.round(r)], LIN[Math.round(g)], LIN[Math.round(b)]];
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047);
  const y = f(0.2126 * R + 0.7152 * G + 0.0722 * B);
  const z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** How different two [L, a, b] colours look: CIEDE2000, which (unlike the
straight distance) doesn't take a paler shade for another hue. About 1 is
just noticeable. */
export function difference([L1, a1, b1], [L2, a2, b2]) {
  const rad = Math.PI / 180;
  const c7 = ((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2) ** 7;
  const g = 1.5 - 0.5 * Math.sqrt(c7 / (c7 + 25 ** 7));
  const [x1, x2] = [a1 * g, a2 * g];
  const [C1, C2] = [Math.hypot(x1, b1), Math.hypot(x2, b2)];
  const hue = (x, b) => (x || b ? (Math.atan2(b, x) / rad + 360) % 360 : 0);
  const [h1, h2] = [hue(x1, b1), hue(x2, b2)];
  let dh = C1 * C2 ? h2 - h1 : 0;
  if (dh > 180) dh -= 360;
  else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(C1 * C2) * Math.sin((dh / 2) * rad);
  const L = (L1 + L2) / 2;
  const C = (C1 + C2) / 2;
  const h = !(C1 * C2) ? h1 + h2 : Math.abs(h1 - h2) <= 180 ? (h1 + h2) / 2 : (h1 + h2 + (h1 + h2 < 360 ? 360 : -360)) / 2;
  const T = 1 - 0.17 * Math.cos((h - 30) * rad) + 0.24 * Math.cos(2 * h * rad) + 0.32 * Math.cos((3 * h + 6) * rad) -
    0.2 * Math.cos((4 * h - 63) * rad);
  const sl = 1 + (0.015 * (L - 50) ** 2) / Math.sqrt(20 + (L - 50) ** 2);
  const sc = 1 + 0.045 * C;
  const sh = 1 + 0.015 * C * T;
  const rt = -Math.sin(60 * Math.exp(-(((h - 275) / 25) ** 2)) * rad) * 2 * Math.sqrt(C ** 7 / (C ** 7 + 25 ** 7));
  const [l, c, d] = [(L2 - L1) / sl, (C2 - C1) / sc, dH / sh];
  return Math.sqrt(l * l + c * c + d * d + rt * c * d);
}

export const hex = (rgb) => "#" + rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
export const fromHex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

/** `img` as RGB, any alpha laid on white. */
export function rgbOf(img) {
  const { width, height, channels, data } = img;
  if (channels === 3) return img;
  const out = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; j < out.length; i += channels, j += 3) {
    if (channels === 4) {
      const a = data[i + 3] / 255;
      for (let k = 0; k < 3; k++) out[j + k] = Math.round(data[i + k] * a + 255 * (1 - a));
    } else {
      out[j] = out[j + 1] = out[j + 2] = data[i];
    }
  }
  return { width, height, channels: 3, data: out };
}

/** `img` (RGB) blurred by a Gaussian of `sigma` pixels. */
export function soften(img, sigma) {
  if (!(sigma > 0)) return img;
  const { width: w, height: h, data } = img;
  const half = Math.ceil(sigma * 3);
  const k = Float32Array.from({ length: 2 * half + 1 }, (_, i) => Math.exp(-((i - half) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b, 0);
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const clamp = (i, n) => (i < 0 ? 0 : i >= n ? n - 1 : i);
  const tmp = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let i = 0; i < k.length; i++) s += k[i] * data[(y * w + clamp(x + i - half, w)) * 3 + c];
        tmp[(y * w + x) * 3 + c] = s;
      }
    }
  }
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let i = 0; i < k.length; i++) s += k[i] * tmp[(clamp(y + i - half, h) * w + x) * 3 + c];
        out[(y * w + x) * 3 + c] = Math.round(s);
      }
    }
  }
  return { width: w, height: h, channels: 3, data: out };
}

/** The average colour of `img` (RGB) round pixel (`px`, `py`), `radius` pixels. */
export function sample(img, px, py, radius = 2) {
  const { width: w, height: h, data } = img;
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = Math.max(0, py - radius); y <= Math.min(h - 1, py + radius); y++) {
    for (let x = Math.max(0, px - radius); x <= Math.min(w - 1, px + radius); x++) {
      for (let c = 0; c < 3; c++) sum[c] += data[(y * w + x) * 3 + c];
      n++;
    }
  }
  return sum.map((v) => Math.round(v / Math.max(1, n)));
}

/** The filament (of a recipe's `filaments`) to print the colour `rgb` in:
{slot (from 1), rgb, difference (how unlike it is), chosen: whether it's
`wanted`, the slot asked for} - the nearest, unless `wanted` is there and in
use. null if there are no filaments to use. */
export function filamentFor(filaments, rgb, wanted = null) {
  const target = lab(...rgb);
  let best = null;
  (filaments ? filaments.colours : []).forEach((f, i) => {
    if (f.off || (best && best.chosen)) return;
    const own = fromHex(f.colour);
    const d = difference(target, lab(...own));
    const chosen = wanted === i + 1;
    if (!best || chosen || d < best.difference) best = { slot: i + 1, rgb: own, difference: d, chosen };
  });
  return best;
}

// -- posterising --

/** Each pixel of `img` (RGB)'s colour: the index of the colour (of
`colours`, each {range, samples}) it's within range of and nearest, or
-1 if it's within none's range. Also gives each pixel's nearest colour
regardless of range: {within, nearest}. */
export function match(img, colours) {
  const n = img.width * img.height;
  const within = new Int16Array(n).fill(-1);
  const nearest = new Int16Array(n).fill(-1);
  const samples = [];
  colours.forEach((c, ci) => {
    for (const s of c.samples) samples.push([ci, lab(...s.rgb), (c.range ?? DEFAULT_RANGE) ** 2]);
  });
  if (!samples.length) return { within, nearest };
  // (Pixels of the same colour come up again and again: remember them.)
  const seen = new Map();
  const d = img.data;
  for (let i = 0; i < n; i++) {
    const key = (d[3 * i] << 16) | (d[3 * i + 1] << 8) | d[3 * i + 2];
    let got = seen.get(key);
    if (got === undefined) {
      const [L, A, B] = lab(d[3 * i], d[3 * i + 1], d[3 * i + 2]);
      let best = -1, bestD = Infinity, inBest = -1, inD = Infinity;
      for (const [ci, [l, a, b], r2] of samples) {
        const dist = (L - l) ** 2 + (A - a) ** 2 + (B - b) ** 2;
        if (dist < bestD) {
          bestD = dist;
          best = ci;
        }
        if (dist <= r2 && dist < inD) {
          inD = dist;
          inBest = ci;
        }
      }
      got = (inBest + 1) * 65536 + best;
      if (seen.size < 1 << 20) seen.set(key, got);
    }
    within[i] = Math.floor(got / 65536) - 1;
    nearest[i] = got % 65536;
  }
  return { within, nearest };
}

/** `labels` (a grid `w` x `h`) with each pixel changed to the label most of
the 3 x 3 round it have, if five or more do; `passes` times. */
export function smooth(labels, w, h, passes) {
  let cur = labels;
  for (let p = 0; p < passes; p++) {
    const next = Int16Array.from(cur);
    let changed = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const counts = new Map();
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const l = cur[i + dy * w + dx];
            counts.set(l, (counts.get(l) || 0) + 1);
          }
        }
        for (const [l, c] of counts) {
          if (c >= 5 && l !== cur[i]) {
            next[i] = l;
            changed++;
          }
        }
      }
    }
    cur = next;
    if (!changed) break;
  }
  return cur;
}

/** `labels` (a grid `w` x `h`) with each patch (pixels of one label, joined
side to side) of fewer than `smallest` pixels given the label most common
round it. */
export function removeSpecks(labels, w, h, smallest) {
  if (!(smallest > 1)) return labels;
  const out = Int16Array.from(labels);
  for (let round = 0; round < 3; round++) {
    const patch = new Int32Array(w * h).fill(-1);
    let changed = 0;
    const stack = [];
    let id = 0;
    for (let start = 0; start < w * h; start++) {
      if (patch[start] >= 0) continue;
      const label = out[start];
      const members = [];
      const border = new Map();
      patch[start] = id;
      stack.push(start);
      while (stack.length) {
        const i = stack.pop();
        members.push(i);
        const x = i % w;
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < w * (h - 1) ? i + w : -1]) {
          if (j < 0) continue;
          if (out[j] === label) {
            if (patch[j] < 0) {
              patch[j] = id;
              stack.push(j);
            }
          } else border.set(out[j], (border.get(out[j]) || 0) + 1);
        }
      }
      id++;
      if (members.length >= smallest || !border.size) continue;
      let to = label, most = 0;
      for (const [l, c] of border) {
        if (c > most) {
          most = c;
          to = l;
        }
      }
      for (const i of members) out[i] = to;
      changed++;
    }
    if (!changed) break;
  }
  return out;
}

/** The poster of `img` (RGB, already the recipe's width across) by
`recipe`: {width, height, labels: colour index per pixel, colours:
[[r, g, b]] per recipe colour, picture: each one's in the picture (its
pixels' average), own: what they'd be without the filaments (that, or what
replaces it),
filaments: filamentFor() each (null with no filaments), counts: pixels per colour, unmatched: pixels
that were within no colour's range}. */
export function posterise(img, r) {
  const { width: w, height: h } = img;
  const soft = soften(img, r.soften);
  const { within, nearest } = match(soft, r.colours);
  const rest = r.rest === "nearest" || r.rest === undefined || !(Number(r.rest) < r.colours.length) ? null : Number(r.rest);
  let labels = new Int16Array(w * h);
  let unmatched = 0;
  for (let i = 0; i < w * h; i++) {
    if (within[i] >= 0) labels[i] = within[i];
    else {
      unmatched++;
      labels[i] = rest === null ? nearest[i] : rest;
    }
  }
  if (!r.colours.length) labels.fill(-1);
  else {
    labels = smooth(labels, w, h, r.smooth || 0);
    labels = removeSpecks(labels, w, h, r.speck || 0);
  }
  // Each colour: as the recipe says, or its pixels' average in the picture.
  const sums = r.colours.map(() => [0, 0, 0, 0]);
  for (let i = 0; i < w * h; i++) {
    const s = sums[labels[i]];
    if (!s) continue;
    for (let c = 0; c < 3; c++) s[c] += img.data[3 * i + c];
    s[3]++;
  }
  const picture = r.colours.map((c, ci) => (sums[ci][3] ? sums[ci].slice(0, 3).map((v) => Math.round(v / sums[ci][3])) : c.samples.length ? [...c.samples[0].rgb] : [128, 128, 128]));
  const own = r.colours.map((c, ci) => (c.output ? fromHex(c.output) : picture[ci]));
  // ... in the filament it's printed in, if there are some.
  const filaments = own.map((rgb, i) => filamentFor(r.filaments, rgb, r.colours[i].filament));
  const colours = own.map((rgb, i) => (filaments[i] ? filaments[i].rgb : rgb));
  return { width: w, height: h, labels, colours, picture, own, filaments, counts: sums.map((s) => s[3]), unmatched: r.colours.length ? unmatched : w * h };
}

/** The poster's pixels, RGBA (`highlight`: a colour's index - the rest
greyed out). */
export function render(poster, { highlight = null, source = null } = {}) {
  const { width: w, height: h, labels, colours } = poster;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const l = labels[i];
    let rgb = source ? [source.data[3 * i], source.data[3 * i + 1], source.data[3 * i + 2]] : l >= 0 ? colours[l] : [200, 200, 200];
    if (highlight !== null && l !== highlight) {
      const grey = (rgb[0] + rgb[1] + rgb[2]) / 3;
      rgb = [grey * 0.3 + 160, grey * 0.3 + 160, grey * 0.3 + 160];
    }
    out[4 * i] = rgb[0];
    out[4 * i + 1] = rgb[1];
    out[4 * i + 2] = rgb[2];
    out[4 * i + 3] = 255;
  }
  return out;
}
