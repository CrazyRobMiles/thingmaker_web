// Inlays' clearance, and the inlay test print (lib/inlaytest.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildParts, check } from "../lib/builder.js";
import { CaseSpec, Design, Placement } from "../lib/design.js";
import { CLEARANCES, DEPTHS, inlayTestDesign } from "../lib/inlaytest.js";
import * as kernel from "../lib/kernel.js";

const quiet = () => {};

function stamped(clearance) {
  const design = new Design({ cases: [new CaseSpec("c", { style: "Square", height: 30.0, min_width: 80, min_depth: 50 })] });
  design.placements.push(new Placement("s", "Stamp", "c", { surface: "front", mount: "outside", x: 10, y: 5,
    params: { text_text: "W#8", text_size: 9.0, text_depth: 0.8, text_clearance: clearance } }));
  design.relayout();
  return design;
}

test("an inlay with clearance is that much smaller all round, in a pocket the same as without", () => {
  const got = {};
  for (const clearance of [0.0, 0.2]) {
    kernel.scope(() => {
      const design = stamped(clearance);
      const [shapes] = buildParts(design, { log: quiet });
      const [, problems] = check(design, shapes);
      assert.deepEqual(problems, []);
      const inlay = shapes["c.base.stamp.s.text"];
      assert.ok(inlay.common(shapes["c.base"]).Volume < 1e-3, "the inlay and the base don't overlap");
      got[clearance] = { inlay: inlay.Volume, base: shapes["c.base"].Volume, bounds: inlay.bounds() };
    });
  }
  assert.equal(got[0.2].base, got[0.0].base);
  assert.ok(got[0.2].inlay < got[0.0].inlay * 0.8, `${got[0.2].inlay} < ${got[0.0].inlay}`);
  // (0.2mm in from its top and its bottom, up the wall: the inlay's z.)
  const [a, b] = [got[0.0].bounds, got[0.2].bounds];
  assert.ok(Math.abs((a[5] - a[4]) - (b[5] - b[4]) - 0.4) < 0.02, `${a} ${b}`);
});

test("a clearance can't be negative", () => {
  assert.throws(() => stamped(-0.1), /clearance can't be negative/);
});

test("the inlay test print: a sample for each depth and clearance, on a box with no problems", () => {
  const design = inlayTestDesign();
  assert.deepEqual(design.problems(), []);
  const samples = design.placements.filter((p) => p.params.text_inlay === "yes");
  assert.equal(samples.length, DEPTHS.length * CLEARANCES.length);
  for (const depth of DEPTHS) {
    for (const clearance of CLEARANCES) {
      assert.equal(samples.filter((p) => p.params.text_depth === depth && p.params.text_clearance === clearance).length, 1);
    }
  }
  // It's saved like any other design.
  assert.deepEqual(Design.from_dict(design.to_dict()).to_dict(), design.to_dict());
});
