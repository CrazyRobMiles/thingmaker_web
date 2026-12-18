/* Round and Oval cases: what's in them is laid out in a rectangle, the
case's width and depth, as in any other; the wall goes round it, through
its corners - a circle (Round), or an ellipse the rectangle's shape (Oval) -
so whatever fits the rectangle fits the case. Their walls aren't flat, so
nothing goes on them (a connector's opening still goes out through them),
and the lid is a push fit or a snap fit (a ridge right round it): no
screws, panels or stand.

Here, not in design.js, so decoration.js, stand.js and cases.js can use it
(design.js imports them). */

export const CURVED_STYLES = ["Round", "Oval"];

/** Whether a case is Round or Oval. */
export function isCurved(kase) {
  return CURVED_STYLES.includes(kase.style);
}

/** A Round or Oval case's inside size across its curved wall: [width, depth]
(mm), its diameter both ways for a Round one. */
export function curvedSize(kase) {
  if (kase.style === "Round") {
    const d = Math.hypot(kase.width, kase.depth);
    return [d, d];
  }
  return [kase.width * Math.SQRT2, kase.depth * Math.SQRT2];
}

/** Points round an ellipse centred on [cx, cy], `rx` by `ry` (its half
widths), anticlockwise from +X: enough of them that no chord is more than
about 0.5mm long. */
export function ellipsePoints(cx, cy, rx, ry) {
  const n = Math.max(48, Math.ceil((Math.PI * 2 * Math.max(rx, ry)) / 0.5 / 4) * 4);
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return out;
}

/** Going round an ellipse centred on [cx, cy], `rx` by `ry`, measured along
it: {length, at(s, w)} - at(s, w) is [x, y], s along it (anticlockwise,
from the point at `startAngle`; any s - it goes on round) and w out from it,
along its normal. */
export function ellipseAlong(cx, cy, rx, ry, startAngle = 0.0) {
  const N = 4096;
  const angles = [];
  const lengths = [0.0];
  for (let i = 0; i <= N; i++) angles.push(startAngle + (2 * Math.PI * i) / N);
  for (let i = 1; i <= N; i++) {
    const [p, q] = [angles[i - 1], angles[i]];
    lengths.push(lengths[i - 1] + Math.hypot(rx * (Math.cos(q) - Math.cos(p)), ry * (Math.sin(q) - Math.sin(p))));
  }
  const length = lengths[N];
  const angleAt = (s) => {
    const turns = Math.floor(s / length);
    const u = s - turns * length;
    let [lo, hi] = [0, N];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (lengths[mid] <= u) lo = mid;
      else hi = mid;
    }
    const f = (u - lengths[lo]) / (lengths[hi] - lengths[lo] || 1.0);
    return angles[lo] + f * (angles[hi] - angles[lo]) + 2 * Math.PI * turns;
  };
  const at = (s, w = 0.0) => {
    const angle = angleAt(s);
    const [c, n] = [Math.cos(angle), Math.sin(angle)];
    const size = Math.hypot(ry * c, rx * n);
    return [cx + rx * c + (w * ry * c) / size, cy + ry * n + (w * rx * n) / size];
  };
  return { length, at };
}

/** The tightest radius round an ellipse `rx` by `ry`: how finely to bend
something round it. */
export function tightest(rx, ry) {
  return Math.min(rx, ry) ** 2 / Math.max(rx, ry);
}
