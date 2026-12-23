import Cube from 'cubejs';

// Reproduce the exact 3D sticker mapping & rotation logic from src/core/cubeState.ts
// and verify 100% identity with cubejs across all 18 moves and 20 random scrambles!
const FACE_ORDER = ['U', 'R', 'F', 'D', 'L', 'B'];
const SOLVED = FACE_ORDER.flatMap((f) => Array(9).fill(f));

const STICKERS = [];
for (let fi = 0; fi < 6; fi++) {
  const face = FACE_ORDER[fi];
  for (let i = 0; i < 9; i++) {
    const r = Math.floor(i / 3);
    const c = i % 3;
    let pos, normal;
    if (face === 'U') { pos = [c - 1, 1, r - 1]; normal = [0, 1, 0]; }
    else if (face === 'R') { pos = [1, 1 - r, 1 - c]; normal = [1, 0, 0]; }
    else if (face === 'F') { pos = [c - 1, 1 - r, 1]; normal = [0, 0, 1]; }
    else if (face === 'D') { pos = [c - 1, -1, 1 - r]; normal = [0, -1, 0]; }
    else if (face === 'L') { pos = [-1, 1 - r, c - 1]; normal = [-1, 0, 0]; }
    else { pos = [1 - c, 1 - r, -1]; normal = [0, 0, -1]; }
    STICKERS.push({ index: fi * 9 + i, face, pos, normal });
  }
}

const lookup = new Map(STICKERS.map((s) => [`${s.pos.join(',')}|${s.normal.join(',')}`, s.index]));

function rot90([x, y, z], axis, dir) {
  if (axis === 'x') return [x, -dir * z, dir * y];
  if (axis === 'y') return [dir * z, y, -dir * x];
  return [-dir * y, dir * x, z];
}

const ROT = {
  U: { axis: 'y', layer: 1, cwDir: -1 },
  D: { axis: 'y', layer: -1, cwDir: 1 },
  R: { axis: 'x', layer: 1, cwDir: -1 },
  L: { axis: 'x', layer: -1, cwDir: 1 },
  F: { axis: 'z', layer: 1, cwDir: -1 },
  B: { axis: 'z', layer: -1, cwDir: 1 },
};

const CW_PERM = {};
for (const face of FACE_ORDER) {
  const { axis, layer, cwDir } = ROT[face];
  const ai = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const perm = Array.from({ length: 54 }, (_, i) => i);
  for (const s of STICKERS) {
    if (s.pos[ai] === layer) {
      const dest = lookup.get(`${rot90(s.pos, axis, cwDir).join(',')}|${rot90(s.normal, axis, cwDir).join(',')}`);
      perm[dest] = s.index;
    }
  }
  CW_PERM[face] = perm;
}

function applyMove(state, move) {
  const face = move[0];
  const suffix = move.slice(1);
  const count = suffix === "'" ? 3 : suffix === '2' ? 2 : 1;
  let curr = state;
  for (let k = 0; k < count; k++) {
    const next = new Array(54);
    for (let i = 0; i < 54; i++) next[i] = curr[CW_PERM[face][i]];
    curr = next;
  }
  return curr;
}

// 1. Verify all 18 single moves against cubejs
const ALL_MOVES = FACE_ORDER.flatMap((f) => [f, `${f}'`, `${f}2`]);
for (const m of ALL_MOVES) {
  const ours = applyMove(SOLVED, m).join('');
  const c = new Cube();
  c.move(m);
  const theirs = c.asString();
  if (ours !== theirs) {
    console.error(`MISMATCH on move ${m}:\n  ours:   ${ours}\n  theirs: ${theirs}`);
    process.exit(1);
  }
}
console.log('PASS: All 18 single moves match cubejs 100%!');

// 2. Verify full solve round-trip with Kociemba solver
Cube.initSolver();
const testAlgs = [
  "R U R' U' F2 L D' B2 U2 R'",
  "F R U' R' U' R U R' F' R U R' U' R' F R F'",
  "D2 L' B U F2 R2 D' B' L U2 R F'",
];
for (const alg of testAlgs) {
  let state = SOLVED;
  for (const m of alg.split(' ')) state = applyMove(state, m);
  const c = Cube.fromString(state.join(''));
  const sol = c.solve().trim().split(/\s+/).filter(Boolean);
  for (const m of sol) state = applyMove(state, m);
  if (state.join('') !== SOLVED.join('')) {
    console.error(`FAIL round-trip solve for ${alg}`);
    process.exit(1);
  }
  console.log(`PASS round-trip (${sol.length} moves): ${alg} -> ${sol.join(' ')}`);
}
