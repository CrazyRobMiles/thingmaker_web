# thingmaker (web)

Design 3D-printable enclosures for electronics by placing devices on the
surfaces of cases, in a web browser, the editor showing the real, printable
parts as you work and writing them out as STL files. It comes two ways, sharing all the same code:

- **The Node version**: a server (`node server.js`) holding the design model
  and the geometry kernel, with designs kept on the server's disk.
- **The web version**: a static site (for GitHub Pages, say) that runs
  everything in the browser - Chrome or Edge - working in a folder on the
  computer the browser's on. See [The web version](#the-web-version).

## Setup

- Node.js 18 or later, then `npm install`.

Everything else is JavaScript, or WebAssembly: solids are built with
[manifold-3d](https://github.com/elalish/manifold), text with opentype.js, and the
editor draws with three.js.

## Use

```
node server.js designs/mybox.json          # the editor, with a design open (or none, for a new one)
node server.js output/mybox/print          # just look at some STL files (kept up to date as they change)
node build.js designs/mybox.json           # build from the command line
node template.js designs/mybox.json        # device templates (see below)
npm test                                   # tests
```

The server prints its address (http://127.0.0.1:8484/ unless that's taken)
and opens it in your browser; `--no-open` stops that, `--port` picks
another port. It only listens on this computer unless you give it
`--host 0.0.0.0` - and then anyone who can reach it can read and write files
where the editor's file dialogs go, so only do that on a network you trust.

Where things are kept:

- **Designs**: `designs/`, or set `THINGMAKER_DESIGNS`. The Open and Save
  dialogs browse the server's disk, so a design can be anywhere.
- **Subassemblies**: `subassemblies/`, or set `THINGMAKER_SUBASSEMBLIES`.
- **Pictures** for decorations: anywhere on disk, though `images/` is the
  place for them; the Browse dialog can also upload one from the computer
  the browser is on into `images/`. See "Picture paths" below.
- **Fonts** for engraved text: the ones installed on the computer, and any
  in `fonts/`. That has the free Liberation Sans, Serif and Mono (SIL Open
  Font License, `fonts/LICENSE-Liberation.txt`), which stand in for Arial,
  Times New Roman and Courier New where those aren't installed - on a
  Raspberry Pi, say, or in the web version. They have the same widths,
  letter for letter, so text lays out the same, though the letters' shapes
  differ a little (engraved text's volume is within a couple of percent).
  Design files still name `arial`, so they're unchanged.
- **Build output**: `output/<design file name>/` (a design not saved yet: named after the design, as the file it's saved as is).

### The editor

The toolbar has the File menu (New, Open, Save, Save As, Open STL files, New
and Edit subassembly), Undo and Redo, Add thing (a case) / hinge / device /
subassembly, Delete, **Build (F5)**, the **Design** and **Print parts**
views, the view options **Lids** and **Built model**, and the
Help menu: **Editor help (F1)**, a pop-up guide to all this
(`public/js/help.js` - keep it in step with this section), and **About**.

- **A new design starts with one empty case** (`thing1`), at startup and
  from File > New, so there's something to right-click straight away.

- **Click a surface** to select it. Turn off **Lids** to reach the inside of
  a case.
- **Right-click a surface** to add a device or a subassembly where you
  clicked; right-click a device to rotate it, stick it to sides, save its
  template or delete it. A device goes on its own side of the surface,
  whichever face you clicked: inside the case, apart from the battery
  compartment, which goes outside. (A device in `lib/library/` can say
  otherwise with `mount`.) A subassembly goes on the face you clicked.
  **Add device...** starts with the device's side too, and its **Inside or
  outside** can still change it.
- **Devices are listed by what they are** - processors, displays, sound,
  lights, buttons and keys, power, other - in the Add menus and lists. A
  device's `CATEGORY` (or a definition's `category` in `lib/library/`, or a
  subassembly's `"category"` in its `subassembly.json`) says which.
- **A surface's panel** lists what's on that surface, inside and out -
  click one to select it - and adds devices and subassemblies to it.
- **Drag a device** to slide it across its surface. Drag elsewhere to turn
  the view; Shift-drag or right-drag pans, the wheel zooms. Arrow keys nudge
  the selected device 1mm (10mm with Shift), **R** rotates it, **Delete**
  removes it and **F** fits the view.
- The panel on the right shows the design tree (untick an item to hide it
  in the view), the selected thing's settings, and the problems list (click
  a problem to select what it's about). Click the design at the top of the
  tree for its own settings - its name, **Printer**, **Colours** and
  **Palette**; under it, **Things** lists the cases, each with the devices
  and subassemblies on it, and **Hinges** the hinges.
- The real parts are rebuilt a moment after every change, and shown in
  place of the layout (with see-through lids). **Build** writes the STL
  files; the log shows each step and the button becomes **Stop
  build** while it runs. The status bar says whether the STL files match
  the design. Every message the status bar shows is kept in the log too,
  with its time (errors in red), above each build's steps: **Log** on the
  status bar shows or hides it, and **Clear** empties it.
- **Print parts** shows the printable parts side by side - this design's,
  or any STL file or folder chosen with **File > Open STL files**, reloaded
  when the files change.
- **Getting work back:** the design is saved in the browser a moment after
  every change, so if the tab is closed or the browser crashes with changes
  unsaved, they're offered back next time. Every Save also keeps a copy:
  **File > Earlier versions...** goes back to one (as unsaved changes, so
  undo returns to what was there). The last 50 saves of each design are
  kept. This is a safety net beside the design files, not instead of them -
  it lives in this browser only. Keeping your designs folder in git is the
  best backup of all.

Build output goes to `output/<design file name>/` (named after the design until it's saved):

- `print/<part>.stl` holds each part in its printing orientation.
- `print/<design file name>.3mf` is a Bambu Studio project of the same parts,
  ready to slice: each printed part is a model of its own, on a plate of its
  own, with its decorations' and stamps' inlays already in place as parts of
  it. The case parts are set to filament 1, and each inlay to the filament
  (AMS slot) its text or picture's **filament** setting gives - for a
  picture in several colours, one number for each of its colours in turn
  (e.g. `2 3 4`). Without that, an inlay goes to the filament of the
  design's palette (below) nearest its colour, or - with no palette - each
  colour gets a filament of its own from 2 up, so inlays of the same colour
  share one. Each filament the inlays use is set to their colour (with a
  palette, its slots keep the palette's), so the slicer shows them and
  matches them to the right spools when sending the print; a filament
  given inlays of different colours is a warning. The project is set up
  for the design's **Printer** (in the design's properties; `printer` in
  the file): a Bambu Lab **P1S** (the default: a 256mm bed and an AMS of
  four PLA filaments) or **H3C** (a 330 x 320mm bed and eight), each with a
  0.4mm nozzle and 0.20mm layers (`lib/bambu-settings.js`); change the
  filaments and settings in Bambu Studio as usual. A plate that needs more
  filaments than the printer has, or a part too big for its bed, is a
  warning. Each Build replaces this
  file, so save a project you've changed in the slicer under another name.
- **Colours: inlays or painted.** A design's **Colours** (in its
  properties, beside Printer; `colouring` in the file) says how the project
  colours its text and pictures. **Inlays** (the default): as above, each
  colour a part of its own set in a pocket. **Painted**: each printed part is
  one mesh, and its text and pictures are painted on its surface in their
  filaments, as Bambu Studio's own colour painting stores it (each
  triangle's `paint_color`). The colours meet with nothing between them, and
  the slicer decides how far in from the surface each goes - no further than
  the deepest text or picture's depth (the project's "Maximum width of a
  segmented region", which Bambu Studio otherwise leaves unlimited, carrying
  a colour painted on a wall right across each layer). It's set for each
  object as well as the project: Bambu Studio doesn't show the project's
  setting, and puts it back to unlimited when it saves the project. Clearance doesn't
  matter. The filaments are chosen just
  as for inlays (the **filament** setting, the palette, or one per colour);
  recolour them in Bambu Studio by changing a filament's colour, or by
  mapping filaments to AMS slots when sending the print, and repaint any
  area by hand with its painting tool. To make the one mesh, the part's
  pockets are cut exactly as drawn and each inlay is made 0.01mm bigger all
  round and deeper (`PAINT_OVERLAP`, in `lib/builder.js`), then they're
  joined, and each triangle that came from an inlay's surface is painted
  its filament. The STLs in `print/` are still the part and its inlays
  apart (the part's pockets as drawn, the inlays that hair bigger), and the
  editor shows a painted design as it shows inlays.
- **Palettes.** A design's **Palette** (in its properties; `palette` in the
  file, `{name, colours}`) is the filaments' colours it's printed in, slot 1
  first: slot 1 is the case's colour. The project's filaments are given its
  colours, and its printer uses as many of them as it has filaments - the
  first four of eight on a P1S, all eight on an H3C (others are shown
  greyed). A text's colour can be picked from them, a new picture is
  printed in them, and a picture can't ask for more colours than they
  give. Palettes are kept in the `palettes` folder of thingmaker's folder,
  one JSON file each, named for the palette and its number of colours
  (`My AMS_4.json`: `{format: "thingmaker-palette", name, colours:
  [{colour, type, name}]}`). **From a 3MF...** makes one from the filaments
  a Bambu Studio project is set up with. `default.json` is the default
  palette, which a new design starts with: eight colours to begin with;
  **Make default** puts another's colours in it (first, keeping the rest of
  its eight). A design keeps its own copy of its palette's colours, so it
  prints the same if the palette is changed or deleted.
- `assembled/<part>.stl` holds each part where it sits in the assembled design.
- `design.json` is the design as built; `manifest.json` records each part's
  solid count, volume and validity, and the hinge check.

## The web version

The same editor, as a static site with no server: everything - the design
model, the geometry kernel, the live model and Build - runs in the browser,
in Web Workers. It needs **Chrome or Edge** (desktop, including Chromium on
a Raspberry Pi), which let a page work in a folder on the computer.

### Deploying it

The site is built from this repository into `site/`, which isn't kept in
git - build it wherever you clone the repository. Building needs Node.js 18
or later (the GitHub Pages build uses 22); running it needs only a static web
server and the browser.

```
npm ci                    # once, after cloning (or when package.json changes)
npm run build:static      # builds it into site/ (about 27 MB)
npm run serve:static      # serves site/ at http://localhost:8600/ - Ctrl+C stops it
```

Build again after changing the code or the examples; the browser picks up
the new version when the page is reloaded.

**Browsers only let a page work in a folder if the page is secure:** served
over `https://`, or from `localhost` on the same computer. A page from
another computer on your network over plain `http://`
(`http://192.168.1.20:8600`, say) can't open folders - thingmaker says so
when it starts. So serve the site on the computer that's using it, or over
https.

**On this computer:** `npm run serve:static` and open
http://localhost:8600/ in Chrome or Edge. (It only answers this computer.
`node tools/serve-static.mjs --port 9000` picks another port.) VS Code's
Live Server (Go Live) works too: open `site/index.html` and Go Live. It
reloads the page whenever a file in the workspace changes, so if your
thingmaker folder is inside the workspace, set
`"liveServer.settings.ignoreFiles"` to leave out `designs/**`, `output/**`
and the rest, or every Save and Build reloads the page.

**On a Raspberry Pi (4 or 5, Raspberry Pi OS desktop):**

```
sudo apt install nodejs npm      # or Node 20 from nodesource.com, if apt's is older than 18
git clone <this repository> thingmaker_web
cd thingmaker_web
npm ci
npm run build:static
npm run serve:static
```

Then open http://localhost:8600/ in Chromium, and choose the cloned
repository as thingmaker's folder - it has `designs/`, `subassemblies/`,
`images/` and `fonts/` already, and builds go to `output/`, which git
ignores. (Without Node on the Pi: build on another computer, copy `site/`
across, and serve it with `python3 -m http.server 8600` in that folder.)

**For testing from another computer on your network**, without https: on
the computer with the browser, open
`chrome://flags/#unsafely-treat-insecure-origin-as-secure` (`edge://flags/...`
in Edge), add the site's address (`http://192.168.1.20:8600`), enable it and
relaunch the browser. That address is then treated as secure. (The server
has to answer the network for this: `python3 -m http.server 8600` in
`site/` does, `npm run serve:static` doesn't.) Use this for testing only.

**On GitHub Pages**, over https, for any computer:

1. Push this repository to GitHub.
2. In the repository's **Settings > Pages**, set **Source** to **GitHub
   Actions**.
3. Every push to `main` then runs `.github/workflows/pages.yml`: it
   installs, runs the tests, builds `site/` and publishes it. (**Actions >
   Publish the web version > Run workflow** runs it by hand.) The
   repository's **Actions** tab shows how it went; a failing test stops
   it publishing.
4. The site is at `https://<you>.github.io/<repository>/` (the Pages
   settings show the address).

Pages sites are public even when the repository is private (unless your
GitHub plan has private Pages), but there's nothing private in the site -
your designs stay in your folder, on your computer.

**On any other web server:** copy the contents of `site/` there. It must be
served over https, and `.wasm` files must be served as `application/wasm`
(most servers do). It needs no special headers and no server code, and
works from a sub-folder (`https://example.com/thingmaker/`).

Each address the site is served from (localhost:8600, Live Server's port,
GitHub Pages) is a separate site to the browser: it asks for the folder
again, and keeps its own autosaves and earlier versions.

**Its folder:** the first time, it asks you to choose your thingmaker
folder, laid out as `designs/`,
`subassemblies/`, `images/`, `fonts/` and `output/`. Your thingmaker
repository is just right; choose an empty folder and it's set up with the
examples. The browser asks to let the site see and change the files in that
folder (and nothing else); it's remembered, and Chrome and Edge can be told
to allow it on every visit. **File > Change folder...** picks another one.
Designs, built STLs and templates are ordinary files in that folder, so the
Node version can work on the same ones.

- **Fonts** are the ones in the folder's `fonts/` (a web page can't read
  the system's fonts folder) and the free ones the site comes with (below).
  To engrave with the very fonts this computer has, **File >
  Fonts...** copies this computer's into `fonts/`: Chrome and Edge ask to
  let the site see the installed fonts, then copy the ones you tick, named
  as Windows names their files (`arial.ttf`, `arialbd.ttf`), as design
  files name them. Fonts that are added are used once thingmaker starts
  again (it offers to).
- **Pictures** are found and named as in the other versions (see "Picture
  paths" below), in the folder.
- **Pictures on the faces.** With **Built model** off, each face's picture
  is drawn on the face itself, where the build puts it (its zoom, angle and
  position, clipped to the face; not a pattern's tiles), so you can place it
  by eye; with it on, you see the inlays that will be printed.
- **Posters and the poster maker.** A picture decoration's **Poster**
  (`poster` in the file; a stamp's too) names a poster in the folder's
  `posters/` (NAME.json): settings that pick out the picture's colours
  before it's made into a fill, pattern or the rest - it stays the picture
  it was, and is coloured by the poster each time it's built, so one poster
  can colour any number of pictures, and changing it changes them all
  (`lib/poster.js`). Fill, pattern and vector are then in exactly the
  poster's colours, whatever **Colours** says. Fill suits a poster best
  (its patches print as the poster's flat colours); choosing a poster for
  an `outline` picture, which has no colours, makes it a fill. Posters are made in the
  poster maker (File > Poster maker..., or **New...** / **Edit...** beside
  a picture's Poster; it's at `postermaker/` on the site, and the Node
  version builds designs with posters but hasn't the poster maker). Click
  the picture to start a colour from what's there: every pixel within its
  **Range** (how different it can look, in CIELAB) of the colour clicked
  becomes that colour, all over the picture - one click on a daisy's middle
  picks out every daisy's middle. Shift+click adds another sample to the
  selected colour, so two or three shades of green become one; a colour's
  **Resample** turns the pointer into an eyedropper, and the next click
  takes its sample again from there (Esc stops it). **Undo** and **Redo**
  (Ctrl+Z, Ctrl+Y) step back and forward through the changes. Pixels in no
  colour's range go to the nearest colour, or to the one **Everything
  else** names. **Soften** blurs the picture before matching (so speckled
  areas come out as one), **Smooth edges** tidies the outlines, and
  **Smallest patch** merges specks too small to print into what's round
  them. Each colour is printed in its pixels' average colour, unless
  **Print as** replaces it: with a filament in one click, or (**Other...**)
  with another of the picture's colours or any colour at all, however unlike
  it - dark for light, say, for a solarised picture. **Auto** puts one back,
  and **All automatic** all of them.
  **Printer's filaments** shows the poster as the printer will print it:
  choose a palette, or **From a 3MF...** to read the filaments a Bambu
  Studio project is set up with (sync them with the printer there, then
  save the project) and keep them as a palette. Each colour picked is then
  printed in the filament that looks nearest it, and its row says which,
  and how good a match it is; **Print as** chooses another (a replacement
  that's no filament's colour is printed in the filament nearest *it*), and click
  a filament to leave it out (it's not for this job, say). Colours matched
  to the same filament print as one. The picture then prints in exactly those
  filaments, whatever its own palette, Match and mapping say (though a colour
  can still be left out). A poster keeps a copy of its filaments;
  a new one starts with the palette of the design it was opened from (as
  many as its printer has slots for), or the last one used. If a design
  using the poster hasn't got the filaments it was matched to, the editor
  offers it the poster's. **Open picture...**
  tries the poster on another picture; **Open poster...** changes another
  poster, or starts a new one; **Save poster** (Ctrl+S) and **Save as...**
  keep it in `posters/`. Opened from a picture's Poster, saving it makes it
  that picture's poster straight away, and **Back to thingmaker** (saving
  it first, if you like) closes the poster maker's tab.
- **Bringing things in from elsewhere:** the site can only see its folder,
  so anything from elsewhere on the computer is copied into it, and named
  where it's been copied to, so it's found from then on (and on any
  computer, in any version):
  - **File > Import design...** picks a design file from anywhere. It lists
    the pictures and subassemblies the design uses that aren't in the
    folder: choose each picture, and each subassembly's folder, from
    wherever they are. The design goes in `designs/` (not over one of the
    same name: it's `name_2.json`), its pictures in `images/`, its
    subassemblies in `subassemblies/<name>/`, and the design names the
    copies (`images/x.png`). Then it opens.
  - **File > Import subassembly...** copies in a subassembly's folder - or
    every subassembly in a folder of them, someone's `subassemblies/` say.
    One that's there already, the same, is left be; a different one of the
    same name is replaced only if you say so.
  - A picture's **Browse...** and the STL fields of **New subassembly**
    take files from anywhere, with **Upload from this computer...**:
    pictures go in `images/`, STLs into the subassembly's folder when it's
    saved. The same picture brought in twice is kept once.

  Picking a folder to bring in from asks the browser only to *read* it,
  once; the site can't change it, or see it again.
- **Recovery** is as in the Node version (autosave and earlier versions),
  in this browser.
- **Security:** the site can read and change everything in the folder you
  give it, so give it just your thingmaker folder, keep that in git, and
  publish the site from a place only you can change. All the site's pages
  share the browser's permission: on GitHub Pages every repository under
  `you.github.io` is the same site, so a custom domain (or an account of its
  own) keeps thingmaker's apart from anything else you publish there.
- **Speed:** builds run on one processor core, as in the Node version.

## What a design holds

A design is a JSON file that lists:

- **cases**: boxes with lids. Each case is printed as two parts,
  `<case>.base` and `<case>.lid`. A case's width and depth are worked out
  from what's placed in it (see Layout); its height, wall thicknesses and
  optional `min_width`/`min_depth` are set by hand. The `style` sets its
  shape: `MusicBox` (rounded upright corners, the default), `Square`,
  `Rounded` (every outside
  edge rounded, radius `edge`) or `Bevelled` (every outside edge bevelled
  at 45 degrees, `edge` in from each face). On Rounded and Bevelled cases
  the joint between base and lid stays square, and the problems list warns
  if the edges leave less than 1mm of wall. A `Frame` is a picture frame
  (see Picture frames).
- **hinges**: knuckle hinges joining two cases along an edge. The second
  case is positioned by the hinge at its open angle.
- **devices**: boards and modules built into thingmaker (`lib/devices.js`),
  each placed on one surface of a case - `bottom`, `top` (the lid), `front`,
  `back`, `left` or `right` - mounted `inside` or `outside`, at an `x`/`y`
  position, with a `rotation` of 0/90/180/270, optionally stuck to one or
  two sides of the case (`"stick": ["right", "back"]`).
- **subassemblies**: things made from STL files, such as a keyboard (see
  Subassemblies). Once placed they're handled exactly like devices.

### Layout

The design is laid out again after every change.

- **Margins and footprints:** a device's footprint is the device plus a
  margin on each of the four sides next to its surface, named after the
  side of the case it faces (`margin_left`, `margin_front` ...; 0.5mm by
  default). They stay with those sides when the device is turned.
- **Case sizes:** every case gets the same width and depth: the largest any
  case needs for its devices' footprints, or the largest
  `min_width`/`min_depth` - but a case sized by hand (**Size set by hand**
  in its properties, or in Add thing; `own_size: true` in the file) has a
  width and depth of its own: its `min_width`/`min_depth`, made bigger only
  if what's placed in it needs more room. That's how to make an empty box
  of any size, or one box bigger than the others. Hinged to a case of
  another size, it's a problem. A case with its own position keeps its centre
  where it was as it grows or shrinks; a hinged case follows its hinge.
- **Shaped corners:** in a case whose inside corners are rounded or
  bevelled (MusicBox, and Rounded or Bevelled
  ones whose edge is bigger than the wall), what's in it keeps far enough
  from the walls, on top of its margins, that its corners clear them. On
  the floor or the lid that's the same at both walls (1.5mm in a MusicBox),
  but only for the parts of a device near enough to its edges to reach a
  corner. Up a wall, it's how far along the wall a corner reaches at the
  height each part of the device stands out from it.
- **Case heights** are worked out for each case on its own. One set to
  **Fit height to what's in it** (`"fit_height": true`) is exactly as high
  as what's in it needs; any other keeps the height it's set to, but grows
  when what's in it needs more (it doesn't shrink back). Either way:
  - Devices on its walls get their footprints up the wall, laid out as
    width and depth are, with their `margin_bottom`/`margin_top` - but
    each centred in the height it has, unless it's over or under another,
    and kept 1mm clear of what's on the floor or lid below or above it
    and 0.5mm clear of the retaining screws' nut blocks at the top.
  - What stands on its floor or hangs from its lid gets 1mm clear of the
    lid or floor - a connector going out through a wall (a Pi's USB stack)
    counts, one going up through the lid (a screen) doesn't.
  - Something on the floor clears what's over it on the lid by 1mm too.

  Things on walls that meet side by side in a corner aren't moved apart
  (as they aren't across the width and depth either): the problems list
  says so. `fit_height` is only written to a design when it's on.
- **Sticky devices** go against the side(s) they stick to; their margin on
  that side is how far the device itself is from it. Moving a stuck device
  towards or away from that side changes the margin instead.
- **Unstuck devices** on a surface stay together, centred in the space left
  between the devices stuck to either side beside them.
- **No overlaps:** devices on the same surface that are apart are kept from
  overlapping as a case shrinks. One put on top of another - added there,
  or dragged onto it - is moved off it, along whichever way across the
  surface makes the case grow least (and not along a side it's stuck to,
  if the other can move instead).

Each device adds **fusers** (pillars, say) to the surface it's on, cuts
**cutters** (bolt holes) from it, and has **connector cuts**: each row of its
connector table becomes an opening - the connector's body grown by
`connectorClearance` and extended `connectorReach` past the board - cut from
whole parts once the design is assembled (the LCD panel's viewing hole in
the lid above it, a Pi's HDMI slot in a wall). Each cut is switched on and off
on its own (`"connector_cuts": {"hdmi": true, "audio": false}`); by default
they apply to both parts of the device's case (`"connector_cut_targets":
null`).

**Hole** is a device that cuts a round hole of its `diameter` through the
surface it's on.

### Recessed devices

Any device or subassembly can be sunk into its surface (`recess_depth`, as a
negative number), either as a **cut** pocket with its own floor or as a
**plate**: an open well with a separate baseplate (`<id>.baseplate`) screwed
up into pillars round it. The opening fits the device and its margins;
`recess_width`/`recess_height` add space round it, across and up the
surface, half on each side (the editor shows them as **Recess margin**:
1 adds 0.5mm each side). `recess_radius` sets its corners, and
`recess_hole` a cable hole through the floor or baseplate. A recess going into the lid, or a baseplate fitted
from inside, is kept clear of the hinge rail and the retaining screws' nut
blocks so it can be lowered in past them.

### Battery compartments

**Battery compartment** is let into the outside of a case. Its cover
(`<id>.cover`) sits flush in the face, held by tabs at one end and a
countersunk screw at the other; its back is part of the case (`back:
recess`) or a separate plate (`back: plate`, `<id>.back`) screwed into
pillars. A decoration on the face carries on across the cover.

### Cold shoe foot

A **Cold shoe foot** (under Other) goes on the outside of a case, so it can
be fixed to a camera's accessory shoe - a cold shoe, with no contacts - or
anything else with one. The foot is a part of its own (`<id>.foot`), a T
in section: a neck (`neck_width` 12mm, `neck_height` 3mm) and a plate
(`plate_width` 17.8mm, `plate_thickness` 1.9mm, `length` 18mm) that slides
under the shoe's rails - ISO 518's sizes, a little under for printing;
adjust them to fit a particular camera. It slides in along its length,
the plate's corners at its leading end cut off at 45 degrees (`lead_in`,
2mm each way; 0 for square corners) to guide it in between the rails. Two
countersunk self-tapping screws (`screw_diameter` 2.9mm, `screw_length`
10mm) go through it, their heads flush with the plate's face, into pilot
holes in bosses inside the case (`boss_height` 4mm, 0 for none). On the
floor, the lid or a panel the foot comes out lying on its plate, and prints
without supports; on the wall of a one-piece case it stands on its end -
fine too, as long as it slides upright.

### Keyhole hanger

A **Keyhole hanger** (under Other) is a keyhole slot in the outside of a
case - a picture frame's back, mostly - to hang it on a screw in a wall. The
screw's head goes in through the hole (`head_diameter` 9mm), and the case
drops so the shank slides up the slot (`shank_width` 4.5mm, `slot_length`
10mm), the head held behind the slot's edges (`lip` 1.6mm thick) in a
channel as wide as the hole (`head_depth` 3mm). The slot runs up from the
hole along the device's Y: on a frame's back, towards the top of its
picture. It's cut into a boss inside the case, as deep as it needs past the
surface's own thickness.

### Vents

A **Vent** (under Ventilation) cuts a pattern through the surface it's on:
`pattern` is `horizontal lines` or `vertical lines` (`ends`: `rounded` or
`straight`; `line_width` wide), a `grid of holes`, or an `ellipse of holes`
- rings of holes filling an ellipse, made as the speaker's grille is
(`hole_diameter`). `gap` is the space between neighbouring lines or holes,
and `width` x `height` the area the pattern fills.

`fans` puts that many fans side by side behind it (`fan_size`: `large`,
40mm with screw holes 32mm apart, or `small`, 25mm with screw holes 20mm
apart). Then the fans set the vent's size: each gets its four screw holes,
and the pattern is cut in the round opening in front of its blades, clear
of the screws. Mounted inside (the default), the fans are in the case, and
count for collisions and for fitting the case's height.

On a wall, a vent - and anything else that cuts through the wall (a hole, a
speaker's grille) - stays below the step at the top of the wall that the
lid's skirt fits over (the lid height and 0.15mm), its top margin below it;
the case grows if it needs to.

### LED panels: wordsearch faces and light pipes

Four devices (under Lights) go on the inside of a surface - the lid, say -
with a flexible LED panel lying face down behind it: a 16 x 16 grid of
LEDs 10mm apart, as the wordsearch clock uses. A flexible panel has no
holes to fix it by, so it's held by pressing it, as the clock's back does:
it lies on what stands between it and the surface, and a frame
(`<id>.frame`, 2mm thick) over its edges (`frame_overlap`, 5mm) screws
down onto pillars round it with M3 self-tapping screws. The pillars stop
0.2mm short of the back of the panel (`panel_thickness`, 0.7mm), so
tightening the screws squeezes it. The pillars take 7.5mm round the panel,
so the case is that much bigger each side than the panel.

- **Wordsearch face, letters right through** (`WordsearchThrough`) and
  **letters behind the surface** (`WordsearchObscured`): the clock's two
  fronts. `letters` holds the wordsearch a row at a time from the top, the
  rows separated by `/` - the clock's own by default - one letter over each
  LED, `letter_height` (6.5mm) tall in `font` (`arialbd`, Arial Bold, or its
  free stand-in), read the right way round from outside. The letters are a
  part of their own (`<id>.inlay`) to print in another colour with the
  surface: let in from the inside behind a `skin` (0.4mm) of the surface,
  or right through it, joined by a `sheet` (0.5mm) behind them. Right
  through, the middles of letters like A and O fall out of the surface, so
  they're a part too (`<id>.counters`), to print in the surface's colour.
  Between the surface and the panel, a separator (`<id>.separator`, best
  printed black) keeps each LED's light to its own letter:
  `separator_wall` (1.5mm) walls round each square, `separator_height`
  (3mm) high. A 2mm lid matches the clock's face.
- **16x16 LED panel, round light pipes** and **square light pipes**
  (`LEDArray16x16Round`, `LEDArray16x16Square`): a dot over each LED - round
  (`dot_size` 6mm across) or square (8mm) - behind a `skin` (0.8mm) of the
  surface to soften the light, or right through it with a skin of 0, and a
  light pipe round it from the surface to the panel (`pipe_height`, 3mm):
  a tube (`pipe_wall` 1mm) round each round dot, or walls (1.5mm) between
  the square ones. `columns`, `rows` and `pitch` suit other panels.

The examples `wordsearch_clock_through` and `wordsearch_clock_obscured`
build the clock in a snap-fit case, with a Pico on its floor.

### Hinges

The pivot lies on the cases' shared rear top edge, so they swing from 0 to
180 degrees without touching. Settings: `margin` (from each end of the
edge), `knuckles`, `knuckle_gap`, `clearance`, the pin holes
(`pin_grip_diameter`, `pin_turn_diameter`, or `pin_inner_diameter` to bolt
into the innermost knuckle), `gap` (holds the shut cases apart), `cable_gap`
(and `cable_cover`) for a ribbon cable through the middle, `open_limit` (stop
wedges), and `bolt_head_diameter`/`bolt_head_height` (slots in the lids for
the bolts' heads). Every build swings each hinge through its range and
reports any overlap.

### Where the lid meets the base

The lid is its top and a skirt (**Lid skirt height**, `lid_height`) that
wraps over a step round the top of the base's walls. **Lid join below the
top** (`join_drop`, mm; 0, the default, isn't written to the file) brings
the lid's sides down the case that far, full thickness, before its skirt,
so the lid meets the base lower down - as the
[wordsearch clock](https://github.com/CrazyRobMiles/PICO-wordsearch-clock)'s
case does, its base and lid the same height. The inside of the case is the
same either way. What's at the join goes down with it: the step, the
retaining screws and their nut blocks (or the snap fit), a panel case's
corner bolts; a hinge's anchor reaches down past it into the base. Devices
on a wall are in the base's wall, so they keep below the join (and below
the step, if they cut through it), and the case grows taller if it needs
to; a decoration on a wall carries on across the lid's sides.

### Retaining screws

Square, MusicBox, Rounded and Bevelled cases have four M3 retaining screws
holding the lid on, into nuts in sockets on the inside of the base's wall;
the lid needs to be at least about 5mm tall for them.

The nuts are optional: untick **Nuts on the lid's screws** for a case
(`"screw_nuts": false`, only written when it's off) and the nuts' blocks
and sockets are left out, which leaves more room inside - M3 screws grip
the plain 3.2mm holes in the walls well enough without them.

### Snap fit

Tick **Snap fit** (`"snap_fit": true`) and a case's lid snaps on instead,
as the [wordsearch clock](https://github.com/CrazyRobMiles/PICO-wordsearch-clock)'s
case does, with no retaining screws or nut blocks. A ridge (0.5mm radius)
runs along the inside of the lid's skirt on each side, halfway up it,
reaching 0.25mm past the face of the base's stepped wall into a groove
0.05mm wider. The ridges stop 15mm short of the ends of each side, and the
grooves carry on 3mm further, so the corners stay stiff. The groove goes
into the inner half of the wall, so the walls need to be at least 2.7mm
thick, and the lid at least 3mm tall; the problems list says if not. It
works with every style that has retaining screws, and with panel cases.

### Stands

A case can stand up on one of its walls, leaning back: set **Stands on**
(`"stand": "front"`, or `back`, `left` or `right`) and it gets two feet
under that wall, for a case lying on its back (its floor) with its lid in
front - a display through the lid, say - to stand up on, its lid facing
forwards and tipped up by **Leans back** (`stand_tilt`, 15 degrees; 0 to
45). Each foot is a part of its own (`<case>.foot1`, `<case>.foot2`), so the
case still prints flat, and prints lying on its side: a wedge under the
wall, its sole thickest under the lid's edge, reaching `stand_reach` (40mm)
behind the floor's outside so it can't tip over backwards, with a brace up
to `stand_height` (30mm) up the floor's outside. Each is screwed there with
two 2.9mm self-tapping screws about 10mm long, through counterbored holes
in the brace, into bosses (4mm tall) inside the floor; `stand_width` (12mm)
is each foot's width, `stand_inset` (15mm) how far in it is from its end of
the wall (`lib/stand.js`).

### Panel cases

Tick **Bolted-together panels** (`"panels": true`) and a case's base is
made of five parts instead of one: `<case>.floor`, `<case>.front`,
`<case>.back`, `<case>.left` and `<case>.right`. Each is printed lying
flat on its outside face, so devices can be fitted to the floor and each
wall before the case is put together with M3 bolts. The lid stays one
piece, with its retaining screws as before; a case without the setting is
built exactly as it always was.

- **Joints:** plain butt joints. The walls stand on the floor, and the
  front and back walls fit between the left and right ones, which run the
  whole depth. A panel case's inside corners are square, for the panels
  to meet in; its outside keeps its style's shape, the rounding or bevel
  of each corner going with the panels it's in. A fillet (3mm each way, a
  45 degree slope that prints without support) runs along the inside of
  the bottom of each wall, resting on the floor, and up each end of the
  left and right walls, resting against the front or back wall. They
  locate the panels and give glue somewhere to go.
- **Bolts:** bolts go up through the floor into blocks at the bottom of
  each wall, and through the front and back walls into blocks at the ends
  of the left and right ones. `panel_bolt_spacing` (40mm by default, at
  least 10) is the most they can be apart along a joint. They screw
  straight into 2.8mm holes in the blocks, or, with **Nuts on the panels'
  bolts** (`"panel_nuts": true`), into M3 nuts in sockets at the far ends
  of the blocks. The blocks are 7mm deep, 9mm across and 8mm long, so
  M3x10 or M3x12 bolts suit.
- **Layout:** everything in the case keeps clear of the blocks and the
  fillets, as of the retaining screws' nut blocks: what's on the floor
  keeps away from the fillets and blocks next to it, what's up a wall sits
  above the fillets and floor blocks along it and keeps along the wall
  from the corner blocks.
  A panel case is at least big enough for its bolts, and tall enough for
  at least one corner bolt below the lid's screws.
- **Hinges** go on the wall panel along their edge. On the front or back
  edge, the hinge's margin has to keep it clear of the left and right
  panels (at least the wall thickness); the problems list says if not.

The settings are only written to a design when `panels` is on.

### Decorations: engraved text and pictures

Each outside face of a case can carry text and a picture, engraved into it
and optionally inlaid in other colours (`inlay`): select a surface and tick
**Text** and/or **Picture**. In the file they're the case's `decorations`:

```json
"decorations": {"top": {"text": {"text": "thingmaker", "font": "arialbd", "size": 12},
                        "image": {"file": "images/camera.jpg", "style": "mosaic"}}}
```

**Picture paths:** a picture's `file` is best given relative to the
thingmaker folder - the one with `designs/` and `images/` in it - as
`images/camera.jpg`, and that's how thingmaker writes the path of a picture
you choose from that folder. Then the design works on any computer, in both
versions. A full path (`C:/pictures/camera.jpg`) works too, on the
computer it's on. If a picture isn't where the design says, the Node and
web versions look in the thingmaker folder: at the end of the path
(`D:\GitHub\thingmaker\images\overhead.png` is `images/overhead.png`
there), or in `images/`. The example designs' pictures are in `images/`.

Text uses any installed TrueType or OpenType font, by its file's name. A
picture (PNG, JPEG, GIF or BMP) is drawn as an `outline` (its dark parts),
`fill` (patches of a few colours, like a poster, fitting together with no
gaps), `blocks` (square pixels, as the FreeCAD examples' mosaics and
jigsaws make them: the picture shrunk to `columns` pixels across and its
colours found there by median cut, as Pillow does it; it was called
`posterise` before 1.25, and designs that say so still work), a `mosaic`, `dots`
or `lines` grid of a few colours, or `vector`
lines traced round (`trace: outlines`) or along (`trace: centre`) its
patches of colour, or a `pattern` (below). Each inlay is a part of its own,
`<part>.deco.<surface>.<layer>.stl`, in the same frame as the part, for
loading into the slicer together as one object. Each inlay sits in a pocket 0.01mm bigger
all round than itself, and pieces of one that would only touch at a corner
(as a blocks picture's diagonal squares do) are parted by as much: parts
that touched along an edge would share it between four faces, which slicers
report as faces the wrong way round. `clearance` leaves more room than
that: the inlay's made that much smaller all round in its pocket (the
pocket's the same), for the filament spreading as it's printed, which can
leave an inlay standing proud of the surface. **Help > Inlay test print...**
makes a design to find the depth and clearance that print flush: a box
whose walls are covered in inlaid samples, each wall one depth (0.4, 0.6,
0.8 and 1mm) and along each the samples with 0, 0.05, 0.1, 0.15 and 0.2mm
clearance, each labelled. Text and pictures are cut 1mm deep with 0.05mm
clearance unless set otherwise, the best of the test print. `dither: yes` dithers a
blocks, mosaic, dots or lines picture between its colours
(Floyd-Steinberg), for the shades between them. Text and pictures on the
top read the right way up from the front of the case, as on the walls.

**Patterns:** a `pattern` picture is made `tile_size` mm wide, posterised as
`fill` posterises it (to `colours`, leaving out `leave_out` - lightest, by
default, so the case shows between and round the tiles) and repeated all
over the face, or right round the band, as tiles `tile_gap` mm apart:

- `tiling`: `grid` (rows and columns, centred on the face), `brick` (every
  other row moved half a tile along) or `random` (scattered evenly at
  random, as thickly as a grid would have them; where they overlap, the
  later's on top);
- `tile_turn`: `none`; `step`, each tile turned `tile_angle` degrees more
  than the last (rows from the bottom, left to right); or `random`, each
  turned a random multiple of `tile_angle` (0: any angle). Turned tiles are
  spaced by the most the picture reaches across and up at any of the
  angles they're turned to, so they don't run into each other: `tile_gap`
  is the least space between them;
- `tile_colours` (`"#c03030 #2050c0 #f0c020"`): each tile's colours, darkest
  first, printed in these in turn, starting at its own place in the list:
  one further along for each tile (`colour_order: sequence`), or at random
  (`random`). Each colour is an inlay part of its own (`image1` is the
  list's first). Empty, the tiles are in the picture's own colours (or its
  `palette`'s);
- `seed`: what the random choices start from; change it for another
  arrangement (the same seed gives the same one every time).

`angle`, `across` and `up` turn and move the whole pattern. Round the band,
a pattern that isn't turned or moved goes right round without a join: a
whole number of columns (their gap stretched a little to fit), the tiles
cut off at one end carrying on, turned and coloured alike, at the other.

**Colours:** a `fill`, `blocks`, mosaic or `vector` picture is reduced to
`colours` colours (found once, from a copy of the picture 200 pixels
across, so they're the same in every style and at any size - but a
blocks picture's are found in its own pixels, by median cut). Each is printed in a
filament, a part of its own named after the filament's number
(`image1`, `image2` ...):

- with no `palette`, each of the picture's colours is a filament of its own;
- a `palette` lists the filaments you have (`"#202020 #f0f0f0 #c03030"`),
  and each of the picture's colours goes to the nearest;
- a `mapping` says which filament each of the picture's colours (darkest
  first) goes to: a filament's number, `-` to leave it out (the case shows
  there), or `*` for the nearest - `"1 2 2 - 3"`. Several can share a
  filament.

The editor shows this under **Picture colours** when a surface with a
picture is selected: the picture beside how it'll be printed, the palette
(click a colour to change it, + to add one), and each of the picture's
colours with the filament it goes to.

### A band round the walls

A case's decorations can also have a band right round the outside of its
walls, `around`, which carries on round the corners: select the case and
tick **Text** and/or **Picture** under **Band round the walls**. It's the
walls unrolled into one long strip, as high as the case (floor to lid) and
as long as the way round it, its text and picture centred on the middle of
the front, `across` moving them round the case (to the right, as seen from
outside). Its settings are a face's. **Centred on** (the case's
`band_centre`: `front`, `right`, `back` or `left`) centres it on another
wall instead; the band's two ends meet in the middle of the wall opposite.

```json
"decorations": {"around": {"text": {"text": "all the way round", "size": 12, "across": 40}}}
```

Round a MusicBox or Rounded case's rounded upright corners it's bent round
them; round a Bevelled case's it's folded at the bevels - either way
exactly, nothing stretched. It can't be cut deeper than the corners are
round (5mm on a MusicBox, `edge` on a Rounded case), or it'd fold up on
itself. The band is on top of the walls' own decorations (they're left out
where its text and picture are), and stamps are on top of the band. A
frame's sides are covered by its frame, so it has none.

### Stamps

A **Stamp** (under Other) is text and a picture engraved into the outside of
a case in a rectangle of its own (`stamp_width` x `stamp_height`, 40 x 30mm
to start with), placed, turned, stuck to the sides and given margins like
any other device - so a face can have several, wherever they're wanted.
Its text and picture have exactly the settings a decoration's do, drawn by
the same code (whatever a picture can do, a stamp's can), kept in its
parameters as `text_<setting>` and `picture_<setting>`:

```json
{"id": "logo", "type": "Stamp", "case": "main", "surface": "top", "mount": "outside",
 "params": {"stamp_width": 30, "text_text": "thingmaker", "picture_file": "images/camera.png",
            "picture_style": "blocks", "picture_palette": "#202020 #f0f0f0 #c03030"}}
```

There's text if `text_text` says something, and a picture if
`picture_file` names one. Their inlays are parts of their own,
`<part>.stamp.<stamp>.<layer>.stl`. A stamp is drawn on top of the face's
decoration: the decoration's left out wherever the stamp's text and
picture are (and shows through between them).

### Picture frames

A case of style **Frame** is a picture frame, lying on its back with its
picture facing up. It's printed as:

- `<case>.picture`: the picture's plate (the case's lid, with no skirt),
  its picture inlaid in its face - the top's decorations, fitted to the
  window in the frame and carrying on a little way under it;
- `<case>.back`: a tray the plate sits on (the case's base), with the
  case's height of room behind the picture for anything in it;
- `<case>.frame`: the frame round them, `frame_width` (12mm) wide, its
  front `frame_front` (3mm) thick and over the plate's edges by
  `frame_lip` (5mm). Its front's outside edge and the edge round the window
  are `frame_profile` `flat`, `bevelled` (the default) or `rounded`, by
  `edge`;
- `<case>.buttons`: turn buttons, one on each side (two on a side over
  120mm), screwed into the back of the frame with 2.9mm self-tapping screws
  and turned over the back to hold it in (`frame_buttons: false` to leave
  them out).

The picture, the frame and the back print face down; the buttons as they
are. The plate and the back drop into the frame from behind. Devices go on
the picture (the top) or the back (the bottom) - a **Keyhole hanger** on
the back hangs it on a wall - not the sides, which the frame covers. The
example `designs/picture_frame.json` is a landscape in five colours.

The picture's size is set in the editor as **Picture width** and **Picture
height**: the window in the frame's front. They're kept as the case's
`min_width` and `min_depth` (the plate's inside, less twice the wall
thickness, plus twice the lip): the picture is
`min_width + 2 x (wall_thickness - frame_lip)` wide, bigger only if what's
on the back needs more room. A frame is its own size: the other cases in the
design, which share their width and depth, don't change it.
**Match the picture's shape** keeps the picture's width and sets its height
to the picture file's proportions, so at zoom 1 the picture fills the window
exactly (it uses the file's shape unturned, whatever the picture's angle).

A **simple** frame (`frame_type: "simple"`; the default is `full`, as
above) is just two parts: `<case>.frame` and `<case>.picture`. The plate
is pushed into the frame from behind and snaps in, as a snap-fit case's lid
does: ridges round the inside of the frame, stopping short of its corners so
its sides can spring out, click into a groove round the plate's edge, which
needs a plate at least 1.6mm thick. The case's height is how far the frame
stands out behind the picture (15mm for a new frame). A hook hole - a keyhole for a screw or nail
with a head up to 7mm across - is cut into the back of the frame's top rail,
halfway along (`frame_hook: false` to leave it out); it needs the frame at
least 12mm wide and 5.1mm deep. A simple frame has no back, so nothing can
go on its bottom.

### Device templates

A template is a 0.5mm plate for checking a device's fixings and openings
before printing a case: right-click a device and choose **Save template...**,
or run `node template.js DESIGN.json [PLACEMENT ...] [-o OUTPUT_DIR]`.

### Subassemblies

A subassembly is made from STL files, all drawn in the same frame: a
**mock** (its shape), **cutouts** (closed meshes cut out exactly as drawn,
each switched on and off like a connector cut), and fixings and holes for
mounting it on **top** of a surface or **underneath** one. Make one with
**File > New subassembly...** (the STLs can be on the server's disk or
uploaded from the browser's computer); it's saved as
`subassemblies/<Name>/` with a `subassembly.json`.

### Devices from boxmaker

Devices can also be described as data - a board, the pillars it stands on,
what it cuts through the surface it's on, and the openings its connectors
need in the case - in `lib/library/`, one file each, listed in
`lib/library.js` (which says what a definition holds). They're ported from
boxmaker, an older FreeCAD macro whose devices place themselves on a case's
base with `placeComponent()`:

1. **Record** what boxmaker's devices do. FreeCAD isn't needed: the script
   stands in for it, records every shape each device adds to or cuts from
   the case, and writes them all to one file:

   ```
   python tools/boxmaker/extract.py PATH/TO/boxmaker.py boxmaker-devices.json
   ```

2. **Draft** a device from its record:

   ```
   node tools/boxmaker/draft.mjs boxmaker-devices.json PICO --type Pico
   ```

   This writes `lib/library/pico.js` with the board, its pillars and the
   openings it cuts through the surface it's on, and keeps the record in
   `tools/boxmaker/records/`. Its notes list the classes that go with it in
   boxmaker:
   - lid placeholders (they only keep a space in the lid's grid) are left
     out;
   - landscape copies are left out, as a placement can be turned;
   - cutout devices - a hole in the lid above a sensor, say - become the
     device's own connectors (`up`), or openings if it's mounted on the lid
     itself.

   The notes also list anything the draft didn't understand.
3. **Finish it by hand.** Give it its name and description, board thickness
   and what stands on it (for the preview and the collision checks). Add its
   **connectors**: boxmaker cut these into the walls by hand in its box
   functions (`PICOBox` cuts the Pico's USB hole), which the notes name.
   Then add it to `DEFINITIONS` in `lib/library.js`.
4. **Check it:** `npm test` builds every definition into a case and checks
   that its pillars and openings are still boxmaker's.

Where boxmaker's own code doesn't do what it means to - a hole it makes but
never cuts, say - a definition can put it right: an opening marked
`byHand` (saying why) is left out when the tests compare it with boxmaker.
A definition can have settings of its own (`params`, shown in the device's
panel), and an opening can be there only for one of them (`when`): the small
speaker's **Grille** is rings of holes or, set to `open`, one big hole just
inside its rim. Each file's notes say what was done by hand, and which sizes are estimates
to check against the real board.

So far:

| Category | Devices (boxmaker class) |
| --- | --- |
| Processors | Raspberry Pi Pico (`PICO`), ESP32 DevKit (`DOITESP32`, by hand: boxmaker's own code for it fails), Wemos (`WEMOS`), Arduino Leonardo (`Leonardo`) |
| Displays | small OLED (`SmallOled`), small OLED with window (`SmallOledHole`), 14-segment display (`Alpha14Seg`), ESP32 2.8" display (ESP32-2432S028R, not boxmaker's: from the maker's drawings), Pimoroni Display HAT Mini on a Pi Zero (`DisplayHATMini`, from Pimoroni's drawing, with printed button caps), Waveshare ESP32-S3 7" touch display (`ESP32_S3_Touch_LCD_7`: its back down through a hole in the lid, its glass lying on the lid, screwed from outside the floor through four pillars into its back plate - the case is made exactly the height for its **Glass thickness**, 2mm to start with, so measure yours; openings for its USB-C sockets and Sensor and I2C headers can be switched on) |
| Sound | small speaker (`SmallSpeaker`), audio amplifier (`AudioAmplifier`) |
| Lights | pixel ring with light pipes (`PixelRingLightPipeLid`), 8x8 NeoPixel matrices with light pipes (`NeoPixel8x8LidLightPipe`, `SmallNeoPixel8x8LidLightPipe`) |
| Buttons and controls | rotary pot (`RotaryPot`), joystick (`Joystick`), push buttons (`MediumButton`, `BigButton` by hand, `HugeButton`) |
| Sensors | BME280 (`BME280`), CCS811 (`CCS811`), PIR motion sensors (`PIRSensor`, `SmallPIRSensor`), RFID reader (`RFIDSensorLidHole`, by hand) |
| Power | DC to DC converter (`DCtoDC`) |

## Limitations

- TIFF pictures aren't supported.
- The WebAssembly kernel uses one processor core, so a big design can take a
  while to build. The live model is rebuilt on a worker thread, so the
  editor carries on meanwhile.

## Layout of the code

| File | Role |
| --- | --- |
| `server.js` | The Node version's web server |
| `build.js`, `template.js` | Command-line builds and templates |
| `public/` | The editor page (both versions): `js/app.js` (state and commands), `js/scene.js` (the 3D view), `js/props.js` (the properties panel), `js/dialogs.js`, `js/recovery.js` (autosave and earlier versions), `js/api.js` (talking to the server) |
| `static/` | The web version's own parts: `api.js` (in place of `public/js/api.js`), `folder.js` (choosing the folder), `engine-worker.js` and `build-worker.js` |
| `lib/api.js` | The editor's requests, answered by the server or the web version's engine worker |
| `lib/files-node.js`, `lib/files-browser.js` | File access (imported as `#files`): Node's, or the web version's copy of its folder |
| `lib/design.js` | The JSON model, frames, layout and problems |
| `lib/edits.js`, `lib/view.js` | The editor's edits, and what the page draws |
| `lib/devices.js`, `lib/subassemblies.js`, `lib/catalogue.js` | Devices and subassemblies |
| `lib/library.js`, `lib/library/` | Devices described as data (ported from boxmaker) |
| `lib/coldshoe.js`, `lib/hanger.js`, `lib/stamp.js` | The cold shoe foot, the keyhole hanger and the stamp |
| `lib/ledpanels.js` | The devices round a flexible LED panel: the wordsearch faces and the LED arrays |
| `tools/boxmaker/` | Recording boxmaker's devices and drafting definitions from them |
| `lib/cases.js`, `lib/hinges.js` | Case and hinge solids |
| `lib/builder.js`, `lib/worker.js` | Building and checking parts (and the live build's worker thread) |
| `lib/decoration.js`, `lib/band.js`, `lib/engraving.js`, `lib/imaging.js` | Decorations (and the band round the walls), text and picture outlines |
| `lib/kernel.js`, `lib/geom.js`, `lib/stl.js`, `lib/meshes.js` | The geometry kernel and maths |
| `lib/numbers.js` | Rounding, number formats, and the design files' JSON layout |
| `tools/build-static.mjs`, `tools/serve-static.mjs` | Build the web version into `site/`, and serve it locally |
| `test/`, `test/designs/` | The tests, and the designs they use. `designs/` holds the examples everyone sees (the web version copies them into a new folder), so the tests don't depend on what's in it: any of it can go |
