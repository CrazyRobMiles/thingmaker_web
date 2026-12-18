// Round and Oval cases (lib/curved.js): the wall goes round the rectangle
// what's in them is laid out in, through its corners.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildParts, check } from "../lib/builder.js";
import { CaseSpec, Design, HingeSpec, Placement, curvedSize } from "../lib/design.js";
import * as kernel from "../lib/kernel.js";

const quiet = () => {};

function picoIn(style, extra = {}) {
  const design = new Design({ cases: [new CaseSpec("c", { style, height: 25.0, ...extra })] });
  design.placements.push(new Placement("pico", "Pico", "c", { surface: "bottom", mount: "inside", x: 5, y: 5 }));
  design.relayout();
  return design;
}

/** How far out of a Round or Oval case's inside curve [x, y] (case frame) is: < 1 inside it. */
function along(kase, [x, y]) {
  const [a, b] = curvedSize(kase);
  return ((x - kase.width / 2.0) / (a / 2.0)) ** 2 + ((y - kase.depth / 2.0) / (b / 2.0)) ** 2;
}

for (const style of ["Round", "Oval"]) {
  test(`a ${style} case goes round what's in it, and builds with no problems`, () => {
    kernel.scope(() => {
      const design = picoIn(style);
      const kase = design.cases[0];
      const [a, b] = curvedSize(kase);
      if (style === "Round") assert.equal(a, b);
      else assert.ok(Math.abs(a / b - kase.width / kase.depth) < 1e-9, "an oval is the rectangle's shape");
      // The rectangle's corners are on the curve.
      assert.ok(Math.abs(along(kase, [0, 0]) - 1.0) < 1e-9);
      const [shapes] = buildParts(design, { log: quiet });
      const [, problems] = check(design, shapes);
      assert.deepEqual(problems, []);
      assert.deepEqual(design.problems(), []);
      const t = kase.wall_thickness;
      const bounds = shapes["c.base"].bounds();
      assert.ok(Math.abs(bounds[1] - bounds[0] - (a + 2 * t)) < 0.05, `${bounds}`);
      assert.ok(Math.abs(bounds[3] - bounds[2] - (b + 2 * t)) < 0.05, `${bounds}`);
      assert.ok(shapes["c.lid"].Volume > 0);
    });
  });

  test(`a ${style} case's openings cut out through its curved wall`, () => {
    const volume = (on) => kernel.scope(() => {
      const design = picoIn(style);
      design.placements[0].connector_cuts = { usb: on };
      const [shapes] = buildParts(design, { log: quiet });
      return shapes["c.base"].Volume;
    });
    assert.ok(volume(false) - volume(true) > 100.0);
  });
}

test("a Round case's minimum is its diameter, an Oval one's its size across it", () => {
  const round = new Design({ cases: [new CaseSpec("c", { style: "Round", own_size: true, min_width: 80.0, min_depth: 80.0 })] });
  round.relayout();
  for (const d of curvedSize(round.cases[0])) assert.ok(Math.abs(d - 80.0) < 1e-6, `${d}`);
  const oval = new Design({ cases: [new CaseSpec("c", { style: "Oval", own_size: true, min_width: 120.0, min_depth: 60.0 })] });
  oval.relayout();
  const [a, b] = curvedSize(oval.cases[0]);
  assert.ok(Math.abs(a - 120.0) < 1e-6 && Math.abs(b - 60.0) < 1e-6, `${a} ${b}`);
});

test("a Round or Oval case drops what needs flat walls, and says what can't go on them", () => {
  const kase = new CaseSpec("c", { style: "Oval", panels: true, snap_fit: true, stand: "back",
    decorations: { front: { text: { text: "NO" } } } });
  assert.equal(kase.panels, false);
  assert.equal(kase.stand, "none");
  assert.equal(kase.snap_fit, true, "a snap fit's kept: it goes right round");
  const design = new Design({ cases: [kase, new CaseSpec("d")] });
  design.placements.push(new Placement("pico", "Pico", "c", { surface: "front", mount: "inside", x: 5, y: 5 }));
  design.hinges.push(new HingeSpec("h", ["c", "d"]));
  design.relayout();
  const problems = design.problems().map(([message]) => message).join("\n");
  assert.match(problems, /pico: case c is oval, and nothing can go on its curved wall/);
  assert.match(problems, /its front decoration isn't made/);
  assert.match(problems, /Hinge h: case c is oval, and a hinge needs a straight edge/);
});

test("a Round case's lid is decorated within its curve", () => {
  kernel.scope(() => {
    const design = picoIn("Round", { decorations: { top: { text: { text: "WWWWWWWWWWWWWWWW", size: 30.0 } } } });
    const kase = design.cases[0];
    const [shapes] = buildParts(design, { log: quiet });
    const inlay = Object.keys(shapes).find((pid) => pid.startsWith("c.lid.deco.top"));
    assert.ok(inlay, Object.keys(shapes).join(" "));
    // (Much too wide for the lid: it's cut off at the curve, CURVED_MARGIN in from the outside.)
    const [x0, x1, y0, y1] = shapes[inlay].bounds();
    const [a] = curvedSize(kase);
    const reach = a / 2.0 + kase.wall_thickness;
    for (const [x, y] of [[x0, (y0 + y1) / 2.0], [x1, (y0 + y1) / 2.0]]) {
      const r = Math.hypot(x - kase.width / 2.0, y - kase.depth / 2.0);
      assert.ok(r < reach - 0.5, `${r} reaches past ${reach - 0.5}`);
    }
  });
});

for (const style of ["Round", "Oval"]) {
  test(`a band of text goes right round a ${style} case's wall, set into it`, () => {
    kernel.scope(() => {
      const design = picoIn(style, { decorations: { around: { text: { text: "ROUND AND ROUND THE BOX WE GO ", size: 9.0 } } } });
      const kase = design.cases[0];
      assert.deepEqual(design.problems(), []);
      const [shapes] = buildParts(design, { log: quiet });
      const [, problems] = check(design, shapes);
      assert.deepEqual(problems, []);
      const inlay = shapes["c.base.deco.around.text"];
      assert.ok(inlay && inlay.Volume > 100.0);
      // Every point of it is between the outside of the wall and its depth (1mm) in from it.
      const [a, b] = curvedSize(kase).map((d) => d / 2.0 + kase.wall_thickness);
      const mesh = inlay._m.getMesh();
      let [lo, hi] = [Infinity, -Infinity];
      for (let i = 0; i < mesh.vertProperties.length; i += mesh.numProp) {
        const [x, y] = [mesh.vertProperties[i] - kase.width / 2.0, mesh.vertProperties[i + 1] - kase.depth / 2.0];
        const r = Math.hypot(x / a, y / b);
        [lo, hi] = [Math.min(lo, r), Math.max(hi, r)];
      }
      assert.ok(hi < 1.0 + 1e-3, `${hi}`);
      assert.ok(lo > 1.0 - 1.2 / Math.min(a, b), `${lo}`);
    });
  });
}

for (const style of ["Round", "Oval"]) {
  test(`a ${style} case's lid can snap on: a ridge right round it, into a groove round the base`, async () => {
    const cases = await import("../lib/cases.js");
    kernel.scope(() => {
      const design = picoIn(style, { snap_fit: true });
      const kase = design.cases[0];
      assert.equal(kase.snap_fit, true);
      assert.deepEqual(design.problems(), []);
      const base = cases.makeBox(kase).get_base();
      const [ridge, [[, groove]]] = cases.snapParts(kase);
      // It reaches into the base's wall where there's no groove, and is clear of it where there is.
      assert.ok(ridge.common(base).Volume > 1.0);
      assert.ok(ridge.common(base.cut(groove)).Volume < 1e-6);
      const [shapes] = buildParts(design, { log: quiet });
      assert.deepEqual(check(design, shapes)[1], []);
      // (The lid's ridge is part of it, and the groove's cut from the base.)
      const plain = picoIn(style);
      const [unsnapped] = buildParts(plain, { log: quiet });
      assert.ok(shapes["c.lid"].Volume > unsnapped["c.lid"].Volume + 1.0);
      assert.ok(shapes["c.base"].Volume < unsnapped["c.base"].Volume - 1.0);
    });
  });
}
