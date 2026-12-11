/* Filaments: what's loaded in a printer, read from a Bambu Studio project,
and the format of the palette files they're kept in (lib/palettes.js). Apart
from the files themselves, so the poster maker's page can use it without the
rest of thingmaker. */
import { strFromU8, unzipSync } from "fflate";

export const FORMAT = "thingmaker-palette";
export const FOLDER = "palettes";

/** The filaments a Bambu Studio project (its bytes, a .3mf) is set up with,
slot 1 first: [{colour: "#rrggbb", type, name}...] (from its
Metadata/project_settings.config). */
export function projectFilaments(bytes) {
  let found;
  try {
    found = unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
      { filter: (f) => f.name === "Metadata/project_settings.config" });
  } catch (e) {
    throw new Error("it isn't a 3MF file");
  }
  const data = found["Metadata/project_settings.config"];
  if (!data) throw new Error("it has no Bambu Studio settings (save it from Bambu Studio as a project)");
  let settings;
  try {
    settings = JSON.parse(strFromU8(data));
  } catch (e) {
    throw new Error("its Bambu Studio settings can't be read");
  }
  const colours = Array.isArray(settings.filament_colour) ? settings.filament_colour : [];
  if (!colours.length) throw new Error("it doesn't say which filaments it uses");
  const at = (key, i) => (Array.isArray(settings[key]) && settings[key][i] ? String(settings[key][i]) : "");
  return colours.map((c, i) => {
    // (#RRGGBB, or #RRGGBBAA with its transparency.)
    const m = /^#?([0-9a-fA-F]{6})/.exec(String(c).trim());
    return { colour: m ? `#${m[1].toLowerCase()}` : "#808080", type: at("filament_type", i), name: at("filament_settings_id", i) };
  });
}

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
export function checkColours(colours) {
  if (!Array.isArray(colours) || !colours.length) throw new Error("a palette needs at least one colour");
  return colours.map((c) => {
    const entry = typeof c === "string" ? { colour: c } : c || {};
    return { colour: hexColour(entry.colour), type: String(entry.type ?? ""), name: String(entry.name ?? "") };
  });
}

/** A palette file's text. */
export function paletteText(name, colours) {
  return JSON.stringify({ format: FORMAT, name, colours }, null, 2) + "\n";
}

/** The palette in a file's text: {name, colours} (`name` if it doesn't say). */
export function parsePalette(text, name = "") {
  const d = JSON.parse(text);
  if (d.format !== undefined && d.format !== FORMAT) throw new Error("it isn't a thingmaker palette");
  return { name: String(d.name ?? name), colours: checkColours(d.colours) };
}
