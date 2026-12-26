// Plays the speaker samples produced by the emulator (pushed in chunks through the port).
class SpeakerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(48000); this.r = 0; this.w = 0; this.count = 0; this.last = 0;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d === 'flush') { this.r = this.w = this.count = 0; return; }
      for (let i = 0; i < d.length; i++) {
        if (this.count >= this.buf.length) break;
        this.buf[this.w] = d[i]; this.w = (this.w + 1) % this.buf.length; this.count++;
      }
    };
  }
  process(_inputs, outputs) {
    const out = outputs[0][0];
    for (let i = 0; i < out.length; i++) {
      if (this.count > 0) { this.last = this.buf[this.r]; this.r = (this.r + 1) % this.buf.length; this.count--; }
      else this.last *= 0.995; // underrun: fade out instead of clicking
      out[i] = this.last;
    }
    // keep latency bounded: drop samples if we're more than ~250 ms behind
    const max = sampleRate * 0.25;
    if (this.count > max) { const drop = this.count - max; this.r = (this.r + drop) % this.buf.length; this.count -= drop; }
    return true;
  }
}
registerProcessor('speaker', SpeakerProcessor);
