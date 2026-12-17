/* Turn a Design into solids and STL files. The editor builds in the server
as the design changes (lib/worker.js); build.js does the same from the
command line.

For every part the order of operations is:
  1. the case style's own base or lid shell, then any recesses in it: their
     walls (and pillars, or pocket floors) added and their openings cut
  2. fuse: hinge knuckles (to each case's base), then every placement's
     fuser (pillars etc.)
  3. cut: every placement's cutter (bolt holes etc.); for hinges, the pin
     hole, room for the other case's knuckles, and each lid's notches round
     its own base's knuckles
  4. cut: connector cuts - each enabled connector cut of each placement,
     placed in the assembled design and then cut from every target part
All fusing happens before any cutting so a hole is never plugged by another
placement's pillar, and connector cuts come last so they clear anything in
their way.

Output (in outDir):
  print/<part>.stl      each part in its own (printing) frame
  assembled/<part>.stl  each part where it sits in the assembled design
  design.json           the design as built
  print/<outDir>.3mf    a Bambu Studio project of the print parts, a plate each,
                        named as outDir is (after the design's file)
                        (lib/bambu.js)
  manifest.json         part list, world matrices, solid counts and the hinge
                        check; written last, so its presence means success */
import * as files from "#files";
import * as bambu from "./bambu.js";
import * as band from "./band.js";
import * as cases from "./cases.js";
import * as decoration from "./decoration.js";
import * as devices from "./devices.js";
import * as geom from "./geom.js";
import * as kernel from "./kernel.js";
import * as stand from "./stand.js";
import { meshSolid, transformed } from "./meshes.js";
import { MIN_HINGE_LENGTH, anchorSize, edgeFrame, isSimpleFrame, isTiledFrame, lidMatrix, partInCaseMatrix, surface } from "./design.js";
import { EdgeHinge } from "./hinges.js";
import { REPO_ROOT } from "./subassemblies.js";
import { dumps, fileStem, fmtD, fmtF, fmtG, roundHalfEven } from "./numbers.js";

// Pieces smaller than this (mm3) left over by a boolean are dropped.
export const SLIVER_VOLUME = 1e-3;
// How much bigger all round, and deeper, a painted design's inlays are than
// their pockets (see buildParts()).
export const PAINT_OVERLAP = 0.01;

/** output/<design file name>/ in the repository. */
/** The name of a design's output folder: its file's, or - not saved yet -
its own name's, as the file it's saved as is suggested to be (a design with
no name: "untitled"). */
export function outputStem(designPath, designName = null) {
  if (designPath) return files.basename(designPath).replace(/\.[^.]*$/, "");
  return String(designName || "").trim() ? fileStem(designName) : "untitled";
}

export function defaultOutputDir(designPath) {
  const stem = files.basename(designPath).replace(/\.[^.]*$/, "");
  return files.join(REPO_ROOT, "output", stem);
}

/** The part id of a decoration's inlay: e.g. "main.lid.deco.top.text". */
export function decorationId(partId, surfaceName, layer) {
  return `${partId}.deco.${surfaceName}.${layer}`;
}

/** The part id of a part a placement makes of its own. */
export function extraPartId(spec, name) {
  return `${spec.id}.${name}`;
}

/** The part id of a recessed placement's baseplate. */
export function baseplateId(spec) {
  return `${spec.id}.baseplate`;
}

export function makeHinge(design, spec) {
  return new EdgeHinge(design.hinge_length(spec), {
    radius: spec.outer_radius, knuckles: spec.knuckles, knuckle_gap: spec.knuckle_gap, clearance: spec.clearance,
    anchor: spec.anchor, pin_grip_diameter: spec.pin_grip_diameter, pin_turn_diameter: spec.pin_turn_diameter,
    cable_gap: spec.cable_gap, cable_cover: spec.cable_cover, open_limit: spec.open_limit,
    pin_inner_diameter: spec.pin_inner_diameter, bolt_head_diameter: spec.bolt_head_diameter,
    bolt_head_height: spec.bolt_head_height,
  });
}

export function logLine(text) {
  console.log(text);
}

const emptyOps = () => ({ recess_fuse: [], recess_cut: [], fuse: [], cut: [], connector: [] });

/** Replace `shape` by `next`, freeing `shape` straight away (part shapes are
big, and every boolean makes a new one). */
function advance(shape, next) {
  if (next._m !== shape._m) kernel.release(shape);
  return next;
}

/** A Section moved by the 4x4 matrix `m` (a move in its plane). */
function movedSection(section, m) {
  return kernel.Section.fromRings(section.toPolygons().map((ring) => ring.map(([x, y]) => geom.applyPoint(m, [x, y, 0]).slice(0, 2))));
}

/** Case frame -> the frame of a case's part. */
function toPart(kase, pid) {
  return geom.inverseRigid(partInCaseMatrix(kase, pid));
}

/** [{part id: solid in its own frame}, {part id: world matrix}, the deepest
inlay (mm)].
placements=false builds just the case shells and their hinges - all the
hinge check needs. Must be called in a kernel.scope(). */
export function buildParts(design, { log = logLine, placements = true } = {}) {
  const cms = design.case_matrices();
  const world = {};
  for (const pid of design.part_ids()) world[pid] = design.part_matrix(pid, cms);
  const shapes = {};
  for (const kase of design.cases) {
    const box = cases.makeBox(kase);
    if (kase.panels) {
      // Each panel in its own (printing) frame.
      for (const [pid, shape] of Object.entries(cases.panelShells(kase, box, design.panel_fillet_top(kase)))) shapes[pid] = shape.transformed(toPart(kase, pid));
    } else if (kase.base_part !== kase.frame_part && kase.base_part !== kase.lid_part) {
      shapes[kase.base_part] = box.get_base();
    }
    shapes[kase.lid_part] = box.get_lid();
    if (kase.frame_part) shapes[kase.frame_part] = box.get_frame();
  }
  const ops = {};
  for (const pid of Object.keys(shapes)) ops[pid] = emptyOps();
  // A simple frame's snap fit and hook hole.
  for (const kase of design.cases) {
    if (!isSimpleFrame(kase)) continue;
    const [ridges, groove] = cases.frameSnapParts(kase);
    ops[kase.frame_part].fuse.push(["snap fit ridges", ridges]);
    ops[kase.lid_part].cut.push(["snap fit groove", groove]);
    if (kase.frame_hook) ops[kase.frame_part].cut.push(["hook hole", cases.hookHole(kase)]);
  }
  // A tiled artwork's rims, bolted blocks and hangers, on the back of its plate.
  for (const kase of design.cases) {
    if (!isTiledFrame(kase)) continue;
    const [add, cut] = cases.tiledBack(kase);
    ops[kase.lid_part].fuse.push(["tiles' rims and bolted blocks", add]);
    ops[kase.lid_part].cut.push(["tiles' bolt holes, nut sockets and hangers", cut]);
  }
  // A frame's turn buttons, and the holes in the frame for their screws.
  for (const kase of design.cases) {
    if (!kase.buttons_part) continue;
    const [buttons, holes] = cases.buttonParts(kase);
    shapes[kase.buttons_part] = buttons;
    ops[kase.buttons_part] = emptyOps();
    ops[kase.frame_part].cut.push(["turn button screw holes", holes]);
  }

  // A stand's feet, each a part of its own, and the bosses and pilot holes in
  // the floor for their screws.
  for (const kase of design.cases) {
    if (!stand.hasStand(kase)) continue;
    stand.footParts(kase).forEach((pid) => {
      shapes[pid] = stand.foot(kase);
      ops[pid] = emptyOps();
    });
    const [bosses, holes] = stand.floorParts(kase);
    const floor = kase.floor_part;
    ops[floor].fuse.push(["stand screw bosses", transformed(bosses, toPart(kase, floor))]);
    ops[floor].cut.push(["stand screw holes", transformed(holes, toPart(kase, floor))]);
  }

  for (const spec of design.hinges) {
    if (design.hinge_length(spec) < MIN_HINGE_LENGTH) {
      log(`  hinge ${spec.id}: no room for it between its margins - left out`);
      continue;
    }
    const hinge = makeHinge(design, spec);
    log(`  hinge ${spec.id}: ${hinge.knuckles} knuckles over ${fmtF(hinge.length, 1)} mm`);
    spec.cases.forEach((caseId, side) => {
      const kase = design.case(caseId);
      const inCase = edgeFrame(kase, spec.edge, spec.gap);
      const inLid = geom.mul(geom.inverseRigid(lidMatrix(kase)), inCase);
      const t = kase.wall_thickness;
      // The anchor block's size: its bottom is fixed in the case, and a gap
      // only raises its top.
      const [depth, drop] = anchorSize(kase, spec);
      // Keep the anchor block within the case's own outline (so rounded
      // corners stay rounded); the knuckles stand proud of it.
      const box = cases.makeBox(kase);
      const top = kase.height + kase.lid_thickness + spec.gap / 2.0;
      const outline = box._shaped_box(kase.width + 2 * t, kase.depth + 2 * t, top + kase.base_thickness, [-t, -t, -kase.base_thickness]);
      const anchor = transformed(hinge.anchor_shape(depth, drop), inCase).common(outline);
      let material = anchor.fuse(transformed(hinge.knuckles_shape(side), inCase));
      const cover = hinge.cable_cover_shape(side);
      if (cover) material = material.fuse(transformed(cover, inCase));
      const stop = hinge.stop_shape(top + kase.base_thickness);
      if (stop) material = material.fuse(transformed(stop, inCase));
      // (A panel case's hinge is all on the wall panel along its edge.)
      const basePart = kase.wall_part(spec.edge);
      const baseOps = ops[basePart];
      const lidOps = ops[kase.lid_part];
      const inBase = geom.mul(toPart(kase, basePart), inCase);
      baseOps.fuse.push([`hinge ${spec.id} knuckles`, transformed(material, toPart(kase, basePart))]);
      baseOps.cut.push([`hinge ${spec.id} pin hole`, transformed(hinge.pin_hole(side), inBase)]);
      baseOps.cut.push([`hinge ${spec.id} knuckle clearance`, transformed(hinge.other_clearance(side), inBase)]);
      const cable = hinge.cable_cut(side, depth, drop);
      if (cable) baseOps.cut.push([`hinge ${spec.id} cable gap`, transformed(cable, inBase)]);
      lidOps.cut.push([`hinge ${spec.id} strip`, transformed(hinge.lid_clearance(depth, drop), inLid)]);
      // Room for the heads of the bolts in the ends of the hinge: a slot open
      // at the lid's edge, so the lid fits down over them.
      const below = kase.lid_thickness + spec.gap / 2.0 + kase.join_drop + kase.lid_height + 1.0;
      const slot = hinge.bolt_head_slot(below);
      const pocket = hinge.bolt_head_pocket();
      if (slot) {
        lidOps.cut.push([`hinge ${spec.id} bolt heads`, transformed(slot, inLid)]);
        baseOps.cut.push([`hinge ${spec.id} bolt heads`, transformed(pocket, inBase)]);
      }
    });
  }

  for (const kase of design.cases) {
    const lidFromCase = geom.inverseRigid(lidMatrix(kase));
    for (const frame of design.case_screw_frames(kase)) {
      const [block, baseCut, lidCut] = cases.screwParts(kase, frame);
      // The wall it's in: the one its frame's X (into the case) points away from.
      const [dx, dy] = geom.applyVector(frame, [1, 0, 0]);
      const wall = kase.wall_part(Math.abs(dx) > 0.5 ? (dx > 0 ? "left" : "right") : dy > 0 ? "front" : "back");
      if (block) ops[wall].fuse.push(["retaining screw nut block", transformed(block, toPart(kase, wall))]);
      ops[wall].cut.push(["retaining screw", transformed(baseCut, toPart(kase, wall))]);
      ops[kase.lid_part].cut.push(["retaining screw", transformed(lidCut, lidFromCase)]);
    }
    if (kase.snap_fit) {
      const [ridges, grooves] = cases.snapParts(kase);
      if (ridges) ops[kase.lid_part].fuse.push(["snap fit ridges", transformed(ridges, lidFromCase)]);
      for (const [side, groove] of grooves) {
        const wall = kase.wall_part(side);
        ops[wall].cut.push([`snap fit groove (${side})`, transformed(groove, toPart(kase, wall))]);
      }
    }
    // A panel case's bolts: the blocks (all of a panel's at once), then the holes.
    if (!placements || !kase.panels) continue;
    const blocks = {};
    for (const bolt of design.panel_bolts(kase)) {
      const [block, grip, hole] = cases.panelBoltParts(kase, bolt);
      (blocks[bolt.block] = blocks[bolt.block] || []).push(transformed(block, toPart(kase, bolt.block)));
      ops[bolt.block].cut.push([`panel bolt into the ${bolt.side} panel`, transformed(grip, toPart(kase, bolt.block))]);
      ops[bolt.through].cut.push([`panel bolt into the ${bolt.side} panel`, transformed(hole, toPart(kase, bolt.through))]);
    }
    for (const [pid, list] of Object.entries(blocks)) ops[pid].fuse.push(["panel bolt blocks", kernel.compound(list)]);
  }

  // A painted design (its Bambu Studio project made of one mesh per part,
  // lib/bambu.js) has its pockets cut just as drawn, and each inlay a hair
  // (PAINT_OVERLAP) bigger all round and deeper, so the part and its inlays
  // join up again whole. (Exactly filling the pocket, their faces would
  // meet exactly, and joining them leaves cracks of no width where they did,
  // their corners doubled.) Their surfaces' colours are as drawn, to within it.
  const painted = design.colouring === "painted";
  const pocketOf = (section) => (painted ? section : decoration.cutSection(section));
  const inlayOf = (section, clearance) => (painted ? section.offset(PAINT_OVERLAP, "Round", 2.0, 8)
    : decoration.inlaySection(section, clearance));
  const deeper = painted ? PAINT_OVERLAP : 0.0;
  let deepest = 0.0; // the deepest inlay (mm)

  // Parts a device puts in the outside face of its surface (a battery
  // compartment's lid): [part id, the surface's part] - they take its
  // decorations, so the pattern carries on across them.
  const decorated = [];
  // Stamps: [the part, inlay part id, what to cut, what the inlay is cut
  // from], and {"case|surface": [where their text and pictures are on that
  // face (in its frame)]}.
  const stamped = [];
  const stampAreas = {};
  for (const spec of placements ? design.placements : []) {
    const item = spec.make();
    const [inPart, itemWorld, surf] = design.placement_matrices(spec, item, cms);
    let target = surf.part_id;
    let toTarget = inPart;
    const thickness = surf.thickness;
    if (design.recessed(spec, item)) {
      // The well (and its pillars) or the pocket go into the surface's part.
      // Plate style, the device itself goes onto its own baseplate, a
      // separate part; cut style, onto the pocket's floor.
      const atSurface = geom.mul(inPart, geom.inverseRigid(design._recess_drop(spec, item)), design.recess_frame(spec, item));
      ops[surf.part_id].recess_fuse.push([`${spec.id} recess`, transformed(item.recess_material(surf.thickness), atSurface)]);
      ops[surf.part_id].recess_cut.push([`${spec.id} recess`,
        transformed(item.recess_cut(Math.min(0.8, surf.thickness / 2.0)), atSurface)]);
      if (item.recess_style === "plate") {
        target = baseplateId(spec);
        shapes[target] = item.recess_baseplate(surf.thickness);
        world[target] = itemWorld;
        ops[target] = emptyOps();
        toTarget = geom.identity(); // the baseplate is as thick as the surface it stands in for
      }
      const cable = item.recess_cable_hole(surf.thickness);
      if (cable) ops[target].cut.push([`${spec.id} cable hole`, transformed(cable, toTarget)]);
    }
    const [fuser, cutter] = devices.buildGeometry(item, 0, 0, thickness);
    if (fuser) ops[target].fuse.push([spec.id, transformed(fuser, toTarget)]);
    if (cutter) ops[target].cut.push([spec.id, transformed(cutter, toTarget)]);
    // Parts a device makes of its own, in the same frame as the part it's
    // on, so their STLs line up with it.
    for (const [name, shape] of Object.entries(item.extra_parts(thickness))) {
      const pid = extraPartId(spec, name);
      shapes[pid] = transformed(shape, toTarget);
      world[pid] = world[target];
      ops[pid] = emptyOps();
      if (item.DECORATED_PARTS.includes(name)) decorated.push([pid, target]);
    }
    // A stamp: its text and picture, engraved into the part it's on, as a
    // decoration is (and on top of the face's decoration: see below).
    if (item.STAMP) {
      const [layers] = item.draw(spec.surface === "top" ? 180.0 : 0.0);
      const face = surface(design.case(spec.case), spec.surface, "outside");
      const toFace = geom.mul(geom.inverseRigid(face.case_matrix), design.placement_case_matrix(spec, item));
      const key = `${spec.case}|${spec.surface}`;
      for (const [layer, , section, depth, inlay, clearance] of layers) {
        const cut = kernel.extrudeSection(pocketOf(section), depth + 1.0, -depth);
        const fill = inlay ? kernel.extrudeSection(inlayOf(section, clearance), depth + deeper, -depth - deeper) : null;
        if (inlay) deepest = Math.max(deepest, depth);
        stamped.push([target, `${target}.stamp.${spec.id}.${layer}`, transformed(cut, toTarget), fill ? transformed(fill, toTarget) : null]);
        (stampAreas[key] = stampAreas[key] || []).push(movedSection(section, toFace));
      }
    }
    for (const cc of design.enabled_connector_cuts(spec, item)) {
      let shape;
      if (cc.mesh) {
        const [file, matrix] = cc.mesh;
        const started = Date.now();
        shape = transformed(meshSolid(file), matrix);
        log(`  ${spec.id} ${cc.name}: loaded its mesh (${shape.triangles} triangles) in ${fmtF((Date.now() - started) / 1000, 2)}s`);
      } else {
        shape = devices.union(cc.boxes.map((b) => devices.boxToShape(b)));
      }
      // A cut is the opening the connector needs out to the case - it
      // mustn't take away the device's own fixings.
      if (fuser) shape = shape.cut(fuser);
      const targets = design.connector_cut_targets(spec);
      if (design.recessed(spec, item) && item.recess_style === "plate") targets.push(baseplateId(spec));
      for (const t of targets) {
        const m = geom.mul(geom.inverseRigid(world[t]), itemWorld);
        ops[t].connector.push([`${spec.id} ${cc.name}`, transformed(shape, m)]);
      }
    }
  }

  // Decorations: each layer of text or picture on a case's outside face, as
  // [inlay part id, what to cut, what the inlay is cut from] for every part
  // of the case - a side's decoration reaches the lid's skirt too.
  const decorate = {};
  for (const pid of Object.keys(shapes)) decorate[pid] = [];
  for (const kase of placements ? design.cases : []) {
    // The band round the walls (on top of the walls' own decorations, under
    // stamps), and where it's drawn on each wall's face.
    const bandCover = {};
    const bandLayers = kase.decorations[decoration.BAND];
    if (bandLayers && decoration.decoratedParts(kase, decoration.BAND).length) {
      const path = band.bandPath(kase);
      const stretches = band.wallStretches(kase, (side) => surface(kase, side, "outside").case_matrix, path);
      // (Left out wherever a stamp on a wall is.)
      const under = [];
      for (const [side, , m] of stretches) {
        for (const area of stampAreas[`${kase.id}|${side}`] || []) under.push(movedSection(area, geom.inverseRigid(m)));
      }
      const covered = under.length ? kernel.Section.union(under) : null;
      // Each layer's inlay is a part of its own; what's cut for them all is
      // cut at once, as one solid bent round the corners (bent one by one,
      // where they meet their floors would only nearly meet).
      const parts = decoration.decoratedParts(kase, decoration.BAND);
      const toParts = parts.map((part) => geom.inverseRigid(partInCaseMatrix(kase, part)));
      const pockets = new Map(); // depth -> [cut sections]
      for (const [layer, , section, depth, inlay, clearance] of decoration.bandLayers(kase, bandLayers, covered, path)[0]) {
        const fill = inlay ? band.bandSolid(kase, inlayOf(section, clearance), -depth - deeper, 0.0, path) : null;
        if (inlay) deepest = Math.max(deepest, depth);
        pockets.set(depth, [...(pockets.get(depth) || []), pocketOf(section)]);
        parts.forEach((part, i) => {
          decorate[part].push([decorationId(part, decoration.BAND, layer), null, fill ? fill.transformed(toParts[i]) : null]);
        });
        for (const [side, [from, to], m] of stretches) {
          const along = section.intersect(kernel.Section.square(to - from, 100000.0).translate(from, -50000.0));
          if (!along.isEmpty()) (bandCover[side] = bandCover[side] || []).push(movedSection(along, m));
        }
      }
      for (const [depth, sections] of pockets) {
        const cut = band.bandSolid(kase, kernel.Section.union(sections), -depth, 1.0, path);
        if (cut) parts.forEach((part, i) => decorate[part].push([decorationId(part, decoration.BAND, `pocket ${depth}mm deep`), cut.transformed(toParts[i]), null]));
      }
    }
    for (const [name, layers] of Object.entries(kase.decorations).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
      if (name === decoration.BAND) continue;
      const surf = surface(kase, name, "outside");
      // (Left out wherever a stamp's, or the band's, text or picture is.)
      const over = [...(stampAreas[`${kase.id}|${name}`] || []), ...(bandCover[name] || [])];
      const covered = over.length ? kernel.Section.union(over) : null;
      // Each layer's inlay is a part of its own; what's cut for them is cut at
      // once, one solid for each depth (cut one by one, two colours' pockets
      // meeting at a corner could pinch what's left between them to an edge).
      const parts = decoration.decoratedParts(kase, name);
      const toParts = parts.map((part) => geom.mul(geom.inverseRigid(partInCaseMatrix(kase, part)), surf.case_matrix));
      const pockets = new Map(); // depth -> [cut sections]
      for (const [layer, , section, depth, inlay, clearance] of decoration.faceLayers(kase, surf, layers, covered)[0]) {
        pockets.set(depth, [...(pockets.get(depth) || []), pocketOf(section)]);
        const fill = inlay ? kernel.extrudeSection(inlayOf(section, clearance), depth + deeper, -depth - deeper) : null;
        if (inlay) deepest = Math.max(deepest, depth);
        parts.forEach((part, i) => decorate[part].push([decorationId(part, name, layer), null, fill ? fill.transformed(toParts[i]) : null]));
      }
      for (const [depth, sections] of pockets) {
        const cut = kernel.extrudeSection(kernel.Section.union(sections), depth + 1.0, -depth);
        parts.forEach((part, i) => decorate[part].push([decorationId(part, name, `pocket ${depth}mm deep`), cut.transformed(toParts[i]), null]));
      }
    }
  }
  // Stamps go in before the decorations, so they're on top.
  for (const [target, inlayId, cut, fill] of [...stamped].reverse()) decorate[target].unshift([inlayId, cut, fill]);
  // A part in a surface carries the pattern on across it; the opening it
  // sits in takes that piece out of the surface and its inlays.
  for (const [pid, target] of decorated) {
    decorate[pid] = (decorate[target] || []).map(([inlayId, cut, fill]) => [pid + inlayId.slice(target.length), cut, fill]);
  }

  const run = (shape, pid, stages) => {
    for (const [stage, verb] of stages) {
      for (const [label, tool] of ops[pid][stage]) {
        log(`  ${pid}: ${verb} ${label}...`);
        const started = Date.now();
        shape = advance(shape, verb === "fuse" ? shape.fuse(tool) : shape.cut(tool));
        const taken = (Date.now() - started) / 1000;
        if (taken >= 1.0) log(`    took ${fmtF(taken, 1)}s`);
      }
    }
    return shape;
  };

  for (const pid of Object.keys(shapes)) {
    let shape = run(shapes[pid], pid, [["recess_fuse", "fuse"], ["recess_cut", "cut"], ["fuse", "fuse"]]);
    // Decorations go in once everything's been added, the text first; their
    // inlays are the part where they're drawn. (What's drawn never overlaps,
    // so each inlay's cut from the part as it was before any of them: cut
    // from what the others' cuts - a hair bigger - left, it could be
    // pinched to an edge.)
    const inlays = {};
    const whole = shape;
    for (const [inlayId, cut, fill] of decorate[pid] || []) {
      log(`  ${pid}: engrave ${inlayId}...`);
      if (fill) {
        const piece = whole.common(fill);
        if (piece.Volume > SLIVER_VOLUME) inlays[inlayId] = piece;
      }
      // (Keeping the whole part till they're all cut.)
      if (cut) shape = shape === whole ? shape.cut(cut) : advance(shape, shape.cut(cut));
    }
    if (shape !== whole) kernel.release(whole);
    // Then the holes, which go through the inlays as well.
    shape = run(shape, pid, [["cut", "cut"], ["connector", "cut"]]);
    for (let [inlayId, piece] of Object.entries(inlays)) {
      piece = run(piece, pid, [["cut", "cut"], ["connector", "cut"]]);
      if (piece.Volume > SLIVER_VOLUME) {
        shapes[inlayId] = piece;
        world[inlayId] = world[pid];
      }
    }
    // Booleans meeting exactly at a face can leave flat, zero-volume slivers
    // behind as separate pieces - nothing to print, so drop them.
    const pieces = shape.Solids;
    if (pieces.length > 1 && pieces.some((p) => p.Volume < SLIVER_VOLUME)) {
      shape = advance(shape, kernel.compound(pieces.filter((p) => p.Volume >= SLIVER_VOLUME)));
    }
    shapes[pid] = shape;
  }
  // A tiled artwork's plate, and its picture's inlays, cut into its tiles.
  for (const kase of design.cases) {
    if (!isTiledFrame(kase) || !shapes[kase.lid_part]) continue;
    const lid = kase.lid_part;
    const inlays = Object.keys(shapes).filter((pid) => pid.startsWith(`${lid}.`));
    for (const [tile, region] of cases.tileRegions(kase)) {
      log(`  ${lid}: cutting out ${tile}...`);
      shapes[tile] = shapes[lid].common(region);
      for (const inlay of inlays) {
        const piece = shapes[inlay].common(region);
        if (piece.Volume > SLIVER_VOLUME) {
          shapes[tile + inlay.slice(lid.length)] = piece;
          world[tile + inlay.slice(lid.length)] = world[tile];
        } else kernel.release(piece);
      }
    }
    for (const pid of [lid, ...inlays]) {
      kernel.release(shapes[pid]);
      delete shapes[pid];
      delete world[pid];
    }
  }
  return [shapes, world, deepest];
}

/** Swing hinge `spec` through `angles` and measure how much the parts of its
two cases overlap at each one (mm3). `shapes` need only be the case shells
and hinges. Returns [[angle, overlap]...]. */
export function hingeSweep(design, shapes, spec, angles = null, log = null) {
  angles = angles || Array.from({ length: 13 }, (_, i) => i * 15);
  const original = spec.open_angle;
  const fixed = design.case(spec.cases[0]).parts;
  const moving = design.case(spec.cases[1]).parts;
  const results = [];
  try {
    for (const angle of angles) {
      spec.open_angle = angle;
      const overlap = kernel.scope(() => {
        const cms = design.case_matrices();
        const placed = {};
        for (const p of [...fixed, ...moving]) placed[p] = transformed(shapes[p], design.part_matrix(p, cms));
        let total = 0;
        for (const a of fixed) for (const b of moving) total += placed[a].common(placed[b]).Volume;
        return total;
      });
      results.push([angle, roundHalfEven(overlap, 2)]);
      if (log) log(`  hinge ${spec.id} at ${fmtD(angle)} degrees: ${overlap <= 0.01 ? "clear" : `overlap ${fmtF(overlap, 1)} mm3`}`);
    }
  } finally {
    spec.open_angle = original;
  }
  return results;
}

/** Check built parts: each should be one valid solid, and each hinge should
open 0-180 degrees without its cases touching. Returns [{part id: {solids,
valid, volume_mm3}}, problems, hinge sweeps]. */
export function check(design, shapes, log = null) {
  log = log || (() => {});
  const parts = {};
  const problems = [];
  // Parts made to be in pieces.
  const loose = new Set(design.cases.flatMap((c) => c.loose_parts));
  for (const spec of design.placements) {
    try {
      for (const name of spec.make().LOOSE_PARTS) loose.add(extraPartId(spec, name));
    } catch (e) {
      // (its own problem, reported elsewhere)
    }
  }
  for (const [pid, shape] of Object.entries(shapes)) {
    const solids = kernel.scope(() => shape.Solids.length);
    const valid = shape.isValid();
    if (solids !== 1 && !pid.includes(".inlay") && !pid.includes(".deco.") && !pid.includes(".stamp.") && !loose.has(pid)) problems.push(`${pid} is ${solids} separate solids`);
    if (!valid) problems.push(`${pid} isn't a valid closed solid`);
    parts[pid] = { solids, valid, volume_mm3: roundHalfEven(shape.Volume, 1) };
  }
  const sweeps = {};
  if (design.hinges.length) {
    // The check is about the cases and their hinge, so it uses just those.
    log("Checking the hinges open 0-180 degrees (case shells and hinges only)");
    kernel.scope(() => {
      const [shells] = buildParts(design, { log: () => {}, placements: false });
      for (const spec of design.hinges) {
        // A hinge with a stop is only checked up to it (it's meant to collide beyond).
        let angles = Array.from({ length: 13 }, (_, i) => i * 15);
        if (spec.open_limit) angles = [...angles.filter((a) => a < spec.open_limit), spec.open_limit];
        const sweep = hingeSweep(design, shells, spec, angles, log);
        sweeps[spec.id] = sweep;
        const clashes = sweep.filter(([, v]) => v > 0.01);
        if (clashes.length) {
          problems.push(`hinge ${spec.id}: the cases overlap when opened to ${clashes.map(([a, v]) => `${fmtD(a)} deg (${fmtF(v, 1)} mm3)`).join(", ")}`);
        } else {
          log(`Hinge ${spec.id} opens 0-${fmtG(angles[angles.length - 1])} degrees without the cases touching`);
        }
      }
    });
  }
  return [parts, problems, sweeps];
}

function stamp(date) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
}

/** Build `design` into `outDir`: the print and assembled STLs, design.json and
manifest.json. Returns the manifest. */
export function build(design, outDir, log = logLine) {
  const started = Date.now();
  const manifestPath = files.join(outDir, "manifest.json");
  if (files.exists(manifestPath)) files.unlink(manifestPath);
  for (const sub of ["print", "assembled"]) {
    const folder = files.join(outDir, sub);
    files.mkdir(folder);
    for (const { name } of files.readdir(folder)) if (name.toLowerCase().endsWith(".stl")) files.unlink(files.join(folder, name));
  }
  // The design as built, so the editor can tell whether the STLs are out of date.
  design.save(files.join(outDir, "design.json"));
  log(`Building ${design.name} (${design.cases.length} cases, ${design.hinges.length} hinges, ${design.placements.length} devices and subassemblies)`);
  return kernel.scope(() => {
    const [shapes, world, deepest] = buildParts(design, { log });
    const [parts, problems, sweeps] = check(design, shapes, log);
    for (const [pid, shape] of Object.entries(shapes)) {
      const printPath = files.join(outDir, "print", pid + ".stl");
      const assembledPath = files.join(outDir, "assembled", pid + ".stl");
      kernel.writeStl(shape, printPath);
      kernel.scope(() => kernel.writeStl(transformed(shape, world[pid]), assembledPath));
      const info = parts[pid];
      Object.assign(info, {
        print: files.relative(outDir, printPath).split(files.sep).join("/"),
        assembled: files.relative(outDir, assembledPath).split(files.sep).join("/"),
        world_matrix: world[pid],
      });
      log(`Wrote ${pid} (${info.solids} solid${info.solids === 1 ? "" : "s"}, ${fmtF(info.volume_mm3, 0)} mm3)`);
    }
    // The Bambu Studio project: every part on a plate, its inlays in place.
    const warnings = design.warnings();
    let project = null;
    const projectPath = files.join(outDir, "print", projectName(outDir));
    try {
      const made = kernel.scope(() => bambu.project(design, shapes, { paintDepth: deepest }));
      files.writeFile(projectPath, made.bytes);
      project = { file: files.relative(outDir, projectPath).split(files.sep).join("/"), plates: made.plates, filaments: made.filaments };
      warnings.push(...made.warnings.map((w) => `Bambu Studio project: ${w}`));
      log(`Wrote ${project.file} (${made.plates.length} plate${made.plates.length === 1 ? "" : "s"})`);
    } catch (e) {
      if (files.exists(projectPath)) files.unlink(projectPath);
      warnings.push(`the Bambu Studio project wasn't made: ${e.message}`);
    }
    const manifest = {
      design: design.name, hinge_sweeps: sweeps, built: stamp(new Date()),
      seconds: roundHalfEven((Date.now() - started) / 1000, 1), parts, project, problems, warnings,
    };
    files.writeFile(manifestPath, dumpManifest(manifest));
    for (const p of [...problems, ...manifest.warnings]) log("WARNING: " + p);
    log(`Build finished in ${fmtF(manifest.seconds, 1)}s -> ${outDir}`);
    return manifest;
  });
}

/** The Bambu Studio project's file name: named as the output folder (`outDir`)
is, after the design's file - so renaming the design doesn't leave the old
project beside a new one. */
export function projectName(outDir) {
  return `${files.basename(outDir).replace(/[<>:"/\\|?*]|\p{Cc}/gu, "_").trim() || "design"}.3mf`;
}

/** manifest.json's text. */
export function dumpManifest(manifest) {
  return dumps(manifest, (p) => p[p.length - 1] === "solids" || (p[0] === "hinge_sweeps" && p.length === 4 && p[3] === 0 &&
    Number.isInteger(manifest.hinge_sweeps[p[1]][p[2]][0])));
}

/** {print: {part: {vertices, triangles}}, world: {part: matrix}, problems} -
the parts built in memory and checked, for the editor's live view. */
export function liveBuild(design) {
  return kernel.scope(() => {
    const [shapes, world] = buildParts(design, { log: () => {} });
    const [, problems] = check(design, shapes);
    const meshes = {};
    for (const [pid, shape] of Object.entries(shapes)) meshes[pid] = shape.arrays();
    return { print: meshes, world, problems };
  });
}
