import test from "node:test"; import assert from "node:assert/strict";
import { sortText, classify, splitSentences, goalLine, comparison, missing, noteText } from "../logic.js";
test("sentences keep decimals and abbreviations", () => assert.deepEqual(splitSentences("Mean length was 2.5 words. Dr. Lee called."), ["Mean length was 2.5 words.", "Dr. Lee called."]));
test("sorts dictated sentences", () => {
  for (const [t, s] of [["Mom reported he slept badly.", "S"], ["He produced initial S in 8 out of 10 trials.", "O"], ["He is making steady progress.", "A"], ["Next session we will introduce blends.", "P"], ["I coached mom on modeling two word phrases at home.", "H"], ["La mamá reportó que habla más.", "S"], ["Próxima sesión con frases.", "P"], ["The sky was blue.", null]]) assert.equal(classify(t), s, t);
});
test("spoken headings win and carry across pieces", () => {
  const a = sortText("Subjective. He had 3 out of 5 good days. Plan. Fade cues."); assert.deepEqual(a.lines.map(l => l.sec), ["S", "P"]);
  assert.equal(sortText("Mom said hello.", a.head).lines[0].sec, "P");
  assert.deepEqual(sortText("He got 8 out of 10 words Assessment He is doing well Plan We will fade cues").lines, [{ text: "He got 8 out of 10 words.", sec: "O" }, { text: "He is doing well.", sec: "A" }, { text: "We will fade cues", sec: "P" }]);
  assert.equal(sortText("We made a Plan with mom.").lines.length, 1);
  assert.equal(sortText("Plan is to fade cues.").lines[0].text, "Plan is to fade cues.");
});
const g = { id: "g", text: "Initial /s/ in words" }, c = { name: "A B", program: "sshsp", goals: [g] }, me = { name: "T", title: "SLP" };
const base = { id: "2", attendance: "present", status: "draft", date: "2026-02-02", start: "10:00", end: "10:30", service: "Speech", format: "individual", setting: "School", A: "Progress", P: "Continue", data: { g: { ind: 8, cued: 1, miss: 1, level: "minimal", cues: ["verbal"] } } };
test("goal data is counted correctly", () => assert.equal(goalLine(g, base.data.g), "Goal: Initial /s/ in words. 8/10 correct independently (80%). 9/10 correct when minimal verbal cues are included (90%)."));
test("compares with the most recent earlier session only", () => {
  const mk = (id, date, ind) => ({ ...base, id, date, data: { g: { ind, miss: 10 - ind } } });
  assert.match(comparison(base, [g], [mk("0", "2026-01-01", 1), mk("1", "2026-01-20", 6), mk("3", "2026-03-01", 9)]), /from 60% to 80% since 1\/20\/2026/);
});
test("required items", () => {
  const ids = (s, cl = c) => missing(s, cl, me).map(x => x.id);
  assert.deepEqual(ids(base), []);
  assert.deepEqual(ids({ ...base, setting: "", end: "09:00", format: "group", groupSize: "1", A: " " }), ["end", "groupSize", "setting", "A"]);
  assert.deepEqual(ids(base, { ...c, program: "ei" }), ["caregiver", "S"]);
  assert.deepEqual(ids({ ...base, attendance: "absent", A: "" }), ["absentReason"]);
});
test("text note marks drafts, group size and telehealth", () => { const t = noteText({ ...base, format: "group", groupSize: "3", remote: true }, c, me, []); for (const x of ["Group of 3", "telehealth", "10:00 AM to 10:30 AM (30 minutes)", "DRAFT - NOT SIGNED"]) assert.ok(t.includes(x), x); });
