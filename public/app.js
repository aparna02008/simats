const $ = s => document.querySelector(s);
const esc = t => String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const inr = n => "₹" + Number(n).toLocaleString("en-IN");

let user = JSON.parse(sessionStorage.getItem("user") || "null");
let weights = { budget: 35, time: 30, relevance: 35 };
let onlyShort = false;

async function api(url, method = "GET", body) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Something went wrong");
  return data;
}
function toast(msg, type = "ok") {
  const t = $("#toast"); t.textContent = msg; t.className = type; t.style.display = "block";
  setTimeout(() => (t.style.display = "none"), 2600);
}
async function run(btn, fn) {           // loading state + error handling for any action
  const old = btn.textContent; btn.disabled = true; btn.textContent = "Please wait…";
  try { await fn(); } catch (e) { toast(e.message, "err"); }
  btn.disabled = false; btn.textContent = old;
}

/* ---------- header / login ---------- */
function header() {
  $("#top").innerHTML = `<div class="logo" onclick="home()">Reverse<span>Market</span></div>` +
    (user ? `<div class="row"><span class="mu">${esc(user.name)} · ${user.role}</span><button class="ghost sm" onclick="logout()">Log out</button></div>` : "");
}
function login() {
  header();
  $("#app").innerHTML = `<div class="card hero"><h2>Post what you need. Let offers come to you.</h2>
    <p class="mu">Offers are ranked by budget fit, delivery time and relevance.</p>
    <label>Your name</label><input id="nm" value="Priya">
    <div class="row" style="margin-top:16px"><button onclick="enter('buyer')">Continue as Buyer</button>
    <button class="ghost" onclick="enter('provider')">Continue as Provider</button></div>
    <p class="mu" style="font-size:13px">Demo: use "Priya" as buyer and "Meera Photo" or any name as provider.</p></div>`;
}
function enter(role) {
  const name = $("#nm").value.trim();
  if (!name) return toast("Please enter your name", "err");
  user = { name, role }; sessionStorage.setItem("user", JSON.stringify(user)); home();
}
function logout() { sessionStorage.removeItem("user"); user = null; login(); }

/* ---------- home ---------- */
async function home() {
  if (!user) return login();
  header();
  $("#app").innerHTML = `<p class="mu">Loading…</p>`;
  const all = await api("/api/requirements");
  const list = user.role === "buyer" ? all.filter(r => r.owner === user.name) : all.filter(r => r.status === "open");
  $("#app").innerHTML = `<div class="grid" style="grid-template-columns:${user.role === "buyer" ? "1fr 1.4fr" : "1fr"}">
    ${user.role === "buyer" ? newForm() : ""}
    <div class="card"><h3>${user.role === "buyer" ? "My requirements" : "Open requirements to bid on"}</h3>
    ${list.map(r => `<div class="item"><div><b>${esc(r.title)}</b> <span class="pill">${esc(r.category)}</span>
      ${r.status === "closed" ? '<span class="pill g">Closed</span>' : ""}
      <div class="mu">Budget ${inr(r.budget)} · within ${r.deadlineDays} days · ${r.offerCount} offer(s)</div></div>
      <button class="sm" onclick="openReq(${r.id})">${user.role === "buyer" ? "View offers" : "Make offer"}</button></div>`).join("") ||
      '<p class="mu">Nothing here yet.</p>'}</div></div>`;
}
function newForm() {
  return `<div class="card"><h3>Post a requirement</h3>
    <label>What do you need?</label><input id="t" placeholder="e.g. Logo for my bakery">
    <label>Category</label><select id="c"><option>Design</option><option>Tutoring</option><option>Home repair</option><option>Development</option><option>Other</option></select>
    <div class="row"><div style="flex:1"><label>Budget (₹)</label><input id="b" type="number" min="1" value="2000"></div>
    <div style="flex:1"><label>Deadline (days)</label><input id="d" type="number" min="1" value="4"></div></div>
    <label>Details</label><textarea id="ds" rows="2" placeholder="Describe style, purpose, preferences"></textarea>
    <label>Must-haves (comma separated, providers must answer each)</label>
    <input id="ck" value="Vector files, 2 revisions, Commercial license">
    <button style="margin-top:14px;width:100%" onclick="run(this,postReq)">Post requirement</button></div>`;
}
async function postReq() {
  const r = await api("/api/requirements", "POST", {
    owner: user.name, title: $("#t").value, category: $("#c").value, budget: $("#b").value,
    deadlineDays: $("#d").value, description: $("#ds").value, checklist: $("#ck").value.split(",")
  });
  toast("Requirement posted"); openReq(r.id);
}

/* ---------- request detail ---------- */
async function openReq(id) {
  header();
  const r = await api("/api/requirements/" + id);
  $("#app").innerHTML = `<p><a href="#" onclick="home();return false">← Back</a></p>
    <div class="card"><div class="row between"><div><h2>${esc(r.title)}</h2>
    <div class="mu">${esc(r.description)}</div></div>
    <div><span class="pill">${esc(r.category)}</span><span class="pill">Budget ${inr(r.budget)}</span><span class="pill">${r.deadlineDays} days</span></div></div>
    <div style="margin-top:8px">${r.checklist.map(c => `<span class="pill">✔ ${esc(c)}</span>`).join("")}</div></div>
    <div id="body"></div>`;
  user.role === "buyer" ? dashboard(r) : providerView(r);
}

/* ---------- buyer: comparison dashboard ---------- */
function total(o) {
  const W = weights, s = o.scores, sum = W.budget + W.time + W.relevance || 1;
  return Math.round((s.budget * W.budget + s.time * W.time + s.relevance * W.relevance) / sum);
}
function dashboard(r) {
  const offers = r.offers.map(o => ({ ...o, match: total(o) })).sort((a, b) => b.match - a.match);
  const shown = onlyShort ? offers.filter(o => r.shortlist.includes(o.id)) : offers;
  const sel = r.offers.find(o => o.id === r.selected);
  const slider = (k, label) => `<div style="flex:1;min-width:150px"><label>${label}: ${weights[k]}%</label>
    <input type="range" min="0" max="100" value="${weights[k]}" oninput="weights.${k}=+this.value;dashboard(window.R)"></div>`;
  window.R = r;
  $("#body").innerHTML = `
    ${sel ? `<div class="card" style="border-color:var(--ok)"><h3 class="ok">✔ Offer selected: ${esc(sel.provider)}</h3>
      <p>Agreed: ${inr(sel.price)} · delivery in ${sel.days} days. Checklist: ${r.checklist.map(c => `${sel.answers[c] ? "✔" : "✘"} ${esc(c)}`).join(" · ")}</p></div>` : ""}
    <div class="card"><div class="row between"><h3>What matters most to you?</h3>
      <label style="margin:0"><input type="checkbox" ${onlyShort ? "checked" : ""} onchange="onlyShort=this.checked;dashboard(window.R)"> Shortlisted only</label></div>
      <div class="row">${slider("budget", "Budget fit")}${slider("time", "Delivery time")}${slider("relevance", "Relevance")}</div></div>
    <div class="card"><h3>Offers ranked by compatibility (${shown.length})</h3><div class="wrap">
    ${shown.length ? `<table><tr><th>#</th><th>Provider</th><th>Match</th><th>Quoted</th><th>Est. true cost</th><th>Days</th><th>Must-haves</th><th></th></tr>
    ${shown.map((o, i) => `<tr class="${o.id === r.selected ? "sel" : i === 0 ? "best" : ""}">
      <td>${i + 1}</td>
      <td><b>${esc(o.provider)}</b>${i === 0 ? ' <span class="pill g">Best fit</span>' : ""}<div class="mu" style="font-size:13px">${esc(o.message)}</div></td>
      <td><div class="match">${o.match}%</div>
        ${[["Budget", o.scores.budget], ["Time", o.scores.time], ["Relevance", o.scores.relevance]].map(([n, v]) =>
          `<div class="mu" style="font-size:11px">${n} ${v}</div><div class="bar"><i style="width:${v}%"></i></div>`).join("")}</td>
      <td>${inr(o.price)}</td>
      <td>${inr(o.trueCost)}${o.trueCost > o.price ? `<div class="warn" style="font-size:12px">+${inr(o.trueCost - o.price)} likely add-ons</div>` : ""}
        ${o.trueCost > r.budget ? '<div class="bad" style="font-size:12px">Over budget</div>' : ""}</td>
      <td>${o.days}${o.days > r.deadlineDays ? `<div class="bad" style="font-size:12px">${o.days - r.deadlineDays}d late</div>` : ""}</td>
      <td>${r.checklist.map(c => `<div style="font-size:13px" class="${o.answers[c] ? "ok" : "bad"}">${o.answers[c] ? "✔" : "✘"} ${esc(c)}</div>`).join("")}</td>
      <td>${r.status === "open" ? `<div class="row"><button class="ghost sm" onclick="run(this,()=>short(${r.id},${o.id}))">${r.shortlist.includes(o.id) ? "★ Shortlisted" : "☆ Shortlist"}</button>
        <button class="sm" onclick="run(this,()=>choose(${r.id},${o.id}))">Select</button></div>` : o.id === r.selected ? '<span class="pill g">Selected</span>' : ""}</td></tr>`).join("")}</table>`
      : '<p class="mu">No offers to show yet. Switch to a provider account to submit one.</p>'}</div>
    <p class="mu" style="font-size:12px">True cost assumes each unanswered must-have adds ~12% to the quoted price.</p></div>`;
}
async function short(rid, oid) { await api(`/api/requirements/${rid}/shortlist`, "POST", { offerId: oid }); openReq(rid); }
async function choose(rid, oid) { await api(`/api/requirements/${rid}/select`, "POST", { offerId: oid }); toast("Offer selected"); openReq(rid); }

/* ---------- provider: submit offer ---------- */
function providerView(r) {
  const mine = r.offers.find(o => o.provider === user.name);
  $("#body").innerHTML = r.status !== "open" ? '<div class="card">This requirement is closed.</div>' : mine
    ? `<div class="card"><h3 class="ok">✔ Your offer is submitted</h3><p>${inr(mine.price)} · ${mine.days} days · ${mine.missing.length} must-have(s) unanswered.</p>
       <p class="mu">${r.offers.length} offer(s) received in total. The buyer will compare and decide.</p></div>`
    : `<div class="card"><h3>Submit your offer</h3>
      <p class="mu">Tip: offers within ${inr(r.budget)} and ${r.deadlineDays} days, covering all must-haves, rank highest.</p>
      <div class="row"><div style="flex:1"><label>Price (₹)</label><input id="op" type="number" min="1"></div>
      <div style="flex:1"><label>Delivery (days)</label><input id="od" type="number" min="1"></div></div>
      <label>Message to buyer</label><textarea id="om" rows="2" placeholder="Describe how you will deliver"></textarea>
      <label>Can you provide each must-have?</label>
      ${r.checklist.map((c, i) => `<div><label style="display:inline;color:var(--tx)"><input type="checkbox" class="ans" data-k="${esc(c)}" checked> ${esc(c)}</label></div>`).join("")}
      <button style="margin-top:14px" onclick="run(this,()=>submitOffer(${r.id}))">Submit offer</button></div>`;
}
async function submitOffer(rid) {
  const answers = {}; document.querySelectorAll(".ans").forEach(c => (answers[c.dataset.k] = c.checked));
  await api(`/api/requirements/${rid}/offers`, "POST", { provider: user.name, price: $("#op").value, days: $("#od").value, message: $("#om").value, answers });
  toast("Offer submitted"); openReq(rid);
}

user ? home() : login();