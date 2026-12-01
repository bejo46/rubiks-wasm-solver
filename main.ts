import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, FACES, moveName } from './cube.mjs';
import { COORD, initTables, NEXT1, T } from './twophase.mjs';
import { buildFST } from './fst.mjs';

const FACE_MAP = { U: 'R', R: 'F', F: 'U', D: 'L', L: 'B', B: 'D' };
const INV_FACE_MAP = { R: 'U', F: 'R', U: 'F', L: 'D', B: 'L', D: 'B' };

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

const IN_MOVES2 = new Uint8Array(18);
for (const m of [0, 1, 2, 4, 7, 9, 10, 11, 13, 16]) IN_MOVES2[m] = 1;
const PARITY_MOVE = [[1,0,1,1,0,1,1,0,1,1,0,1,1,0,1,1,0,1],[0,1,0,0,1,0,0,1,0,0,1,0,0,1,0,0,1,0]];
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const NEXT2 = Array.from({ length: 7 }, (_, last) => Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));

function solveFST(
  cube: Cube,
  fstData: { rawToClass: Int32Array; twistConj: Int16Array; fst: Uint8Array },
  maxLength: number,
  nodes: number,
  maxP2: number
): number[] | null {
  const { rawToClass, twistConj, fst } = fstData;
  const flip0 = COORD.flip.get(cube), twist0 = COORD.twist.get(cube), frtobr0 = COORD.FRtoBR.get(cube), slice0 = (frtobr0 / 24) | 0;
  let parity0 = 0; for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (cube.cp[j] < cube.cp[i]) parity0 ^= 1;
  const urftodlf0 = COORD.URFtoDLF.get(cube), urtoul0 = COORD.URtoUL.get(cube), ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(32);
  let best: number[] | null = null, bestLen = maxLength + 1, spent = 0, p2Spent = 0, stop = false, stopP2 = false;
  const { sliceURtoDFParity, sliceURFtoDLFParity, flip: flipT, twist: twistT, sliceMove, URFtoDLF, FRtoBR, URtoUL, UBtoDF, URtoDF, merge } = T;

  function phase2(depth: number, togo: number, urtodf: number, urftodlf: number, frtobr: number, parity: number, last: number, cap: number): boolean {
    if (++p2Spent > cap) { stopP2 = true; return false; }
    if (++spent > nodes) { stop = true; return false; }
    const d2 = Math.max(sliceURtoDFParity[(24 * urtodf + frtobr) * 2 + parity], sliceURFtoDLFParity[(24 * urftodlf + frtobr) * 2 + parity]);
    if (togo === 0) return d2 === 0;
    if (d2 > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k]; path[depth] = m;
      if (phase2(depth + 1, togo - 1, URtoDF[urtodf * 18 + m], URFtoDLF[urftodlf * 18 + m], FRtoBR[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0, cap)) return true;
      if (stop || stopP2) return false;
    }
    return false;
  }

  function startPhase2(d1: number) {
    const maxD2 = bestLen - 1 - d1;
    if (maxD2 < 0) return;
    let urftodlf = urftodlf0, frtobr = frtobr0, parity = parity0;
    for (let i = 0; i < d1; i++) { const m = path[i]; urftodlf = URFtoDLF[urftodlf * 18 + m]; frtobr = FRtoBR[frtobr * 18 + m]; parity = PARITY_MOVE[parity][m]; }
    const d2a = sliceURFtoDLFParity[(24 * urftodlf + frtobr) * 2 + parity];
    if (d2a > maxD2) return;
    let urtoul = urtoul0, ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) { const m = path[i]; urtoul = URtoUL[urtoul * 18 + m]; ubtodf = UBtoDF[ubtodf * 18 + m]; }
    const urtodf = merge[urtoul * 336 + ubtodf];
    const d2min = Math.max(d2a, sliceURtoDFParity[(24 * urtodf + frtobr) * 2 + parity]);
    if (d2min > maxD2) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    p2Spent = 0; stopP2 = false;
    const localCap = maxD2 >= 11 ? 150 : maxP2;
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last, localCap)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop || stopP2) return;
    }
  }

  function phase1(depth: number, togo: number, fl: number, tw: number, sl: number, last: number) {
    if (++spent > nodes) { stop = true; return; }
    const entry = rawToClass[fl * 495 + sl];
    const d1 = fst[(entry >>> 4) * 2187 + twistConj[tw * 16 + (entry & 15)]];
    if (togo === 0) {
      if (d1 === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (d1 > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k]; path[depth] = m;
      phase1(depth + 1, togo - 1, flipT[fl * 18 + m], twistT[tw * 18 + m], sliceMove[sl * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return best;
}

function solveBounded(
  cube: Cube,
  fstData: { rawToClass: Int32Array; twistConj: Int16Array; fst: Uint8Array },
  maxLen: number,
  maxD1: number
): number[] | null {
  const { rawToClass, twistConj, fst } = fstData;
  const fl0 = COORD.flip.get(cube), tw0 = COORD.twist.get(cube), fr0 = COORD.FRtoBR.get(cube), sl0 = (fr0 / 24) | 0;
  const e0 = rawToClass[fl0 * 495 + sl0];
  const h0 = fst[(e0 >>> 4) * 2187 + twistConj[tw0 * 16 + (e0 & 15)]];
  if (h0 > maxD1) return null;

  let p0 = 0; for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (cube.cp[j] < cube.cp[i]) p0 ^= 1;
  const ud0 = COORD.URFtoDLF.get(cube), ul0 = COORD.URtoUL.get(cube), df0 = COORD.UBtoDF.get(cube);
  const path = new Int8Array(32);
  let best: number[] | null = null;
  const { sliceURtoDFParity, sliceURFtoDLFParity, flip: flipT, twist: twistT, sliceMove, URFtoDLF, FRtoBR, URtoUL, UBtoDF, URtoDF, merge } = T;

  function p2(d: number, togo: number, ut: number, ud: number, fr: number, pa: number, la: number): boolean {
    const d2 = Math.max(sliceURtoDFParity[(24 * ut + fr) * 2 + pa], sliceURFtoDLFParity[(24 * ud + fr) * 2 + pa]);
    if (togo === 0) return d2 === 0;
    if (d2 > togo) return false;
    const next = NEXT2[la];
    for (let k = 0; k < next.length; k++) {
      const m = next[k]; path[d] = m;
      if (p2(d + 1, togo - 1, URtoDF[ut * 18 + m], URFtoDLF[ud * 18 + m], FRtoBR[fr * 18 + m], PARITY_MOVE[pa][m], (m / 3) | 0)) return true;
    }
    return false;
  }

  function sp2(d1: number): boolean {
    const maxD2 = maxLen - d1;
    if (maxD2 < 0) return false;
    let ud = ud0, fr = fr0, pa = p0;
    for (let i = 0; i < d1; i++) { const m = path[i]; ud = URFtoDLF[ud * 18 + m]; fr = FRtoBR[fr * 18 + m]; pa = PARITY_MOVE[pa][m]; }
    const d2a = sliceURFtoDLFParity[(24 * ud + fr) * 2 + pa];
    if (d2a > maxD2) return false;
    let ul = ul0, df = df0;
    for (let i = 0; i < d1; i++) { const m = path[i]; ul = URtoUL[ul * 18 + m]; df = UBtoDF[df * 18 + m]; }
    const ut = merge[ul * 336 + df];
    const d2m = Math.max(d2a, sliceURtoDFParity[(24 * ut + fr) * 2 + pa]);
    if (d2m > maxD2) return false;
    const la = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    for (let d2 = d2m; d2 <= maxD2; d2++) {
      if (p2(d1, d2, ut, ud, fr, pa, la)) {
        best = Array.from(path.subarray(0, d1 + d2));
        return true;
      }
    }
    return false;
  }

  function p1(d: number, togo: number, fl: number, tw: number, sl: number, la: number): boolean {
    const e = rawToClass[fl * 495 + sl];
    const d1 = fst[(e >>> 4) * 2187 + twistConj[tw * 16 + (e & 15)]];
    if (togo === 0) {
      if (d1 === 0 && (d === 0 || !IN_MOVES2[path[d - 1]])) return sp2(d);
      return false;
    }
    if (d1 > togo) return false;
    const next = NEXT1[la];
    for (let k = 0; k < next.length; k++) {
      const m = next[k]; path[d] = m;
      if (p1(d + 1, togo - 1, flipT[fl * 18 + m], twistT[tw * 18 + m], sliceMove[sl * 18 + m], (m / 3) | 0)) return true;
    }
    return false;
  }

  for (let d1 = h0; d1 <= maxD1; d1++) {
    if (p1(0, d1, fl0, tw0, sl0, 6)) return best;
  }
  return null;
}

const Q_NON_G1 = [3, 5, 6, 8, 12, 14, 15, 17];
function buildQs(k: number) {
  const out: Array<{ cube: Cube; moves: number[] }> = [];
  const qPath = new Int8Array(k);
  function rec(d: number, qCube: Cube, last: number) {
    if (d === k) {
      out.push({ cube: qCube.clone(), moves: Array.from(qPath) });
      return;
    }
    const moves = d === 0 ? Q_NON_G1 : NEXT1[last];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      qPath[d] = m;
      rec(d + 1, qCube.clone().turn(m), (m / 3) | 0);
    }
  }
  rec(0, new Cube(), 6);
  return out;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
const fstData = buildFST();
const Qs = [null, buildQs(1), buildQs(2), buildQs(3), buildQs(4)];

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

// Stage 1: Fast 6-view M2P (500k nodes/view)
for (const item of items) {
  for (const v of item.views) {
    if (item.bestLen <= 14) break;
    const m = solveFST(v.c, fstData, item.bestLen - 1, 500_000, 2500);
    if (m !== null && m.length < item.bestLen) {
      item.bestLen = m.length;
      item.bestMoves = mapBack(m, v.rot, v.inv);
    }
  }
}

// Stage 2: Deep 6-view M2P (3M nodes/view) on cubes with bestLen >= 18
for (const item of items) {
  if (item.bestLen < 18) continue;
  for (const v of item.views) {
    if (item.bestLen <= 16) break;
    const m = solveFST(v.c, fstData, item.bestLen - 1, 3_000_000, 7000);
    if (m !== null && m.length < item.bestLen) {
      item.bestLen = m.length;
      item.bestMoves = mapBack(m, v.rot, v.inv);
    }
  }
}

// Stage 3: Conjugated NISS M2P (k=1..4) prioritized by (bestLen DESC, id ASC)
const hard = items.filter((it) => it.bestLen >= 18).sort((a, b) => b.bestLen - a.bestLen || a.id.localeCompare(b.id));
const tmpC = new Cube();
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
        if (improved) break;
        for (const q of Qs[k]!) {
          const qc = q.cube;
          for (let i = 0; i < 8; i++) { const f = v.c.cp[i]; tmpC.cp[i] = qc.cp[f]; tmpC.co[i] = (qc.co[f] + v.c.co[i]) % 3; }
          for (let i = 0; i < 12; i++) { const f = v.c.ep[i]; tmpC.ep[i] = qc.ep[f]; tmpC.eo[i] = (qc.eo[f] + v.c.eo[i]) & 1; }
          const res = solveBounded(tmpC, fstData, maxLen, maxD1);
          if (res !== null) {
            item.bestMoves = mapBack([...res, ...q.moves], v.rot, v.inv);
            item.bestLen = item.bestMoves.length;
            improved = true;
            kStart = k;
            break;
          }
        }
      }
    }
    if (!improved) break;
  }
}

for (const item of items) {
  mkdirSync(join(O, item.id), { recursive: true });
  writeFileSync(join(O, item.id, 'solution.txt'), item.bestMoves.map(moveName).join(' ') + '\n');
}
