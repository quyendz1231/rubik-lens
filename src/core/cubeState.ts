import { FACE_META, FACE_ORDER, type Face, type Move } from './cubeTypes';

export interface StickerCoord {
  index: number; // 0..53 in URFDLB order
  face: Face;
  faceIndex: number; // 0..8
  pos: [number, number, number]; // x, y, z in {-1, 0, 1}
  normal: [number, number, number]; // unit outward normal
}

export const SOLVED_STATE: Face[] = FACE_ORDER.flatMap((face) =>
  Array.from({ length: 9 }, () => face),
);

/**
 * Exact 3D mapping of all 54 stickers matching Kociemba URFDLB convention:
 * +X = R (Red), -X = L (Orange)
 * +Y = U (White), -Y = D (Yellow)
 * +Z = F (Green), -Z = B (Blue)
 */
export const STICKER_COORDS: StickerCoord[] = (() => {
  const list: StickerCoord[] = [];
  for (let fi = 0; fi < FACE_ORDER.length; fi++) {
    const face = FACE_ORDER[fi];
    for (let i = 0; i < 9; i++) {
      const r = Math.floor(i / 3);
      const c = i % 3;
      let pos: [number, number, number];
      let normal: [number, number, number];
      switch (face) {
        case 'U':
          pos = [c - 1, 1, r - 1];
          normal = [0, 1, 0];
          break;
        case 'R':
          pos = [1, 1 - r, 1 - c];
          normal = [1, 0, 0];
          break;
        case 'F':
          pos = [c - 1, 1 - r, 1];
          normal = [0, 0, 1];
          break;
        case 'D':
          pos = [c - 1, -1, 1 - r];
          normal = [0, -1, 0];
          break;
        case 'L':
          pos = [-1, 1 - r, c - 1];
          normal = [-1, 0, 0];
          break;
        case 'B':
          pos = [1 - c, 1 - r, -1];
          normal = [0, 0, -1];
          break;
      }
      list.push({
        index: fi * 9 + i,
        face,
        faceIndex: i,
        pos,
        normal,
      });
    }
  }
  return list;
})();

const coordLookup = new Map<string, number>();
for (const s of STICKER_COORDS) {
  coordLookup.set(`${s.pos.join(',')}|${s.normal.join(',')}`, s.index);
}

type Axis = 'x' | 'y' | 'z';

function rotateVec90(
  v: [number, number, number],
  axis: Axis,
  dir: 1 | -1,
): [number, number, number] {
  // Right-handed rotation by dir * 90 deg around axis
  const [x, y, z] = v;
  if (axis === 'x') {
    // cos=0, sin=dir -> y' = -sin*z, z' = sin*y
    return [x, -dir * z, dir * y];
  }
  if (axis === 'y') {
    // x' = sin*z, z' = -sin*x
    return [dir * z, y, -dir * x];
  }
  // axis === 'z': x' = -sin*y, y' = sin*x
  return [-dir * y, dir * x, z];
}

export const FACE_ROTATION: Record<Face, { axis: Axis; layer: 1 | -1; cwDir: 1 | -1 }> = {
  U: { axis: 'y', layer: 1, cwDir: -1 },
  D: { axis: 'y', layer: -1, cwDir: 1 },
  R: { axis: 'x', layer: 1, cwDir: -1 },
  L: { axis: 'x', layer: -1, cwDir: 1 },
  F: { axis: 'z', layer: 1, cwDir: -1 },
  B: { axis: 'z', layer: -1, cwDir: 1 },
};

// Precompute exact 54-element permutation for each clockwise face turn
const CW_PERM: Record<Face, number[]> = (() => {
  const perms = {} as Record<Face, number[]>;
  for (const face of FACE_ORDER) {
    const { axis, layer, cwDir } = FACE_ROTATION[face];
    const axisIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
    const perm = Array.from({ length: 54 }, (_, i) => i);
    for (const s of STICKER_COORDS) {
      if (s.pos[axisIdx] === layer) {
        const newPos = rotateVec90(s.pos, axis, cwDir);
        const newNormal = rotateVec90(s.normal, axis, cwDir);
        const dest = coordLookup.get(`${newPos.join(',')}|${newNormal.join(',')}`);
        if (dest === undefined) {
          throw new Error(`Invalid sticker rotation for face ${face}`);
        }
        // dest receives sticker from s.index
        perm[dest] = s.index;
      }
    }
    perms[face] = perm;
  }
  return perms;
})();

export function applyMove(state: Face[], move: Move): Face[] {
  const face = move[0] as Face;
  const suffix = move.slice(1);
  const count = suffix === "'" ? 3 : suffix === '2' ? 2 : 1;
  const perm = CW_PERM[face];
  let curr = state;
  for (let k = 0; k < count; k++) {
    const next = new Array<Face>(54);
    for (let i = 0; i < 54; i++) {
      next[i] = curr[perm[i]];
    }
    curr = next;
  }
  return curr;
}

export function applyMoves(state: Face[], moves: Move[]): Face[] {
  return moves.reduce((acc, m) => applyMove(acc, m), state);
}

export function stateToString(state: Face[]): string {
  return state.join('');
}

export function isSolvedState(state: Face[]): boolean {
  for (let i = 0; i < 54; i++) {
    if (state[i] !== SOLVED_STATE[i]) return false;
  }
  return true;
}

export function generateScramble(length = 18): Move[] {
  const suffixes = ['', "'", '2'] as const;
  const moves: Move[] = [];
  let prevFace: Face | null = null;
  let prevPrevFace: Face | null = null;
  const opposite: Record<Face, Face> = {
    U: 'D', D: 'U', R: 'L', L: 'R', F: 'B', B: 'F',
  };

  while (moves.length < length) {
    const face = FACE_ORDER[Math.floor(Math.random() * 6)];
    if (face === prevFace) continue;
    if (prevPrevFace && face === prevPrevFace && prevFace === opposite[face]) continue;
    const suffix = suffixes[Math.floor(Math.random() * 3)];
    moves.push(`${face}${suffix}` as Move);
    prevPrevFace = prevFace;
    prevFace = face;
  }
  return moves;
}

// Corner and edge facelet index triplets/pairs in URFDLB order (0..53)
const CORNER_FACELETS: [number, number, number][] = [
  [8, 9, 20],   // URF
  [6, 18, 38],  // UFL
  [0, 36, 47],  // ULB
  [2, 45, 11],  // UBR
  [29, 26, 15], // DFR
  [27, 44, 24], // DLF
  [33, 53, 42], // DBL
  [35, 17, 51], // DRB
];

const CORNER_COLORS: [Face, Face, Face][] = [
  ['U', 'R', 'F'],
  ['U', 'F', 'L'],
  ['U', 'L', 'B'],
  ['U', 'B', 'R'],
  ['D', 'F', 'R'],
  ['D', 'L', 'F'],
  ['D', 'B', 'L'],
  ['D', 'R', 'B'],
];

const EDGE_FACELETS: [number, number][] = [
  [5, 10],  // UR
  [7, 19],  // UF
  [3, 37],  // UL
  [1, 46],  // UB
  [32, 16], // DR
  [28, 25], // DF
  [30, 43], // DL
  [34, 52], // DB
  [23, 12], // FR
  [21, 41], // FL
  [50, 39], // BL
  [48, 14], // BR
];

const EDGE_COLORS: [Face, Face][] = [
  ['U', 'R'],
  ['U', 'F'],
  ['U', 'L'],
  ['U', 'B'],
  ['D', 'R'],
  ['D', 'F'],
  ['D', 'L'],
  ['D', 'B'],
  ['F', 'R'],
  ['F', 'L'],
  ['B', 'L'],
  ['B', 'R'],
];

export interface ValidationResult {
  valid: boolean;
  errorVi?: string;
  hintVi?: string;
}

function parity(perm: number[]): number {
  let inv = 0;
  for (let i = 0; i < perm.length; i++) {
    for (let j = i + 1; j < perm.length; j++) {
      if (perm[i] > perm[j]) inv++;
    }
  }
  return inv % 2;
}

/**
 * Deep physical solvability check for a 3x3 Rubik's Cube.
 * Catches wrong color counts, impossible pieces, corner twist, edge flip, and permutation parity.
 */
export function validateCubeState(state: Face[]): ValidationResult {
  if (state.length !== 54) {
    return { valid: false, errorVi: 'Chưa đủ 54 ô màu trên 6 mặt.' };
  }

  // 1. Check centers match fixed standard centers
  for (let fi = 0; fi < 6; fi++) {
    const face = FACE_ORDER[fi];
    const center = state[fi * 9 + 4];
    if (center !== face) {
      return {
        valid: false,
        errorVi: `Ô tâm của ${FACE_META[face].nameVi} phải là màu ${FACE_META[face].colorNameVi}.`,
        hintVi: 'Tâm 6 mặt là cố định, hãy kiểm tra lại đúng mặt cần quét.',
      };
    }
  }

  // 2. Check color counts (each must appear exactly 9 times)
  const counts: Record<Face, number> = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
  for (const c of state) counts[c]++;
  const missing: string[] = [];
  const extra: string[] = [];
  for (const f of FACE_ORDER) {
    if (counts[f] < 9) missing.push(`${FACE_META[f].colorNameVi} (${counts[f]}/9)`);
    if (counts[f] > 9) extra.push(`${FACE_META[f].colorNameVi} (${counts[f]}/9)`);
  }
  if (missing.length > 0 || extra.length > 0) {
    return {
      valid: false,
      errorVi: `Số lượng màu chưa cân bằng: thiếu ${missing.join(', ')}; dư ${extra.join(', ')}.`,
      hintVi: 'Chạm trực tiếp vào ô màu sai (thường hay nhầm Đỏ↔Cam hoặc Trắng↔Vàng) để sửa.',
    };
  }

  // 3. Validate all 8 corners and their twist parity
  const cornerPerm: number[] = [];
  let cornerTwistSum = 0;
  const seenCorners = new Set<number>();

  for (let i = 0; i < 8; i++) {
    const [a, b, c] = CORNER_FACELETS[i];
    const colors: [Face, Face, Face] = [state[a], state[b], state[c]];
    let matchedId = -1;
    let ori = 0;

    for (let id = 0; id < 8; id++) {
      const target = CORNER_COLORS[id];
      for (let rot = 0; rot < 3; rot++) {
        if (
          colors[rot] === target[0] &&
          colors[(rot + 1) % 3] === target[1] &&
          colors[(rot + 2) % 3] === target[2]
        ) {
          matchedId = id;
          ori = rot;
          break;
        }
      }
      if (matchedId !== -1) break;
    }

    if (matchedId === -1 || seenCorners.has(matchedId)) {
      return {
        valid: false,
        errorVi: 'Có viên góc bị sai màu hoặc trùng lặp.',
        hintVi: 'Kiểm tra kỹ các ô góc trên 6 mặt — có thể 1 mặt bị quét xoay ngược chiều hoặc nhầm Đỏ/Cam.',
      };
    }
    seenCorners.add(matchedId);
    cornerPerm.push(matchedId);
    cornerTwistSum = (cornerTwistSum + ori) % 3;
  }

  // 4. Validate all 12 edges and their flip parity
  const edgePerm: number[] = [];
  let edgeFlipSum = 0;
  const seenEdges = new Set<number>();

  for (let i = 0; i < 12; i++) {
    const [a, b] = EDGE_FACELETS[i];
    const ca = state[a];
    const cb = state[b];
    let matchedId = -1;
    let ori = 0;

    for (let id = 0; id < 12; id++) {
      const [ta, tb] = EDGE_COLORS[id];
      if (ca === ta && cb === tb) {
        matchedId = id;
        ori = 0;
        break;
      }
      if (ca === tb && cb === ta) {
        matchedId = id;
        ori = 1;
        break;
      }
    }

    if (matchedId === -1 || seenEdges.has(matchedId)) {
      return {
        valid: false,
        errorVi: 'Có viên cạnh bị sai màu hoặc trùng lặp.',
        hintVi: 'Kiểm tra lại các ô cạnh (giữa các mép), có thể 1 mặt đã bị quét nhầm chiều.',
      };
    }
    seenEdges.add(matchedId);
    edgePerm.push(matchedId);
    edgeFlipSum = (edgeFlipSum + ori) % 2;
  }

  if (cornerTwistSum !== 0) {
    return {
      valid: false,
      errorVi: 'Khối Rubik không giải được (lỗi xoay góc — Corner Twist).',
      hintVi: 'Kiểm tra xem có ô góc nào quét sai màu hoặc viên góc ngoài đời bị xoay lệch không.',
    };
  }

  if (edgeFlipSum !== 0) {
    return {
      valid: false,
      errorVi: 'Khối Rubik không giải được (lỗi lật cạnh — Edge Flip).',
      hintVi: 'Kiểm tra lại màu các viên cạnh hoặc hướng cầm khi quét từng mặt.',
    };
  }

  if (parity(cornerPerm) !== parity(edgePerm)) {
    return {
      valid: false,
      errorVi: 'Khối Rubik không giải được (lỗi hoán vị chẵn lẻ — Parity).',
      hintVi: 'Có 2 ô bị nhập đổi chỗ nhau hoặc 1 mặt bị quét lệch 90°. Hãy đối chiếu lại với khối thật.',
    };
  }

  return { valid: true };
}
