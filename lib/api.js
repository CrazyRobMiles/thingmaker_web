/* The editor's API: what the editor page asks of thingmaker, and the
answers. The Node server (server.js) serves these over HTTP; the static web
version (static/engine-worker.js) answers them in a Web Worker, on the folder
the person has given it. Both get their files through "#files".

createApi(places) returns {"METHOD /api/route": handler}; a handler takes
{body, query} (query has .get(name)) and returns the answer, or throws. The
live build, full builds and uploads' transport are the host's own. */
import * as files from "#files";
import * as bambu from "./bambu.js";
import { defaultOutputDir, outputStem } from "./builder.js";
import * as catalogue from "./catalogue.js";
import { CaseSpec, Design, DesignError } from "./design.js";
import { applyEdit, subassemblyChanged } from "./edits.js";
import * as engraving from "./engraving.js";
import * as imports from "./imports.js";
import * as kernel from "./kernel.js";
import { fileStem } from "./numbers.js";
import * as stl from "./stl.js";
import * as subassemblies from "./subassemblies.js";
import { placementTemplate, templatePath } from "./template.js";
import { meta, view } from "./view.js";
import { inlayTestDesign } from "./inlaytest.js";
import * as palettes from "./palettes.js";
import { pictureWithPoster } from "./decoration.js";
import * as poster from "./poster.js";

export const IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".bmp", ".gif"];

/** The folders thingmaker keeps things in, under `root`. */
export function folders(root, designsDir = null) {
  return {
    root,
    designs: designsDir || files.join(root, "designs"),
    output: files.join(root, "output"),
    images: files.join(root, "images"),
    uploads: files.join(root, "uploads"),
    fonts: files.join(root, "fonts"),
    palettes: files.join(root, "palettes"),
    posters: files.join(root, poster.FOLDER),
    subassemblies: subassemblies.SUBASSEMBLIES_DIR,
  };
}

/** A design dict as the editor gets it, with its view. */
export function present(design) {
  return { design: design.to_dict(), view: view(design) };
}

export function listDir(dir, filter) {
  const entries = [];
  for (const entry of files.readdir(dir)) {
    if (entry.name.startsWith(".")) continue;
    const full = files.join(dir, entry.name);
    const ext = files.extname(entry.name).toLowerCase();
    const wanted = filter === "json" ? ext === ".json" : filter === "stl" ? ext === ".stl" : filter === "3mf" ? ext === ".3mf"
      : filter === "image" ? IMAGE_EXTS.includes(ext) : filter === "dir" ? false : true;
    if (entry.dir || wanted) entries.push({ name: entry.name, path: full, dir: entry.dir });
  }
  entries.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  return entries;
}

/** Keep an uploaded file (`bytes`, named `name`) in uploads/, or images/ for
`to` "images", without replacing anything there (the same file uploaded
again is the one already there). Returns its path. */
export function saveUpload(where, name, bytes, to) {
  return imports.keepFile(to === "images" ? where.images : where.uploads, name || "upload", bytes);
}

/** The routes. `where` is folders(); `extra` may give {places: [[label,
path]], drives: () => [...], onSubassemblySaved: async () => {}}. */
export function createApi(where, extra = {}) {
  // (A design not saved yet: named after it.)
  const outputDirFor = (designPath, designName = null) =>
    (designPath ? defaultOutputDir(designPath) : files.join(where.output, outputStem(null, designName)));
  const snapshotCache = new Map(); // output dir -> [manifest mtime, snapshot dict]
  // (A new design's palette: the default's, or none if it can't be had.)
  const newPalette = () => {
    try {
      return palettes.forDesign(palettes.defaultPalette(where.palettes));
    } catch (e) {
      return null;
    }
  };
  const paletteList = () => ({ palettes: palettes.list(where.palettes).map(({ name, colours, isDefault }) => ({ name, colours, isDefault })) });
  return {
    outputDirFor,

    // The palettes (lib/palettes.js), the default first: {palettes: [{name, colours: [{colour, type, name}], isDefault}]}.
    "GET /api/palettes": () => paletteList(),

    // A palette made from the filaments a Bambu Studio project (body.path, a .3mf) is set up with, kept as body.name.
    "POST /api/palettes/import": ({ body }) => {
      const file = files.resolve(String(body.path || ""));
      if (!files.isFile(file)) throw new Error(`no file ${body.path}`);
      try {
        palettes.import3mf(where.palettes, file, String(body.name || ""));
      } catch (e) {
        throw new Error(`${files.basename(file)}: ${e.message}`);
      }
      return paletteList();
    },

    "POST /api/palettes/default": ({ body }) => {
      palettes.setDefault(where.palettes, String(body.name || ""));
      return paletteList();
    },

    "POST /api/palettes/delete": ({ body }) => {
      palettes.remove(where.palettes, String(body.name || ""));
      return paletteList();
    },

    "GET /api/meta": () => meta(),

    // A new design: empty, or (withCase) with one empty case (thing1) to start from.
    "POST /api/new": ({ body }) => {
      const design = new Design({ name: String(body.name || "").trim() || "Untitled",
        cases: body.withCase ? [new CaseSpec("thing1")] : [], palette: newPalette() });
      design.relayout();
      return present(design);
    },

    // What a new design called name would share with what's there already:
    // the design file it'd be saved as (as Save suggests), and the output
    // folder it'd build into - each its path, or null.
    "GET /api/namecheck": ({ query }) => {
      const name = query.get("name") || "";
      const design = files.join(where.designs, `${fileStem(name)}.json`);
      const output = files.join(where.output, outputStem(null, name));
      return { design: files.isFile(design) ? design : null, output: files.isDir(output) ? output : null };
    },

    // The inlay test print (lib/inlaytest.js), as a new design.
    "POST /api/inlaytest": () => present(inlayTestDesign()),

    "POST /api/open": ({ body }) => {
      const file = files.resolve(String(body.path));
      return { ...present(Design.load(file)), path: file };
    },

    "POST /api/view": ({ body }) => present(Design.from_dict(body.design)),

    "POST /api/edit": ({ body }) => {
      const result = applyEdit(body.design, body.edit);
      return { ok: result.ok, message: result.message || null, select: result.select || null, fit: Boolean(result.fit),
        ...present(result.design) };
    },

    "POST /api/save": ({ body }) => {
      let file = files.resolve(String(body.path));
      if (!files.extname(file)) file += ".json";
      const design = Design.from_dict(body.design);
      files.mkdir(files.dirname(file));
      design.save(file);
      return { path: file };
    },

    "GET /api/paths": ({ query }) => {
      const designPath = query.get("path") || null;
      return { outputDir: outputDirFor(designPath, query.get("name")), designsDir: where.designs, sep: files.sep, imagesDir: where.images,
        outputRoot: where.output, subassembliesDir: where.subassemblies };
    },

    // A picture a design names: where it is ("located"), and the path to
    // put in the design for it ("stored": relative to the thingmaker folder).
    "GET /api/picture": ({ query }) => {
      const p = query.get("path") || "";
      return { located: files.locate(p), stored: files.storedPath(p) };
    },

    // What a surface's picture's colours come out as (engraving.colourPreview()),
    // for the editor to show: {preview} or {problem}. A stamp's (body.placement) or a decoration's.
    "POST /api/picture/preview": ({ body }) => {
      const design = Design.from_dict(body.design);
      const image = body.placement ? design.placement(String(body.placement)).make().settings.image
        : (design.case(String(body.case)).decorations[String(body.surface)] || {}).image;
      if (!image || !image.file) return { preview: null };
      const file = files.locate(image.file);
      if (!files.isFile(file)) return { preview: null, problem: `no file ${image.file}` };
      const picture = image.poster ? pictureWithPoster(file, image.poster) : file;
      if (image.poster && !picture.poster) return { preview: null, problem: `no poster ${image.poster} (in the posters folder)` };
      try {
        return { preview: engraving.colourPreview(picture, image) };
      } catch (e) {
        return { preview: null, problem: e.message };
      }
    },

    // A picture itself (engraving.pictureImage()), for the editor to show on
    // the face it's on: {image} or {problem}.
    "POST /api/picture/image": ({ body }) => {
      const file = files.locate(String(body.path || ""));
      if (!files.isFile(file)) return { image: null, problem: `no file ${body.path}` };
      try {
        return { image: engraving.pictureImage(file) };
      } catch (e) {
        return { image: null, problem: e.message };
      }
    },

    // The posters (lib/poster.js) in the posters folder: {posters: [{name, picture, filaments: the
    // name of the filaments it's matched to, or null}]}.
    "GET /api/posters": () => {
      const out = [];
      if (files.isDir(where.posters)) {
        for (const entry of files.readdir(where.posters)) {
          if (entry.dir || !entry.name.toLowerCase().endsWith(".json")) continue;
          try {
            const p = poster.parse(files.readText(files.join(where.posters, entry.name)));
            out.push({ name: p.name || files.basename(entry.name, ".json"), picture: p.picture, filaments: p.filaments ? p.filaments.name : null });
          } catch (e) {
            // (Not a poster.)
          }
        }
      }
      return { posters: out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })) };
    },

    // The size in pixels of a case's surface's picture: {width, height}, or {problem}.
    "POST /api/picture/size": ({ body }) => {
      const design = Design.from_dict(body.design);
      const image = (design.case(String(body.case)).decorations[String(body.surface)] || {}).image;
      if (!image || !image.file) return { problem: "there's no picture" };
      const file = files.locate(image.file);
      if (!files.isFile(file)) return { problem: `no file ${image.file}` };
      try {
        const [width, height] = engraving.imageSize(file);
        return { width, height };
      } catch (e) {
        return { problem: e.message };
      }
    },

    // The filaments a Bambu Studio project (a .3mf) uses: {filaments: [{colour, type, name}...]}.
    "POST /api/filaments": ({ body }) => {
      const file = files.resolve(String(body.path || ""));
      if (!files.isFile(file)) throw new Error(`no file ${body.path}`);
      try {
        return { filaments: bambu.projectFilaments(files.readFile(file)) };
      } catch (e) {
        throw new Error(`${files.basename(file)}: ${e.message}`);
      }
    },

    "GET /api/browse": ({ query }) => {
      const filter = query.get("filter") || "";
      let dir = query.get("dir");
      if (!dir) dir = filter === "image" ? where.images : filter === "stl" || filter === "3mf" ? where.output : where.designs;
      dir = files.resolve(dir);
      while (!files.isDir(dir)) {
        const up = files.dirname(dir);
        if (up === dir) break;
        dir = up;
      }
      const parent = files.dirname(dir) === dir ? null : files.dirname(dir);
      const places = (extra.places || [["Designs", where.designs], ["Output", where.output], ["Pictures", where.images],
        ["Subassemblies", where.subassemblies], ["Uploads", where.uploads], ["Palettes", where.palettes]]).filter(([, p]) => files.isDir(p));
      return { dir, parent, entries: listDir(dir, filter), places, drives: extra.drives ? extra.drives() : [], sep: files.sep };
    },

    "GET /api/buildstate": ({ query }) => {
      const designPath = query.get("path");
      if (!designPath) return { manifestMtime: null };
      const outDir = outputDirFor(designPath);
      const manifest = files.stat(files.join(outDir, "manifest.json"));
      if (!manifest) return { manifestMtime: null };
      const mtime = manifest.mtimeMs;
      const cached = snapshotCache.get(outDir);
      if (!cached || cached[0] !== mtime) {
        let snapshot = {};
        const snapshotPath = files.join(outDir, "design.json");
        try {
          snapshot = files.exists(snapshotPath) ? Design.load(snapshotPath).to_dict() : {};
        } catch (e) {
          snapshot = {};
        }
        snapshotCache.set(outDir, [mtime, snapshot]);
      }
      const known = Number(query.get("known"));
      if (known === mtime) return { manifestMtime: mtime };
      return { manifestMtime: mtime, snapshot: snapshotCache.get(outDir)[1] };
    },

    "POST /api/template": ({ body }) => {
      const design = Design.from_dict(body.design);
      const spec = design.placement(body.placement);
      let file = body.path ? files.resolve(String(body.path)) : templatePath(outputDirFor(body.designPath || null), spec);
      if (!files.extname(file)) file += ".stl";
      files.mkdir(files.dirname(file));
      kernel.writeStl(placementTemplate(design, spec), file);
      return { path: file };
    },

    "GET /api/stls": ({ query }) => {
      const source = files.resolve(String(query.get("path")));
      let found = [];
      if (files.isDir(source)) {
        found = files.readdir(source).map((e) => e.name).filter((n) => n.toLowerCase().endsWith(".stl")).sort()
          .map((n) => files.join(source, n));
      } else if (files.isFile(source)) found = [source];
      return { files: found.map((f) => ({ name: files.basename(f).replace(/\.[^.]*$/, ""), path: f, mtime: files.stat(f)?.mtimeMs ?? null })) };
    },

    "GET /api/stlbounds": ({ query }) => ({ bounds: stl.bounds(files.resolve(String(query.get("path")))) }),

    // Bringing things in from elsewhere on the computer (lib/imports.js).
    "POST /api/import/check": ({ body }) => imports.needs(body.design),

    "POST /api/import/design": ({ body }) => {
      const pictures = {};
      for (const p of body.pictures || []) pictures[p.file] = { name: p.name, bytes: new Uint8Array(p.bytes) };
      return { path: imports.importDesign(where, body.design, { name: body.name, pictures }) };
    },

    "POST /api/import/subassembly": async ({ body }) => {
      const contents = {};
      for (const [rel, bytes] of Object.entries(body.files || {})) contents[rel] = new Uint8Array(bytes);
      const result = imports.importSubassembly(where, contents, { fallback: body.fallback || "", replace: Boolean(body.replace) });
      if ((result.status === "added" || result.status === "replaced") && extra.onSubassemblySaved) {
        await extra.onSubassemblySaved(files.join(where.subassemblies, result.name));
      }
      return { ...result, meta: meta() };
    },

    "GET /api/subassembly": ({ query }) => {
      const cls = catalogue.CATALOG[query.get("name")];
      if (!cls || !cls.SPEC || !cls.SPEC.name) throw new DesignError(`No subassembly ${query.get("name")}`);
      return { spec: cls.SPEC };
    },

    "POST /api/subassembly/save": async ({ body }) => {
      const name = String(body.name || "").trim();
      if (!body.overwrite && name in catalogue.CATALOG) throw new Error(`there is already a device or subassembly called ${name}`);
      const folder = catalogue.createSubassembly(name, String(body.mock || "").trim(), {
        cutouts: body.cutouts || [], mountings: body.mountings || {}, displayName: String(body.displayName || "").trim() || name,
        description: String(body.description || "").trim(), overwrite: Boolean(body.overwrite),
      });
      if (extra.onSubassemblySaved) await extra.onSubassemblySaved(folder);
      const out = { folder, meta: meta() };
      if (body.design) Object.assign(out, kernel.scope(() => present(subassemblyChanged(body.design, name))));
      return out;
    },
  };
}
