// Tiled artworks (frames of type "tiled"): the picture's plate printed in
// tiles, bolted together behind it.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as bambu from "../lib/bambu.js";
import { buildParts, check } from "../lib/builder.js";
import * as geom from "../lib/geom.js";
import * as dm from "../lib/design.js";
import { CaseSpec, Design, Placement } from "../lib/design.js";
import { applyEdit } from "../lib/edits.js";
import * as kernel from "../lib/kernel.js";

const quiet = () => {};

function tiledDesign(settings = {}, printer = "P1S") {
  const design = new Design({ printer, cases: [new CaseSpec("art", { style: "Frame", frame_type: "tiled", height: 15.0,
    wall_thickness: 2.0, lid_thickness: 2.0, min_width: 196, min_depth: 146, ...settings })] });
  design.relayout();
  return design;
}

test("a tiled artwork's parts are its tiles, top row first, and it's written to the file as it was read", () => {
  const design = tiledDesign({ tiles_across: 3 });
  const kase = design.case("art");
  assert.deepEqual(kase.parts, ["art.tile_1_1", "art.tile_1_2", "art.tile_1_3", "art.tile_2_1", "art.tile_2_2", "art.tile_2_3"]);
  // The top row is at the top of the picture (the case's +Y).
  const boxes = Object.fromEntries(dm.tiles(kase));
  assert.ok(boxes["art.tile_1_1"][1] > boxes["art.tile_2_1"][1]);
  assert.deepEqual(boxes["art.tile_2_3"].map((v) => Math.round(v)), [131, -2, 198, 73]);
  const d = kase.to_dict();
  assert.equal(d.tiles_across, 3);
  assert.equal(d.tiles_down, 2);
  assert.deepEqual(CaseSpec.from_dict(d).to_dict(), d);
  // (Other frames don't say how many tiles.)
  assert.equal(new CaseSpec("f", { style: "Frame" }).to_dict().tiles_across, undefined);
  assert.throws(() => new CaseSpec("f", { style: "Frame", frame_type: "tiled", tiles_down: 1.5 }), /whole number/);
});

test("every seam has bolted blocks, none where seams cross, no more than 100mm apart", () => {
  const kase = tiledDesign({ min_width: 596, min_depth: 296 }).case("art"); // (two tiles of 300 x 150 across, two down)
  const fixings = dm.tileFixings(kase);
  const upright = fixings.filter((f) => f.axis === 0); // across the seam running up the middle
  const level = fixings.filter((f) => f.axis === 1);
  for (const f of fixings) {
    const seams = f.axis === 0 ? [148] : [298];
    assert.ok(Math.abs(f.along - seams[0]) > 20, `a block at ${f.along} is by where the seams cross`);
  }
  // Along each tile's edge: at least two, the gaps between them at most 100mm.
  for (const group of [upright.filter((f) => f.along < 148), level.filter((f) => f.along < 298)]) {
    const at = group.map((f) => f.along).sort((a, b) => a - b);
    assert.ok(at.length >= 2);
    for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] <= dm.TILE_FIXING_SPACING + 1e-6);
  }
  assert.equal(level.length, 2 * 4);
});

test("the tiles are each one solid, printed face down, and fit together with their bolt holes in line", () => {
  const design = tiledDesign();
  const kase = design.case("art");
  kernel.scope(() => {
    const [shapes, world] = buildParts(design, { log: quiet });
    const [parts, problems] = check(design, shapes);
    assert.deepEqual(problems, []);
    assert.deepEqual(design.problems(), []);
    assert.deepEqual(Object.keys(shapes).sort(), [...kase.parts].sort());
    for (const pid of kase.parts) {
      assert.equal(parts[pid].solids, 1, pid);
      // Face down: its picture flat on the bed.
      const [x0, x1, y0, y1, z0] = shapes[pid].bounds();
      const bed = shapes[pid].common(kernel.makeBox(400, 400, 0.2, [-200, -200, z0])).Volume;
      assert.ok(bed > 0.9 * (x1 - x0) * (y1 - y0) * 0.2, `${pid} isn't flat on the bed`);
    }
    const placed = Object.fromEntries(kase.parts.map((pid) => [pid, shapes[pid].transformed(world[pid])]));
    for (const a of kase.parts) for (const b of kase.parts) if (a < b) assert.ok(placed[a].common(placed[b]).Volume < 1e-3, `${a} and ${b} overlap`);
    // The bolts: a clear line through both halves of each block, and a nut's socket at the far end.
    const cm = design.case_matrices().art;
    const z = dm.tileBoltHeight(kase);
    for (const { axis, at, along } of dm.tileFixings(kase)) {
      const reach = dm.TILE_BLOCK_REACH;
      const point = (a) => geom.applyPoint(cm, axis === 0 ? [a, along, z] : [along, a, z]);
      const dir = geom.applyVector(cm, axis === 0 ? [1, 0, 0] : [0, 1, 0]);
      const bolt = kernel.makeCylinder(1.4, 2 * reach - 0.2, point(at - reach + 0.1), dir);
      for (const pid of kase.parts) assert.ok(placed[pid].common(bolt).Volume < 1e-3, `${pid} is in the way of a bolt at ${at}, ${along}`);
      // Round the bolt, each half's block is solid.
      const ring = kernel.makeCylinder(4.0, 2 * reach - 4.0, point(at - reach + 2.0), dir).cut(kernel.makeCylinder(3.6, 2 * reach, point(at - reach), dir));
      const solid = kase.parts.reduce((sum, pid) => sum + placed[pid].common(ring).Volume, 0);
      assert.ok(solid > 0.5 * ring.Volume, "the block's there");
      const nut = kernel.makeCylinder(2.6, 2.0, point(at + reach - 2.5), dir).cut(kernel.makeCylinder(1.8, 4.0, point(at + reach - 3.0), dir));
      assert.ok(kase.parts.reduce((sum, pid) => sum + placed[pid].common(nut).Volume, 0) < 1e-3, "room for the nut");
    }
    // The seams: the tiles a hair apart, the plate's front otherwise whole.
    const front = Math.max(...kase.parts.map((pid) => placed[pid].bounds()[5]));
    const face = kernel.makeBox(400, 400, 0.5, [-200, -200, front - 0.5]);
    const area = kase.parts.reduce((sum, pid) => sum + placed[pid].common(face).Volume / 0.5, 0);
    const [w, d] = [kase.width + 4.0, kase.depth + 4.0];
    assert.ok(Math.abs(area - (w * d - dm.TILE_SEAM_GAP * (w + d))) < 1.0, `the front's ${area}mm2`);
  });
});

test("the picture's inlays are cut into the tiles, and its picture fills the whole plate", () => {
  const design = tiledDesign({ decorations: { top: { image: { file: "images/landscape.png", style: "fill", colours: 3 } } } });
  const kase = design.case("art");
  kernel.scope(() => {
    const [shapes, world] = buildParts(design, { log: quiet });
    const inlays = Object.keys(shapes).filter((pid) => pid.includes(".deco."));
    assert.ok(inlays.length >= 8);
    for (const pid of inlays) assert.ok(kase.parts.includes(bambu.inlayParent(pid)), pid);
    // Every tile has some of the picture; together they reach the plate's edges.
    for (const pid of kase.parts) assert.ok(inlays.some((i) => i.startsWith(`${pid}.`)), pid);
    const all = inlays.map((pid) => shapes[pid].transformed(world[pid]).bounds());
    const plate = kase.parts.map((pid) => shapes[pid].transformed(world[pid]).bounds());
    // (Fitted in keeping its shape, it reaches two opposite edges - not set in from them, as a frame's is.)
    const reaches = (k, f) => Math.abs(f(...all.map((b) => b[k])) - f(...plate.map((b) => b[k]))) < 1.0;
    assert.ok((reaches(0, Math.min) && reaches(1, Math.max)) || (reaches(2, Math.min) && reaches(3, Math.max)));
    // Each tile, with its inlays, is one object in the Bambu Studio project.
    const made = bambu.project(design, shapes);
    assert.equal(made.plates.length, 4);
    assert.deepEqual(made.warnings, []);
  });
});

test("a tiled artwork says when its tiles are too big for the bed, or too small or shallow for the bolts", () => {
  const big = tiledDesign({ min_width: 596, min_depth: 296, tiles_across: 2, tiles_down: 1 });
  assert.match(big.warnings().join("\n"), /tiles are 300\.0 x 300\.0mm, too big for the P1S's 256 x 256mm bed/);
  const h3c = tiledDesign({ min_width: 596, min_depth: 296, tiles_across: 2, tiles_down: 1 }, "H3C");
  assert.deepEqual(h3c.warnings(), []);
  assert.match(tiledDesign({ min_width: 46, min_depth: 46 }).warnings().join("\n"), /too small/);
  assert.match(tiledDesign({ height: 8.0 }).warnings().join("\n"), /too shallow/);
  // (One tile is just a plate: no blocks to fit.)
  assert.deepEqual(tiledDesign({ min_width: 46, min_depth: 46, tiles_across: 1, tiles_down: 1 }).warnings(), []);
  const design = tiledDesign();
  design.placements.push(new Placement("led", "Hole", "art", { surface: "bottom", mount: "inside" }));
  assert.match(design.warnings().join("\n"), /tiled artwork, which can't have devices/);
});

test("the design's printer beds are the printers' own", () => {
  for (const name of dm.PRINTERS) assert.deepEqual(dm.PRINTER_BEDS[name], bambu.bedSize(bambu.PRINTERS[name]));
});

test("the editor can make a frame tiled and set its tiles", () => {
  let design = tiledDesign({ frame_type: "full" });
  for (const [field, value] of [["frame_type", "tiled"], ["tiles_across", 3]]) {
    const made = applyEdit(design.to_dict(), { op: "set", kind: "case", id: "art", field, value });
    assert.ok(made.ok, made.message);
    design = made.design;
  }
  assert.equal(design.case("art").parts.length, 6);
  assert.equal(applyEdit(design.to_dict(), { op: "set", kind: "case", id: "art", field: "tiles_down", value: 0 }).ok, false);
});
