// Sanyo MBC-550/555 machine emulation: memory map, I/O devices, video and sound.
// Hardware details follow the MAME mbc55x driver and John Elliott's notes (seasip.info).

import { CPU8088 } from './cpu8088.js';
import { Disk } from './disk.js';
export { Disk };

export const CPU_HZ = 14318181 / 4;            // 3.579545 MHz
export const PICTURE = 226 * 264;              // cycles for one picture of the monitor: 264 lines, 200 of them visible
const PICTURE_END = 226 * 199 + 170;           // here the last visible line is ready
const PIT_CLK0_HZ = 14318181 / 14 / 13;        // 78.67 kHz, clocks PIT counter 0
const KBD_BYTE_CYCLES = Math.round(CPU_HZ / 1230 * 12); // one serial byte at ~1230 baud
const RED_BASE = 0xF0000, BLUE_BASE = 0xF4000, PLANE_SIZE = 0x4000;

// ---------------------------------------------------------------- 8259 PIC
class PIC {
  constructor(m) { this.m = m; this.irr = 0; this.isr = 0; this.imr = 0xFF; this.base = 0; this.icwStep = 0; this.icw1 = 0; this.readIsr = false; this.autoEoi = false; this.levels = 0; }
  write(a, v) {
    if (a === 0) {
      if (v & 0x10) { this.icw1 = v; this.icwStep = 2; this.imr = 0; this.isr = 0; this.irr = this.levels; return; }
      if (v & 0x08) { if ((v & 3) === 2) this.readIsr = false; if ((v & 3) === 3) this.readIsr = true; return; }
      // OCW2
      const cmd = v >> 5;
      if (cmd === 1) { for (let i = 0; i < 8; i++) if (this.isr & (1 << i)) { this.isr &= ~(1 << i); break; } }
      else if (cmd === 3) this.isr &= ~(1 << (v & 7));
    } else {
      if (this.icwStep === 2) { this.base = v & 0xF8; this.icwStep = (this.icw1 & 2) ? (this.icw1 & 1 ? 4 : 0) : 3; return; }
      if (this.icwStep === 3) { this.icwStep = this.icw1 & 1 ? 4 : 0; return; }
      if (this.icwStep === 4) { this.autoEoi = !!(v & 2); this.icwStep = 0; return; }
      this.imr = v;
    }
    this.update();
  }
  read(a) { if (a === 0) return this.readIsr ? this.isr : this.irr; return this.imr; }
  /** Edge-triggered request. */
  raise(n) { this.irr |= 1 << n; this.update(); }
  /** Level input (used for the keyboard RxRDY line). */
  setLevel(n, on) { const bit = 1 << n; if (on) { if (!(this.levels & bit)) this.irr |= bit; this.levels |= bit; } else { this.levels &= ~bit; this.irr &= ~bit; } this.update(); }
  pending() {
    const req = this.irr & ~this.imr;
    if (!req) return -1;
    for (let i = 0; i < 8; i++) {
      if (this.isr & (1 << i)) return -1; // higher or equal priority in service
      if (req & (1 << i)) return i;
    }
    return -1;
  }
  update() { this.m.cpu.irqPending = this.pending() >= 0; }
  ack() {
    const n = this.pending();
    if (n < 0) { this.update(); return -1; }
    this.irr &= ~(1 << n);
    if (this.levels & (1 << n)) { /* level stays asserted, will re-request after EOI */ }
    if (!this.autoEoi) this.isr |= 1 << n;
    this.update();
    return this.base + n;
  }
  eoiCheckLevels() { this.irr |= this.levels; this.update(); }
}

// ---------------------------------------------------------------- 8253 PIT
class Counter {
  constructor() { this.mode = 3; this.rw = 3; this.reload = 0x10000; this.count = 0x10000; this.latched = -1; this.readHi = false; this.writeHi = false; this.lsb = 0; this.armed = false; this.out = 1; this.bcd = false; }
}
class PIT {
  constructor(m) { this.m = m; this.c = [new Counter(), new Counter(), new Counter()]; this.frac = 0; }
  write(a, v) {
    if (a === 3) {
      const sc = v >> 6; if (sc === 3) return;
      const c = this.c[sc], rw = (v >> 4) & 3;
      if (rw === 0) { c.latched = c.count & 0xFFFF; c.readHi = false; return; }
      c.rw = rw; c.mode = (v >> 1) & 7; if (c.mode > 5) c.mode -= 4; c.bcd = !!(v & 1); c.writeHi = false; c.readHi = false; c.armed = false; c.out = c.mode === 0 ? 0 : 1;
      return;
    }
    const c = this.c[a];
    let val;
    if (c.rw === 1) val = v; else if (c.rw === 2) val = v << 8;
    else { if (!c.writeHi) { c.lsb = v; c.writeHi = true; return; } c.writeHi = false; val = c.lsb | (v << 8); }
    c.reload = val || 0x10000; c.count = c.reload; c.armed = true; c.out = c.mode === 0 ? 0 : 1;
  }
  read(a) {
    if (a === 3) return 0xFF;
    const c = this.c[a];
    const v = c.latched >= 0 ? c.latched : c.count & 0xFFFF;
    if (c.rw === 1) { c.latched = -1; return v & 0xFF; }
    if (c.rw === 2) { c.latched = -1; return v >> 8; }
    if (!c.readHi) { c.readHi = true; return v & 0xFF; }
    c.readHi = false; c.latched = -1; return v >> 8;
  }
  /** Advance counter n by `ticks` input clocks; returns the number of rising output edges. */
  clock(n, ticks) {
    const c = this.c[n];
    if (!c.armed || ticks <= 0) return 0;
    let edges = 0;
    if (c.mode === 0 || c.mode === 4) {
      if (c.count > ticks) { c.count -= ticks; return 0; }
      const was = c.out; c.count = (c.count - ticks) & 0xFFFF; c.out = 1; if (c.mode === 4) c.armed = false;
      return was ? 0 : 1;
    }
    // modes 2 and 3: periodic
    c.count -= ticks;
    while (c.count <= 0) { c.count += c.reload; edges++; }
    return edges;
  }
  advance(cpuCycles) {
    this.frac += cpuCycles * PIT_CLK0_HZ / CPU_HZ;
    const ticks = Math.floor(this.frac); this.frac -= ticks;
    if (!ticks) return;
    const e0 = this.clock(0, ticks);
    if (e0) { this.m.pic.raise(0); const e1 = this.clock(1, e0); if (e1) this.m.pic.raise(1); }
  }
}

// ---------------------------------------------------------------- 8251 keyboard USART (+ speaker)
class KeyboardUART {
  constructor(m) { this.m = m; this.expectMode = true; this.cmd = 0; this.rx = 0; this.rxReady = false; this.parityErr = false; this.queue = []; this.nextAt = 0; }
  write(a, v) {
    if (a === 0) return; // transmit data: the keyboard has no input line
    if (this.expectMode) { this.expectMode = false; return; }
    if (v & 0x40) { this.expectMode = true; this.cmd = 0; this.m.setSpeaker(0); return; }
    if (v & 0x10) this.parityErr = false;
    this.cmd = v;
    this.m.setSpeaker(v & 0x08 ? 1 : 0); // SBRK forces TxD low; the speaker follows inverted TxD
  }
  read(a) {
    if (a === 0) { this.rxReady = false; this.m.pic.setLevel(3, false); return this.rx; }
    return 0x85 | (this.rxReady ? 0x02 : 0) | (this.parityErr ? 0x08 : 0); // DSR, TxEMPTY, TxRDY always set
  }
  send(code, ctrl) { if (this.queue.length < 1024) this.queue.push([code, ctrl]); }
  advance(now) {
    if (!this.queue.length || now < this.nextAt || this.rxReady) return;
    const [code, ctrl] = this.queue.shift();
    this.rx = code; this.parityErr = ctrl; this.rxReady = true; this.nextAt = now + KBD_BYTE_CYCLES;
    if (this.cmd & 0x04) this.m.pic.setLevel(3, true); // RxE
    else this.m.pic.setLevel(3, true);
  }
}

// ---------------------------------------------------------------- WD1793 floppy controller
class FDC {
  constructor(m) {
    this.m = m; this.drives = [null, null]; this.drive = 0; this.side = 0;
    this.status = 0; this.track = 0; this.sector = 1; this.data = 0; this.cmd = 0; this.type = 1;
    this.cyl = [0, 0]; this.buf = null; this.pos = 0; this.writing = false; this.busyUntil = 0; this.dir = 1; this.multi = false;
  }
  disk() { return this.drives[this.drive & 1]; }
  write(a, v) {
    switch (a) {
      case 0: this.command(v); break;
      case 1: this.track = v; break;
      case 2: this.sector = v; break;
      case 3:
        this.data = v;
        if (this.writing && this.buf && !this.drqAt) {
          this.buf[this.pos++] = v;
          if (this.pos >= this.buf.length) this.finishWrite();
        }
        break;
    }
  }
  read(a) {
    switch (a) {
      case 0: this.m.pic.levels &= ~(1 << 5); return this.readStatus();
      case 1: return this.track;
      case 2: return this.sector;
      case 3:
        if (!this.writing && this.buf && !this.drqAt) {
          this.data = this.buf[this.pos++];
          if (this.pos >= this.buf.length) this.finishRead();
        }
        return this.data;
    }
  }
  readStatus() {
    const d = this.disk();
    let st = this.status;
    if (!d) st |= 0x80; // not ready
    if (this.type === 1) {
      st &= ~0x06;
      if (this.cyl[this.drive & 1] === 0) st |= 0x04;
      // index pulse: 300 rpm, pulse ~4 ms of every 200 ms
      if (d && (this.m.cycles % Math.round(CPU_HZ / 5)) < CPU_HZ * 0.004) st |= 0x02;
      st |= 0x20; // head loaded
    }
    if (this.status & 0x01 && this.busyUntil && this.m.cycles >= this.busyUntil) { this.busyUntil = 0; this.complete(); st = this.readStatus(); }
    if (this.drqAt && this.m.cycles >= this.drqAt) { this.drqAt = 0; this.status |= 0x02; st |= 0x02; }
    return st;
  }
  complete() { this.status &= ~0x01; this.m.pic.raise(5); }
  command(v) {
    const d = this.disk();
    this.cmd = v;
    if ((v & 0xF0) === 0xD0) { // force interrupt
      this.buf = null; this.writing = false; this.busyUntil = 0; this.drqAt = 0; this.type = 1; this.status &= ~0x03;
      if (v & 0x0F) this.m.pic.raise(5);
      return;
    }
    if (this.status & 0x01 && !(this.busyUntil)) { /* busy with transfer; ignore */ }
    const u = this.drive & 1;
    if (d) this.m.driveUsedAt = this.m.cycles;
    if (!(v & 0x80)) { // type I
      this.type = 1;
      let target = this.cyl[u];
      switch (v >> 4) {
        case 0: target = 0; this.track = 0; break; // restore
        case 1: target = this.cyl[u] + (this.data - this.track); this.track = this.data; break; // seek
        case 2: case 3: target = this.cyl[u] + this.dir; if (v & 0x10) this.track = (this.track + this.dir) & 0xFF; break;
        case 4: case 5: this.dir = 1; target = this.cyl[u] + 1; if (v & 0x10) this.track = (this.track + 1) & 0xFF; break;
        case 6: case 7: this.dir = -1; target = this.cyl[u] - 1; if (v & 0x10) this.track = (this.track - 1) & 0xFF; break;
      }
      const was = this.cyl[u];
      this.cyl[u] = Math.max(0, Math.min(83, target));
      if (d && was !== this.cyl[u] && this.m.driveMoves.length < 64) this.m.driveMoves.push([this.m.cycles, Math.abs(this.cyl[u] - was)]);
      this.status = 0x01 | (v & 0x08 ? 0x20 : 0);
      if (v & 0x04 && d && this.track !== this.cyl[u]) this.status |= 0x10; // verify fails
      this.busyUntil = this.m.cycles + 400 + 30 * Math.abs(target - this.cyl[u]);
      return;
    }
    this.type = (v & 0xC0) === 0xC0 && (v & 0xF0) !== 0xC0 ? 3 : (v & 0xF0) === 0xC0 ? 3 : 2;
    this.status = 0x01;
    if (!d) { this.status = 0x80 | 0x10; this.m.pic.raise(5); return; }
    const cyl = this.cyl[u];
    switch (v >> 4) {
      case 0x8: case 0x9: // read sector
        this.multi = !!(v & 0x10);
        this.startRead(d, cyl); return;
      case 0xA: case 0xB: { // write sector
        this.multi = !!(v & 0x10);
        this.startWrite(d, cyl); return;
      }
      case 0xC: { // read address: the next ID field passing under the head
        const list = d.sectorsOn(cyl, this.side);
        if (!list.length) { this.status = 0x10; this.m.pic.raise(5); return; }
        const sec = list[(this.idIndex = ((this.idIndex || 0) + 1) % list.length)];
        this.buf = new Uint8Array([sec.c, sec.h, sec.r, sec.n, 0, 0]); this.pos = 0; this.writing = false;
        this.status = 0x01; this.drqAt = this.m.cycles + 800; this.sector = sec.c; return;
      }
      case 0xE: { // read track: return gap bytes only
        this.buf = d.readTrack(cyl, this.side); this.pos = 0; this.writing = false; this.status = 0x01; this.drqAt = this.m.cycles + 800; return;
      }
      case 0xF: { // write track (format)
        this.buf = new Uint8Array(6250); this.pos = 0; this.writing = true; this.formatting = true; this.status = 0x01; this.drqAt = this.m.cycles + 800; return;
      }
    }
  }
  startRead(d, cyl) {
    const sec = d.find(cyl, this.side, this.track, this.sector);
    if (!sec) { this.buf = null; this.status = 0x10; this.m.pic.raise(5); return; } // record not found
    this.cur = sec; this.buf = sec.data; this.pos = 0; this.writing = false; this.status = 0x01; this.drqAt = this.m.cycles + 800;
  }
  startWrite(d, cyl) {
    const sec = d.find(cyl, this.side, this.track, this.sector);
    if (!sec) { this.buf = null; this.status = 0x10; this.m.pic.raise(5); return; }
    this.cur = sec; this.buf = new Uint8Array(sec.data.length); this.pos = 0; this.writing = true; this.status = 0x01; this.drqAt = this.m.cycles + 800;
  }
  finishRead() {
    const crc = this.type === 2 && this.cur && this.cur.crcError ? 0x08 : 0;
    if (this.type === 2 && this.multi && !crc) {
      this.sector = (this.sector + 1) & 0xFF;
      const d = this.disk();
      if (d && d.find(this.cyl[this.drive & 1], this.side, this.track, this.sector)) { this.startRead(d, this.cyl[this.drive & 1]); return; }
      this.status = 0x10;
    } else this.status = crc;
    this.buf = null; this.m.pic.raise(5);
  }
  finishWrite() {
    const d = this.disk();
    const cyl = this.cyl[this.drive & 1];
    if (this.formatting) {
      this.formatting = false;
      this.formatTrack(d, cyl, this.buf);
    } else { this.cur.data.set(this.buf); this.cur.crcError = false; d.raw.delete(d.key(cyl, this.side)); }
    d.dirty = true;
    this.writing = false;
    if (this.multi && !this.formatting) {
      this.sector = (this.sector + 1) & 0xFF;
      if (d.find(cyl, this.side, this.track, this.sector)) { this.startWrite(d, cyl); return; }
    }
    this.buf = null; this.status = 0; this.m.pic.raise(5);
  }
  /** Parse a WD1793 write-track stream (F5 = A1 sync, F7 = CRC) into sectors. */
  formatTrack(d, cyl, stream) {
    const list = [];
    for (let i = 0; i < stream.length - 8; i++) {
      if (stream[i] === 0xFE && stream[i - 1] === 0xF5) {
        const id = { c: stream[i + 1], h: stream[i + 2], r: stream[i + 3], n: stream[i + 4] & 3 };
        // find the data mark that follows
        let j = i + 6; while (j < stream.length && !(stream[j] === 0xFB && stream[j - 1] === 0xF5)) j++;
        const size = 128 << id.n;
        const data = new Uint8Array(size);
        if (j < stream.length) data.set(stream.subarray(j + 1, Math.min(j + 1 + size, stream.length)));
        list.push({ ...id, data, crcError: false });
        i = j;
      }
    }
    if (!list.length) return;
    d.tracks.set(d.key(cyl, this.side), list); d.raw.delete(d.key(cyl, this.side));
    d.cyls = Math.max(d.cyls, cyl + 1); d.sides = Math.max(d.sides, this.side + 1);
  }
}

// ---------------------------------------------------------------- 8255 PPI
class PPI {
  constructor(m) { this.m = m; this.a = 0; this.b = 0; this.c = 0; this.ctrl = 0x9B; this.joystick = 0; }
  write(a, v) {
    switch (a) {
      case 0: this.a = v; break;
      case 1: this.b = v; break;
      case 2: this.c = v; this.applyC(); break;
      case 3:
        if (v & 0x80) { this.ctrl = v; this.c = 0; this.applyC(); }
        else { const bit = (v >> 1) & 7; if (v & 1) this.c |= 1 << bit; else this.c &= ~(1 << bit); this.applyC(); }
        break;
    }
  }
  applyC() { this.m.fdc.drive = this.c & 3; this.m.fdc.side = (this.c >> 2) & 1; }
  read(a) {
    switch (a) {
      case 0: return this.joystick;          // game I/O: buttons and paddle timers
      case 1: return this.b;
      case 2: return (this.m.printerStatus & 0xF0) | (this.c & 0x0F);
      case 3: return this.ctrl;
    }
  }
}

// ---------------------------------------------------------------- 6845 CRTC
class CRTC {
  constructor() { this.addr = 0; this.regs = new Uint8Array(18); Object.assign(this.regs, [112, 72, 85, 74, 65, 0, 50, 56, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0]); }
  write(a, v) { if (a === 0) this.addr = v & 0x1F; else if (this.addr < 18) this.regs[this.addr] = v; }
  read(a) { if (a === 0) return 0; return this.addr >= 12 && this.addr < 18 ? this.regs[this.addr] : 0; }
}

// ---------------------------------------------------------------- the machine
export class MBC555 {
  constructor(rom, { ramKB = 256 } = {}) {
    this.mem = new Uint8Array(0x100000);
    this.rom = new Uint8Array(0x2000); this.rom.set(rom.subarray(0, 0x2000));
    this.ramSize = ramKB * 1024;
    this.cpu = new CPU8088(this);
    this.pic = new PIC(this); this.pit = new PIT(this); this.kbd = new KeyboardUART(this);
    this.fdc = new FDC(this); this.ppi = new PPI(this); this.crtc = new CRTC();
    this.vramPage = 0; this.printerStatus = 0xFF; this.cycles = 0;
    this.speaker = 0; this.speakerEvents = []; // [cycle, level]
    this.driveMoves = []; this.driveUsedAt = -1; // head movements [cycle, tracks] and the last command, for the drive noise
    this.palette = [[0, 0, 0], [0, 0, 0xAA], [0, 0xAA, 0], [0, 0xAA, 0xAA], [0xAA, 0, 0], [0xAA, 0, 0xAA], [0xAA, 0xAA, 0], [0xC8, 0xC8, 0xC8]];
    this.monitor = 'color';
    this.flips = []; // [cycle, page]: every change of the green page, for programs that change it while the beam goes down
    this.reset();
  }
  reset() {
    this.mem.fill(0, 0, this.ramSize); this.mem.fill(0, RED_BASE, RED_BASE + 2 * PLANE_SIZE);
    this.cpu.reset(); this.pic.imr = 0xFF; this.pic.isr = 0; this.pic.irr = 0; this.pic.levels = 0;
    this.kbd.expectMode = true; this.kbd.queue = []; this.kbd.rxReady = false;
    this.vramPage = 0; this.flips = []; this.scrolled = [-1, 0]; // [picture, the start address it began with]
    this.setSpeaker(0);
  }
  insert(drive, disk) { this.fdc.drives[drive] = disk; }

  // --- bus interface for the CPU
  read8(a) {
    if (a < this.ramSize) return this.mem[a];
    if (a >= 0xFC000) return this.rom[a & 0x1FFF];
    if (a >= RED_BASE && a < RED_BASE + 2 * PLANE_SIZE) return this.mem[a];
    return this.floating();
  }
  /** Memory that is not there gives the last byte that the video circuit has read (BradN, 2010): a program can see where the
   *  beam is. The CRTC also goes on counting outside the visible part. Here it is always the green byte. */
  floating() {
    const R = this.crtc.regs, lines = (R[9] & 0x1F) + 1, t = this.cycles % (226 * 264), y = Math.floor(t / 226);
    const ma = (((R[12] & 0x3F) << 8) | R[13]) + Math.floor(y / lines) * (R[1] || 80) + ((t % 226) >> 1);
    return this.mem[this.greenBase() + ((ma * 4 + y % lines) % PLANE_SIZE)];
  }
  write8(a, v) {
    if (a < this.ramSize || (a >= RED_BASE && a < RED_BASE + 2 * PLANE_SIZE)) this.mem[a] = v;
  }
  in8(port) {
    port &= 0x3E;
    switch (port >> 1) {
      case 0x00: case 0x01: case 0x02: case 0x03: return this.pic.read((port >> 1) & 1);
      case 0x04: case 0x05: case 0x06: case 0x07: return this.fdc.read((port >> 1) & 3);
      case 0x08: case 0x09: case 0x0A: case 0x0B: return this.vramPage;
      case 0x0C: case 0x0D: case 0x0E: case 0x0F: return this.ppi.read((port >> 1) & 3);
      case 0x10: case 0x11: case 0x12: case 0x13: return this.pit.read((port >> 1) & 3);
      case 0x14: case 0x15: case 0x16: case 0x17: return (port >> 1) & 1 ? 0x85 : 0; // optional serial port: idle
      case 0x18: case 0x19: case 0x1A: case 0x1B: return this.crtc.read((port >> 1) & 1);
      case 0x1C: case 0x1D: case 0x1E: case 0x1F: return this.kbd.read((port >> 1) & 1);
    }
    return 0xFF;
  }
  out8(port, v) {
    port &= 0x3E;
    switch (port >> 1) {
      case 0x00: case 0x01: case 0x02: case 0x03: this.pic.write((port >> 1) & 1, v); if (((port >> 1) & 1) === 0 && (v & 0x18) === 0) this.pic.eoiCheckLevels(); return;
      case 0x04: case 0x05: case 0x06: case 0x07: this.fdc.write((port >> 1) & 3, v); return;
      case 0x08: case 0x09: case 0x0A: case 0x0B: this.vramPage = v; this.flips.push(this.cycles, v); if (this.flips.length > 12000) this.flips.splice(0, 6000); return;
      case 0x0C: case 0x0D: case 0x0E: case 0x0F: this.ppi.write((port >> 1) & 3, v); return;
      case 0x10: case 0x11: case 0x12: case 0x13: this.pit.write((port >> 1) & 3, v); return;
      case 0x18: case 0x19: case 0x1A: case 0x1B: {
        const p = Math.floor(this.cycles / PICTURE); // the 6845 looks at the start address once for each picture: a change is for the next one
        if (p !== this.scrolled[0]) this.scrolled = [p, this.startAddress()];
        this.crtc.write((port >> 1) & 1, v); return;
      }
      case 0x1C: case 0x1D: case 0x1E: case 0x1F: this.kbd.write((port >> 1) & 1, v); return;
    }
  }
  intAck() { return this.pic.ack(); }

  setSpeaker(level) {
    if (level === this.speaker) return;
    this.speaker = level;
    this.speakerEvents.push(this.cycles, level);
  }

  /** Run the machine for a number of CPU cycles. */
  run(cycles) {
    const end = this.cycles + cycles;
    const cpu = this.cpu;
    while (this.cycles < end) {
      const c = cpu.step();
      this.cycles += c;
      this.pit.advance(c);
      if (this.kbd.queue.length) this.kbd.advance(this.cycles);
      if (this.fdc.busyUntil && this.cycles >= this.fdc.busyUntil) { this.fdc.busyUntil = 0; this.fdc.complete(); }
    }
  }

  /** Runs whole pictures of the monitor, until the beam is just below the last visible line. Then the memory still has what
   *  belongs to that picture. */
  runPictures(n) {
    const next = Math.ceil((this.cycles + 200 - PICTURE_END) / PICTURE) * PICTURE + PICTURE_END;
    if (n > 0) this.run(next + (n - 1) * PICTURE - this.cycles);
  }

  startAddress() { return ((this.crtc.regs[12] & 0x3F) << 8) | this.crtc.regs[13]; }

  greenBase(page = this.vramPage) {
    switch (page & 7) { case 4: return 0x08000; case 5: return 0x1C000; case 6: return 0x2C000; case 7: return 0x3C000; default: return 0x0C000; }
  }

  /** Raster effects: a line takes 226 cycles, a picture 264 lines. If the page changed many times during the last whole
   *  picture, this gives the green page for each place of the beam. Otherwise null: then the whole screen is the page of now. */
  beam(lines = 200) {
    const LINE = 226, from = Math.floor((this.cycles - PICTURE_END) / PICTURE) * PICTURE, f = this.flips;
    let i = 0, n = 0;
    while (i + 2 < f.length && f[i + 2] <= from) i += 2; // the last change before this picture
    if (i) { f.splice(0, i); i = 0; }
    for (let k = 0; k < f.length; k += 2) if (f[k] > from && f[k] <= from + PICTURE_END) n++;
    if (n < 8) return null;
    const base = new Int32Array(lines * 80);
    for (let y = 0, o = 0; y < lines; y++) for (let x = 0; x < 80; x++, o++) { // a block of 8 pixels takes 2 cycles
      const t = from + y * LINE + x * 2;
      while (i + 2 < f.length && f[i + 2] <= t) i += 2;
      base[o] = this.greenBase(f[i + 1]);
    }
    return base;
  }

  /** Renders the screen into an ImageData-compatible RGBA buffer; returns {width, height}. */
  render(rgba, maxW = 640, maxH = 200) {
    const R = this.crtc.regs;
    const cols = Math.min(R[1] || 80, 80), rows = Math.min(R[6] || 50, 100), lines = (R[9] & 0x1F) + 1;
    const width = Math.min(cols * 8, maxW), height = Math.min(rows * lines, maxH);
    const start = this.scrolled[0] === Math.floor((this.cycles - PICTURE_END) / PICTURE) ? this.scrolled[1] : this.startAddress();
    const mem = this.mem, beam = this.beam(maxH); let g = this.greenBase();
    const mono = this.monitor !== 'color';
    const tint = this.monitor === 'amber' ? [255, 176, 0] : this.monitor === 'green' ? [51, 255, 102] : null;
    const pal = this.palette;
    let y = 0;
    for (let row = 0; row < rows && y < height; row++) {
      const ma = start + row * cols;
      for (let ra = 0; ra < lines && y < height; ra++, y++) {
        let p = y * maxW * 4;
        const offset = (ma * 4 + ra) % PLANE_SIZE;
        for (let x = 0; x < cols; x++) {
          const a = (offset + x * 4) % PLANE_SIZE;
          if (beam) g = beam[y * 80 + x];
          const rb = mem[RED_BASE + a], gb = mem[g + a], bb = mem[BLUE_BASE + a];
          for (let bit = 7; bit >= 0; bit--) {
            if (mono) {
              const on = (gb >> bit) & 1, bright = (bb >> bit) & 1;
              const k = on ? (bright ? 1 : 0.72) : (bright ? 0.25 : 0);
              rgba[p] = tint[0] * k; rgba[p + 1] = tint[1] * k; rgba[p + 2] = tint[2] * k; rgba[p + 3] = 255;
            } else {
              const c = pal[(((rb >> bit) & 1) << 2) | (((gb >> bit) & 1) << 1) | ((bb >> bit) & 1)];
              rgba[p] = c[0]; rgba[p + 1] = c[1]; rgba[p + 2] = c[2]; rgba[p + 3] = 255;
            }
            p += 4;
          }
        }
      }
    }
    return { width, height };
  }

  // --- keyboard: ASCII-based codes, as sent by the real keyboard
  keyDown(code, ctrl) { this.kbd.send(code & 0xFF, !!ctrl); }
}
