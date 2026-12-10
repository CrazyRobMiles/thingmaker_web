// By hand, from Waveshare's drawings of the ESP32-S3-Touch-LCD-7 (Rev1.2): an
// ESP32-S3 board on the back of a 7" 800x480 capacitive touch screen.
//
// It's mounted on the floor (the back panel), face up: its back - the
// screen's metal back plate, with the controller board on it - goes down
// through a hole in the lid (the front panel), the "screen" opening, and its
// glass lies on the lid's outside, round the hole; it's screwed (M3) from
// outside the floor, through four pillars, into the brass standoffs on the
// back plate, which holds the lid between them. The case is made exactly the
// height for that (throughLid), from the glass's thickness - a setting, as
// Waveshare don't give it: 2 is an estimate, so measure yours. So this frame
// is the screen side seen from above: the glass 192.96 x 110.76, its visible
// area 154.88 x 86.72, 19.04 in from the left and right and 11.00 up from the
// bottom (13.04 down from the top). The hole is 1 bigger all round than the
// back plate (the glass covers it, 12.6 past it at the sides and 2.8 at the
// top).
//
// From the drawing of the back (seen from behind, so left and right are
// swapped): the metal back plate is 165.72 x 97.60, and the M3 standoffs on
// it are 126.20 apart across and 65.65 up, 19.76 in from its sides, 18.31
// down from its top and 13.64 up from its bottom. The plate is taken as
// centred across the glass (it is, to the drawing's accuracy) and 3.8 down
// from its top (9.4 up from its bottom), as near as the drawing can be
// measured - their holes have half a mm to spare.
//
// Measured: the glass's face to the back plate (the standoffs' feet) is 9,
// the brass standoffs are 8 tall, and the controller board's parts reach
// about 3 past their ends. So the "board" here is 17 thick (the standoffs'
// ends to the glass's face) - its parts, the glass, the screen under it and
// the controller board, are what there is of it - and the pillars stand 5
// tall: 2 clear under the board's parts, and room under the USB-C sockets
// for a plug's moulding.
//
// The controller board's sockets face sideways off its edges, under the
// screen: its two USB-C sockets (USB and the USB-to-UART port, UART1) on the
// right (as seen from the front), its Sensor (3-pin) and I2C (4-pin) HY2.0
// headers on the left. Each can have an opening through the case's wall
// beside it - off to start with, as the wall needn't be there; tick those
// you want, and put the display against that wall (its margin) so the cable
// reaches. Their places along the edges are from Waveshare's photo of the
// board, to within a mm or so, and the openings are big enough for a plug's
// moulding (USB-C 12.5 x 7.5) or a cable's (HY2.0) to go through the wall.
export default {
  type: "ESP32_S3_Touch_LCD_7",
  category: "display",
  displayName: "Waveshare ESP32-S3 7\" touch display",
  description: "Waveshare's ESP32-S3-Touch-LCD-7 (800x480): its back down through a hole in the lid, its glass lying on the lid, screwed (M3) from outside the floor through four pillars into its back plate (the case is made the height for that); its USB-C sockets and Sensor and I2C headers can have openings in the walls beside them.",
  source: {
    maker: "Waveshare ESP32-S3-Touch-LCD-7 outline drawing and board photo (Rev1.2); thicknesses measured",
  },
  board: {
    width: 192.96,
    depth: 110.76,
    thickness: 17,
    boxed: false,
  },
  pillars: {
    radius: 3.5,
    height: 5,
    holeRadius: 1.7,
    countersinkRadius: 3.2,
    countersinkHeight: 2,
    // (Screwed in from outside the floor, through it and the pillars, into the standoffs.)
    through: true,
    at: [
      [33.38, 23.0],
      [33.38, 88.65],
      [159.58, 88.65],
      [159.58, 23.0],
    ],
  },
  openings: [],
  throughLid: { onLid: "glassThickness" },
  params: {
    glassThickness: [2.0, "Glass thickness: how far its face stands above the lid (mm; measure yours)"],
  },
  // z from the glass's face.
  parts: [
    { label: "glass", x: 0, y: 0, z: (d) => -d.glassThickness, w: 192.96, d: 110.76, h: (d) => d.glassThickness },
    { label: "screen and its back plate", x: 13.62, y: 9.36, z: -9, w: 165.72, d: 97.6, h: (d) => 9 - d.glassThickness },
    // Under the back plate, between it and the surface.
    { label: "controller board and its sockets", x: 45.1, y: 7.9, z: -20, w: 109.4, d: 74.4, h: 11 },
  ],
  connectors: {
    // (From the back plate, so it goes right through the lid.)
    screen: { description: "Hole in the lid for the screen's back", up: [12.62, 8.36, 167.72, 99.6], z: -9, height: 9 },
    // (Under the screen, z from the glass's face: the sockets' faces are 2 off the surface, at the pillars' 5.)
    usb_uart: { description: "USB-C socket: USB to UART (UART1)", edge: "right", width: 12.5, centre: 60.5, depth: 45.5,
      height: 7.5, z: -22, off: true },
    usb: { description: "USB-C socket: USB", edge: "right", width: 12.5, centre: 44.8, depth: 45.5, height: 7.5, z: -22,
      off: true },
    sensor: { description: "Sensor header (HY2.0, 3 pins)", edge: "left", width: 9, centre: 69.0, depth: 51, height: 7.5,
      z: -22, off: true },
    i2c: { description: "I2C header (HY2.0, 4 pins)", edge: "left", width: 11, centre: 53.4, depth: 51, height: 7.5, z: -22,
      off: true },
  },
  settings: {
    connectorClearance: 0.0,
    connectorReach: 100.0,
  },
};
