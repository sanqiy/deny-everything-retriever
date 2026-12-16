// Deny Everything: The Golden Retriever Sofa Cushion Contest
//
// One editorial-cartoon picture, drawn entirely in code: a small
// signed-distance rasterizer (anti-aliased shapes painted back to front,
// dark cartoon outlines) renders a 1024x1024 scene and a hand-rolled PNG
// encoder writes it to /output/entry.png (MAKEFUN_OUTPUT overrides,
// ./entry.png is the fallback). No image assets, no network, deterministic.
//
// The gag: a golden retriever sits proudly dead-centre on a sofa cushion
// that has exploded — burst seam, torn flaps, stuffing erupting behind it
// and drifting everywhere — wearing the serene, half-lidded calm of a dog
// certain that nothing happened. A crooked picture frame and one escaped
// cushion spring sell the aftermath; the dog sells the denial.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;
const px = new Float32Array(W * H * 3);

type RGB = [number, number, number];
const hex = (s: string): RGB => [
  parseInt(s.slice(1, 3), 16),
  parseInt(s.slice(3, 5), 16),
  parseInt(s.slice(5, 7), 16),
];
const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Deterministic RNG so every run renders the identical picture.
let seed = 20261218;
const rand = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// Paint pixels in a bounding box where the signed distance is inside,
// with a 1px smooth edge.
function paint(
  x0: number, y0: number, x1: number, y1: number,
  sdf: (x: number, y: number) => number,
  shade: (x: number, y: number) => RGB,
  alpha = 1,
) {
  const ix0 = Math.max(0, Math.floor(x0)), ix1 = Math.min(W - 1, Math.ceil(x1));
  const iy0 = Math.max(0, Math.floor(y0)), iy1 = Math.min(H - 1, Math.ceil(y1));
  for (let y = iy0; y <= iy1; y++) {
    for (let x = ix0; x <= ix1; x++) {
      const cov = clamp01(0.5 - sdf(x + 0.5, y + 0.5)) * alpha;
      if (cov <= 0) continue;
      const c = shade(x + 0.5, y + 0.5);
      const i = (y * W + x) * 3;
      px[i] += (c[0] - px[i]) * cov;
      px[i + 1] += (c[1] - px[i + 1]) * cov;
      px[i + 2] += (c[2] - px[i + 2]) * cov;
    }
  }
}

const solid = (c: RGB) => () => c;
const vGrad = (top: RGB, bot: RGB, y0: number, y1: number) =>
  (_x: number, y: number) => mix(top, bot, clamp01((y - y0) / (y1 - y0)));

// --- signed-distance shapes -------------------------------------------------
type SDF = (x: number, y: number) => number;
const circle = (cx: number, cy: number, r: number): SDF =>
  (x, y) => Math.hypot(x - cx, y - cy) - r;
const ellipse = (cx: number, cy: number, rx: number, ry: number): SDF =>
  (x, y) => {
    const dx = (x - cx) / rx, dy = (y - cy) / ry;
    return (Math.hypot(dx, dy) - 1) * Math.min(rx, ry);
  };
const rbox = (cx: number, cy: number, hw: number, hh: number, r: number): SDF =>
  (x, y) => {
    const qx = Math.abs(x - cx) - (hw - r);
    const qy = Math.abs(y - cy) - (hh - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
      Math.min(Math.max(qx, qy), 0) - r;
  };
// Capsule around segment a->b with radius r (legs, tail, seams, strokes).
const capsule = (ax: number, ay: number, bx: number, by: number, r: number): SDF =>
  (x, y) => {
    const pax = x - ax, pay = y - ay, bax = bx - ax, bay = by - ay;
    const t = clamp01((pax * bax + pay * bay) / (bax * bax + bay * bay));
    return Math.hypot(pax - bax * t, pay - bay * t) - r;
  };
// Polygon SDF (torn flaps, jagged tear).
const poly = (pts: [number, number][]): SDF =>
  (x, y) => {
    let d = Infinity;
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i];
      const [xj, yj] = pts[j];
      const ex = xj - xi, ey = yj - yi;
      const t = clamp01(((x - xi) * ex + (y - yi) * ey) / (ex * ex + ey * ey));
      d = Math.min(d, Math.hypot(x - xi - ex * t, y - yi - ey * t));
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
        inside = !inside;
    }
    return inside ? -d : d;
  };
const union = (...fs: SDF[]): SDF =>
  (x, y) => Math.min(...fs.map((f) => f(x, y)));

// Fill a shape, optionally with a dark cartoon outline painted first.
const INK = hex("#3a2a20");
function shape(
  bbox: [number, number, number, number],
  sdf: SDF,
  shade: (x: number, y: number) => RGB,
  outline = 0,
  alpha = 1,
) {
  if (outline > 0)
    paint(...bbox, (x, y) => sdf(x, y) - outline, solid(INK), alpha);
  paint(...bbox, sdf, shade, alpha);
}
const bboxOf = (cx: number, cy: number, r: number): [number, number, number, number] =>
  [cx - r - 8, cy - r - 8, cx + r + 8, cy + r + 8];

// A puff of cushion stuffing: overlapping white lobes, pale grey underside,
// thin ink outline so it reads against both wall and sofa.
function fluff(cx: number, cy: number, s: number, outline = 3) {
  const lobes: SDF[] = [];
  const n = 5;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + cx * 0.01;
    lobes.push(circle(cx + Math.cos(a) * s * 0.45, cy + Math.sin(a) * s * 0.32, s * 0.55));
  }
  lobes.push(circle(cx, cy, s * 0.62));
  const sdf = union(...lobes);
  shape(bboxOf(cx, cy, s * 1.25), sdf,
    (x, y) => mix(hex("#ffffff"), hex("#d9dee6"), clamp01((y - (cy - s)) / (2 * s))),
    outline);
}

// --- palette ----------------------------------------------------------------
const WALL_TOP = hex("#f7ead2"), WALL_BOT = hex("#eed9b8");
const FLOOR = hex("#b07a4a"), FLOOR_D = hex("#96633a");
const SOFA = hex("#2e6f6a"), SOFA_D = hex("#235652"), SOFA_L = hex("#3a857e");
const GOLD = hex("#e9a84b"), GOLD_D = hex("#cf8433"), GOLD_L = hex("#f6c877");
const CREAM = hex("#fdf3dd");

// --- room -------------------------------------------------------------------
paint(0, 0, W, H, () => -1, vGrad(WALL_TOP, WALL_BOT, 0, 760));
paint(0, 740, W, H, (_x, y) => 740 - y, vGrad(FLOOR, FLOOR_D, 740, H));
// floorboards
for (let i = 0; i < 7; i++)
  paint(0, 760 + i * 38, W, 766 + i * 38,
    capsule(-20, 762 + i * 38, W + 20, 762 + i * 38, 2), solid(FLOOR_D), 0.55);
// rug
shape([90, 800, 934, 1010], ellipse(512, 905, 420, 105), solid(hex("#b5502f")), 4);
shape([150, 825, 874, 985], ellipse(512, 905, 360, 80), solid(hex("#c9623d")), 0);

// Crooked picture frame, knocked askew by the blast.
{
  const cx = 178, cy = 205, a = -0.14;
  const rot = (x: number, y: number): [number, number] => [
    cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a),
    cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a),
  ];
  const frame: [number, number][] = [[98, 120], [258, 120], [258, 290], [98, 290]].map(
    (p) => rot(p[0], p[1]));
  const inner: [number, number][] = [[118, 140], [238, 140], [238, 270], [118, 270]].map(
    (p) => rot(p[0], p[1]));
  shape([70, 90, 290, 320], poly(frame), solid(hex("#7a4a2b")), 4);
  shape([90, 110, 270, 300], poly(inner), vGrad(hex("#bfe0ea"), hex("#eaf6ef"), 130, 280), 0);
  shape([120, 190, 240, 280], ellipse(178, 262, 58, 26), solid(hex("#7fb069")), 0);
  shape([196, 138, 236, 178], circle(216, 158, 17), solid(hex("#f6c453")), 0);
}

// --- sofa -------------------------------------------------------------------
// backrest
shape([120, 300, 904, 640], rbox(512, 470, 385, 165, 55),
  vGrad(SOFA_L, SOFA, 310, 630), 5);
// back cushions (left/right intact, centre hidden behind the eruption)
for (const cx of [300, 724])
  shape([cx - 175, 330, cx + 175, 600], rbox(cx, 465, 168, 128, 42),
    vGrad(SOFA_L, SOFA_D, 340, 590), 4);
// arms
for (const cx of [168, 856]) {
  shape([cx - 85, 470, cx + 85, 820], rbox(cx, 645, 78, 168, 48),
    vGrad(SOFA, SOFA_D, 480, 810), 5);
  shape([cx - 85, 455, cx + 85, 560], ellipse(cx, 505, 80, 42), solid(SOFA_L), 4);
}
// seat base
shape([215, 640, 809, 830], rbox(512, 735, 292, 92, 30),
  vGrad(SOFA, SOFA_D, 645, 825), 5);
// intact seat cushions left/right
for (const cx of [330, 694])
  shape([cx - 120, 600, cx + 120, 730], rbox(cx, 665, 112, 58, 26),
    vGrad(SOFA_L, SOFA, 610, 720), 4);
// little wooden feet
for (const cx of [230, 794])
  shape([cx - 26, 800, cx + 26, 862], rbox(cx, 830, 20, 30, 6), solid(hex("#6e4525")), 4);

// --- the exploded centre cushion ---------------------------------------------
// Dark torn cavity where the cushion used to be.
const tear: [number, number][] = [
  [392, 640], [430, 612], [468, 636], [512, 606], [556, 634], [596, 610],
  [632, 642], [618, 692], [640, 726], [580, 748], [512, 732], [446, 750],
  [388, 724], [406, 684],
];
shape([360, 580, 664, 780], poly(tear), solid(hex("#17332f")), 5);
// Stuffing erupting out of the tear, behind where the dog will sit.
fluff(420, 618, 62); fluff(512, 592, 74); fluff(606, 620, 62);
fluff(462, 640, 56); fluff(566, 642, 56); fluff(512, 648, 60);
// Bigger eruption plumes billowing out either side of the dog's shoulders,
// so the explosion reads even though the dog sits in front of the tear.
fluff(372, 548, 58); fluff(652, 548, 58);
fluff(340, 606, 48); fluff(684, 606, 48);
// Torn fabric flaps curling back from the burst seam.
const flapL: [number, number][] = [[398, 648], [330, 596], [356, 676], [322, 706], [404, 716]];
const flapR: [number, number][] = [[626, 648], [694, 596], [668, 676], [702, 706], [620, 716]];
shape([300, 575, 425, 735], poly(flapL), vGrad(SOFA_L, SOFA_D, 596, 716), 4);
shape([600, 575, 724, 735], poly(flapR), vGrad(SOFA_L, SOFA_D, 596, 716), 4);
// Loose stitching along the burst seam: dashed cream thread.
for (let i = 0; i < 9; i++) {
  const x = 404 + i * 27;
  const y = 636 + (i % 2 === 0 ? -14 : 10);
  paint(x - 14, y - 14, x + 14, y + 14,
    capsule(x - 8, y + 6, x + 8, y - 6, 3), solid(CREAM));
}
// One escaped cushion spring, boinging out to the right.
for (let i = 0; i < 5; i++) {
  const cx = 668 + i * 17, cy = 600 - i * 26;
  paint(cx - 26, cy - 16, cx + 26, cy + 16,
    (x, y) => Math.abs(ellipse(cx, cy, 20, 9)(x, y)) - 3.2, solid(hex("#8d99ae")));
}

// --- the dog, planted proudly in the middle of it ----------------------------
// Tail sweeping out to the left, wagging over the wreckage.
shape([250, 660, 470, 800],
  union(capsule(430, 730, 330, 762, 34), capsule(330, 762, 272, 716, 27)),
  vGrad(GOLD, GOLD_D, 680, 790), 5);
fluff(268, 706, 30, 0); // fluff caught on the tail tip
// Haunches either side, sitting square.
for (const cx of [408, 616])
  shape([cx - 95, 600, cx + 95, 800], ellipse(cx, 705, 88, 96),
    vGrad(GOLD, GOLD_D, 615, 795), 5);
// Body / chest, upright and unbothered.
shape([395, 420, 629, 790], ellipse(512, 605, 112, 178),
  vGrad(GOLD_L, GOLD, 430, 780), 5);
shape([445, 480, 579, 760], ellipse(512, 620, 62, 128), solid(CREAM), 0);
// Front legs straight down, paws planted on the ruin.
for (const cx of [462, 562]) {
  shape([cx - 40, 600, cx + 40, 800], capsule(cx, 625, cx, 758, 31),
    vGrad(GOLD, GOLD_D, 620, 790), 5);
  shape([cx - 48, 738, cx + 48, 800], ellipse(cx, 768, 42, 26), solid(GOLD_L), 4);
  for (const dx of [-15, 0, 15]) // toe lines
    paint(cx + dx - 6, 752, cx + dx + 6, 786,
      capsule(cx + dx, 756, cx + dx, 780, 2.6), solid(INK), 0.75);
}
// Ears: long, floppy, darker gold, framing the face.
for (const s of [-1, 1]) {
  const cx = 512 + s * 104;
  shape([cx - 62, 300, cx + 62, 540],
    union(ellipse(cx, 415, 50, 108), circle(cx - s * 6, 512, 40)),
    vGrad(GOLD_D, hex("#b06f27"), 310, 530), 5);
}
// Head held high.
shape([385, 255, 639, 515], ellipse(512, 385, 122, 118),
  vGrad(GOLD_L, GOLD, 270, 500), 5);
// (Cheeks stay clean: the denial is deadpan, not fluffy.)
// Muzzle.
shape([438, 385, 586, 515], ellipse(512, 452, 70, 56), solid(CREAM), 4);
// Nose.
shape([472, 398, 552, 462], ellipse(512, 428, 34, 24), solid(hex("#2b211c")), 0);
shape([488, 404, 522, 432], ellipse(504, 416, 13, 8), solid(hex("#6b5a52")), 0);
// Mouth: one small, flat, utterly unbothered line with the faintest smug lift.
paint(462, 462, 562, 512, capsule(512, 452, 512, 474, 3.4), solid(INK));
paint(462, 462, 562, 512,
  (x, y) => Math.abs(Math.hypot(x - 512, y - 452) - 34) - 3.4 > 0 || y < 478
    ? 99 : Math.abs(Math.hypot(x - 512, y - 452) - 34) - 3.4,
  solid(INK));
// Eyes: half-lidded, glancing sideways — the denial lives here.
for (const s of [-1, 1]) {
  const cx = 512 + s * 56, cy = 362;
  shape([cx - 30, cy - 26, cx + 30, cy + 26], ellipse(cx, cy, 24, 19),
    solid(hex("#ffffff")), 3.5);
  // pupil pushed to the outer corner: looking anywhere but at the cushion
  shape([cx - 16, cy - 16, cx + 24, cy + 16], circle(cx + s * 10, cy + 2, 11),
    solid(hex("#2b211c")), 0);
  shape([cx - 6, cy - 12, cx + 18, cy + 6], circle(cx + s * 14, cy - 3, 3.6),
    solid(hex("#ffffff")), 0);
  // heavy upper lid, lowered in serene indifference
  shape([cx - 32, cy - 34, cx + 32, cy + 8],
    (x, y) => Math.max(ellipse(cx, cy, 26, 21)(x, y), y - (cy - 4)),
    solid(GOLD), 0);
  paint(cx - 32, cy - 16, cx + 32, cy + 6,
    capsule(cx - 24, cy - 4, cx + 24, cy - 4, 3.6), solid(INK));
  // raised innocent brow
  paint(cx - 34, cy - 58, cx + 34, cy - 30,
    capsule(cx - 24, cy - 40, cx + 22, cy - 48, 5), solid(GOLD_D));
}
// A single tuft of stuffing perched on the head, unacknowledged.
fluff(512, 262, 34);

// --- foreground wreckage: the cushion he is sitting in, in pieces ------------
// Jagged torn shards of teal cushion fabric spilling either side of the
// paws, cream stitching ripped along the burst seam, stuffing pouring out.
// This is the evidence; he is sitting on it.
for (const s of [-1, 1]) {
  const cx = 512 + s * 178;
  const shard: [number, number][] = [
    [cx - s * 96, 742], [cx - s * 58, 690], [cx - s * 30, 730],
    [cx + s * 6, 684], [cx + s * 34, 728], [cx + s * 78, 700],
    [cx + s * 92, 762], [cx + s * 40, 792], [cx - s * 44, 794],
    [cx - s * 92, 782],
  ];
  shape([cx - 110, 665, cx + 110, 810], poly(shard),
    vGrad(SOFA_L, SOFA_D, 685, 795), 5);
  // ripped stitch dashes along the torn top edge
  for (let i = 0; i < 5; i++) {
    const x = cx - s * 70 + s * i * 34;
    const y = 716 - (i % 2) * 16;
    paint(x - 14, y - 14, x + 14, y + 14,
      capsule(x - 8, y + 5, x + 8, y - 5, 3.2), solid(CREAM));
  }
  fluff(cx + s * 30, 752, 34);
  fluff(cx - s * 52, 770, 28);
}

// --- fluff everywhere ---------------------------------------------------------
// Airborne drift.
for (let i = 0; i < 26; i++) {
  const x = 70 + rand() * 884;
  const y = 90 + rand() * 560;
  if (Math.abs(x - 512) < 150 && y > 240 && y < 560) continue; // keep face clear
  fluff(x, y, 12 + rand() * 20);
}
// Settled on sofa arms, seat and back.
for (const [x, y, s] of [
  [168, 478, 34], [856, 478, 30], [300, 640, 36], [724, 640, 36],
  [250, 560, 26], [780, 545, 28], [360, 700, 30], [668, 702, 30],
] as const) fluff(x, y, s);
// Drifts on the rug and floor, spilling toward the viewer.
for (let i = 0; i < 22; i++) {
  const x = 90 + rand() * 844;
  const y = 800 + rand() * 180;
  fluff(x, y, 16 + rand() * 30);
}
fluff(512, 838, 44); fluff(400, 872, 38); fluff(632, 868, 40);
// One last puff resting on a front paw. Evidence, ignored.
fluff(562, 742, 24);

// Soft vignette to finish the editorial frame.
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const d = Math.hypot(x - 512, y - 500) / 760;
    const v = clamp01((d - 0.72) / 0.5) * 0.16;
    if (v <= 0) continue;
    const i = (y * W + x) * 3;
    px[i] += (58 - px[i]) * v;
    px[i + 1] += (42 - px[i + 1]) * v;
    px[i + 2] += (32 - px[i + 2]) * v;
  }
}

// --- PNG encoder --------------------------------------------------------------
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++)
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

const raw = Buffer.alloc(H * (1 + W * 3));
for (let y = 0; y < H; y++) {
  raw[y * (1 + W * 3)] = 0; // filter: none
  for (let x = 0; x < W; x++) {
    const src = (y * W + x) * 3;
    const dst = y * (1 + W * 3) + 1 + x * 3;
    raw[dst] = Math.round(clamp01(px[src] / 255) * 255);
    raw[dst + 1] = Math.round(clamp01(px[src + 1] / 255) * 255);
    raw[dst + 2] = Math.round(clamp01(px[src + 2] / 255) * 255);
  }
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 2; // colour type: RGB
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

let outPath = process.env.MAKEFUN_OUTPUT ?? "/output/entry.png";
try {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, png);
} catch {
  outPath = "./entry.png";
  writeFileSync(outPath, png);
}
console.log(`Deny everything: wrote ${W}x${H} PNG (${png.length} bytes) to ${outPath}`);
