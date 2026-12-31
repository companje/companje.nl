// Look inside: the four green pages, red, blue and the screen next to each other, while the program runs. The part of each page that the monitor
// shows is bright. Slow it down and you see the beam of the monitor go by, and which green page it takes.
// The machine runs line by line here, and each block of 8 pixels is kept at the moment that the beam passes it.
import { CPU_HZ, PICTURE } from './mbc555.js';

const LINE = 226, PLANE = 16384, RED = 0xF0000, BLUE = 0xF4000, GREENS = [0x08000, 0x1C000, 0x2C000, 0x3C000];
const PICTURE_END = LINE * 199 + 170, SLOWEST = 30000, BEAM_FROM = 1 / 12; // slower than this: show the beam
const rgb = (r, g, b) => (255 << 24 | b << 16 | g << 8 | r) >>> 0;
const DIM = 0.2, PAGE_COLOURS = [[255, 170, 60], [255, 95, 150], [120, 200, 255], [250, 240, 90]]; // the same as in index.html

export class Pages {
  /** canvases: six for green 1-4, red, blue, and one for the screen; bar: one pixel wide, the page of each line */
  constructor(emu, canvases, bar, onChange = () => {}) {
    this.emu = emu; this.onChange = onChange; this.owed = 0; this.start = 0; this.first = GREENS[0];
    this.page = new Uint8Array(16000); this.bits = [0, 1, 2].map(() => new Uint8Array(16000)); // of each block: which green page, and its red, green, blue
    this.out = canvases.map((canvas) => {
      const small = document.createElement('canvas'); small.width = 640; small.height = 200;
      const s = small.getContext('2d'), image = s.createImageData(640, 200);
      return { canvas, small, s, image, px: new Uint32Array(image.data.buffer) };
    });
    const two = (c) => [rgb(...c), rgb(...c.map((v) => Math.round(v * DIM)))];
    this.colours = [[0, 170, 0], [0, 170, 0], [0, 170, 0], [0, 170, 0], [190, 0, 0], [50, 70, 190]].map(two); // blue a bit lighter: easier to see
    this.bar = bar.getContext('2d'); this.barImage = this.bar.createImageData(1, 200); this.barPx = new Uint32Array(this.barImage.data.buffer);
    const m = emu.m; this.latch(m.cycles - PICTURE, m.cycles);
  }

  shape() { const R = this.emu.m.crtc.regs, cols = Math.min(R[1] || 80, 80), high = (R[9] & 0x1F) + 1; return { cols, high, lines: Math.min(Math.min(R[6] || 50, 100) * high, 200) }; }

  // ---------- running
  advance(dt) {
    const m = this.emu.m, speed = this.emu.speed, cycles = dt / 1000 * CPU_HZ * speed, before = m.cycles;
    if (speed >= 1) { // whole pictures, like the normal screen
      this.owed += cycles;
      const p = this.owed / PICTURE, n = p > 0.25 && p < 1.75 ? 1 : Math.max(0, Math.round(p));
      if (n) this.runTo(this.next(PICTURE, PICTURE_END, 200) + (n - 1) * PICTURE);
    } else { this.owed = Math.min(this.owed + cycles, cycles + LINE); if (this.owed >= 1) this.runTo(m.cycles + this.owed); }
    this.owed -= m.cycles - before;
    this.draw();
  }
  show() { const c = this.emu.m.cycles; this.latch(c - PICTURE, c); this.draw(); } // someone else ran the machine
  next(every, at = 0, margin = 1) { return Math.ceil((this.emu.m.cycles + margin - at) / every) * every + at; }
  stepLine() { this.runTo(this.next(LINE, 162)); this.owed = 0; this.draw(); } // the visible part of a line is 160 cycles
  stepPicture() { this.runTo(this.next(PICTURE, PICTURE_END, 200)); this.owed = 0; this.draw(); }
  runTo(end) {
    const m = this.emu.m;
    while (m.cycles < end) {
      const from = m.cycles;
      m.run(Math.min(end, (Math.floor(from / LINE) + 1) * LINE) - from);
      this.latch(from, m.cycles);
    }
  }

  /** The beam went on: keep what it showed. */
  latch(from, to) {
    const m = this.emu.m, mem = m.mem, f = m.flips, { cols, high, lines } = this.shape(), [r, g, b] = this.bits;
    from = Math.max(from, to - PICTURE, 0);
    let i = f.length - 2; while (i >= 0 && f[i] > from) i -= 2; // the page at that moment
    for (let l = Math.floor(from / LINE); l * LINE < to; l++) {
      const y = l % 264, t0 = l * LINE;
      if (y === 0 && from <= t0) this.start = ((m.crtc.regs[12] & 0x3F) << 8) | m.crtc.regs[13]; // the 6845 looks at it once for each picture
      if (y >= lines) continue;
      const at = ((this.start + Math.floor(y / high) * cols) * 4 + y % high);
      for (let x = Math.max(0, Math.ceil((from - t0) / 2)); x < cols && t0 + x * 2 < to; x++) {
        while (i + 2 < f.length && f[i + 2] <= t0 + x * 2) i += 2;
        const base = m.greenBase(i >= 0 ? f[i + 1] : f.length ? 4 : m.vramPage), k = GREENS.indexOf(base), a = (at + x * 4) % PLANE, o = y * 80 + x;
        if (k < 1) this.first = base; // the first page can be at two places
        this.page[o] = Math.max(k, 0); r[o] = mem[RED + a]; g[o] = mem[base + a]; b[o] = mem[BLUE + a];
      }
    }
  }

  // ---------- drawing
  draw() {
    const m = this.emu.m, mem = m.mem, { cols, high, lines } = this.shape(), beam = this.emu.speed < BEAM_FROM || this.emu.paused;
    const now = m.cycles % PICTURE, line = Math.floor(now / LINE), column = Math.min(cols, Math.ceil((now % LINE) / 2)), below = line >= lines;
    const bases = [this.first, GREENS[1], GREENS[2], GREENS[3], RED, BLUE], mono = m.monitor !== 'color';
    const tint = m.monitor === 'amber' ? [255, 176, 0] : [51, 255, 102];
    const shades = [1, 0.35].map((k) => Array.from({ length: 8 }, (_, c) => {
      const p = mono ? tint.map((v) => v * (c & 2 ? (c & 1 ? 1 : 0.72) : c & 1 ? 0.25 : 0)) : m.palette[c];
      return rgb(...[p[0], p[1], p[2]].map((v) => Math.round(v * k)));
    }));
    const black = rgb(0, 0, 0), [r, g, b] = this.bits, screen = this.out[6].px;
    for (let y = 0; y < lines; y++) {
      const at = (this.start + Math.floor(y / high) * cols) * 4 + y % high;
      for (let x = 0; x < cols; x++) {
        const o = y * 80 + x, a = (at + x * 4) % PLANE, p = y * 640 + x * 8, seen = !beam || below || y < line || (y === line && x < column);
        for (let k = 0; k < 6; k++) {
          const v = mem[bases[k] + a], px = this.out[k].px, on = this.colours[k][seen && (k > 3 || this.page[o] === k) ? 0 : 1];
          for (let i = 0; i < 8; i++) px[p + i] = v & (128 >> i) ? on : black;
        }
        const colours = shades[seen ? 0 : 1], vr = r[o], vg = g[o], vb = b[o];
        for (let i = 0, bit = 128; i < 8; i++, bit >>= 1) screen[p + i] = colours[(vr & bit ? 4 : 0) | (vg & bit ? 2 : 0) | (vb & bit ? 1 : 0)];
      }
    }
    if (this.bar.canvas.height !== lines) this.bar.canvas.height = lines;
    for (let y = 0; y < lines; y++) this.barPx[y] = rgb(...PAGE_COLOURS[this.page[y * 80 + (cols >> 1)]].map((v) => Math.round(v * (!beam || below || y <= line ? 1 : 0.35))));
    this.bar.putImageData(this.barImage, 0, 0);
    const spot = Math.min(column, cols - 1), page = below ? -1 : this.page[line * 80 + Math.max(0, spot - 1)];
    this.out.forEach((c, k) => {
      const ctx = c.canvas.getContext('2d'), W = c.canvas.width, H = c.canvas.height;
      c.s.putImageData(c.image, 0, 0); ctx.imageSmoothingEnabled = false;
      ctx.drawImage(c.small, 0, 0, cols * 8, lines, 0, 0, W, H);
      if (!beam || below) return;
      const Y = line * H / lines, X = column * W / cols, thick = Math.max(3, H / lines);
      ctx.fillStyle = k > 3 || k === page ? 'rgba(255,255,255,.95)' : 'rgba(255,255,255,.28)';
      ctx.fillRect(0, Y, X, thick); ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(X, Y, W - X, thick);
    });
    this.onChange({ used: new Set(this.page.subarray(0, lines * 80)), beam, below, line, column, page, first: this.first, start: this.start, picture: Math.floor(m.cycles / PICTURE) });
  }
}

/** The slider: 0..1000 is 1/30000 .. 1 */
export const toSpeed = (v) => v >= 1000 ? 1 : SLOWEST ** (v / 1000 - 1);
export const toSlider = (s) => s >= 1 ? 1000 : Math.round((Math.log(s) / Math.log(SLOWEST) + 1) * 1000);
export function describe(s) {
  if (s >= 1) return s === 1 ? 'Normal speed, 60 pictures per second' : s + '× as fast';
  const n = 1 / s, round = (v) => v >= 10 ? Math.round(v) : Math.round(v * 10) / 10, pictures = 60 * s, lines = CPU_HZ / LINE * s;
  const slow = '1/' + (n < 10 ? round(n) : +n.toPrecision(2)).toLocaleString('en') + ' of the speed, ';
  if (pictures >= 1) return slow + round(pictures) + ' pictures per second';
  if (lines >= 20) return slow + 'one picture in ' + round(1 / pictures) + ' seconds';
  return slow + (lines >= 1 ? round(lines) + ' lines per second' : 'one line in ' + round(1 / lines) + ' seconds');
}
