const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

/* ================= Storage (atomic file write; point DATA_DIR at a persistent disk when deploying) ================= */
const DATA_DIR = process.env.DATA_DIR || __dirname;
const FILE = path.join(DATA_DIR, "data.json");
let db = { users: [], requirements: [], notifications: [], secret: crypto.randomBytes(32).toString("hex") };
try { if (fs.existsSync(FILE)) db = { ...db, ...JSON.parse(fs.readFileSync(FILE, "utf8")) }; } catch (e) { console.error("Could not load data.json:", e.message); }
let timer = null;
function flush() { try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(FILE + ".tmp", JSON.stringify(db)); fs.renameSync(FILE + ".tmp", FILE); } catch (e) { console.error("Save failed:", e.message); } }
const save = () => { clearTimeout(timer); timer = setTimeout(flush, 50); };
["SIGTERM", "SIGINT"].forEach(s => process.on(s, () => { flush(); process.exit(0); }));
flush();

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "50kb" }));
app.get("/sw.js", (req, res) => { res.set("Cache-Control", "no-cache"); res.sendFile(path.join(__dirname, "public", "sw.js")); });
app.use(express.static(path.join(__dirname, "public")));

const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const DAY = 864e5;

/* ================= Auth: scrypt password hashes + signed HttpOnly session cookie ================= */
const sign = p => crypto.createHmac("sha256", db.secret).update(p).digest("hex");
function hashPw(pw) { const salt = crypto.randomBytes(16); return salt.toString("hex") + ":" + crypto.scryptSync(pw, salt, 64).toString("hex"); }
function checkPw(pw, stored) {
  const [s, h] = String(stored).split(":");
  const calc = crypto.scryptSync(pw, Buffer.from(s, "hex"), 64), real = Buffer.from(h, "hex");
  return calc.length === real.length && crypto.timingSafeEqual(calc, real);
}
function setSession(req, res, uid) {
  const payload = uid + "." + (Date.now() + 14 * DAY);
  res.setHeader("Set-Cookie", `sid=${payload}.${sign(payload)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${14 * 86400}${req.secure ? "; Secure" : ""}`);
}
app.use((req, res, next) => {
  const m = /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie || "");
  if (m) {
    const [uid, exp, sig] = m[1].split(".");
    const ok = sig && sig.length === 64 && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(uid + "." + exp)));
    if (ok && +exp > Date.now()) req.user = db.users.find(u => u.id === +uid);
  }
  next();
});
const need = (req, res, next) => (req.user ? next() : bad(res, "Please log in.", 401));
const hits = new Map();
const limited = (req, res, next) => {
  const k = req.ip, h = hits.get(k) || { n: 0, t: Date.now() + 15 * 60e3 };
  if (Date.now() > h.t) { h.n = 0; h.t = Date.now() + 15 * 60e3; }
  if (++h.n > 20) return bad(res, "Too many attempts. Try again in a few minutes.", 429);
  hits.set(k, h); next();
};
const pub = u => ({ id: u.id, name: u.name, email: u.email });
const nameOf = id => (db.users.find(u => u.id === id) || {}).name || "Someone";

app.post("/api/register", limited, (req, res) => {
  const name = String(req.body.name || "").trim(), email = String(req.body.email || "").trim().toLowerCase(), pw = String(req.body.password || "");
  if (name.length < 2 || name.length > 40) return bad(res, "Name must be 2 to 40 characters.");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad(res, "Enter a valid email.");
  if (pw.length < 8) return bad(res, "Password must be at least 8 characters.");
  if (db.users.some(u => u.email === email)) return bad(res, "That email is already registered.");
  const u = { id: Math.max(0, ...db.users.map(x => x.id)) + 1, name, email, hash: hashPw(pw), createdAt: Date.now() };
  db.users.push(u); save(); setSession(req, res, u.id);
  res.status(201).json(pub(u));
});
app.post("/api/login", limited, (req, res) => {
  const u = db.users.find(x => x.email === String(req.body.email || "").trim().toLowerCase());
  if (!u || !checkPw(String(req.body.password || ""), u.hash)) return bad(res, "Wrong email or password.", 401);
  setSession(req, res, u.id); res.json(pub(u));
});
app.post("/api/logout", (req, res) => { res.setHeader("Set-Cookie", "sid=; HttpOnly; Path=/; Max-Age=0"); res.json({ ok: true }); });
app.get("/api/me", need, (req, res) => res.json(pub(req.user)));

/* ================= Notifications ================= */
function notify(userId, text, rid, oid, kind = "info") {
  if (kind === "chat") { // merge repeated chat pings for the same thread
    const ex = db.notifications.find(n => n.userId === userId && !n.read && n.kind === "chat" && n.oid === oid && n.rid === rid);
    if (ex) { ex.text = text; ex.at = Date.now(); return; }
  }
  db.notifications.push({ id: Math.max(0, ...db.notifications.map(n => n.id)) + 1, userId, text, rid, oid: oid || null, kind, at: Date.now(), read: false });
  if (db.notifications.length > 3000) db.notifications.splice(0, 500);
}
app.get("/api/notifications", need, (req, res) => {
  const mine = db.notifications.filter(n => n.userId === req.user.id).sort((a, b) => b.at - a.at);
  res.json({ unread: mine.filter(n => !n.read).length, items: mine.slice(0, 30) });
});
app.post("/api/notifications/read", need, (req, res) => {
  const ids = req.body.ids;
  db.notifications.forEach(n => { if (n.userId === req.user.id && (req.body.all || (ids || []).includes(n.id))) n.read = true; });
  save(); res.json({ ok: true });
});

/* ================= Scoring (Flex-Zone, True Cost, Delivery Risk) ================= */
const words = s => new Set((s || "").toLowerCase().match(/[a-z]{4,}/g) || []);
const DEFAULT_W = { budget: 30, time: 25, relevance: 25, reliability: 20 };
const live = r => r.offers.filter(o => !o.withdrawn);
function curve(v, ideal, max) {
  if (v <= ideal) return 100;
  if (v <= max) { const t = (v - ideal) / (max - ideal), s = t * t * (3 - 2 * t); return 100 - 60 * s; }
  return Math.max(0, 40 * (1 - (v - max) / (0.25 * max)));
}
function stats(uid) {
  let jobs = 0, ontime = 0, active = 0;
  for (const r of db.requirements) {
    const o = r.selected && r.offers.find(x => x.id === r.selected);
    if (!o || o.providerId !== uid) continue;
    if (r.delivery) { jobs++; if (r.delivery === "ontime") ontime++; } else active++;
  }
  return { jobs, onTimeRate: jobs ? ontime / jobs : null, active };
}
function riskOf(r, o) {
  const st = stats(o.providerId), why = [], t = o.days / r.daysMax;
  const tight = Math.min(60, Math.round(Math.max(0, t - 0.5) * 60)) * 0.6;
  if (t > 0.8) why.push("tight deadline");
  let hist = 12;
  if (st.jobs) { hist = Math.round((1 - st.onTimeRate) * 40); if (hist >= 10) why.push(`${Math.round(st.onTimeRate * 100)}% on-time record`); } else why.push("no track record yet");
  const load = Math.min(20, st.active * 6);
  if (load) why.push(`${st.active} active job(s)`);
  return { risk: Math.round(Math.min(95, tight + hist + load)), riskWhy: why };
}
function scoreOffer(r, o) {
  const missing = r.checklist.filter(c => !o.answers[c]);
  const trueCost = Math.round(o.price * (1 + missing.length * 0.12));
  const budget = Math.round(curve(trueCost, r.budgetIdeal, r.budgetMax)), time = Math.round(curve(o.days, r.daysIdeal, r.daysMax));
  const coverage = r.checklist.length ? 1 - missing.length / r.checklist.length : 1;
  const rw = words(r.title + " " + r.description), ow = words(o.message);
  let hit = 0; rw.forEach(w => ow.has(w) && hit++);
  const keyword = rw.size ? Math.min(1, hit / Math.min(rw.size, 5)) : 0.5;
  const relevance = Math.round(100 * (0.7 * coverage + 0.3 * keyword));
  const rk = riskOf(r, o);
  return { ...o, missing, trueCost, risk: rk.risk, riskWhy: rk.riskWhy, scores: { budget, time, relevance, reliability: 100 - rk.risk } };
}
const fit = s => Math.round((s.budget * DEFAULT_W.budget + s.time * DEFAULT_W.time + s.relevance * DEFAULT_W.relevance + s.reliability * DEFAULT_W.reliability) / 100);
function fitBand(r) {
  let price = 0, days = 0;
  for (let p = 1; p <= r.budgetMax * 1.3; p++) if (curve(p, r.budgetIdeal, r.budgetMax) >= 75) price = p;
  for (let d = 1; d <= r.daysMax * 1.3; d++) if (curve(d, r.daysIdeal, r.daysMax) >= 75) days = d;
  return { price, days };
}

/* ================= Clarity Score ================= */
const TEMPLATES = {
  Design: [["Source / vector files", /vector|source|file|format/], ["2 revisions", /revision/], ["Commercial license", /licen/], ["Brand colour guidance", /colou?r|palette/]],
  Tutoring: [["Free trial class", /trial/], ["Weekly progress report", /progress|report/], ["Study material included", /material|notes/], ["Make-up for missed classes", /make-?up|missed|resched/]],
  "Home repair": [["Spare parts included", /spare|parts/], ["7-day warranty", /warrant/], ["Visit charge included", /visit|charge/], ["Cleanup after work", /clean/]],
  Development: [["Source code handover", /source|code|repo/], ["Bug-fix support", /bug|support/], ["Documentation", /doc/], ["Deployment included", /deploy|host/]],
  Other: [["Written quote", /quote|written/], ["Warranty / guarantee", /warrant|guarante/], ["Revisions / support", /revision|support/]]
};
function clarity({ category, description, checklist }) {
  const text = ((description || "") + " " + (checklist || []).join(" ")).toLowerCase(), tpl = TEMPLATES[category] || TEMPLATES.Other;
  const questions = tpl.filter(([, re]) => !re.test(text)).map(([q]) => q);
  let score = 100 - questions.length * Math.round(60 / tpl.length);
  const wc = (description || "").trim().split(/\s+/).filter(Boolean).length;
  if (wc < 8) score -= 25; else if (wc < 15) score -= 10;
  if ((checklist || []).length < 2) score -= 10;
  return { score: Math.max(5, Math.min(100, score)), questions };
}
app.post("/api/clarity", need, (req, res) => res.json(clarity(req.body)));

/* ================= Requirements ================= */
function find(id) {
  const r = db.requirements.find(x => x.id === +id);
  if (r && r.status === "open" && Date.now() > r.closesAt) { r.status = "expired"; notify(r.owner, `"${r.title}" stopped accepting offers (time ran out). You can extend it.`, r.id); save(); }
  return r;
}
const isOwner = (r, u) => r.owner === u.id;
function summary(r, u) {
  const mine = r.offers.find(o => o.providerId === u.id);
  const base = { questions: r.questions || [], closesAt: r.closesAt, offerCount: live(r).length };
  if (isOwner(r, u)) return { ...r, ...base, isOwner: true, offers: undefined, ownerName: nameOf(r.owner) };
  return { id: r.id, ownerName: nameOf(r.owner), title: r.title, category: r.category, description: r.description, checklist: r.checklist,
    daysMax: r.daysMax, status: r.status, isOwner: false, fitBand: fitBand(r), ...base,
    hasBid: !!mine && !mine.withdrawn, won: !!mine && r.selected === mine.id };
}
app.get("/api/requirements", need, (req, res) => res.json(db.requirements.map(r => (find(r.id), summary(r, req.user)))));

app.post("/api/requirements", need, (req, res) => {
  const { title, category, description, budgetIdeal, budgetMax, daysIdeal, daysMax, closesInDays, checklist } = req.body;
  if (!title?.trim() || !category) return bad(res, "Title and category are required.");
  if (!(+budgetIdeal > 0)) return bad(res, "Ideal budget must be a positive number.");
  if (!(+budgetMax >= +budgetIdeal)) return bad(res, "Absolute max budget must be at least the ideal budget.");
  if (!(+daysIdeal >= 1)) return bad(res, "Ideal delivery must be at least 1 day.");
  if (!(+daysMax >= +daysIdeal)) return bad(res, "Hard-stop day must be at least the ideal day.");
  const cd = +closesInDays || 7;
  if (cd < 1 || cd > 60) return bad(res, "Accept offers for 1 to 60 days.");
  const cl = (checklist || []).map(s => String(s).trim()).filter(Boolean).slice(0, 6);
  const r = { id: Math.max(0, ...db.requirements.map(x => x.id)) + 1, owner: req.user.id, title: title.trim().slice(0, 120), category,
    description: String(description || "").trim().slice(0, 1500), budgetIdeal: +budgetIdeal, budgetMax: +budgetMax, daysIdeal: +daysIdeal, daysMax: +daysMax,
    checklist: cl, clarity: clarity({ category, description, checklist: cl }).score, createdAt: Date.now(), closesAt: Date.now() + cd * DAY,
    status: "open", shortlist: [], selected: null, passport: null, delivery: null, questions: [], offers: [] };
  db.requirements.push(r); save();
  res.status(201).json(summary(r, req.user));
});

app.get("/api/requirements/:id", need, (req, res) => {
  const r = find(req.params.id);
  if (!r) return bad(res, "Requirement not found.", 404);
  if (isOwner(r, req.user)) return res.json({ ...summary(r, req.user), offers: live(r).map(o => ({ ...scoreOffer(r, o), providerName: nameOf(o.providerId) })) });
  const m = r.offers.find(o => o.providerId === req.user.id);
  const sc = m && scoreOffer(r, m);
  res.json({ ...summary(r, req.user), mine: m ? { ...sc, fit: fit(sc.scores), withdrawn: !!m.withdrawn } : null });
});

app.post("/api/requirements/:id/preview", need, (req, res) => {
  const r = find(req.params.id);
  if (!r) return bad(res, "Requirement not found.", 404);
  const { price, days, message, answers } = req.body;
  if (!(+price > 0) || !(+days >= 1)) return res.json({ ready: false });
  const s = scoreOffer(r, { providerId: req.user.id, price: +price, days: +days, message: message || "", answers: answers || {} });
  const tips = [];
  if (s.missing.length) tips.push(`Answer "${s.missing[0]}"${s.missing.length > 1 ? ` and ${s.missing.length - 1} more` : ""}: unanswered items add est. ${s.missing.length * 12}% to your real cost.`);
  if (s.scores.budget < 70) tips.push("Your all-in cost is outside the buyer's strong-fit price band.");
  if (s.scores.time < 70) tips.push("Your delivery time is outside the buyer's comfort zone.");
  if (s.risk >= 35) tips.push(`Delivery risk looks high (${s.riskWhy.join(", ")}).`);
  res.json({ ready: true, fit: fit(s.scores), scores: s.scores, trueCost: s.trueCost, risk: s.risk, tips });
});

const ownerOnly = (req, res) => {
  const r = find(req.params.id);
  if (!r) { bad(res, "Requirement not found.", 404); return null; }
  if (!isOwner(r, req.user)) { bad(res, "Only the requirement owner can do this.", 403); return null; }
  return r;
};

// cancel / extend
app.post("/api/requirements/:id/cancel", need, (req, res) => {
  const r = ownerOnly(req, res); if (!r) return;
  if (r.selected) return bad(res, "An offer is already selected.");
  if (r.status === "cancelled") return bad(res, "Already cancelled.");
  r.status = "cancelled";
  live(r).forEach(o => notify(o.providerId, `"${r.title}" was cancelled by the buyer.`, r.id));
  save(); res.json({ ok: true });
});
app.post("/api/requirements/:id/extend", need, (req, res) => {
  const r = ownerOnly(req, res); if (!r) return;
  const d = +req.body.days;
  if (r.selected || r.status === "cancelled") return bad(res, "This requirement can't be reopened.");
  if (!(d >= 1 && d <= 60)) return bad(res, "Choose 1 to 60 days.");
  r.closesAt = Date.now() + d * DAY; r.status = "open";
  live(r).forEach(o => notify(o.providerId, `"${r.title}" is open again for ${d} more day(s).`, r.id));
  save(); res.json({ ok: true });
});

/* ---- offers: submit / edit / withdraw ---- */
function offerFields(b) {
  if (!(+b.price > 0)) return "Price must be a positive number.";
  if (!(+b.days >= 1)) return "Delivery must be at least 1 day.";
  return null;
}
app.post("/api/requirements/:id/offers", need, (req, res) => {
  const r = find(req.params.id);
  if (!r) return bad(res, "Requirement not found.", 404);
  if (r.status !== "open") return bad(res, "This requirement is not accepting offers.");
  if (isOwner(r, req.user)) return bad(res, "You cannot bid on your own requirement.");
  const err = offerFields(req.body); if (err) return bad(res, err);
  const f = { price: +req.body.price, days: +req.body.days, message: String(req.body.message || "").trim().slice(0, 500), answers: req.body.answers || {} };
  const ex = r.offers.find(o => o.providerId === req.user.id);
  if (ex && !ex.withdrawn) return bad(res, "You already submitted an offer.");
  if (ex) Object.assign(ex, f, { withdrawn: false }); // re-submit after withdrawing
  else r.offers.push({ id: Math.max(0, ...r.offers.map(o => o.id)) + 1, providerId: req.user.id, ...f, messages: [], createdAt: Date.now() });
  notify(r.owner, `New offer from ${req.user.name} on "${r.title}".`, r.id, (ex || r.offers[r.offers.length - 1]).id);
  save(); res.status(201).json({ ok: true });
});
const myOffer = (req, res) => {
  const r = find(req.params.id);
  if (!r) { bad(res, "Requirement not found.", 404); return {}; }
  const o = r.offers.find(x => x.providerId === req.user.id && !x.withdrawn);
  if (!o) { bad(res, "You have no active offer here.", 404); return {}; }
  if (r.selected || r.status !== "open") { bad(res, "This requirement is no longer open for changes."); return {}; }
  return { r, o };
};
app.put("/api/requirements/:id/offers/mine", need, (req, res) => {
  const { r, o } = myOffer(req, res); if (!o) return;
  const err = offerFields(req.body); if (err) return bad(res, err);
  Object.assign(o, { price: +req.body.price, days: +req.body.days, message: String(req.body.message || "").trim().slice(0, 500), answers: req.body.answers || {} });
  notify(r.owner, `${req.user.name} updated their offer on "${r.title}".`, r.id, o.id);
  save(); res.json({ ok: true });
});
app.delete("/api/requirements/:id/offers/mine", need, (req, res) => {
  const { r, o } = myOffer(req, res); if (!o) return;
  o.withdrawn = true; r.shortlist = r.shortlist.filter(x => x !== o.id);
  notify(r.owner, `${req.user.name} withdrew their offer on "${r.title}".`, r.id);
  save(); res.json({ ok: true });
});

/* ---- shortlist / select (Offer Passport) / complete ---- */
app.post("/api/requirements/:id/shortlist", need, (req, res) => {
  const r = ownerOnly(req, res); if (!r) return;
  const id = +req.body.offerId;
  r.shortlist = r.shortlist.includes(id) ? r.shortlist.filter(x => x !== id) : [...r.shortlist, id];
  save(); res.json({ shortlist: r.shortlist });
});
app.post("/api/requirements/:id/select", need, (req, res) => {
  const r = ownerOnly(req, res); if (!r) return;
  if (r.status !== "open") return bad(res, "This requirement is not open.");
  const o = live(r).find(x => x.id === +req.body.offerId);
  if (!o) return bad(res, "Offer not found.", 404);
  const s = scoreOffer(r, o);
  r.selected = o.id; r.status = "closed";
  r.passport = { provider: nameOf(o.providerId), price: o.price, days: o.days, estTrueCost: s.trueCost, riskAtSelection: s.risk,
    terms: r.checklist.map(c => ({ item: c, promised: !!o.answers[c] })), lockedAt: new Date().toISOString() };
  live(r).forEach(x => notify(x.providerId, x.id === o.id ? `🎉 You were selected for "${r.title}"!` : `"${r.title}" was awarded to another provider.`, r.id, x.id === o.id ? x.id : null));
  save(); res.json({ ok: true });
});
app.post("/api/requirements/:id/complete", need, (req, res) => {
  const r = ownerOnly(req, res); if (!r) return;
  if (!r.selected) return bad(res, "Select an offer first.");
  if (r.delivery) return bad(res, "Outcome already recorded.");
  r.delivery = req.body.onTime ? "ontime" : "late";
  const o = r.offers.find(x => x.id === r.selected);
  notify(o.providerId, `Buyer marked "${r.title}" as delivered ${req.body.onTime ? "on time" : "late"}.`, r.id);
  save(); res.json({ ok: true });
});

/* ---- public Q&A before any offer exists ---- */
app.post("/api/requirements/:id/questions", need, (req, res) => {
  const r = find(req.params.id);
  if (!r) return bad(res, "Requirement not found.", 404);
  if (isOwner(r, req.user)) return bad(res, "Owners answer questions; they don't ask them.");
  if (r.status !== "open") return bad(res, "This requirement is not open.");
  const text = String(req.body.text || "").trim().slice(0, 400);
  if (!text) return bad(res, "Question cannot be empty.");
  r.questions = r.questions || [];
  if (r.questions.length >= 100) return bad(res, "Question limit reached.");
  r.questions.push({ id: Math.max(0, ...r.questions.map(q => q.id)) + 1, askerId: req.user.id, askerName: req.user.name, text, at: Date.now(), answer: null });
  notify(r.owner, `${req.user.name} asked a question on "${r.title}".`, r.id);
  save(); res.status(201).json({ ok: true });
});
app.post("/api/requirements/:id/questions/:qid/answer", need, (req, res) => {
  const r = ownerOnly(req, res); if (!r) return;
  const q = (r.questions || []).find(x => x.id === +req.params.qid);
  if (!q) return bad(res, "Question not found.", 404);
  const text = String(req.body.text || "").trim().slice(0, 600);
  if (!text) return bad(res, "Answer cannot be empty.");
  q.answer = text; q.answeredAt = Date.now();
  notify(q.askerId, `The buyer answered your question on "${r.title}".`, r.id);
  save(); res.json({ ok: true });
});

/* ---- private chat per offer ---- */
function chatAccess(req, res) {
  const r = find(req.params.id);
  const o = r && r.offers.find(x => x.id === +req.params.oid);
  if (!o) { bad(res, "Offer not found.", 404); return null; }
  if (!isOwner(r, req.user) && o.providerId !== req.user.id) { bad(res, "Only the buyer and this provider can view this chat.", 403); return null; }
  return { r, o };
}
app.get("/api/requirements/:id/offers/:oid/messages", need, (req, res) => {
  const c = chatAccess(req, res); if (!c) return;
  const other = isOwner(c.r, req.user) ? c.o.providerId : c.r.owner;
  db.notifications.forEach(n => { if (n.userId === req.user.id && n.kind === "chat" && n.rid === c.r.id && n.oid === c.o.id) n.read = true; });
  res.json({ messages: (c.o.messages || []).map(m => ({ ...m, fromName: nameOf(m.fromId) })), with: nameOf(other) });
});
app.post("/api/requirements/:id/offers/:oid/messages", need, (req, res) => {
  const c = chatAccess(req, res); if (!c) return;
  const text = String(req.body.text || "").trim().slice(0, 500);
  if (!text) return bad(res, "Message cannot be empty.");
  c.o.messages = c.o.messages || [];
  if (c.o.messages.length >= 300) return bad(res, "Chat limit reached.");
  c.o.messages.push({ fromId: req.user.id, text, at: new Date().toISOString() });
  const other = isOwner(c.r, req.user) ? c.o.providerId : c.r.owner;
  notify(other, `New message from ${req.user.name} on "${c.r.title}".`, c.r.id, c.o.id, "chat");
  save(); res.status(201).json({ ok: true });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`ReverseMarket running at http://localhost:${PORT}`));
