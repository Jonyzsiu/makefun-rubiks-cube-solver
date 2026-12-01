// Rubik's Cube solver: Kociemba two-phase search, written from scratch.
// Reads /input/<id>/cube.txt (54-letter Kociemba facelet string) and writes
// /output/<id>/solution.txt for every instance. Deterministic: every search
// is cut off by a fixed node budget, never by the clock, so two runs agree
// byte for byte. Node 22 runs this file directly (erasable TypeScript only).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U R F D L B = 0..5. Move m = face*3 + power (0 quarter, 1 half, 2 ccw).
// The six quarter turns as cubie permutations / orientation deltas.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];
const FACES = 'URFDLB';
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Facelet positions of each corner / edge (Kociemba order, faces U R F D L B).
const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Parse a 54-letter facelet string into cubie arrays, or null if invalid.
function fromFacelets(s: string): { cp: number[]; co: number[]; ep: number[]; eo: number[] } | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  const seenC = new Set<number>(); const seenE = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------- coordinates
const POW3 = [1, 3, 9, 27, 81, 243, 729];
const POW2 = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
// C[n][k] for n <= 12, k <= 4.
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 4; k++) CNK[n].push(k === 0 ? 1 : n < k ? 0 : CNK[n - 1][k - 1] + CNK[n - 1][k]);
}

function twistOf(co: number[]): number {
  let t = 0; for (let i = 0; i < 7; i++) t += co[i] * POW3[6 - i]; return t;
}
function coFromTwist(t: number, co: number[]): void {
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = (t / POW3[6 - i]) | 0; t -= co[i] * POW3[6 - i]; s += co[i]; }
  co[7] = (3 - (s % 3)) % 3;
}
function flipOf(eo: number[]): number {
  let t = 0; for (let i = 0; i < 11; i++) t += eo[i] * POW2[10 - i]; return t;
}
function eoFromFlip(t: number, eo: number[]): void {
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = (t / POW2[10 - i]) | 0; t -= eo[i] * POW2[10 - i]; s += eo[i]; }
  eo[11] = s % 2;
}
// FRtoBR: which 4 of the 12 edge slots hold slice edges (FR FL BL BR = 8..11),
// times the permutation of those edges. 495 * 24 = 11880.
function sliceOf(ep: number[]): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  let a = 0; for (let k = 0; k < 4; k++) a += CNK[pos[k]][k + 1];
  let b = 0;
  for (let k = 0; k < 4; k++) {
    let c = 0; for (let j = k + 1; j < 4; j++) if (ep[pos[j]] < ep[pos[k]]) c++;
    b += c * FACT[3 - k];
  }
  return a * 24 + b;
}
function epFromSlice(s: number, ep: number[]): void {
  let a = (s / 24) | 0; let b = s % 24;
  const pos = [0, 0, 0, 0];
  for (let k = 3; k >= 0; k--) {
    let p = k; while (p + 1 <= 11 && CNK[p + 1][k + 1] <= a) p++;
    pos[k] = p; a -= CNK[p][k + 1];
  }
  for (let i = 0; i < 12; i++) ep[i] = -1;
  const rest = [8, 9, 10, 11];
  for (let k = 0; k < 4; k++) {
    const d = (b / FACT[3 - k]) | 0; b -= d * FACT[3 - k];
    ep[pos[k]] = rest.splice(d, 1)[0];
  }
  const fill = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 12; i++) if (ep[i] === -1) ep[i] = fill.shift() as number;
}
function permIndex(p: number[], n: number): number {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function permFromIndex(idx: number, n: number, base: number, p: number[]): void {
  const rest: number[] = [];
  for (let i = 0; i < n; i++) rest.push(base + i);
  for (let i = 0; i < n; i++) {
    const d = (idx / FACT[n - 1 - i]) | 0; idx -= d * FACT[n - 1 - i];
    p[i] = rest.splice(d, 1)[0];
  }
}
const cornerPermOf = (cp: number[]): number => permIndex(cp, 8);
const edgePermOf = (ep: number[]): number => permIndex(ep.slice(0, 8), 8);
function slicePermOf(ep: number[]): number {
  return permIndex([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8], 4);
}

// Apply `times` quarter turns of face f to the cubie arrays (in place).
const _ncp = new Array(8); const _nco = new Array(8);
const _nep = new Array(12); const _neo = new Array(12);
function turn(cp: number[], co: number[], ep: number[], eo: number[], f: number, times: number): void {
  const m = BASIC[f];
  for (let k = 0; k < times; k++) {
    for (let i = 0; i < 8; i++) { _ncp[i] = cp[m.cp[i]]; _nco[i] = (co[m.cp[i]] + m.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { _nep[i] = ep[m.ep[i]]; _neo[i] = (eo[m.ep[i]] + m.eo[i]) % 2; }
    for (let i = 0; i < 8; i++) { cp[i] = _ncp[i]; co[i] = _nco[i]; }
    for (let i = 0; i < 12; i++) { ep[i] = _nep[i]; eo[i] = _neo[i]; }
  }
}

// ---------------------------------------------------------------- move tables
// Built once at startup by walking every coordinate through every move.
function buildMoveTable(n: number, nMoves: number, apply: (c: number, m: number) => number): Int32Array {
  const t = new Int32Array(n * nMoves);
  for (let c = 0; c < n; c++) for (let m = 0; m < nMoves; m++) t[c * nMoves + m] = apply(c, m);
  return t;
}
const _cp = [0, 1, 2, 3, 4, 5, 6, 7]; const _co = [0, 0, 0, 0, 0, 0, 0, 0];
const _ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; const _eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
function resetCube(): void {
  for (let i = 0; i < 8; i++) { _cp[i] = i; _co[i] = 0; }
  for (let i = 0; i < 12; i++) { _ep[i] = i; _eo[i] = 0; }
}
const twistMove = buildMoveTable(2187, 18, (c, m) => {
  resetCube(); coFromTwist(c, _co); turn(_cp, _co, _ep, _eo, (m / 3) | 0, (m % 3) + 1); return twistOf(_co);
});
const flipMove = buildMoveTable(2048, 18, (c, m) => {
  resetCube(); eoFromFlip(c, _eo); turn(_cp, _co, _ep, _eo, (m / 3) | 0, (m % 3) + 1); return flipOf(_eo);
});
const sliceMove = buildMoveTable(11880, 18, (c, m) => {
  resetCube(); epFromSlice(c, _ep); turn(_cp, _co, _ep, _eo, (m / 3) | 0, (m % 3) + 1); return sliceOf(_ep);
});
// Phase-2 moves: U/D any power, R/L/F/B half turns only.
const P2 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const cpMove2 = buildMoveTable(40320, 10, (c, m) => {
  resetCube(); permFromIndex(c, 8, 0, _cp);
  const mv = P2[m]; turn(_cp, _co, _ep, _eo, (mv / 3) | 0, (mv % 3) + 1); return cornerPermOf(_cp);
});
const epMove2 = buildMoveTable(40320, 10, (c, m) => {
  resetCube(); permFromIndex(c, 8, 0, _ep);
  const mv = P2[m]; turn(_cp, _co, _ep, _eo, (mv / 3) | 0, (mv % 3) + 1); return edgePermOf(_ep);
});
const spMove2 = buildMoveTable(24, 10, (c, m) => {
  resetCube(); permFromIndex(c, 4, 8, _ep as unknown as number[]);
  // permFromIndex wrote into _ep[0..3]; place them at slice slots instead.
  const sl = [_ep[0], _ep[1], _ep[2], _ep[3]];
  for (let i = 0; i < 8; i++) _ep[i] = i;
  for (let i = 0; i < 4; i++) _ep[8 + i] = sl[i];
  const mv = P2[m]; turn(_cp, _co, _ep, _eo, (mv / 3) | 0, (mv % 3) + 1); return slicePermOf(_ep);
});

// Solved slice coordinates under the conventions above: the solved cube
// has its four slice edges in slots 8..11, combination index 494.
const SOLVED_SLICE = 494 * 24;
const SOLVED_SLICEPOS = 494;

// ---------------------------------------------------------------- pruning tables
function bfsPrune(n: number, nMoves: number, move: Int32Array, start = 0): Int8Array {
  const pr = new Int8Array(n).fill(-1);
  pr[start] = 0;
  let frontier: number[] = [start];
  let d = 0;
  while (frontier.length > 0) {
    d++;
    const next: number[] = [];
    for (const s of frontier) {
      const base = s * nMoves;
      for (let m = 0; m < nMoves; m++) {
        const t = move[base + m];
        if (pr[t] < 0) { pr[t] = d; next.push(t); }
      }
    }
    frontier = next;
  }
  return pr;
}
const twistPrune = bfsPrune(2187, 18, twistMove);
const flipPrune = bfsPrune(2048, 18, flipMove);
const slicePrune = bfsPrune(11880, 18, sliceMove, SOLVED_SLICE);
const cpPrune2 = bfsPrune(40320, 10, cpMove2);
const epPrune2 = bfsPrune(40320, 10, epMove2);
const spPrune2 = bfsPrune(24, 10, spMove2);

// Slice positions only (which 4 of the 12 edge slots hold slice edges):
// 495 possibilities. The combined phase-1 pruning tables below are what
// make the search feasible: a single coordinate's distance is at most 7,
// but twist-with-slice-positions and flip-with-slice-positions reach 11+,
// close to the true phase-1 distance of a scrambled cube.
function slicePosOf(ep: number[]): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  let a = 0; for (let k = 0; k < 4; k++) a += CNK[pos[k]][k + 1];
  return a;
}
// sliceMove[sp*24][m] is the full slice coordinate after the move when the
// slice permutation starts as identity, so its /24 is the position index.
const slicePosMove = new Int32Array(495 * 18);
for (let sp = 0; sp < 495; sp++) for (let m = 0; m < 18; m++) slicePosMove[sp * 18 + m] = (sliceMove[sp * 24 * 18 + m] / 24) | 0;

function bfsPair(nA: number, nB: number, moveA: Int32Array, moveB: Int32Array, nMoves: number, startB = 0): Int8Array {
  const N = nA * nB;
  const pr = new Int8Array(N).fill(-1);
  const start = startB; // startA is 0 (solved twist / flip)
  pr[start] = 0;
  const q = new Int32Array(N);
  let head = 0; let tail = 1; q[0] = start;
  let d = 0;
  while (head < tail) {
    d++;
    const end = tail;
    while (head < end) {
      const s = q[head++];
      const a = (s / nB) | 0; const b = s % nB;
      const baseA = a * nMoves; const baseB = b * nMoves;
      for (let m = 0; m < nMoves; m++) {
        const t = moveA[baseA + m] * nB + moveB[baseB + m];
        if (pr[t] < 0) { pr[t] = d; q[tail++] = t; }
      }
    }
  }
  return pr;
}
const twistSlicePrune = bfsPair(2187, 495, twistMove, slicePosMove, 18, SOLVED_SLICEPOS);
const flipSlicePrune = bfsPair(2048, 495, flipMove, slicePosMove, 18, SOLVED_SLICEPOS);

// ---------------------------------------------------------------- search
// Mutable search state (single-threaded, one cube at a time).
let nodes = 0;
let nodeLimit = 0;
let aborted = false;
// Best solution found for the cube being solved (single phase-1
// enumeration, phase 2 tried at every G1 state that could improve it).
let bestLen = 23;
let bestMoves: number[] | null = null;
let found2: number[] | null = null;
let done = false;
// Phase-1 depth cap for the current enumeration (10, then 11, then 12).
let d1max = 12;
// Phase-1 cube state: corner/edge permutations only (orientation rides in coords).
const sCp = new Array(8); const sEp = new Array(12);
const _tcp = new Array(8); const _tep = new Array(12);
function applyCpEp(m: number): void {
  const f = BASIC[(m / 3) | 0]; const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    for (let i = 0; i < 8; i++) _tcp[i] = sCp[f.cp[i]];
    for (let i = 0; i < 12; i++) _tep[i] = sEp[f.ep[i]];
    for (let i = 0; i < 8; i++) sCp[i] = _tcp[i];
    for (let i = 0; i < 12; i++) sEp[i] = _tep[i];
  }
}
function undoCpEp(m: number): void {
  const f = BASIC[(m / 3) | 0]; const times = 4 - ((m % 3) + 1);
  for (let k = 0; k < times; k++) {
    for (let i = 0; i < 8; i++) _tcp[i] = sCp[f.cp[i]];
    for (let i = 0; i < 12; i++) _tep[i] = sEp[f.ep[i]];
    for (let i = 0; i < 8; i++) sCp[i] = _tcp[i];
    for (let i = 0; i < 12; i++) sEp[i] = _tep[i];
  }
}

const path1: number[] = [];
const path2: number[] = [];

// Candidate moves sorted by resulting heuristic (ascending). One slot block
// per recursion depth: a nested call must never clobber its parent's list.
const candM1 = new Array(13 * 18); const candH1 = new Array(13 * 18);
const candM2 = new Array(23 * 10); const candH2 = new Array(23 * 10);
function dfs2(cp2: number, ep2: number, sp2: number, depth: number, maxDepth: number, prevFace: number): boolean {
  if (found2 !== null || aborted) return found2 !== null;
  if (++nodes > nodeLimit) { aborted = true; return false; }
  const rem = maxDepth - depth;
  if (cp2 === 0 && ep2 === 0 && sp2 === 0) {
    found2 = path2.slice();
    return true;
  }
  if (rem === 0) return false;
  const h = Math.max(cpPrune2[cp2], epPrune2[ep2], spPrune2[sp2]);
  if (h > rem) return false;
  // Order the 10 phase-2 moves by heuristic.
  const base = depth * 10;
  let n = 0;
  for (let mi = 0; mi < 10; mi++) {
    const mv = P2[mi];
    const face = (mv / 3) | 0;
    if (face === prevFace) continue;
    // Opposite faces commute, so only one order is ever needed: after U
    // never D, after R never L, after F never B (the reverse order stays
    // allowed). Banning both orders would ban the pair outright.
    if ((prevFace === 0 && face === 3) || (prevFace === 1 && face === 4) || (prevFace === 2 && face === 5)) continue;
    const nc = cpMove2[cp2 * 10 + mi];
    const ne = epMove2[ep2 * 10 + mi];
    const ns = spMove2[sp2 * 10 + mi];
    const hh = Math.max(cpPrune2[nc], epPrune2[ne], spPrune2[ns]);
    if (hh > rem - 1) continue;
    candM2[base + n] = mi; candH2[base + n] = hh; n++;
  }
  // Insertion sort by h.
  for (let i = 1; i < n; i++) {
    const m0 = candM2[base + i]; const h0 = candH2[base + i]; let j = i - 1;
    while (j >= 0 && candH2[base + j] > h0) { candM2[base + j + 1] = candM2[base + j]; candH2[base + j + 1] = candH2[base + j]; j--; }
    candM2[base + j + 1] = m0; candH2[base + j + 1] = h0;
  }
  for (let i = 0; i < n; i++) {
    const mi = candM2[base + i];
    const mv = P2[mi];
    path2.push(mv);
    if (dfs2(cpMove2[cp2 * 10 + mi], epMove2[ep2 * 10 + mi], spMove2[sp2 * 10 + mi], depth + 1, maxDepth, (mv / 3) | 0)) return true;
    path2.pop();
    if (aborted || found2 !== null) return found2 !== null;
  }
  return false;
}

function dfs1(tw: number, fl: number, sl: number, sp: number, depth: number, prevFace: number): boolean {
  if (done || aborted) return done;
  if (++nodes > nodeLimit) { aborted = true; return false; }
  if (tw === 0 && fl === 0 && sl === SOLVED_SLICE) {
    const cp2 = cornerPermOf(sCp);
    const ep2 = edgePermOf(sEp);
    const sp2 = slicePermOf(sEp);
    const lb = Math.max(cpPrune2[cp2], epPrune2[ep2], spPrune2[sp2]);
    if (depth + lb < bestLen) {
      path2.length = 0; found2 = null;
      if (dfs2(cp2, ep2, sp2, 0, bestLen - depth - 1, -1) && found2 !== null) {
        bestLen = depth + found2.length;
        bestMoves = path1.concat(found2);
        if (bestLen <= 18) done = true;
      }
      path2.length = 0; found2 = null;
    }
    return false;
  }
  if (depth === d1max) return false;
  const rem1 = d1max - depth;
  const h = Math.max(twistSlicePrune[tw * 495 + sp], flipSlicePrune[fl * 495 + sp], slicePrune[sl]);
  if (h > rem1) return false;
  // Order the 18 moves by resulting heuristic.
  const base = depth * 18;
  let n = 0;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    const nt = twistMove[tw * 18 + m];
    const nf = flipMove[fl * 18 + m];
    const ns = sliceMove[sl * 18 + m];
    const nsp = slicePosMove[sp * 18 + m];
    const hh = Math.max(twistSlicePrune[nt * 495 + nsp], flipSlicePrune[nf * 495 + nsp], slicePrune[ns]);
    if (hh > rem1 - 1) continue;
    candM1[base + n] = m; candH1[base + n] = hh; n++;
  }
  for (let i = 1; i < n; i++) {
    const m0 = candM1[base + i]; const h0 = candH1[base + i]; let j = i - 1;
    while (j >= 0 && candH1[base + j] > h0) { candM1[base + j + 1] = candM1[base + j]; candH1[base + j + 1] = candH1[base + j]; j--; }
    candM1[base + j + 1] = m0; candH1[base + j + 1] = h0;
  }
  for (let i = 0; i < n; i++) {
    const m = candM1[base + i];
    path1.push(m);
    applyCpEp(m);
    const ok = dfs1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], slicePosMove[sp * 18 + m], depth + 1, (m / 3) | 0);
    undoCpEp(m);
    path1.pop();
    if (ok || aborted || done) return done;
  }
  return false;
}

// Phase-1 enumerations per cube, depth cap rising 10, 11, 12, sharing one
// node budget and tracking the best total found; phase 2 runs at every G1
// state that could still improve it. Shallow caps first: their trees are
// small, and a shallow G1 state plus a short phase 2 is the cheapest way
// to a short solution. The node budget is fixed, never the clock, so two
// runs agree byte for byte. Per-cube budget: 1.2M nodes.
const PER_CUBE_NODES = 1200000;

function solveCube(cube: { cp: number[]; co: number[]; ep: number[]; eo: number[] }): number[] {
  const tw0 = twistOf(cube.co);
  const fl0 = flipOf(cube.eo);
  const sl0 = sliceOf(cube.ep);
  for (let i = 0; i < 8; i++) sCp[i] = cube.cp[i];
  for (let i = 0; i < 12; i++) sEp[i] = cube.ep[i];
  path1.length = 0; path2.length = 0;
  nodes = 0; nodeLimit = PER_CUBE_NODES; aborted = false;
  bestLen = 23; bestMoves = null; found2 = null; done = false;
  for (d1max of [10, 11, 12]) {
    if (done || aborted) break;
    for (let i = 0; i < 8; i++) sCp[i] = cube.cp[i];
    for (let i = 0; i < 12; i++) sEp[i] = cube.ep[i];
    path1.length = 0; path2.length = 0;
    dfs1(tw0, fl0, sl0, (sl0 / 24) | 0, 0, -1);
  }
  if (bestMoves !== null) return bestMoves;
  // Defensive fallback (practically unreachable: the enumerations find a
  // 21-22 move solution far inside their budget): a fresh, larger search.
  for (let i = 0; i < 8; i++) sCp[i] = cube.cp[i];
  for (let i = 0; i < 12; i++) sEp[i] = cube.ep[i];
  path1.length = 0; path2.length = 0;
  nodes = 0; nodeLimit = 5000000; aborted = false;
  bestLen = 23; bestMoves = null; found2 = null; done = false;
  d1max = 12;
  dfs1(tw0, fl0, sl0, (sl0 / 24) | 0, 0, -1);
  return bestMoves ?? [];
}

// ---------------------------------------------------------------- driver
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
