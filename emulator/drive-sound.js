// The sound of the floppy drive: a motor, single head steps and a long rattle, cut from recordings by
// scripts/build-drive-sounds.py and played whenever the emulated controller moves the head.
import { CPU_HZ } from './mbc555.js';

const MOTOR = [0, 1.2], START = [1.22, 0.25], RATTLE = [1.49, 0.18];
const STEPS = Array.from({ length: 9 }, (_, i) => [1.69 + i * 0.15, 0.13]);
const STEP_TIME = 0.006;   // a drive of this kind needs about 6 ms per track
const MOTOR_OFF = 0.6;     // seconds without a command before the motor stops
const MIN_GAP = 0.045;     // when the emulator runs faster than real time, do not pile up the clicks

export class DriveSound {
  constructor(audio, out) { this.audio = audio; this.out = audio.createGain(); this.out.connect(out); this.motor = null; this.free = 0; this.quietAt = 0; this.last = -1; this.played = { step: 0, rattle: 0, motor: 0 }; }
  async load(url) { this.buffer = await this.audio.decodeAudioData(await (await fetch(url)).arrayBuffer()); }
  set on(v) { this.out.gain.value = v ? 1 : 0; }

  play([offset, length], when, gain = 1, max = length) {
    const s = this.audio.createBufferSource(), g = this.audio.createGain(); s.buffer = this.buffer;
    g.gain.setValueAtTime(gain, when);
    if (max < length) { g.gain.setValueAtTime(gain, when + max); g.gain.linearRampToValueAtTime(0, when + max + 0.03); }
    s.connect(g).connect(this.out); s.start(when, offset, Math.min(length, max + 0.03));
  }
  startMotor(t) {
    this.play(START, t); this.played.motor++;
    const s = this.audio.createBufferSource(), g = this.audio.createGain();
    s.buffer = this.buffer; s.loop = true; s.loopStart = MOTOR[0]; s.loopEnd = MOTOR[0] + MOTOR[1];
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.2);
    s.connect(g).connect(this.out); s.start(t, MOTOR[0]); this.motor = { s, g };
  }
  stopMotor(t) {
    const { s, g } = this.motor; this.motor = null;
    g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, 0.08); s.stop(t + 0.6);
  }
  stop() { if (this.motor) this.stopMotor(this.audio.currentTime); }

  /** Called once per picture: `m` is the machine, `from` the cycle count at the previous picture. */
  update(m, from, speed) {
    const moves = m.driveMoves.splice(0), now = this.audio.currentTime;
    if (!this.buffer || this.audio.state !== 'running') return;
    if (m.driveUsedAt >= from) {
      this.quietAt = now + MOTOR_OFF;
      if (!this.motor) this.startMotor(now);
    } else if (this.motor && now > this.quietAt) this.stopMotor(now);
    for (const [cycle, tracks] of moves) {
      const t = Math.max(now + 0.02 + Math.max(0, cycle - from) / CPU_HZ / speed, this.free);
      if (t > now + 0.25) continue; // too far behind: let it go
      if (tracks > 3) { // a long way: the steps melt together
        const len = Math.min(RATTLE[1], tracks * STEP_TIME + 0.03); this.play(RATTLE, t, 1, len); this.free = t + len + 0.03; this.played.rattle++;
      } else {
        for (let i = 0; i < tracks; i++) { let k; do k = Math.floor(Math.random() * STEPS.length); while (k === this.last); this.last = k; this.play(STEPS[k], t + i * STEP_TIME, 0.9 + Math.random() * 0.2); }
        this.free = t + MIN_GAP; this.played.step++;
      }
    }
  }
}
