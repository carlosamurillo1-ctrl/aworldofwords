import * as V from "./vault.js";
import { Recorder, wav } from "./recorder.js";
import { SECTIONS, PROGRAMS, LEVELS, CUES, sortText, stats, objectiveData, comparison, missing, noteParts, noteFacts, noteText, fmtDate, fmtTime, minutes } from "./logic.js";

const $ = (s, r = document) => r.querySelector(s), app = $("#app"), dlg = $("#dlg");
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const uid = () => crypto.randomUUID();
const pad = n => String(n).padStart(2, "0"), today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, clock = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const stamp = () => new Date().toLocaleString("en-US", { dateStyle: "short", timeStyle: "short" });
const SERVICES = ["Speech-language therapy", "Bilingual speech-language therapy", "AAC therapy", "Feeding / swallowing therapy", "Speech-language evaluation", "Parent / caregiver training"];
const SETTINGS = ["Home", "School", "Preschool / daycare", "Clinic / office", "Community", "Other"];
const CPT = ["", "92507 - individual treatment", "92508 - group treatment", "92526 - swallowing / feeding treatment", "92609 - speech-generating device therapy", "92521 - fluency evaluation", "92522 - speech sound evaluation", "92523 - speech sound and language evaluation", "92524 - voice evaluation", "Other - see billing record"];
const MODES = { en: "I'm speaking English", es: "I'm speaking Spanish (write Spanish)", "es-en": "I'm speaking Spanish (write English)" };

let docs = new Map(), view = { name: "home" }, me, rec = null, recInfo = null, toastT, idleAt = Date.now();
const clients = () => [...docs.values()].filter(d => d.type === "client").sort((a, b) => a.name.localeCompare(b.name));
const sessions = cid => [...docs.values()].filter(d => d.type === "session" && (!cid || d.clientId === cid)).sort((a, b) => (b.date + b.start).localeCompare(a.date + a.start));
const S = () => docs.get(view.id), C = s => s.client || docs.get(s.clientId), signer = s => s.me || me;
const toast = t => { $("#toast").textContent = t; clearTimeout(toastT); toastT = setTimeout(() => $("#toast").textContent = "", 5000); };

// ---------- saving ----------
const timers = new Map(); let chain = Promise.resolve();
function save(d, now) {
  d.updated = Date.now(); docs.set(d.id, d); clearTimeout(timers.get(d.id));
  const go = () => { timers.delete(d.id); return chain = chain.then(() => V.put(d)).then(() => { const e = $("#saved"); if (e) e.textContent = "Saved on this device"; }, e => { toast("NOT SAVED: " + e.message + ". Copy your note before closing."); throw e; }).catch(e => { chain = Promise.resolve(); if (now) throw e; }); };
  if (now) return go();
  const e = $("#saved"); if (e) e.textContent = "Saving…"; timers.set(d.id, setTimeout(go, 400));
}
const flush = async () => { for (const id of [...timers.keys()]) if (docs.has(id)) await save(docs.get(id), true); await chain; };

// ---------- speech to text ----------
let worker, busy = null, model = { state: "idle" };
function pump() {
  if (busy || model.state === "failed" || !me) return;
  for (const s of sessions().reverse()) { const g = s.status === "draft" && s.segs?.find(g => g.state === "wait"); if (g) return run(s, g); }
}
async function run(s, g) {
  busy = g.id;
  try {
    const pcm = await V.getAudio(g.id);
    if (!pcm) { g.state = "gone"; save(s); busy = null; return pump(); }
    if (!worker) {
      worker = new Worker("speech-worker.js", { type: "module" }); if (model.state === "idle") model = { state: "loading" };
      worker.onmessage = e => heard(e.data); worker.onerror = () => heard({ id: busy, error: "could not start", load: true });
    }
    worker.postMessage({ id: g.id, pcm, mode: g.mode, model: me.model || "onnx-community/whisper-base" });
  } catch { busy = null; g.state = "error"; save(s); }
  drawQueue();
}
function heard(m) {
  if (m.total) { model = { state: "loading", pct: Math.round(m.progress / m.total * 100) }; return drawQueue(); }
  if (m.ready) { model = { state: "ready" }; return drawQueue(); }
  if (!me) return;
  const s = sessions().find(x => x.segs?.some(g => g.id === m.id)), g = s?.segs.find(g => g.id === m.id);
  busy = null;
  if (m.error && m.load) { model = { state: "failed", why: m.error }; worker?.terminate(); worker = null; return drawQueue(); }
  if (g && g.state === "wait" && s.status === "draft") {
    if (m.error) g.state = "error";
    else {
      g.state = "done";
      if (g.target) { append(s, g.target, m.text); } else {
        const r = sortText(m.text, g.kind === "dictate" ? s.head : null); if (g.kind === "dictate") s.head = r.head;
        (s.lines ||= []).push(...r.lines.map(l => ({ id: uid(), segId: g.id, kind: g.kind, text: l.text, sec: l.sec })));
      }
    }
    save(s);
    if (view.id === s.id) { drawLines(); drawCheck(); }
  }
  drawQueue(); pump();
}
function append(s, sec, text) {
  if (!text) return;
  s[sec] = [(s[sec] || "").trimEnd(), text].filter(Boolean).join(" ");
  const el = view.id === s.id && $(`[data-f="${sec}"]`); if (el) el.value = s[sec];
}

// ---------- recording ----------
async function record(kind, target) {
  if (rec) return;
  const s = S(), mode = $("#mode")?.value || "en"; me.mode = mode; save(me); s.head = null;
  recInfo = { sid: s.id, kind, target, t: 0, pending: [] };
  const r = rec = new Recorder({
    onLevel: (v, t) => { recInfo.t = t; const m = $(".meter i"), c = $(".time"); if (m) m.style.width = Math.min(100, v * 500) + "%"; if (c) c.textContent = `${Math.floor(t / 60)}:${pad(Math.floor(t % 60))}`; },
    onPiece: (pcm, silent) => recInfo.pending.push((async () => {
      const g = { id: uid(), kind, target, mode, at: clock(), secs: Math.round(pcm.length / 16000), state: silent ? "quiet" : "wait" };
      try { await V.putAudio(g.id, pcm); (s.segs ||= []).push(g); await save(s, true); drawQueue(); pump(); }
      catch (e) { toast("Recording could not be saved: " + e.message); stopRec(); }
    })()),
    onProblem: m => { toast(m); stopRec(); },
  });
  try { await r.start(); } catch (e) { rec = null; recInfo = null; return toast(e.name === "NotAllowedError" ? "The microphone is blocked. Allow it for this site in your browser settings, then try again." : "The microphone could not start: " + e.message); }
  if (kind === "session" && !s.start) { s.start = clock(); save(s); }
  draw();
}
async function stopRec() {
  if (!rec || recInfo.stopping) return; recInfo.stopping = true;
  const s = docs.get(recInfo.sid); await rec.stop(); await Promise.all(recInfo.pending);
  if (recInfo.kind === "session" && !s.end) { s.end = clock(); save(s); }
  rec = null; recInfo = null; idleAt = Date.now(); draw(); pump();
}

// ---------- small dialogs ----------
function ask(html, onOk) {
  dlg.innerHTML = `<form method="dialog">${html}<p class="err" role="alert"></p><div class="row"><button class="main" value="ok">${esc(ask.ok || "OK")}</button><button value="no" formnovalidate>Cancel</button></div></form>`; ask.ok = null;
  const f = $("form", dlg);
  f.onsubmit = async e => {
    e.preventDefault(); if (e.submitter?.value === "no") return dlg.close();
    try { e.submitter && (e.submitter.disabled = true); if (await onOk(Object.fromEntries(new FormData(f)), f) !== false) dlg.close(); } catch (x) { $(".err", f).textContent = x.message; } finally { e.submitter && (e.submitter.disabled = false); }
  };
  dlg.showModal();
}
const confirmBox = (title, body, ok, fn) => { ask.ok = ok; ask(`<h2>${esc(title)}</h2><p>${esc(body)}</p>`, fn); };
const field = (label, name, value = "", attrs = "") => `<label>${esc(label)}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const opts = (list, v) => list.map(o => { const [k, l] = Array.isArray(o) ? o : [o, o || "Not specified"]; return `<option value="${esc(k)}" ${k === (v ?? "") ? "selected" : ""}>${esc(l)}</option>`; }).join("");

// ---------- lock screen ----------
async function lockScreen(msg = "") {
  const has = await V.exists();
  app.innerHTML = `<div class="lock"><h1>Session Notes</h1><form class="card" id="lockf">
  ${has ? `<p>Enter your passcode to open your notes.</p>` : `<p>Record or dictate, then finish a detailed SOAP note. Client information is encrypted and stays on this device.</p>`}
  <label>${has ? "Passcode" : "Create a passcode (at least 8 characters)"}<input id="pass" type="password" autocomplete="${has ? "current" : "new"}-password" minlength="${has ? 1 : 8}" required autofocus></label>
  ${has ? "" : `<label>Type it again<input id="pass2" type="password" autocomplete="new-password" required></label><p class="note-warn small"><b>Write this passcode down somewhere safe.</b> Nobody can reset it, and without it the notes can't be opened.</p>`}
  <p class="err" role="alert">${esc(msg)}</p><button class="main">${has ? "Unlock" : "Create"}</button></form></div>`;
  $("#lockf").onsubmit = async e => {
    e.preventDefault(); const b = $("button", e.target), p = $("#pass").value; b.disabled = true;
    try {
      if (!has && p !== $("#pass2").value) throw new Error("The two passcodes don't match.");
      await (has ? V.unlock(p) : V.create(p)); await openVault();
    } catch (x) { $(".err").textContent = x.message; b.disabled = false; }
  };
}
async function openVault() {
  docs = new Map((await V.all()).map(d => [d.id, d]));
  me = docs.get("me") || { id: "me", type: "me", practice: "A World of Words Speech and Language Therapy L.L.C." };
  navigator.storage?.persist?.(); idleAt = Date.now(); view = { name: me.name ? "home" : "settings" }; draw(); pump();
}
async function lockNow() {
  if (rec) return toast("Stop the recording first."); await flush();
  worker?.terminate(); worker = null; busy = null; model = { state: "idle" }; docs = new Map(); me = null; V.lock(); if (dlg.open) dlg.close(); dlg.innerHTML = ""; $("#print").innerHTML = ""; lockScreen();
}

// ---------- screens ----------
const go = (name, id) => { view = { name, id }; draw(); scrollTo(0, 0); };
function draw() {
  if (!me) return;
  const y = scrollY;
  app.innerHTML = `<header><b>Session Notes</b><button data-act="home">Clients</button><button data-act="settings">Settings</button><button data-act="lock">Lock</button></header><main>${{ home, client, session, settings }[view.name]()}</main>
  ${rec ? `<div class="rec"><span>${recInfo.kind === "session" ? "Recording session" : "Dictating" + (recInfo.target ? ": " + SECTIONS[recInfo.target] : "")}</span><span class="time">0:00</span><span class="meter"><i></i></span>${recInfo.kind === "session" ? `<button data-act="pause">${rec.paused ? "Resume" : "Pause"}</button>` : ""}<button class="stop" data-act="stop">Stop</button></div>` : ""}`;
  if (view.name === "session") { drawGoals(); drawQueue(); drawLines(); drawCheck(); }
  scrollTo(0, y);
}
const sessItem = (s, who) => `<button class="item" data-act="open" data-id="${s.id}"><span><b>${esc(who ? C(s).name : fmtDate(s.date))}</b>${who ? fmtDate(s.date) + ", " : ""}${esc(fmtTime(s.start) || "no time yet")}</span><span class="tag ${s.status}">${s.status === "signed" ? "Signed" : "Draft"}</span></button>`;
function home() {
  const drafts = sessions().filter(s => s.status === "draft"), cs = clients().filter(c => !c.archived), days = me.backup ? Math.floor((Date.now() - me.backup) / 864e5) : null;
  const signed = sessions().some(s => s.status === "signed");
  return `${signed && (days === null || days >= 7) ? `<p class="note-warn row between"><span>${days === null ? "Your notes have never been backed up." : `Last backup was ${days} days ago.`} They exist only on this device.</span><button data-act="backup">Back up now</button></p>` : ""}
  ${drafts.length ? `<section class="card"><h2>Notes to finish</h2>${drafts.map(s => sessItem(s, true)).join("")}</section>` : ""}
  <section class="card"><div class="row between"><h1>Clients</h1><button class="main" data-act="newclient">Add client</button></div>
  ${cs.length ? cs.map(c => `<button class="item" data-act="client" data-id="${c.id}"><span><b>${esc(c.name)}</b><span class="dim">${esc(PROGRAMS[c.program])}</span></span><span class="dim small">${sessions(c.id)[0] ? "Last note " + fmtDate(sessions(c.id)[0].date) : "No notes yet"}</span></button>`).join("") : `<p class="dim">Add your first client and their goals. Then each session starts with the form already filled in.</p>`}
  ${clients().some(c => c.archived) ? `<details><summary>Discharged clients</summary>${clients().filter(c => c.archived).map(c => `<button class="item" data-act="client" data-id="${c.id}"><b>${esc(c.name)}</b></button>`).join("")}</details>` : ""}</section>`;
}
function client() {
  const c = docs.get(view.id), list = sessions(c.id);
  return `<div class="row between"><div><h1>${esc(c.name)}</h1><p class="dim">${[PROGRAMS[c.program], c.dob && "born " + fmtDate(c.dob), c.dx].filter(Boolean).map(esc).join(" · ")}</p></div><div class="row"><button data-act="editclient">Edit details and goals</button><button class="main" data-act="newsession">Start a session note</button></div></div>
  <section class="card"><h2>Goals</h2>${(c.goals || []).filter(g => !g.done).map(g => { const pts = [...list].reverse().map(s => stats(s.data?.[g.id])).filter(x => x.total).slice(-6); return `<div class="goal"><b>${esc(g.text)}</b><span class="dim small">${pts.length ? "Independent accuracy, oldest to newest: " + pts.map(p => p.indPct + "%").join(", ") : "No data yet"}</span></div>`; }).join("") || `<p class="dim">No goals yet. Add them from the IEP, IFSP or treatment plan so you can count trials.</p>`}</section>
  <section class="card"><h2>Notes</h2>${list.map(s => sessItem(s)).join("") || `<p class="dim">No notes yet.</p>`}</section>`;
}
function settings() {
  return `<section class="card"><h1>${me.name ? "Settings" : "First, tell us who signs the notes"}</h1><form id="setf" class="card" style="border:0;padding:0">
  <div class="grid">${field("Your full name", "name", me.name, "required")}${field("Title and credentials", "title", me.title, 'required placeholder="Speech-Language Pathologist, M.S., CCC-SLP"')}${field("License / NPI number (optional)", "license", me.license)}${field("Practice name", "practice", me.practice)}</div>
  <label>Speech-to-text accuracy<select name="model">${opts([["onnx-community/whisper-base", "Standard (about 80 MB, faster)"], ["onnx-community/whisper-small", "Higher (about 250 MB, slower; use a computer)"]], me.model || "onnx-community/whisper-base")}</select></label>
  <button class="main">Save</button></form></section>
  <section class="card"><h2>Backup</h2><p>Notes live only in this browser. If the device is lost or browser data is cleared, a backup is the only copy. The file is encrypted with your passcode and doesn't include audio.</p><div class="row"><button class="main" data-act="backup">Save a backup file</button><button data-act="restore">Restore from a backup</button><button data-act="passcode">Change passcode</button></div></section>
  <section class="card"><h2>How your recordings are handled</h2><p>Speech becomes text on this device; audio is never uploaded. The first time, the app downloads a speech model from Hugging Face, so be online once. Audio and transcripts are deleted when you sign the note. The app locks after 10 minutes without use.</p><p>Encryption here doesn't by itself make a practice HIPAA compliant. Keep a passcode on the device, get permission before recording a session, and follow your agency's or school's policy.</p></section>`;
}
const dis = s => s.status === "signed" ? "disabled" : "";
function session() {
  const s = S(), c = C(s), d = dis(s), here = s.attendance === "present";
  const f = (label, k, type = "text", extra = "") => `<label>${label}<input data-f="${k}" id="f-${k}" type="${type}" value="${esc(s[k])}" ${extra} ${d}></label>`;
  const sel = (label, k, list) => `<label>${label}<select data-f="${k}" id="f-${k}" ${d}>${opts(list, s[k])}</select></label>`;
  const area = (k, hint) => `<div><div class="row between"><label for="f-${k}"><h3>${SECTIONS[k]}</h3></label>${d ? "" : `<button class="link" data-act="mic" data-sec="${k}" ${rec ? "disabled" : ""}>Dictate here</button>`}</div>${k === "O" ? `<p class="auto" id="autoO" hidden></p>` : k === "A" ? `<p class="auto" id="autoA" hidden></p>` : ""}<textarea data-f="${k}" id="f-${k}" placeholder="${esc(hint)}" ${d}>${esc(s[k])}</textarea></div>`;
  return `<div class="row between"><div><h1>${esc(c.name)}</h1><p class="dim">${fmtDate(s.date)} · <span id="saved">${s.status === "signed" ? `Signed ${esc(s.signedAt)}` : "Saved on this device"}</span></p></div><div class="row"><button data-act="client" data-id="${s.clientId}">All notes</button>${d ? "" : `<button data-act="groupcopy">Copy details to another student</button><button data-act="discard">Delete draft</button>`}</div></div>
  <section class="card"><h2>Session details</h2><div class="grid">
    ${sel("Attendance", "attendance", [["present", "Session held"], ["absent", "Client absent"], ["cancelled", "Cancelled"]])}${f("Date", "date", "date")}
    ${here ? `${f("Start time", "start", "time")}${f("End time", "end", "time")}${sel("Type of service", "service", SERVICES)}${sel("Individual or group", "format", [["individual", "Individual"], ["group", "Group"]])}${s.format === "group" ? f("Actual group size", "groupSize", "number", 'min="2" max="30" inputmode="numeric"') : ""}${sel("Setting", "setting", ["", ...SETTINGS])}${sel("CPT code", "cpt", CPT)}${sel("Language of session", "lang", ["", "English", "Spanish", "English and Spanish"])}${f("Others present", "present")}${f("Parent / caregiver and relationship", "caregiver")}` : f("Reason", "absentReason")}</div>
    ${here ? `<label class="check"><input type="checkbox" data-f="remote" ${s.remote ? "checked" : ""} ${d}>Service was provided remotely (telehealth)</label>${f("Activities and materials", "activity", "text", 'placeholder="Example: picture cards, bubbles, shared book reading"')}` : ""}</section>
  ${here ? `<div class="cols"><div>
    <section class="card"><h2>Goal data</h2><div id="goals"></div></section>
    ${d ? "" : `<section class="card"><h2>Record</h2><label>Language<select id="mode">${opts(Object.entries(MODES), me.mode || "en")}</select></label>
    <div class="row"><button class="main" data-act="dictate" ${rec ? "disabled" : ""}>Dictate my summary</button><button data-act="recsession" ${rec ? "disabled" : ""}>Record the session</button></div>
    <p class="dim small">Dictating a two-minute summary right after the session gives the best notes. Say "Subjective", "Objective", "Assessment", "Plan" or "Home program" to choose where the next sentences go.</p><div id="queue"></div><div id="lines"></div></section>`}
  </div><section class="card"><h2>SOAP note</h2>
    ${area("S", "Caregiver, teacher or client report; mood, attention, participation; changes since last visit")}${area("O", "What you observed: responses, examples of words or sounds, supports used, behavior")}${area("A", "Progress during this session, what helped, what remains difficult, why skilled therapy is needed")}${area("P", "Next targets, changes to cues or approach, frequency")}${area("H", "What the caregiver practiced or was shown; what to do at home")}
  </section></div>` : ""}
  <section class="card" id="check"></section>`;
}
function drawGoals() {
  const s = S(), box = $("#goals"); if (!box) return; const d = dis(s), gs = (C(s).goals || []).filter(g => !g.done || s.data?.[g.id]);
  box.innerHTML = gs.map(g => { const x = s.data?.[g.id] || {}, t = stats(x);
    return `<div class="goal" data-goal="${g.id}"><b>${esc(g.text)}</b><div class="tally"><button class="y" data-act="tick" data-k="ind" ${d}><strong>${t.ind}</strong>Correct alone</button><button class="c" data-act="tick" data-k="cued" ${d}><strong>${t.cued}</strong>Correct with cue</button><button class="n" data-act="tick" data-k="miss" ${d}><strong>${t.miss}</strong>Incorrect</button></div>
    <div class="row between small"><span>${t.total ? `${t.total} trials · ${t.indPct}% alone · ${t.allPct}% with cues included` : "Tap once for each trial"}</span>${d ? "" : `<button class="link" data-act="undo" ${x.log?.length ? "" : "disabled"}>Undo</button>`}</div>
    ${t.cued ? `<div class="chips" aria-label="Cue level">${LEVELS.map(l => `<button data-act="level" data-v="${l}" aria-pressed="${x.level === l}" ${d}>${l}</button>`).join("")}</div><div class="chips" aria-label="Type of cue">${CUES.map(l => `<button data-act="cue" data-v="${l}" aria-pressed="${!!x.cues?.includes(l)}" ${d}>${l}</button>`).join("")}</div>` : ""}
    <input data-gnote aria-label="Detail for this goal" placeholder="Detail, such as target words or error pattern" value="${esc(x.note)}" ${d}></div>`; }).join("") || `<p class="dim">This client has no goals yet. Add them on the client page to count trials here.</p>`;
  drawAuto();
}
function drawAuto() {
  const s = S(), gs = C(s).goals || [];
  for (const [id, t] of [["autoO", objectiveData(s, gs)], ["autoA", s.compare ?? comparison(s, gs, sessions(s.clientId))]]) { const e = $("#" + id); if (e) { e.hidden = !t; e.textContent = t ? "Included automatically:\n" + t : ""; } }
}
function drawQueue() {
  const box = $("#queue"); if (!box || view.name !== "session") return; const segs = S().segs || [], w = segs.filter(g => g.state === "wait").length, bad = segs.filter(g => g.state === "error").length, q = segs.filter(g => g.state === "quiet").length;
  box.innerHTML = [w && model.state === "loading" ? `<p class="auto">Getting the speech model ready${model.pct ? `: ${model.pct}%` : "…"} This download happens once.</p>` : "",
    w && model.state === "ready" ? `<p class="auto">Turning speech into text: ${w} piece${w > 1 ? "s" : ""} left. You can keep working.</p>` : "",
    model.state === "failed" ? `<p class="note-warn">Speech-to-text couldn't start. Your recording is saved. Check your internet connection and try again, or type the note.</p><button data-act="retry">Try again</button>` : "",
    bad ? `<p class="note-warn">${bad} piece${bad > 1 ? "s" : ""} couldn't be transcribed.</p><button data-act="retry">Try again</button>` : "",
    q ? `<p class="dim small">${q} piece${q > 1 ? "s were" : " was"} too quiet to transcribe.</p>` : "",
    segs.length ? `<details><summary>Listen to recordings</summary><div class="chips">${segs.filter(g => g.state !== "gone").map(g => `<button data-act="play" data-id="${g.id}">${fmtTime(g.at)}, ${g.secs} sec</button>`).join("")}</div></details>` : ""].join("");
  drawCheck();
}
function drawLines() {
  const box = $("#lines"); if (!box) return; const L = S().lines || [], n = L.filter(l => l.sec && !l.used && l.kind === "dictate").length;
  if (!L.length) return box.innerHTML = "";
  box.innerHTML = `<div class="row between"><h3>What was said</h3>${n ? `<button class="main" data-act="addall">Add ${n} sorted sentence${n > 1 ? "s" : ""} to note</button>` : ""}</div><p class="dim small">Check the wording; speech-to-text makes mistakes, especially with children's speech and names. ${L.some(l => l.kind === "session") ? "From a session recording, tap a letter to use only the sentences you want." : "Tap a letter to change where a sentence goes."}</p>
  ${L.map(l => `<div class="line ${l.used ? "used" : ""}" data-line="${l.id}"><span>${esc(l.text)}${l.used ? ` <span class="tag">In ${SECTIONS[l.used]}</span>` : ""}</span>${l.used ? "" : `<div class="sec">${Object.keys(SECTIONS).map(k => `<button data-act="sec" data-k="${k}" aria-label="${SECTIONS[k]}" title="${SECTIONS[k]}" aria-pressed="${l.kind === "dictate" && l.sec === k}">${k === "H" ? "Home" : k}</button>`).join("")}<button class="link" data-act="dropline">Remove</button></div>`}</div>`).join("")}`;
}
function drawCheck() {
  const box = $("#check"); if (!box || view.name !== "session") return; const s = S(), c = C(s);
  const copy = `<div class="row"><button data-act="copy">Copy whole note</button>${s.attendance === "present" ? noteParts(s, c, sessions(s.clientId)).map(([h], i) => `<button data-act="copysec" data-i="${i}">Copy ${esc(h.split(" ")[0])}</button>`).join("") : ""}<button data-act="print">Print or save PDF</button></div>`;
  if (s.status === "signed") return box.innerHTML = `<h2>Signed note</h2><p>Electronically signed by ${esc(s.signature)} on ${esc(s.signedAt)}. A signed note can't be changed; add a dated addendum instead.</p>${(s.addenda || []).map(a => `<p class="auto">Addendum, ${esc(a.at)}, ${esc(a.by)}: ${esc(a.text)}</p>`).join("")}${copy}<div><button data-act="addendum">Add an addendum</button></div>`;
  const m = missing(s, c, me), w = (s.segs || []).filter(g => g.state === "wait").length, unused = (s.lines || []).filter(l => l.kind === "dictate" && !l.used).length;
  box.innerHTML = `<h2>Check and sign</h2>${m.length ? `<p>${m.length} required item${m.length > 1 ? "s" : ""} still missing:</p><ul class="miss">${m.map(x => `<li><button data-act="fix" data-id="${x.id}">${esc(x.msg)}</button></li>`).join("")}</ul>` : `<p><b>All required items are filled in.</b> Read the note once more before signing.</p>`}
  ${w ? `<p class="note-warn">${model.state === "failed" ? "Some recordings were never turned into text. Signing deletes them, so listen first." : "Speech is still being turned into text."}</p>` : ""}${unused ? `<p class="note-warn">${unused} dictated sentence${unused > 1 ? "s aren't" : " isn't"} in the note yet.</p>` : ""}<div><button class="main" data-act="sign" ${m.length || (w && model.state !== "failed") || rec ? "disabled" : ""}>Sign note</button></div><p class="dim small">Copy each section into your other SOAP app, or keep a PDF.</p>${copy}`;
}
function clientForm(c) {
  const g = (c?.goals || []);
  ask.ok = "Save";
  ask(`<h2>${c ? "Edit client" : "Add client"}</h2>${field("Full name", "name", c?.name, "required")}<label>Program (sets which items are required)<select name="program">${opts(Object.entries(PROGRAMS), c?.program || "private")}</select></label>
  <div class="grid">${field("Date of birth", "dob", c?.dob, 'type="date"')}${field("Diagnosis code (ICD-10)", "dx", c?.dx)}${field("ID or authorization number", "ref", c?.ref)}</div>
  <label>Goals, one per line<textarea name="goals" rows="6" placeholder="Will produce initial /s/ in words with 80% accuracy">${esc(g.filter(x => !x.done).map(x => x.text).join("\n"))}</textarea></label>
  ${c ? `<label class="check"><input type="checkbox" name="archived" ${c.archived ? "checked" : ""}>Discharged (hide from the main list, keep the records)</label>` : ""}`, async v => {
    if (!v.name.trim()) throw new Error("Enter the client's name.");
    // Unchanged wording keeps its data. A reworded line in the same place is the same goal.
    const texts = v.goals.split("\n").map(t => t.trim()).filter(Boolean), active = g.filter(x => !x.done), used = new Set();
    const match = texts.map(t => { const m = active.find(x => x.text === t && !used.has(x.id)); if (m) used.add(m.id); return m; });
    const goals = texts.map((t, i) => { let m = match[i]; if (!m && texts.length === active.length && !used.has(active[i].id)) { m = active[i]; used.add(m.id); } return { id: m?.id || uid(), text: t }; });
    const kept = g.filter(x => !used.has(x.id)).map(x => ({ ...x, done: true }));
    const d = { ...(c || { id: uid(), type: "client" }), name: v.name.trim(), program: v.program, dob: v.dob, dx: v.dx.trim(), ref: v.ref.trim(), archived: !!v.archived, goals: [...goals, ...kept] };
    await save(d, true); go("client", d.id);
  });
}
function newSession(cid, from) {
  const last = from || sessions(cid)[0] || {}, keep = {};
  for (const k of ["service", "cpt", "format", "groupSize", "setting", "remote", "lang", ...(from ? ["date", "start", "end", "activity", "present"] : ["caregiver"])]) keep[k] = last[k];
  const s = { id: uid(), type: "session", clientId: cid, status: "draft", attendance: "present", service: SERVICES[0], format: "individual", date: today(), start: from ? "" : clock(), end: "", data: {}, ...JSON.parse(JSON.stringify(keep)) };
  if (from) { s.S = s.O = s.A = s.P = s.H = ""; }
  save(s); go("session", s.id);
}
function printNote(s) {
  const c = C(s), m = signer(s);
  $("#print").innerHTML = `<p>${esc(m.practice)}</p><h1>Speech-Language Therapy Session Note</h1><table>${noteFacts(s, c).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table>${noteParts(s, c, sessions(s.clientId)).map(([h, v]) => `<h2>${esc(h)}</h2><p>${esc(v)}</p>`).join("")}
  ${(s.addenda || []).map(a => `<h2>Addendum, ${esc(a.at)}, ${esc(a.by)}</h2><p>${esc(a.text)}</p>`).join("")}<div class="sign">${s.status === "signed" ? `Electronically signed by ${esc(s.signature)} on ${esc(s.signedAt)}` : "<b>DRAFT - NOT SIGNED</b>"}<p>Provider signature, title, credentials and date${m.name ? ` (${esc([m.name, m.title, m.license].filter(Boolean).join(", "))})` : ""}</p>${c.program === "ei" ? `<p>Parent / caregiver signature, relationship and date${s.caregiver ? ` (${esc(s.caregiver)})` : ""}</p>` : `<p>Supervising clinician signature, credentials and date (if required)</p>`}</div>`;
  print();
}
const copyText = async t => { try { await navigator.clipboard.writeText(t); toast("Copied. Paste it into your other app."); } catch { toast("Copying was blocked by the browser."); } };
const download = (text, name) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
let player;

const acts = {
  home: () => go("home"), settings: () => go("settings"), lock: lockNow, newclient: () => clientForm(), editclient: () => clientForm(docs.get(view.id)),
  client: b => go("client", b.dataset.id), open: b => go("session", b.dataset.id), newsession: () => newSession(view.id),
  dictate: () => record("dictate"), mic: b => record("dictate", b.dataset.sec), stop: stopRec,
  pause: () => { rec.pause(!rec.paused); draw(); },
  recsession() {
    const s = S(); if (s.consent) return record("session");
    ask.ok = "Start recording";
    ask(`<h2>Permission to record</h2><p>A session recording captures the client's voice. Confirm permission before you start.</p>${field("Who gave permission", "by", s.caregiver || "", 'required placeholder="Name and relationship"')}<label class="check"><input type="checkbox" required>They know the session is being recorded to write the note, and that the audio is deleted when the note is signed.</label>`, v => { if (!v.by.trim()) throw new Error("Enter who gave permission."); s.consent = { by: v.by.trim(), at: stamp() }; save(s); record("session"); });
  },
  retry() { const s = S(); (s.segs || []).forEach(g => { if (g.state === "error") g.state = "wait"; }); save(s); model = { state: worker ? "ready" : "idle" }; drawQueue(); pump(); },
  async play(b) { const pcm = await V.getAudio(b.dataset.id); if (!pcm) return toast("That recording is no longer on this device."); player?.pause(); if (player) URL.revokeObjectURL(player.src); player = new Audio(URL.createObjectURL(wav(pcm))); player.play(); },
  tick(b) { const s = S(), id = b.closest("[data-goal]").dataset.goal, x = (s.data ||= {})[id] ||= {}; x[b.dataset.k] = (x[b.dataset.k] || 0) + 1; (x.log ||= []).push(b.dataset.k); save(s); drawGoals(); drawCheck(); $(`[data-goal="${id}"] [data-k="${b.dataset.k}"]`).focus(); },
  undo(b) { const s = S(), x = s.data[b.closest("[data-goal]").dataset.goal], k = x.log.pop(); x[k]--; save(s); drawGoals(); drawCheck(); },
  level(b) { const s = S(), x = s.data[b.closest("[data-goal]").dataset.goal]; x.level = x.level === b.dataset.v ? "" : b.dataset.v; save(s); drawGoals(); },
  cue(b) { const s = S(), x = s.data[b.closest("[data-goal]").dataset.goal], v = b.dataset.v; x.cues = x.cues?.includes(v) ? x.cues.filter(c => c !== v) : [...(x.cues || []), v]; save(s); drawGoals(); },
  sec(b) { const s = S(), l = s.lines.find(l => l.id === b.closest("[data-line]").dataset.line); l.sec = b.dataset.k; if (l.kind === "session") { append(s, l.sec, l.text); l.used = l.sec; } save(s); drawLines(); drawCheck(); },
  dropline(b) { const s = S(), id = b.closest("[data-line]").dataset.line; s.lines = s.lines.filter(l => l.id !== id); save(s); drawLines(); drawCheck(); },
  addall() { const s = S(); for (const l of s.lines) if (l.kind === "dictate" && l.sec && !l.used) { append(s, l.sec, l.text); l.used = l.sec; } save(s); drawLines(); drawCheck(); },
  fix(b) { const id = b.dataset.id; if (id === "settings") return go("settings"); if (id === "client") return go("client", S().clientId); const e = $("#f-" + id); e?.scrollIntoView({ block: "center" }); e?.focus({ preventScroll: true }); },
  copy() { const s = S(); copyText(noteText(s, C(s), signer(s), sessions(s.clientId))); },
  copysec(b) { const s = S(); copyText(noteParts(s, C(s), sessions(s.clientId))[b.dataset.i][1]); },
  print: () => printNote(S()),
  sign() {
    const s = S(), c = C(s), n = minutes(s); ask.ok = "Sign and lock";
    ask(`<h2>Sign this note</h2><p>${esc(c.name)}, ${fmtDate(s.date)}${s.attendance === "present" ? `, ${n} minutes` : ""}. After signing, the note can't be edited, and its audio and transcript are deleted.</p>${field("Type your full name to sign", "sig", "", `required autocomplete="off" placeholder="${esc(me.name)}"`)}<label class="check"><input type="checkbox" required>I provided this service and this note is accurate.</label>`, async v => {
      if (v.sig.trim().toLowerCase() !== me.name.trim().toLowerCase()) throw new Error(`Type your name as it appears in Settings: ${me.name}`);
      if (missing(s, c, me).length) throw new Error("A required item is missing.");
      const ids = (s.segs || []).map(g => g.id), signed = structuredClone(s);
      Object.assign(signed, { compare: comparison(s, c.goals || [], sessions(s.clientId)), client: structuredClone(c), me: { name: me.name, title: me.title, license: me.license, practice: me.practice }, status: "signed", signedAt: stamp(), signature: [me.name, me.title, me.license].filter(Boolean).join(", "), segs: [], lines: [] });
      clearTimeout(timers.get(s.id)); timers.delete(s.id);
      try { await save(signed, true); } catch (e) { docs.set(s.id, s); throw e; }
      await V.delAudio(ids); draw(); toast("Signed and locked.");
    });
  },
  addendum() { const s = S(); ask.ok = "Add and sign"; ask(`<h2>Addendum</h2><p>This is added below the signed note with today's date and your name.</p><label>Text<textarea name="t" required></textarea></label>`, async v => { if (!v.t.trim()) throw new Error("Enter the addendum."); (s.addenda ||= []).push({ text: v.t.trim(), at: stamp(), by: [me.name, me.title].join(", ") }); await save(s, true); draw(); }); },
  discard() { if (rec) return toast("Stop the recording first."); const s = S(); confirmBox("Delete this draft?", "The draft, its recordings and its transcript will be erased. This can't be undone.", "Delete draft", async () => { clearTimeout(timers.get(s.id)); timers.delete(s.id); await chain; await V.del(s.id); await V.delAudio((s.segs || []).map(g => g.id)); docs.delete(s.id); go("client", s.clientId); }); },
  groupcopy() { const s = S(), others = clients().filter(c => c.id !== s.clientId && !c.archived); if (!others.length) return toast("Add the other student as a client first."); ask.ok = "Create note"; ask(`<h2>Same session, another student</h2><p>Copies the date, times, setting and activities. Goal data and the written note start blank, because each student needs their own.</p><label>Student<select name="id">${opts(others.map(c => [c.id, c.name]))}</select></label>`, v => newSession(v.id, s)); },
  async backup() { await flush(); const t = await V.backup(); download(t, `session-notes-backup-${today()}.json`); me.backup = Date.now(); save(me); toast("Backup downloaded. Keep it somewhere safe, off this device."); if (view.name === "home") draw(); },
  restore() { ask.ok = "Restore"; ask(`<h2>Restore from a backup</h2><p>Adds the backup's notes to this device. Newer notes already here are kept.</p><label>Backup file<input type="file" name="file" accept=".json,application/json" required></label>${field("Passcode used when the backup was made", "pass", "", 'type="password" required')}`, async v => { await flush(); const n = await V.restore(await v.file.text(), v.pass); await openVault(); toast(`Restored ${n} record${n === 1 ? "" : "s"}.`); }); },
  passcode() { ask.ok = "Change passcode"; ask(`<h2>Change passcode</h2>${field("Current passcode", "a", "", 'type="password" required')}${field("New passcode (at least 8 characters)", "b", "", 'type="password" minlength="8" required')}${field("New passcode again", "c", "", 'type="password" required')}<p class="small">Backups made earlier still open with the old passcode.</p>`, async v => { if (v.b.length < 8) throw new Error("Use at least 8 characters."); if (v.b !== v.c) throw new Error("The new passcodes don't match."); await V.changePass(v.a, v.b); toast("Passcode changed."); }); },
};
app.addEventListener("click", async e => { const b = e.target.closest("[data-act]"); if (b && !b.disabled) try { await acts[b.dataset.act](b); } catch (x) { console.error(x); toast("Something went wrong: " + x.message); } });
app.addEventListener("input", e => {
  const t = e.target; if (view.name !== "session" || !me) return; const s = S(); if (s.status === "signed") return;
  if (t.dataset.f) { s[t.dataset.f] = t.type === "checkbox" ? t.checked : t.value; if (t.dataset.f === "attendance" || t.dataset.f === "format") { save(s); draw(); return $("#f-" + t.dataset.f).focus(); } }
  else if ("gnote" in t.dataset) ((s.data ||= {})[t.closest("[data-goal]").dataset.goal] ||= {}).note = t.value;
  else return;
  save(s); drawAuto(); drawCheck();
});
app.addEventListener("submit", async e => { if (e.target.id !== "setf") return; e.preventDefault(); const first = !me.name, old = me.model; Object.assign(me, Object.fromEntries(new FormData(e.target))); if (!me.name.trim() || !me.title.trim()) return toast("Enter your name and credentials."); if (old !== me.model && model.state === "failed") model = { state: "idle" }; await save(me, true); toast("Settings saved."); if (first) go("home"); pump(); });
for (const ev of ["pointerdown", "keydown"]) addEventListener(ev, () => idleAt = Date.now(), true);
setInterval(() => { if (me && !rec && Date.now() - idleAt > 6e5) lockNow(); }, 15000);
document.addEventListener("visibilitychange", () => { if (!me) return; if (document.hidden) flush().catch(() => {}); else if (!rec && Date.now() - idleAt > 6e5) lockNow(); });
addEventListener("beforeunload", e => { if (rec || timers.size) e.preventDefault(); });

// The service worker adds the isolation headers, so the first visit reloads once before anything is typed.
async function boot() {
  if (!window.isSecureContext || !crypto.subtle) return app.innerHTML = `<p class="boot">Open this page over https to use it.</p>`;
  if ("serviceWorker" in navigator) try {
    await navigator.serviceWorker.register("sw.js");
    if (!crossOriginIsolated && !sessionStorage.sw) { await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(r, 20000))]); sessionStorage.sw = 1; return location.reload(); }
  } catch { }
  lockScreen();
}
boot();
