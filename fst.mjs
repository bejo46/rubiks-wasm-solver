import { Cube } from './cube.mjs';
import { COORD, T } from './twophase.mjs';

function invCube(c) {
  const r = new Cube();
  for (let i = 0; i < 8; i++) { r.cp[c.cp[i]] = i; r.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { r.ep[c.ep[i]] = i; r.eo[c.ep[i]] = c.eo[i]; }
  return r;
}

export function buildFST() {
  const S_U4 = new Cube({ cp: [3,0,1,2,7,4,5,6], co: [0,0,0,0,0,0,0,0], ep: [3,0,1,2,7,4,5,6,11,8,9,10], eo: [0,0,0,0,0,0,0,0,1,1,1,1] });
  const S_F2 = new Cube({ cp: [5,4,7,6,1,0,3,2], co: [0,0,0,0,0,0,0,0], ep: [6,5,4,7,2,1,0,3,9,8,11,10], eo: [0,0,0,0,0,0,0,0,0,0,0,0] });
  const S_LR2 = new Cube({ cp: [1,0,3,2,5,4,7,6], co: [0,0,0,0,0,0,0,0], ep: [2,1,0,3,6,5,4,7,9,8,11,10], eo: [0,0,0,0,0,0,0,0,0,0,0,0] });

  const syms = [], symInvs = [];
  for (let f2 = 0; f2 < 2; f2++) for (let u4 = 0; u4 < 4; u4++) for (let lr2 = 0; lr2 < 2; lr2++) {
    const c = new Cube();
    if (lr2) c.cornerMultiply(S_LR2).edgeMultiply(S_LR2);
    for (let k = 0; k < u4; k++) c.cornerMultiply(S_U4).edgeMultiply(S_U4);
    if (f2) c.cornerMultiply(S_F2).edgeMultiply(S_F2);
    syms.push(c); symInvs.push(invCube(c));
  }

  const invSym = new Int8Array(16);
  for (let s = 0; s < 16; s++) for (let s2 = 0; s2 < 16; s2++) {
    const p = syms[s].clone().edgeMultiply(syms[s2]);
    if (p.ep.every((v, i) => v === i) && p.eo.every((v) => v === 0)) { invSym[s] = s2; break; }
  }

  const twistConj = new Int16Array(2187 * 16);
  {
    const c = new Cube();
    for (let tw = 0; tw < 2187; tw++) {
      COORD.twist.set(c, tw);
      for (let s = 0; s < 16; s++) {
        const r = symInvs[s].clone().cornerMultiply(c).cornerMultiply(syms[s]);
        if (s & 1) for (let i = 0; i < 8; i++) r.co[i] = (3 - r.co[i]) % 3;
        twistConj[tw * 16 + s] = COORD.twist.get(r);
      }
    }
  }

  const rawToClass = new Int32Array(2048 * 495).fill(-1);
  const classToRaw = new Int32Array(64430);
  const classSelfSym = new Uint16Array(64430);
  let numClasses = 0;
  {
    const c = new Cube(), cSlice = new Cube(), eoBuf = new Uint8Array(12);
    for (let sl = 0; sl < 495; sl++) {
      COORD.FRtoBR.set(cSlice, sl * 24);
      let nxt = 0; for (let i = 0; i < 12; i++) if (cSlice.ep[i] === -1) cSlice.ep[i] = nxt++;
      for (let fl = 0; fl < 2048; fl++) {
        const raw = fl * 495 + sl;
        if (rawToClass[raw] !== -1) continue;
        const cls = numClasses++; classToRaw[cls] = raw;
        let p = 0, f = fl; for (let i = 10; i >= 0; i--) { eoBuf[i] = f & 1; p ^= (f & 1); f >>= 1; } eoBuf[11] = p;
        let selfMask = 0;
        for (let s = 0; s < 16; s++) {
          const sep = syms[s].ep, seo = syms[s].eo, iep = symInvs[s].ep, ieo = symInvs[s].eo;
          for (let to = 0; to < 12; to++) { const e = cSlice.ep[sep[to]]; c.ep[to] = iep[e]; c.eo[to] = eoBuf[sep[to]] ^ seo[to] ^ ieo[e]; }
          const nRaw = COORD.flip.get(c) * 495 + ((COORD.FRtoBR.get(c) / 24) | 0);
          if (nRaw === raw) selfMask |= (1 << s);
          if (rawToClass[nRaw] === -1) rawToClass[nRaw] = (cls << 4) | invSym[s];
        }
        classSelfSym[cls] = selfMask;
      }
    }
  }

  const classMove = new Int32Array(numClasses * 18);
  for (let cls = 0; cls < numClasses; cls++) {
    const raw = classToRaw[cls], fl = (raw / 495) | 0, sl = raw % 495;
    for (let m = 0; m < 18; m++) classMove[cls * 18 + m] = rawToClass[T.flip[fl * 18 + m] * 495 + T.sliceMove[sl * 18 + m]];
  }

  const fst = new Uint8Array(numClasses * 2187).fill(10);
  fst[0] = 0;
  let front = new Int32Array([0]);
  const buf = new Int32Array(8500000);
  for (let d = 0; d < 8; d++) {
    let len = 0; const nd = d + 1;
    for (let i = 0; i < front.length; i++) {
      const idx = front[i], cls = (idx / 2187) | 0, tw = idx % 2187, clsB = cls * 18, twB = tw * 18;
      for (let m = 0; m < 18; m++) {
        const cm = classMove[clsB + m], nCls = cm >>> 4, nTw = twistConj[T.twist[twB + m] * 16 + (cm & 15)], nIdx = nCls * 2187 + nTw;
        if (fst[nIdx] === 10) {
          fst[nIdx] = nd; buf[len++] = nIdx;
          const mask = classSelfSym[nCls];
          if (mask > 1) for (let ss = 1; ss < 16; ss++) if ((mask >>> ss) & 1) {
            const sIdx = nCls * 2187 + twistConj[nTw * 16 + ss];
            if (fst[sIdx] === 10) { fst[sIdx] = nd; buf[len++] = sIdx; }
          }
        }
      }
    }
    front = buf.slice(0, len);
  }
  for (let i = 0; i < front.length; i++) {
    const idx = front[i], cls = (idx / 2187) | 0, tw = idx % 2187, clsB = cls * 18, twB = tw * 18;
    for (let m = 0; m < 18; m++) {
      const cm = classMove[clsB + m], nCls = cm >>> 4, nTw = twistConj[T.twist[twB + m] * 16 + (cm & 15)], nIdx = nCls * 2187 + nTw;
      if (fst[nIdx] === 10) {
        fst[nIdx] = 9;
        const mask = classSelfSym[nCls];
        if (mask > 1) for (let ss = 1; ss < 16; ss++) if ((mask >>> ss) & 1) {
          const sIdx = nCls * 2187 + twistConj[nTw * 16 + ss];
          if (fst[sIdx] === 10) fst[sIdx] = 9;
        }
      }
    }
  }
  return { rawToClass, twistConj, fst };
}
