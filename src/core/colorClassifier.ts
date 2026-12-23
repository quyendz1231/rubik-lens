import { FACE_META, FACE_ORDER, type Face, type RGB } from './cubeTypes';

interface LAB {
  L: number;
  a: number;
  b: number;
}

interface HSV {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}

/** Convert sRGB (0..255) to CIE LAB (D65) */
export function rgbToLab({ r, g, b }: RGB): LAB {
  const linearize = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };

  const lr = linearize(r);
  const lg = linearize(g);
  const lb = linearize(b);

  const x = (lr * 0.4124564 + lg * 0.3575761 + lb * 0.1804375) / 0.95047;
  const y = (lr * 0.2126729 + lg * 0.7151522 + lb * 0.072175) / 1.0;
  const z = (lr * 0.0193339 + lg * 0.119192 + lb * 0.9503041) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return {
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

export function rgbToHsv({ r, g, b }: RGB): HSV {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

function chroma(lab: LAB): number {
  return Math.sqrt(lab.a * lab.a + lab.b * lab.b);
}

function hueDiff(h1: number, h2: number): number {
  const d = Math.abs(h1 - h2) % 360;
  return d > 180 ? 360 - d : d;
}

/** Check whether a measured center RGB is physically plausible for its face */
function isPlausibleCenter(face: Face, rgb: RGB): boolean {
  const hsv = rgbToHsv(rgb);
  const lab = rgbToLab(rgb);
  const c = chroma(lab);

  switch (face) {
    case 'U': // White: low saturation / low chroma, reasonably bright
      return hsv.s < 0.42 && c < 34 && lab.L > 38;
    case 'D': // Yellow: vivid yellow hue 38..88
      return hsv.s >= 0.35 && hsv.h >= 38 && hsv.h <= 88;
    case 'F': // Green: hue 85..185
      return hsv.s >= 0.25 && hsv.h >= 85 && hsv.h <= 185;
    case 'B': // Blue: hue 185..275
      return hsv.s >= 0.25 && hsv.h >= 185 && hsv.h <= 275;
    case 'R': // Red: hue 320..360 or 0..24
      return hsv.s >= 0.32 && (hsv.h >= 320 || hsv.h <= 24);
    case 'L': // Orange: hue 8..46
      return hsv.s >= 0.35 && hsv.h >= 8 && hsv.h <= 46;
  }
}

/** Perceptual distance combining LAB + explicit Hue & Saturation guards */
function perceptualDistance(
  rgb: RGB,
  lab: LAB,
  hsv: HSV,
  targetFace: Face,
  refRgb: RGB,
  refLab: LAB,
  refHsv: HSV,
): number {
  const dL = (lab.L - refLab.L) * 0.45; // Lighting brightness varies a lot across a face
  const da = lab.a - refLab.a;
  const db = lab.b - refLab.b;
  let dist = Math.sqrt(dL * dL + da * da + db * db);

  const c = chroma(lab);
  if (targetFace === 'U') {
    // Strongly penalize vivid colored stickers from being called White
    if (hsv.s > 0.38) dist += (hsv.s - 0.38) * 240;
    if (c > 26) dist += (c - 26) * 2.2;
  } else {
    // Strongly penalize neutral white/grey stickers from being called Colored
    if (hsv.s < 0.28) dist += (0.28 - hsv.s) * 280;
    if (c < 20) dist += (20 - c) * 3.0;
    // Add strong hue alignment so Yellow (~60°) never drifts into Orange (~22°)
    const dh = hueDiff(hsv.h, refHsv.h);
    dist += dh * 1.15;
  }

  // Extra Red vs Orange tie-breaker using G/R ratio
  if (targetFace === 'R' || targetFace === 'L') {
    const gr = rgb.g / Math.max(1, rgb.r);
    const refGr = refRgb.g / Math.max(1, refRgb.r);
    dist += Math.abs(gr - refGr) * 45;
  }

  return dist;
}

/**
 * Live single-sticker classifier robust to dim/warm indoor phone cameras.
 * Uses strict perceptual HSV/Chroma boundaries so White never turns into Yellow
 * and Yellow never turns into Orange, while using calibrated Red/Orange centers when available.
 */
export function classifyColorLive(
  rgb: RGB,
  calibratedCenters?: Partial<Record<Face, RGB>>,
): Face {
  const hsv = rgbToHsv(rgb);
  const lab = rgbToLab(rgb);
  const c = chroma(lab);

  // 1. White check FIRST: neutral / low-saturation stickers are ALWAYS White (U)
  // Even under warm indoor lighting, white stays well below yellow's saturation & chroma.
  if (
    (hsv.s < 0.30 && hsv.v > 0.24) ||
    (c < 20 && lab.L > 35) ||
    (hsv.s < 0.36 && lab.b < 24 && lab.a > -14 && lab.a < 18 && lab.L > 48)
  ) {
    return 'U';
  }

  // 2. Blue (clean wide hue band)
  if (hsv.h >= 188 && hsv.h <= 278) {
    return 'B';
  }

  // 3. Green (clean wide hue band)
  if (hsv.h >= 84 && hsv.h < 188) {
    return 'F';
  }

  // 4. Yellow (vivid yellow / lemon-yellow stickerless cubes: H 42°..84°)
  if (hsv.h >= 42 && hsv.h < 84) {
    // Double-check against very washed-out warm white
    if (hsv.s < 0.36 && lab.b < 30) return 'U';
    return 'D';
  }

  // 5. Red vs Orange (H < 42° or H > 278°)
  // Use measured R & L centers if both are captured & plausible!
  const calR = calibratedCenters?.R && isPlausibleCenter('R', calibratedCenters.R)
    ? calibratedCenters.R
    : null;
  const calL = calibratedCenters?.L && isPlausibleCenter('L', calibratedCenters.L)
    ? calibratedCenters.L
    : null;

  if (calR && calL) {
    const rLab = rgbToLab(calR);
    const lLab = rgbToLab(calL);
    const dR = perceptualDistance(rgb, lab, hsv, 'R', calR, rLab, rgbToHsv(calR));
    const dL = perceptualDistance(rgb, lab, hsv, 'L', calL, lLab, rgbToHsv(calL));
    return dR <= dL ? 'R' : 'L';
  }

  // Uncalibrated Red vs Orange:
  // Orange has hue ~14°..42° and higher G/R ratio; Red has hue 320°..14° and low G/R ratio.
  if (hsv.h >= 14 && hsv.h < 42) {
    return 'L';
  }
  if (hsv.h >= 10 && hsv.h < 14 && rgb.g / Math.max(1, rgb.r) > 0.34 && lab.L > 46) {
    return 'L';
  }
  return 'R';
}

/**
 * Full 6-face adaptive classification once all 6 faces are scanned.
 * Sanity-checks each measured center color before calibrating so a bad frame
 * can never corrupt White/Yellow/Orange across the cube.
 */
export function classifyAllWithCenterCalibration(
  rawSamples: Record<Face, RGB[]>,
  manualOverrides?: Partial<Record<number, Face>>,
): Face[] {
  const refRgbs: Record<Face, RGB> = {} as Record<Face, RGB>;
  const refLabs: Record<Face, LAB> = {} as Record<Face, LAB>;
  const refHsvs: Record<Face, HSV> = {} as Record<Face, HSV>;

  for (const f of FACE_ORDER) {
    const measured = rawSamples[f][4];
    const chosen = isPlausibleCenter(f, measured) ? measured : FACE_META[f].rgb;
    refRgbs[f] = chosen;
    refLabs[f] = rgbToLab(chosen);
    refHsvs[f] = rgbToHsv(chosen);
  }

  const result = new Array<Face>(54);
  const remaining: Record<Face, number> = { U: 8, R: 8, F: 8, D: 8, L: 8, B: 8 };

  // Lock 6 centers
  const locked = new Set<number>();
  for (let fi = 0; fi < 6; fi++) {
    const f = FACE_ORDER[fi];
    result[fi * 9 + 4] = f;
    locked.add(fi * 9 + 4);
  }

  // Respect user's manual overrides
  if (manualOverrides) {
    for (const [idxStr, color] of Object.entries(manualOverrides)) {
      const idx = Number(idxStr);
      if (!locked.has(idx) && color) {
        result[idx] = color;
        locked.add(idx);
        remaining[color] = Math.max(0, remaining[color] - 1);
      }
    }
  }

  interface Candidate {
    stickerIdx: number;
    distances: { face: Face; dist: number }[];
    confidence: number;
  }

  const candidates: Candidate[] = [];
  for (let fi = 0; fi < 6; fi++) {
    const f = FACE_ORDER[fi];
    for (let i = 0; i < 9; i++) {
      const idx = fi * 9 + i;
      if (locked.has(idx)) continue;
      const rgb = rawSamples[f][i];
      const lab = rgbToLab(rgb);
      const hsv = rgbToHsv(rgb);
      const distances = FACE_ORDER.map((cf) => ({
        face: cf,
        dist: perceptualDistance(rgb, lab, hsv, cf, refRgbs[cf], refLabs[cf], refHsvs[cf]),
      })).sort((a, b) => a.dist - b.dist);

      candidates.push({
        stickerIdx: idx,
        distances,
        confidence: distances[1].dist - distances[0].dist,
      });
    }
  }

  // Assign highest-confidence stickers first
  candidates.sort((a, b) => b.confidence - a.confidence);

  for (const c of candidates) {
    const best = c.distances[0];
    // Only spill over to the next available color if it is genuinely close (e.g. Red/Orange)
    // Never force a clearly White sticker into Yellow or Yellow into Orange!
    const available = c.distances.find(
      (d) => remaining[d.face] > 0 && d.dist <= best.dist * 1.45 + 18,
    );
    const chosen = available ? available.face : best.face;
    result[c.stickerIdx] = chosen;
    if (remaining[chosen] > 0) remaining[chosen]--;
  }

  return result;
}
