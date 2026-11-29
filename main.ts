// Two-phase Kociemba Rubik's cube solver for make.fun
// rubiks-cube-solver-01-run-20261129. Written from scratch: cubie model,
// runtime-generated pruning tables, two-phase IDA* with a fixed node budget
// per cube (fully deterministic: no clock, no randomness, no network).
// Node 22, builtins only.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---- subject constants: faces, corners, edges (Kociemba order) ----
const FACES = 'URFDLB';
// BASIC[face] = quarter-turn of that face: cubie permutation + orientation deltas.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];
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
const MOVE_NAME = [];
for (let f = 0; f < 6; f++) for (const s of ['', '2', "'"]) MOVE_NAME.push(FACES[f] + s);

// ---- small combinatorics helpers ----
const C = [];
for (let n = 0; n <= 12; n++) { C.push(new Array(13).fill(0)); C[n][0] = 1; for (let k = 1; k <= n; k++) C[n][k] = C[n - 1][k - 1] + C[n - 1][k]; }
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function permIndex(p, n) { // Lehmer code of a permutation of 0..n-1
  let idx = 0;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++; idx += c * FACT[n - 1 - i]; }
  return idx;
}
function permFromIndex(idx, n, out) {
  const rem = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const d = (idx / f) | 0; idx -= d * f; out[i] = rem.splice(d, 1)[0]; }
  return out;
}

// ---- parse a 54-letter facelet string into cubie form ----
function fromFacelets(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const first = s[CORNER_FACELET[i][ori]];
    let j = -1;
    for (let k = 0; k < 8; k++) if (CORNER_COLOR[k][0] === first && CORNER_COLOR[k][1] === col1 && CORNER_COLOR[k][2] === col2) { j = k; break; }
    if (j < 0) return null;
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = -1, o = 0;
    for (let k = 0; k < 12; k++) if (EDGE_COLOR[k][0] === a && EDGE_COLOR[k][1] === b) { j = k; break; }
    if (j < 0) { for (let k = 0; k < 12; k++) if (EDGE_COLOR[k][0] === b && EDGE_COLOR[k][1] === a) { j = k; break; } o = 1; }
    if (j < 0) return null;
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---- the 18 moves as cubie transforms: state * move ----
// compose(a, b): apply a then b. newCp[to] = a.cp[b.cp[to]] etc.
function composeMove(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const f = b.cp[to]; cp[to] = a.cp[f]; co[to] = (a.co[f] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = b.ep[to]; ep[to] = a.ep[f]; eo[to] = (a.eo[f] + b.eo[to]) % 2; }
  return { cp, co, ep, eo };
}
const ID = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
const MOVES = []; // 18 moves: face*3 + power (0=q, 1=half, 2=ccq)
for (let f = 0; f < 6; f++) {
  let cur = ID;
  for (let p = 0; p < 3; p++) { cur = composeMove(cur, BASIC[f]); MOVES.push(cur); }
}
const CPM = MOVES.map((m) => m.cp);
const COM = MOVES.map((m) => m.co);
const EPM = MOVES.map((m) => m.ep);
const EOM = MOVES.map((m) => m.eo);

// ---- coordinates ----
function twistOf(co) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function twistDecode(t, co) { let s = 0; for (let i = 0; i < 7; i++) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; } co[7] = (3 - (s % 3)) % 3; }
function flipOf(eo) { let t = 0; for (let i = 10; i >= 0; i--) t = t * 2 + eo[i]; return t; }
function flipDecode(t, eo) { let s = 0; for (let i = 0; i < 11; i++) { eo[i] = t % 2; s += eo[i]; t = (t / 2) | 0; } eo[11] = s % 2; }
// slice coord: rank of the combination of the 4 slice-edge slots (edges 8..11) among 12.
function sliceOf(ep) { let r = 0, k = 4; for (let i = 11; i >= 0; i--) if (ep[i] >= 8) { r += C[i][k]; k--; } return r; }
function sliceDecode(r, mask) { let k = 4; for (let i = 0; i < 12; i++) mask[i] = 0; for (let i = 11; i >= 0 && k > 0; i--) if (r >= C[i][k]) { mask[i] = 1; r -= C[i][k]; k--; } }
function sliceEncode(mask) { let r = 0, k = 4; for (let i = 11; i >= 0; i--) if (mask[i]) { r += C[i][k]; k--; } return r; }

const SLICE_SOLVED = 494; // slice coord of the solved cube (slice edges in slots 8..11)
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2FACE = P2.map((m) => (m / 3) | 0);

// ---- move tables (generated once, at runtime) ----
let TWIST_MOVE, FLIP_MOVE, SLICE_MOVE, CP_MOVE2, EP_MOVE2, SP_MOVE2;
let FLIP_SLICE_PRUN, TWIST_SLICE_PRUN, CP_SLICE_PRUN, EP_SLICE_PRUN;

function buildTables() {
  const co = new Array(8), eo = new Array(12), mask = new Array(12), nmask = new Array(12);
  const cp = new Array(8), ep8 = new Array(8), sp = new Array(4);
  TWIST_MOVE = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    twistDecode(t, co);
    for (let m = 0; m < 18; m++) {
      const nco = [0, 0, 0, 0, 0, 0, 0, 0];
      for (let to = 0; to < 8; to++) nco[to] = (co[CPM[m][to]] + COM[m][to]) % 3;
      TWIST_MOVE[t * 18 + m] = twistOf(nco);
    }
  }
  FLIP_MOVE = new Uint16Array(2048 * 18);
  for (let t = 0; t < 2048; t++) {
    flipDecode(t, eo);
    for (let m = 0; m < 18; m++) {
      const neo = new Array(12);
      for (let to = 0; to < 12; to++) neo[to] = (eo[EPM[m][to]] + EOM[m][to]) % 2;
      FLIP_MOVE[t * 18 + m] = flipOf(neo);
    }
  }
  SLICE_MOVE = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    sliceDecode(s, mask);
    for (let m = 0; m < 18; m++) {
      for (let to = 0; to < 12; to++) nmask[to] = mask[EPM[m][to]];
      SLICE_MOVE[s * 18 + m] = sliceEncode(nmask);
    }
  }
  CP_MOVE2 = new Uint16Array(40320 * 10);
  EP_MOVE2 = new Uint16Array(40320 * 10);
  SP_MOVE2 = new Uint8Array(24 * 10);
  for (let i = 0; i < 40320; i++) {
    permFromIndex(i, 8, cp);
    for (let j = 0; j < 10; j++) {
      const m = P2[j];
      const ncp = new Array(8);
      for (let to = 0; to < 8; to++) ncp[to] = cp[CPM[m][to]];
      CP_MOVE2[i * 10 + j] = permIndex(ncp, 8);
    }
    permFromIndex(i, 8, ep8);
    for (let j = 0; j < 10; j++) {
      const m = P2[j];
      const nep = new Array(8);
      for (let to = 0; to < 8; to++) nep[to] = ep8[EPM[m][to]];
      EP_MOVE2[i * 10 + j] = permIndex(nep, 8);
    }
  }
  for (let i = 0; i < 24; i++) {
    permFromIndex(i, 4, sp);
    for (let j = 0; j < 10; j++) {
      const m = P2[j];
      const nsp = new Array(4);
      for (let to = 0; to < 4; to++) nsp[to] = sp[EPM[m][8 + to] - 8];
      SP_MOVE2[i * 10 + j] = permIndex(nsp, 4);
    }
  }
  FLIP_SLICE_PRUN = bfsPrun(2048, 495, FLIP_MOVE, SLICE_MOVE, 18, (a, b) => a * 495 + b, SLICE_SOLVED);
  TWIST_SLICE_PRUN = bfsPrun(2187, 495, TWIST_MOVE, SLICE_MOVE, 18, (a, b) => a * 495 + b, SLICE_SOLVED);
  CP_SLICE_PRUN = bfsPrun(40320, 24, CP_MOVE2, SP_MOVE2, 10, (a, b) => a * 24 + b, 0);
  EP_SLICE_PRUN = bfsPrun(40320, 24, EP_MOVE2, SP_MOVE2, 10, (a, b) => a * 24 + b, 0);
}

function bfsPrun(nA, nB, moveA, moveB, nMoves, idx, start) {
  const total = nA * nB;
  const prun = new Int8Array(total).fill(-1);
  const q = new Int32Array(total);
  let head = 0, tail = 0;
  prun[start] = 0; q[tail++] = start;
  while (head < tail) {
    const cur = q[head++];
    const a = (cur / nB) | 0, b = cur % nB;
    const d = prun[cur] + 1;
    const baseA = a * nMoves, baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ni = idx(moveA[baseA + m], moveB[baseB + m]);
      if (prun[ni] < 0) { prun[ni] = d; q[tail++] = ni; }
    }
  }
  return prun;
}

const STATS = { n1: 0, n2: 0, p2calls: 0 };


// ---- search: one attempt, total length limit, fixed node budget ----
// Returns array of move numbers (length <= totalLimit) or null.


function nodeTick(ctx) {
  if (++ctx.nodes > ctx.limit) { ctx.aborted = true; return false; }
  return true;
}


const ORD1 = Array.from({ length: 13 }, () => new Int8Array(18));
const ORD1P = Array.from({ length: 13 }, () => new Int8Array(18));



function dfs2(ctx, cpI, epI, spI, rem, lastFace) {
  if (ctx.aborted) return false;
  if (!nodeTick(ctx)) return false;
  STATS.n2++;
  if (cpI === 0 && epI === 0 && spI === 0) return true;
  if (rem === 0) return false;
  const pr = Math.max(CP_SLICE_PRUN[cpI * 24 + spI], EP_SLICE_PRUN[epI * 24 + spI]);
  if (pr > rem) return false;
  const ord = ORD2[rem], ordp = ORD2P[rem];
  let n = 0;
  for (let j = 0; j < 10; j++) {
    if (P2FACE[j] === lastFace) continue;
    const ncp = CP_MOVE2[cpI * 10 + j], nep = EP_MOVE2[epI * 10 + j], nsp = SP_MOVE2[spI * 10 + j];
    const cpr = Math.max(CP_SLICE_PRUN[ncp * 24 + nsp], EP_SLICE_PRUN[nep * 24 + nsp]);
    if (cpr > rem - 1) continue;
    let k = n;
    while (k > 0 && ordp[k - 1] > cpr) { ord[k] = ord[k - 1]; ordp[k] = ordp[k - 1]; k--; }
    ord[k] = j; ordp[k] = cpr; n++;
  }
  for (let i = 0; i < n; i++) {
    const j = ord[i];
    ctx.path2.push(P2[j]);
    if (dfs2(ctx, CP_MOVE2[cpI * 10 + j], EP_MOVE2[epI * 10 + j], SP_MOVE2[spI * 10 + j], rem - 1, P2FACE[j])) return true;
    ctx.path2.pop();
    if (ctx.aborted) return false;
  }
  return false;
}
const ORD2 = Array.from({ length: 25 }, () => new Int8Array(10));
const ORD2P = Array.from({ length: 25 }, () => new Int8Array(10));

// ---- bestLen-driven search: find a solution, then keep improving it ----
// Returns the shortest solution found within the node budget (length <=
// maxLen), or null. The bound tightens as better solutions are found, so one
// call does the work of the whole phase-A + shortening ladder.
function searchBest(cube, maxLen, nodeBudget) {
  const ctx = {
    nodes: 0, limit: nodeBudget, aborted: false,
    tw0: twistOf(cube.co), fl0: flipOf(cube.eo), sl0: sliceOf(cube.ep),
    cube, bestLen: maxLen + 1, best: null, path1: [], path2: [],
  };
  dfs1b(ctx, ctx.tw0, ctx.fl0, ctx.sl0, 0, -1);
  return ctx.best;
}

function dfs1b(ctx, tw, fl, sl, depth, lastFace) {
  if (ctx.aborted) return;
  if (!nodeTick(ctx)) return;
  STATS.n1++;
  if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) {
    tryPhase2b(ctx, depth);
    if (ctx.aborted) return;
  }
  const limit1 = Math.min(ctx.bestLen - 1, 12);
  if (depth >= limit1) return;
  const rem = limit1 - depth;
  const pr = Math.max(FLIP_SLICE_PRUN[fl * 495 + sl], TWIST_SLICE_PRUN[tw * 495 + sl]);
  if (pr > rem) return; // cannot reach the subgroup within the phase-1 depth limit
  if (depth + pr >= ctx.bestLen) return; // cannot beat the current best total
  const ord = ORD1[depth], ordp = ORD1P[depth];
  let n = 0;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    const ntw = TWIST_MOVE[tw * 18 + m], nfl = FLIP_MOVE[fl * 18 + m], nsl = SLICE_MOVE[sl * 18 + m];
    const cpr = Math.max(FLIP_SLICE_PRUN[nfl * 495 + nsl], TWIST_SLICE_PRUN[ntw * 495 + nsl]);
    if (cpr > rem - 1) continue;
    if (depth + 1 + cpr >= ctx.bestLen) continue;
    let j = n;
    while (j > 0 && ordp[j - 1] > cpr) { ord[j] = ord[j - 1]; ordp[j] = ordp[j - 1]; j--; }
    ord[j] = m; ordp[j] = cpr; n++;
  }
  for (let i = 0; i < n; i++) {
    const m = ord[i];
    ctx.path1.push(m);
    dfs1b(ctx, TWIST_MOVE[tw * 18 + m], FLIP_MOVE[fl * 18 + m], SLICE_MOVE[sl * 18 + m], depth + 1, (m / 3) | 0);
    ctx.path1.pop();
    if (ctx.aborted) return;
  }
}

function tryPhase2b(ctx, depth1) {
  let cp = ctx.cube.cp.slice(), co = ctx.cube.co.slice(), ep = ctx.cube.ep.slice(), eo = ctx.cube.eo.slice();
  for (const m of ctx.path1) {
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { ncp[to] = cp[CPM[m][to]]; nco[to] = (co[CPM[m][to]] + COM[m][to]) % 3; }
    for (let to = 0; to < 12; to++) { nep[to] = ep[EPM[m][to]]; neo[to] = (eo[EPM[m][to]] + EOM[m][to]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  const cpI = permIndex(cp, 8);
  const epI = permIndex(ep.slice(0, 8), 8);
  const spI = permIndex([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8], 4);
  STATS.p2calls++;
  const pr0 = Math.max(CP_SLICE_PRUN[cpI * 24 + spI], EP_SLICE_PRUN[epI * 24 + spI]);
  const limMax = ctx.bestLen - 1 - depth1;
  for (let lim = pr0; lim <= limMax; lim++) {
    ctx.path2 = [];
    if (dfs2(ctx, cpI, epI, spI, lim, -1)) {
      ctx.best = ctx.path1.concat(ctx.path2);
      ctx.bestLen = depth1 + lim;
      return;
    }
    if (ctx.aborted) return;
  }
}

// ---- full solve for one cube: get a solution, then shorten it ----
function solveCube(cube, budgets) {
  const B = budgets?.best ?? 6000000;
  let best = searchBest(cube, 22, B);
  if (!best) best = searchBest(cube, 24, B * 2);
  return best;
}

function movesToString(moves) { return moves.map((m) => MOVE_NAME[m]).join(' '); }

// verify a move list solves the cube (cubie replay)
function solvesIt(cube, moves) {
  let cp = cube.cp.slice(), co = cube.co.slice(), ep = cube.ep.slice(), eo = cube.eo.slice();
  for (const m of moves) {
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { ncp[to] = cp[CPM[m][to]]; nco[to] = (co[CPM[m][to]] + COM[m][to]) % 3; }
    for (let to = 0; to < 12; to++) { nep[to] = ep[EPM[m][to]]; neo[to] = (eo[EPM[m][to]] + EOM[m][to]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  for (let i = 0; i < 8; i++) if (cp[i] !== i || co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (ep[i] !== i || eo[i] !== 0) return false;
  return true;
}

// ---- entry point: solve every cube of the set ----
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
buildTables();
for (const id of readdirSync(I).sort()) {
  const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(s);
  const moves = cube ? solveCube(cube) : null;
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ? movesToString(moves) : '') + '\n');
}
