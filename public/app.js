const $ = s => document.querySelector(s);
const esc = t => String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const inr = n => "₹" + Number(n).toLocaleString("en-IN");

let me = null, mode = sessionStorage.getItem("mode") || "buyer";
let weights = { budget: 30, time: 25, relevance: 25, reliability: 20 };
let onlyShort = false, R = null, timer, chatCtx = null, chatTimer = null, notifTimer = null, unread = 0, notifItems = [];
const debounce = (fn, ms = 350) => { clearTimeout(timer); timer = setTimeout(fn, ms); };

async function api(url, method = "GET", body) {
  let res;
  try { res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw new Error("You're offline or the server can't be reached."); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && me) { me = null; stopPolling(); closeChat(); authScreen(); throw new Error("Please log in again."); }
  if (!res.ok) throw new Error(data.error || "Something went wrong");
  return data;
}
function toast(msg, type = "ok") {
  const t = $("#toast"); t.textContent = msg; t.className = type; t.style.display = "block";
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.style.display = "none"), 3000);
}
async function run(btn, fn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = "Please wait…";
  try { await fn(); } catch (e) { toast(e.message, "err"); }
  btn.disabled = false; btn.textContent = old;
}
const safe = fn => (...a) => fn(...a).catch(e => toast(e.message, "err"));
const when = ms => { const d = ms - Date.now(); if (d <= 0) return "now"; const h = Math.floor(d / 36e5); return h >= 48 ? `in ${Math.floor(h / 24)} days` : h >= 1 ? `in ${h}h` : "within the hour"; };
const statusPill = r => ({ open: '<span class="pill g">Open</span>', closed: '<span class="pill">Closed</span>', expired: '<span class="pill r">Expired</span>', cancelled: '<span class="pill r">Cancelled</span>' }[r.status] || "");

/* ---------- header, notifications ---------- */
function header() {
  $("#top").innerHTML = `<div class="logo" onclick="home()">Reverse<span>Market</span></div><div class="row">
    <button class="ghost sm" id="theme" onclick="toggleTheme()" aria-label="Switch day or night mode" title="Switch day / night mode">${theme() === "dark" ? "☀️" : "🌙"}</button>` + (me ? `
    <div class="seg"><button class="${mode === "buyer" ? "on" : ""}" onclick="setMode('buyer')">Buyer</button><button class="${mode === "provider" ? "on" : ""}" onclick="setMode('provider')">Provider</button></div>
    <button class="ghost sm" id="bell" onclick="toggleNotif()" aria-label="Notifications">🔔<span id="badge"></span></button>
    <span class="mu hide-sm">${esc(me.name)}</span><button class="ghost sm" onclick="logout()">Log out</button>` : "") + `</div>`;
  badge();
}
/* ---------- day / night theme ---------- */
const theme = () => document.documentElement.dataset.theme || "light";
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = t === "dark" ? "#0f1420" : "#2f5bea";
}
function toggleTheme() {
  const t = theme() === "dark" ? "light" : "dark";
  try { localStorage.setItem("theme", t); } catch {}
  applyTheme(t); const b = $("#theme"); if (b) b.textContent = t === "dark" ? "☀️" : "🌙";
}
applyTheme(theme());
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", e => { let s = null; try { s = localStorage.getItem("theme"); } catch {} if (!s) applyTheme(e.matches ? "dark" : "light"); });
function badge() { const b = $("#badge"); if (b) { b.textContent = unread > 9 ? "9+" : unread; b.style.display = unread ? "block" : "none"; } }
function setMode(m) { mode = m; sessionStorage.setItem("mode", m); home(); }
async function pollNotifs() {
  if (!me) return;
  try {
    const d = await api("/api/notifications");
    if (d.unread > unread && d.items[0]) toast("🔔 " + d.items[0].text);
    unread = d.unread; notifItems = d.items; badge();
    if ($("#np")) drawNotif();
  } catch { /* ignore transient errors */ }
}
function startPolling() { stopPolling(); pollNotifs(); notifTimer = setInterval(pollNotifs, 8000); }
function stopPolling() { clearInterval(notifTimer); unread = 0; notifItems = []; $("#np")?.remove(); }
function toggleNotif() { if ($("#np")) return $("#np").remove(); const p = document.createElement("div"); p.id = "np"; p.className = "np"; document.body.appendChild(p); drawNotif(); }
function drawNotif() {
  $("#np").innerHTML = `<div class="row between" style="padding:10px 14px;border-bottom:1px solid var(--bd)"><b>Notifications</b>
    <button class="ghost sm" onclick="markAll()">Mark all read</button></div>` +
    (notifItems.length ? notifItems.map(n => `<div class="n ${n.read ? "" : "u"}" onclick="goN(${n.id},${n.rid},${n.oid || 0},'${n.kind}')">${esc(n.text)}<div class="mu" style="font-size:11px;font-weight:400">${new Date(n.at).toLocaleString()}</div></div>`).join("")
      : '<p class="mu" style="padding:14px">Nothing yet. You will see new offers, messages and updates here.</p>');
}
async function markAll() { await api("/api/notifications/read", "POST", { all: true }); pollNotifs(); }
async function goN(id, rid, oid, kind) {
  $("#np")?.remove();
  await api("/api/notifications/read", "POST", { ids: [id] }).catch(() => {});
  pollNotifs();
  await openReq(rid);
  if (oid && kind === "chat") openChat(rid, oid, "#chat");
}

/* ---------- auth ---------- */
function authScreen(tab = "login") {
  header();
  $("#app").innerHTML = `<div class="card hero"><h2>Post what you need. Let offers come to you.</h2>
    <p class="mu">Offers are ranked by what you will really get: true cost, delivery risk and fit.</p>
    <div class="seg" style="margin:6px auto 0"><button class="${tab === "login" ? "on" : ""}" onclick="authScreen('login')">Log in</button><button class="${tab === "register" ? "on" : ""}" onclick="authScreen('register')">Create account</button></div>
    ${tab === "register" ? '<label>Your name</label><input id="an" autocomplete="name" maxlength="40">' : ""}
    <label>Email</label><input id="ae" type="email" autocomplete="email">
    <label>Password</label><input id="ap" type="password" autocomplete="${tab === "login" ? "current-password" : "new-password"}" ${tab === "register" ? 'placeholder="At least 8 characters"' : ""} onkeydown="if(event.key==='Enter')run(document.querySelector('#go'),()=>authGo('${tab}'))">
    <button id="go" style="margin-top:16px;width:100%" onclick="run(this,()=>authGo('${tab}'))">${tab === "login" ? "Log in" : "Create account"}</button>
    <p class="mu" style="font-size:12px">One account works as both buyer and provider. Switch any time from the top bar.</p></div>`;
}
async function authGo(tab) {
  const body = { email: $("#ae").value, password: $("#ap").value };
  if (tab === "register") body.name = $("#an").value;
  me = await api("/api/" + tab, "POST", body); startPolling(); home();
}
async function logout() { await api("/api/logout", "POST").catch(() => {}); me = null; stopPolling(); closeChat(); authScreen(); }

/* ---------- home ---------- */
const home = safe(async function () {
  if (!me) return authScreen();
  closeChat(); header();
  $("#app").innerHTML = `<p class="mu">Loading…</p>`;
  const all = await api("/api/requirements"), buyer = mode === "buyer";
  const item = (r, btn) => `<div class="item"><div><b>${esc(r.title)}</b> <span class="pill">${esc(r.category)}</span>${statusPill(r)}${r.won ? '<span class="pill g">🎉 Selected</span>' : ""}
    <div class="mu">${r.isOwner ? `Budget ${inr(r.budgetIdeal)}–${inr(r.budgetMax)} · ideal ${r.daysIdeal}d, hard stop ${r.daysMax}d` : `By ${esc(r.ownerName)} · needed within ${r.daysMax} days`} · ${r.offerCount} offer(s)${r.status === "open" ? ` · closes ${when(r.closesAt)}` : ""}</div></div>
    <button class="sm" onclick="openReq(${r.id})">${btn}</button></div>`;
  if (buyer) {
    const mine = all.filter(r => r.isOwner).reverse();
    $("#app").innerHTML = `<div class="grid" style="grid-template-columns:1fr 1.4fr">${newForm()}<div class="card"><h3>My requirements</h3>
      ${mine.map(r => item(r, "View offers")).join("") || '<p class="mu">You have not posted anything yet.</p>'}</div></div>`;
  } else {
    const bids = all.filter(r => !r.isOwner && r.hasBid), openL = all.filter(r => !r.isOwner && !r.hasBid && r.status === "open");
    $("#app").innerHTML = `${bids.length ? `<div class="card"><h3>My bids</h3>${bids.map(r => item(r, "Open")).join("")}</div>` : ""}
      <div class="card"><h3>Open requirements to bid on</h3>${openL.map(r => item(r, "View & bid")).join("") || '<p class="mu">No open requirements right now. Check back soon.</p>'}</div>`;
  }
});

/* ---------- post requirement + Clarity Score ---------- */
function newForm() {
  return `<div class="card"><h3>Post a requirement</h3>
    <label>What do you need?</label><input id="t" maxlength="120" oninput="clarityCheck()" placeholder="e.g. Logo for my bakery">
    <label>Category</label><select id="c" onchange="clarityCheck()"><option>Design</option><option>Tutoring</option><option>Home repair</option><option>Development</option><option>Other</option></select>
    <div class="row"><div style="flex:1"><label>Ideal budget (₹)</label><input id="bi" type="number" min="1" placeholder="e.g. 1500"></div>
    <div style="flex:1"><label>Absolute max (₹)</label><input id="bm" type="number" min="1" placeholder="e.g. 2500"></div></div>
    <div class="row"><div style="flex:1"><label>Ideal delivery (days)</label><input id="di" type="number" min="1" placeholder="e.g. 3"></div>
    <div style="flex:1"><label>Hard stop (days)</label><input id="dm" type="number" min="1" placeholder="e.g. 5"></div></div>
    <p class="mu" style="font-size:12px;margin:4px 0 0">Your absolute max stays private. Providers only see a "strong-fit" band.</p>
    <label>Accept offers for (days)</label><input id="cl" type="number" min="1" max="60" value="7">
    <label>Details</label><textarea id="ds" rows="2" maxlength="1500" oninput="clarityCheck()" placeholder="Describe style, purpose, preferences"></textarea>
    <label>Must-haves (comma separated, providers must answer each)</label>
    <input id="ck" oninput="clarityCheck()" placeholder="e.g. Source files, 2 revisions, Warranty">
    <div id="clar" style="margin-top:10px"></div>
    <button style="margin-top:14px;width:100%" onclick="run(this,postReq)">Post requirement</button></div>`;
}
function clarityCheck() {
  debounce(async () => {
    if (!$("#clar")) return;
    try {
      const checklist = $("#ck").value.split(",").map(s => s.trim()).filter(Boolean);
      const c = await api("/api/clarity", "POST", { category: $("#c").value, description: $("#ds").value + " " + $("#t").value, checklist });
      if (!$("#clar")) return;
      const col = c.score >= 75 ? "ok" : c.score >= 50 ? "warn" : "bad";
      $("#clar").innerHTML = `<div class="row between"><b>Requirement Clarity</b><b class="${col}">${c.score}%</b></div>
        <div class="bar" style="width:100%"><i style="width:${c.score}%"></i></div>
        ${c.questions.length ? `<p class="mu" style="font-size:12px;margin:8px 0 4px">Providers can't compare fairly yet. Tap to add:</p>
        ${c.questions.map(q => `<span class="pill" style="cursor:pointer" onclick="addMust(this.dataset.q)" data-q="${esc(q)}">+ ${esc(q)}</span>`).join("")}` : '<p class="ok" style="font-size:12px">Clear requirement. Offers will be easy to compare.</p>'}`;
    } catch { /* ignore */ }
  });
}
function addMust(q) { const i = $("#ck"); i.value = i.value.trim() ? i.value.replace(/,\s*$/, "") + ", " + q : q; clarityCheck(); }
async function postReq() {
  const r = await api("/api/requirements", "POST", { title: $("#t").value, category: $("#c").value, description: $("#ds").value, checklist: $("#ck").value.split(","),
    budgetIdeal: $("#bi").value, budgetMax: $("#bm").value, daysIdeal: $("#di").value, daysMax: $("#dm").value, closesInDays: $("#cl").value });
  toast("Requirement posted"); openReq(r.id);
}

/* ---------- request detail ---------- */
const openReq = safe(async function (id, keep) {
  const y = scrollY, same = chatCtx && chatCtx.rid === id;
  if (!(keep && same)) closeChat();
  header();
  const r = await api("/api/requirements/" + id), owner = r.isOwner;
  const closed = r.status !== "open";
  $("#app").innerHTML = `<p><a href="#" onclick="home();return false">← Back</a></p>
    <div class="card"><div class="row between"><div><h2>${esc(r.title)}</h2><div class="mu">${esc(r.description)}</div>
      <div class="mu" style="font-size:12px">Posted by ${esc(r.ownerName)}</div></div>
    <div><span class="pill">${esc(r.category)}</span>${statusPill(r)}${owner
      ? `<span class="pill">Budget ${inr(r.budgetIdeal)}–${inr(r.budgetMax)}</span><span class="pill">${r.daysIdeal}–${r.daysMax} days</span>${r.clarity != null ? `<span class="pill g">Clarity ${r.clarity}%</span>` : ""}`
      : `<span class="pill">Needed within ${r.daysMax} days</span>`}</div></div>
    <div style="margin-top:8px">${r.checklist.map(c => `<span class="pill">✔ ${esc(c)}</span>`).join("")}</div>
    ${r.status === "open" ? `<p class="mu" style="font-size:13px;margin:8px 0 0">Accepting offers until ${new Date(r.closesAt).toLocaleString()} (${when(r.closesAt)}).</p>` : ""}
    ${owner && !r.selected && r.status !== "cancelled" ? `<div class="row" style="margin-top:10px">
      ${r.status === "expired" ? `<span class="warn">Offers closed because time ran out.</span><button class="sm" onclick="run(this,()=>extend(${r.id}))">Reopen for 7 more days</button>` : `<button class="ghost sm" onclick="run(this,()=>extend(${r.id}))">+7 days</button>`}
      <button class="ghost sm" style="color:var(--bad);border-color:var(--bad)" onclick="run(this,()=>cancelReq(${r.id}))">Cancel requirement</button></div>` : ""}
    ${r.status === "cancelled" ? '<p class="bad">This requirement was cancelled.</p>' : ""}</div>`;
  owner ? dashboard(r) : providerView(r);
  if (keep) { scrollTo(0, y); if (same) openChat(chatCtx.rid, chatCtx.oid, "#chat", true); }
});
async function extend(rid) { if (!confirm("Keep accepting offers for 7 more days?")) return; await api(`/api/requirements/${rid}/extend`, "POST", { days: 7 }); toast("Requirement is open"); openReq(rid, true); }
async function cancelReq(rid) { if (!confirm("Cancel this requirement? Providers will be told.")) return; await api(`/api/requirements/${rid}/cancel`, "POST"); toast("Cancelled"); openReq(rid); }

/* ---------- Q&A (public questions before bidding) ---------- */
function qaInner(r) {
  const qs = r.questions || [], canAsk = !r.isOwner && r.status === "open";
  return `<h3>Questions & answers</h3>${qs.length ? qs.map(q => `<div style="margin-bottom:10px"><div><b>${esc(q.askerName)}:</b> ${esc(q.text)}</div>
    ${q.answer ? `<div class="ok" style="margin-left:14px">↳ ${esc(q.answer)}</div>` : r.isOwner && r.status !== "cancelled"
      ? `<div class="row" style="margin-left:14px;flex-wrap:nowrap"><input id="qa${q.id}" maxlength="600" placeholder="Write an answer…"><button class="sm" onclick="run(this,()=>answerQ(${r.id},${q.id}))">Answer</button></div>`
      : '<div class="mu" style="margin-left:14px;font-size:13px">Waiting for the buyer…</div>'}</div>`).join("") : '<p class="mu">No questions yet.</p>'}
    ${canAsk ? `<div class="row" style="flex-wrap:nowrap"><input id="qn" maxlength="400" placeholder="Ask the buyer anything before you bid…"><button class="sm" onclick="run(this,()=>askQ(${r.id}))">Ask</button></div>` : ""}`;
}
async function refreshQA(rid) { const r = await api("/api/requirements/" + rid); if ($("#qa")) $("#qa").innerHTML = qaInner(r); }
async function askQ(rid) { await api(`/api/requirements/${rid}/questions`, "POST", { text: $("#qn").value }); toast("Question sent"); refreshQA(rid); }
async function answerQ(rid, qid) { await api(`/api/requirements/${rid}/questions/${qid}/answer`, "POST", { text: $("#qa" + qid).value }); toast("Answer posted"); refreshQA(rid); }

/* ---------- buyer: comparison dashboard ---------- */
function total(o) {
  const W = weights, s = o.scores, sum = W.budget + W.time + W.relevance + W.reliability || 1;
  return Math.round((s.budget * W.budget + s.time * W.time + s.relevance * W.relevance + s.reliability * W.reliability) / sum);
}
const riskBadge = k => k < 20 ? `<span class="pill g">Low risk ${k}%</span>` : k < 40 ? `<span class="pill" style="background:var(--pillw);color:var(--warn)">Medium ${k}%</span>` : `<span class="pill r">High risk ${k}%</span>`;
function dashboard(r) {
  R = r;
  const slider = (k, label) => `<div style="flex:1;min-width:140px"><label id="l_${k}">${label}: ${weights[k]}%</label>
    <input type="range" min="0" max="100" value="${weights[k]}" oninput="weights.${k}=+this.value;$('#l_${k}').textContent='${label}: '+this.value+'%';results()"></div>`;
  $("#body").innerHTML = `${r.passport ? passportCard(r) : ""}<div class="card" id="qa">${qaInner(r)}</div>
    <div class="card"><div class="row between"><h3>What matters most to you?</h3>
      <label style="margin:0"><input type="checkbox" ${onlyShort ? "checked" : ""} onchange="onlyShort=this.checked;results()"> Shortlisted only</label></div>
      <div class="row">${slider("budget", "Price fit")}${slider("time", "Speed")}${slider("relevance", "Relevance")}${slider("reliability", "Reliability")}</div></div>
    <div id="chat"></div><div id="insights"></div><div id="res"></div>`;
  results();
}
function passportCard(r) {
  const p = r.passport;
  return `<div class="card" style="border-color:var(--ok)"><h3 class="ok">🛂 Offer Passport · ${esc(p.provider)}</h3>
    <p>Agreed price <b>${inr(p.price)}</b> · delivery in <b>${p.days} days</b> · est. real cost ${inr(p.estTrueCost)} · risk at selection ${p.riskAtSelection}%</p>
    <div>${p.terms.map(t => `<div class="${t.promised ? "ok" : "bad"}" style="font-size:14px">${t.promised ? "✔ Promised" : "✘ Not included"}: ${esc(t.item)}</div>`).join("")}</div>
    <p class="mu" style="font-size:12px">Locked ${new Date(p.lockedAt).toLocaleString()}. These answers are the agreed terms.</p>
    ${r.delivery ? `<p>Outcome recorded: <b class="${r.delivery === "ontime" ? "ok" : "bad"}">${r.delivery === "ontime" ? "Delivered on time" : "Delivered late"}</b>. This updates the provider's risk history.</p>`
      : `<div class="row"><span class="mu">Job finished?</span><button class="sm" onclick="run(this,()=>done(${r.id},true))">Delivered on time</button><button class="ghost sm" onclick="run(this,()=>done(${r.id},false))">Delivered late</button></div>`}</div>`;
}
function results() {
  const r = R, canAct = r.status === "open";
  const offers = r.offers.map(o => ({ ...o, match: total(o) })).sort((a, b) => b.match - a.match);
  const shown = onlyShort ? offers.filter(o => r.shortlist.includes(o.id)) : offers;
  let ins = "";
  if (offers.length > 1) {
    const cheap = [...offers].sort((a, b) => a.price - b.price)[0], top = offers[0];
    if (cheap.id !== top.id && (cheap.trueCost > cheap.price || cheap.risk > top.risk))
      ins += `<div class="card" style="border-color:var(--warn)"><h3 class="warn">⚠ Regret Preview</h3>
        <p>If you pick the cheapest (<b>${esc(cheap.providerName)}</b>, quoted ${inr(cheap.price)}), expect about <b>${inr(cheap.trueCost - cheap.price)}</b> in add-ons (real cost ≈ ${inr(cheap.trueCost)}) and a <b>${cheap.risk}%</b> late risk.
        Best fit <b>${esc(top.providerName)}</b>: real cost ≈ ${inr(top.trueCost)}, ${top.risk}% risk.</p></div>`;
    const base = [...offers].sort((a, b) => a.trueCost - b.trueCost || a.days - b.days)[0];
    const faster = offers.filter(o => o.days < base.days).sort((a, b) => a.days - b.days);
    if (faster.length) ins += `<div class="card"><h3>⏱ Price-of-Speed ladder</h3><p class="mu" style="font-size:13px">Baseline: ${esc(base.providerName)}, ${inr(base.trueCost)} real cost in ${base.days} days.</p>
      ${faster.map(o => { const x = o.trueCost - base.trueCost, d = base.days - o.days;
        return `<div>${esc(o.providerName)}: <b>${d} day(s) sooner</b> ${x > 0 ? `for <b>+${inr(x)}</b> (${inr(Math.round(x / d))}/day)` : x < 0 ? `and <b>${inr(-x)} cheaper</b>` : "at no extra cost"}</div>`; }).join("")}</div>`;
  }
  $("#insights").innerHTML = ins;
  $("#res").innerHTML = `<div class="card"><h3>Offers ranked by expected real outcome (${shown.length})</h3><div class="wrap">
    ${shown.length ? `<table><tr><th>#</th><th>Provider</th><th>Match</th><th>Quoted → real cost</th><th>Days</th><th>Delivery risk</th><th>Must-haves</th><th>Chat</th><th></th></tr>
    ${shown.map((o, i) => `<tr class="${o.id === r.selected ? "sel" : i === 0 ? "best" : ""}">
      <td>${i + 1}</td>
      <td><b>${esc(o.providerName)}</b>${i === 0 ? ' <span class="pill g">Best fit</span>' : ""}<div class="mu" style="font-size:13px">${esc(o.message)}</div></td>
      <td><div class="match">${o.match}%</div>
        ${[["Price", o.scores.budget], ["Speed", o.scores.time], ["Relevance", o.scores.relevance], ["Reliability", o.scores.reliability]].map(([n, v]) =>
          `<div class="mu" style="font-size:11px">${n} ${v}</div><div class="bar"><i style="width:${v}%"></i></div>`).join("")}</td>
      <td>${inr(o.price)} → <b>${inr(o.trueCost)}</b>${o.trueCost > o.price ? `<div class="warn" style="font-size:12px">+${inr(o.trueCost - o.price)} likely add-ons</div>` : ""}
        ${o.trueCost > r.budgetMax ? '<div class="bad" style="font-size:12px">Over your max</div>' : ""}</td>
      <td>${o.days}${o.days > r.daysMax ? `<div class="bad" style="font-size:12px">${o.days - r.daysMax}d past hard stop</div>` : ""}</td>
      <td>${riskBadge(o.risk)}<div class="mu" style="font-size:11px">${esc(o.riskWhy.join(", "))}</div></td>
      <td>${r.checklist.map(c => `<div style="font-size:13px" class="${o.answers[c] ? "ok" : "bad"}">${o.answers[c] ? "✔" : "✘"} ${esc(c)}</div>`).join("")}</td>
      <td><button class="ghost sm" onclick="openChat(${r.id},${o.id},'#chat')">💬 ${(o.messages || []).length ? `Chat (${o.messages.length})` : "Message"}</button></td>
      <td>${canAct ? `<div class="row"><button class="ghost sm" onclick="run(this,()=>short(${r.id},${o.id}))">${r.shortlist.includes(o.id) ? "★ Shortlisted" : "☆ Shortlist"}</button>
        <button class="sm" onclick="run(this,()=>choose(${r.id},${o.id}))">Select</button></div>` : o.id === r.selected ? '<span class="pill g">Selected</span>' : ""}</td></tr>`).join("")}</table>`
      : '<p class="mu">No offers to show yet. Providers will see your requirement and can bid or ask questions.</p>'}</div>
    <p class="mu" style="font-size:12px">Real cost is an estimate: each unanswered must-have adds ~12%. Risk combines deadline tightness, on-time history and current workload.</p></div>`;
}
async function short(rid, oid) { await api(`/api/requirements/${rid}/shortlist`, "POST", { offerId: oid }); openReq(rid, true); }
async function choose(rid, oid) { await api(`/api/requirements/${rid}/select`, "POST", { offerId: oid }); toast("Offer selected. Passport created."); openReq(rid, true); }
async function done(rid, onTime) { await api(`/api/requirements/${rid}/complete`, "POST", { onTime }); toast("Outcome recorded"); openReq(rid, true); }

/* ---------- provider: offer form, edit, withdraw, Win-Hint ---------- */
function providerView(r) {
  const b = r.fitBand, m = r.mine && !r.mine.withdrawn ? r.mine : null;
  window.RID = r.id; window.PR = r;
  $("#body").innerHTML = `${r.won ? '<div class="card" style="border-color:var(--ok)"><h3 class="ok">🎉 You were selected!</h3><p>Use the chat to coordinate with the buyer.</p></div>' : ""}
    <div class="card"><h3>Buyer's strong-fit zone</h3><p>All-in cost up to <b>${inr(b.price)}</b> · delivery within <b>${b.days} day(s)</b>. Offers inside this zone rank highest.</p>
    <p class="mu" style="font-size:12px">The buyer's exact budget stays private.</p></div>
    <div class="card" id="qa">${qaInner(r)}</div><div id="offerbox"></div><div id="chat"></div>`;
  showOffer(r, false);
  if (m) openChat(r.id, m.id, "#chat", true);
}
function showOffer(r, editing) {
  const m = r.mine && !r.mine.withdrawn ? r.mine : null, box = $("#offerbox");
  if (m && !editing) {
    const canChange = r.status === "open" && !r.selected;
    box.innerHTML = `<div class="card"><h3 class="ok">✔ Your offer is submitted</h3><p>${inr(m.price)} · ${m.days} days · ${m.missing.length} must-have(s) unanswered.</p>
      <p>Estimated fit: <b>${m.fit}%</b> · est. real cost ${inr(m.trueCost)} · delivery risk ${m.risk}%</p>
      <p class="mu">${r.selected && !r.won ? "The buyer chose another provider." : r.offerCount + " offer(s) received. Use the chat below to answer the buyer's questions."}</p>
      ${canChange ? `<div class="row"><button class="ghost sm" onclick="showOffer(PR,true)">Edit offer</button>
      <button class="ghost sm" style="color:var(--bad);border-color:var(--bad)" onclick="run(this,()=>withdraw(${r.id}))">Withdraw offer</button></div>` : ""}</div>`;
  } else if (!m && r.status !== "open") {
    box.innerHTML = `<div class="card">This requirement is ${r.status === "closed" ? "closed" : r.status}, so new offers can't be submitted.</div>`;
  } else {
    const a = (m && m.answers) || {};
    box.innerHTML = `<div class="card"><h3>${editing ? "Edit your offer" : "Submit your offer"}</h3>
      ${r.mine && r.mine.withdrawn ? '<p class="mu">You withdrew your earlier offer. You can submit a new one.</p>' : ""}
      <div class="row"><div style="flex:1"><label>Price (₹)</label><input id="op" type="number" min="1" value="${m ? m.price : ""}" oninput="hint()"></div>
      <div style="flex:1"><label>Delivery (days)</label><input id="od" type="number" min="1" value="${m ? m.days : ""}" oninput="hint()"></div></div>
      <label>Message to buyer</label><textarea id="om" rows="2" maxlength="500" oninput="hint()" placeholder="Describe how you will deliver">${m ? esc(m.message) : ""}</textarea>
      <label>Can you provide each must-have?</label>
      ${r.checklist.map(c => `<div><label style="display:inline;color:var(--tx)"><input type="checkbox" class="ans" data-k="${esc(c)}" ${a[c] ? "checked" : ""} onchange="hint()"> ${esc(c)}</label></div>`).join("")}
      <div id="hint" class="card" style="margin:14px 0 0;background:var(--soft2)"><span class="mu">Enter price and days to see your estimated chance.</span></div>
      <div class="row" style="margin-top:14px"><button onclick="run(this,()=>submitOffer(${r.id},${editing}))">${editing ? "Save changes" : "Submit offer"}</button>
      ${editing ? '<button class="ghost" onclick="showOffer(PR,false)">Cancel</button>' : ""}</div></div>`;
    if (editing) hint();
  }
}
function answers() { const a = {}; document.querySelectorAll(".ans").forEach(c => (a[c.dataset.k] = c.checked)); return a; }
function hint() {
  debounce(async () => {
    try {
      const h = await api(`/api/requirements/${window.RID}/preview`, "POST", { price: $("#op").value, days: $("#od").value, message: $("#om").value, answers: answers() });
      if (!$("#hint")) return;
      if (!h.ready) return ($("#hint").innerHTML = '<span class="mu">Enter price and days to see your estimated chance.</span>');
      const col = h.fit >= 75 ? "ok" : h.fit >= 50 ? "warn" : "bad";
      $("#hint").innerHTML = `<div class="row between"><b>🎯 Win-Hint: estimated fit</b><b class="${col}" style="font-size:20px">${h.fit}%</b></div>
        <div class="mu" style="font-size:13px">Price ${h.scores.budget} · Speed ${h.scores.time} · Relevance ${h.scores.relevance} · Reliability ${h.scores.reliability} · your real cost ≈ ${inr(h.trueCost)}</div>
        ${h.tips.map(t => `<div style="font-size:13px;margin-top:4px">• ${esc(t)}</div>`).join("") || '<div class="ok" style="font-size:13px">Strong offer. Nothing to fix.</div>'}`;
    } catch { /* ignore */ }
  });
}
async function submitOffer(rid, editing) {
  await api(`/api/requirements/${rid}/offers${editing ? "/mine" : ""}`, editing ? "PUT" : "POST", { price: $("#op").value, days: $("#od").value, message: $("#om").value, answers: answers() });
  toast(editing ? "Offer updated" : "Offer submitted"); openReq(rid);
}
async function withdraw(rid) { if (!confirm("Withdraw your offer? The buyer will be told.")) return; await api(`/api/requirements/${rid}/offers/mine`, "DELETE"); toast("Offer withdrawn"); closeChat(); openReq(rid); }

/* ---------- in-app chat ---------- */
async function openChat(rid, oid, sel, quiet) {
  const box = $(sel); if (!box) return;
  chatCtx = { rid, oid, sel };
  box.innerHTML = `<div class="card" id="chatcard"><div class="row between"><h3 id="chatTitle">💬 Chat</h3><button class="ghost sm" onclick="closeChat()">Close</button></div>
    <div id="msgs" style="max-height:280px;overflow-y:auto;display:flex;flex-direction:column;gap:6px;padding:8px;background:var(--soft2);border-radius:8px;min-height:80px"></div>
    <div class="row" style="margin-top:10px;flex-wrap:nowrap"><input id="cm" maxlength="500" placeholder="Type a message…" onkeydown="if(event.key==='Enter')run(this.nextElementSibling,sendMsg)">
    <button class="sm" onclick="run(this,sendMsg)">Send</button></div>
    <p class="mu" style="font-size:12px;margin:8px 0 0">Private between you and the other party. Avoid sharing phone numbers or payment details until an offer is selected.</p></div>`;
  if (!quiet) box.scrollIntoView({ behavior: "smooth", block: "center" });
  await drawChat(true);
  clearInterval(chatTimer); chatTimer = setInterval(() => drawChat(false), 4000);
}
function closeChat() { clearInterval(chatTimer); chatCtx = null; document.querySelectorAll("#chat").forEach(e => (e.innerHTML = "")); }
async function drawChat(scroll) {
  if (!chatCtx || !$("#msgs")) { clearInterval(chatTimer); return; }
  try {
    const d = await api(`/api/requirements/${chatCtx.rid}/offers/${chatCtx.oid}/messages`);
    if (!$("#msgs")) return;
    $("#chatTitle").textContent = "💬 Chat with " + d.with;
    const m = $("#msgs"), nearEnd = scroll || m.scrollHeight - m.scrollTop - m.clientHeight < 60;
    m.innerHTML = d.messages.length ? d.messages.map(x => { const mine = x.fromId === me.id;
      return `<div style="align-self:${mine ? "flex-end" : "flex-start"};max-width:80%;padding:7px 11px;border-radius:12px;background:${mine ? "var(--ac)" : "var(--card)"};color:${mine ? "#fff" : "var(--tx)"};border:1px solid var(--bd)">
      ${esc(x.text)}<div style="font-size:10px;opacity:.7;text-align:right">${new Date(x.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</div></div>`; }).join("")
      : '<span class="mu" style="font-size:13px">No messages yet. Ask about scope, samples or timing.</span>';
    if (nearEnd) m.scrollTop = m.scrollHeight;
  } catch { /* keep last view */ }
}
async function sendMsg() {
  const i = $("#cm"), text = i.value.trim(); if (!text) return;
  await api(`/api/requirements/${chatCtx.rid}/offers/${chatCtx.oid}/messages`, "POST", { text });
  i.value = ""; await drawChat(true);
}

(async () => { try { me = await api("/api/me"); startPolling(); home(); } catch { authScreen(); } })();

/* ---------- PWA: service worker + install button ---------- */
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
let installEvt = null;
window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault(); installEvt = e;
  const b = document.createElement("button");
  b.textContent = "Install app"; b.className = "sm";
  b.style.cssText = "position:fixed;bottom:16px;right:16px;z-index:9;box-shadow:0 4px 14px rgba(0,0,0,.2)";
  b.onclick = async () => { installEvt.prompt(); await installEvt.userChoice; installEvt = null; b.remove(); };
  document.body.appendChild(b);
});
window.addEventListener("online", () => toast("Back online"));
window.addEventListener("offline", () => toast("You are offline.", "err"));
