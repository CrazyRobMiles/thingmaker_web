// Palettes (lib/palettes.js): the palettes folder, palettes from Bambu Studio
// projects, the default, and a design's palette in its printer's filaments.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { strFromU8, unzipSync } from "fflate";
import { createApi, folders } from "../lib/api.js";
import * as bambu from "../lib/bambu.js";
import { buildParts } from "../lib/builder.js";
import { CaseSpec, Design, PRINTER_SLOTS } from "../lib/design.js";
import { applyEdit } from "../lib/edits.js";
import * as kernel from "../lib/kernel.js";
import * as palettes from "../lib/palettes.js";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FIXTURE = path.join(ROOT, "test", "fixtures", "filaments.3mf");
const quiet = () => {};
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "thingmaker-palettes-"));

test("the palettes folder starts with a default palette of 8 colours", () => {
  const dir = path.join(tempDir(), "palettes");
  const found = palettes.list(dir);
  assert.equal(found.length, 1);
  assert.ok(found[0].isDefault);
  assert.equal(found[0].colours.length, 8);
  assert.ok(fs.existsSync(path.join(dir, palettes.DEFAULT_FILE)));
});

test("a palette from a 3MF is kept as its name and number of colours, and can be made the default", () => {
  const dir = tempDir();
  const file = palettes.import3mf(dir, FIXTURE, "My AMS");
  assert.equal(path.basename(file), "My AMS_3.json");
  const mine = palettes.list(dir).find((p) => p.name === "My AMS");
  assert.deepEqual(mine.colours.map((c) => c.colour), ["#ffffff", "#101010", "#c03030"]);
  assert.equal(mine.colours[2].type, "PETG");
  // The same name again replaces it, whatever its number of colours.
  palettes.save(dir, "My AMS", ["#000000", "#111111", "#222222", "#333333"]);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["My AMS_4.json", "default.json"]);
  assert.throws(() => palettes.save(dir, "default", ["#000000"]), /default palette's name/);
  assert.throws(() => palettes.save(dir, "Bad", ["red"]), /isn't a colour/);
  // The default keeps its 8: the new palette's colours first.
  palettes.setDefault(dir, "My AMS");
  const colours = palettes.defaultPalette(dir).colours.map((c) => c.colour);
  assert.equal(colours.length, 8);
  assert.deepEqual(colours.slice(0, 4), ["#000000", "#111111", "#222222", "#333333"]);
  assert.deepEqual(colours.slice(4), palettes.DEFAULT_COLOURS.slice(4).map((c) => c.colour));
  palettes.remove(dir, "My AMS");
  assert.deepEqual(fs.readdirSync(dir), ["default.json"]);
});

test("a design keeps its palette, and its printer uses as many of its colours as it has filaments", () => {
  for (const [name, p] of Object.entries(bambu.PRINTERS)) assert.equal(PRINTER_SLOTS[name], bambu.filamentCount(p), name);
  const palette = { name: "Default", colours: palettes.DEFAULT_COLOURS.map((c) => c.colour) };
  const design = new Design({ name: "P", cases: [new CaseSpec("c")], palette });
  assert.deepEqual(design.paletteColours(), palette.colours.slice(0, 4));
  design.printer = "H3C";
  assert.deepEqual(design.paletteColours(), palette.colours);
  const back = Design.from_dict(JSON.parse(JSON.stringify(design.to_dict())));
  assert.deepEqual(back.palette, palette);
  assert.equal(new Design({ name: "None" }).to_dict().palette, undefined);
  const edited = applyEdit(design.to_dict(), { op: "set_palette", palette: null });
  assert.ok(edited.ok, edited.message);
  assert.equal(edited.design.palette, null);
  assert.throws(() => new Design({ palette: { name: "x", colours: ["nope"] } }), /isn't a colour/);
});

test("with a palette, inlays print in the filament nearest their colour, and the project has the palette's colours", () => {
  const colours = ["#f0f0f0", "#202020", "#c03030", "#2050c0", "#f0c020", "#30a040"];
  const design = new Design({ name: "P", palette: { name: "Six", colours }, cases: [new CaseSpec("main", {
    style: "Square", height: 20.0, min_width: 80, min_depth: 60,
    decorations: { front: { text: { text: "HI", size: 8.0, colour: "#d02020" } }, back: { text: { text: "LO", size: 8.0, colour: "#f0c020" } } } })] });
  design.relayout();
  kernel.scope(() => {
    const [shapes] = buildParts(design, { log: quiet });
    const f = bambu.filaments(design, Object.keys(shapes));
    assert.equal(f["main.base.deco.front.text"], 3); // (red's nearest)
    // On a P1S the yellow's slot 5 isn't there: it goes to the nearest of the first 4.
    assert.ok(f["main.base.deco.back.text"] <= 4);
    let settings = JSON.parse(strFromU8(unzipSync(bambu.project(design, shapes).bytes)["Metadata/project_settings.config"]));
    assert.deepEqual(settings.filament_colour, colours.slice(0, 4).map((c) => c.toUpperCase()));
    design.printer = "H3C";
    assert.equal(bambu.filaments(design, Object.keys(shapes))["main.base.deco.back.text"], 5);
    settings = JSON.parse(strFromU8(unzipSync(bambu.project(design, shapes).bytes)["Metadata/project_settings.config"]));
    assert.deepEqual(settings.filament_colour.slice(0, 6), colours.map((c) => c.toUpperCase()));
    assert.equal(settings.filament_colour.length, 8);
  });
});

test("the API lists, makes and sets palettes, and a new design starts with the default", () => {
  const where = folders(tempDir());
  const api = createApi(where);
  let { palettes: found } = api["GET /api/palettes"]();
  assert.equal(found.length, 1);
  found = api["POST /api/palettes/import"]({ body: { path: FIXTURE, name: "Shelf" } }).palettes;
  assert.deepEqual(found.map((p) => p.name), ["Default", "Shelf"]);
  assert.ok(fs.existsSync(path.join(where.palettes, "Shelf_3.json")));
  api["POST /api/palettes/default"]({ body: { name: "Shelf" } });
  const made = api["POST /api/new"]({ body: { name: "N" } });
  assert.deepEqual(made.design.palette.colours.slice(0, 3), ["#ffffff", "#101010", "#c03030"]);
  assert.equal(made.design.palette.colours.length, 8);
});

test("with no palette, each filament an inlay is printed in is set to the inlay's colour", () => {
  const design = new Design({ name: "P", printer: "H3C", cases: [new CaseSpec("main", {
    style: "Square", height: 20.0, min_width: 80, min_depth: 60,
    decorations: { front: { text: { text: "HI", size: 8.0, colour: "#d02020" } },
      back: { text: { text: "LO", size: 8.0, colour: "#2040e0" } },
      left: { text: { text: "ME", size: 8.0, colour: "#10c010", filament: "4" } },
      right: { text: { text: "TOO", size: 8.0, colour: "#f0f000", filament: "4" } } } })] });
  design.relayout();
  kernel.scope(() => {
    const [shapes] = buildParts(design, { log: quiet });
    const f = bambu.filaments(design, Object.keys(shapes));
    const { colours, warnings } = bambu.slotColours(design, f);
    const own = bambu.PRINTERS.H3C.settings.filament_colour;
    assert.equal(colours.length, 8);
    assert.equal(colours[0], own[0]); // (the case's: the printer's own)
    assert.equal(colours[f["main.base.deco.front.text"] - 1], "#D02020");
    assert.equal(colours[f["main.base.deco.back.text"] - 1], "#2040E0");
    assert.equal(colours[3], "#10C010");
    assert.match(warnings.join("\n"), /filament 4 prints inlays of 2 colours/);
    const { warnings: all } = bambu.project(design, shapes);
    assert.match(all.join("\n"), /filament 4 prints inlays of 2 colours/);
    const settings = JSON.parse(strFromU8(unzipSync(bambu.project(design, shapes).bytes)["Metadata/project_settings.config"]));
    assert.deepEqual(settings.filament_colour, colours);
  });
});
