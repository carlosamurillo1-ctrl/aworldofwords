// Encrypted storage. Everything about clients is AES-GCM encrypted with a random
// key, which is itself encrypted with a key derived from the passcode.
const enc = new TextEncoder(), dec = new TextDecoder(), ITER = 600000;
let db, key;
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function open() {
  if (db) return db;
  const r = indexedDB.open("session-notes", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("kv"); r.result.createObjectStore("docs"); r.result.createObjectStore("audio"); };
  return db = await req(r);
}
// Resolves only when the transaction has committed, so "Saved" means saved.
async function write(store, fn) {
  const tx = (await open()).transaction(store, "readwrite");
  fn(tx);
  return new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(tx.error || new Error("Storage failed")); });
}
const get = async (store, k) => req((await open()).transaction(store).objectStore(store).get(k));
async function rows(store) {
  const o = (await open()).transaction(store).objectStore(store);
  const [k, v] = await Promise.all([req(o.getAllKeys()), req(o.getAll())]);
  return k.map((id, i) => [id, v[i]]);
}
const seal = async (k, bytes) => { const iv = crypto.getRandomValues(new Uint8Array(12)); return { iv, ct: new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, bytes)) }; };
const unseal = async (k, b) => new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.iv }, k, b.ct));
async function derive(pass, salt, iterations) {
  const base = await crypto.subtle.importKey("raw", enc.encode(pass.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
const load = raw => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
async function wrapKey(raw, pass) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt, iter: ITER, ...await seal(await derive(pass, salt, ITER), raw) };
}
async function unwrap(w, pass) {
  try { return await unseal(await derive(pass, w.salt, w.iter), w); } catch { throw new Error("That passcode doesn't match."); }
}
export const exists = async () => !!await get("kv", "wrap");
export async function create(pass) {
  if (await exists()) throw new Error("Notes already exist on this device.");
  const raw = crypto.getRandomValues(new Uint8Array(32)), w = await wrapKey(raw, pass);
  await write("kv", t => t.objectStore("kv").put(w, "wrap")); key = await load(raw);
}
export async function unlock(pass) { key = await load(await unwrap(await get("kv", "wrap"), pass)); }
export const lock = () => { key = null; };
export async function changePass(oldPass, newPass) {
  const w = await wrapKey(await unwrap(await get("kv", "wrap"), oldPass), newPass);
  await write("kv", t => t.objectStore("kv").put(w, "wrap"));
}
const readDocs = async (k, list) => Promise.all(list.map(async ([, b]) => JSON.parse(dec.decode(await unseal(k, b)))));
export const all = async () => readDocs(key, await rows("docs"));
export async function put(doc) { const b = await seal(key, enc.encode(JSON.stringify(doc))); await write("docs", t => t.objectStore("docs").put(b, doc.id)); }
export const del = id => write("docs", t => t.objectStore("docs").delete(id));
export async function putAudio(id, pcm) { const b = await seal(key, new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)); await write("audio", t => t.objectStore("audio").put(b, id)); }
export async function getAudio(id) { const b = await get("audio", id); return b ? new Int16Array((await unseal(key, b)).buffer) : null; }
export const delAudio = ids => write("audio", t => ids.forEach(i => t.objectStore("audio").delete(i)));

const b64 = u => { let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
const un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const pack = b => ({ iv: b64(b.iv), ct: b64(b.ct) }), unpack = b => ({ iv: un64(b.iv), ct: un64(b.ct) });
export async function backup() {
  const w = await get("kv", "wrap");
  return JSON.stringify({ app: "session-notes", v: 1, wrap: { salt: b64(w.salt), iter: w.iter, ...pack(w) }, docs: (await rows("docs")).map(([id, b]) => [id, pack(b)]) });
}
// Merges a backup into the open vault. Newer copies win; a signed note is never replaced by a draft.
export async function restore(text, pass) {
  let f; try { f = JSON.parse(text); } catch { } if (f?.app !== "session-notes" || f.v !== 1) throw new Error("That file isn't a Session Notes backup.");
  const k = await load(await unwrap({ salt: un64(f.wrap.salt), iter: f.wrap.iter, ...unpack(f.wrap) }, pass));
  const incoming = await readDocs(k, f.docs.map(([id, b]) => [id, unpack(b)])), mine = new Map((await all()).map(d => [d.id, d]));
  let n = 0;
  for (const d of incoming) {
    const m = mine.get(d.id);
    if (m && ((m.status === "signed" && d.status !== "signed") || (m.updated >= d.updated && !(d.status === "signed" && m.status !== "signed")))) continue;
    // Audio is not in backups, so nothing is left to transcribe.
    if (d.segs) d.segs = m?.segs || [];
    await put(d); n++;
  }
  return n;
}
