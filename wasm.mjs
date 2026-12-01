// Zero-dependency WebAssembly bytecode generator & runtime for Rubik's Cube FST + M2P + Conjugated NISS.
import { BASIC, Cube } from './cube.mjs';
import { COORD, initTables, NEXT1, T } from './twophase.mjs';

const OFF_RAW_TO_CLASS = 0;
const OFF_TWIST_CONJ = 4055040;
const OFF_CLASS_MOVE = 4125024;
const OFF_CLASS_SELF = 8763984;
const OFF_FLIP = 8892844;
const OFF_TWIST = 8966572;
const OFF_SLICE = 9045304;
const OFF_FRTOBR = 9063124;
const OFF_URFTODLF = 9490804;
const OFF_URTOUL = 10216564;
const OFF_UBTODF = 10264084;
const OFF_URTODF = 10311604;
const OFF_MERGE = 11037364;
const OFF_P2_URTODF = 11263156;
const OFF_P2_URFTODLF = 12230836;
const OFF_NEXT1_LEN = 13198516;
const OFF_NEXT1 = 13198544;
const OFF_NEXT2_LEN = 13199048;
const OFF_NEXT2 = 13199076;
const OFF_IN_MOVES2 = 13199356;
const OFF_PARITY_MOVE = 13199428;
const OFF_PATH = 13199572;
const OFF_OUT_MOVES = 13199700;
const OFF_OUT_Q = 13199828;
const OFF_BASIC = 13199892;
const OFF_VC = 13200612;
const OFF_TMPC = 13200652;
const OFF_QSTACK = 13200692;
const OFF_QPATH = 13201092;
const OFF_Q_NONG1 = 13201156;
const OFF_CNK = 13201188;
const OFF_OUR = 13201524;
const OFF_FST = 13201552;
const OFF_FRONT = 154109964; // 3,000,000 * 4
const OFF_NEXT = 166109964;  // 3,000,000 * 4
const MEM_PAGES = 2750;      // 180.2 MB

const I32 = 0x7f;
const VOID = 0x40;

function uleb(n) {
  const out = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n !== 0) b |= 0x80;
    out.push(b);
  } while (n !== 0);
  return out;
}

function sleb(n) {
  const out = [];
  let more = true;
  while (more) {
    let b = n & 0x7f;
    n >>= 7;
    if ((n === 0 && (b & 0x40) === 0) || (n === -1 && (b & 0x40) !== 0)) more = false;
    else b |= 0x80;
    out.push(b);
  }
  return out;
}

function sec(id, body) {
  return [id, ...uleb(body.length), ...body];
}

function str(s) {
  const bytes = [...Buffer.from(s, 'utf8')];
  return [...uleb(bytes.length), ...bytes];
}

// Opcodes
const OP = {
  UNREACHABLE: 0x00, BLOCK: 0x02, LOOP: 0x03, IF: 0x04, ELSE: 0x05, END: 0x0b,
  BR: 0x0c, BR_IF: 0x0d, RETURN: 0x0f, CALL: 0x10, DROP: 0x1a, SELECT: 0x1b,
  LGET: 0x20, LSET: 0x21, LTEE: 0x22, GGET: 0x23, GSET: 0x24,
  LOAD: 0x28, LOAD8U: 0x2d, LOAD16U: 0x2f, LOAD16S: 0x2e,
  STORE: 0x36, STORE8: 0x3a, STORE16: 0x3b,
  CONST: 0x41, EQZ: 0x45, EQ: 0x46, NE: 0x47, LTS: 0x48, LTU: 0x49, GTS: 0x4a, GTU: 0x4b, LES: 0x4c, GES: 0x4e,
  ADD: 0x6a, SUB: 0x6b, MUL: 0x6c, DIVS: 0x6d, DIVU: 0x6e, REMU: 0x70, AND: 0x71, OR: 0x72, XOR: 0x73, SHL: 0x74, SHRU: 0x76,
};

function asm() {
  const c = [];
  const e = {
    emit(...args) { for (const a of args) c.push(a); return e; },
    c(v) { c.push(OP.CONST, ...sleb(v)); return e; },
    lg(i) { c.push(OP.LGET, ...uleb(i)); return e; },
    ls(i) { c.push(OP.LSET, ...uleb(i)); return e; },
    lt(i) { c.push(OP.LTEE, ...uleb(i)); return e; },
    gg(i) { c.push(OP.GGET, ...uleb(i)); return e; },
    gs(i) { c.push(OP.GSET, ...uleb(i)); return e; },
    ld(off = 0) { c.push(OP.LOAD, 2, ...uleb(off)); return e; },
    ld8u(off = 0) { c.push(OP.LOAD8U, 0, ...uleb(off)); return e; },
    ld16u(off = 0) { c.push(OP.LOAD16U, 1, ...uleb(off)); return e; },
    ld16s(off = 0) { c.push(OP.LOAD16S, 1, ...uleb(off)); return e; },
    st(off = 0) { c.push(OP.STORE, 2, ...uleb(off)); return e; },
    st8(off = 0) { c.push(OP.STORE8, 0, ...uleb(off)); return e; },
    st16(off = 0) { c.push(OP.STORE16, 1, ...uleb(off)); return e; },
    block(t = VOID) { c.push(OP.BLOCK, t); return e; },
    loop(t = VOID) { c.push(OP.LOOP, t); return e; },
    if_(t = VOID) { c.push(OP.IF, t); return e; },
    else_() { c.push(OP.ELSE); return e; },
    end() { c.push(OP.END); return e; },
    br(d) { c.push(OP.BR, ...uleb(d)); return e; },
    brIf(d) { c.push(OP.BR_IF, ...uleb(d)); return e; },
    ret() { c.push(OP.RETURN); return e; },
    call(f) { c.push(OP.CALL, ...uleb(f)); return e; },
    drop() { c.push(OP.DROP); return e; },
    eqz() { c.push(OP.EQZ); return e; },
    eq() { c.push(OP.EQ); return e; },
    ne() { c.push(OP.NE); return e; },
    lts() { c.push(OP.LTS); return e; },
    ltu() { c.push(OP.LTU); return e; },
    gts() { c.push(OP.GTS); return e; },
    gtu() { c.push(OP.GTU); return e; },
    les() { c.push(OP.LES); return e; },
    ges() { c.push(OP.GES); return e; },
    add() { c.push(OP.ADD); return e; },
    sub() { c.push(OP.SUB); return e; },
    mul() { c.push(OP.MUL); return e; },
    divs() { c.push(OP.DIVS); return e; },
    divu() { c.push(OP.DIVU); return e; },
    remu() { c.push(OP.REMU); return e; },
    and() { c.push(OP.AND); return e; },
    or() { c.push(OP.OR); return e; },
    xor() { c.push(OP.XOR); return e; },
    shl() { c.push(OP.SHL); return e; },
    shru() { c.push(OP.SHRU); return e; },
    bytes() { return c; },
  };
  return e;
}

function buildWasmBytes() {
  // Globals:
  // 0: g_spent, 1: g_nodeCap, 2: g_p2Spent, 3: g_p2Cap, 4: g_stop, 5: g_stopP2, 6: g_bestLen, 7: g_stopOnFirst
  const numGlobals = 8;

  // Function indices:
  // 0: buildFST8() -> i32
  // 1: p2(d, togo, ut, ud, fr, pa, la) -> i32
  // 2: sp2(d1, maxLen, ud0, fr0, p0, ul0, df0) -> i32
  // 3: p1(d, togo, fl, tw, sl, la, maxLen, ud0, fr0, p0, ul0, df0) -> i32
  // 4: solveM2P(fl0, tw0, sl0, ud0, fr0, p0, ul0, df0, maxLen, nodeCap, p2Cap) -> i32
  // 5: solveBounded(fl0, tw0, sl0, ud0, fr0, p0, ul0, df0, maxLen, maxD1) -> i32
  // 6: permIdx(isCorner, start, end, fromEnd, cubePtr) -> i32
  // 7: searchNISS(k, maxLen, maxD1) -> i32
  // 8: recQ(d, k, last, maxLen, maxD1) -> i32

  const types = [
    [[], [I32]], // 0: buildFST8
    [[I32, I32, I32, I32, I32, I32, I32], [I32]], // 1: p2
    [[I32, I32, I32, I32, I32, I32, I32], [I32]], // 2: sp2
    [[I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32], [I32]], // 3: p1
    [[I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32], [I32]], // 4: solveM2P
    [[I32, I32, I32, I32, I32, I32, I32, I32, I32, I32], [I32]], // 5: solveBounded
    [[I32, I32, I32, I32, I32], [I32]], // 6: permIdx
    [[I32, I32, I32], [I32]], // 7: searchNISS
    [[I32, I32, I32, I32, I32], [I32]], // 8: recQ
  ];

  // Func 0: buildFST8() -> i32 (returns total visited)
  // locals: 0:d, 1:nd, 2:frontLen, 3:nextLen, 4:frontPtr, 5:nextPtr, 6:i, 7:idx, 8:cls, 9:tw, 10:m, 11:cm, 12:nCls, 13:nTw, 14:nIdx, 15:mask, 16:ss, 17:sIdx, 18:tmp
  const f0 = asm();
  // fill fst with 9: 64430 * 2187 = 140908410 bytes
  f0.c(0).ls(6);
  f0.loop().c(OFF_FST).lg(6).add().c(0x09090909).st()
    .lg(6).c(4).add().lt(6).c(140908412).ltu().brIf(0).end();
  f0.c(OFF_FST).c(0).st8();
  f0.c(OFF_FRONT).c(0).st();
  f0.c(1).ls(2); // frontLen = 1
  f0.c(OFF_FRONT).ls(4);
  f0.c(OFF_NEXT).ls(5);
  f0.c(0).ls(0); // d = 0
  f0.loop() // outer d=0..7
    .lg(0).c(1).add().ls(1) // nd = d + 1
    .c(0).ls(3) // nextLen = 0
    .c(0).ls(6) // i = 0
    .block().loop() // i < frontLen
      .lg(6).lg(2).ges().brIf(1)
      .lg(4).lg(6).c(2).shl().add().ld().ls(7) // idx
      .lg(7).c(2187).divu().ls(8) // cls
      .lg(7).c(2187).remu().ls(9) // tw
      .c(0).ls(10) // m = 0
      .loop() // m = 0..17
        // cm = classMove[(cls * 18 + m) * 4]
        .c(OFF_CLASS_MOVE).lg(8).c(18).mul().lg(10).add().c(2).shl().add().ld().ls(11)
        .lg(11).c(4).shru().ls(12) // nCls
        // nTw = twistConj[(T.twist[tw*18+m] * 16 + (cm & 15)) * 2]
        .c(OFF_TWIST_CONJ)
          .c(OFF_TWIST).lg(9).c(18).mul().lg(10).add().c(1).shl().add().ld16u()
          .c(16).mul().lg(11).c(15).and().add().c(1).shl()
        .add().ld16u().ls(13)
        .lg(12).c(2187).mul().lg(13).add().ls(14) // nIdx
        .c(OFF_FST).lg(14).add().ld8u().c(9).eq().if_()
          .c(OFF_FST).lg(14).add().lg(1).st8()
          .lg(0).c(7).lts().if_()
            .lg(5).lg(3).c(2).shl().add().lg(14).st()
            .lg(3).c(1).add().ls(3)
          .end()
          .c(OFF_CLASS_SELF).lg(12).c(1).shl().add().ld16u().lt(15).c(1).gtu().if_()
            .c(1).ls(16) // ss = 1
            .loop()
              .lg(15).lg(16).shru().c(1).and().if_()
                .lg(12).c(2187).mul()
                  .c(OFF_TWIST_CONJ).lg(13).c(16).mul().lg(16).add().c(1).shl().add().ld16u()
                .add().ls(17)
                .c(OFF_FST).lg(17).add().ld8u().c(9).eq().if_()
                  .c(OFF_FST).lg(17).add().lg(1).st8()
                  .lg(0).c(7).lts().if_()
                    .lg(5).lg(3).c(2).shl().add().lg(17).st()
                    .lg(3).c(1).add().ls(3)
                  .end()
                .end()
              .end()
              .lg(16).c(1).add().lt(16).c(16).lts().brIf(0)
            .end()
          .end()
        .end()
        .lg(10).c(1).add().lt(10).c(18).lts().brIf(0)
      .end()
      .lg(6).c(1).add().ls(6)
      .br(0)
    .end().end()
    // swap frontPtr and nextPtr, frontLen = nextLen
    .lg(4).ls(18).lg(5).ls(4).lg(18).ls(5)
    .lg(3).ls(2)
    .lg(0).c(1).add().lt(0).c(8).lts().brIf(0)
  .end()
  .lg(2).ret();

  // Func 1: p2(0:d, 1:togo, 2:ut, 3:ud, 4:fr, 5:pa, 6:la) -> i32
  // locals: 7:d2, 8:d2b, 9:cnt, 10:k, 11:m, 12:base
  const f1 = asm();
  f1.gg(3).c(0).gts().if_() // if g_p2Cap > 0
    .gg(2).c(1).add().gs(2)
    .gg(2).gg(3).gts().if_().c(1).gs(5).c(0).ret().end()
  .end()
  .gg(1).c(0).gts().if_() // if g_nodeCap > 0
    .gg(0).c(1).add().gs(0)
    .gg(0).gg(1).gts().if_().c(1).gs(4).c(0).ret().end()
  .end();
  // d2 = max(p2_urtodf[(24*ut+fr)*2+pa], p2_urftodlf[(24*ud+fr)*2+pa])
  f1.c(OFF_P2_URTODF).c(24).lg(2).mul().lg(4).add().c(1).shl().lg(5).add().add().ld8u().ls(7)
    .c(OFF_P2_URFTODLF).c(24).lg(3).mul().lg(4).add().c(1).shl().lg(5).add().add().ld8u().ls(8)
    .lg(8).lg(7).gts().if_().lg(8).ls(7).end()
    .lg(1).eqz().if_().lg(7).eqz().ret().end()
    .lg(7).lg(1).gts().if_().c(0).ret().end()
    .c(OFF_NEXT2_LEN).lg(6).c(2).shl().add().ld().ls(9)
    .c(OFF_NEXT2).lg(6).c(10).mul().c(2).shl().add().ls(12)
    .c(0).ls(10)
    .block().loop()
      .lg(10).lg(9).ges().brIf(1)
      .lg(12).lg(10).c(2).shl().add().ld().ls(11) // m
      .c(OFF_PATH).lg(0).c(2).shl().add().lg(11).st()
      .lg(0).c(1).add()
      .lg(1).c(1).sub()
      .c(OFF_URTODF).lg(2).c(18).mul().lg(11).add().c(1).shl().add().ld16u()
      .c(OFF_URFTODLF).lg(3).c(18).mul().lg(11).add().c(1).shl().add().ld16u()
      .c(OFF_FRTOBR).lg(4).c(18).mul().lg(11).add().c(1).shl().add().ld16u()
      .c(OFF_PARITY_MOVE).lg(5).c(18).mul().lg(11).add().c(2).shl().add().ld()
      .lg(11).c(3).divu()
      .call(1).if_().c(1).ret().end()
      .gg(4).gg(5).or().if_().c(0).ret().end()
      .lg(10).c(1).add().ls(10)
      .br(0)
    .end().end()
    .c(0).ret();

  // Func 2: sp2(0:d1, 1:maxLen, 2:ud0, 3:fr0, 4:p0, 5:ul0, 6:df0) -> i32
  // locals: 7:maxD2, 8:ud, 9:fr, 10:pa, 11:i, 12:m, 13:d2a, 14:ul, 15:df, 16:ut, 17:d2m, 18:la, 19:d2
  const f2 = asm();
  f2.lg(1).lg(0).sub().lt(7).c(0).lts().if_().c(0).ret().end()
    .lg(2).ls(8).lg(3).ls(9).lg(4).ls(10)
    .c(0).ls(11)
    .block().loop()
      .lg(11).lg(0).ges().brIf(1)
      .c(OFF_PATH).lg(11).c(2).shl().add().ld().ls(12)
      .c(OFF_URFTODLF).lg(8).c(18).mul().lg(12).add().c(1).shl().add().ld16u().ls(8)
      .c(OFF_FRTOBR).lg(9).c(18).mul().lg(12).add().c(1).shl().add().ld16u().ls(9)
      .c(OFF_PARITY_MOVE).lg(10).c(18).mul().lg(12).add().c(2).shl().add().ld().ls(10)
      .lg(11).c(1).add().ls(11)
      .br(0)
    .end().end()
    .c(OFF_P2_URFTODLF).c(24).lg(8).mul().lg(9).add().c(1).shl().lg(10).add().add().ld8u().lt(13).lg(7).gts().if_().c(0).ret().end()
    .lg(5).ls(14).lg(6).ls(15)
    .c(0).ls(11)
    .block().loop()
      .lg(11).lg(0).ges().brIf(1)
      .c(OFF_PATH).lg(11).c(2).shl().add().ld().ls(12)
      .c(OFF_URTOUL).lg(14).c(18).mul().lg(12).add().c(1).shl().add().ld16u().ls(14)
      .c(OFF_UBTODF).lg(15).c(18).mul().lg(12).add().c(1).shl().add().ld16u().ls(15)
      .lg(11).c(1).add().ls(11)
      .br(0)
    .end().end()
    .c(OFF_MERGE).lg(14).c(336).mul().lg(15).add().c(1).shl().add().ld16s().ls(16)
    .c(OFF_P2_URTODF).c(24).lg(16).mul().lg(9).add().c(1).shl().lg(10).add().add().ld8u().ls(17)
    .lg(13).lg(17).gts().if_().lg(13).ls(17).end()
    .lg(17).lg(7).gts().if_().c(0).ret().end()
    .lg(0).eqz().if_().c(6).ls(18).else_().c(OFF_PATH).lg(0).c(1).sub().c(2).shl().add().ld().c(3).divu().ls(18).end()
    .lg(17).ls(19)
    .block().loop()
      .lg(19).lg(7).gts().brIf(1)
      .c(0).gs(2).c(0).gs(5) // p2Spent=0, stopP2=0
      .lg(0).lg(19).lg(16).lg(8).lg(9).lg(10).lg(18).call(1).if_()
        .lg(0).lg(19).add().gs(6) // g_bestLen = d1 + d2
        .c(0).ls(11)
        .block().loop()
          .lg(11).gg(6).ges().brIf(1)
          .c(OFF_OUT_MOVES).lg(11).c(2).shl().add()
          .c(OFF_PATH).lg(11).c(2).shl().add().ld().st()
          .lg(11).c(1).add().ls(11)
          .br(0)
        .end().end()
        .c(1).ret()
      .end()
      .gg(4).gg(5).or().if_().c(0).ret().end()
      .lg(19).c(1).add().ls(19)
      .br(0)
    .end().end()
    .c(0).ret();

  // Func 3: p1(0:d, 1:togo, 2:fl, 3:tw, 4:sl, 5:la, 6:maxLen, 7:ud0, 8:fr0, 9:p0, 10:ul0, 11:df0) -> i32
  // locals: 12:e, 13:d1, 14:cnt, 15:base, 16:k, 17:m
  const f3 = asm();
  f3.gg(1).c(0).gts().if_()
    .gg(0).c(1).add().gs(0)
    .gg(0).gg(1).gts().if_().c(1).gs(4).c(0).ret().end()
  .end();
  // e = rawToClass[fl*495 + sl]
  f3.c(OFF_RAW_TO_CLASS).lg(2).c(495).mul().lg(4).add().c(2).shl().add().ld().ls(12)
    .c(OFF_FST)
      .lg(12).c(4).shru().c(2187).mul()
      .c(OFF_TWIST_CONJ).lg(3).c(16).mul().lg(12).c(15).and().add().c(1).shl().add().ld16u()
    .add().add().ld8u().ls(13)
    .lg(1).eqz().if_()
      .lg(13).eqz().if_()
        .lg(0).eqz().if_(I32).c(1).else_().c(OFF_IN_MOVES2).c(OFF_PATH).lg(0).c(1).sub().c(2).shl().add().ld().c(2).shl().add().ld().eqz().end()
        .if_()
          .lg(0)
          .gg(7).if_(I32).lg(6).else_().gg(6).c(1).sub().end()
          .lg(7).lg(8).lg(9).lg(10).lg(11).call(2).if_()
            .gg(7).if_().c(1).ret().end()
          .end()
        .end()
      .end()
      .c(0).ret()
    .end()
    .lg(13).lg(1).gts().if_().c(0).ret().end()
    .c(OFF_NEXT1_LEN).lg(5).c(2).shl().add().ld().ls(14)
    .c(OFF_NEXT1).lg(5).c(18).mul().c(2).shl().add().ls(15)
    .c(0).ls(16)
    .block().loop()
      .lg(16).lg(14).ges().brIf(1)
      .lg(15).lg(16).c(2).shl().add().ld().ls(17)
      .c(OFF_PATH).lg(0).c(2).shl().add().lg(17).st()
      .lg(0).c(1).add()
      .lg(1).c(1).sub()
      .c(OFF_FLIP).lg(2).c(18).mul().lg(17).add().c(1).shl().add().ld16u()
      .c(OFF_TWIST).lg(3).c(18).mul().lg(17).add().c(1).shl().add().ld16u()
      .c(OFF_SLICE).lg(4).c(18).mul().lg(17).add().c(1).shl().add().ld16u()
      .lg(17).c(3).divu()
      .lg(6).lg(7).lg(8).lg(9).lg(10).lg(11).call(3).if_()
        .gg(7).if_().c(1).ret().end()
      .end()
      .gg(4).if_().c(0).ret().end()
      .lg(16).c(1).add().ls(16)
      .br(0)
    .end().end()
    .c(0).ret();

  // Func 4: solveM2P(0:fl0, 1:tw0, 2:sl0, 3:ud0, 4:fr0, 5:p0, 6:ul0, 7:df0, 8:maxLen, 9:nodeCap, 10:p2Cap) -> i32
  // locals: 11:d1, 12:found
  const f4 = asm();
  f4.c(0).gs(0).lg(9).gs(1).lg(10).gs(3).c(0).gs(4).lg(8).c(1).add().gs(6).c(0).gs(7)
    .c(0).ls(11)
    .block().loop()
      .lg(11).gg(6).ges().gg(4).or().brIf(1)
      .c(0).lg(11).lg(0).lg(1).lg(2).c(6).lg(8).lg(3).lg(4).lg(5).lg(6).lg(7).call(3).drop()
      .lg(11).c(1).add().ls(11)
      .br(0)
    .end().end()
    .gg(6).lg(8).les().if_().gg(6).ret().end()
    .c(-1).ret();

  // Func 5: solveBounded(0:fl0, 1:tw0, 2:sl0, 3:ud0, 4:fr0, 5:p0, 6:ul0, 7:df0, 8:maxLen, 9:maxD1) -> i32
  // locals: 10:e0, 11:h0, 12:d1
  const f5 = asm();
  f5.c(OFF_RAW_TO_CLASS).lg(0).c(495).mul().lg(2).add().c(2).shl().add().ld().ls(10)
    .c(OFF_FST)
      .lg(10).c(4).shru().c(2187).mul()
      .c(OFF_TWIST_CONJ).lg(1).c(16).mul().lg(10).c(15).and().add().c(1).shl().add().ld16u()
    .add().add().ld8u().ls(11)
    .lg(11).lg(9).gts().if_().c(-1).ret().end()
    .c(0).gs(0).c(0).gs(1).c(0).gs(3).c(0).gs(4).c(1).gs(7)
    .lg(11).ls(12)
    .block().loop()
      .lg(12).lg(9).gts().brIf(1)
      .c(0).lg(12).lg(0).lg(1).lg(2).c(6).lg(8).lg(3).lg(4).lg(5).lg(6).lg(7).call(3).if_()
        .gg(6).ret()
      .end()
      .lg(12).c(1).add().ls(12)
      .br(0)
    .end().end()
    .c(-1).ret();

  // Func 6: permIdx(0:isCorner, 1:start, 2:end, 3:fromEnd, 4:cubePtr) -> i32
  // Matches twophase.mjs permutationIndex.get(cube) exactly!
  // locals: 5:maxOur, 6:maxB, 7:maxAll, 8:permPtr, 9:a, 10:b, 11:x, 12:j, 13:v, 14:k, 15:t, 16:i
  const f6 = asm();
  f6.lg(2).lg(1).sub().ls(5) // maxOur
    .c(1).ls(6) // maxB = factorial(maxOur + 1)
    .c(2).ls(16)
    .block().loop()
      .lg(16).lg(5).c(1).add().gts().brIf(1)
      .lg(6).lg(16).mul().ls(6)
      .lg(16).c(1).add().ls(16)
      .br(0)
    .end().end()
    .lg(0).if_().c(7).ls(7).lg(4).ls(8).else_().c(11).ls(7).lg(4).c(16).add().ls(8).end() // permPtr
    .c(0).ls(9).c(0).ls(10).c(0).ls(11)
    .lg(3).if_()
      .lg(7).ls(12)
      .block().loop()
        .lg(12).c(0).lts().brIf(1)
        .lg(8).lg(12).add().ld8u().ls(13)
        .lg(1).lg(13).les().lg(13).lg(2).les().and().if_()
          // a += CNK[(maxAll - j)*7 + (x + 1)]
          .lg(9).c(OFF_CNK).lg(7).lg(12).sub().c(7).mul().lg(11).c(1).add().add().c(2).shl().add().ld().add().ls(9)
          .c(OFF_OUR).lg(5).lg(11).sub().c(2).shl().add().lg(13).st()
          .lg(11).c(1).add().ls(11)
        .end()
        .lg(12).c(1).sub().ls(12)
        .br(0)
      .end().end()
    .else_()
      .c(0).ls(12)
      .block().loop()
        .lg(12).lg(7).gts().brIf(1)
        .lg(8).lg(12).add().ld8u().ls(13)
        .lg(1).lg(13).les().lg(13).lg(2).les().and().if_()
          .lg(9).c(OFF_CNK).lg(12).c(7).mul().lg(11).c(1).add().add().c(2).shl().add().ld().add().ls(9)
          .c(OFF_OUR).lg(11).c(2).shl().add().lg(13).st()
          .lg(11).c(1).add().ls(11)
        .end()
        .lg(12).c(1).add().ls(12)
        .br(0)
      .end().end()
    .end()
    .lg(5).ls(12)
    .block().loop()
      .lg(12).c(0).lts().brIf(1)
      .c(0).ls(14)
      .block().loop()
        .c(OFF_OUR).lg(12).c(2).shl().add().ld().lg(1).lg(12).add().eq().brIf(1)
        // rotateLeft(OUR, 0, j)
        .c(OFF_OUR).ld().ls(15)
        .c(0).ls(16)
        .block().loop()
          .lg(16).lg(12).ges().brIf(1)
          .c(OFF_OUR).lg(16).c(2).shl().add()
          .c(OFF_OUR).lg(16).c(1).add().c(2).shl().add().ld().st()
          .lg(16).c(1).add().ls(16)
          .br(0)
        .end().end()
        .c(OFF_OUR).lg(12).c(2).shl().add().lg(15).st()
        .lg(14).c(1).add().ls(14)
        .br(0)
      .end().end()
      .lg(12).c(1).add().lg(10).mul().lg(14).add().ls(10)
      .lg(12).c(1).sub().ls(12)
      .br(0)
    .end().end()
    .lg(9).lg(6).mul().lg(10).add().ret();

  // Func 7: searchNISS(0:k, 1:maxLen, 2:maxD1) -> i32
  // Initializes QSTACK[0] = identity, calls recQ(0, k, 6, maxLen, maxD1)
  // locals: 3:i
  const f7 = asm();
  f7.c(0).ls(3);
  f7.block().loop()
    .lg(3).c(8).ges().brIf(1)
    .c(OFF_QSTACK).lg(3).add().lg(3).st8()
    .c(OFF_QSTACK + 8).lg(3).add().c(0).st8()
    .lg(3).c(1).add().ls(3)
    .br(0)
  .end().end()
  .c(0).ls(3)
  .block().loop()
    .lg(3).c(12).ges().brIf(1)
    .c(OFF_QSTACK + 16).lg(3).add().lg(3).st8()
    .c(OFF_QSTACK + 28).lg(3).add().c(0).st8()
    .lg(3).c(1).add().ls(3)
    .br(0)
  .end().end()
  .c(0).lg(0).c(6).lg(1).lg(2).call(8).ret();

  // Func 8: recQ(0:d, 1:k, 2:last, 3:maxLen, 4:maxD1) -> i32
  // locals: 5:curPtr, 6:nxtPtr, 7:i, 8:f, 9:fl0, 10:tw0, 11:sl0, 12:x, 13:e0, 14:h0, 15:cnt, 16:base, 17:m, 18:mPtr, 19:p0, 20:j, 21:res
  const f8 = asm();
  f8.c(OFF_QSTACK).lg(0).c(40).mul().add().ls(5); // curPtr
  f8.lg(0).lg(1).eq().if_()
    // tmpC = curPtr * VC
    .c(0).ls(7)
    .block().loop()
      .lg(7).c(8).ges().brIf(1)
      .c(OFF_VC).lg(7).add().ld8u().ls(8) // f = vc.cp[i]
      .c(OFF_TMPC).lg(7).add().lg(5).lg(8).add().ld8u().st8()
      .c(OFF_TMPC + 8).lg(7).add()
        .lg(5).c(8).add().lg(8).add().ld8u()
        .c(OFF_VC + 8).lg(7).add().ld8u().add().c(3).remu()
      .st8()
      .lg(7).c(1).add().ls(7)
      .br(0)
    .end().end()
    .c(0).ls(7)
    .block().loop()
      .lg(7).c(12).ges().brIf(1)
      .c(OFF_VC + 16).lg(7).add().ld8u().ls(8) // f = vc.ep[i]
      .c(OFF_TMPC + 16).lg(7).add().lg(5).c(16).add().lg(8).add().ld8u().st8()
      .c(OFF_TMPC + 28).lg(7).add()
        .lg(5).c(28).add().lg(8).add().ld8u()
        .c(OFF_VC + 28).lg(7).add().ld8u().xor()
      .st8()
      .lg(7).c(1).add().ls(7)
      .br(0)
    .end().end()
    // fl0
    .c(0).ls(9).c(0).ls(7)
    .block().loop()
      .lg(7).c(11).ges().brIf(1)
      .lg(9).c(1).shl().c(OFF_TMPC + 28).lg(7).add().ld8u().or().ls(9)
      .lg(7).c(1).add().ls(7).br(0)
    .end().end()
    // tw0
    .c(0).ls(10).c(0).ls(7)
    .block().loop()
      .lg(7).c(7).ges().brIf(1)
      .lg(10).c(3).mul().c(OFF_TMPC + 8).lg(7).add().ld8u().add().ls(10)
      .lg(7).c(1).add().ls(7).br(0)
    .end().end()
    // sl0 (fast slice without perm)
    .c(0).ls(11).c(0).ls(12).c(11).ls(7)
    .block().loop()
      .lg(7).c(0).lts().brIf(1)
      .c(OFF_TMPC + 16).lg(7).add().ld8u().c(8).ges().if_()
        .lg(11).c(OFF_CNK).c(11).lg(7).sub().c(7).mul().lg(12).c(1).add().add().c(2).shl().add().ld().add().ls(11)
        .lg(12).c(1).add().ls(12)
      .end()
      .lg(7).c(1).sub().ls(7).br(0)
    .end().end()
    // check h0 <= maxD1
    .c(OFF_RAW_TO_CLASS).lg(9).c(495).mul().lg(11).add().c(2).shl().add().ld().ls(13)
    .c(OFF_FST)
      .lg(13).c(4).shru().c(2187).mul()
      .c(OFF_TWIST_CONJ).lg(10).c(16).mul().lg(13).c(15).and().add().c(1).shl().add().ld16u()
    .add().add().ld8u().ls(14)
    .lg(14).lg(4).gts().if_().c(-1).ret().end()
    // parity p0
    .c(0).ls(19).c(0).ls(7)
    .block().loop()
      .lg(7).c(8).ges().brIf(1)
      .lg(7).c(1).add().ls(20)
      .block().loop()
        .lg(20).c(8).ges().brIf(1)
        .c(OFF_TMPC).lg(20).add().ld8u().c(OFF_TMPC).lg(7).add().ld8u().ltu().if_().lg(19).c(1).xor().ls(19).end()
        .lg(20).c(1).add().ls(20).br(0)
      .end().end()
      .lg(7).c(1).add().ls(7).br(0)
    .end().end()
    // call solveBounded
    .lg(9).lg(10).lg(11)
    .c(1).c(0).c(5).c(0).c(OFF_TMPC).call(6) // ud0 = permIdx(1,0,5,0,TMPC)
    .c(0).c(8).c(11).c(1).c(OFF_TMPC).call(6) // fr0 = permIdx(0,8,11,1,TMPC)
    .lg(19)
    .c(0).c(0).c(2).c(0).c(OFF_TMPC).call(6) // ul0 = permIdx(0,0,2,0,TMPC)
    .c(0).c(3).c(5).c(0).c(OFF_TMPC).call(6) // df0 = permIdx(0,3,5,0,TMPC)
    .lg(3).lg(4)
    .call(5).lt(21).c(0).ges().if_()
      // copy QPATH[0..k] to OUT_Q[0..k]
      .c(0).ls(7)
      .block().loop()
        .lg(7).lg(1).ges().brIf(1)
        .c(OFF_OUT_Q).lg(7).c(2).shl().add()
        .c(OFF_QPATH).lg(7).c(2).shl().add().ld().st()
        .lg(7).c(1).add().ls(7).br(0)
      .end().end()
      .lg(21).ret()
    .end()
    .c(-1).ret()
  .end();

  // Recurse over Q moves
  f8.lg(5).c(40).add().ls(6) // nxtPtr
    .lg(0).eqz().if_()
      .c(8).ls(15).c(OFF_Q_NONG1).ls(16)
    .else_()
      .c(OFF_NEXT1_LEN).lg(2).c(2).shl().add().ld().ls(15)
      .c(OFF_NEXT1).lg(2).c(18).mul().c(2).shl().add().ls(16)
    .end()
    .c(0).ls(7)
    .block().loop()
      .lg(7).lg(15).ges().brIf(1)
      .lg(16).lg(7).c(2).shl().add().ld().ls(17) // m
      .c(OFF_QPATH).lg(0).c(2).shl().add().lg(17).st()
      .c(OFF_BASIC).lg(17).c(40).mul().add().ls(18) // mPtr
      // nxtPtr = curPtr * BASIC[m]
      .c(0).ls(20)
      .block().loop()
        .lg(20).c(8).ges().brIf(1)
        .lg(18).lg(20).add().ld8u().ls(8)
        .lg(6).lg(20).add().lg(5).lg(8).add().ld8u().st8()
        .lg(6).c(8).add().lg(20).add()
          .lg(5).c(8).add().lg(8).add().ld8u()
          .lg(18).c(8).add().lg(20).add().ld8u().add().c(3).remu()
        .st8()
        .lg(20).c(1).add().ls(20).br(0)
      .end().end()
      .c(0).ls(20)
      .block().loop()
        .lg(20).c(12).ges().brIf(1)
        .lg(18).c(16).add().lg(20).add().ld8u().ls(8)
        .lg(6).c(16).add().lg(20).add().lg(5).c(16).add().lg(8).add().ld8u().st8()
        .lg(6).c(28).add().lg(20).add()
          .lg(5).c(28).add().lg(8).add().ld8u()
          .lg(18).c(28).add().lg(20).add().ld8u().xor()
        .st8()
        .lg(20).c(1).add().ls(20).br(0)
      .end().end()
      .lg(0).c(1).add().lg(1).lg(17).c(3).divu().lg(3).lg(4).call(8).lt(21).c(0).ges().if_()
        .lg(21).ret()
      .end()
      .lg(7).c(1).add().ls(7).br(0)
    .end().end()
    .c(-1).ret();

  const funcs = [
    { ti: 0, locals: [[19, I32]], body: f0.bytes() },
    { ti: 1, locals: [[6, I32]], body: f1.bytes() },
    { ti: 2, locals: [[13, I32]], body: f2.bytes() },
    { ti: 3, locals: [[6, I32]], body: f3.bytes() },
    { ti: 4, locals: [[2, I32]], body: f4.bytes() },
    { ti: 5, locals: [[3, I32]], body: f5.bytes() },
    { ti: 6, locals: [[12, I32]], body: f6.bytes() },
    { ti: 7, locals: [[1, I32]], body: f7.bytes() },
    { ti: 8, locals: [[17, I32]], body: f8.bytes() },
  ];

  // Build WASM binary
  const typeBody = [...uleb(types.length)];
  for (const [ps, rs] of types) {
    typeBody.push(0x60, ...uleb(ps.length), ...ps, ...uleb(rs.length), ...rs);
  }
  const funcBody = [...uleb(funcs.length), ...funcs.map((f) => f.ti)];
  const memBody = [1, 0x00, ...uleb(MEM_PAGES)];
  const globalBody = [...uleb(numGlobals)];
  for (let i = 0; i < numGlobals; i++) globalBody.push(I32, 0x01, OP.CONST, 0, OP.END);

  const exports = [
    ['mem', 0x02, 0],
    ['buildFST8', 0x00, 0],
    ['solveM2P', 0x00, 4],
    ['solveBounded', 0x00, 5],
    ['searchNISS', 0x00, 7],
  ];
  const exportBody = [...uleb(exports.length)];
  for (const [name, kind, idx] of exports) exportBody.push(...str(name), kind, ...uleb(idx));

  const codeBody = [...uleb(funcs.length)];
  for (const f of funcs) {
    const lb = [...uleb(f.locals.length)];
    for (const [cnt, t] of f.locals) lb.push(...uleb(cnt), t);
    const full = [...lb, ...f.body, OP.END];
    codeBody.push(...uleb(full.length), ...full);
  }

  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...sec(1, typeBody),
    ...sec(3, funcBody),
    ...sec(5, memBody),
    ...sec(6, globalBody),
    ...sec(7, exportBody),
    ...sec(10, codeBody),
  ]);
}

function invCube(c) {
  const r = new Cube();
  for (let i = 0; i < 8; i++) { r.cp[c.cp[i]] = i; r.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { r.ep[c.ep[i]] = i; r.eo[c.ep[i]] = c.eo[i]; }
  return r;
}

export function initWasmSolver() {
  initTables();
  const bytes = buildWasmBytes();
  const mod = new WebAssembly.Module(bytes);
  const inst = new WebAssembly.Instance(mod);
  const { mem, buildFST8, solveM2P, solveBounded, searchNISS } = inst.exports;
  const buf = mem.buffer;
  const i32 = new Int32Array(buf);
  const u16 = new Uint16Array(buf);
  const i16 = new Int16Array(buf);
  const u8 = new Uint8Array(buf);

  // Populate symmetry & move tables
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
  {
    const c = new Cube();
    for (let tw = 0; tw < 2187; tw++) {
      COORD.twist.set(c, tw);
      for (let s = 0; s < 16; s++) {
        const r = symInvs[s].clone().cornerMultiply(c).cornerMultiply(syms[s]);
        if (s & 1) for (let i = 0; i < 8; i++) r.co[i] = (3 - r.co[i]) % 3;
        i16[(OFF_TWIST_CONJ >> 1) + tw * 16 + s] = COORD.twist.get(r);
      }
    }
  }
  const rawToClass = new Int32Array(buf, OFF_RAW_TO_CLASS, 2048 * 495);
  rawToClass.fill(-1);
  const classToRaw = new Int32Array(64430);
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
        u16[(OFF_CLASS_SELF >> 1) + cls] = selfMask;
      }
    }
  }
  for (let cls = 0; cls < numClasses; cls++) {
    const raw = classToRaw[cls], fl = (raw / 495) | 0, sl = raw % 495;
    for (let m = 0; m < 18; m++) i32[(OFF_CLASS_MOVE >> 2) + cls * 18 + m] = rawToClass[T.flip[fl * 18 + m] * 495 + T.sliceMove[sl * 18 + m]];
  }

  u16.set(T.flip, OFF_FLIP >> 1);
  u16.set(T.twist, OFF_TWIST >> 1);
  u16.set(T.sliceMove, OFF_SLICE >> 1);
  u16.set(T.FRtoBR, OFF_FRTOBR >> 1);
  u16.set(T.URFtoDLF, OFF_URFTODLF >> 1);
  u16.set(T.URtoUL, OFF_URTOUL >> 1);
  u16.set(T.UBtoDF, OFF_UBTODF >> 1);
  u16.set(T.URtoDF, OFF_URTODF >> 1);
  i16.set(T.merge, OFF_MERGE >> 1);
  u8.set(T.sliceURtoDFParity, OFF_P2_URTODF);
  u8.set(T.sliceURFtoDLFParity, OFF_P2_URFTODLF);

  for (let la = 0; la < 7; la++) {
    const n1 = NEXT1[la];
    i32[(OFF_NEXT1_LEN >> 2) + la] = n1.length;
    for (let j = 0; j < n1.length; j++) i32[(OFF_NEXT1 >> 2) + la * 18 + j] = n1[j];
  }
  const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
  for (let la = 0; la < 7; la++) {
    const n2 = MOVES2.filter((m) => la === 6 || (((m / 3) | 0) !== la && ((m / 3) | 0) !== la - 3));
    i32[(OFF_NEXT2_LEN >> 2) + la] = n2.length;
    for (let j = 0; j < n2.length; j++) i32[(OFF_NEXT2 >> 2) + la * 10 + j] = n2[j];
  }
  for (const m of MOVES2) i32[(OFF_IN_MOVES2 >> 2) + m] = 1;
  const PM = [[1,0,1,1,0,1,1,0,1,1,0,1,1,0,1,1,0,1],[0,1,0,0,1,0,0,1,0,0,1,0,0,1,0,0,1,0]];
  for (let p = 0; p < 2; p++) for (let m = 0; m < 18; m++) i32[(OFF_PARITY_MOVE >> 2) + p * 18 + m] = PM[p][m];

  // BASIC[0..17] (18 moves: 6 faces * 3 powers)
  for (let m = 0; m < 18; m++) {
    const c = new Cube().turn(m);
    const base = OFF_BASIC + m * 40;
    for (let i = 0; i < 8; i++) { u8[base + i] = c.cp[i]; u8[base + 8 + i] = c.co[i]; }
    for (let i = 0; i < 12; i++) { u8[base + 16 + i] = c.ep[i]; u8[base + 28 + i] = c.eo[i]; }
  }
  const Q_NONG1 = [3, 5, 6, 8, 12, 14, 15, 17];
  for (let i = 0; i < 8; i++) i32[(OFF_Q_NONG1 >> 2) + i] = Q_NONG1[i];

  // CNK 12x7
  const Cnk = (n, k) => { if (n < k) return 0; let s = 1; for (let i = n, j = 1; i !== n - k; i--, j++) s = (s * i) / j; return s; };
  for (let n = 0; n < 12; n++) for (let k = 0; k < 7; k++) i32[(OFF_CNK >> 2) + n * 7 + k] = Cnk(n, k);

  buildFST8();

  function coords(cube) {
    const fl0 = COORD.flip.get(cube), tw0 = COORD.twist.get(cube), fr0 = COORD.FRtoBR.get(cube), sl0 = (fr0 / 24) | 0;
    let p0 = 0; for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (cube.cp[j] < cube.cp[i]) p0 ^= 1;
    return [fl0, tw0, sl0, COORD.URFtoDLF.get(cube), fr0, p0, COORD.URtoUL.get(cube), COORD.UBtoDF.get(cube)];
  }

  return {
    solveM2P(cube, maxLen, nodes, maxP2) {
      const [fl0, tw0, sl0, ud0, fr0, p0, ul0, df0] = coords(cube);
      const len = solveM2P(fl0, tw0, sl0, ud0, fr0, p0, ul0, df0, maxLen, nodes, maxP2);
      if (len < 0) return null;
      return Array.from(i32.subarray(OFF_OUT_MOVES >> 2, (OFF_OUT_MOVES >> 2) + len));
    },
    solveBounded(cube, maxLen, maxD1) {
      const [fl0, tw0, sl0, ud0, fr0, p0, ul0, df0] = coords(cube);
      const len = solveBounded(fl0, tw0, sl0, ud0, fr0, p0, ul0, df0, maxLen, maxD1);
      if (len < 0) return null;
      return Array.from(i32.subarray(OFF_OUT_MOVES >> 2, (OFF_OUT_MOVES >> 2) + len));
    },
    searchNISS(vc, k, maxLen, maxD1) {
      for (let i = 0; i < 8; i++) { u8[OFF_VC + i] = vc.cp[i]; u8[OFF_VC + 8 + i] = vc.co[i]; }
      for (let i = 0; i < 12; i++) { u8[OFF_VC + 16 + i] = vc.ep[i]; u8[OFF_VC + 28 + i] = vc.eo[i]; }
      const len = searchNISS(k, maxLen, maxD1);
      if (len < 0) return null;
      const res = Array.from(i32.subarray(OFF_OUT_MOVES >> 2, (OFF_OUT_MOVES >> 2) + len));
      const q = Array.from(i32.subarray(OFF_OUT_Q >> 2, (OFF_OUT_Q >> 2) + k));
      return [...res, ...q];
    },
  };
}
