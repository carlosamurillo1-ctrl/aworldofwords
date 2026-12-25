// Speech to text, on this device. Only the speech model is downloaded; audio is never sent.
import { pipeline, env } from "./vendor/transformers.min.js";
env.allowLocalModels = false;
env.backends.onnx.wasm.wasmPaths = new URL("vendor/", self.location.href).href;
let asr, loaded;
self.onmessage = async ({ data: { id, pcm, mode, model } }) => {
  try {
    if (loaded !== model) {
      await asr?.dispose(); asr = null; loaded = null;
      const files = {};
      asr = await pipeline("automatic-speech-recognition", model, { dtype: "q8", device: "wasm", progress_callback: p => {
        if (p.status !== "progress" || !p.total) return;
        files[p.file] = [p.loaded, p.total];
        const v = Object.values(files); postMessage({ progress: v.reduce((a, x) => a + x[0], 0), total: v.reduce((a, x) => a + x[1], 0) });
      } });
      loaded = model;
    }
    postMessage({ ready: true });
    const f = new Float32Array(pcm.length); for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 32768;
    const r = await asr(f, { language: mode === "en" ? "english" : "spanish", task: mode === "es-en" ? "translate" : "transcribe", max_new_tokens: 220 });
    postMessage({ id, text: r.text.replace(/\[[^\]]*\]|\([^)]*\)|♪/g, " ").replace(/\s+/g, " ").trim() });
  } catch (e) { postMessage({ id, error: String(e?.message || e), load: loaded !== model }); }
};
