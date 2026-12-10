// A case's stand (lib/stand.js): feet on one wall, leaning it back; and a
// device that goes up through the lid, its face level with the lid's outside.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildParts, check } from "../lib/builder.js";
import { CaseSpec, Design, DesignError, Placement, partInCaseMatrix } from "../lib/design.js";
import { PillarType } from "../lib/devices.js";
import * as kernel from "../lib/kernel.js";
import * as stand from "../lib/stand.js";

const near = (a, b, what, within = 1e-6) => assert.ok(Math.abs(a - b) <= within, `${what}: ${a} isn't ${b}`);

function displayCase(options = {}) {
  const design = new Design({ cases: [new CaseSpec("box", { style: "Square", stand: "front", ...options })] });
  design.placements.push(new Placement("screen", "ESP32_S3_Touch_LCD_7", "box"));
  design.relayout();
  return design;
}

test("a display through the lid makes the case the height that puts its glass on the lid's outside", () => {
  const design = displayCase();
  const kase = design.cases[0];
  const item = design.placements[0].make();
  near(kase.height + kase.lid_thickness, item.lid_top(), "the lid's outside");
  near(item.lid_top() + 2.0, item.board_frame()[2], "the glass's face, its thickness above it");
  // (Whatever height it had, and with fit_height or not.)
  const tall = new Design({ cases: [new CaseSpec("box", { style: "Square", height: 60.0 })] });
  tall.placements.push(new Placement("screen", "ESP32_S3_Touch_LCD_7", "box"));
  tall.relayout();
  near(tall.cases[0].height, item.lid_top() - 3.0, "the height");
  // Thicker glass, a lower lid.
  const thick = displayCase();
  thick.placements[0].params = { glassThickness: 3.0 };
  thick.relayout();
  near(thick.cases[0].height, kase.height - 1.0, "the height with 3mm glass");
  near(kase.width, 192.96 + 1.0, "the width", 1e-3);
  // Screwed from outside the floor, through it and the pillars, into its standoffs.
  assert.equal(item.pillarType, PillarType.NUT_AND_BOLT);
  assert.deepEqual(design.problems(), []);
});

test("a stand's feet lean the case back, reaching behind it far enough to keep it standing", () => {
  const kase = displayCase().cases[0];
  const outline = stand.footOutline(kase);
  const [, , , tip, front] = outline;
  const top = kase.height + kase.lid_thickness;
  const back = -kase.base_thickness;
  // The sole slopes at the tilt: thicker under the lid's edge.
  near(Math.atan2(front[0] - tip[0], front[1] - tip[1]) * 180 / Math.PI, 15.0, "the sole's slope");
  near(front[1], top, "the front tip's height");
  near(tip[1], back - 40.0, "the back tip");
  // Its middle (the case's, and so roughly what's in it) is over the sole, between the tips.
  const middle = [-(kase.depth / 2.0 + kase.wall_thickness), (top + back) / 2.0];
  const along = [tip[0] - front[0], tip[1] - front[1]];
  const f = ((middle[0] - front[0]) * along[0] + (middle[1] - front[1]) * along[1]) / (along[0] ** 2 + along[1] ** 2);
  assert.ok(f > 0.1 && f < 0.9, `the middle is ${f} of the way along the sole`);
});

test("a stand's feet are parts of their own, lying flat, screwed into bosses in the floor", () => {
  const design = displayCase();
  const kase = design.cases[0];
  assert.deepEqual(kase.parts, ["box.base", "box.lid", "box.foot1", "box.foot2"]);
  kernel.scope(() => {
    const [shapes] = buildParts(design, { log: () => {} });
    const [parts, problems] = check(design, shapes, () => {});
    assert.deepEqual(problems, []);
    for (const pid of kase.parts) assert.equal(parts[pid].solids, 1, pid);
    // Each foot lies on its side (its outline on the bed), its width up.
    const b = shapes["box.foot1"].bounds();
    near(b[4], 0.0, "a foot's bottom");
    near(b[5], kase.stand_width, "a foot's top");
    // In the case: under the front wall, 15mm in from its ends, reaching from the lid's outside to 40mm behind the floor.
    const placed = shapes["box.foot2"].transformed(partInCaseMatrix(kase, "box.foot2")).bounds();
    near(placed[0], -kase.wall_thickness + 15.0, "the foot's end", 1e-3);
    near(placed[5], kase.height + kase.lid_thickness, "the foot's front", 1e-3);
    near(placed[4], -kase.base_thickness - 40.0, "the foot's back", 1e-3);
    assert.ok(placed[2] < -kase.wall_thickness, "it's under the front wall");
    // The floor has the bosses (more of it than without a stand), and the feet have their screw holes.
    const plain = new Design({ cases: [new CaseSpec("box", { style: "Square", width: kase.width, depth: kase.depth, height: kase.height,
      min_width: kase.width, min_depth: kase.depth })] });
    const [plainShapes] = buildParts(plain, { log: () => {} });
    assert.ok(shapes["box.base"].Volume > plainShapes["box.base"].Volume);
    const solid = kernel.makePrism(stand.footOutline(kase), kase.stand_width);
    assert.ok(shapes["box.foot1"].Volume < solid.Volume - 50, "the screw holes");
  });
});

test("a stand's settings are checked, and kept in the file only when there's one", () => {
  assert.throws(() => new CaseSpec("c", { stand: "top" }), DesignError);
  assert.throws(() => new CaseSpec("c", { stand: "front", stand_tilt: 60 }), /tilt/);
  assert.throws(() => new CaseSpec("c", { stand: "front", width: 30, stand_inset: 10 }), /don't fit/);
  assert.ok(!("stand" in new CaseSpec("c").to_dict()));
  const d = new CaseSpec("c", { stand: "left", stand_tilt: 20 }).to_dict();
  assert.equal(d.stand, "left");
  assert.equal(CaseSpec.from_dict(d).stand_tilt, 20);
  // (A picture frame has none.)
  assert.equal(new CaseSpec("f", { style: "Frame", stand: "front" }).stand, "none");
});
