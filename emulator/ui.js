// Browser front-end for the MBC-555 emulator: screen, keyboard, sound, disks.
import { MBC555, Disk, CPU_HZ, PICTURE } from './mbc555.js';
import { DriveSound } from './drive-sound.js';

const KEYMAP = {
  Enter: 0x0D, Backspace: 0x08, Tab: 0x09, Escape: 0x1B, Delete: 0x7F,
  Pause: 0x03, Cancel: 0x03, F15: 0x03, '§': 0x03, // Break
  F1: 0x10, F2: 0x11, F3: 0x12, F4: 0x13, F5: 0x14, F6: 0x15, F7: 0x16, F8: 0x17, F9: 0x18, F10: 0x19,
  ArrowLeft: 0x1C, ArrowRight: 0x1D, ArrowUp: 0x1E, ArrowDown: 0x1F, // the four cursor keys of the Sanyo keyboard
};

export class Emulator {
  constructor({ canvas, base, onStatus = () => {} }) {
    this.canvas = canvas; this.base = base; this.onStatus = onStatus;
    this.ctx = canvas.getContext('2d');
    this.small = document.createElement('canvas'); this.small.width = 640; this.small.height = 200;
    this.sctx = this.small.getContext('2d');
    this.image = this.sctx.createImageData(640, 200);
    this.running = false; this.paused = false; this.muted = false; this.speed = 1;
    this.audio = null; this.node = null; this.drive = null; this.driveNoise = true; this.audioPos = 0; this.dc = { x: 0, y: 0 };
    this.lastTime = 0; this.diskName = '';
  }

  async init() {
    const rom = new Uint8Array(await (await fetch(this.base + 'emulator/mbc55x-v120.rom')).arrayBuffer());
    this.m = new MBC555(rom, { ramKB: 256 });
    this.audioPos = this.m.cycles;
    this.loop = this.loop.bind(this);
    document.addEventListener('visibilitychange', () => { this.lastTime = 0; });
  }

  async loadUrl(url, name) {
    this.onStatus(`Loading ${name}…`);
    const data = new Uint8Array(await (await fetch(url)).arrayBuffer());
    await this.boot(data, name);
  }
  async boot(data, name, drive = 0) {
    if (drive === 0) { this.script = null; this.launched = null; }
    let disk;
    try { disk = await Disk.load(data, name); }
    catch (e) { this.onStatus(`Cannot read ${name}: ${e.message}`); return; }
    this.start(disk, name, drive);
  }
  start(disk, name, drive = 0) {
    this.m.insert(drive, disk);
    if (drive === 0) { this.diskName = name; this.m.reset(); this.audioPos = this.m.cycles; this.m.speakerEvents.length = 0; }
    this.onStatus(drive === 0 ? `Booting ${name}` : `${name} in drive B:`);
    if (!this.running) { this.running = true; requestAnimationFrame(this.loop); }
  }
  /**
   * Boot a system disk, then let a script type and swap disks (timed in emulated seconds, run in turbo).
   * `how` says how to start the program: { swap: 'BANDIT' } puts the disk in A: after booting and types the command,
   * { run: 'MAZ' } uses drive B:, and { basic: 'GAMES' } starts BASIC on B: and runs the program.
   */
  async launch(bootUrl, bootName, diskUrl, diskName, how) {
    if (typeof how === 'string') how = { swap: how };
    this.onStatus(`Loading ${diskName}…`);
    const [sys, prog] = await Promise.all([bootUrl, diskUrl].map(async (u) => new Uint8Array(await (await fetch(u)).arrayBuffer())));
    this.launched = { sysDisk: await Disk.load(sys, bootName), bootName, progDisk: await Disk.load(prog, diskName), diskName, how };
    this.relaunch();
  }
  relaunch() { // also for a reset: the disk that is in A: by then may not be able to boot
    const { sysDisk, bootName, progDisk, diskName, how } = this.launched;
    this.start(sysDisk, bootName);
    this.onStatus(`Starting MS-DOS, then ${diskName}…`);
    const steps = [[6, () => this.type('\n')], [8, () => this.type('\n')]]; const done = [2, () => { this.diskName = diskName; this.onStatus(`Running ${diskName}`); }]; let t;
    const add = (at, fn) => { steps.push([at, fn]); t = at; };
    if (how.swap) { add(10, () => { this.m.insert(0, progDisk); }); add(10.5, () => this.type(how.swap + '\n')); done[0] = 3.5; }
    else {
      this.m.insert(1, progDisk); add(10, () => this.type('B:\n'));
      if (how.run) add(11, () => this.type(how.run + '\n'));
      else { add(11, () => this.type('A:BASIC\n')); add(16, () => this.type(`RUN"${how.basic}"\n`)); }
    }
    steps.push([t + done[0], done[1]]);
    this.script = { start: this.m.cycles, steps };
  }
  runScript() {
    const s = this.script; if (!s) return;
    while (s.steps.length && this.m.cycles - s.start >= s.steps[0][0] * CPU_HZ) s.steps.shift()[1]();
    if (!s.steps.length) this.script = null;
  }
  reset() {
    if (this.launched) { this.relaunch(); return; }
    this.script = null; this.m.reset(); this.audioPos = this.m.cycles; this.m.speakerEvents.length = 0; this.onStatus(`Reset · ${this.diskName}`); }

  // ---------- main loop
  loop(t) {
    if (!this.running) return;
    requestAnimationFrame(this.loop);
    if (!this.lastTime) { this.lastTime = t; return; }
    let dt = Math.min(t - this.lastTime, 150); this.lastTime = t;
    if (this.paused || document.hidden) { this.drive?.stop(); return; }
    const before = this.m.cycles;
    const cycles = Math.round(dt / 1000 * CPU_HZ * (this.script ? Math.max(this.speed, 6) : this.speed));
    if (this.view && !this.script) this.view.advance(dt); // line by line: pages.js
    else if (this.script) { for (let done = 0; done < cycles; done += 20000) { this.m.run(20000); this.runScript(); } }
    else { // whole pictures: one for each picture of a 60 Hz screen, also when the browser is a bit early or late
      this.owed = (this.owed || 0) + cycles / PICTURE;
      const n = this.owed > 0.25 && this.owed < 1.75 ? 1 : Math.max(0, Math.round(this.owed));
      this.m.runPictures(n); this.owed -= (this.m.cycles - before) / PICTURE;
    }
    this.produceAudio();
    if (this.speed < 1) { this.drive?.stop(); this.m.driveMoves.length = 0; }
    else if (this.drive) this.drive.update(this.m, before, (this.m.cycles - before) / CPU_HZ / Math.max(dt / 1000, 0.001)); else this.m.driveMoves.length = 0;
    if (!this.view) this.draw(); else if (this.script) this.view.show();
  }

  draw() {
    const { width, height } = this.m.render(this.image.data, 640, 200);
    this.sctx.putImageData(this.image, 0, 0);
    const c = this.canvas;
    if (c.width !== width * 2) { c.width = width * 2; c.height = 1000; }
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.drawImage(this.small, 0, 0, width, height, 0, 0, c.width, c.height);
  }

  // ---------- sound
  async enableAudio() {
    if (this.audio) { if (this.audio.state === 'suspended') await this.audio.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.audio = new AC();
    await this.audio.audioWorklet.addModule(this.base + 'emulator/audio-worklet.js');
    this.node = new AudioWorkletNode(this.audio, 'speaker');
    this.gain = this.audio.createGain(); this.gain.gain.value = this.muted ? 0 : 0.25;
    this.node.connect(this.gain).connect(this.audio.destination);
    this.audioPos = this.m.cycles; this.m.speakerEvents.length = 0;
    const drive = new DriveSound(this.audio, this.gain); drive.on = this.driveNoise;
    drive.load(this.base + 'emulator/drive.wav').then(() => { this.drive = drive; }, () => {}); // without the file: no noise
  }
  setDriveNoise(on) { this.driveNoise = on; if (this.drive) this.drive.on = on; }
  setMuted(on) { this.muted = on; if (this.gain) this.gain.gain.value = on ? 0 : 0.25; }
  produceAudio() {
    const m = this.m, ev = m.speakerEvents;
    if (!this.node || this.speed !== 1) { ev.length = 0; this.audioPos = m.cycles; return; }
    const rate = this.audio.sampleRate, cps = CPU_HZ / rate;
    const n = Math.floor((m.cycles - this.audioPos) / cps);
    if (n <= 0) return;
    const out = new Float32Array(n);
    // level at audioPos = level before the first pending event
    let level = ev.length ? 1 - ev[1] : m.speaker, e = 0, t = this.audioPos;
    for (let i = 0; i < n; i++) {
      const t1 = t + cps; let high = 0, cur = t;
      while (e < ev.length && ev[e] < t1) { if (level) high += ev[e] - cur; cur = Math.max(cur, ev[e]); level = ev[e + 1]; e += 2; }
      if (level) high += t1 - cur;
      const x = high / cps;
      // DC blocker so that a speaker held high doesn't push the cone forever
      const y = x - this.dc.x + 0.995 * this.dc.y; this.dc.x = x; this.dc.y = y;
      out[i] = y; t = t1;
    }
    ev.splice(0, e);
    this.audioPos = t;
    this.node.port.postMessage(out, [out.buffer]);
  }

  // ---------- keyboard
  key(e) {
    if (e.metaKey) return false;
    let code = KEYMAP[e.key];
    if (code === undefined && e.key.length === 1) code = e.key.charCodeAt(0);
    if (code === undefined || code > 0x7F) return false;
    if (e.ctrlKey && e.key.toLowerCase() === 'c') { this.sendCode(0x03); return true; } // Break, as everywhere else (the Sanyo itself: CLOSE)
    if (e.ctrlKey && /^[a-z]$/i.test(e.key)) { this.m.keyDown(e.key.toLowerCase().charCodeAt(0), true); return true; }
    if (e.shiftKey && /^F([1-5])$/.test(e.key)) code += 5;
    this.m.keyDown(code, false);
    return true;
  }
  type(text) { for (const ch of text) { const c = ch === '\n' ? 0x0D : ch.charCodeAt(0); if (c < 0x80) this.m.keyDown(c, false); } }
  sendCode(code, ctrl = false) { this.m.keyDown(code, ctrl); }
}
