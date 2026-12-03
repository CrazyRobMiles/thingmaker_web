/* Palettes: named sets of filament colours, kept as JSON files in the
palettes folder of thingmaker's folder, for a design to use (Design.palette).

A palette file is {format: "thingmaker-palette", name, colours: [{colour:
"#rrggbb", type, name}...]}, slot 1 first (the type and name of each filament
are a Bambu Studio project's, when it came from one, and may be empty). Its
file name is the palette's name with the number of colours after it:
"My AMS_4.json". default.json is the default palette, which a new design
starts with; it begins as DEFAULT_COLOURS (8), and any palette can be made
the default. A design uses as many of its palette's colours as its printer
has filaments (design.paletteColours()): the first four of eight on a P1S. */
import * as files from "#files";
import * as bambu from "./bambu.js";

export const FORMAT = "thingmaker-palette";
export const DEFAULT_FILE = "default.json";
export const DEFAULT_NAME = "Default";
// Slot 1 is the case's colour (lib/bambu.js prints the case parts in filament 1).
export const DEFAULT_COLOURS = [
  { colour: "#f0f0f0", type: "PLA", name: "White" },
  { colour: "#202020", type: "PLA", name: "Black" },
  { colour: "#c03030", type: "PLA", name: "Red" },
  { colour: "#2050c0", type: "PLA", name: "Blue" },
  { colour: "#f0c020", type: "PLA", name: "Yellow" },
  { colour: "#30a040", type: "PLA", name: "Green" },
  { colour: "#ff6a13", type: "PLA", name: "Orange" },
  { colour: "#808080", type: "PLA", name: "Grey" },
];

/** A colour as "#rrggbb", or throws. */
export function hexColour(c) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(c ?? "").trim());
  if (!m) throw new Error(`${JSON.stringify(c)} isn't a colour like #c03030`);
  return `#${m[1].toLowerCase()}`;
}

/** A palette's name made safe for a file name. */
export function safeName(name) {
  const safe = String(name ?? "").replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  if (!safe) throw new Error("a palette needs a name");
  return safe;
}

/** The file a palette named `name` with `count` colours is kept in. */
export function fileName(name, count) {
  return `${safeName(name)}_${count}.json`;
}

/** A palette's colours checked: [{colour, type, name}...]. */
function checkColours(colours) {
  if (!Array.isArray(colours) || !colours.length) throw new Error("a palette needs at least one colour");
  return colours.map((c) => {
    const entry = typeof c === "string" ? { colour: c } : c || {};
    return { colour: hexColour(entry.colour), type: String(entry.type ?? ""), name: String(entry.name ?? "") };
  });
}

function write(file, name, colours) {
  files.writeFile(file, JSON.stringify({ format: FORMAT, name, colours }, null, 2) + "\n");
}

function read(file) {
  const d = JSON.parse(files.readText(file));
  if (d.format !== undefined && d.format !== FORMAT) throw new Error("it isn't a thingmaker palette");
  return { name: String(d.name ?? files.basename(file, ".json")), colours: checkColours(d.colours) };
}

/** Make the folder and its default palette, if they aren't there. */
export function ensure(dir) {
  files.mkdir(dir);
  const file = files.join(dir, DEFAULT_FILE);
  if (!files.exists(file)) write(file, DEFAULT_NAME, DEFAULT_COLOURS);
}

/** The palettes in `dir`, the default first: [{name, file, colours,
isDefault}...]; files that aren't palettes are passed over. */
export function list(dir) {
  ensure(dir);
  const out = [];
  for (const entry of files.readdir(dir)) {
    if (entry.dir || !entry.name.toLowerCase().endsWith(".json") || entry.name.startsWith(".")) continue;
    const file = files.join(dir, entry.name);
    try {
      out.push({ ...read(file), file, isDefault: entry.name === DEFAULT_FILE });
    } catch (e) {
      // (Not a palette.)
    }
  }
  out.sort((a, b) => (b.isDefault - a.isDefault) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  return out;
}

/** The default palette: {name, colours}. */
export function defaultPalette(dir) {
  ensure(dir);
  try {
    return read(files.join(dir, DEFAULT_FILE));
  } catch (e) {
    return { name: DEFAULT_NAME, colours: DEFAULT_COLOURS.map((c) => ({ ...c })) };
  }
}

/** Keep a palette named `name` (replacing one of that name, whatever its
number of colours). Returns its file. */
export function save(dir, name, colours) {
  ensure(dir);
  const checked = checkColours(colours);
  const safe = safeName(name);
  if (safe.toLowerCase() === "default") throw new Error(`"${safe}" is the default palette's name: use Make default`);
  const file = files.join(dir, fileName(safe, checked.length));
  for (const p of list(dir)) {
    if (!p.isDefault && p.file !== file && safeName(p.name).toLowerCase() === safe.toLowerCase()) files.unlink(p.file);
  }
  write(file, safe, checked);
  return file;
}

/** A palette from the filaments a Bambu Studio project (the .3mf at `path`)
is set up with, kept as `name`. Returns its file. */
export function import3mf(dir, path, name) {
  return save(dir, name, bambu.projectFilaments(files.readFile(path)));
}

/** Make the palette named `name` the default. The default keeps at least
as many colours as it had (DEFAULT_COLOURS' 8, to begin with): a shorter
palette's colours come first, the old default's after them. */
export function setDefault(dir, name) {
  const chosen = list(dir).find((p) => p.name === name);
  if (!chosen) throw new Error(`no palette ${JSON.stringify(name)}`);
  if (chosen.isDefault) return;
  const old = defaultPalette(dir).colours;
  const colours = [...chosen.colours, ...old.slice(chosen.colours.length)];
  write(files.join(dir, DEFAULT_FILE), DEFAULT_NAME, colours);
}

/** Delete the palette named `name` (not the default). */
export function remove(dir, name) {
  const chosen = list(dir).find((p) => p.name === name && !p.isDefault);
  if (!chosen) throw new Error(`no palette ${JSON.stringify(name)} to delete`);
  files.unlink(chosen.file);
}

/** A palette as a design keeps it: {name, colours: ["#rrggbb"...]}. */
export function forDesign(palette) {
  return { name: palette.name, colours: palette.colours.map((c) => c.colour) };
}
