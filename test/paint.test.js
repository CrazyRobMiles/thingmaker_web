// A painted design (Design.colouring "painted"): its Bambu Studio project has
// each printed part as one mesh, its inlays joined into it and their surfaces
// painted in their filaments, as Bambu Studio's colour painting stores it.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { strFromU8, unzipSync } from "fflate";
import * as bambu from "../lib/bambu.js";
import { buildParts } from "../lib/builder.js";
import { CaseSpec, Design, DesignError, Placement } from "../lib/design.js";
import { applyEdit } from "../lib/edits.js";
import * as kernel from "../lib/kernel.js";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PICTURE = path.join(ROOT, "images", "camera_outline.png");
const quiet = () => {};

function decorated(colouring, decorations = null, style = "Square") {
  const design = new Design({ name: "Deck", colouring, cases: [new CaseSpec("main", { style, height: 20.0, min_width: 80, min_depth: 60,
    edge: 3.0, decorations: decorations || { front: { text: { text: "HELLO", size: 8.0 } },
      bottom: { image: { file: PICTURE, colours: 2, tile_colours: "" } } } })] });
  if (!decorations) {
    design.placements.push(new Placement("s", "Stamp", "main", { surface: "top", mount: "outside",
      params: { stamp_height: 15.0, text_text: "S", text_size: 8.0, text_colour: "#c03030" } }));
  }
  design.relayout();
  return design;
}

/** Each object's meshes in a project: {object file: [{vertices, triangles: [[a, b, c, paint]...]}...]}. */
function meshes(bytes) {
  const out = {};
  for (const [name, data] of Object.entries(unzipSync(bytes))) {
    if (!name.startsWith("3D/Objects/")) continue;
    out[name] = strFromU8(data).split("<object ").slice(1).map((o) => ({
      vertices: [...o.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]),
      triangles: [...o.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"(?: paint_color="([0-9A-F]+)")?\/>/g)]
        .map((m) => [Number(m[1]), Number(m[2]), Number(m[3]), m[4] || ""]),
    }));
  }
  return out;
}

const FILAMENT_OF = Object.fromEntries(Array.from({ length: 18 }, (_, i) => [bambu.paintCode(i + 1), i + 1]));

function area(v, [a, b, c]) {
  const u = [0, 1, 2].map((k) => v[b][k] - v[a][k]);
  const w = [0, 1, 2].map((k) => v[c][k] - v[a][k]);
  return Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
}

test("a whole triangle's paint code: the filament in the top two bits, 3 and over in a digit of its own", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 8, 18].map(bambu.paintCode), ["", "4", "8", "0C", "1C", "2C", "5C", "FC"]);
  assert.throws(() => bambu.paintCode(19), /at most 18/);
});

test("painted, each part is one closed mesh, painted where its inlays were, in their filaments", () => {
  kernel.scope(() => {
    const design = decorated("painted");
    const [shapes] = buildParts(design, { log: quiet });
    const made = bambu.project(design, shapes);
    const objects = meshes(made.bytes);
    const inlays = Object.keys(shapes).filter((pid) => bambu.inlayParent(pid) !== null);
    assert.equal(inlays.length, 3, inlays.join(", "));
    // The area each filament's painted, against its inlays' (each as deep all over: volume / depth).
    const expected = {};
    // (Text, picture and stamp are 1mm deep, as they are unless set otherwise.)
    for (const pid of inlays) {
      expected[made.filaments[pid]] = (expected[made.filaments[pid]] || 0) + shapes[pid].Volume / 1.0;
    }
    const painted = {};
    for (const [file, list] of Object.entries(objects)) {
      assert.equal(list.length, 1, `${file}: one mesh`);
      const [{ vertices, triangles }] = list;
      // Closed: every edge in two triangles, once each way.
      const edges = new Map();
      for (const [a, b, c] of triangles) for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.set(`${p},${q}`, (edges.get(`${p},${q}`) || 0) + 1);
      for (const [key, n] of edges) {
        const [p, q] = key.split(",");
        assert.ok(n === 1 && edges.get(`${q},${p}`) === 1, `${file}: edge ${key} in ${n} triangles one way, ${edges.get(`${q},${p}`) || 0} the other`);
      }
      for (const [a, b, c, code] of triangles) {
        if (!code) continue;
        assert.ok(code in FILAMENT_OF, `${file}: paint ${code}`);
        painted[FILAMENT_OF[code]] = (painted[FILAMENT_OF[code]] || 0) + area(vertices, [a, b, c]);
      }
    }
    assert.deepEqual(Object.keys(painted).sort(), Object.keys(expected).filter((f) => f !== "1").sort());
    // (Within 5%: the inlays are a hair bigger than drawn - builder.PAINT_OVERLAP - all round, which on a small letter's a few percent.)
    for (const [f, a] of Object.entries(painted)) assert.ok(Math.abs(a - expected[f]) < 0.05 * expected[f], `filament ${f}: ${a}mm2 painted, ${expected[f]} drawn`);
    // Each object's part is in filament 1; only its one part is listed.
    const settings = strFromU8(unzipSync(made.bytes)["Metadata/model_settings.config"]);
    assert.equal((settings.match(/<part /g) || []).length, Object.keys(objects).length);
  });
});

test("painted, inlays fill their pockets and a hair more: no clearance, nothing round them", () => {
  kernel.scope(() => {
    const parts = (colouring) => {
      const design = decorated(colouring, { front: { text: { text: "HELLO", size: 10.0, clearance: 0.2 } } });
      const [shapes] = buildParts(design, { log: quiet });
      const pid = Object.keys(shapes).find((p) => p.endsWith(".deco.front.text"));
      return [shapes[pid], shapes[bambu.inlayParent(pid)]];
    };
    const [inlay, part] = parts("inlays");
    const [paintedInlay, paintedPart] = parts("painted");
    assert.ok(paintedInlay.Volume > inlay.Volume * 1.05, `${paintedInlay.Volume} vs ${inlay.Volume}`);
    // The part and its inlay joined are the part undecorated: nothing between them.
    const plain = kernel.scope(() => {
      const [shapes] = buildParts(decorated("painted", { front: {} }), { log: quiet });
      return shapes["main.base"].Volume;
    });
    assert.ok(Math.abs(paintedPart.fuse(paintedInlay).Volume - plain) < 0.01, `${paintedPart.fuse(paintedInlay).Volume} vs ${plain}`);
    assert.ok(part.fuse(inlay).Volume < plain - 0.5);
  });
});

test("painted round a bevelled case's band, the parts are still closed meshes", () => {
  kernel.scope(() => {
    const design = decorated("painted", { around: { text: { text: "ROUND THE BAND", size: 8.0 } } }, "Bevelled");
    const [shapes] = buildParts(design, { log: quiet });
    for (const [file, [{ triangles }]] of Object.entries(meshes(bambu.project(design, shapes).bytes))) {
      const edges = new Set(triangles.flatMap(([a, b, c]) => [`${a},${b}`, `${b},${c}`, `${c},${a}`]));
      for (const e of edges) assert.ok(edges.has(e.split(",").reverse().join(",")), `${file}: edge ${e} open`);
      if (file.endsWith("_1.model")) assert.ok(triangles.some((t) => t[3]), `${file}: nothing painted`);
    }
  });
});

test("a design's colouring: inlays unless it says painted, saved only then, and set by an edit", () => {
  const design = decorated("inlays", { front: {} });
  assert.equal(design.colouring, "inlays");
  assert.equal("colouring" in design.to_dict(), false);
  const res = applyEdit(design.to_dict(), { op: "set_colouring", colouring: "painted" });
  assert.ok(res.ok, res.message);
  assert.equal(res.design.to_dict().colouring, "painted");
  assert.equal(Design.from_dict(res.design.to_dict()).colouring, "painted");
  assert.equal(applyEdit(design.to_dict(), { op: "set_colouring", colouring: "sprayed" }).ok, false);
  assert.throws(() => new Design({ colouring: "sprayed" }), DesignError);
});

test("painted, the slicer takes the colours only as deep as the deepest inlay; inlaid, the setting's left alone", () => {
  kernel.scope(() => {
    const settingsOf = (made) => JSON.parse(strFromU8(unzipSync(made.bytes)["Metadata/project_settings.config"]));
    const design = decorated("painted", { front: { text: { text: "HI", size: 8.0, depth: 0.6 } }, back: { text: { text: "HO", size: 8.0, depth: 0.8 } } });
    const [shapes, , deepest] = buildParts(design, { log: quiet });
    assert.equal(deepest, 0.8);
    const made = bambu.project(design, shapes, { paintDepth: deepest });
    assert.equal(settingsOf(made).mmu_segmented_region_max_width, "0.8");
    // (And on each object, which Bambu Studio keeps when it saves the project.)
    const objects = strFromU8(unzipSync(made.bytes)["Metadata/model_settings.config"]);
    assert.equal(objects.match(/<metadata key="mmu_segmented_region_max_width" value="0.8"\/>/g).length, made.plates.length);
    const inlaid = decorated("inlays");
    const [plain] = buildParts(inlaid, { log: quiet });
    assert.equal(settingsOf(bambu.project(inlaid, plain, { paintDepth: 0.8 })).mmu_segmented_region_max_width, "0");
  });
});
