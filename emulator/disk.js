// Floppy disk images for the MBC-555 emulator.
// A Disk holds, per physical track and side, the list of sectors with their ID fields,
// so that copy-protected disks (odd sector numbers or sizes) can be represented.
// Supported: raw sector images (.img) and HxC HFE files (v1 and v3, MFM).

const crcTable = new Uint16Array(256).map((_, n) => { let c = n << 8; for (let k = 0; k < 8; k++) c = c & 0x8000 ? (c << 1) ^ 0x1021 : c << 1; return c & 0xFFFF; });
function crc16(bytes, crc = 0xFFFF) { for (const b of bytes) crc = ((crc << 8) ^ crcTable[((crc >> 8) ^ b) & 0xFF]) & 0xFFFF; return crc; }

export class Disk {
  constructor(name = 'disk') { this.name = name; this.tracks = new Map(); this.cyls = 40; this.sides = 1; this.dirty = false; this.raw = new Map(); }
  key(cyl, side) { return cyl * 2 + side; }
  sectorsOn(cyl, side) { return this.tracks.get(this.key(cyl, side)) || []; }
  add(cyl, side, sector) {
    const k = this.key(cyl, side);
    if (!this.tracks.has(k)) this.tracks.set(k, []);
    this.tracks.get(k).push(sector);
    this.cyls = Math.max(this.cyls, cyl + 1); this.sides = Math.max(this.sides, side + 1);
  }
  /** Find a sector by its ID (track register value and sector number) on a physical track. */
  find(cyl, side, idTrack, idSector) {
    return this.sectorsOn(cyl, side).find((s) => s.c === idTrack && s.r === idSector) || null;
  }

  static geometry(len) {
    const table = [
      [163840, 40, 1, 8], [184320, 40, 1, 9], [327680, 40, 2, 8], [368640, 40, 2, 9],
      [655360, 80, 2, 8], [737280, 80, 2, 9], [204800, 40, 1, 10], [409600, 40, 2, 10],
    ];
    for (const [size, t, s, n] of table) if (len === size) return { tracks: t, sides: s, spt: n };
    if (len <= 163840) return { tracks: 40, sides: 1, spt: 8 };
    if (len <= 184320) return { tracks: 40, sides: 1, spt: 9 };
    if (len <= 368640) return { tracks: 40, sides: 2, spt: 9 };
    return { tracks: 80, sides: 2, spt: 9 };
  }

  static fromRaw(data, name) {
    const g = Disk.geometry(data.length);
    const d = new Disk(name);
    for (let t = 0; t < g.tracks; t++) for (let s = 0; s < g.sides; s++) for (let r = 1; r <= g.spt; r++) {
      const off = ((t * g.sides + s) * g.spt + (r - 1)) * 512;
      const buf = new Uint8Array(512).fill(0xE5);
      if (off < data.length) buf.set(data.subarray(off, Math.min(off + 512, data.length)));
      d.add(t, s, { c: t, h: s, r, n: 2, data: buf, crcError: false });
    }
    return d;
  }

  static fromHFE(f, name) {
    const u16 = (o) => f[o] | (f[o + 1] << 8);
    const sig = String.fromCharCode(...f.subarray(0, 8));
    if (sig !== 'HXCPICFE' && sig !== 'HXCHFEV3') throw new Error('Not an HFE file');
    const v3 = sig === 'HXCHFEV3';
    const nTracks = f[9], nSides = f[10], lut = u16(18) * 512;
    const d = new Disk(name);
    for (let t = 0; t < nTracks; t++) {
      const off = u16(lut + t * 4) * 512, len = u16(lut + t * 4 + 2);
      for (let s = 0; s < nSides; s++) {
        // collect this side's bytes: blocks of 512 hold 256 bytes of side 0 then 256 of side 1
        const bits = [];
        const half = len >> 1;
        const raw = new Uint8Array(half);
        for (let i = 0; i < half; i++) raw[i] = f[off + ((i >> 8) << 9) + s * 256 + (i & 255)];
        for (let i = 0; i < half; i++) {
          let c = raw[i];
          if (v3 && (c & 0x0F) === 0x0F) { // v3 opcodes (stored bit-reversed)
            if (c === 0x0F || c === 0x8F) continue;           // NOP, INDEX
            if (c === 0x4F) { i++; continue; }                // SETBITRATE
            if (c === 0xCF) {                                 // SKIPBITS
              let n = 0; const b = raw[++i]; for (let k = 0; k < 8; k++) n |= ((b >> k) & 1) << (7 - k);
              c = raw[++i]; for (let k = n; k < 8; k++) bits.push((c >> k) & 1); continue;
            }
          }
          for (let k = 0; k < 8; k++) bits.push((c >> k) & 1);
        }
        d.raw.set(d.key(t, s), Disk.trackBytes(bits));
        Disk.decodeMFM(bits, (id, data, crcError) => {
          if (!d.sectorsOn(t, s).some((x) => x.c === id[0] && x.r === id[2] && x.n === id[3])) d.add(t, s, { c: id[0], h: id[1], r: id[2], n: id[3], data, crcError });
        });
      }
    }
    return d;
  }

  /** What a WD1793 'read track' returns: bytes from the index hole, re-aligned on every A1/C2 sync mark. */
  static trackBytes(bits) {
    const out = new Uint8Array(Math.ceil(bits.length / 16) + 16);
    let n = 0, shift = 0, cnt = 0, val = 0;
    for (let i = 0; i < bits.length; i++) {
      shift = ((shift << 1) | bits[i]) & 0xFFFF;
      if (shift === 0x4489 || shift === 0x5224) { out[n++] = shift === 0x4489 ? 0xA1 : 0xC2; cnt = 0; val = 0; continue; }
      if (cnt & 1) val = (val << 1) | bits[i];
      if (++cnt === 16) { out[n++] = val; cnt = 0; val = 0; }
    }
    return out.subarray(0, n);
  }

  /** Build a standard IBM MFM track image for disks that only have sector data. */
  synthTrack(cyl, side) {
    const out = [];
    const put = (v, k = 1) => { for (let i = 0; i < k; i++) out.push(v); };
    put(0x4E, 80); put(0, 12); put(0xC2, 3); put(0xFC); put(0x4E, 50);
    for (const s of this.sectorsOn(cyl, side)) {
      put(0, 12); put(0xA1, 3); const id = [0xFE, s.c, s.h, s.r, s.n]; out.push(...id);
      const c1 = crc16([0xA1, 0xA1, 0xA1, ...id]); put(c1 >> 8); put(c1 & 0xFF); put(0x4E, 22);
      put(0, 12); put(0xA1, 3); put(0xFB); out.push(...s.data);
      const c2 = crc16([0xA1, 0xA1, 0xA1, 0xFB, ...s.data]); put((c2 >> 8) ^ (s.crcError ? 0xFF : 0)); put(c2 & 0xFF); put(0x4E, 54);
    }
    while (out.length < 6250) out.push(0x4E);
    return new Uint8Array(out);
  }
  readTrack(cyl, side) { return this.raw.get(this.key(cyl, side)) || this.synthTrack(cyl, side); }

  static decodeMFM(bits, onSector) {
    const n = bits.length;
    const at = (p) => bits[p % n];
    const byteAt = (p) => { let v = 0; for (let k = 0; k < 8; k++) v = (v << 1) | at(p + k * 2 + 1); return v; };
    let shift = 0, id = null, idEnd = -1;
    for (let i = 0; i < n + 4000; i++) {
      shift = ((shift << 1) | at(i)) & 0xFFFF;
      if (shift !== 0x4489) continue;
      let p = i + 1, syncs = 1;
      for (;;) { let w = 0; for (let k = 0; k < 16; k++) w = (w << 1) | at(p + k); if (w === 0x4489) { p += 16; syncs++; } else break; }
      const mark = byteAt(p); p += 16;
      if (mark === 0xFE) {
        const b = [0, 1, 2, 3, 4, 5].map((k) => byteAt(p + k * 16));
        const ok = crc16([0xA1, 0xA1, 0xA1, 0xFE, ...b.slice(0, 4)]) === ((b[4] << 8) | b[5]);
        id = ok ? b.slice(0, 4) : null; idEnd = p + 6 * 16; i = idEnd - 1;
        if (i >= n + 4000) break;
      } else if ((mark === 0xFB || mark === 0xF8) && id && p - idEnd < 16 * 60) {
        const size = 128 << (id[3] & 3);
        const data = new Uint8Array(size);
        for (let k = 0; k < size; k++) data[k] = byteAt(p + k * 16);
        const c1 = byteAt(p + size * 16), c2 = byteAt(p + size * 16 + 16);
        const crcError = crc16([0xA1, 0xA1, 0xA1, mark, ...data]) !== ((c1 << 8) | c2);
        if (i < n) onSector(id, data, crcError);
        id = null; i = p + size * 16;
      }
      void syncs;
    }
  }

  static async load(data, name) {
    const sig = String.fromCharCode(...data.subarray(0, 8));
    if (sig === 'HXCPICFE' || sig === 'HXCHFEV3') return Disk.fromHFE(data, name);
    return Disk.fromRaw(data, name);
  }
}
