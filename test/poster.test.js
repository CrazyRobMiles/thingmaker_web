// Posters (lib/poster.js): a picture's colours picked out by samples and a
// range, and cleaned up - settings kept by name, which colour any picture
// that names them whenever it's built.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { encode } from "fast-png";
import * as decoration from "../lib/decoration.js";
import * as engraving from "../lib/engraving.js";
import * as poster from "../lib/poster.js";

/** A w x h RGB picture: `colourAt(x, y)` each pixel, plus a little noise. */
function picture(w, h, colourAt, noise = 6) {
  const data = new Uint8Array(w * h * 3);
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * noise;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = colourAt(x, y);
      for (let k = 0; k < 3; k++) data[(y * w + x) * 3 + k] = Math.max(0, Math.min(255, Math.round(c[k] + rand())));
    }
  }
  return { width: w, height: h, channels: 3, data };
}

const YELLOW = [230, 200, 40];
const WHITE = [240, 240, 235];
const DARK = [30, 60, 30];
const LIGHT = [90, 140, 60];

// Two "flowers" (yellow centres in white) on two greens, light on the right.
const flowers = picture(80, 40, (x, y) => {
  for (const cx of [20, 60]) {
    const d = Math.hypot(x - cx, y - 20);
    if (d < 4) return YELLOW;
    if (d < 10) return WHITE;
  }
  return x < 40 ? DARK : LIGHT;
});
const at = (p, x, y) => p.labels[y * p.width + x];
const sampleAt = (img, x, y) => ({ x: x / img.width, y: y / img.height, rgb: poster.sample(img, x, y) });

test("one sample picks out that colour all over the picture, and the rest goes to the nearest colour", () => {
  const r = poster.recipe({ soften: 0, smooth: 0, speck: 0,
    colours: [{ name: "centres", range: 20, samples: [sampleAt(flowers, 20, 20)] }, { name: "petals", samples: [sampleAt(flowers, 20, 13)] },
      { name: "greens", range: 5, samples: [sampleAt(flowers, 2, 2)] }] });
  const p = poster.posterise(flowers, r);
  assert.equal(at(p, 20, 20), 0);
  assert.equal(at(p, 60, 20), 0, "the other flower's centre too");
  assert.equal(at(p, 60, 13), 1);
  assert.equal(at(p, 75, 2), 2, "the light green's nearest is the dark");
  assert.ok(p.unmatched > 0, "the light green's in no colour's range");
  // Its colour is its pixels' average, unless it's set.
  assert.ok(Math.abs(p.colours[0][0] - YELLOW[0]) < 4 && Math.abs(p.colours[0][2] - YELLOW[2]) < 4, String(p.colours[0]));
  r.colours[0].output = "#ff0000";
  assert.deepEqual(poster.posterise(flowers, r).colours[0], [255, 0, 0]);
});

test("two samples make one colour of two shades; everything else can go to a colour of its own choosing", () => {
  const r = poster.recipe({ soften: 0, smooth: 0, speck: 0,
    colours: [{ name: "centres", samples: [sampleAt(flowers, 20, 20)] }, { name: "greens", range: 10, samples: [sampleAt(flowers, 2, 2), sampleAt(flowers, 77, 2)] }] });
  const p = poster.posterise(flowers, r);
  assert.equal(at(p, 2, 2), 1);
  assert.equal(at(p, 77, 38), 1);
  // (The petals are in neither's range: by default they go to the nearer.)
  r.rest = 0;
  assert.equal(at(poster.posterise(flowers, r), 20, 13), 0);
});

test("cleaning up: specks merge into what's round them, and edges are smoothed", () => {
  const w = 30, h = 30;
  const labels = new Int16Array(w * h);
  labels[15 * w + 15] = 1;
  labels[15 * w + 16] = 1;
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) labels[y * w + x] = 2;
  const cleaned = poster.removeSpecks(labels, w, h, 5);
  assert.equal(cleaned[15 * w + 15], 0);
  assert.equal(cleaned[5 * w + 5], 2, "the big patch stays");
  const jagged = new Int16Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) jagged[y * w + x] = x < 15 ? 0 : 1;
  jagged[10 * w + 14] = 1; // a notch in the edge
  assert.equal(poster.smooth(jagged, w, h, 1)[10 * w + 14], 0);
});

test("a poster's settings are kept as a file, by name, and read back with the defaults filled in", () => {
  const r = poster.recipe({ name: "Daisies", picture: "images/daisies.jpg",
    colours: [{ name: "Middles ☀", samples: [{ x: 0.5, y: 0.5, rgb: [230, 200, 40] }] }] });
  assert.deepEqual(poster.parse(JSON.stringify(r)), r);
  assert.equal(r.width, poster.DEFAULTS.width);
  assert.equal(r.colours[0].range, poster.DEFAULT_RANGE);
  assert.equal(poster.posterFile("Daisies"), "posters/Daisies.json");
  assert.equal(poster.posterFile("a/b:c"), "posters/a-b-c.json");
  assert.throws(() => poster.parse(JSON.stringify({ colours: [] })), /isn't a thingmaker poster/);
});

test("a picture coloured by a poster is in exactly the poster's colours, however many it's asked for", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poster-"));
  try {
    const file = path.join(dir, "flowers.png");
    fs.writeFileSync(file, encode({ width: flowers.width, height: flowers.height, data: flowers.data, channels: 3 }));
    const settings = poster.recipe({ soften: 0, smooth: 0, speck: 0, colours: [
      { name: "centres", samples: [sampleAt(flowers, 20, 20)], output: "#f0c020" },
      { name: "petals", samples: [sampleAt(flowers, 20, 13)], output: "#f0f0f0" },
      { name: "greens", range: 30, samples: [sampleAt(flowers, 2, 2), sampleAt(flowers, 77, 2)], output: "#30a040" }] });
    const found = engraving.pictureColours({ file, poster: settings }, 2);
    assert.deepEqual(found.map((c) => poster.hex(c)).sort(), ["#30a040", "#f0c020", "#f0f0f0"]);
    assert.equal(engraving.pictureColours(file, 2).length, 2, "without it, the picture is reduced as asked");
    // A fill of it is in those colours.
    const [layers] = engraving.fillLayers({ file, poster: settings }, 40, 2, 0.25);
    assert.deepEqual(layers.map(([, rgb]) => poster.hex(rgb)).sort(), ["#30a040", "#f0c020", "#f0f0f0"]);
    // The editor's preview shows the picture itself beside what the poster makes of it.
    const preview = engraving.colourPreview({ file, poster: settings }, { style: "fill", colours: 2, palette: "", mapping: "",
      leave_out: "none", match: "colours" });
    const own = Buffer.from(preview.original.rgba, "base64");
    const flat = (rgb) => ["#30a040", "#f0c020", "#f0f0f0"].includes(poster.hex(rgb));
    assert.ok(!flat([...own.subarray(0, 3)]), "the picture's own colours, not the poster's");
    assert.equal(preview.found.length, 3);
    // Changing the poster changes what it's worked out as.
    settings.colours[0].output = "#c03030";
    assert.ok(engraving.pictureColours({ file, poster: settings }, 2).some((c) => poster.hex(c) === "#c03030"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a decoration naming a poster there isn't says so", () => {
  assert.equal(decoration.pictureWithPoster("images/camera_outline.png", "No such poster").poster, null);
});

test("a design whose picture names a poster prints in the poster's colours", async () => {
  const { buildParts } = await import("../lib/builder.js");
  const { CaseSpec, Design } = await import("../lib/design.js");
  const kernel = await import("../lib/kernel.js");
  const files = await import("#files");
  const name = "zz test poster";
  const where = path.join(files.root, poster.posterFile(name));
  const made = !fs.existsSync(path.dirname(where));
  fs.mkdirSync(path.dirname(where), { recursive: true });
  try {
    // (Black and white: everything dark one colour, everything light another.)
    fs.writeFileSync(where, JSON.stringify(poster.recipe({ name, colours: [
      { name: "dark", range: 60, samples: [{ x: 0, y: 0, rgb: [0, 0, 0] }], output: "#c03030" },
      { name: "light", range: 60, samples: [{ x: 0, y: 0, rgb: [255, 255, 255] }], output: "#2050c0" }] })));
    const design = new Design({ name: "P", cases: [new CaseSpec("main", { height: 20.0, min_width: 80, min_depth: 60,
      decorations: { top: { image: { file: "images/camera_outline.png", style: "fill", colours: 5, poster: name } } } })] });
    design.relayout();
    kernel.scope(() => {
      const [shapes] = buildParts(design, { log: () => {} });
      const inlays = Object.keys(shapes).filter((pid) => pid.includes(".deco.top.image"));
      assert.equal(inlays.length, 2, inlays.join(", "));
    });
  } finally {
    fs.rmSync(where, { force: true });
    if (made) fs.rmSync(path.dirname(where), { recursive: true, force: true });
  }
});

test("how different colours look: CIEDE2000, as its authors' test pairs have it", () => {
  for (const [a, b, d] of [[[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425], [[50, 2.5, 0], [73, 25, -18], 27.1492],
    [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644], [[22.7233, 20.0904, -46.694], [23.0331, 14.973, -42.5619], 2.0373],
    [[50, 0, 0], [50, -1, 2], 2.3669], [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082]]) {
    assert.ok(Math.abs(poster.difference(a, b) - d) < 1e-4, `${a} ${b}: ${poster.difference(a, b)}`);
  }
});

const LOADED = { name: "AMS", colours: [{ colour: "#DE4343" }, { colour: "#000000" }, { colour: "#68724d" }, { colour: "#fec600", name: "Yellow" },
  { colour: "#ffffff" }, { colour: "#ec008c" }, { colour: "#00ae42" }] };

test("with filaments, each colour is printed in the nearest one, or the one chosen for it", () => {
  const r = poster.recipe({ soften: 0, smooth: 0, speck: 0, filaments: LOADED,
    colours: [[20, 20], [20, 13], [2, 2]].map(([x, y]) => ({ samples: [sampleAt(flowers, x, y)] })) });
  let p = poster.posterise(flowers, r);
  assert.deepEqual(p.filaments.map((f) => f.slot), [4, 5, 3]);
  assert.deepEqual(p.colours.map(poster.hex), ["#fec600", "#ffffff", "#68724d"]);
  assert.ok(Math.abs(p.own[0][0] - YELLOW[0]) < 4, "what it would have been");
  r.colours[2].filament = 7;
  p = poster.posterise(flowers, r);
  assert.equal(poster.hex(p.colours[2]), "#00ae42");
  assert.ok(p.filaments[2].chosen);
  // One that's left out isn't used, even if it was chosen.
  r.filaments.colours[6].off = r.filaments.colours[3].off = true;
  p = poster.posterise(flowers, r);
  assert.ok(!p.filaments.some((f) => [4, 7].includes(f.slot)));
  // It all comes back from its file; and one from before there were filaments has none.
  assert.deepEqual(poster.parse(JSON.stringify(r)), r);
  assert.equal(poster.parse(JSON.stringify({ format: poster.FORMAT, colours: [] })).filaments, null);
  // A pale pink is nearer magenta than red, though it's as far from each in a straight line.
  assert.equal(poster.filamentFor(LOADED, [246, 123, 167]).slot, 6);
});

test("other filaments: one chosen stays chosen only if its colour's still in its slot", () => {
  const r = poster.recipe({ filaments: LOADED, colours: [{ filament: 1 }, { filament: 2 }] });
  r.filaments.colours[2].off = true;
  poster.setFilaments(r, { name: "AMS", colours: LOADED.colours.map((f, i) => (i === 1 ? { colour: "#123456" } : f)) });
  assert.deepEqual(r.colours.map((c) => c.filament), [1, null]);
  assert.ok(r.filaments.colours[2].off);
  assert.ok(!LOADED.colours[2].off, "the palette's its own");
  poster.setFilaments(r, null);
  assert.equal(r.filaments, null);
});

test("a colour can be replaced by any other, and the replacement's what's matched to the filaments", () => {
  const r = poster.recipe({ soften: 0, smooth: 0, speck: 0, filaments: LOADED,
    colours: [[20, 20], [20, 13], [2, 2], [70, 2]].map(([x, y]) => ({ samples: [sampleAt(flowers, x, y)] })) });
  const before = poster.posterise(flowers, r);
  assert.ok(!r.colours.some(poster.isReplaced));
  // By a filament, however unlike it.
  poster.replaceColour(r, 0, { slot: 2 });
  let p = poster.posterise(flowers, r);
  assert.equal(p.filaments[0].slot, 2);
  assert.deepEqual(p.colours[0], poster.fromHex(LOADED.colours[1].colour));
  assert.deepEqual(p.picture, before.picture, "the picture's colour is still known");
  assert.deepEqual([...p.labels], [...before.labels], "the same patches");
  // By any colour: in the filament nearest that.
  poster.replaceColour(r, 1, { colour: "#FEFEFE" });
  p = poster.posterise(flowers, r);
  assert.equal(p.filaments[1].slot, 5);
  // It's kept when the filaments go, or come in another order, and when the poster's saved.
  poster.setFilaments(r, { name: "Other", colours: [...LOADED.colours].reverse() });
  p = poster.posterise(flowers, poster.parse(JSON.stringify(r)));
  assert.deepEqual(p.colours[0], poster.fromHex(LOADED.colours[1].colour));
  poster.setFilaments(r, null);
  p = poster.posterise(flowers, r);
  assert.deepEqual(p.colours.slice(0, 2).map(poster.hex), [LOADED.colours[1].colour, "#fefefe"]);
  // And its own again.
  for (const i of [0, 1]) poster.replaceColour(r, i, null);
  assert.deepEqual(poster.posterise(flowers, r).colours, before.picture);
});

test("a picture whose poster's matched to filaments is built in them, not in the picture's own palette", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poster-"));
  try {
    const file = path.join(dir, "flowers.png");
    fs.writeFileSync(file, encode({ ...flowers, depth: 8 }));
    const r = poster.recipe({ soften: 0, smooth: 0, speck: 0, filaments: LOADED,
      colours: [[20, 20], [20, 13], [2, 2], [70, 2]].map(([x, y]) => ({ samples: [sampleAt(flowers, x, y)] })) });
    r.colours[2].filament = 2;
    const image = { ...decoration.defaults("image"), style: "fill", file, colours: 5, palette: "#101908 #881c34", match: "pixels", mapping: "2 1" };
    const map = engraving.colourMapOf({ file, poster: r }, image);
    const [layers] = engraving.fillLayers({ file, poster: r }, 80, 5, 0.1, "none", 0.0, map);
    // Named by their slots in the printer.
    assert.deepEqual(layers.map(([n, rgb]) => [n, poster.hex(rgb)]).sort((a, b) => a[0] - b[0]),
      [[2, "#000000"], [4, "#fec600"], [5, "#ffffff"], [7, "#00ae42"]]);
    const p = engraving.colourPreview({ file, poster: r }, image);
    assert.equal(p.posterFilaments, "AMS");
    assert.deepEqual(p.found.map((c, i) => p.filaments[p.assign[i]] === c), [true, true, true, true]);
    // Without filaments, the picture's palette counts as it did.
    assert.equal(engraving.colourMapOf({ file, poster: poster.recipe({}) }, image).palette, image.palette);
    assert.equal(engraving.colourMapOf(file, image).match, "pixels");
    assert.equal(engraving.colourMapOf({ file, poster: r }, { ...image, mapping: "- 2" }).mapping, "- *");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
