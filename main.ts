import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, FACES, moveName } from './cube.mjs';
import { initWasmSolver } from './wasm.mjs';

const FACE_MAP: Record<string, string> = { U: 'R', R: 'F', F: 'U', D: 'L', L: 'B', B: 'D' };
const INV_FACE_MAP: Record<string, string> = { R: 'U', F: 'R', U: 'F', L: 'D', B: 'L', D: 'B' };

function buildRotPerm() {
  const pos = (face: string, idx: number): [number, number, number] => {
    const r = (idx / 3) | 0, c = idx % 3, u = c - 1, v = 1 - r;
    if (face === 'U') return [u, 1, -v];
    if (face === 'D') return [u, -1, v];
    if (face === 'F') return [u, v, 1];
    if (face === 'B') return [-u, v, -1];
    if (face === 'R') return [1, v, -u];
    return [-1, v, u];
  };
  const norm: Record<string, [number, number, number]> = {
    U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1],
    D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1],
  };
  const rev = new Map<string, number>();
  for (let fi = 0; fi < 6; fi++) {
    const fc = FACES[fi], [nx, ny, nz] = norm[fc];
    for (let i = 0; i < 9; i++) {
      const [x, y, z] = pos(fc, i);
      rev.set(`${x},${y},${z},${nx},${ny},${nz}`, fi * 9 + i);
    }
  }
  const perm = new Int32Array(54);
  for (let fi = 0; fi < 6; fi++) {
    const fc = FACES[fi], [nx, ny, nz] = norm[fc];
    for (let i = 0; i < 9; i++) {
      const [x, y, z] = pos(fc, i);
      perm[rev.get(`${y},${z},${x},${ny},${nz},${nx}`)!] = fi * 9 + i;
    }
  }
  return perm;
}

const ROT_PERM = buildRotPerm();
function rotateFacelets(s: string): string {
  let out = '';
  for (let i = 0; i < 54; i++) out += FACE_MAP[s[ROT_PERM[i]]];
  return out;
}
function invertCube(c: Cube): Cube {
  const inv = new Cube();
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return inv;
}

const INV_MOVE = Array.from({ length: 18 }, (_, m) => m - (m % 3) + (2 - (m % 3)));
const UNROT1 = Array.from({ length: 18 }, (_, m) => FACES.indexOf(INV_FACE_MAP[FACES[(m / 3) | 0]]) * 3 + (m % 3));
const UNROT2 = UNROT1.map((m) => UNROT1[m]);

function mapBack(moves: number[], rotCount: number, isInv: boolean): number[] {
  let out = isInv ? moves.slice().reverse().map((m) => INV_MOVE[m]) : moves.slice();
  if (rotCount === 1) out = out.map((m) => UNROT1[m]);
  else if (rotCount === 2) out = out.map((m) => UNROT2[m]);
  return out;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const wasm = initWasmSolver();

const ids = readdirSync(I).sort();
const items = ids.map((id) => {
  const c0 = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (c0 === null) throw new Error(`${id}/cube.txt names no cube`);
  const s0 = c0.toFacelets(), s1 = rotateFacelets(s0), s2 = rotateFacelets(s1);
  const c1 = Cube.fromFacelets(s1)!, c2 = Cube.fromFacelets(s2)!;
  return {
    id,
    views: [
      { c: c0, rot: 0, inv: false },
      { c: invertCube(c0), rot: 0, inv: true },
      { c: c1, rot: 1, inv: false },
      { c: invertCube(c1), rot: 1, inv: true },
      { c: c2, rot: 2, inv: false },
      { c: invertCube(c2), rot: 2, inv: true },
    ],
    bestMoves: [] as number[],
    bestLen: 22,
  };
});

// Stage 1: Fast 6-view WASM M2P (400k nodes/view)
for (const item of items) {
  for (const v of item.views) {
    if (item.bestLen <= 14) break;
    const m = wasm.solveM2P(v.c, item.bestLen - 1, 500_000, 5000);
    if (m !== null && m.length < item.bestLen) {
      item.bestLen = m.length;
      item.bestMoves = mapBack(m, v.rot, v.inv);
    }
  }
}

// Stage 2: Deep 6-view WASM M2P (2.2M nodes/view) on cubes with bestLen >= 18
for (const item of items) {
  if (item.bestLen < 18) continue;
  for (const v of item.views) {
    if (item.bestLen <= 16) break;
    const m = wasm.solveM2P(v.c, item.bestLen - 1, 4_000_000, 20000);
    if (m !== null && m.length < item.bestLen) {
      item.bestLen = m.length;
      item.bestMoves = mapBack(m, v.rot, v.inv);
    }
  }
}

// Stage 3: Fast Conjugated NISS WASM (k=1..4) on cubes with bestLen >= 18
const hard = items.filter((it) => it.bestLen >= 18).sort((a, b) => b.bestLen - a.bestLen || a.id.localeCompare(b.id));
for (const item of hard) {
  let kStart = 1;
  while (item.bestLen >= 18 && kStart <= 4) {
    const target = item.bestLen - 1;
    let improved = false;
    for (let k = kStart; k <= 4 && !improved; k++) {
      const maxLen = target - k;
      const d1Cap = k <= 2 ? 10 : k === 3 ? 9 : 7;
      const maxD1 = Math.min(maxLen - (k <= 3 ? 5 : 6), d1Cap);
      if (maxD1 < 0) continue;
      for (const v of item.views) {
        const res = wasm.searchNISS(v.c, k, maxLen, maxD1);
        if (res !== null) {
          item.bestMoves = mapBack(res, v.rot, v.inv);
          item.bestLen = item.bestMoves.length;
          improved = true;
          kStart = k;
          break;
        }
      }
    }
    if (!improved) break;
  }
}

// Stage 4: Deep Conjugated NISS WASM (k=2, d2>=3, maxD1=12) on remaining cubes >= 18 (max 2 cubes)
const stillHard = items.filter((it) => it.bestLen >= 18).sort((a, b) => b.bestLen - a.bestLen || a.id.localeCompare(b.id)).slice(0, 2);
for (const item of stillHard) {
  const target = item.bestLen - 1;
  const maxLen = target - 2;
  const maxD1 = Math.min(maxLen - 3, 12);
  if (maxD1 < 0) continue;
  for (const v of item.views) {
    const res = wasm.searchNISS(v.c, 2, maxLen, maxD1);
    if (res !== null) {
      item.bestMoves = mapBack(res, v.rot, v.inv);
      item.bestLen = item.bestMoves.length;
      break;
    }
  }
}

for (const item of items) {
  mkdirSync(join(O, item.id), { recursive: true });
  writeFileSync(join(O, item.id, 'solution.txt'), item.bestMoves.map(moveName).join(' ') + '\n');
}
