// The design model: loading, saving, layout and the problems list.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as dm from "../lib/design.js";
import * as geom from "../lib/geom.js";
import { CaseSpec, Design, DesignError, HingeSpec, Placement } from "../lib/design.js";
import * as kernel from "../lib/kernel.js";
import { buildParts, check } from "../lib/builder.js";
import { applyEdit } from "../lib/edits.js";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// The example designs everyone sees (designs/, published with the web
// version), and the ones the tests use (test/designs/, which isn't).
const DESIGN_FOLDERS = [path.join(ROOT, "designs"), path.join(ROOT, "test", "designs")];

function boxCase(id = "case", extra = {}) {
  return new CaseSpec(id, { style: "Square", height: 30.0, ...extra });
}

test("every example and test design loads, and saving it again changes nothing", () => {
  for (const folder of DESIGN_FOLDERS) {
    for (const name of fs.readdirSync(folder).filter((n) => n.endsWith(".json"))) {
      kernel.scope(() => {
        const first = Design.load(path.join(folder, name)).dumps();
        const again = Design.from_dict(JSON.parse(first)).dumps();
        assert.equal(again, first, name);
      });
    }
  }
});

test("files are written the same way every time", () => {
  const design = new Design({ name: "Tést", cases: [boxCase()] });
  const text = design.dumps();
  assert.match(text, /"version": 2,/);
  assert.match(text, /"width": 100\.0,/);
  assert.match(text, /"position": \[\n {8}0\.0,/);
  assert.match(text, /"name": "T\\u00e9st"/);
});

test("bad designs are refused with a reason", () => {
  assert.throws(() => Design.from_dict({ format: "something-else" }), DesignError);
  assert.throws(() => Design.from_dict({ version: 99 }), /newer than this thingmaker/);
  assert.throws(() => new CaseSpec("c", { style: "Wobbly" }), /unknown style/);
  assert.throws(() => new CaseSpec("c", { height: -1 }), /must be positive/);
  assert.throws(() => new CaseSpec("c", { colour: "red" }), /unknown field/);
  assert.throws(() => new HingeSpec("h", ["a", "a"]), /two different cases/);
  assert.throws(() => new Placement("p", "NoSuchThing", "c"), /no device or subassembly/);
  assert.throws(() => new Placement("p", "Hole", "c", { stick: ["left", "right"] }), /two opposite sides/);
  assert.throws(() => new Placement("p", "Hole", "c", { surface: "front", stick: ["front"] }), /can only stick to/);
  assert.throws(() => new Placement("p", "Pi3APlus", "c", { connector_cuts: { nope: true } }), /no connector cut/);
  const d = { cases: [boxCase().to_dict(), boxCase().to_dict()] };
  assert.throws(() => Design.from_dict(d), /Duplicate id/);
});

test("a case shrinks to fit what's in it, and every case gets the same size", () => {
  const design = new Design({ cases: [boxCase("a"), boxCase("b")] });
  design.placements.push(new Placement("pi", "Pi3APlus", "a", { x: 10, y: 10 }));
  design.relayout();
  const [a, b] = design.cases;
  assert.equal(a.width, 66.0);
  assert.equal(a.depth, 57.0);
  assert.equal(b.width, a.width);
  assert.equal(b.depth, a.depth);
  assert.deepEqual([design.placements[0].x, design.placements[0].y], [0.0, 0.0]);
});

test("minimums keep a case bigger, and an unstuck device stays centred", () => {
  const design = new Design({ cases: [boxCase("a", { min_width: 200.0, min_depth: 100.0 })] });
  design.placements.push(new Placement("pi", "Pi3APlus", "a", { x: 0, y: 0 }));
  design.relayout();
  const pi = design.placements[0];
  assert.equal(design.cases[0].width, 200.0);
  assert.equal(pi.x, (200 - 66) / 2);
  assert.equal(pi.y, (100 - 57) / 2);
});

test("a device stuck to a side sits its margin from it; moving it changes that margin", () => {
  const design = new Design({ cases: [boxCase("a", { min_width: 200.0, min_depth: 100.0 })] });
  design.placements.push(new Placement("pi", "Pi3APlus", "a", { stick: ["left", "front"], params: { margin_left: 5.0 } }));
  design.relayout();
  const pi = design.placement("pi");
  assert.equal(pi.x, 0.0);
  assert.equal(pi.y, 0.0);
  // The board itself is 5mm from the left wall.
  assert.equal(pi.make().board_frame()[0], 5.0);
  pi.x += 10;
  design.take_up_stuck_gaps("pi");
  assert.equal(pi.params.margin_left, 15.0);
  assert.equal(pi.x, 0.0);
});

test("renaming a case updates what refers to it; removing it takes them away", () => {
  const design = new Design({ cases: [boxCase("a"), boxCase("b")] });
  design.hinges.push(new HingeSpec("h", ["a", "b"]));
  design.placements.push(new Placement("pi", "Pi3APlus", "a", { connector_cut_targets: ["a.lid"] }));
  design.rename("a", "main");
  assert.deepEqual(design.hinges[0].cases, ["main", "b"]);
  assert.equal(design.placements[0].case, "main");
  assert.deepEqual(design.placements[0].connector_cut_targets, ["main.lid"]);
  assert.throws(() => design.rename("b", "main"), /already in use/);
  assert.throws(() => design.rename("b", "x.y"), /can't contain/);
  design.remove("main");
  assert.equal(design.hinges.length, 0);
  assert.equal(design.placements.length, 0);
});

test("a hinge places its second case, folded open about the shared edge", () => {
  const design = new Design({ cases: [boxCase("a"), boxCase("b", { height: 20.0 })] });
  design.hinges.push(new HingeSpec("h", ["a", "b"], { open_angle: 180.0, gap: 0.0 }));
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  // Opened flat, b stands upright behind a, the tops of their lids level
  // at the pivot (the outside of a's back wall, on top of its lid).
  let m = design.case_matrices().b;
  assert.ok(near(m[2][2], 1));
  assert.ok(near(geom.applyPoint(m, [0, 0, 20 + 3])[2], 30 + 3));
  assert.ok(geom.applyPoint(m, [0, 0, 0])[1] > 80 + 3);
  // Shut, it lies upside down on top of a, lid to lid.
  design.hinges[0].open_angle = 0;
  m = design.case_matrices().b;
  assert.ok(near(m[2][2], -1));
  assert.ok(near(geom.applyPoint(m, [0, 0, 20 + 3])[2], 30 + 3));
  assert.ok(design.hinge_length(design.hinges[0]) > dm.MIN_HINGE_LENGTH);
  assert.throws(() => {
    design.hinges.push(new HingeSpec("h2", ["b", "a"]));
    design.case_matrices();
  }, /loop/);
});

test("the problems list finds collisions, overhangs and short lids", () => {
  const design = new Design({ cases: [boxCase("a", { min_width: 200, min_depth: 100, lid_height: 2.0 })] });
  design.placements.push(new Placement("one", "Pi3APlus", "a", { stick: ["left"] }));
  design.placements.push(new Placement("speaker", "SmallSpeaker", "a", { surface: "left", mount: "inside", stick: ["bottom"] }));
  design.relayout();
  // The layout puts the speaker over the Pi; pushed down onto it, as a design file could have it.
  assert.ok(!design.warnings().some((p) => /collides/.test(p)));
  design.placements[1].y = 0;
  const problems = kernel.scope(() => design.warnings());
  assert.ok(problems.some((p) => p.includes("speaker collides with one")), problems.join("\n"));
  assert.ok(problems.some((p) => p.includes("too short for the retaining screws")), problems.join("\n"));
});

test("placements put on top of each other on a surface are moved apart", () => {
  const design = new Design({ cases: [boxCase("a", { min_width: 200, min_depth: 100 })] });
  design.placements.push(new Placement("one", "Pi3APlus", "a", { stick: ["left"] }));
  design.placements.push(new Placement("two", "Pi3APlus", "a", { stick: ["left"] }));
  design.relayout();
  const [one, two] = design.placements;
  // Both stuck to the left, so parted front to back.
  assert.equal(one.x, two.x);
  assert.ok(Math.abs(one.y - two.y) >= 57.0 - 1e-6, `${one.y} and ${two.y}`);
  assert.ok(!design.warnings().some((p) => /collides/.test(p)));
});

test("a new placement is centred where it's added, and named after its type", () => {
  const design = new Design({ cases: [boxCase("a")] });
  const spec = dm.newPlacement(design, "Hole", "a", "front", "outside", [20, 10]);
  assert.equal(spec.id, "hole1");
  assert.equal(spec.x, 20 - 3);
  assert.equal(spec.y, 10 - 3);
  const keyboard = dm.newPlacement(design, "NumKeyboard", "a", "top", "inside");
  assert.equal(keyboard.params.mounting, "underneath");
});

test("a case can fit its height to what's on its walls, floor and lid", () => {
  const sized = (fit, ...placements) => {
    const design = new Design({ cases: [boxCase("case", { height: 20.0, fit_height: fit })] });
    design.placements.push(...placements);
    design.relayout();
    return design;
  };
  // A 42mm speaker on a wall: its height and its margins. It's as wide as the wall is long, but its board, on 4mm
  // pillars, clears the retaining screws' nut blocks (2.7mm deep).
  const wall = sized(true, new Placement("s", "SmallSpeaker", "case", { surface: "left", mount: "inside" }));
  assert.equal(wall.cases[0].height, 52.6);
  assert.deepEqual(wall.warnings(), []);
  assert.ok(!wall.warnings().some((w) => /overhangs|sticks out/.test(w)));
  // Without fit_height, the height it was given - but grown, rather than leave the speaker sticking out of it.
  assert.equal(sized(false, new Placement("s", "SmallSpeaker", "case", { surface: "left", mount: "inside" })).cases[0].height, 52.6);
  const tall = new Design({ cases: [boxCase("case", { height: 70.0 })] });
  tall.placements.push(new Placement("s", "SmallSpeaker", "case", { surface: "left", mount: "inside" }));
  tall.relayout();
  assert.equal(tall.cases[0].height, 70.0);
  // A Pico (7.8mm, to the top of its USB socket) on the floor under a pixel ring hanging 8.4mm from the lid, 1mm apart.
  const stack = sized(true, new Placement("pico", "Pico", "case"),
    new Placement("ring", "PixelRingLightPipes", "case", { surface: "top", mount: "inside" }));
  assert.equal(stack.cases[0].height, 17.2);
  // A Pi 4's USB stack leaves through the wall, but is as tall inside.
  assert.equal(sized(true, new Placement("pi", "PI4Landscape", "case")).cases[0].height, 27.0);
  // A screen hanging from the lid faces down into the case, so it counts (on the floor, it'd go up through the lid).
  const lid = sized(true, new Placement("screen", "LCDPanel", "case", { surface: "top", mount: "inside" }),
    new Placement("pico", "Pico", "case", { stick: ["left", "front"], params: { margin_left: 3, margin_front: 3 } }));
  assert.equal(lid.cases[0].height, 33.1);
  assert.deepEqual([lid.placements[1].x, lid.placements[1].y], [0.0, 0.0]);
  assert.ok(!lid.warnings().some((w) => /collides/.test(w)));
  // A speaker on a wall sits above a battery compartment filling the floor (26mm), rather than the case growing
  // round it centred - and its grille stays below the step at the top of the wall for the lid's skirt (5.15mm).
  const box = new Design({ cases: [boxCase("case", { height: 20.0, fit_height: true })] });
  box.placements.push(new Placement("speaker", "SmallSpeaker", "case", { surface: "right", mount: "inside" }),
    new Placement("battery", "BatteryCompartment", "case", { surface: "bottom", mount: "outside", params: { back: "plate" } }));
  box.relayout();
  assert.equal(box.cases[0].height, 74.7);
  assert.deepEqual(box.warnings().filter((w) => !/nut blocks/.test(w)), []);
  // Nothing in it: the height it had.
  assert.equal(sized(true).cases[0].height, 20.0);
  // Written only when it's on.
  assert.equal(stack.to_dict().cases[0].fit_height, true);
  assert.ok(!("fit_height" in sized(false).to_dict().cases[0]));
  assert.equal(Design.from_dict(JSON.parse(stack.dumps())).cases[0].fit_height, true);
  assert.throws(() => boxCase("case", { fit_height: "yes" }), /fit_height must be true or false/);
});

test("a case's retaining screws can go without nuts", () => {
  const quiet = () => {};
  const made = (screw_nuts, ...placements) => {
    const design = new Design({ cases: [boxCase("case", { screw_nuts })] });
    design.placements.push(...placements);
    design.relayout();
    return design;
  };
  // No nut blocks: less in the base, but still one piece, with the screws' holes through its walls and the lid's skirt.
  const [withNuts, without] = [true, false].map((nuts) => kernel.scope(() => {
    const design = made(nuts);
    const [parts, problems] = check(design, buildParts(design, { log: quiet })[0]);
    assert.deepEqual(problems, []);
    assert.equal(parts["case.base"].solids, 1);
    return [parts["case.base"].volume_mm3, parts["case.lid"].volume_mm3];
  }));
  assert.ok(without[0] < withNuts[0] - 100, `${without[0]} and ${withNuts[0]}`);
  assert.ok(Math.abs(without[1] - withNuts[1]) < 0.01);
  // Nothing stands in from the walls, so a speaker on a wall needs less height.
  assert.deepEqual(made(false).wall_obstacles(made(false).cases[0]), []);
  const speaker = () => new Placement("s", "SmallSpeaker", "case", { surface: "left", mount: "inside" });
  assert.ok(made(false, speaker()).cases[0].height < made(true, speaker()).cases[0].height);
  // Written only when they're left out; set like any other case field.
  assert.ok(!("screw_nuts" in made(true).to_dict().cases[0]));
  assert.equal(made(false).to_dict().cases[0].screw_nuts, false);
  assert.equal(Design.from_dict(JSON.parse(made(false).dumps())).cases[0].screw_nuts, false);
  const edited = applyEdit(made(true).to_dict(), { op: "set", kind: "case", id: "case", field: "screw_nuts", value: false });
  assert.ok(edited.ok, edited.message);
  assert.equal(edited.design.cases[0].screw_nuts, false);
  assert.throws(() => boxCase("case", { screw_nuts: "no" }), /screw_nuts must be true or false/);
});

test("a recess's width and height are extra space round the device, half on each side", () => {
  const size = (params) => {
    const it = new Placement("p", "Pico", "case1", { params: { recess_depth: -5, ...params } }).make();
    return [it.width, it.depth];
  };
  const [w, d] = size({});
  assert.deepEqual(size({ recess_width: 1, recess_height: 4 }), [w + 1, d + 4]);
  assert.deepEqual(size({ recess_width: 90 }), [w + 90, d]);
  assert.deepEqual(size({ recess_width: -3 }), [w, d]);
  // Turned a quarter, the width still runs across the surface.
  const turned = new Placement("p", "Pico", "case1", { rotation: 90, params: { recess_depth: -5, recess_width: 10 } }).make();
  assert.deepEqual([turned.width, turned.depth], [w, d + 10]);
});

test("a case's lid can come down its sides, so it meets the base lower down", () => {
  // As the wordsearch clock's: the base and the lid the same height.
  const kase = boxCase("case", { height: 40.0, min_width: 60, min_depth: 50, join_drop: 20.0 });
  assert.equal(dm.joinHeight(kase), 20.0);
  assert.equal(kase.to_dict().join_drop, 20.0);
  assert.equal(boxCase().to_dict().join_drop, undefined, "0 isn't written to the file");
  assert.equal(CaseSpec.from_dict({ id: "c", style: "Square" }).join_drop, 0.0);
  assert.throws(() => boxCase("c", { join_drop: -1 }), /can't be negative/);
  const design = new Design({ cases: [kase] });
  design.relayout();
  kernel.scope(() => {
    const [shapes] = buildParts(design, { log: () => {} });
    const [parts, problems] = check(design, shapes);
    assert.deepEqual(problems, []);
    for (const pid of ["case.base", "case.lid"]) assert.equal(parts[pid].solids, 1, pid);
    const inCase = (pid) => shapes[pid].transformed(dm.partInCaseMatrix(kase, pid));
    const base = inCase("case.base").bounds();
    const lid = inCase("case.lid");
    // The base's walls stop at the join; the lid's sides come down to it, and its skirt on over the step below.
    assert.ok(Math.abs(base[5] - 20.0) < 1e-6, `the base's walls stop at ${base[5]}`);
    assert.ok(Math.abs(lid.bounds()[4] - (20.0 - kase.lid_height)) < 1e-6, `the lid's skirt ends at ${lid.bounds()[4]}`);
    assert.ok(lid.common(inCase("case.base")).Volume < 1e-6, "the lid and the base overlap");
    // The retaining screws and their nut blocks go down with the join.
    assert.ok(dm.screwHeight(kase) < 20.0 && dm.screwHeight(kase) > 20.0 - kase.lid_height);
  });
  // What's on a wall is in the base's wall, so it stays below the join (and below the step, if it cuts through).
  design.placements.push(new Placement("vent", "Vent", "case", { surface: "front", mount: "inside" }));
  design.relayout();
  const spec = design.placements[0];
  const item = spec.make();
  const top = Math.max(...item.body_boxes().map((b) => b.transformedBounds(design.placement_case_matrix(spec, item))[5]));
  assert.ok(top <= dm.joinHeight(design.cases[0]) - dm.lidFitDepth(design.cases[0]) + 1e-6, `the vent reaches ${top}`);
  // Too far down, there's no base wall left below the skirt.
  const low = new Design({ cases: [boxCase("c", { height: 30.0, join_drop: 26.0 })] });
  assert.match(low.problems()[0][0], /leaves no base walls below its skirt; make it at most 23\.8/);
});

test("a case sized by hand keeps its own width and depth: an empty box, or grown to fit what's in it", () => {
  const design = new Design({ cases: [boxCase("a"), boxCase("b", { own_size: true, min_width: 50.0, min_depth: 30.0 }),
    boxCase("c", { min_width: 20.0 })] });
  design.placements.push(new Placement("pi", "Pi3APlus", "a"));
  design.relayout();
  const [a, b, c] = design.cases;
  assert.ok(a.width > 50.0 && a.depth > 30.0, `${a.width} x ${a.depth}`);
  // The others share theirs; the one sized by hand is its own size.
  assert.deepEqual([c.width, c.depth], [a.width, a.depth]);
  assert.deepEqual([b.width, b.depth], [50.0, 30.0]);
  // Saved and loaded, it's still its own size.
  const back = Design.from_dict(JSON.parse(JSON.stringify(design.to_dict())));
  assert.equal(back.case("b").own_size, true);
  assert.deepEqual([back.case("b").width, back.case("b").depth], [50.0, 30.0]);
  assert.equal(back.case("a").to_dict().own_size, undefined);
  // Too small for what's put in it, it grows to fit.
  design.placements.push(new Placement("pi2", "Pi3APlus", "b"));
  design.relayout();
  assert.deepEqual([b.width, b.depth], [a.width, a.depth]);
  // Set by an edit; and hinged to a case of another size, it's a problem.
  const edited = applyEdit(new Design({ cases: [boxCase("x"), boxCase("y")] }).to_dict(),
    { op: "set", kind: "case", id: "y", field: "own_size", value: true });
  assert.ok(edited.ok, edited.message);
  const hinged = new Design({ cases: [boxCase("x", { min_width: 60.0, min_depth: 40.0 }),
    boxCase("y", { own_size: true, min_width: 40.0, min_depth: 40.0 })] });
  hinged.hinges.push(new HingeSpec("h", ["x", "y"]));
  hinged.relayout();
  assert.match(hinged.problems().map((p) => p[0]).join("\n"), /Hinge h: it joins cases x .* and y .* which aren't the same size/);
  hinged.case("y").min_width = 60.0;
  hinged.relayout();
  assert.doesNotMatch(hinged.problems().map((p) => p[0]).join("\n"), /aren't the same size/);
});

test("an empty case sized by hand builds as a box of that size", () => {
  const design = new Design({ cases: [boxCase("box", { own_size: true, min_width: 70.0, min_depth: 45.0, height: 25.0 })] });
  design.relayout();
  kernel.scope(() => {
    const [shapes] = buildParts(design, { log: () => {} });
    const [, problems] = check(design, shapes);
    assert.deepEqual(problems, []);
    const [x0, x1, y0, y1] = shapes["box.base"].bounds();
    const t = design.cases[0].wall_thickness;
    assert.ok(Math.abs(x1 - x0 - (70.0 + 2 * t)) < 1e-6 && Math.abs(y1 - y0 - (45.0 + 2 * t)) < 1e-6, `${x1 - x0} x ${y1 - y0}`);
  });
});
