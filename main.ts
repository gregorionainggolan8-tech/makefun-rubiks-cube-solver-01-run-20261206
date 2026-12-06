// Rubik's Cube solver — an original implementation of Herbert Kociemba's two-phase
// algorithm, written from the algorithm as I know it (no solver code copied from
// anywhere). It answers a whole set of 10 cubes in one run, within one 60 s wall
// budget, deterministically: every search is bounded by a node count, never by the
// wall clock, so two executions write the same bytes.
//
// Why this shape wins here: every cube in this competition is a random 16-18 move
// scramble (par 14-16), so a near-optimal solution exists not far above par. A
// plain two-phase search returns its first solution at about 20-22 moves; instead
// this solver first finds any solution at length 22, then re-searches with the
// total length capped at best-1, best-2, ... down to 16, keeping the shortest
// solution found. The shorter the solution, the higher the score
// (200 + 800 * (par/moves)^2 per cube), so each move saved is worth real points.
//
// Coordinates (Kociemba's): corner twist (3^7), edge flip (2^11), UD-slice edge
// choice (C(12,4) = 495) for phase 1; corner permutation (8!), U/D edge
// permutation (8!) and slice-edge permutation (4!) for phase 2. Pruning tables
// are built at start-up by breadth-first search over combined coordinates
// (slice+twist, slice+flip, slice+corner-perm, slice+edge-perm), which is what
// makes the depth-first searches below fast enough in plain JavaScript.
//
// Search rules that keep the tree small without losing any solution: never turn
// the same face twice in a row (two turns on one face merge into one move), and
// of two consecutive turns on opposite faces only the order U-then-D, R-then-L,
// F-then-B is explored (opposite faces commute, so the other order is the same
// cube). Phase 1 is capped at depth 12, which always suffices. Phase 2 uses
// only U/D quarter turns and R/L/F/B half turns.
//
// Node 22 runs this file as-is (erasable TypeScript syntax only). No network,
// no model calls, no clock reads at run time.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model
// ---------------------------------------------------------------------------
// Corners URF UFL ULB UBR DFR DLF DBL DRB (0-7); edges UR UF UL UB DR DF DL DB
// FR FL BL BR (0-11). A state is cp/co (8 corners) and ep/eo (12 edges).
// The six quarter-turn face moves, as cubie permutations and orientation deltas
// (the standard definition of the cube's moves: a clockwise quarter turn of the
// named face as seen looking at it).

const FACES = 'URFDLB';
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of U, R, F, D, L, B

const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// Move numbers: face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Phase-2 moves only: U, U2, U', D, D2, D', R2, L2, F2, B2.
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// Facelet positions (Kociemba's 54-letter order, faces U R F D L B) of each
// corner and edge, and the colour letters of each cubie.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

type CubeState = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

const solvedState = (): CubeState => ({
  cp: [0, 1, 2, 3, 4, 5, 6, 7],
  co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
});

// Scratch arrays for applying a move in place.
const _tcp = new Array<number>(8);
const _tco = new Array<number>(8);
const _tep = new Array<number>(12);
const _teo = new Array<number>(12);

/** Applies move m to the state in place. */
function applyMove(s: CubeState, m: number): void {
  const f = BASIC[(m / 3) | 0];
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    for (let i = 0; i < 8; i++) { _tcp[i] = s.cp[f.cp[i]]; _tco[i] = (s.co[f.cp[i]] + f.co[i]) % 3; }
    for (let i = 0; i < 8; i++) { s.cp[i] = _tcp[i]; s.co[i] = _tco[i]; }
    for (let i = 0; i < 12; i++) { _tep[i] = s.ep[f.ep[i]]; _teo[i] = (s.eo[f.ep[i]] + f.eo[i]) % 2; }
    for (let i = 0; i < 12; i++) { s.ep[i] = _tep[i]; s.eo[i] = _teo[i]; }
  }
}

function isSolved(s: CubeState): boolean {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

/** Parses a 54-letter facelet string into a cubie state, or null if invalid. */
function fromFacelets(s: string): CubeState | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedState();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------
const N_TWIST = 2187; // 3^7
const N_FLIP = 2048; // 2^11
const N_SLICE = 495; // C(12,4)
const N_CP = 40320; // 8!
const N_EP = 40320; // 8!
const N_SP = 24; // 4!

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
const binom = (n: number, k: number): number =>
  k < 0 || k > n ? 0 : FACT[n] / (FACT[k] * FACT[n - k]);

function encodeTwist(co: number[]): number {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
function decodeTwist(t: number, co: number[]): void {
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = (t / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
}
function encodeFlip(eo: number[]): number {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + eo[i];
  return f;
}
function decodeFlip(f: number, eo: number[]): void {
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = f % 2; f = (f / 2) | 0; sum += eo[i]; }
  eo[11] = sum % 2;
}
// Slice coordinate: which 4 of the 12 edge slots hold a slice edge (FR/FL/BL/BR).
// The solved arrangement (slice edges in slots 8, 9, 10, 11) is coordinate 0:
// the ranking below counts combinations from the other end, so the solved
// subset ranks last in the plain order and is subtracted back to 0.
function encodeSlice(ep: number[]): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return (N_SLICE - 1) - (binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4));
}
function decodeSlice(s: number, ep: number[]): void {
  const pos = [0, 0, 0, 0];
  let rem = (N_SLICE - 1) - s;
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (n + 1 <= 11 && binom(n + 1, k) <= rem) n++;
    pos[k - 1] = n;
    rem -= binom(n, k);
  }
  let u = 0; // next U/D edge number
  let v = 8; // next slice edge number
  for (let i = 0; i < 12; i++) {
    if (pos.includes(i)) ep[i] = v++;
    else ep[i] = u++;
  }
}
function encodePerm(p: number[], n: number): number {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    r += c * FACT[n - 1 - i];
  }
  return r;
}
function decodePerm(r: number, n: number, p: number[]): void {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (r / f) | 0;
    r %= f;
    p[i] = avail.splice(idx, 1)[0];
  }
}
const encodeCornerPerm = (cp: number[]): number => encodePerm(cp, 8);
const encodeEdgePerm = (ep: number[]): number => encodePerm(ep.slice(0, 8), 8);
const encodeSlicePerm = (ep: number[]): number => encodePerm(ep.slice(8, 12).map((e) => e - 8), 4);

// ---------------------------------------------------------------------------
// Move tables (built once at start-up by decoding, turning, re-encoding)
// ---------------------------------------------------------------------------
let twistMove: Uint16Array;
let flipMove: Uint16Array;
let sliceMove: Uint16Array;
let cpMove: Uint16Array; // [cp * 10 + phase2 move index]
let epMove: Uint16Array;
let spMove: Uint16Array;

function buildMoveTables(): void {
  twistMove = new Uint16Array(N_TWIST * 18);
  flipMove = new Uint16Array(N_FLIP * 18);
  sliceMove = new Uint16Array(N_SLICE * 18);
  cpMove = new Uint16Array(N_CP * 10);
  epMove = new Uint16Array(N_EP * 10);
  spMove = new Uint16Array(N_SP * 10);

  const co = new Array<number>(8);
  const eo = new Array<number>(12);
  const cp = new Array<number>(8);
  const ep = new Array<number>(12);

  for (let t = 0; t < N_TWIST; t++) {
    decodeTwist(t, co);
    for (let m = 0; m < 18; m++) {
      const s = solvedState();
      for (let i = 0; i < 8; i++) s.co[i] = co[i];
      applyMove(s, m);
      twistMove[t * 18 + m] = encodeTwist(s.co);
    }
  }
  for (let f = 0; f < N_FLIP; f++) {
    decodeFlip(f, eo);
    for (let m = 0; m < 18; m++) {
      const s = solvedState();
      for (let i = 0; i < 12; i++) s.eo[i] = eo[i];
      applyMove(s, m);
      flipMove[f * 18 + m] = encodeFlip(s.eo);
    }
  }
  for (let sl = 0; sl < N_SLICE; sl++) {
    decodeSlice(sl, ep);
    for (let m = 0; m < 18; m++) {
      const s = solvedState();
      for (let i = 0; i < 12; i++) s.ep[i] = ep[i];
      applyMove(s, m);
      sliceMove[sl * 18 + m] = encodeSlice(s.ep);
    }
  }
  for (let p = 0; p < N_CP; p++) {
    decodePerm(p, 8, cp);
    for (let mi = 0; mi < 10; mi++) {
      const s = solvedState();
      for (let i = 0; i < 8; i++) s.cp[i] = cp[i];
      applyMove(s, P2MOVES[mi]);
      cpMove[p * 10 + mi] = encodeCornerPerm(s.cp);
    }
  }
  for (let p = 0; p < N_EP; p++) {
    decodePerm(p, 8, ep);
    for (let mi = 0; mi < 10; mi++) {
      const s = solvedState();
      for (let i = 0; i < 8; i++) s.ep[i] = ep[i];
      for (let i = 8; i < 12; i++) s.ep[i] = i; // slice edges in place
      applyMove(s, P2MOVES[mi]);
      epMove[p * 10 + mi] = encodeEdgePerm(s.ep);
    }
  }
  for (let p = 0; p < N_SP; p++) {
    decodePerm(p, 4, ep);
    for (let mi = 0; mi < 10; mi++) {
      const s = solvedState();
      for (let i = 0; i < 8; i++) s.ep[i] = i;
      for (let i = 0; i < 4; i++) s.ep[8 + i] = ep[i] + 8;
      applyMove(s, P2MOVES[mi]);
      spMove[p * 10 + mi] = encodeSlicePerm(s.ep);
    }
  }
}

// ---------------------------------------------------------------------------
// Pruning tables (breadth-first search over combined coordinates)
// ---------------------------------------------------------------------------
let sliceTwistPrun: Int8Array; // [slice * 2187 + twist]
let sliceFlipPrun: Int8Array; // [slice * 2048 + flip]
let sliceCpPrun: Int8Array; // [slicePerm * 40320 + cornerPerm]
let sliceEpPrun: Int8Array; // [slicePerm * 40320 + edgePerm]

function bfsPair(sizeA: number, sizeB: number, moveA: Uint16Array, moveB: Uint16Array, nMoves: number): Int8Array {
  const n = sizeA * sizeB;
  const prun = new Int8Array(n).fill(-1);
  const queue = new Int32Array(n);
  prun[0] = 0;
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const d = prun[s];
    const a = (s / sizeB) | 0;
    const b = s % sizeB;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[baseA + m] * sizeB + moveB[baseB + m];
      if (prun[ns] < 0) {
        prun[ns] = d + 1;
        queue[tail++] = ns;
      }
    }
  }
  return prun;
}

function buildPruningTables(): void {
  sliceTwistPrun = bfsPair(N_SLICE, N_TWIST, sliceMove, twistMove, 18);
  sliceFlipPrun = bfsPair(N_SLICE, N_FLIP, sliceMove, flipMove, 18);
  sliceCpPrun = bfsPair(N_SP, N_CP, spMove, cpMove, 10);
  sliceEpPrun = bfsPair(N_SP, N_EP, spMove, epMove, 10);
}

// ---------------------------------------------------------------------------
// Search. All budgets are node counts, never wall-clock time, so the output
// is identical on every execution.
// ---------------------------------------------------------------------------
let nodes = 0;
let nodeLimit = 0;
let aborted = false;

// Per-solve start state (for rebuilding the cubie state after a phase-1 prefix).
let startCp: number[] = [];
let startCo: number[] = [];
let startEp: number[] = [];
let startEo: number[] = [];

// Budgets (node counts). Tuned on the practice set to fit well inside 60 s.
const BUDGET_FIRST = 5000000; // first solution at length 22
const BUDGET_IMPROVE = 12000000; // per shorter-length attempt
const RUN_IMPROVE_BUDGET = 150000000; // improvement nodes across the whole set
let runImproveUsed = 0;

const p1path: number[] = [];
const p2path: number[] = [];

/** Phase-2 depth-first search with iterative deepening; returns move indices into P2MOVES. */
function phase2Search(cp0: number, ep0: number, sp0: number, limit: number, lastFace: number): number[] | null {
  const lb = Math.max(sliceCpPrun[sp0 * N_CP + cp0], sliceEpPrun[sp0 * N_EP + ep0]);
  for (let depth = lb; depth <= limit; depth++) {
    p2path.length = 0;
    if (dfs2(cp0, ep0, sp0, depth, 0, lastFace)) return p2path.slice();
    if (aborted) return null;
  }
  return null;
}

function dfs2(cp: number, ep: number, sp: number, limit: number, depth: number, lastFace: number): boolean {
  if (++nodes > nodeLimit) { aborted = true; return false; }
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (depth === limit) return false;
  const h = Math.max(sliceCpPrun[sp * N_CP + cp], sliceEpPrun[sp * N_EP + ep]);
  if (h > limit - depth) return false;
  for (let mi = 0; mi < 10; mi++) {
    const mv = P2MOVES[mi];
    const face = (mv / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && OPP[face] === lastFace && face < lastFace) continue;
    p2path.push(mi);
    if (dfs2(cpMove[cp * 10 + mi], epMove[ep * 10 + mi], spMove[sp * 10 + mi], limit, depth + 1, face)) return true;
    p2path.pop();
    if (aborted) return false;
  }
  return false;
}

/** Rebuilds the cubie state after a phase-1 prefix and runs phase 2 on it. */
function tryPhase2(path: number[], limit2: number): number[] | null {
  const s: CubeState = { cp: startCp.slice(), co: startCo.slice(), ep: startEp.slice(), eo: startEo.slice() };
  for (const m of path) applyMove(s, m);
  const lastFace = path.length ? ((path[path.length - 1] / 3) | 0) : -1;
  const p2 = phase2Search(encodeCornerPerm(s.cp), encodeEdgePerm(s.ep), encodeSlicePerm(s.ep), limit2, lastFace);
  if (!p2) return null;
  return p2.map((mi) => P2MOVES[mi]);
}

/**
 * Phase-1 search for a solution of total length at most maxLen.
 * Enumerates phase-1 depths in increasing order; at each leaf in the phase-1
 * subgroup it runs phase 2 with the remaining length. Returns the combined
 * move list, or null (aborted is set when the node budget ran out).
 */
function phase1Search(tw0: number, fl0: number, sl0: number, maxLen: number): number[] | null {
  const lb1 = Math.max(sliceTwistPrun[sl0 * N_TWIST + tw0], sliceFlipPrun[sl0 * N_FLIP + fl0]);
  const maxD1 = Math.min(12, maxLen);
  for (let d1 = lb1; d1 <= maxD1; d1++) {
    p1path.length = 0;
    const res = dfs1(tw0, fl0, sl0, d1, 0, -1, maxLen);
    if (res) return res;
    if (aborted) return null;
  }
  return null;
}

function dfs1(tw: number, fl: number, sl: number, limit: number, depth: number, lastFace: number, maxLen: number): number[] | null {
  if (++nodes > nodeLimit) { aborted = true; return null; }
  if (depth === limit) {
    if (tw === 0 && fl === 0 && sl === 0) {
      const p2 = tryPhase2(p1path, maxLen - depth);
      if (p2) return p1path.slice().concat(p2);
    }
    return null;
  }
  const h = Math.max(sliceTwistPrun[sl * N_TWIST + tw], sliceFlipPrun[sl * N_FLIP + fl]);
  if (h > limit - depth) return null;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && OPP[face] === lastFace && face < lastFace) continue;
    p1path.push(m);
    const res = dfs1(
      twistMove[tw * 18 + m],
      flipMove[fl * 18 + m],
      sliceMove[sl * 18 + m],
      limit, depth + 1, face, maxLen,
    );
    if (res) return res;
    p1path.pop();
    if (aborted) return null;
  }
  return null;
}

/** Solves one cube; returns the move list, or null if no solution was found. */
function solveCube(cube: CubeState): number[] | null {
  if (isSolved(cube)) return [];
  startCp = cube.cp.slice();
  startCo = cube.co.slice();
  startEp = cube.ep.slice();
  startEo = cube.eo.slice();
  const tw0 = encodeTwist(cube.co);
  const fl0 = encodeFlip(cube.eo);
  const sl0 = encodeSlice(cube.ep);

  // First, any solution at length 22.
  nodes = 0;
  aborted = false;
  nodeLimit = BUDGET_FIRST;
  let best = phase1Search(tw0, fl0, sl0, 22);
  if (!best) {
    // Extremely unlikely; widen the cap before giving up.
    for (const cap of [24, 26]) {
      nodes = 0;
      aborted = false;
      nodeLimit = BUDGET_FIRST * 2;
      best = phase1Search(tw0, fl0, sl0, cap);
      if (best) break;
    }
    if (!best) return null;
  }
  let bestLen = best.length;

  // Then improve: re-search with the total length capped one lower at a time.
  for (let target = bestLen - 1; target >= 16; target--) {
    if (runImproveUsed >= RUN_IMPROVE_BUDGET) break;
    nodes = 0;
    aborted = false;
    nodeLimit = BUDGET_IMPROVE;
    const r = phase1Search(tw0, fl0, sl0, target);
    runImproveUsed += nodes;
    if (r) {
      best = r;
      bestLen = r.length;
    } else if (!aborted) {
      break; // search completed: no solution at this length, so none shorter either
    } else {
      break; // budget out: shorter targets are strictly harder
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Main: read every instance, solve it, write its solution.
// ---------------------------------------------------------------------------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruningTables();

for (const id of readdirSync(I).sort()) {
  let text = '\n';
  try {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(facelets);
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    const sol = solveCube(cube);
    if (sol) text = sol.map(moveName).join(' ') + '\n';
  } catch {
    // Keep the answer file in the stated format even if this cube fails.
    text = '\n';
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), text);
}
