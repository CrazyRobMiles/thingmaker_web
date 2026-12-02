// By hand, from Pimoroni's dimensional drawing of the Display HAT Mini
// (DisplayHATMiniDimensionalDrawing.png): a 2.0" 320x240 IPS screen, four
// buttons (A, B, X, Y) and an RGB LED on a 65 x 34.6mm board, plugged on to
// a Raspberry Pi Zero.
//
// It's mounted like the ESP32 2.8" display: face down on four pillars, the
// screen looking out through a window in the surface (a lid), with holes
// over the buttons and the LED, and the Pi Zero hanging from it behind. So
// this frame is the board's back (the header side) seen from above: the
// drawing (of the front) turned over top to bottom, as a lid turns it - x
// as the drawing has it, y measured down from the drawing's top edge. As
// the case is seen from outside, the buttons are A and B on the left, X and
// Y on the right, the LED between X and Y.
//
// From the drawing: the board, the mounting holes (Pi Zero spacing, 58 x
// 23: 3.5mm in from the sides, 5.6mm down from the top edge and 6mm up from
// the bottom), the screen's 47.8mm glass and its 40.8 x 30.6mm visible area,
// the buttons (6.6mm in from the sides, 11.2mm from the top and 11.6mm from
// the bottom) and the LED (6.6mm in from the right, 17.5mm up from the
// bottom). The glass is taken as the board's full depth (34.6mm).
//
// Estimates, not in the drawing - check them against your board: the
// screen's thickness (2.5mm; the pillars stand 0.5mm higher, so the glass
// clears the surface); the buttons' height off the board (3mm, the
// pillars' height, their tops level with the surface: the button_height
// setting - the caps' flanges sit in pockets in the surface, their backs
// flush with it, and reach on down to buttons that are less tall); the Pi
// Zero's place, its holes on the HAT's, its
// header along the HAT's top edge (as the case is seen from outside), 11mm
// behind the HAT (an 8.5mm socket on the HAT over the Pi's 2.5mm header).
// The Pi's sockets get openings: mini-HDMI and the two micro-USBs on the
// bottom edge, the micro-SD slot on the left (as seen from outside).
const W = 65.0;
const D = 34.6;
const BOARD = 1.6;
const PI_GAP = 11.0; // from the HAT's back to the Pi's top (component) side
const PI_EDGE = 2.5; // from the HAT's bottom edge (in the drawing) to the Pi's
const y = (fromBottom) => D - fromBottom; // the drawing's height up from its bottom edge, in this frame

export default {
  type: "DisplayHATMini",
  category: "display",
  displayName: "Pimoroni Display HAT Mini (on a Pi Zero)",
  description: "Pimoroni's Display HAT Mini on a Raspberry Pi Zero, face down on four pillars behind a window for its 2.0\" " +
    "screen, with holes over its four buttons and its LED; the Pi's mini-HDMI and micro-USB sockets on the bottom edge and " +
    "its micro-SD slot on the left (as the case is seen from outside).",
  source: {
    maker: "Pimoroni's Display HAT Mini dimensional drawing",
  },
  board: {
    width: W,
    depth: D,
    thickness: BOARD,
  },
  pillars: {
    radius: 2.5,
    height: 3.0,
    holeRadius: 1.0,
    countersinkRadius: 3,
    countersinkHeight: 1,
    at: [
      [3.5, 5.6],
      [3.5, y(6.0)],
      [W - 3.5, y(6.0)],
      [W - 3.5, 5.6],
    ],
  },
  openings: [
    { description: "Window for the screen (its visible area)", box: [13.6, 2.0, 40.8, 30.6], skin: 0 },
    { description: "RGB LED", circle: [W - 6.6, y(17.5), 1.5], skin: 0 },
  ],
  // A 4mm hole over each button, and a cap in it (printed as one part, button_caps). Each cap's flange is clear
  // of the screen's glass (8.4mm in from each side) and, with its pocket, the pillars, and reaches past its hole on
  // the other three sides.
  buttonCaps: {
    name: "button_caps",
    height: 3.0,
    clearance: 0.25,
    proud: 1.0,
    flange: 0.8,
    at: [
      { description: "Button A", circle: [6.6, 11.2, 2.0], flange: [3.6, 11.2 - 2.5, 8.0, 11.2 + 2.5] },
      { description: "Button B", circle: [6.6, y(11.6), 2.0], flange: [3.6, y(11.6) - 2.5, 8.0, y(11.6) + 2.5] },
      { description: "Button X", circle: [W - 6.6, 11.2, 2.0], flange: [W - 8.0, 11.2 - 2.5, W - 3.6, 11.2 + 2.5] },
      { description: "Button Y", circle: [W - 6.6, y(11.6), 2.0], flange: [W - 8.0, y(11.6) - 2.5, W - 3.6, y(11.6) + 2.5] },
    ],
  },
  params: {
    button_caps: ["yes", "yes: a printed cap in each button's hole (the button_caps part); no: just the holes", ["yes", "no"]],
    button_height: [3.0, "How far the buttons stand up off the board's front (mm, an estimate: measure yours). At the pillars' " +
      "height the caps' backs are flush with the lid's inside face; less, and they reach down to the buttons"],
  },
  parts: [
    // Under the board, between it and the surface: z from the board's top.
    { label: "screen (glass and backlight)", x: 8.4, y: 0, z: -(BOARD + 2.5), w: 47.8, d: D, h: 2.5 },
    // Behind it: the header (as the Pi Zero's: 51 x 5, 1mm in from its top edge) and the Pi.
    { label: "GPIO header", x: 7.0, y: y(PI_EDGE + 30.0) + 1.0, w: 51.0, d: 5.0, h: PI_GAP },
    { label: "Raspberry Pi Zero", x: 0, y: y(PI_EDGE + 30.0), z: PI_GAP, w: 65.0, d: 30.0, h: 1.4 },
  ],
  connectors: {
    // The Pi's sockets, on its side facing the HAT; where lib/devices.js's PiZero has them (seen from its front).
    hdmi: { description: "Pi Zero mini-HDMI socket", edge: "top", width: 11.2, centre: 12.4, height: 3.4,
      depth: PI_EDGE + 7.5, overhang: 0.0, z: PI_GAP - 3.4 },
    usb: { description: "Pi Zero micro-USB data socket", edge: "top", width: 8.0, centre: 41.4, height: 2.9,
      depth: PI_EDGE + 5.0, overhang: 0.0, z: PI_GAP - 2.9 },
    power: { description: "Pi Zero micro-USB power socket", edge: "top", width: 8.0, centre: 54.0, height: 2.9,
      depth: PI_EDGE + 5.0, overhang: 0.0, z: PI_GAP - 2.9 },
    sd_card: { description: "Pi Zero micro-SD card slot", edge: "left", width: 12.0, centre: y(PI_EDGE + 16.9), height: 1.4,
      depth: 12.0, overhang: 2.5, z: PI_GAP - 1.4 },
  },
  settings: {
    connectorClearance: 2.0,
    // (The cuts go on this far past the board: through the wall, from a HAT in the middle of a case.)
    connectorReach: 30.0,
  },
};
