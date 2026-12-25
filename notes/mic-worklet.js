// Averages the microphone down to 16 kHz mono and posts 100 ms blocks.
class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.sum = 0; this.n = 0; this.pos = 0; this.buf = new Float32Array(1600); this.at = 0; this.port.onmessage = () => { this.port.postMessage(this.buf.slice(0, this.at)); this.port.postMessage("end"); this.at = 0; }; }
  process([input]) {
    const ch = input[0]; if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.sum += ch[i]; this.n++; this.pos++;
      if (this.pos >= this.step) {
        this.pos -= this.step; this.buf[this.at++] = this.sum / this.n; this.sum = this.n = 0;
        if (this.at === 1600) { this.port.postMessage(this.buf.slice()); this.at = 0; }
      }
    }
    return true;
  }
}
registerProcessor("mic", Mic);
