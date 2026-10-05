const express = require("express");
const path = require("path");
const { requirements } = require("./data");

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const words = s => new Set((s || "").toLowerCase().match(/[a-z]{4,}/g) || []);

// Matching engine: three 0-100 scores per offer
function scoreOffer(r, o) {
  const missing = r.checklist.filter(c => !o.answers[c]);
  // Unanswered checklist items are assumed to become add-ons (12% each)
  const trueCost = Math.round(o.price * (1 + missing.length * 0.12));
  const over = Math.max(0, (trueCost - r.budget) / r.budget);
  const budget = Math.round(Math.max(0, 100 - over * 250));
  const late = Math.max(0, (o.days - r.deadlineDays) / r.deadlineDays);
  const time = Math.round(Math.max(0, 100 - late * 150));
  const coverage = r.checklist.length ? 1 - missing.length / r.checklist.length : 1;
  const rw = words(r.title + " " + r.description), ow = words(o.message);
  let hit = 0; rw.forEach(w => ow.has(w) && hit++);
  const keyword = rw.size ? Math.min(1, hit / Math.min(rw.size, 5)) : 0.5;
  const relevance = Math.round(100 * (0.7 * coverage + 0.3 * keyword));
  return { ...o, missing, trueCost, scores: { budget, time, relevance } };
}

const find = id => requirements.find(r => r.id === +id);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

app.get("/api/requirements", (req, res) => {
  res.json(requirements.map(r => ({ ...r, offers: undefined, offerCount: r.offers.length })));
});

app.post("/api/requirements", (req, res) => {
  const { owner, title, category, description, budget, deadlineDays, checklist } = req.body;
  if (!owner || !title?.trim() || !category) return bad(res, "Title and category are required.");
  if (!(+budget > 0)) return bad(res, "Budget must be a positive number.");
  if (!(+deadlineDays >= 1)) return bad(res, "Deadline must be at least 1 day.");
  const r = {
    id: Math.max(0, ...requirements.map(x => x.id)) + 1, owner, title: title.trim(), category,
    description: (description || "").trim(), budget: +budget, deadlineDays: +deadlineDays,
    checklist: (checklist || []).map(s => s.trim()).filter(Boolean).slice(0, 6),
    status: "open", shortlist: [], selected: null, offers: []
  };
  requirements.push(r);
  res.status(201).json(r);
});

app.get("/api/requirements/:id", (req, res) => {
  const r = find(req.params.id);
  if (!r) return bad(res, "Requirement not found.", 404);
  res.json({ ...r, offers: r.offers.map(o => scoreOffer(r, o)) });
});

app.post("/api/requirements/:id/offers", (req, res) => {
  const r = find(req.params.id);
  if (!r) return bad(res, "Requirement not found.", 404);
  if (r.status !== "open") return bad(res, "This requirement is closed.");
  const { provider, price, days, message, answers } = req.body;
  if (!provider?.trim()) return bad(res, "Provider name is required.");
  if (!(+price > 0)) return bad(res, "Price must be a positive number.");
  if (!(+days >= 1)) return bad(res, "Delivery must be at least 1 day.");
  if (r.offers.some(o => o.provider === provider)) return bad(res, "You already submitted an offer.");
  const offer = {
    id: Math.max(0, ...r.offers.map(o => o.id)) + 1, provider: provider.trim(),
    price: +price, days: +days, message: (message || "").trim(), answers: answers || {}
  };
  r.offers.push(offer);
  res.status(201).json(offer);
});

app.post("/api/requirements/:id/shortlist", (req, res) => {
  const r = find(req.params.id);
  if (!r) return bad(res, "Requirement not found.", 404);
  const id = +req.body.offerId;
  r.shortlist = r.shortlist.includes(id) ? r.shortlist.filter(x => x !== id) : [...r.shortlist, id];
  res.json({ shortlist: r.shortlist });
});

app.post("/api/requirements/:id/select", (req, res) => {
  const r = find(req.params.id);
  if (!r) return bad(res, "Requirement not found.", 404);
  if (!r.offers.some(o => o.id === +req.body.offerId)) return bad(res, "Offer not found.", 404);
  r.selected = +req.body.offerId;
  r.status = "closed";
  res.json({ ok: true });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`ReverseMarket running at http://localhost:${PORT}`));
