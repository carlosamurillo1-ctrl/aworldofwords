// Records in pieces of up to 28 seconds, cut at pauses. Each piece is handed over
// as soon as it is complete, so a crash can lose at most the last piece.
const RATE = 16000;
export class Recorder {
  constructor({ onPiece, onLevel, onProblem }) { Object.assign(this, { onPiece, onLevel, onProblem }); this.blocks = []; this.len = 0; this.quiet = 0; this.loud = 0; this.total = 0; this.paused = false; }
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
    try {
      this.ctx = new AudioContext();
      await this.ctx.audioWorklet.addModule("mic-worklet.js");
      this.node = new AudioWorkletNode(this.ctx, "mic");
      this.ended = new Promise(r => this.node.port.onmessage = e => e.data === "end" ? r() : this.take(e.data));
      this.ctx.createMediaStreamSource(this.stream).connect(this.node);
      this.node.connect(this.ctx.destination); // the node outputs silence; this keeps it running
      await this.ctx.resume();
    } catch (e) { this.release(); throw e; }
    this.stream.getAudioTracks()[0].onended = () => this.onProblem("The microphone was disconnected. Everything up to now is saved.");
    this.ctx.onstatechange = () => { if (this.ctx.state !== "running" && !this.closing) this.onProblem("Another app or call interrupted the microphone. Everything up to now is saved."); };
    try { this.wake = await navigator.wakeLock?.request("screen"); } catch { }
  }
  take(b) {
    if (this.paused || !b.length) return;
    let s = 0; for (const x of b) s += x * x; const rms = Math.sqrt(s / b.length);
    this.onLevel(rms, this.total / RATE);
    this.blocks.push(b); this.len += b.length; this.total += b.length; this.loud = Math.max(this.loud, rms);
    this.quiet = rms < Math.max(0.006, this.loud * 0.12) ? this.quiet + 1 : 0;
    if (this.len >= 28 * RATE || (this.len >= 12 * RATE && this.quiet >= 4)) this.cut();
  }
  cut() {
    if (this.len < RATE / 4) { this.blocks = []; this.len = 0; return; }
    const pcm = new Int16Array(this.len); let at = 0;
    for (const b of this.blocks) for (const x of b) pcm[at++] = Math.max(-1, Math.min(1, x)) * 32767;
    const silent = this.loud < 0.004;
    this.blocks = []; this.len = 0; this.quiet = 0; this.loud = 0;
    this.onPiece(pcm, silent);
  }
  pause(on) { if (on) this.cut(); this.paused = on; }
  async stop() {
    this.closing = true;
    this.node.port.postMessage("flush");
    await Promise.race([this.ended, new Promise(r => setTimeout(r, 500))]);
    this.cut(); this.release();
  }
  release() { this.closing = true; this.stream?.getTracks().forEach(t => t.stop()); this.ctx?.close(); this.wake?.release?.(); }
}
export function wav(pcm) {
  const h = new DataView(new ArrayBuffer(44)), s = (o, t) => [...t].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0))), n = pcm.byteLength;
  s(0, "RIFF"); h.setUint32(4, 36 + n, true); s(8, "WAVEfmt "); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
  h.setUint32(24, RATE, true); h.setUint32(28, RATE * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); s(36, "data"); h.setUint32(40, n, true);
  return new Blob([h, pcm], { type: "audio/wav" });
}
