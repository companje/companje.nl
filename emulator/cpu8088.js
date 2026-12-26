// Intel 8088 CPU core in JavaScript, written for the Sanyo MBC-550/555 emulator.
// Implements the full 8086/8088 instruction set including undocumented aliases.
// No 8087: ESC opcodes are decoded and ignored.
//
// The bus is supplied by the machine: { read8(addr), write8(addr, v), in8(port), out8(port, v), intAck() }.

const CF = 0x0001, PF = 0x0004, AF = 0x0010, ZF = 0x0040, SF = 0x0080, TF = 0x0100, IF = 0x0200, DF = 0x0400, OF = 0x0800;

const PARITY = new Uint8Array(256);
for (let i = 0; i < 256; i++) { let b = i, p = 1; while (b) { p ^= b & 1; b >>= 1; } PARITY[i] = p ? PF : 0; }

// register indices
const AX = 0, CX = 1, DX = 2, BX = 3, SP = 4, BP = 5, SI = 6, DI = 7;
const ES = 0, CS = 1, SS = 2, DS = 3;

export class CPU8088 {
  constructor(bus) {
    this.bus = bus;
    this.r = new Uint16Array(8);
    this.s = new Uint16Array(4);
    this.reset();
  }

  reset() {
    this.r.fill(0); this.s.fill(0);
    this.s[CS] = 0xFFFF; this.ip = 0;
    this.flags = 0xF002;
    this.halted = false;
    this.cycles = 0;
    this.segOverride = -1;
    this.irqPending = false; // set by the PIC
    this.fetched = 0; this.wordAcc = 0;
    this.nmiPending = false;
  }

  // ---------- helpers ----------
  get8(i) { return i < 4 ? this.r[i] & 0xFF : this.r[i - 4] >> 8; }
  set8(i, v) { if (i < 4) this.r[i] = (this.r[i] & 0xFF00) | (v & 0xFF); else this.r[i - 4] = (this.r[i - 4] & 0x00FF) | ((v & 0xFF) << 8); }

  rd8(seg, off) { return this.bus.read8(((this.s[seg] << 4) + (off & 0xFFFF)) & 0xFFFFF); }
  rd16(seg, off) { this.wordAcc++; return this.rd8(seg, off) | (this.rd8(seg, (off + 1) & 0xFFFF) << 8); }
  wr8(seg, off, v) { this.bus.write8(((this.s[seg] << 4) + (off & 0xFFFF)) & 0xFFFFF, v & 0xFF); }
  wr16(seg, off, v) { this.wordAcc++; this.wr8(seg, off, v); this.wr8(seg, (off + 1) & 0xFFFF, v >> 8); }

  fetch8() { this.fetched++; const v = this.bus.read8(((this.s[CS] << 4) + this.ip) & 0xFFFFF); this.ip = (this.ip + 1) & 0xFFFF; return v; }
  fetch16() { const lo = this.fetch8(); return lo | (this.fetch8() << 8); }
  fetchS8() { const v = this.fetch8(); return v & 0x80 ? v - 256 : v; }

  push(v) { this.r[SP] = (this.r[SP] - 2) & 0xFFFF; this.wr16(SS, this.r[SP], v); }
  pop() { const v = this.rd16(SS, this.r[SP]); this.r[SP] = (this.r[SP] + 2) & 0xFFFF; return v; }

  setFlag(f, on) { if (on) this.flags |= f; else this.flags &= ~f; }
  getFlags() { return (this.flags & 0x0FD5) | 0xF002; }

  // ---------- ModR/M ----------
  modrm() {
    const b = this.fetch8();
    this.mod = b >> 6; this.reg = (b >> 3) & 7; this.rm = b & 7;
    if (this.mod === 3) { this.eaCycles = 0; return; }
    let off, seg = DS, c;
    switch (this.rm) {
      case 0: off = this.r[BX] + this.r[SI]; c = 7; break;
      case 1: off = this.r[BX] + this.r[DI]; c = 8; break;
      case 2: off = this.r[BP] + this.r[SI]; seg = SS; c = 8; break;
      case 3: off = this.r[BP] + this.r[DI]; seg = SS; c = 7; break;
      case 4: off = this.r[SI]; c = 5; break;
      case 5: off = this.r[DI]; c = 5; break;
      case 6: if (this.mod === 0) { off = this.fetch16(); c = 6; } else { off = this.r[BP]; seg = SS; c = 5; } break;
      case 7: off = this.r[BX]; c = 5; break;
    }
    if (this.mod === 1) { off += this.fetchS8(); c += 4; }
    else if (this.mod === 2) { off += this.fetch16(); c += 4; }
    this.eaOff = off & 0xFFFF;
    this.eaSeg = this.segOverride >= 0 ? this.segOverride : seg;
    this.eaCycles = c;
  }
  getRM8() { return this.mod === 3 ? this.get8(this.rm) : this.rd8(this.eaSeg, this.eaOff); }
  setRM8(v) { if (this.mod === 3) this.set8(this.rm, v); else this.wr8(this.eaSeg, this.eaOff, v); }
  getRM16() { return this.mod === 3 ? this.r[this.rm] : this.rd16(this.eaSeg, this.eaOff); }
  setRM16(v) { if (this.mod === 3) this.r[this.rm] = v; else this.wr16(this.eaSeg, this.eaOff, v); }
  defSeg() { return this.segOverride >= 0 ? this.segOverride : DS; }

  // ---------- flag computation ----------
  szp8(v) { this.flags = (this.flags & ~(ZF | SF | PF)) | (v & 0xFF ? 0 : ZF) | (v & 0x80 ? SF : 0) | PARITY[v & 0xFF]; }
  szp16(v) { this.flags = (this.flags & ~(ZF | SF | PF)) | (v & 0xFFFF ? 0 : ZF) | (v & 0x8000 ? SF : 0) | PARITY[v & 0xFF]; }

  alu(op, a, b, w) {
    const mask = w ? 0xFFFF : 0xFF, sign = w ? 0x8000 : 0x80;
    let res, cf = this.flags & CF;
    switch (op) {
      case 0: case 2: { // ADD, ADC
        const c = op === 2 && cf ? 1 : 0;
        res = a + b + c;
        this.flags &= ~(CF | OF | AF);
        if (res > mask) this.flags |= CF;
        if (((a ^ res) & (b ^ res) & sign)) this.flags |= OF;
        if ((a ^ b ^ res) & 0x10) this.flags |= AF;
        break;
      }
      case 3: case 5: case 7: { // SBB, SUB, CMP
        const c = op === 3 && cf ? 1 : 0;
        res = a - b - c;
        this.flags &= ~(CF | OF | AF);
        if (res < 0) this.flags |= CF;
        if (((a ^ b) & (a ^ res) & sign)) this.flags |= OF;
        if ((a ^ b ^ res) & 0x10) this.flags |= AF;
        break;
      }
      case 1: res = a | b; this.flags &= ~(CF | OF | AF); break;
      case 4: res = a & b; this.flags &= ~(CF | OF | AF); break;
      case 6: res = a ^ b; this.flags &= ~(CF | OF | AF); break;
    }
    res &= mask;
    if (w) this.szp16(res); else this.szp8(res);
    return res;
  }

  inc(v, w) {
    const mask = w ? 0xFFFF : 0xFF, sign = w ? 0x8000 : 0x80;
    const res = (v + 1) & mask;
    this.flags &= ~(OF | AF);
    if (res === sign) this.flags |= OF;
    if ((v & 0xF) === 0xF) this.flags |= AF;
    if (w) this.szp16(res); else this.szp8(res);
    return res;
  }
  dec(v, w) {
    const mask = w ? 0xFFFF : 0xFF, sign = w ? 0x8000 : 0x80;
    const res = (v - 1) & mask;
    this.flags &= ~(OF | AF);
    if (v === sign) this.flags |= OF;
    if ((v & 0xF) === 0) this.flags |= AF;
    if (w) this.szp16(res); else this.szp8(res);
    return res;
  }

  shift(op, v, count, w) {
    const bits = w ? 16 : 8, mask = w ? 0xFFFF : 0xFF, sign = w ? 0x8000 : 0x80;
    if (count === 0) return v;
    let cf = this.flags & CF ? 1 : 0;
    for (let i = 0; i < count; i++) {
      switch (op) {
        case 0: cf = v & sign ? 1 : 0; v = ((v << 1) | cf) & mask; break; // ROL
        case 1: cf = v & 1; v = (v >> 1) | (cf ? sign : 0); break; // ROR
        case 2: { const nc = v & sign ? 1 : 0; v = ((v << 1) | cf) & mask; cf = nc; break; } // RCL
        case 3: { const nc = v & 1; v = (v >> 1) | (cf ? sign : 0); cf = nc; break; } // RCR
        case 4: case 6: cf = v & sign ? 1 : 0; v = (v << 1) & mask; break; // SHL/SAL
        case 5: cf = v & 1; v = v >> 1; break; // SHR
        case 7: cf = v & 1; v = (v >> 1) | (v & sign); break; // SAR
      }
    }
    this.setFlag(CF, cf);
    const msb = v & sign ? 1 : 0;
    switch (op) {
      case 0: case 2: case 4: case 6: this.setFlag(OF, msb ^ cf); break;
      case 1: case 3: this.setFlag(OF, ((v << 1) ^ v) & sign); break;
      case 5: this.setFlag(OF, count === 1 && (((v << 1) & sign) !== 0)); break; // original MSB
      case 7: this.flags &= ~OF; break;
    }
    if (op >= 4) { if (w) this.szp16(v); else this.szp8(v); }
    void bits;
    return v;
  }

  interrupt(n) {
    this.push(this.getFlags());
    this.flags &= ~(IF | TF);
    this.push(this.s[CS]);
    this.push(this.ip);
    this.s[CS] = this.rd16abs(n * 4 + 2);
    this.ip = this.rd16abs(n * 4);
    this.halted = false;
    this.cycles += 51;
  }
  rd16abs(a) { return this.bus.read8(a) | (this.bus.read8(a + 1) << 8); }

  // ---------- main step ----------
  /** Executes one instruction (including its prefixes). Returns cycles used. */
  step() {
    const start = this.cycles;
    if (this.nmiPending) { this.nmiPending = false; this.interrupt(2); }
    else if (this.irqPending && (this.flags & IF)) {
      const vec = this.bus.intAck();
      if (vec >= 0) this.interrupt(vec);
    }
    if (this.halted) { this.cycles += 4; return this.cycles - start; }

    this.segOverride = -1;
    let rep = 0; // 0 none, 1 REPNZ (F2), 2 REPZ (F3)
    let op;
    const instIP = this.ip, instCS = this.s[CS];
    for (;;) {
      op = this.fetch8();
      if (op === 0x26 || op === 0x2E || op === 0x36 || op === 0x3E) { this.segOverride = (op >> 3) & 3; this.cycles += 2; continue; }
      if (op === 0xF2) { rep = 1; this.cycles += 2; continue; }
      if (op === 0xF3) { rep = 2; this.cycles += 2; continue; }
      if (op === 0xF0 || op === 0xF1) { this.cycles += 2; continue; } // LOCK
      break;
    }
    this.fetched = 1; this.wordAcc = 0;
    const execStart = this.cycles;
    this.exec(op, rep, instIP, instCS);
    // 8088 bus: every 16-bit memory access costs 4 extra cycles, and the 8-bit prefetch queue
    // cannot deliver more than one byte per 4 cycles.
    let used = this.cycles - execStart + 4 * this.wordAcc;
    if (used < 4 * this.fetched) used = 4 * this.fetched;
    this.cycles = execStart + used;
    if (this.flags & TF) this.interrupt(1);
    return this.cycles - start;
  }

  exec(op, rep, instIP, instCS) {
    const r = this.r, s = this.s;
    // ALU ops 00-3F (except prefixes and BCD/segment push/pop)
    if (op < 0x40 && (op & 7) < 6) {
      const aluop = op >> 3;
      switch (op & 7) {
        case 0: { this.modrm(); const a = this.getRM8(), b = this.get8(this.reg); const v = this.alu(aluop, a, b, 0); if (aluop !== 7) this.setRM8(v); this.cycles += this.mod === 3 ? 3 : (aluop === 7 ? 9 : 16) + this.eaCycles; return; }
        case 1: { this.modrm(); const a = this.getRM16(), b = r[this.reg]; const v = this.alu(aluop, a, b, 1); if (aluop !== 7) this.setRM16(v); this.cycles += this.mod === 3 ? 3 : (aluop === 7 ? 13 : 24) + this.eaCycles; return; }
        case 2: { this.modrm(); const a = this.get8(this.reg), b = this.getRM8(); const v = this.alu(aluop, a, b, 0); if (aluop !== 7) this.set8(this.reg, v); this.cycles += this.mod === 3 ? 3 : 9 + this.eaCycles; return; }
        case 3: { this.modrm(); const a = r[this.reg], b = this.getRM16(); const v = this.alu(aluop, a, b, 1); if (aluop !== 7) r[this.reg] = v; this.cycles += this.mod === 3 ? 3 : 13 + this.eaCycles; return; }
        case 4: { const v = this.alu(aluop, r[AX] & 0xFF, this.fetch8(), 0); if (aluop !== 7) this.set8(0, v); this.cycles += 4; return; }
        case 5: { const v = this.alu(aluop, r[AX], this.fetch16(), 1); if (aluop !== 7) r[AX] = v; this.cycles += 4; return; }
      }
    }
    switch (op) {
      case 0x06: case 0x0E: case 0x16: case 0x1E: this.push(s[op >> 3]); this.cycles += 14; return;
      case 0x07: case 0x0F: case 0x17: case 0x1F: s[op >> 3] = this.pop(); this.cycles += 12; return; // 0F = POP CS on 8086
      case 0x27: { // DAA
        let al = r[AX] & 0xFF; const oldAl = al, oldCf = this.flags & CF, oldAf = this.flags & AF;
        if ((al & 0xF) > 9 || oldAf) { al += 6; this.flags |= AF; } else this.flags &= ~AF;
        if (oldAl > (oldAf ? 0x9F : 0x99) || oldCf) { al += 0x60; this.flags |= CF; } else this.flags &= ~CF;
        this.set8(0, al); this.szp8(al & 0xFF); this.cycles += 4; return;
      }
      case 0x2F: { // DAS
        let al = r[AX] & 0xFF; const oldAl = al, oldCf = this.flags & CF, oldAf = this.flags & AF;
        if ((al & 0xF) > 9 || oldAf) { al -= 6; this.flags |= AF; } else this.flags &= ~AF;
        if (oldAl > (oldAf ? 0x9F : 0x99) || oldCf) { al -= 0x60; this.flags |= CF; } else this.flags &= ~CF;
        this.set8(0, al); this.szp8(al & 0xFF); this.cycles += 4; return;
      }
      case 0x37: { // AAA
        if ((r[AX] & 0xF) > 9 || this.flags & AF) { const al = ((r[AX] & 0xFF) + 6) & 0xFF, ah = ((r[AX] >> 8) + 1) & 0xFF; r[AX] = (ah << 8) | al; this.flags |= AF | CF; } else this.flags &= ~(AF | CF);
        this.set8(0, r[AX] & 0x0F); this.cycles += 8; return;
      }
      case 0x3F: { // AAS
        if ((r[AX] & 0xF) > 9 || this.flags & AF) { const al = (r[AX] & 0xFF) - 6; const ah = ((r[AX] >> 8) - 1) & 0xFF; r[AX] = (ah << 8) | (al & 0xFF); this.flags |= AF | CF; } else this.flags &= ~(AF | CF);
        this.set8(0, r[AX] & 0x0F); this.cycles += 8; return;
      }
    }
    if (op >= 0x40 && op <= 0x47) { r[op & 7] = this.inc(r[op & 7], 1); this.cycles += 3; return; }
    if (op >= 0x48 && op <= 0x4F) { r[op & 7] = this.dec(r[op & 7], 1); this.cycles += 3; return; }
    if (op >= 0x50 && op <= 0x57) { // PUSH reg (8086 pushes the decremented SP for PUSH SP)
      if ((op & 7) === SP) { r[SP] = (r[SP] - 2) & 0xFFFF; this.wr16(SS, r[SP], r[SP]); } else this.push(r[op & 7]);
      this.cycles += 15; return;
    }
    if (op >= 0x58 && op <= 0x5F) { r[op & 7] = this.pop(); this.cycles += 12; return; }
    if ((op >= 0x70 && op <= 0x7F) || (op >= 0x60 && op <= 0x6F)) { // Jcc (60-6F are 8086 aliases)
      const d = this.fetchS8();
      if (this.cond(op & 0xF)) { this.ip = (this.ip + d) & 0xFFFF; this.cycles += 16; } else this.cycles += 4;
      return;
    }
    if (op >= 0x91 && op <= 0x97) { const t = r[AX]; r[AX] = r[op & 7]; r[op & 7] = t; this.cycles += 3; return; }
    if (op >= 0xB0 && op <= 0xB7) { this.set8(op & 7, this.fetch8()); this.cycles += 4; return; }
    if (op >= 0xB8 && op <= 0xBF) { r[op & 7] = this.fetch16(); this.cycles += 4; return; }
    if (op >= 0xD8 && op <= 0xDF) { this.modrm(); this.cycles += 2; return; } // ESC (8087 absent)

    switch (op) {
      case 0x80: case 0x81: case 0x82: case 0x83: {
        this.modrm();
        const w = op & 1;
        const a = w ? this.getRM16() : this.getRM8();
        let b = op === 0x81 ? this.fetch16() : this.fetch8();
        if (op === 0x83 && b & 0x80) b |= 0xFF00;
        const v = this.alu(this.reg, a, b, w);
        if (this.reg !== 7) { if (w) this.setRM16(v); else this.setRM8(v); }
        this.cycles += this.mod === 3 ? 4 : 17 + this.eaCycles; return;
      }
      case 0x84: { this.modrm(); this.alu(4, this.getRM8(), this.get8(this.reg), 0); this.cycles += this.mod === 3 ? 3 : 9 + this.eaCycles; return; }
      case 0x85: { this.modrm(); this.alu(4, this.getRM16(), r[this.reg], 1); this.cycles += this.mod === 3 ? 3 : 13 + this.eaCycles; return; }
      case 0x86: { this.modrm(); const a = this.getRM8(); this.setRM8(this.get8(this.reg)); this.set8(this.reg, a); this.cycles += this.mod === 3 ? 4 : 17 + this.eaCycles; return; }
      case 0x87: { this.modrm(); const a = this.getRM16(); this.setRM16(r[this.reg]); r[this.reg] = a; this.cycles += this.mod === 3 ? 4 : 25 + this.eaCycles; return; }
      case 0x88: this.modrm(); this.setRM8(this.get8(this.reg)); this.cycles += this.mod === 3 ? 2 : 9 + this.eaCycles; return;
      case 0x89: this.modrm(); this.setRM16(r[this.reg]); this.cycles += this.mod === 3 ? 2 : 13 + this.eaCycles; return;
      case 0x8A: this.modrm(); this.set8(this.reg, this.getRM8()); this.cycles += this.mod === 3 ? 2 : 8 + this.eaCycles; return;
      case 0x8B: this.modrm(); r[this.reg] = this.getRM16(); this.cycles += this.mod === 3 ? 2 : 12 + this.eaCycles; return;
      case 0x8C: this.modrm(); this.setRM16(s[this.reg & 3]); this.cycles += this.mod === 3 ? 2 : 13 + this.eaCycles; return;
      case 0x8D: this.modrm(); r[this.reg] = this.eaOff; this.cycles += 2 + this.eaCycles; return;
      case 0x8E: this.modrm(); s[this.reg & 3] = this.getRM16(); this.cycles += this.mod === 3 ? 2 : 12 + this.eaCycles; return;
      case 0x8F: this.modrm(); this.setRM16(this.pop()); this.cycles += 25 + this.eaCycles; return;
      case 0x90: this.cycles += 3; return;
      case 0x98: r[AX] = (r[AX] & 0x80) ? (r[AX] | 0xFF00) : (r[AX] & 0xFF); this.cycles += 2; return;
      case 0x99: r[DX] = r[AX] & 0x8000 ? 0xFFFF : 0; this.cycles += 5; return;
      case 0x9A: { const ip = this.fetch16(), cs = this.fetch16(); this.push(s[CS]); this.push(this.ip); s[CS] = cs; this.ip = ip; this.cycles += 36; return; }
      case 0x9B: this.cycles += 4; return; // WAIT
      case 0x9C: this.push(this.getFlags()); this.cycles += 14; return;
      case 0x9D: this.flags = (this.pop() & 0x0FD5) | 0xF002; this.cycles += 12; return;
      case 0x9E: this.flags = (this.flags & 0xFF00) | ((r[AX] >> 8) & 0xD5) | 2; this.cycles += 4; return;
      case 0x9F: this.set8(4, this.getFlags() & 0xFF); this.cycles += 4; return;
      case 0xA0: this.set8(0, this.rd8(this.defSeg(), this.fetch16())); this.cycles += 14; return;
      case 0xA1: r[AX] = this.rd16(this.defSeg(), this.fetch16()); this.cycles += 14; return;
      case 0xA2: this.wr8(this.defSeg(), this.fetch16(), r[AX]); this.cycles += 14; return;
      case 0xA3: this.wr16(this.defSeg(), this.fetch16(), r[AX]); this.cycles += 14; return;
      case 0xA4: case 0xA5: case 0xA6: case 0xA7: case 0xAA: case 0xAB: case 0xAC: case 0xAD: case 0xAE: case 0xAF:
        this.stringOp(op, rep); return;
      case 0xA8: this.alu(4, r[AX] & 0xFF, this.fetch8(), 0); this.cycles += 4; return;
      case 0xA9: this.alu(4, r[AX], this.fetch16(), 1); this.cycles += 4; return;
      case 0xC0: case 0xC2: { const n = this.fetch16(); this.ip = this.pop(); r[SP] = (r[SP] + n) & 0xFFFF; this.cycles += 24; return; }
      case 0xC1: case 0xC3: this.ip = this.pop(); this.cycles += 20; return;
      case 0xC4: case 0xC5: {
        this.modrm(); r[this.reg] = this.rd16(this.eaSeg, this.eaOff); s[op === 0xC4 ? ES : DS] = this.rd16(this.eaSeg, (this.eaOff + 2) & 0xFFFF);
        this.cycles += 24 + this.eaCycles; return;
      }
      case 0xC6: this.modrm(); this.setRM8(this.fetch8()); this.cycles += 10 + this.eaCycles; return;
      case 0xC7: this.modrm(); this.setRM16(this.fetch16()); this.cycles += 14 + this.eaCycles; return;
      case 0xC8: case 0xCA: { const n = this.fetch16(); this.ip = this.pop(); s[CS] = this.pop(); r[SP] = (r[SP] + n) & 0xFFFF; this.cycles += 33; return; }
      case 0xC9: case 0xCB: this.ip = this.pop(); s[CS] = this.pop(); this.cycles += 34; return;
      case 0xCC: this.interrupt(3); return;
      case 0xCD: { const n = this.fetch8(); this.interrupt(n); return; }
      case 0xCE: if (this.flags & OF) this.interrupt(4); else this.cycles += 4; return;
      case 0xCF: this.ip = this.pop(); s[CS] = this.pop(); this.flags = (this.pop() & 0x0FD5) | 0xF002; this.cycles += 44; return;
      case 0xD0: case 0xD1: case 0xD2: case 0xD3: {
        this.modrm();
        const w = op & 1, count = op & 2 ? r[CX] & 0xFF : 1;
        const v = this.shift(this.reg, w ? this.getRM16() : this.getRM8(), count, w);
        if (w) this.setRM16(v); else this.setRM8(v);
        this.cycles += (op & 2 ? 8 + 4 * count : 2) + (this.mod === 3 ? 0 : 13 + this.eaCycles); return;
      }
      case 0xD4: { // AAM
        const base = this.fetch8();
        if (base === 0) { this.flags = (this.flags & ~(SF | ZF | PF | AF | CF | OF)) | ZF | PF; this.interrupt(0); return; }
        const al = r[AX] & 0xFF; r[AX] = ((Math.floor(al / base) & 0xFF) << 8) | (al % base);
        this.szp8(r[AX] & 0xFF); this.cycles += 83; return;
      }
      case 0xD5: { // AAD
        const base = this.fetch8();
        const al = ((r[AX] & 0xFF) + (r[AX] >> 8) * base) & 0xFF; r[AX] = al;
        this.szp8(al); this.cycles += 60; return;
      }
      case 0xD6: this.set8(0, this.flags & CF ? 0xFF : 0); this.cycles += 4; return; // SALC
      case 0xD7: this.set8(0, this.rd8(this.defSeg(), (r[BX] + (r[AX] & 0xFF)) & 0xFFFF)); this.cycles += 11; return;
      case 0xE0: case 0xE1: case 0xE2: case 0xE3: {
        const d = this.fetchS8();
        let jump;
        if (op === 0xE3) jump = r[CX] === 0;
        else {
          r[CX] = (r[CX] - 1) & 0xFFFF;
          jump = r[CX] !== 0 && (op === 0xE2 || (op === 0xE1 ? (this.flags & ZF) : !(this.flags & ZF)));
        }
        if (jump) { this.ip = (this.ip + d) & 0xFFFF; this.cycles += 17; } else this.cycles += 5;
        return;
      }
      case 0xE4: this.set8(0, this.bus.in8(this.fetch8())); this.cycles += 10; return;
      case 0xE5: { const p = this.fetch8(); r[AX] = this.bus.in8(p) | (this.bus.in8((p + 1) & 0xFF) << 8); this.cycles += 14; return; }
      case 0xE6: this.bus.out8(this.fetch8(), r[AX] & 0xFF); this.cycles += 10; return;
      case 0xE7: { const p = this.fetch8(); this.bus.out8(p, r[AX] & 0xFF); this.bus.out8((p + 1) & 0xFF, r[AX] >> 8); this.cycles += 14; return; }
      case 0xE8: { const d = this.fetch16(); this.push(this.ip); this.ip = (this.ip + d) & 0xFFFF; this.cycles += 23; return; }
      case 0xE9: { const d = this.fetch16(); this.ip = (this.ip + d) & 0xFFFF; this.cycles += 15; return; }
      case 0xEA: { const ip = this.fetch16(), cs = this.fetch16(); this.ip = ip; s[CS] = cs; this.cycles += 15; return; }
      case 0xEB: { const d = this.fetchS8(); this.ip = (this.ip + d) & 0xFFFF; this.cycles += 15; return; }
      case 0xEC: this.set8(0, this.bus.in8(r[DX])); this.cycles += 8; return;
      case 0xED: r[AX] = this.bus.in8(r[DX]) | (this.bus.in8((r[DX] + 1) & 0xFFFF) << 8); this.cycles += 12; return;
      case 0xEE: this.bus.out8(r[DX], r[AX] & 0xFF); this.cycles += 8; return;
      case 0xEF: this.bus.out8(r[DX], r[AX] & 0xFF); this.bus.out8((r[DX] + 1) & 0xFFFF, r[AX] >> 8); this.cycles += 12; return;
      case 0xF4: this.halted = true; this.cycles += 2; return;
      case 0xF5: this.flags ^= CF; this.cycles += 2; return;
      case 0xF6: case 0xF7: this.rep = rep; this.grp3(op & 1); return;
      case 0xF8: this.flags &= ~CF; this.cycles += 2; return;
      case 0xF9: this.flags |= CF; this.cycles += 2; return;
      case 0xFA: this.flags &= ~IF; this.cycles += 2; return;
      case 0xFB: this.flags |= IF; this.cycles += 2; return;
      case 0xFC: this.flags &= ~DF; this.cycles += 2; return;
      case 0xFD: this.flags |= DF; this.cycles += 2; return;
      case 0xFE: {
        this.modrm();
        if (this.reg === 0) this.setRM8(this.inc(this.getRM8(), 0));
        else if (this.reg === 1) this.setRM8(this.dec(this.getRM8(), 0));
        this.cycles += this.mod === 3 ? 3 : 15 + this.eaCycles; return;
      }
      case 0xFF: {
        this.modrm();
        switch (this.reg) {
          case 0: this.setRM16(this.inc(this.getRM16(), 1)); this.cycles += this.mod === 3 ? 3 : 23 + this.eaCycles; return;
          case 1: this.setRM16(this.dec(this.getRM16(), 1)); this.cycles += this.mod === 3 ? 3 : 23 + this.eaCycles; return;
          case 2: { const t = this.getRM16(); this.push(this.ip); this.ip = t; this.cycles += 29 + this.eaCycles; return; }
          case 3: { const ip = this.rd16(this.eaSeg, this.eaOff), cs = this.rd16(this.eaSeg, (this.eaOff + 2) & 0xFFFF); this.push(s[CS]); this.push(this.ip); this.ip = ip; s[CS] = cs; this.cycles += 53 + this.eaCycles; return; }
          case 4: this.ip = this.getRM16(); this.cycles += 18 + this.eaCycles; return;
          case 5: { const ip = this.rd16(this.eaSeg, this.eaOff), cs = this.rd16(this.eaSeg, (this.eaOff + 2) & 0xFFFF); this.ip = ip; s[CS] = cs; this.cycles += 32 + this.eaCycles; return; }
          case 6: case 7: { // PUSH r/m16
            if (this.mod === 3 && this.rm === SP) { r[SP] = (r[SP] - 2) & 0xFFFF; this.wr16(SS, r[SP], r[SP]); } else this.push(this.getRM16());
            this.cycles += 24 + this.eaCycles; return;
          }
        }
        return;
      }
    }
    // Unknown opcode: treat as NOP so a bad program doesn't hang the emulator loop.
    this.cycles += 2;
    void instIP; void instCS;
  }

  cond(c) {
    const f = this.flags;
    switch (c) {
      case 0x0: return (f & OF) !== 0;
      case 0x1: return (f & OF) === 0;
      case 0x2: return (f & CF) !== 0;
      case 0x3: return (f & CF) === 0;
      case 0x4: return (f & ZF) !== 0;
      case 0x5: return (f & ZF) === 0;
      case 0x6: return (f & (CF | ZF)) !== 0;
      case 0x7: return (f & (CF | ZF)) === 0;
      case 0x8: return (f & SF) !== 0;
      case 0x9: return (f & SF) === 0;
      case 0xA: return (f & PF) !== 0;
      case 0xB: return (f & PF) === 0;
      case 0xC: return ((f & SF) !== 0) !== ((f & OF) !== 0);
      case 0xD: return ((f & SF) !== 0) === ((f & OF) !== 0);
      case 0xE: return (f & ZF) !== 0 || (((f & SF) !== 0) !== ((f & OF) !== 0));
      case 0xF: return (f & ZF) === 0 && (((f & SF) !== 0) === ((f & OF) !== 0));
    }
  }

  grp3(w) {
    this.modrm();
    const r = this.r;
    const v = w ? this.getRM16() : this.getRM8();
    const ea = this.mod === 3 ? 0 : this.eaCycles;
    switch (this.reg) {
      case 0: case 1: this.alu(4, v, w ? this.fetch16() : this.fetch8(), w); this.cycles += this.mod === 3 ? 5 : 11 + ea; return;
      case 2: if (w) this.setRM16(~v & 0xFFFF); else this.setRM8(~v & 0xFF); this.cycles += this.mod === 3 ? 3 : 16 + ea; return;
      case 3: { // NEG
        const res = this.alu(5, 0, v, w);
        if (w) this.setRM16(res); else this.setRM8(res);
        this.cycles += this.mod === 3 ? 3 : 16 + ea; return;
      }
      case 4: { // MUL
        if (w) { const p = r[AX] * v; r[AX] = p & 0xFFFF; r[DX] = (p >>> 16) & 0xFFFF; this.setFlag(CF | OF, r[DX] !== 0); this.szp16(r[AX]); this.cycles += 124 + ea; }
        else { const p = (r[AX] & 0xFF) * v; r[AX] = p & 0xFFFF; this.setFlag(CF | OF, (p & 0xFF00) !== 0); this.szp8(p & 0xFF); this.cycles += 73 + ea; }
        if (!(this.flags & CF)) this.flags &= ~(CF | OF); else this.flags |= CF | OF;
        return;
      }
      case 5: { // IMUL
        if (w) {
          const a = (r[AX] << 16) >> 16, b = (v << 16) >> 16; const p = a * b;
          r[AX] = p & 0xFFFF; r[DX] = (p >> 16) & 0xFFFF;
          const ext = ((p & 0xFFFF) << 16) >> 16; this.setFlag(CF | OF, ext !== p); this.cycles += 144 + ea;
        } else {
          const a = ((r[AX] & 0xFF) << 24) >> 24, b = (v << 24) >> 24; const p = a * b;
          r[AX] = p & 0xFFFF; const ext = ((p & 0xFF) << 24) >> 24; this.setFlag(CF | OF, ext !== p); this.cycles += 90 + ea;
        }
        if (this.flags & CF) this.flags |= CF | OF; else this.flags &= ~(CF | OF);
        return;
      }
      case 6: { // DIV
        if (v === 0) { this.interrupt(0); return; }
        if (w) {
          const n = ((r[DX] << 16) | r[AX]) >>> 0; const q = Math.floor(n / v);
          if (q > 0xFFFF) { this.interrupt(0); return; }
          r[AX] = q; r[DX] = n % v; this.cycles += 160 + ea;
        } else {
          const n = r[AX]; const q = Math.floor(n / v);
          if (q > 0xFF) { this.interrupt(0); return; }
          r[AX] = ((n % v) << 8) | q; this.cycles += 90 + ea;
        }
        return;
      }
      case 7: { // IDIV
        if (v === 0) { this.interrupt(0); return; }
        if (w) {
          const n = (r[DX] << 16) | r[AX]; const d = (v << 16) >> 16; let q = Math.trunc(n / d); if (this.rep) q = -q; // 8088 quirk: REP negates
          if (q > 0x7FFF || q < -0x7FFF) { this.interrupt(0); return; }
          r[AX] = q & 0xFFFF; r[DX] = (n % d) & 0xFFFF; this.cycles += 184 + ea;
        } else {
          const n = (r[AX] << 16) >> 16; const d = (v << 24) >> 24; let q = Math.trunc(n / d); if (this.rep) q = -q;
          if (q > 0x7F || q < -0x7F) { this.interrupt(0); return; }
          r[AX] = (((n % d) & 0xFF) << 8) | (q & 0xFF); this.cycles += 112 + ea;
        }
        return;
      }
    }
  }

  stringOp(op, rep) {
    const r = this.r;
    const w = op & 1, step = (this.flags & DF ? -1 : 1) * (w ? 2 : 1);
    const src = this.defSeg();
    const once = () => {
      switch (op) {
        case 0xA4: this.wr8(ES, r[DI], this.rd8(src, r[SI])); r[SI] += step; r[DI] += step; return 17;
        case 0xA5: this.wr16(ES, r[DI], this.rd16(src, r[SI])); r[SI] += step; r[DI] += step; return 25;
        case 0xA6: this.alu(7, this.rd8(src, r[SI]), this.rd8(ES, r[DI]), 0); r[SI] += step; r[DI] += step; return 22;
        case 0xA7: this.alu(7, this.rd16(src, r[SI]), this.rd16(ES, r[DI]), 1); r[SI] += step; r[DI] += step; return 30;
        case 0xAA: this.wr8(ES, r[DI], r[AX]); r[DI] += step; return 10;
        case 0xAB: this.wr16(ES, r[DI], r[AX]); r[DI] += step; return 14;
        case 0xAC: this.set8(0, this.rd8(src, r[SI])); r[SI] += step; return 12;
        case 0xAD: r[AX] = this.rd16(src, r[SI]); r[SI] += step; return 16;
        case 0xAE: this.alu(7, r[AX] & 0xFF, this.rd8(ES, r[DI]), 0); r[DI] += step; return 15;
        case 0xAF: this.alu(7, r[AX], this.rd16(ES, r[DI]), 1); r[DI] += step; return 19;
      }
    };
    if (!rep) { this.cycles += once(); return; }
    const cmp = op === 0xA6 || op === 0xA7 || op === 0xAE || op === 0xAF;
    this.cycles += 9;
    // Execute in chunks so that very long REP loops still let the machine breathe.
    let n = 0;
    while (r[CX] !== 0) {
      this.cycles += once() - 2;
      r[CX] = (r[CX] - 1) & 0xFFFF;
      if (cmp && ((rep === 2) !== ((this.flags & ZF) !== 0))) break;
      if (++n > 0x20000) break;
    }
  }
}
