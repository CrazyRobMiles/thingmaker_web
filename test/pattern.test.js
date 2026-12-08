// Patterns (engraving.patternLayers(), a picture's "pattern" style): a small
// posterised picture repeated as tiles, in a grid, brick rows or at random,
// turned and coloured in turn or at random - on a face and round the band.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildParts, check } from "../lib/builder.js";
import * as decoration from "../lib/decoration.js";
import { CaseSpec, Design } from "../lib/design.js";
import * as engraving from "../lib/engraving.js";
import * as kernel from "../lib/kernel.js";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PICTURE = path.join(ROOT, "images", "camera_outline.png");
const CHUNKY = path.join(ROOT, "images", "landscape.png");
const COLOURS = "#c03030 #2050c0 #f0c020";
const quiet = () => {};

const pattern = (extra = {}) => ({ ...decoration.defaults("image"), file: PICTURE, style: "pattern", leave_out: "lightest",
  colours: 2, tile_size: 12.0, tile_colours: COLOURS, ...extra });

const sectionOf = (rings) => kernel.Section.fromRings(rings, "EvenOdd");

/** The name of the layer at (x, y), or null. */
function layerAt(layers, x, y) {
  const dot = kernel.Section.square(0.05, 0.05).translate(x - 0.025, y - 0.025);
  for (const [name, , rings] of layers) if (!sectionOf(rings).intersect(dot).isEmpty()) return name;
  return null;
}

test("a pattern's tiles take the tile colours, in turn or at random, the same for the same seed", () => {
  kernel.scope(() => {
    const grid = engraving.patternLayers(PICTURE, 100.0, 40.0, pattern());
    assert.deepEqual(grid.map(([name, rgb]) => [name, rgb]),
      [["image1", [192, 48, 48]], ["image2", [32, 80, 192]], ["image3", [240, 192, 32]]]);
    // (In turn, each colour has about a third of the tiles.)
    const areas = grid.map(([, , rings]) => sectionOf(rings).area());
    for (const a of areas) assert.ok(a > 0.25 * (areas[0] + areas[1] + areas[2]), areas.join(", "));
    const random = (seed) => engraving.patternLayers(PICTURE, 100.0, 40.0, pattern({ tiling: "random", tile_turn: "random",
      tile_angle: 0.0, colour_order: "random", seed })).map(([name, , rings]) => [name, sectionOf(rings).area().toFixed(3)]);
    assert.deepEqual(random(1), random(1));
    assert.notDeepEqual(random(1), random(2));
    // With no tile colours, the picture's own.
    const own = engraving.patternLayers(PICTURE, 100.0, 40.0, pattern({ tile_colours: "" }));
    assert.equal(own.length, 1);
    assert.throws(() => engraving.patternLayers(PICTURE, 1000.0, 1000.0, pattern({ tile_size: 1.0, tile_gap: 0.0 })), /too many/);
  });
});

test("tiles turned by a step go round in turn; a brick pattern's rows are moved half a tile", () => {
  kernel.scope(() => {
    const drawn = (extra) => kernel.Section.union(engraving.patternLayers(PICTURE, 120.0, 60.0, pattern({ tile_colours: "", ...extra }))
      .map(([, , rings]) => sectionOf(rings)));
    const plain = drawn({});
    // (Turning or moving them changes what's drawn, but not by much: the same tiles, near enough, in the same area.)
    for (const extra of [{ tile_turn: "step", tile_angle: 90.0 }, { tiling: "brick" }]) {
      const s = drawn(extra);
      assert.ok(s.subtract(plain).area() > 0.2 * plain.area(), `${JSON.stringify(extra)}: moved`);
      assert.ok(Math.abs(s.area() - plain.area()) < 0.3 * plain.area(), `${JSON.stringify(extra)}: ${s.area()} vs ${plain.area()}`);
    }
    // Stepped, the first tile (bottom left) is as it was, and the next turned a quarter.
    const first = engraving.patternLayers(PICTURE, 120.0, 60.0, pattern({ tile_colours: "", tile_turn: "step", tile_angle: 360.0 }));
    assert.equal(kernel.Section.union(first.map(([, , rings]) => sectionOf(rings))).area().toFixed(2), plain.area().toFixed(2));
  });
});

test("round the band, a pattern carries on from one end to the other", () => {
  kernel.scope(() => {
    for (const extra of [{ tile_turn: "step", tile_angle: 90.0 }, { tiling: "brick", colour_order: "random" },
      { tiling: "random", tile_turn: "random", tile_angle: 0.0 }]) {
      // (20 columns of 13mm: the ends cut through the middle of a column of tiles.)
      const [W, H] = [260.0, 40.0];
      const layers = engraving.patternLayers(CHUNKY, W, H, pattern({ file: CHUNKY, tile_gap: 1.0, ...extra }), true);
      // Just inside each end, the same thing.
      let same = 0;
      let drawn = 0;
      for (let y = 0.5; y < H; y += 0.25) {
        const [a, b] = [layerAt(layers, 0.04, y), layerAt(layers, W - 0.04, y)];
        if (a || b) drawn += 1;
        if (a && a === b) same += 1;
      }
      assert.ok(drawn > 5, `${JSON.stringify(extra)}: nothing at the ends`);
      assert.ok(same >= 0.9 * drawn, `${JSON.stringify(extra)}: ${same} of ${drawn} the same`);
    }
  });
});

test("a pattern decorates a face and the band, and builds", () => {
  for (const [surface, style] of [["front", "Rounded"], ["top", "Square"], ["around", "Bevelled"]]) {
    const design = new Design({ cases: [new CaseSpec("c", { style, height: 30.0, min_width: 80, min_depth: 50, edge: 3.0,
      decorations: { [surface]: { image: { file: PICTURE, style: "pattern", leave_out: "lightest", colours: 2, tile_size: 12.0,
        tile_colours: COLOURS, tile_turn: "random", tile_angle: 90.0, angle: surface === "top" ? 30.0 : 0.0 } } } })] });
    design.relayout();
    assert.deepEqual(design.problems(), [], surface);
    kernel.scope(() => {
      const [shapes] = buildParts(design, { log: quiet });
      const [parts, problems] = check(design, shapes);
      assert.deepEqual(problems, [], surface);
      const inlays = Object.keys(shapes).filter((pid) => pid.includes(".deco."));
      assert.deepEqual([...new Set(inlays.map((pid) => pid.slice(-6)))].sort(), ["image1", "image2", "image3"], surface);
      for (const pid of inlays) assert.ok(parts[pid].valid, pid);
    });
  }
  assert.throws(() => new Design({ cases: [new CaseSpec("c", { decorations: { front: { image: { file: PICTURE, style: "pattern",
    tile_colours: "#c03030 red" } } } })] }), /tile colours/);
});

test("turned tiles are spaced so they don't run into each other", () => {
  // (Every tile a colour of its own - a list longer than there are tiles, in turn - so each is a layer of its own.)
  const many = Array.from({ length: 300 }, (_, i) => `#${(0x100000 + i * 997).toString(16).slice(-6)}`).join(" ");
  for (const extra of [{ tile_turn: "step", tile_angle: 45.0 }, { tile_turn: "step", tile_angle: 90.0 },
    { tile_turn: "step", tile_angle: 30.0, tiling: "brick" }, { tile_turn: "random", tile_angle: 0.0 }]) {
    kernel.scope(() => {
      const layers = engraving.patternLayers(CHUNKY, 100.0, 56.0, pattern({ file: CHUNKY, tile_gap: 1.0, tile_colours: many, ...extra }));
      const sections = layers.map(([, , rings]) => sectionOf(rings));
      assert.ok(sections.length > 10, JSON.stringify(extra));
      // Each tile clear of the edges is all there: as much of it as the picture made small (none hidden under another).
      const [motif] = engraving.fillLayers(CHUNKY, 12.0, 2, 0.25, "lightest");
      const whole = kernel.Section.union(motif.map(([, , rings]) => sectionOf(rings))).area();
      let inside = 0;
      for (const s of sections) {
        const [x0, y0, x1, y1] = s.bounds();
        if (x0 < 0.5 || y0 < 0.5 || x1 > 99.5 || y1 > 55.5) continue;
        inside += 1;
        assert.ok(Math.abs(s.area() - whole) < 0.02 * whole, `${JSON.stringify(extra)}: a tile is ${s.area()}mm2, not ${whole}`);
      }
      assert.ok(inside > 3, `${JSON.stringify(extra)}: ${inside} tiles inside`);
      for (let i = 0; i < sections.length; i++) {
        for (let j = i + 1; j < sections.length; j++) {
          assert.ok(sections[i].intersect(sections[j]).area() < 1e-6, `${JSON.stringify(extra)}: tiles ${i + 1} and ${j + 1} overlap`);
        }
      }
    });
  }
});
