// Pure note logic: no DOM, no storage. Tested by tests/logic.test.mjs.
export const SECTIONS = { S: "Subjective", O: "Objective", A: "Assessment", P: "Plan", H: "Home program / caregiver coaching" };
export const PROGRAMS = { sshsp: "School / preschool Medicaid (SSHSP)", ei: "Early Intervention (EI)", private: "Private pay / other" };
export const LEVELS = ["minimal", "moderate", "maximal"];
export const CUES = ["verbal", "visual", "tactile", "gestural", "model"];

const strip = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function splitSentences(text) {
  // Decimals and common abbreviations must not end a sentence.
  const safe = text.replace(/\b(Dr|Mr|Mrs|Ms|vs|min|approx)\./gi, "$1\u0001").replace(/(\d)\.(\d)/g, "$1\u0001$2");
  return (safe.match(/[^.!?]+[.!?]*["”']?/g) || []).map(s => s.replace(/\u0001/g, ".").trim()).filter(s => /[\p{L}\p{N}]/u.test(s));
}

const HEADS = [
  ["S", /^(subjective|subjetivo)\b[\s:,.\-]*/i], ["O", /^(objective|objetivo)\b[\s:,.\-]*/i],
  ["A", /^(assessment|evaluacion|evaluación|analysis)\b[\s:,.\-]*/i], ["P", /^plan\b(?!\s+(is|to|es)\b)[\s:,.\-]*/i],
  ["H", /^(home program|home practice|homework|caregiver coaching|tarea|programa en casa)\b[\s:,.\-]*/i],
];
const RULES = [
  ["H", /\b(home (practice|program)|homework|at home,? (practice|work)|practice at home|coached|showed (mom|dad|the parent|the caregiver)|taught (mom|dad|the parent|the caregiver)|practicar en casa|tarea)\b/],
  ["P", /\b(next (session|visit|week|time)|continue (to|with|targeting|therapy|working|current)|plan (is )?to|will (target|continue|introduce|increase|decrease|fade|work|focus|probe|begin)|recommend\w*|proxima sesion|continuar\w*|vamos a|recomiendo)\b/],
  ["S", /\b((mom|mother|dad|father|parent|caregiver|teacher|grandm\w+|guardian|nanny|aide) (said|reports?|reported|states?|stated|shared|noted|mentioned|says|told|expressed)|per (mom|dad|parent|teacher|caregiver)|according to|arrived|came in|slept|was (tired|happy|sick|excited|upset|alert|cooperative)|mood|la (mama|madre|maestra) (dijo|dice|reporto|informo|comento)|el papa (dijo|reporto)|llego)\b/],
  ["O", /(\d+\s*(%|percent|por ciento|out of|of|\/|de)\s*\d*|\b(trials?|accura\w+|opportunit\w+|cues?|cueing|prompts?|imitat\w+|produced|labeled|labelled|requested|identified|answered|followed|used (his|her|their) (device|aac)|intentos|precision|produjo|senal\w*|imito)\b)/],
  ["A", /\b(progress\w*|improv\w+|demonstrat\w+|difficulty|continues to (show|present|have|need|require)|regress\w+|benefit\w*|responded well|emerging|mastered|met (the |this |his |her |their )?goal|strength\w*|skilled|progreso|mejor\w*|dificultad)\b/],
];
export function classify(sentence) {
  const s = strip(sentence);
  // A measured result is objective even when the wording also sounds like progress.
  for (const [sec, re] of RULES) if (re.test(s)) return sec;
  return null;
}
// Sorts dictated text. A spoken heading ("Objective. ...") rules until the next one.
export function sortText(text, head = null) {
  const lines = [];
  // Speech-to-text often drops the full stops around a spoken heading: "... ten words Assessment He is ...".
  text = text.replace(/([\p{L}\p{N}%,;])\s+(Subjective|Objective|Assessment|Plan|Home [Pp]rogram|Subjetivo|Objetivo|Evaluación)[.:,]?\s+(?=\p{Lu})/gu, "$1. $2. ");
  for (let s of splitSentences(text)) {
    const h = HEADS.find(([, re]) => re.test(s));
    if (h) { head = h[0]; s = s.replace(h[1], "").trim(); if (!/[\p{L}\p{N}]/u.test(s)) continue; s = s[0].toUpperCase() + s.slice(1); }
    lines.push({ text: s, sec: head || classify(s) });
  }
  return { lines, head };
}

export function stats(d) {
  const ind = d?.ind || 0, cued = d?.cued || 0, miss = d?.miss || 0, total = ind + cued + miss;
  return { ind, cued, miss, total, indPct: total ? Math.round(ind / total * 100) : null, allPct: total ? Math.round((ind + cued) / total * 100) : null };
}
const end = s => /[.!?]$/.test(s) ? s : s + ".";
export function goalLine(goal, d) {
  const s = stats(d); if (!s.total && !d?.note) return "";
  let out = "Goal: " + end(goal.text);
  if (s.total) {
    out += ` ${s.ind}/${s.total} correct independently (${s.indPct}%).`;
    if (s.cued) {
      const c = d.cues || [];
      const how = [d.level, c.length ? c.join("/") : ""].filter(Boolean).join(" ");
      out += ` ${s.ind + s.cued}/${s.total} correct when ${how ? how + " " : ""}cues are included (${s.allPct}%).`;
    }
  }
  if (d.note) out += " " + end(d.note.trim());
  return out;
}
export const objectiveData = (session, goals) => goals.map(g => goalLine(g, session.data?.[g.id])).filter(Boolean).join("\n");

// Facts only: states the change in the numbers and never interprets it.
export function comparison(session, goals, earlier) {
  const past = earlier.filter(s => s.id !== session.id && s.attendance === "present" && (s.date + s.start) < (session.date + session.start)).sort((a, b) => (b.date + b.start).localeCompare(a.date + a.start));
  return goals.map(g => {
    const now = stats(session.data?.[g.id]); if (!now.total) return "";
    const p = past.find(s => stats(s.data?.[g.id]).total); if (!p) return "";
    const was = stats(p.data[g.id]), diff = now.indPct - was.indPct;
    return `${end(g.text)} Independent accuracy ${diff ? (diff > 0 ? "increased" : "decreased") + ` from ${was.indPct}% to ${now.indPct}%` : `unchanged at ${now.indPct}%`} since ${fmtDate(p.date)}.`;
  }).filter(Boolean).join("\n");
}
export const fmtDate = d => { if (!d) return ""; const [y, m, day] = d.split("-"); return `${+m}/${+day}/${y}`; };
export const fmtTime = t => { if (!t) return ""; const [h, m] = t.split(":"); return `${(+h % 12) || 12}:${m} ${+h < 12 ? "AM" : "PM"}`; };
export function minutes(s) { if (!s.start || !s.end) return null; const f = t => +t.slice(0, 2) * 60 + +t.slice(3); return f(s.end) - f(s.start); }

export function missing(s, c, me) {
  const out = [], need = (ok, id, msg) => { if (!ok) out.push({ id, msg }); };
  const t = x => (x || "").trim();
  need(t(c.name), "client", "Client's full name");
  need(s.date, "date", "Session date");
  need(t(me.name) && t(me.title), "settings", "Your name, title and credentials (Settings)");
  if (s.attendance !== "present") { need(t(s.absentReason), "absentReason", "Reason the session was missed"); return out; }
  need(s.start && s.end, "start", "Start and end time");
  if (s.start && s.end) need(minutes(s) > 0, "end", "End time must be after the start time");
  need(t(s.service), "service", "Specific type of service");
  need(s.format === "individual" || +s.groupSize >= 2, "groupSize", "Actual group size (2 or more)");
  need(t(s.setting), "setting", "Setting where the service took place");
  need(t(s.O) || objectiveData(s, c.goals || []), "O", "Objective: what the client did, with data");
  need(t(s.A), "A", "Assessment: progress made during this session");
  need(t(s.P), "P", "Plan for the next session");
  if (c.program === "ei") {
    need(t(s.caregiver), "caregiver", "Parent or caregiver name and relationship, for their signature");
    need(t(s.S) || t(s.H), "S", "Caregiver report or coaching (Subjective or Home program)");
  }
  return out;
}

export function noteParts(s, c, all) {
  const join = (...x) => x.map(v => (v || "").trim()).filter(Boolean).join("\n");
  const goals = c.goals || [];
  if (s.attendance !== "present") return [["Attendance", `Session not held. ${s.attendance === "absent" ? "Client absent" : "Cancelled"}: ${s.absentReason || ""}`]];
  return [
    [SECTIONS.S, s.S], [SECTIONS.O, join(s.activity && "Activities and materials: " + end(s.activity.trim()), objectiveData(s, goals), s.O)],
    [SECTIONS.A, join(s.A, s.compare ?? comparison(s, goals, all))], [SECTIONS.P, s.P], [SECTIONS.H, s.H],
  ].map(([h, v]) => [h, (v || "").trim()]).filter(([, v]) => v);
}
export function noteFacts(s, c) {
  const n = minutes(s), here = s.attendance === "present";
  return [
    ["Client", c.name], ["Date of birth", fmtDate(c.dob)], ["ID / authorization", c.ref], ["Diagnosis (ICD-10)", c.dx],
    ["Program", PROGRAMS[c.program]], ["Date of service", fmtDate(s.date)],
    ["Time", here && s.start && s.end ? `${fmtTime(s.start)} to ${fmtTime(s.end)} (${n} minutes)` : ""],
    ["Service", s.service], ["CPT code", here ? s.cpt : ""],
    ["Format", here ? (s.format === "group" ? `Group of ${s.groupSize || "?"}` : "Individual") : ""],
    ["Setting", here ? [s.setting, s.remote ? "service provided remotely (telehealth)" : ""].filter(Boolean).join("; ") : ""],
    ["Language of session", here ? s.lang : ""], ["Others present", here ? s.present : ""], ["Parent / caregiver", s.caregiver],
  ].filter(([, v]) => v);
}
export function noteText(s, c, me, all) {
  const out = [me.practice, "SPEECH-LANGUAGE THERAPY SESSION NOTE", ""].filter((x, i) => i || x);
  noteFacts(s, c).forEach(([k, v]) => out.push(`${k}: ${v}`));
  noteParts(s, c, all).forEach(([h, v]) => out.push("", h.toUpperCase(), v));
  out.push("", s.status === "signed" ? `Electronically signed by ${s.signature} on ${s.signedAt}` : "DRAFT - NOT SIGNED");
  (s.addenda || []).forEach(a => out.push("", `ADDENDUM (${a.at}, ${a.by})`, a.text));
  return out.join("\n");
}
