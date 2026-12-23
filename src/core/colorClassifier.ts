import { FACE_META, FACE_ORDER, type Face, type RGB } from './cubeTypes';

interface LAB {
  L: number;
  a: number;
  b: number;
}

/** Convert sRGB (0..255) to CIE LAB (D65) for lighting-resilient perceptual color matching */
export function rgbToLab({ r, g, b }: RGB): LAB {
  const linearize = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };

  const lr = linearize(r);
  const lg = linearize(g);
  const lb = linearize(b);

  // sRGB -> XYZ (D65)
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

function rgbToHsv({ r, g, b }: RGB): { h: number; s: number; v: number } {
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

/** Perceptual weighted CIE LAB distance (de-emphasizes brightness L so shadows hurt less) */
function labDistance(c1: LAB, c2: LAB): number {
  const dL = (c1.L - c2.L) * 0.65;
  const da = c1.a - c2.a;
  const db = c1.b - c2.b;
  return Math.sqrt(dL * dL + da * da + db * db);
}

const DEFAULT_REFS: Record<Face, LAB> = {
  U: rgbToLab(FACE_META.U.rgb),
  R: rgbToLab(FACE_META.R.rgb),
  F: rgbToLab(FACE_META.F.rgb),
  D: rgbToLab(FACE_META.D.rgb),
  L: rgbToLab(FACE_META.L.rgb),
  B: rgbToLab(FACE_META.B.rgb),
};

/**
 * Single-sticker live preview classification using HSV + LAB heuristics
 * (used while scanning before all 6 centers have been captured).
 */
export function classifyColorLive(rgb: RGB, calibratedCenters?: Partial<Record<Face, RGB>>): Face {
  // If we have all 6 calibrated centers, use them directly!
  if (
    calibratedCenters &&
    FACE_ORDER.every((f) => calibratedCenters[f] !== undefined)
  ) {
    const lab = rgbToLab(rgb);
    let best: Face = 'U';
    let bestDist = Infinity;
    for (const f of FACE_ORDER) {
      const refLab = rgbToLab(calibratedCenters[f]!);
      const d = labDistance(lab, refLab);
      if (d < bestDist) {
        bestDist = d;
        best = f;
      }
    }
    return best;
  }

  // Otherwise use a hybrid HSV + LAB heuristic that handles warm indoor lighting well
  const hsv = rgbToHsv(rgb);
  if (hsv.s < 0.28 && hsv.v > 0.38) {
    return 'U'; // White
  }

  const lab = rgbToLab(rgb);
  let best: Face = 'U';
  let bestDist = Infinity;
  for (const f of FACE_ORDER) {
    const refLab = calibratedCenters?.[f] ? rgbToLab(calibratedCenters[f]!) : DEFAULT_REFS[f];
    const d = labDistance(lab, refLab);
    if (d < bestDist) {
      bestDist = d;
      best = f;
    }
  }
  return best;
}

/**
 * Once all 6 faces have been scanned, classify all 48 non-center stickers
 * against the 6 actual measured center colors under the user's real lighting,
 * using a greedy balanced assignment (targeting exactly 9 stickers per color)
 * while respecting any stickers the user manually corrected.
 */
export function classifyAllWithCenterCalibration(
  rawSamples: Record<Face, RGB[]>,
  manualOverrides?: Partial<Record<number, Face>>,
): Face[] {
  const centerLabs: Record<Face, LAB> = {} as Record<Face, LAB>;
  for (const f of FACE_ORDER) {
    centerLabs[f] = rgbToLab(rawSamples[f][4]);
  }

  const result = new Array<Face>(54);
  const remaining: Record<Face, number> = { U: 8, R: 8, F: 8, D: 8, L: 8, B: 8 };

  // Lock 6 centers
  for (let fi = 0; fi < 6; fi++) {
    const f = FACE_ORDER[fi];
    result[fi * 9 + 4] = f;
  }

  // Lock manual user overrides
  const locked = new Set<number>();
  for (let fi = 0; fi < 6; fi++) locked.add(fi * 9 + 4);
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

  // Compute distance from each unlocked sticker to all 6 center colors
  interface Candidate {
    stickerIdx: number;
    distances: { face: Face; dist: number }[];
    confidence: number; // margin between 2nd best and best
  }

  const candidates: Candidate[] = [];
  for (let fi = 0; fi < 6; fi++) {
    const f = FACE_ORDER[fi];
    for (let i = 0; i < 9; i++) {
      const idx = fi * 9 + i;
      if (locked.has(idx)) continue;
      const lab = rgbToLab(rawSamples[f][i]);
      const distances = FACE_ORDER.map((cf) => ({
        face: cf,
        dist: labDistance(lab, centerLabs[cf]),
      })).sort((a, b) => a.dist - b.dist);
      candidates.push({
        stickerIdx: idx,
        distances,
        confidence: distances[1].dist - distances[0].dist,
      });
    }
  }

  // Assign highest-confidence stickers first so ambiguous Red/Orange or White/Yellow
  // naturally settle into whichever bucket still needs stickers!
  candidates.sort((a, b) => b.confidence - a.confidence);

  for (const c of candidates) {
    const available = c.distances.find((d) => remaining[d.face] > 0);
    const chosen = available ? available.face : c.distances[0].face;
    result[c.stickerIdx] = chosen;
    if (remaining[chosen] > 0) remaining[chosen]--;
  }

  return result;
}
