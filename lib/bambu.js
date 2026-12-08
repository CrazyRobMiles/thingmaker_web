/* A Bambu Studio project (.3mf) of a design's printed parts, ready to slice.

Each printed part is an object of its own, made of the part and the inlays
cut into it (its decorations' and stamps' text and pictures, each colour a
part), already in place, so they print together as one model. Each object
is on a plate of its own, in the middle of the bed and the way up it's
printed (as print/<part>.stl is). It's for the printer the design's
`printer` names (PRINTERS).

Each part is printed in a filament (an AMS slot, or the printer's): the case parts in 1, and
an inlay in the one its text or picture's `filament` setting gives, or,
without that, one of its own from 2 up, shared by inlays of the same colour.

A design whose `colouring` is "painted" has each object made of just one
mesh, the part with its inlays joined into it (the builder has them fill
their pockets exactly), and its inlays' surfaces painted in their filaments,
as Bambu Studio's colour painting does: the slicer then decides how far in
from the surface each colour goes, and colours meet with nothing between
them.

The files inside are laid out as Bambu Studio lays out its own projects: the
meshes in 3D/Objects/, the objects made of them in 3D/3dmodel.model, and
the parts' filaments and the plates in Metadata/model_settings.config, and
the printer, filament and print settings in Metadata/project_settings.config
(lib/bambu-settings.js: Bambu Studio takes a project without them for one
from an old version, and loads just its shapes, on one plate). */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { H3C, P1S } from "./bambu-settings.js";
import * as kernel from "./kernel.js";
import { inlayColours } from "./view.js";

/** The printers a project can be for, by the name a design's `printer`
gives: {title, settings (its project_settings.config), wipeTower: [x, y] of
the prime tower on each plate (as Bambu Studio puts it), plate: extra
metadata for each plate, given the number of filaments}. */
export const PRINTERS = {
  P1S: { title: "Bambu Lab P1S", settings: P1S, wipeTower: ["165", "220"], plate: () => [] },
  // (Its filaments each say which nozzle and which kind of nozzle they use.)
  H3C: { title: "Bambu Lab H3C", settings: H3C, wipeTower: ["269.657", "14.9999"],
    plate: (n) => [["filament_map_mode", "Auto For Match"], ["filament_maps", Array(n).fill("1").join(" ")],
      ["filament_volume_maps", Array(n).fill("0").join(" ")]] },
};

/** A printer's bed: [width, depth] (mm), from its printable area. */
export function bedSize(printer) {
  const points = printer.settings.printable_area.map((p) => p.split("x").map(Number));
  return [0, 1].map((k) => Math.max(...points.map((p) => p[k])) - Math.min(...points.map((p) => p[k])));
}

/** How many filaments a printer's settings have: more on a plate, or a higher one, and it's a warning. */
export function filamentCount(printer) {
  return printer.settings.filament_colour.length;
}

/** The printer a design's project is for. */
export function printerOf(design) {
  const printer = PRINTERS[design.printer || "P1S"];
  if (!printer) throw new Error(`there's no printer ${JSON.stringify(design.printer)} (known: ${Object.keys(PRINTERS).join(", ")})`);
  return printer;
}

const CORE = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02";
const PRODUCTION = "http://schemas.microsoft.com/3dmanufacturing/production/2015/06";
const BAMBU = "http://schemas.bambulab.com/package/2021";
const MODEL_REL = "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel";
// The project format of the Bambu Studio its layout is copied from.
const VERSION = P1S.version;
const APPLICATION = `BambuStudio-${VERSION}`;

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** A number as written in the files: enough digits to give back the float32 (or the double) it is. */
const num = (x, digits = 9) => {
  if (x === 0 || Object.is(x, -0)) return "0";
  const s = x.toPrecision(digits);
  return String(Number(s));
};
const uuid = (kind, n) => `${n.toString(16).padStart(8, "0")}-${kind}-4c03-9d28-80fed5dfa1dc`;

/** The part an inlay is cut into (`<part>.deco.<surface>.<layer>` or
`<part>.stamp.<stamp>.<layer>`), or null if `pid` isn't an inlay. */
export function inlayParent(pid) {
  for (const mark of [".deco.", ".stamp."]) if (pid.includes(mark)) return pid.slice(0, pid.indexOf(mark));
  return null;
}

/** [[part id, [its inlay ids...]]...]: what's printed together, in the order of `pids`. */
export function printObjects(pids) {
  const objects = new Map();
  for (const pid of pids) if (inlayParent(pid) === null) objects.set(pid, []);
  for (const pid of pids) {
    const parent = inlayParent(pid);
    if (parent === null) continue;
    if (objects.has(parent)) objects.get(parent).push(pid);
    else objects.set(pid, []); // (an inlay whose part isn't built: printed on its own)
  }
  return [...objects.entries()];
}

/** The text or picture settings an inlay comes from, and which of their
filaments it is (from 0): [settings, index], or [null, 0]. */
function inlaySettings(design, pid) {
  const layer = pid.slice(pid.lastIndexOf(".") + 1);
  const kind = layer === "text" ? "text" : "image";
  const index = kind === "image" && /^image\d+$/.test(layer) ? Number(layer.slice(5)) - 1 : 0;
  try {
    if (pid.includes(".stamp.")) {
      const rest = pid.split(".stamp.")[1];
      return [design.placement(rest.slice(0, rest.lastIndexOf("."))).make().settings[kind], index];
    }
    const [parent, rest] = pid.split(".deco.");
    const surface = rest.slice(0, rest.indexOf("."));
    let kase;
    try {
      kase = design.case_of_part(parent);
    } catch (e) {
      // (A placement's part set in a case's surface, carrying on its pattern.)
      kase = design.case(design.placement(parent.slice(0, parent.lastIndexOf("."))).case);
    }
    return [kase.decorations[surface][kind], index];
  } catch (e) {
    return [null, 0];
  }
}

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

/** {part id: filament number (from 1)} for the parts `pids`: case parts in
1; inlays in what their `filament` setting says, or else - with a palette
(design.paletteColours()) - the slot of the palette colour nearest theirs,
or - without - one per colour, from 2 up, skipping those asked for. Throws
on a setting that isn't filament numbers. */
export function filaments(design, pids) {
  const out = {};
  const asked = {};
  for (const pid of pids) {
    if (inlayParent(pid) === null) {
      out[pid] = 1;
      continue;
    }
    const [settings, index] = inlaySettings(design, pid);
    const text = settings ? String(settings.filament || "").trim() : "";
    if (!text) continue;
    const numbers = text.split(/[\s,]+/).map((t) => {
      if (!/^\d+$/.test(t) || Number(t) < 1) throw new Error(`${pid}: filament ${JSON.stringify(text)} should be filament numbers, from 1 (e.g. 3, or 2 3 4)`);
      return Number(t);
    });
    if (index < numbers.length) asked[pid] = numbers[index];
  }
  const taken = new Set([1, ...Object.values(asked)]);
  const colours = inlayColours(design, pids.filter((pid) => inlayParent(pid) !== null && !(pid in asked)));
  const palette = (design.paletteColours ? design.paletteColours() : []).map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
  const nearest = (rgb) => {
    let best = 0;
    let bestDist = Infinity;
    palette.forEach((p, i) => {
      const d = p.reduce((sum, v, k) => sum + (v - rgb[k]) ** 2, 0);
      if (d < bestDist) [best, bestDist] = [i, d];
    });
    return best + 1;
  };
  const byColour = new Map();
  let next = 2;
  for (const pid of pids) {
    if (pid in out) continue;
    if (pid in asked) {
      out[pid] = asked[pid];
      continue;
    }
    if (palette.length && colours[pid]) {
      out[pid] = nearest(colours[pid]);
      continue;
    }
    const key = colours[pid] ? colours[pid].join(",") : pid;
    if (!byColour.has(key)) {
      while (taken.has(next)) next += 1;
      byColour.set(key, next);
      taken.add(next);
    }
    out[pid] = byColour.get(key);
  }
  return out;
}

/** The colour each of the project's filaments is set to ("#RRGGBB", as many
as the printer has), given `filament` ({part id: filament}, from
filaments()): the design's palette's in its slots - they're what's loaded;
in a slot past it (or with no palette), the colour of the inlays printed in
it, so the slicer shows them and matches them to the right spools; in an
unused one, the printer's own. And warnings for a filament asked to print
inlays of different colours. */
export function slotColours(design, filament, printer = printerOf(design)) {
  const own = printer.settings.filament_colour;
  const palette = design.paletteColours ? design.paletteColours() : [];
  const inlays = Object.keys(filament).filter((pid) => inlayParent(pid) !== null);
  const colours = inlayColours(design, inlays);
  const hex = (rgb) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
  const found = new Map(); // filament -> [colours...]
  for (const pid of inlays) {
    if (!colours[pid]) continue;
    const list = found.get(filament[pid]) || [];
    const c = hex(colours[pid]);
    if (!list.includes(c)) list.push(c);
    found.set(filament[pid], list);
  }
  const warnings = [];
  const out = own.map((c, i) => {
    if (palette[i]) return palette[i].toUpperCase();
    const list = found.get(i + 1) || [];
    if (list.length > 1) warnings.push(`filament ${i + 1} prints inlays of ${list.length} colours (${list.join(", ")}): it's set to the first`);
    return list.length ? list[0] : c;
  });
  return { colours: out, warnings };
}

/** Bambu Studio's paint_color for a whole triangle painted in `filament`
(from 1): its colour painting stores each triangle as a tree of smaller ones,
written a hex digit a node, last first; a triangle not split is one node, its
state - the filament - in the top two bits (3 and over: 3 there, and the rest
in a digit of its own, before it). "" for 0: not painted, the object's own. */
export function paintCode(filament) {
  if (!(filament > 0)) return "";
  if (filament > 18) throw new Error(`filament ${filament} can't be painted (at most 18)`);
  return filament < 3 ? (filament << 2).toString(16).toUpperCase() : `${(filament - 3).toString(16).toUpperCase()}C`;
}

/** A mesh (kernel.printMesh(), or paintedMesh() with each triangle's
filament to paint it, 0 for none) as 3MF XML (<mesh>...</mesh>), its corners
joined where they're the same float32 point (as a slicer reading the STL
would) - or, a painted mesh (`joined`), as its own corners are - and its
bounds. */
function meshXml({ vertices: v, triangles: t, colours = [], joined = false }) {
  const index = new Map();
  const ids = new Int32Array(v.length / 3).fill(-1);
  const lines = ["<mesh>", "<vertices>"];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const id = (i) => {
    if (ids[i] >= 0) return ids[i];
    const key = joined ? i : `${v[3 * i]},${v[3 * i + 1]},${v[3 * i + 2]}`;
    let n = index.get(key);
    if (n === undefined) {
      n = index.size;
      index.set(key, n);
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], v[3 * i + k]);
        hi[k] = Math.max(hi[k], v[3 * i + k]);
      }
      lines.push(`<vertex x="${num(v[3 * i])}" y="${num(v[3 * i + 1])}" z="${num(v[3 * i + 2])}"/>`);
    }
    ids[i] = n;
    return n;
  };
  const tris = [];
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [id(t[i]), id(t[i + 1]), id(t[i + 2])];
    const paint = paintCode(colours[i / 3]);
    if (a !== b && b !== c && a !== c) tris.push(`<triangle v1="${a}" v2="${b}" v3="${c}"${paint ? ` paint_color="${paint}"` : ""}/>`);
  }
  // (Joined apart: a big picture's mesh has far too many triangles to pass as arguments.)
  lines.push("</vertices>", "<triangles>");
  const xml = `${lines.join("\n")}\n${tris.join("\n")}\n</triangles>\n</mesh>`;
  return { xml, bounds: [lo, hi], triangles: tris.length };
}

const modelHead = (extra = "") => `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="${CORE}" xmlns:BambuStudio="${BAMBU}" xmlns:p="${PRODUCTION}" requiredextensions="p">
${extra} <metadata name="BambuStudio:3mfVersion">1</metadata>
`;

/** A Bambu Studio project of the built parts `shapes` ({part id: shape, in
its printing frame}), with `design`'s settings for the filaments: {bytes:
the .3mf file, plates: [[part ids...] per plate], filaments: {part id:
filament}, warnings: [...]}. The meshes are made in the current kernel scope.
Painted, the colours go `paintDepth` mm into the walls (the deepest inlay):
the slicer otherwise carries a colour painted on a wall right across each
layer, until it meets another. */
export function project(design, shapes, { date = new Date(), paintDepth = 1.0 } = {}) {
  const pids = Object.keys(shapes);
  const printer = printerOf(design);
  const [bedX, bedY] = bedSize(printer);
  const slots = filamentCount(printer);
  const objects = printObjects(pids);
  const filament = filaments(design, pids);
  const painted = design.colouring === "painted";
  const warnings = [];
  const files = {};
  const resources = [];
  const items = [];
  const settings = [];
  const plates = [];
  const rels = [];
  const columns = Math.ceil(Math.sqrt(objects.length) - 1e-9) || 1;
  let nextId = 1;
  // (Painted: how far the slicer takes a wall's colours in - the template's 0
  // is no limit. Set for each object too: Bambu Studio doesn't show the
  // project's setting, and puts it back to 0 when it saves the project.)
  const paintWidth = painted ? { mmu_segmented_region_max_width: String(Math.round((paintDepth > 0 ? paintDepth : 1.0) * 100) / 100) } : {};
  const objectSettings = Object.entries(paintWidth).map(([key, value]) => `    <metadata key="${key}" value="${value}"/>\n`).join("");
  objects.forEach(([pid, inlays], o) => {
    const parts = [pid, ...inlays];
    // The object's own file, its parts' meshes in it - or, painted, the one
    // mesh of them all, the inlays' surfaces painted in their filaments.
    const meshes = painted
      ? [{ pid, id: nextId++, ...meshXml(kernel.paintedMesh(shapes[pid], inlays.map((p) => [shapes[p], filament[p] === 1 ? 0 : filament[p]]))) }]
      : parts.map((p) => ({ pid: p, id: nextId++, ...meshXml(kernel.printMesh(shapes[p])) }));
    const objectId = nextId++;
    const path = `/3D/Objects/object_${o + 1}.model`;
    files[path.slice(1)] = strToU8(modelHead() + " <resources>\n" + meshes.map((m, k) =>
      `  <object id="${m.id}" p:UUID="${uuid("81cb", ((o + 1) << 16) + k)}" type="model">\n${m.xml}\n  </object>`).join("\n") +
      "\n </resources>\n <build/>\n</model>\n");
    rels.push(path);
    // Its middle at the object's origin; the object on its plate, in the middle, on the bed.
    const lo = [0, 1, 2].map((k) => Math.min(...meshes.map((m) => m.bounds[0][k])));
    const hi = [0, 1, 2].map((k) => Math.max(...meshes.map((m) => m.bounds[1][k])));
    const mid = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
    const size = [0, 1, 2].map((k) => hi[k] - lo[k]);
    if (size[0] > bedX || size[1] > bedY) {
      warnings.push(`${pid} is ${num(size[0], 4)} x ${num(size[1], 4)}mm: too big for the ${printer.title}'s ${bedX} x ${bedY}mm bed`);
    }
    const offset = `1 0 0 0 1 0 0 0 1 ${num(-mid[0], 12)} ${num(-mid[1], 12)} ${num(-mid[2], 12)}`;
    const offset4 = `1 0 0 ${num(-mid[0], 12)} 0 1 0 ${num(-mid[1], 12)} 0 0 1 ${num(-mid[2], 12)} 0 0 0 1`;
    resources.push(`  <object id="${objectId}" p:UUID="${uuid("61cb", o + 1)}" type="model">\n   <components>\n` +
      meshes.map((m, k) => `    <component p:path="${path}" objectid="${m.id}" p:UUID="${uuid("b206", ((o + 1) << 16) + k)}" transform="${offset}"/>`).join("\n") +
      "\n   </components>\n  </object>");
    const [col, row] = [o % columns, Math.floor(o / columns)];
    // (Bambu Studio puts the plates side by side in rows, a fifth of a plate apart.)
    const at = [col * bedX * 1.2 + bedX / 2, -row * bedY * 1.2 + bedY / 2, size[2] / 2];
    items.push(`  <item objectid="${objectId}" p:UUID="${uuid("b1ec", objectId)}" transform="1 0 0 0 1 0 0 0 1 ${at.map((x) => num(x, 12)).join(" ")}" printable="1"/>`);
    // Its parts' names and filaments, and its plate.
    settings.push(`  <object id="${objectId}">\n    <metadata key="name" value="${esc(pid)}"/>\n    <metadata key="extruder" value="1"/>\n` +
      objectSettings + meshes.map((m) => `    <part id="${m.id}" subtype="normal_part">
      <metadata key="name" value="${esc(m.pid)}"/>
      <metadata key="matrix" value="${offset4}"/>
      <metadata key="source_file" value="${esc(m.pid)}.stl"/>
      <metadata key="extruder" value="${filament[m.pid]}"/>
      <mesh_stat face_count="${m.triangles}" edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>
    </part>`).join("\n") + "\n  </object>");
    plates.push([o + 1, objectId, parts]);
    const used = new Set(parts.map((p) => filament[p]));
    if (used.size > slots) {
      warnings.push(`${pid}'s plate uses ${used.size} filaments (${[...used].sort((a, b) => a - b).join(", ")}): more than the ${printer.title}'s ${slots}`);
    }
    const highest = Math.max(...used);
    if (highest > slots && used.size <= slots) warnings.push(`${pid}'s plate uses filament ${highest}: the ${printer.title} has ${slots}`);
  });
  const day = date.toISOString().slice(0, 10);
  files["3D/3dmodel.model"] = strToU8(modelHead(` <metadata name="Application">${APPLICATION}</metadata>\n`) +
    ` <metadata name="Title">${esc(design.name)}</metadata>\n <metadata name="CreationDate">${day}</metadata>\n <metadata name="ModificationDate">${day}</metadata>\n` +
    ` <resources>\n${resources.join("\n")}\n </resources>\n <build p:UUID="${uuid("22b5", 0)}">\n${items.join("\n")}\n </build>\n</model>\n`);
  files["3D/_rels/3dmodel.model.rels"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${rels.map((p, k) => ` <Relationship Target="${p}" Id="rel-${k + 1}" Type="${MODEL_REL}"/>`).join("\n")}
</Relationships>
`);
  files["Metadata/model_settings.config"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<config>
${settings.join("\n")}
${plates.map(([n, objectId]) => `  <plate>
    <metadata key="plater_id" value="${n}"/>
    <metadata key="plater_name" value=""/>
    <metadata key="locked" value="false"/>
${printer.plate(slots).map(([key, value]) => `    <metadata key="${key}" value="${value}"/>
`).join("")}    <model_instance>
      <metadata key="object_id" value="${objectId}"/>
      <metadata key="instance_id" value="0"/>
      <metadata key="identify_id" value="${1000 + n}"/>
    </model_instance>
  </plate>`).join("\n")}
</config>
`);
  const { colours: filamentColours, warnings: colourWarnings } = slotColours(design, filament, printer);
  warnings.push(...colourWarnings);
  files["Metadata/project_settings.config"] = strToU8(JSON.stringify({ ...printer.settings, ...paintWidth, filament_colour: filamentColours,
    wipe_tower_x: plates.map(() => printer.wipeTower[0]), wipe_tower_y: plates.map(() => printer.wipeTower[1]) }, null, 4) + "\n");
  files["Metadata/slice_info.config"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<config>
  <header>
    <header_item key="X-BBL-Client-Type" value="slicer"/>
    <header_item key="X-BBL-Client-Version" value="${VERSION}"/>
  </header>
</config>
`);
  files["Metadata/filament_sequence.json"] = strToU8(JSON.stringify(Object.fromEntries(plates.map(([n]) =>
    [`plate_${n}`, { nozzle_sequence: [], optimal_assignment: [], sequence: [] }]))));
  files["[Content_Types].xml"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
 <Default Extension="png" ContentType="image/png"/>
 <Default Extension="gcode" ContentType="text/x.gcode"/>
</Types>
`);
  files["_rels/.rels"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="${MODEL_REL}"/>
</Relationships>
`);
  // (In the order Bambu Studio writes them; deflated, as it does.)
  const ordered = {};
  for (const name of ["[Content_Types].xml", "_rels/.rels", "3D/3dmodel.model", "3D/_rels/3dmodel.model.rels"]) ordered[name] = files[name];
  for (const [name, data] of Object.entries(files)) if (!(name in ordered)) ordered[name] = data;
  const bytes = zipSync(ordered, { level: 6, mtime: date });
  return { bytes, plates: plates.map(([, , parts]) => parts), filaments: filament, warnings };
}
