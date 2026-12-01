import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, FACES, moveName } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';

// 120-deg rotation around URF-DBL: U->R->F->U, D->L->B->D
const FACE_MAP = { U: 'R', R: 'F', F: 'U', D: 'L', L: 'B', B: 'D' };
const INV_FACE_MAP = { R: 'U', F: 'R', U: 'F', L: 'D', B: 'L', D: 'B' };

function buildRotPerm() {
  const pos = (face: string, idx: number): [number, number, number] => {
    const r = (idx / 3) | 0;
    const c = idx % 3;
    const u = c - 1;
    const v = 1 - r;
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
    const fc = FACES[fi];
    const [nx, ny, nz] = norm[fc];
    for (let i = 0; i < 9; i++) {
      const [x, y, z] = pos(fc, i);
      rev.set(`${x},${y},${z},${nx},${ny},${nz}`, fi * 9 + i);
    }
  }
  const perm = new Int32Array(54);
  for (let fi = 0; fi < 6; fi++) {
    const fc = FACES[fi];
    const [nx, ny, nz] = norm[fc];
    for (let i = 0; i < 9; i++) {
      const [x, y, z] = pos(fc, i);
      const targetIdx = rev.get(`${y},${z},${x},${ny},${nz},${nx}`)!;
      perm[targetIdx] = fi * 9 + i;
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
  for (let i = 0; i < 8; i++) {
    inv.cp[c.cp[i]] = i;
    inv.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[c.ep[i]] = i;
    inv.eo[c.ep[i]] = c.eo[i];
  }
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

function solve6Views(cube: Cube): number[] {
  const s0 = cube.toFacelets();
  const s1 = rotateFacelets(s0);
  const s2 = rotateFacelets(s1);
  const c0 = cube;
  const c1 = Cube.fromFacelets(s1)!;
  const c2 = Cube.fromFacelets(s2)!;

  const views: Array<{ c: Cube; rot: number; inv: boolean }> = [
    { c: c0, rot: 0, inv: false },
    { c: invertCube(c0), rot: 0, inv: true },
    { c: c1, rot: 1, inv: false },
    { c: invertCube(c1), rot: 1, inv: true },
    { c: c2, rot: 2, inv: false },
    { c: invertCube(c2), rot: 2, inv: true },
  ];

  let bestMoves: number[] | null = null;
  let bestLen = 22;

  // Quick pass across all 6 views to tighten upper bound fast
  for (const v of views) {
    if (bestLen <= 14) break;
    const { moves } = solve(v.c, { maxLength: bestLen - 1, nodes: 120_000, first: false, maxPhase2Nodes: 1500 });
    if (moves !== null && moves.length < bestLen) {
      bestLen = moves.length;
      bestMoves = mapBack(moves, v.rot, v.inv);
    }
  }

  // Deep pass across all 6 views
  for (const v of views) {
    if (bestLen <= 14) break;
    const { moves } = solve(v.c, { maxLength: bestLen - 1, nodes: 2_500_000, first: false, maxPhase2Nodes: 4000 });
    if (moves !== null && moves.length < bestLen) {
      bestLen = moves.length;
      bestMoves = mapBack(moves, v.rot, v.inv);
    }
  }

  if (bestMoves === null) {
    const { moves } = solve(c0, { maxLength: 22, first: true });
    bestMoves = moves ?? [];
  }
  return bestMoves;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solve6Views(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
