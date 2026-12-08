/* SceneScout front end. Plain JS, no build step. */
"use strict";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const enc = encodeURIComponent;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const PER = 5, MAXC = 6;

const api = {
  async req(method, url, body) {
    const r = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.detail || `HTTP ${r.status}`);
    return data;
  },
  get: u => api.req("GET", u), post: (u, b) => api.req("POST", u, b), put: (u, b) => api.req("PUT", u, b),
  patch: (u, b) => api.req("PATCH", u, b), del: u => api.req("DELETE", u),
};

function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { return null; } }

const S = { meta: null, profile: null, settings: null, project: null, rows: [], active: 0, queue: [], running: 0, screen: "",
  lang: store("ss-lang") === "en" ? "en" : "vi" };

/* ---------------- language ----------------
   Every UI string is written once in both languages: L("tiếng Việt", "English"). Server data (narration,
   descriptions, keywords) is never translated. */
const L = (vi, en) => (S.lang === "en" ? en : vi);
const TABS = () => [["history", L("Lịch sử", "Archives")], ["stock", "Stock"], ["library", L("Đã dùng", "Used")], ["manual", L("Thủ công", "Manual")]];
const SRC_LABEL = { "Đã dùng": ["Đã dùng", "Used"], "Thủ công": ["Thủ công", "Manual"], "Manual": ["Thủ công", "Manual"] };
const srcLabel = s => (SRC_LABEL[s] ? L(...SRC_LABEL[s]) : s);

function applyChrome() {
  document.documentElement.lang = S.lang;
  $("#btnReanalyze").textContent = L("Phân tích lại", "Re-analyze");
  $("#btnExport").textContent = L("Xuất ảnh", "Export");
  $("#btnStats").textContent = L("Thống kê", "Insights");
  $("#btnSettings").textContent = L("Cài đặt", "Settings");
  $("#btnBrowser").textContent = L("Mở trong trình duyệt", "Open in browser");
  $("#btnBrowser").title = L("Mở SceneScout trong trình duyệt (kéo thả ảnh từ Google dễ hơn)", "Open SceneScout in your browser (easier drag-and-drop from Google)");
  $("#btnHelp").title = L("Phím tắt", "Keyboard shortcuts");
  $("#btnLang").textContent = S.lang === "en" ? "VI" : "EN";
  $("#btnLang").title = L("Switch to English", "Chuyển sang tiếng Việt");
}
async function setLang(lang) {
  S.lang = lang; store("ss-lang", lang); applyChrome();
  if (S.profile) S.settings = await api.put(`/api/profiles/${S.profile.id}/settings`, { ui_lang: lang }).catch(() => S.settings);
  if (S.screen === "profiles") showProfiles();
  else if (S.screen === "home") showHome();
  else if (S.screen === "editor") { renderEditor(); setActive(S.active, false); }
}

/* ---------------- small UI helpers ---------------- */
function toast(msg, ms = 2800) {
  const t = $("#toast"); t.textContent = msg; t.style.display = "block";
  clearTimeout(t._h); t._h = setTimeout(() => (t.style.display = "none"), ms);
}
function modal(html, wide = false) {
  $("#dialog").className = "dialog" + (wide ? " wide" : "");
  $("#dialog").innerHTML = html; $("#modal").classList.add("show");
  return $("#dialog");
}
function closeModal() { $("#modal").classList.remove("show"); }
$("#modal").addEventListener("click", e => { if (e.target.id === "modal" || e.target.matches("[data-close]")) closeModal(); });
const isTyping = el => el && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
const fileToDataURL = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
const fmtDate = t => new Date(t * 1000).toLocaleString(S.lang === "en" ? "en-GB" : "vi-VN", { dateStyle: "short", timeStyle: "short" });
const fmtDur = s => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0"); };
const fmtNum = (n, digits = 0) => Number(n || 0).toLocaleString(S.lang === "en" ? "en-US" : "vi-VN", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
function header(mode) {
  const ed = mode === "editor";
  $("#chips").classList.toggle("hidden", !ed);
  $("#btnExport").classList.toggle("hidden", !ed);
  $("#btnReanalyze").classList.toggle("hidden", !ed);
  $("#btnStats").classList.toggle("hidden", !ed);
  $("#btnProfile").classList.toggle("hidden", !S.profile);
  $("#btnSettings").classList.toggle("hidden", !S.profile);
  if (S.profile) $("#btnProfile").textContent = "👤 " + S.profile.name;
  if (!ed) $("#bar").style.width = "0";
}

async function pollJob(id, title) {
  const d = modal(`<h3>${esc(title)}</h3><p id="jobMsg" class="muted">${L("Đang bắt đầu…", "Starting…")}</p><div class="card" style="padding:0;height:8px"><div id="jobBar" style="height:8px;width:0;background:var(--amber);border-radius:8px"></div></div>`);
  while (true) {
    await new Promise(r => setTimeout(r, 700));
    const j = await api.get(`/api/jobs/${id}`);
    const pct = j.total ? Math.round(100 * j.done / j.total) : 5;
    $("#jobBar", d).style.width = pct + "%";
    $("#jobMsg", d).textContent = j.stage === "context" ? L("AI đang đọc toàn bộ kịch bản…", "The AI is reading the whole script…") :
      j.stage === "rows" ? L(`Đang viết từ khóa: ${j.done}/${j.total} dòng`, `Writing keywords: ${j.done}/${j.total} rows`) :
      j.stage === "download" ? L(`Đang tải ảnh: ${j.done}/${j.total}`, `Downloading media: ${j.done}/${j.total}`) :
      j.stage === "render" ? L(`Đang dựng video: ${j.done}/${j.total} cảnh`, `Rendering video: ${j.done}/${j.total} shots`) :
      j.stage === "finish" ? L("Đang ghép video và giọng đọc…", "Joining video and voice-over…") : L("Đang xử lý…", "Working…");
    if (j.status === "done") { closeModal(); return j.result; }
    if (j.status === "error") { closeModal(); throw new Error(j.message); }
  }
}

/* ---------------- profiles ---------------- */
async function showProfiles() {
  S.screen = "profiles"; S.profile = null; header("profiles");
  $("#crumb").textContent = "";
  const list = await api.get("/api/profiles");
  $("#view").innerHTML = `<section class="screen">
    <h2>${L("Ai đang làm việc?", "Who is working?")}</h2><p class="muted">${L("Mỗi người một hồ sơ: dự án, cài đặt và khóa API riêng. Thư viện ảnh đã dùng thì dùng chung.", "One profile per person: own projects, settings and API keys. The library of used images is shared.")}</p>
    <div class="cards">${list.map(p => `<div class="card click" data-id="${p.id}"><div class="name">👤 ${esc(p.name)}</div><div class="muted tiny">${L("Tạo", "Created")} ${fmtDate(p.created)}</div></div>`).join("")}
      <div class="card"><div class="field" style="margin:0"><label>${L("Hồ sơ mới", "New profile")}</label><input id="newProfile" placeholder="${L("Tên của bạn", "Your name")}"></div>
      <div class="acts" style="margin-top:10px"><button class="btn primary small" id="addProfile">${L("Tạo hồ sơ", "Create profile")}</button></div></div>
    </div></section>`;
  $$(".card.click").forEach(c => c.onclick = () => chooseProfile(list.find(p => p.id == c.dataset.id)));
  const add = async () => {
    const name = $("#newProfile").value.trim(); if (!name) return;
    try { const r = await api.post("/api/profiles", { name }); chooseProfile({ id: r.id, name }); }
    catch (e) { toast(L("Tên này đã có. Chọn tên khác.", "That name is taken. Pick another.")); }
  };
  $("#addProfile").onclick = add;
  $("#newProfile").onkeydown = e => { if (e.key === "Enter") add(); };
}
async function chooseProfile(p) {
  S.profile = p; store("ss-profile", p.id);
  S.settings = await api.get(`/api/profiles/${p.id}/settings`);
  if (store("ss-lang") == null && ["vi", "en"].includes(S.settings.ui_lang)) { S.lang = S.settings.ui_lang; applyChrome(); }
  showHome();
}

/* ---------------- home: projects ---------------- */
async function showHome() {
  S.screen = "home"; S.project = null; S.queue = []; header("home");
  $("#crumb").textContent = "· " + L("Dự án", "Projects");
  const all = S.settings.show_all_projects;
  const [list, ov] = await Promise.all([api.get(`/api/projects?profile=${S.profile.id}&all=${all ? 1 : 0}`), api.get(`/api/stats/overview?profile=${all ? 0 : S.profile.id}`)]);
  $("#view").innerHTML = `<section class="screen">
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <h2 style="margin-right:auto">${L("Dự án", "Projects")}</h2>
      <label class="muted tiny"><input type="checkbox" id="showAll" ${all ? "checked" : ""}> ${L("Hiện dự án của mọi hồ sơ", "Show every profile's projects")}</label>
      <button class="btn" id="btnImport">${L("Nhập file dự án", "Import project file")}</button>
      <button class="btn primary" id="btnNew">${L("+ Dự án mới", "+ New project")}</button>
    </div>
    <div class="kpis small">
      ${kpi(fmtNum(ov.projects), L("dự án", "projects"))}${kpi(fmtNum(ov.shots), L("cảnh", "shots"))}
      ${kpi(ov.shots ? Math.round(100 * ov.done / ov.shots) + "%" : "—", L("đã chọn hoặc đánh dấu", "picked or flagged"))}
      ${kpi(fmtNum(ov.library), L("tệp trong thư viện dùng chung", "files in the shared library"))}${kpi(fmtNum(ov.library_reused), L("tệp dùng ở nhiều video", "files reused across videos"))}
    </div>
    ${list.length ? `<div class="cards">${list.map(projectCard).join("")}</div>` :
      `<div class="empty" style="margin-top:18px"><h3>${L("Chưa có dự án nào", "No projects yet")}</h3><p>${L("Bấm “+ Dự án mới” và nạp file SRT của kịch bản.", "Click “+ New project” and load the script's SRT file.")}</p></div>`}
  </section>`;
  $("#showAll").onchange = async e => { S.settings = await api.put(`/api/profiles/${S.profile.id}/settings`, { show_all_projects: e.target.checked }); showHome(); };
  $("#btnNew").onclick = newProjectDialog;
  $("#btnImport").onclick = () => pickFile(".json", async f => {
    try { const r = await api.post("/api/projects/import", { profile_id: S.profile.id, content: await f.text() }); toast(L("Đã nhập dự án", "Project imported")); openProject(r.id); }
    catch (e) { toast(L("File dự án không hợp lệ: ", "Not a valid project file: ") + e.message, 5000); }
  });
  $$("[data-open]").forEach(b => b.onclick = () => openProject(+b.dataset.open));
  $$("[data-dup]").forEach(b => b.onclick = async () => { await api.post(`/api/projects/${b.dataset.dup}/duplicate`, { profile_id: S.profile.id }); showHome(); });
  $$("[data-pkg]").forEach(b => b.onclick = () => { location.href = `/api/projects/${b.dataset.pkg}/package`; });
  $$("[data-del]").forEach(b => b.onclick = async () => { if (confirm(L("Xóa dự án này? Ảnh đã xuất và thư viện không bị xóa.", "Delete this project? Exported files and the library are kept."))) { await api.del(`/api/projects/${b.dataset.del}`); showHome(); } });
}
const kpi = (value, label, cls = "") => `<div class="kpi ${cls}"><div class="v">${value}</div><div class="l">${esc(label)}</div></div>`;
function projectCard(p) {
  const pct = p.n_rows ? Math.round(100 * p.n_done / p.n_rows) : 0;
  return `<div class="card"><div class="name">${esc(p.name)}</div>
    <div class="muted tiny">${p.n_rows} ${L("dòng", "rows")} · ${esc(p.owner || "")} · ${L("sửa", "edited")} ${fmtDate(p.updated)}</div>
    <div class="bar2"><div style="width:${pct}%"></div></div><div class="muted tiny">${L("Đã chọn hoặc đánh dấu", "Picked or flagged")} ${p.n_done}/${p.n_rows}</div>
    <div class="acts"><button class="btn primary small" data-open="${p.id}">${L("Mở", "Open")}</button><button class="btn small" data-dup="${p.id}">${L("Nhân bản", "Duplicate")}</button>
    <button class="btn small" data-pkg="${p.id}" title="${L("Tải file dự án để chuyển cho người khác", "Download the project file to hand it to someone else")}">${L("Tải file", "Download")}</button><button class="btn small danger" data-del="${p.id}">${L("Xóa", "Delete")}</button></div></div>`;
}
function pickFile(accept, cb) {
  const f = $("#filePick"); f.accept = accept; f.value = "";
  f.onchange = () => f.files[0] && cb(f.files[0]); f.click();
}
function newProjectDialog() {
  const hasAI = (S.settings.ai_chain || []).some(c => c.model);
  const d = modal(`<h3>${L("Dự án mới", "New project")}</h3>
    <div class="field"><label>${L("File kịch bản (SRT khuyên dùng; CSV từ khóa hoặc TXT cũng được)", "Script file (SRT recommended; a keyword CSV or plain TXT also works)")}</label><input type="file" id="npFile" accept=".srt,.csv,.txt"></div>
    <div class="field"><label>${L("Tên dự án", "Project name")}</label><input id="npName" placeholder="${L("Lấy theo tên file nếu bỏ trống", "Taken from the file name if empty")}"></div>
    <div class="grid2"><div class="field"><label>${L("Title video (tùy chọn)", "Video title (optional)")}</label><input id="npTitle"></div>
    <div class="field"><label>${L("Mô tả thumbnail (tùy chọn)", "Thumbnail description (optional)")}</label><input id="npThumb" placeholder="${L("Chủ thể, chữ trên thumbnail", "Subject, text on the thumbnail")}"></div></div>
    <div class="field"><label>${L("Cách phân tích kịch bản", "How to analyze the script")}</label><div class="radio">
      <label><input type="radio" name="npMode" value="quick" ${!hasAI ? "checked" : ""}> ${L("Nhanh (offline, miễn phí)", "Quick (offline, free)")}</label>
      <label><input type="radio" name="npMode" value="ai" ${hasAI ? "checked" : "disabled"}> ${L("AI qua API (tự động)", "AI over API (automatic)")}</label>
      <label><input type="radio" name="npMode" value="chat"> ${L("Chat AI (dán qua Claude / ChatGPT / Gemini, không cần API)", "Chat AI (paste via Claude / ChatGPT / Gemini, no API key)")}</label></div>
      ${hasAI ? "" : (S.settings.ai_chain || []).length
        ? `<div class="tip">${L("Bạn đã thêm nhà cung cấp AI nhưng <b>chưa chọn Model</b>. Vào Cài đặt → AI, bấm ⟳ để chọn model (hoặc chỉ cần bấm Lưu, SceneScout sẽ tự chọn).", "You added an AI provider but <b>no model is selected</b>. Open Settings → AI and click ⟳ to pick one (or just click Save and SceneScout picks one).")}</div>`
        : `<div class="tip">${L("Chưa cài AI. Vào <b>Cài đặt → AI</b> để thêm ChatGPT, Claude, Gemini, DeepSeek hoặc một lựa chọn miễn phí.", "No AI set up. Open <b>Settings → AI</b> to add ChatGPT, Claude, Gemini, DeepSeek or a free option.")}</div>`}</div>
    <div class="end"><button class="btn" data-close>${L("Hủy", "Cancel")}</button><button class="btn primary" id="npGo">${L("Tạo dự án", "Create project")}</button></div>`);
  $("#npGo", d).onclick = async () => {
    const f = $("#npFile", d).files[0]; if (!f) return toast(L("Chọn file kịch bản trước.", "Choose a script file first."));
    const mode = d.querySelector("[name=npMode]:checked")?.value || "quick";
    const body = { profile_id: S.profile.id, filename: f.name, content: await f.text(), name: $("#npName", d).value,
      title: $("#npTitle", d).value, thumbnail: $("#npThumb", d).value, mode: mode === "chat" ? "quick" : mode };
    let created = null;
    try {
      const r = await api.post("/api/projects", body); created = r.id;
      if (r.job) {
        const rep = await pollJob(r.job, mode === "chat" ? L("Đang chia dòng", "Splitting rows") : L("Đang phân tích kịch bản", "Analyzing the script"));
        await openProject(r.id);
        if (mode === "chat") chatBridge(); else reportAnalysis(rep);
      } else openProject(r.id);
    } catch (e) {
      if (created) await openProject(created);
      modal(`<h3>${L("Chưa phân tích được bằng AI", "AI analysis did not work")}</h3><p>${esc(e.message)}</p><p class="muted tiny">${L("Dự án vẫn được tạo với từ khóa chế độ Nhanh. Sửa xong trong Cài đặt → AI thì bấm “Phân tích lại bằng AI”.", "The project was still created with Quick-mode keywords. Fix Settings → AI, then click “Re-analyze with AI”.")}</p><div class="end"><button class="btn" data-close>${L("Để sau", "Later")}</button><button class="btn primary" id="goAI">${L("Mở Cài đặt AI", "Open AI settings")}</button></div>`);
      $("#goAI")?.addEventListener("click", () => { closeModal(); showSettings(); });
      if (!created) showHome();
    }
  };
}
function reportAnalysis(rep) {
  if (!rep) return;
  if (rep.mode !== "ai") return toast(L("Đã phân tích bằng chế độ Nhanh (không có mô tả tiếng Việt).", "Analyzed in Quick mode (no shot descriptions)."), 4000);
  const fb = (rep.fallback_rows || []).length;
  const used = Object.entries(rep.providers || {}).map(([k, n]) => `${esc(S.meta.providers[k]?.label || k)}: ${n} ${L("lượt", "calls")}`).join(", ");
  modal(`<h3>${L("AI đã phân tích xong", "AI analysis finished")}</h3>
    <p>${rep.calls} ${L("lượt gọi AI", "AI calls")} · ${used || "—"}</p>
    ${fb ? `<div class="tip">${L(`${fb} dòng AI không trả lời được nên dùng chế độ Nhanh`, `${fb} rows got no AI answer and use Quick mode`)}: #${rep.fallback_rows.slice(0, 20).join(", #")}${fb > 20 ? "…" : ""}</div>` : `<p class="muted">${L("Mọi dòng đều có mô tả và từ khóa từ AI.", "Every row has an AI description and keywords.")}</p>`}
    ${(rep.log || []).length ? `<details style="margin-top:10px"><summary class="muted tiny">${L("Nhật ký kỹ thuật", "Technical log")} (${rep.log.length})</summary><pre class="tiny" style="white-space:pre-wrap">${esc(rep.log.slice(-8).join("\n"))}</pre></details>` : ""}
    <div class="end"><button class="btn primary" data-close>OK</button></div>`);
}

/* ---------------- editor ---------------- */
async function openProject(id) {
  S.screen = "editor"; header("editor");
  const p = await api.get(`/api/projects/${id}`);
  S.project = p; S.active = 0; S.queue = [];
  S.rows = p.rows.map(r => ({ ...r, sel: r.sel ? JSON.parse(r.sel) : null, cands: r.cands || {}, tab: "history", kind: "image", page: 0, status: {} }));
  renderEditor();
  setActive(0, false);
  S.rows.forEach((r, i) => { if (!r.cands.history) enqueue(i, "history"); });
}
function renderEditor() {
  const p = S.project, id = p.id;
  $("#crumb").innerHTML = `· <a href="#" id="toHome">${L("Dự án", "Projects")}</a> · <b contenteditable="true" id="pName" spellcheck="false">${esc(p.name)}</b>`;
  $("#toHome").onclick = e => { e.preventDefault(); showHome(); };
  $("#pName").onblur = e => { const name = e.target.textContent.trim() || p.name; p.name = name; api.patch(`/api/projects/${id}`, { name }); };
  $("#pName").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } };
  const quick = ["quick", "pending", ""].includes(p.analysis || "");
  $("#view").innerHTML = `${quick ? `<div class="tip" style="margin:12px 18px 0;display:flex;gap:12px;align-items:center;flex-wrap:wrap">
      <span>${L("Dự án này đang dùng từ khóa của chế độ <b>Nhanh</b>: chưa có mô tả cảnh tiếng Việt và từ khóa chưa hiểu ngữ cảnh.", "This project uses <b>Quick</b>-mode keywords: no shot descriptions yet, and keywords do not understand context.")}</span>
      <button class="btn small primary" id="toAI">${L("Phân tích lại bằng AI", "Re-analyze with AI")}</button><button class="btn small" id="toChat">${L("Dùng chat AI (không cần API)", "Use chat AI (no API key)")}</button></div>` : ""}
    <section class="screen wide" id="rows"></section>`;
  $("#toAI")?.addEventListener("click", () => $("#btnReanalyze").click());
  $("#toChat")?.addEventListener("click", () => chatBridge());
  const host = $("#rows");
  S.rows.forEach((r, i) => host.appendChild(rowEl(r, i)));
  computeChoices(); S.rows.forEach((_, i) => renderStrip(i));
  updateCounts();
}

const ckey = r => r.tab === "stock" ? `stock_${r.kind}` : r.tab;
const visible = r => r.cands[ckey(r)] || [];
const pname = () => S.project?.name || "";

function rowEl(r, i) {
  const el = document.createElement("section");
  el.className = "row"; el.id = "r" + i;
  el.innerHTML = `<div class="meta">
      <div class="head"><span class="stt">#${r.stt}</span><span class="tc">${esc(r.start)}${r.end ? " – " + esc(r.end) : ""}</span><span class="flagb"></span></div>
      <div class="lead">${esc(r.loidan)}</div>${r.mota && r.mota !== r.loidan ? `<div class="desc">${esc(r.mota)}</div>` : ""}
      <div class="kwline"><input class="kw" value="${esc(r.keyword)}" title="${L("Từ khóa chính", "Main keyword")}"><input class="kw phu" value="${esc(r.keyword_phu)}" placeholder="${L("từ khóa phụ", "fallback keyword")}" title="${L("Từ khóa phụ", "Fallback keyword")}"></div>
      <div class="acts"><button class="btn small" data-act="search">${L("Tìm lại", "Search again")}</button><button class="btn small" data-act="google">Google</button>
        <button class="btn small" data-act="envato">Envato</button><button class="btn small ai" data-act="ai">${L("Cần ảnh AI", "Needs AI image")}</button><button class="btn small env" data-act="env">${L("Dùng Envato", "Use Envato")}</button></div>
    </div>
    <div><div class="tabs"></div><div class="strip"></div></div>`;
  el.addEventListener("click", e => {
    if (S.active !== i) setActive(i, false);
    const t = e.target.closest("[data-tab]");
    if (t) return switchTab(i, t.dataset.tab);
    const k = e.target.closest("[data-kind]");
    if (k) { r.kind = k.dataset.kind; r.page = 0; renderStrip(i); if (!r.cands[ckey(r)]) enqueue(i, "stock", true); return; }
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.k != null) return pick(i, +b.dataset.k, false);
    ({ search: () => research(i), google: () => openGoogle(i), envato: () => openEnvato(i), ai: () => toggleFlag(i, "AI"), env: () => toggleFlag(i, "ENVATO"),
       more: () => { r.page = (r.page + 1) % Math.max(1, Math.ceil(visible(r).length / PER)); renderStrip(i); } })[b.dataset.act]?.();
  });
  el.addEventListener("dblclick", e => { const s = e.target.closest(".slot"); if (s) preview(i, +s.dataset.k); });
  const [k1, k2] = $$("input.kw", el);
  const saveKw = () => { r.keyword = k1.value.trim(); r.keyword_phu = k2.value.trim(); patchRow(r, { keyword: r.keyword, keyword_phu: r.keyword_phu }); };
  [k1, k2].forEach(inp => { inp.onchange = saveKw; inp.onkeydown = e => { if (e.key === "Enter") { saveKw(); research(i); inp.blur(); } if (e.key === "Escape") inp.blur(); }; });
  el.addEventListener("dragover", e => { e.preventDefault(); $(".drop", el)?.classList.add("over"); });
  el.addEventListener("dragleave", e => { if (!el.contains(e.relatedTarget)) $(".drop", el)?.classList.remove("over"); });
  el.addEventListener("drop", e => { $(".drop", el)?.classList.remove("over"); handleDrop(e, i); });
  return el;
}

function renderStrip(i) {
  const r = S.rows[i], el = $("#r" + i); if (!el) return;
  el.classList.toggle("flagged", !!r.flag);
  $(".acts .ai", el).classList.toggle("on-ai", r.flag === "AI");
  $(".acts .env", el).classList.toggle("on-env", r.flag === "ENVATO");
  $(".flagb", el).innerHTML = r.flag === "AI" ? `<span class="badge ai">${L("Cần ảnh AI", "Needs AI image")}</span>` : r.flag === "ENVATO" ? '<span class="badge env">Envato</span>' : "";
  $(".tabs", el).innerHTML = TABS().map(([k, label]) => {
    const n = k === "stock" ? (r.cands.stock_image?.length || 0) + (r.cands.stock_video?.length || 0) : (r.cands[k]?.length || 0);
    return `<button class="tab ${r.tab === k ? "on" : ""}" data-tab="${k}">${label}${n ? `<span class="n">${n}</span>` : ""}</button>`;
  }).join("") + (r.tab === "stock" ? ` <button class="tab ${r.kind === "image" ? "on" : ""}" data-kind="image">${L("Ảnh", "Photos")}</button><button class="tab ${r.kind === "video" ? "on" : ""}" data-kind="video">Video</button>` : "");
  const list = visible(r), start = r.page * PER, view = list.slice(start, start + PER);
  let html = view.map((c, n) => {
    const k = start + n;
    const isSel = r.sel && r.sel.full === c.full, isDef = !r.sel && r._def && r._def.full === c.full;
    const used = (c.used_in || []).filter(x => x !== pname());
    const badge = S.settings.show_used_badge && used.length ? `<span class="used" title="${L("Đã dùng ở", "Used in")}: ${esc(used.join(", "))}">${L("đã dùng", "used")}</span>` : "";
    return `<button class="slot ${isSel ? "sel" : isDef ? "def" : ""}" data-k="${k}" title="${esc(c.title || "")}${c.credit ? " — " + esc(c.credit) : ""}">
      <img loading="lazy" src="${esc(c.thumb)}" alt="" onerror="this.style.opacity=.15"><span class="num">${n + 1}</span>
      ${c.kind === "video" ? `<span class="play">▶ ${c.duration ? c.duration + "s" : ""}</span>` : ""}${badge}<span class="src">${esc(srcLabel(c.source))}</span></button>`;
  }).join("");
  html += `<div class="side">${list.length > PER ? `<button class="more" data-act="more">${L("Khác", "More")} ${r.page + 1}/${Math.ceil(list.length / PER)}</button>` : ""}<div class="drop">${L("Thả / dán ảnh Google, Envato", "Drop / paste from Google, Envato")}</div></div>`;
  const st = r.status[ckey(r)];
  if (st === "loading") html += `<div class="state">${L("Đang tìm…", "Searching…")}</div>`;
  else if (st === "error") html += `<div class="state err">${esc(r.err || L("Lỗi khi tìm. Bấm Tìm lại.", "Search failed. Click Search again."))}</div>`;
  else if (st === "done" && !list.length) html += `<div class="state">${r.tab === "stock" && !hasStockKeys() ? L("Chưa có khóa Pexels / Pixabay / Unsplash. Thêm trong Cài đặt → Nguồn ảnh (miễn phí).", "No Pexels / Pixabay / Unsplash key yet. Add one in Settings → Stock sources (free).") : r.tab === "manual" ? L("Kéo ảnh từ Google hoặc Envato vào đây, hoặc Ctrl+V.", "Drag an image from Google or Envato here, or press Ctrl+V.") : L("Không có kết quả. Sửa từ khóa rồi Tìm lại, hoặc thử tab khác.", "No results. Edit the keyword and search again, or try another tab.")}</div>`;
  else if (r.tab === "manual" && !list.length) html += `<div class="state">${L("Bấm Google hoặc Envato, rồi kéo ảnh vào ô bên cạnh hoặc chuột phải → Sao chép hình ảnh → Ctrl+V.", "Click Google or Envato, then drag an image into the box, or right-click → Copy image → Ctrl+V.")}</div>`;
  $(".strip", el).innerHTML = html;
}
const hasStockKeys = () => Object.values(S.settings.source_keys || {}).some(Boolean);

function computeChoices() {
  const used = new Set();
  // Hand-picked media anywhere in the project is off limits for defaults, not only picks above this row.
  for (const r of S.rows) if (r.sel && !r.flag) used.add(r.sel.full);
  for (const r of S.rows) {
    r._def = null;
    if (r.flag || r.sel) continue;
    const pool = [...(r.cands.history || []), ...(r.cands.stock_image || []), ...(r.cands.manual || [])];
    r._def = pool.find(c => !used.has(c.full)) || pool[0] || null;
    if (r._def) used.add(r._def.full);
  }
}
/* The default the UI would export for each row that has no manual pick; the server needs it for checks, stats and export. */
function defaultsMap() {
  computeChoices();
  const defaults = {};
  S.rows.forEach(r => { if (!r.sel && !r.flag && r._def) defaults[r.stt] = r._def; });
  return defaults;
}
function refreshAll() { computeChoices(); S.rows.forEach((_, i) => renderStrip(i)); updateCounts(); }

function updateCounts() {
  const n = S.rows.length, searched = S.rows.filter(r => r.status.history === "done" || r.cands.history).length;
  $("#cProg").textContent = L(`Đã tìm ${searched}/${n}`, `Searched ${searched}/${n}`);
  $("#bar").style.width = n ? (100 * searched / n) + "%" : "0";
  $("#cPicked").textContent = L("Chọn tay ", "Picked ") + S.rows.filter(r => r.sel && !r.flag).length;
  $("#cAI").textContent = L("Cần ảnh AI ", "AI images ") + S.rows.filter(r => r.flag === "AI").length;
  $("#cEnv").textContent = "Envato " + S.rows.filter(r => r.flag === "ENVATO").length;
}
function setActive(i, scroll = true) {
  if (!S.rows.length) return;
  i = Math.max(0, Math.min(S.rows.length - 1, i));
  $("#r" + S.active)?.classList.remove("active"); S.active = i;
  const el = $("#r" + i); el.classList.add("active");
  if (scroll) el.scrollIntoView({ block: "center", behavior: "smooth" });
}
const gotoStt = stt => { const i = S.rows.findIndex(r => r.stt === +stt); if (i >= 0) { closeModal(); setActive(i); } };

/* actions */
const patchTimers = {};
function patchRow(r, fields) {
  return api.patch(`/api/projects/${S.project.id}/rows/${r.stt}`, { ...fields, editor: S.profile.id }).catch(() => toast(L("Không lưu được. Kiểm tra cửa sổ SceneScout còn mở.", "Could not save. Check that the SceneScout window is still open.")));
}
function saveCands(r) { clearTimeout(patchTimers[r.stt]); patchTimers[r.stt] = setTimeout(() => patchRow(r, { cands: r.cands }), 800); }
function pick(i, k, advance) {
  const r = S.rows[i], c = visible(r)[k]; if (!c) return;
  r.sel = (r.sel && r.sel.full === c.full && !advance) ? null : c; r.flag = "";
  patchRow(r, { sel: r.sel ? r.sel : "", flag: "" });
  refreshAll(); if (advance) setActive(i + 1);
}
function toggleFlag(i, f) { const r = S.rows[i]; r.flag = r.flag === f ? "" : f; patchRow(r, { flag: r.flag }); refreshAll(); }
function switchTab(i, tab) {
  const r = S.rows[i]; r.tab = tab; r.page = 0; renderStrip(i);
  if (tab !== "manual" && !r.cands[ckey(r)]) enqueue(i, tab, true);
}
function research(i) { const r = S.rows[i]; delete r.cands[ckey(r)]; enqueue(i, r.tab === "manual" ? "history" : r.tab, true); }
const kwOf = r => r.keyword || r.keyword_phu || r.loidan;
function openGoogle(i) { const r = S.rows[i]; switchTab(i, "manual"); window.open("https://www.google.com/search?udm=2&q=" + enc(kwOf(r)), "ss-google"); }
function openEnvato(i) {
  const r = S.rows[i]; switchTab(i, "manual");
  const slug = kwOf(r).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  window.open("https://elements.envato.com/stock-video/" + slug, "ss-envato");
}

/* search queue */
function enqueue(i, tab, front = false) {
  S.queue = S.queue.filter(x => !(x.i === i && x.tab === tab));
  const job = { i, tab, pid: S.project.id }; front ? S.queue.unshift(job) : S.queue.push(job);
  const r = S.rows[i]; r.status[tab === "stock" ? `stock_${r.kind}` : tab] = "loading"; if (r.tab === tab) renderStrip(i);
  pump();
}
function pump() {
  while (S.running < MAXC && S.queue.length) {
    const job = S.queue.shift(); S.running++;
    doSearch(job).finally(() => { S.running--; if (S.screen === "editor") updateCounts(); pump(); });
  }
}
async function doSearch({ i, tab, pid }) {
  const r = S.rows[i]; if (!r || !S.project || S.project.id !== pid) return;
  const key = tab === "stock" ? `stock_${r.kind}` : tab;
  try {
    const res = await api.get(`/api/search?tab=${tab}&kind=${r.kind}&q=${enc(r.keyword)}&q2=${enc(r.keyword_phu)}&profile=${S.profile.id}`);
    r.cands[key] = res.results || [];
    r.status[key] = "done"; r.err = (res.errors || []).length && !r.cands[key].length ? res.errors.join(" · ") : "";
    if (r.err) r.status[key] = "error";
    saveCands(r);
  } catch (e) { r.status[key] = "error"; r.err = e.message; }
  if (!S.project || S.project.id !== pid) return;
  computeChoices(); renderStrip(i);
}

/* manual drop / paste */
async function addManual(i, src, sourceName) {
  const r = S.rows[i];
  let url = src;
  if (src.startsWith("data:")) {
    try { url = (await api.post("/api/upload", { data: src })).url; } catch (e) { return toast(L("Không đọc được ảnh vừa thả: ", "Could not read the dropped image: ") + e.message); }
  }
  const c = { id: "man:" + Date.now(), source: sourceName || "Thủ công", kind: /\.(mp4|webm)(\?|$)/i.test(url) ? "video" : "image", thumb: url, full: url, title: L("Thêm tay", "Added by hand") };
  r.cands.manual = [c, ...(r.cands.manual || []).filter(x => x.full !== url)];
  r.tab = "manual"; r.page = 0; r.sel = c; r.flag = "";
  patchRow(r, { cands: r.cands, sel: c, flag: "" }); refreshAll();
  toast(L(`Đã thêm vào dòng #${r.stt}`, `Added to row #${r.stt}`));
}
async function handleDrop(e, i) {
  e.preventDefault();
  const dt = e.dataTransfer;
  if (dt.files?.length && /^(image|video)\//.test(dt.files[0].type)) return addManual(i, await fileToDataURL(dt.files[0]));
  const uri = (dt.getData("text/uri-list") || "").split("\n").map(s => s.trim()).find(s => s && !s.startsWith("#")) || "";
  const html = dt.getData("text/html") || "";
  const m = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  const g = uri.match(/[?&]imgurl=([^&]+)/);
  let url = g ? decodeURIComponent(g[1]) : m ? m[1].replace(/&amp;/g, "&") : (uri || (dt.getData("text/plain") || "").trim());
  const from = /envato/i.test(uri + html) ? "Envato" : /google|gstatic/i.test(uri + html + url) ? "Google" : "Thủ công";
  if (/^(https?:|data:image)/.test(url)) addManual(i, url, from); else toast(L("Không đọc được ảnh. Thử chuột phải → Sao chép hình ảnh rồi Ctrl+V.", "Could not read that image. Try right-click → Copy image, then Ctrl+V."));
}
document.addEventListener("paste", async e => {
  if (S.screen !== "editor" || isTyping(e.target)) return;
  for (const it of e.clipboardData.items) if (/^image\//.test(it.type)) { e.preventDefault(); return addManual(S.active, await fileToDataURL(it.getAsFile())); }
  const t = (e.clipboardData.getData("text") || "").trim();
  if (/^https?:\/\//.test(t)) { e.preventDefault(); addManual(S.active, t); }
});

/* preview */
function preview(i, k) {
  const r = S.rows[i], c = visible(r)[k]; if (!c) return;
  const media = c.kind === "video" ? `<video src="${esc(c.full)}" controls autoplay muted></video>` : `<img src="${esc(c.full)}" alt="">`;
  const d = modal(`<div class="preview">${media}</div><p><b>${esc(c.title || "")}</b><br><span class="muted tiny">${esc(srcLabel(c.source))}${c.credit ? " · " + esc(c.credit) : ""}${c.license ? " · " + esc(c.license) : ""}${c.w ? " · " + c.w + "px" : ""}</span></p>
    <div class="end">${c.page ? `<a class="btn small" href="${esc(c.page)}" target="_blank" rel="noopener">${L("Trang nguồn", "Source page")}</a>` : ""}<button class="btn" data-close>${L("Đóng", "Close")}</button><button class="btn primary" id="pvPick">${c.kind === "video" ? L("Chọn video này", "Use this video") : L("Chọn ảnh này", "Use this image")}</button></div>`, true);
  $("#pvPick", d).onclick = () => { closeModal(); pick(i, k, true); };
}

/* ---------------- pre-export checks ---------------- */
const LEVEL = { error: ["Phải sửa", "Must fix"], warn: ["Nên xem", "Review"], info: ["Lưu ý", "Note"] };
function issueText(x) {
  const p = x.params || {};
  const T = {
    duplicate: [`Cùng một ảnh dùng cho ${p.count} cảnh${p.adjacent ? " liền nhau" : ""}`, `The same file is used on ${p.count} shots${p.adjacent ? ", back to back" : ""}`],
    missing: ["Chưa có ảnh: sẽ thành khung giữ chỗ trên timeline", "No media: becomes a placeholder card on the timeline"],
    low_res: [`Ảnh nhỏ (thấp nhất ${p.min_width}px): sẽ mờ trên timeline ${p.target}px`, `Low resolution (down to ${p.min_width}px): will look soft on a ${p.target}px timeline`],
    license_copyrighted: ["Ảnh lấy từ Google: thường có bản quyền, nên thay trước khi đăng", "From Google Images: usually copyrighted, replace before publishing"],
    license_cc_nc: ["Giấy phép NC (phi thương mại): rủi ro nếu kênh bật kiếm tiền", "NonCommercial license: risky on a monetized channel"],
    license_cc_nd: ["Giấy phép ND: không được chỉnh sửa, mà zoom hoặc cắt khung cũng là chỉnh sửa", "NoDerivatives license: zooming or cropping counts as a change"],
    license_check: ["Cần tự kiểm tra quyền sử dụng trên trang nguồn", "Rights must be checked on the item page"],
    license_unknown: ["Không rõ giấy phép (ảnh thêm tay)", "Unknown license (added by hand)"],
    license_cc_by: ["Cần ghi tên tác giả (đã ghi sẵn trong credits.csv)", "Attribution required (already written to credits.csv)"],
    license_cc_by_sa: ["Cần ghi tên tác giả và giữ cùng giấy phép (CC BY-SA)", "Attribution and share-alike required (CC BY-SA)"],
    license_envato: ["Envato: cần gói Envato còn hạn và đăng ký giấy phép cho dự án", "Envato: needs an active subscription and a license registered to this project"],
    video_loops: ["Video stock ngắn hơn cảnh, sẽ được lặp lại", "Stock video is shorter than the shot and will loop"],
    auto_picked: ["Ảnh mặc định tự chọn, chưa ai xem qua", "Auto-picked defaults nobody has reviewed"],
    reused: ["Đã dùng ở video trước", "Already used in an earlier video"],
  }[x.code] || [x.code, x.code];
  return L(...T);
}
function checksHtml(res) {
  if (!res.issues.length) return `<div class="check ok">✓ ${L("Không thấy vấn đề nào. Sẵn sàng xuất.", "No problems found. Ready to export.")}</div>`;
  const s = res.summary;
  const head = `<div class="checksum">${s.error ? `<span class="lvl error">${s.error} ${L(...LEVEL.error)}</span>` : ""}${s.warn ? `<span class="lvl warn">${s.warn} ${L(...LEVEL.warn)}</span>` : ""}${s.info ? `<span class="lvl info">${s.info} ${L(...LEVEL.info)}</span>` : ""}</div>`;
  return head + `<div class="checks">${res.issues.map(x => `<div class="check ${x.level}"><span class="dot"></span><div><div>${esc(issueText(x))} <span class="muted tiny">(${x.stts.length})</span></div>
    <div class="tiny rowlinks">${x.stts.slice(0, 24).map(n => `<a href="#" data-goto="${n}">#${n}</a>`).join(" ")}${x.stts.length > 24 ? " …" : ""}</div></div></div>`).join("")}</div>`;
}
const wireGoto = d => $$("[data-goto]", d).forEach(a => a.onclick = e => { e.preventDefault(); gotoStt(a.dataset.goto); });

/* export */
async function exportAll(only, timeline = null) {
  const pending = S.queue.length + S.running;
  if (!only && pending && !confirm(L(`Còn ${pending} dòng đang tìm ảnh. Vẫn xuất ngay?`, `${pending} rows are still searching. Export anyway?`))) return;
  const defaults = defaultsMap();
  try {
    const { job } = await api.post(`/api/projects/${S.project.id}/export`, { profile_id: S.profile.id, defaults, only, timeline });
    const res = await pollJob(job, L("Đang tải ảnh về máy", "Downloading media"));
    const failSet = new Set(res.failed.map(f => f.stt));
    S.rows.forEach((r, i) => $("#r" + i).classList.toggle("fail", failSet.has(r.stt)));
    const links = res.failed.map(f => `<a href="#" data-goto="${f.stt}" title="${esc(f.reason)}">#${f.stt}</a>`).join(" ");
    const d = modal(`<h3>${res.failed.length ? L("Xong, còn vài tệp lỗi", "Done, a few files failed") : L("Đã xuất xong", "Export finished")}</h3>
      <p>${L(`${res.ok} tệp đã lưu.`, `${res.ok} files saved.`)}${res.flagged ? L(` ${res.flagged} dòng AI/Envato`, ` ${res.flagged} AI/Envato rows`) : ""}${res.missing ? L(`, ${res.missing} dòng chưa có ảnh`, `, ${res.missing} rows without media`) : ""} ${L("nằm trong", "are listed in")} <code>rows-AI-Envato-missing.csv</code>. ${L("Nguồn và giấy phép ở", "Sources and licenses are in")} <code>credits.csv</code>.</p>
      ${timelineSummary(res.timeline)}
      <p class="muted tiny" style="word-break:break-all">${esc(res.outdir)}</p>
      ${res.failed.length ? `<p>${L("Tệp lỗi (bấm để nhảy tới, chọn ảnh khác rồi tải lại)", "Failed files (click to jump there, pick another image, then retry)")}: ${links}</p>` : ""}
      <div class="end"><button class="btn small" id="openDir">${L("Mở thư mục", "Open folder")}</button>${res.failed.length ? `<button class="btn" id="retry">${L("Tải lại tệp lỗi", "Retry failed files")}</button>` : ""}<button class="btn primary" data-close>${L("Xong", "Done")}</button></div>`);
    $("#openDir", d).onclick = () => api.post("/api/open-folder", { path: res.outdir });
    wireGoto(d);
    $("#retry", d)?.addEventListener("click", () => exportAll([...failSet]));
  } catch (e) { toast(L("Xuất lỗi: ", "Export failed: ") + e.message, 6000); }
}
function timelineSummary(t) {
  if (!t || !Object.keys(t).length) return "";
  const files = [t.mp4 && `<b>scenescout-timeline.mp4</b> ${L("(kéo vào CapCut hoặc phần mềm bất kỳ, đặt ở 0:00)", "(drop on CapCut or any editor at 0:00)")}`,
    t.fcpxml && `<b>scenescout-timeline.fcpxml</b> ${L("(DaVinci Resolve: File → Import → Timeline; Final Cut: File → Import → XML)", "(DaVinci Resolve: File → Import → Timeline; Final Cut: File → Import → XML)")}`,
    t.premiere && `<b>scenescout-timeline-premiere.xml</b> (Premiere: File → Import)`].filter(Boolean);
  const warn = t.audio_dur && Math.abs(t.audio_dur - t.script_dur) > 3
    ? `<div class="tip">${L(`Giọng đọc dài ${Math.round(t.audio_dur)} giây, kịch bản SRT dài ${Math.round(t.script_dur)} giây. Kiểm tra lại có đúng file SRT của bản giọng đọc này không.`, `The voice-over is ${Math.round(t.audio_dur)} s long and the SRT script ${Math.round(t.script_dur)} s. Check that this SRT belongs to this voice-over.`)}</div>` : "";
  return `<p>Timeline:</p><ul class="tiny">${files.map(f => `<li>${f}</li>`).join("")}</ul>
    ${t.placeholders ? `<p class="tiny muted">${L(`${t.placeholders} cảnh chưa có ảnh được thay bằng khung giữ chỗ có ghi chú, để editor dễ thấy chỗ cần thay.`, `${t.placeholders} shots without media became labelled placeholder cards, so the editor can see what to replace.`)}</p>` : ""}${warn}`;
}
function exportDialog() {
  const st = S.settings;
  const d = modal(`<h3>${L("Xuất", "Export")}</h3>
    <div id="xChecks" class="checkpanel"><p class="muted tiny">${L("Đang kiểm tra trước khi xuất…", "Running pre-export checks…")}</p></div>
    <p class="muted">${L("Thư mục ảnh đặt tên theo timecode luôn được xuất. Chọn thêm:", "A folder of files named by timecode is always exported. Also export:")}</p>
    <label style="display:block;margin:8px 0"><input type="checkbox" id="xMp4" ${st.tl_mp4 ? "checked" : ""}> <b>${L("Video MP4 dựng sẵn", "Ready-made MP4")}</b> — ${L("mọi ảnh đã nằm đúng thời gian. Kéo vào CapCut, đặt ở 0:00 là khớp.", "every shot already at its time. Drop it on CapCut at 0:00 and it lines up.")}</label>
    <label style="display:block;margin:8px 0"><input type="checkbox" id="xFcp" ${st.tl_fcpxml ? "checked" : ""}> ${L("Timeline cho", "Timeline for")} <b>DaVinci Resolve / Final Cut</b> (FCPXML)</label>
    <label style="display:block;margin:8px 0"><input type="checkbox" id="xPr" ${st.tl_premiere ? "checked" : ""}> ${L("Timeline cho", "Timeline for")} <b>Premiere Pro</b> (XML)</label>
    <label style="display:block;margin:8px 0"><input type="checkbox" id="xKb" ${st.kenburns ? "checked" : ""}> ${L("Hiệu ứng zoom nhẹ cho ảnh tĩnh (tắt thì xuất nhanh hơn)", "Gentle zoom on stills (faster export when off)")}</label>
    <div class="field"><label>${L("Giọng đọc (tùy chọn) — có thì video xuất ra kèm sẵn giọng đọc để xem duyệt", "Voice-over (optional) — included in the MP4 for review")}</label><input type="file" id="xAudio" accept=".mp3,.wav,.m4a,.aac,.flac,.ogg"></div>
    <p class="muted tiny">Video ${esc(st.video_res)} · ${st.video_fps} ${L("khung hình/giây (đổi trong Cài đặt). Dựng video 30 phút mất vài phút đến hơn chục phút tùy máy.", "fps (change in Settings). A 30-minute video takes a few to ten-plus minutes depending on the computer.")}</p>
    <div class="end"><button class="btn" data-close>${L("Hủy", "Cancel")}</button><button class="btn primary" id="xGo">${L("Xuất", "Export")}</button></div>`);
  api.post(`/api/projects/${S.project.id}/checks`, { defaults: defaultsMap() }).then(res => {
    if (!$("#xChecks", d)) return;
    $("#xChecks", d).innerHTML = checksHtml(res); wireGoto($("#xChecks", d));
    if (res.summary.error) $("#xGo", d).textContent = L("Vẫn xuất", "Export anyway");
  }).catch(e => { if ($("#xChecks", d)) $("#xChecks", d).innerHTML = `<p class="muted tiny">${L("Không kiểm tra được: ", "Checks failed: ")}${esc(e.message)}</p>`; });
  $("#xGo", d).onclick = async () => {
    const tl = { mp4: $("#xMp4", d).checked, fcpxml: $("#xFcp", d).checked, premiere: $("#xPr", d).checked, kenburns: $("#xKb", d).checked };
    S.settings = await api.put(`/api/profiles/${S.profile.id}/settings`, { tl_mp4: tl.mp4, tl_fcpxml: tl.fcpxml, tl_premiere: tl.premiere, kenburns: tl.kenburns });
    const f = $("#xAudio", d).files[0];
    if (f) {
      $("#xGo", d).textContent = L("Đang nạp giọng đọc…", "Uploading voice-over…"); $("#xGo", d).disabled = true;
      try {
        const r = await fetch("/api/audio", { method: "POST", headers: { "X-Filename": encodeURIComponent(f.name) }, body: f });
        if (!r.ok) throw new Error((await r.json()).detail || r.status);
        tl.audio = (await r.json()).token;
      } catch (e) { $("#xGo", d).disabled = false; $("#xGo", d).textContent = L("Xuất", "Export"); return toast(L("Không nạp được file giọng đọc: ", "Could not load the voice-over: ") + e.message, 6000); }
    }
    closeModal();
    exportAll(null, (tl.mp4 || tl.fcpxml || tl.premiere) ? tl : null);
  };
}
$("#btnExport").onclick = exportDialog;

/* ---------------- insights (project analytics) ---------------- */
const STATUS = { picked: ["Chọn tay", "Picked"], auto: ["Tự chọn", "Auto"], ai: ["Cần ảnh AI", "AI image"], envato: ["Envato", "Envato"], missing: ["Thiếu", "Missing"] };
const LIC = { public: ["Phạm vi công cộng", "Public domain"], stock: ["Stock miễn phí", "Free stock"], envato: ["Envato", "Envato"], "cc-by": ["CC BY", "CC BY"],
  "cc-by-sa": ["CC BY-SA", "CC BY-SA"], "cc-nd": ["CC ND", "CC ND"], "cc-nc": ["CC NC", "CC NC"], check: ["Cần kiểm tra", "Check rights"], unknown: ["Không rõ", "Unknown"], copyrighted: ["Có bản quyền", "Copyrighted"] };
const LIC_RISK = { public: "ok", stock: "ok", envato: "info", "cc-by": "info", "cc-by-sa": "info", "cc-nd": "warn", "cc-nc": "warn", check: "warn", unknown: "warn", copyrighted: "error" };
function hbars(items, cls = () => "") {
  const max = Math.max(1, ...items.map(x => x[1]));
  return `<div class="hbars">${items.map(([k, n, label]) => `<div class="hb"><span class="k">${esc(label ?? k)}</span><span class="track"><span class="fill ${cls(k)}" style="width:${(100 * n / max).toFixed(1)}%"></span></span><span class="n">${n}</span></div>`).join("")}</div>`;
}
async function showStats() {
  const d = modal(`<h3>${L("Thống kê dự án", "Project insights")}</h3><p class="muted">${L("Đang tính…", "Calculating…")}</p>`, true);
  let st;
  try { st = await api.post(`/api/projects/${S.project.id}/stats`, { defaults: defaultsMap() }); }
  catch (e) { $("p", d).textContent = e.message; return; }
  const total = Math.max(0.001, st.timeline.length ? st.timeline[st.timeline.length - 1].t1 - st.timeline[0].t0 : 0);
  const t0 = st.timeline.length ? st.timeline[0].t0 : 0;
  const strip = st.timeline.map(t => `<a href="#" class="seg s-${t.status}" data-goto="${t.stt}" style="left:${(100 * (t.t0 - t0) / total).toFixed(3)}%;width:${Math.max(0.15, 100 * (t.t1 - t.t0) / total).toFixed(3)}%" title="#${t.stt} · ${fmtDur(t.t0)} · ${esc(L(...STATUS[t.status]))}"></a>`).join("");
  const a = st.analysis, providers = Object.entries(a.providers || {});
  const modeLabel = { ai: L("AI qua API", "AI over API"), chat: L("Chat AI", "Chat AI"), quick: L("Nhanh (offline)", "Quick (offline)"), csv: "CSV", pending: L("Nhanh (offline)", "Quick (offline)") }[a.mode] || a.mode || "—";
  d.innerHTML = `<h3>${L("Thống kê dự án", "Project insights")} · ${esc(S.project.name)}</h3>
    <div class="kpis">
      ${kpi(fmtNum(st.shots), L("cảnh", "shots"))}${kpi(fmtDur(st.duration), L("thời lượng kịch bản", "script length"))}
      ${kpi(fmtNum(st.shot_length.avg, 1) + "s", L("độ dài cảnh trung bình", "average shot"))}${kpi(fmtNum(st.coverage, 1) + "%", L("cảnh đã có ảnh/video", "shots with media"), st.coverage >= 90 ? "good" : st.coverage >= 60 ? "" : "bad")}
      ${kpi(fmtNum(st.wpm, 0), L("từ/phút giọng đọc", "narration words/min"))}${kpi(fmtNum(st.reused), L("ảnh dùng lại từ video trước", "reused from earlier videos"))}
    </div>
    <h4>${L("Dòng thời gian", "Timeline")}</h4>
    <div class="tstrip">${strip}</div>
    <div class="legend">${Object.keys(STATUS).map(k => `<span><i class="s-${k}"></i>${esc(L(...STATUS[k]))} ${st.status[k]} · ${fmtDur(st.status_seconds[k])}</span>`).join("")}</div>
    <div class="grid2 stats">
      <div><h4>${L("Độ dài cảnh", "Shot length")}</h4>${hbars(st.shot_length.buckets.map(b => [b.label, b.count]))}
        <p class="muted tiny">${L("Trung vị", "Median")} ${fmtNum(st.shot_length.median, 1)}s · min ${fmtNum(st.shot_length.min, 1)}s · max ${fmtNum(st.shot_length.max, 1)}s</p></div>
      <div><h4>${L("Nguồn ảnh", "Media sources")}</h4>${st.sources.length ? hbars(st.sources.map(([k, n]) => [k, n, srcLabel(k)])) : `<p class="muted tiny">${L("Chưa có ảnh nào được chọn.", "No media chosen yet.")}</p>`}
        ${st.kinds.length ? `<p class="muted tiny">${st.kinds.map(([k, n]) => `${n} ${k === "video" ? "video" : L("ảnh", "images")}`).join(" · ")}</p>` : ""}</div>
      <div><h4>${L("Giấy phép", "Licenses")}</h4>${st.licenses.length ? hbars(st.licenses.map(([k, n]) => [k, n, L(...(LIC[k] || [k, k]))]), k => "r-" + (LIC_RISK[k] || "info")) : `<p class="muted tiny">—</p>`}</div>
      <div><h4>${L("Phân tích kịch bản", "Script analysis")}</h4>
        <p class="tiny">${L("Chế độ", "Mode")}: <b>${esc(modeLabel)}</b>${a.calls ? ` · ${a.calls} ${L("lượt gọi AI", "AI calls")}` : ""}</p>
        ${providers.length ? hbars(providers.map(([k, n]) => [k, n, S.meta.providers[k]?.label || k])) : ""}
        ${a.fallback_rows.length ? `<p class="tiny muted">${L("Dòng dùng chế độ Nhanh thay AI", "Rows that fell back to Quick mode")}: ${a.fallback_rows.slice(0, 20).map(n => `<a href="#" data-goto="${n}">#${n}</a>`).join(" ")}</p>` : ""}
        ${st.characters.length ? `<p class="tiny">${L("Chủ thể chính", "Main subjects")}: ${st.characters.map(esc).join(", ")}</p>` : ""}</div>
    </div>
    <div class="end"><button class="btn" id="stCopy">${L("Sao chép tóm tắt", "Copy summary")}</button><button class="btn primary" data-close>${L("Đóng", "Close")}</button></div>`;
  wireGoto(d);
  $("#stCopy", d).onclick = async () => {
    const lines = [`${S.project.name}`, `${st.shots} ${L("cảnh", "shots")} · ${fmtDur(st.duration)} · ${L("trung bình", "avg")} ${st.shot_length.avg}s`,
      `${L("Có ảnh/video", "With media")}: ${st.coverage}%  (${Object.keys(STATUS).map(k => `${L(...STATUS[k])} ${st.status[k]}`).join(", ")})`,
      `${L("Nguồn", "Sources")}: ${st.sources.map(([k, n]) => `${srcLabel(k)} ${n}`).join(", ") || "—"}`,
      `${L("Giấy phép", "Licenses")}: ${st.licenses.map(([k, n]) => `${L(...(LIC[k] || [k, k]))} ${n}`).join(", ") || "—"}`];
    toast((await copyText(lines.join("\n"))) ? L("Đã sao chép.", "Copied.") : L("Không sao chép được.", "Could not copy."));
  };
}
$("#btnStats").onclick = showStats;

$("#btnReanalyze").onclick = () => {
  const hasAI = (S.settings.ai_chain || []).some(c => c.model);
  const d = modal(`<h3>${L("Phân tích lại kịch bản", "Re-analyze the script")}</h3><p class="muted">${L("Viết lại mô tả và từ khóa cho mọi dòng. Ảnh đã chọn tay được giữ nguyên.", "Rewrites descriptions and keywords for every row. Hand-picked media is kept.")}</p>
    <div class="radio"><label><input type="radio" name="ra" value="quick" ${hasAI ? "" : "checked"}> ${L("Nhanh", "Quick")}</label><label><input type="radio" name="ra" value="ai" ${hasAI ? "checked" : "disabled"}> ${L("AI qua API", "AI over API")}</label><label><input type="radio" name="ra" value="chat"> ${L("Chat AI (không cần API)", "Chat AI (no API key)")}</label></div>
    <label class="muted tiny" style="display:block;margin-top:10px"><input type="checkbox" id="raSearch" checked> ${L("Tìm ảnh lại theo từ khóa mới (tab Lịch sử)", "Search again with the new keywords (Archives tab)")}</label>
    <div class="end"><button class="btn" data-close>${L("Hủy", "Cancel")}</button><button class="btn primary" id="raGo">${L("Bắt đầu", "Start")}</button></div>`);
  $("#raGo", d).onclick = async () => {
    const mode = d.querySelector("[name=ra]:checked").value, again = $("#raSearch", d).checked;
    if (mode === "chat") { closeModal(); return chatBridge(null, again); }
    try {
      const { job } = await api.post(`/api/projects/${S.project.id}/reanalyze`, { mode, profile_id: S.profile.id });
      const rep = await pollJob(job, L("Đang phân tích lại", "Re-analyzing"));
      const keep = Object.fromEntries(S.rows.map(r => [r.stt, r]));
      await openProject(S.project.id);
      reportAnalysis(rep);
      if (again) S.rows.forEach((r, i) => { delete r.cands.history; enqueue(i, "history"); });
      else S.rows.forEach(r => { r.cands = keep[r.stt]?.cands || r.cands; });
    } catch (e) { modal(`<h3>${L("Chưa phân tích được", "Analysis failed")}</h3><p>${esc(e.message)}</p><p class="muted tiny">${L("Vào Cài đặt → AI, bấm “Thử” ở từng nhà cung cấp để xem cái nào đang lỗi.", "Open Settings → AI and click “Test” on each provider to see which one fails.")}</p><div class="end"><button class="btn" data-close>${L("Để sau", "Later")}</button><button class="btn primary" id="goAI2">${L("Mở Cài đặt AI", "Open AI settings")}</button></div>`); $("#goAI2")?.addEventListener("click", () => { closeModal(); showSettings(); }); }
  };
};

/* ---------------- chat bridge (no API) ---------------- */
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; }
  catch { const ta = document.createElement("textarea"); ta.value = t; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy"); ta.remove(); return ok; }
}
function chatBridge(onlyStts = null, researchAfter = true) {
  const size = Math.max(10, +S.settings.chat_part || 50);
  const all = onlyStts || S.rows.map(r => r.stt);
  const parts = []; for (let k = 0; k < all.length; k += size) parts.push(all.slice(k, k + size));
  const state = { idx: 0, missing: [], done: new Set() };
  const render = () => {
    const part = parts[state.idx], last = state.idx === parts.length - 1;
    const d = modal(`<h3>${L("Phân tích bằng chat AI", "Analyze with chat AI")} <span class="muted tiny">(${L("không cần API", "no API key")})</span></h3>
      <p class="muted">${L("Phần", "Part")} <b>${state.idx + 1}/${parts.length}</b> · ${L("dòng", "rows")} #${part[0]}–#${part[part.length - 1]} · ${L("đã nhận", "received")} <span id="cbDone">${state.done.size}</span>/${all.length} ${L("dòng", "rows")}</p>
      <ol class="tiny" style="padding-left:18px;color:var(--muted)">
        <li>${L("Bấm <b>Sao chép câu lệnh</b>, mở Claude / ChatGPT / Gemini, dán vào ô chat và gửi. Mỗi phần nên dùng một cuộc trò chuyện mới.", "Click <b>Copy prompt</b>, open Claude / ChatGPT / Gemini, paste it into the chat and send. Use a new conversation for each part.")}</li>
        <li>${L("Khi AI trả lời xong, bấm nút sao chép trên khung code của câu trả lời, rồi dán vào ô dưới đây.", "When the AI has answered, click the copy button on the code block of its reply and paste it below.")}</li></ol>
      <div class="acts"><button class="btn primary" id="cbCopy">${L("Sao chép câu lệnh", "Copy prompt")}</button>
        <a class="btn" href="https://claude.ai/new" target="ss-chat" rel="noopener">${L("Mở", "Open")} Claude</a>
        <a class="btn" href="https://chatgpt.com/" target="ss-chat" rel="noopener">${L("Mở", "Open")} ChatGPT</a>
        <a class="btn" href="https://gemini.google.com/app" target="ss-chat" rel="noopener">${L("Mở", "Open")} Gemini</a></div>
      <div class="field"><label>${L("Dán câu trả lời của AI (JSON; CSV cũng được)", "Paste the AI's reply (JSON; CSV also works)")}</label><textarea id="cbIn" rows="8" placeholder='{"rows": [{"stt": 1, "mota": "...", "keyword": "...", "keyword_phu": "..."}]}'></textarea></div>
      <p id="cbMsg" class="tiny"></p>
      <div class="end"><button class="btn" data-close>${L("Đóng", "Close")}</button>
        ${state.idx > 0 ? `<button class="btn" id="cbPrev">← ${L("Phần trước", "Previous part")}</button>` : ""}
        <button class="btn primary" id="cbImport">${L("Nhập phần này", "Import this part")}</button>
        <button class="btn" id="cbNext">${last ? L("Hoàn tất", "Finish") : L("Phần tiếp →", "Next part →")}</button></div>`, true);
    $("#cbCopy", d).onclick = async () => {
      const { prompt } = await api.post(`/api/projects/${S.project.id}/chat-prompt`, { profile_id: S.profile.id, stts: part });
      toast((await copyText(prompt)) ? L("Đã sao chép câu lệnh. Dán vào chat AI.", "Prompt copied. Paste it into the AI chat.") : L("Không sao chép được, thử lại.", "Could not copy, try again."));
    };
    $("#cbPrev", d)?.addEventListener("click", () => { state.idx--; render(); });
    $("#cbImport", d).onclick = async () => {
      const text = $("#cbIn", d).value.trim(); if (!text) return toast(L("Dán câu trả lời của AI vào ô trước.", "Paste the AI's reply into the box first."));
      const res = await api.post(`/api/projects/${S.project.id}/chat-import`, { text, stts: part });
      res.updated.forEach(x => state.done.add(x));
      $("#cbDone", d).textContent = state.done.size;
      const miss = part.filter(x => !state.done.has(x));
      $("#cbMsg", d).innerHTML = res.updated.length
        ? `<span style="color:var(--green)">${L(`Đã nhận ${res.updated.length} dòng.`, `Received ${res.updated.length} rows.`)}</span>${miss.length ? L(` Còn thiếu ${miss.length} dòng: #${miss.join(", #")}. Bấm “Sao chép câu lệnh” lần nữa sẽ chỉ hỏi các dòng còn thiếu.`, ` ${miss.length} rows missing: #${miss.join(", #")}. Click “Copy prompt” again to ask only for those.`) : ""}`
        : `<span style="color:var(--red)">${L("Không đọc được dòng nào. Hãy dán đúng khung code JSON mà AI trả về.", "No rows could be read. Paste the JSON code block the AI returned.")}</span>`;
      if (miss.length) parts[state.idx] = miss;
      else if (!last) { state.idx++; setTimeout(render, 900); }
    };
    $("#cbNext", d).onclick = async () => {
      if (!last) { state.idx++; return render(); }
      closeModal();
      const missing = all.filter(x => !state.done.has(x));
      await openProject(S.project.id);
      if (researchAfter && state.done.size) S.rows.forEach((r, i) => { if (state.done.has(r.stt)) { delete r.cands.history; enqueue(i, "history"); } });
      toast(missing.length ? L(`Xong. ${missing.length} dòng chưa có kết quả từ chat AI, đang giữ từ khóa cũ.`, `Done. ${missing.length} rows got no chat AI result and keep their old keywords.`) : L(`Xong. ${state.done.size} dòng đã có mô tả và từ khóa từ chat AI.`, `Done. ${state.done.size} rows now have descriptions and keywords from chat AI.`), 6000);
    };
  };
  render();
}

/* ---------------- settings ---------------- */
$("#btnProfile").onclick = () => { store("ss-profile", null); showProfiles(); };
$("#btnSettings").onclick = showSettings;
$("#btnLang").onclick = () => setLang(S.lang === "en" ? "vi" : "en");
function showSettings() {
  const s = JSON.parse(JSON.stringify(S.settings)), P = S.meta.providers;
  const tierText = { paid: L("trả phí", "paid"), "low-cost": L("giá rẻ", "low cost"), "free-tier": L("có gói miễn phí", "has a free tier"), local: L("miễn phí, chạy trên máy", "free, runs on your computer"), custom: "" };
  const opt = (v, cur) => Object.entries(P).map(([k, p]) => `<option value="${k}" ${k === cur ? "selected" : ""}>${esc(p.label)}</option>`).join("");
  const chainHtml = () => s.ai_chain.map((c, n) => `<div class="item" data-n="${n}">
      <div class="order">${n + 1}</div>
      <select data-f="provider">${opt(0, c.provider)}</select>
      <input data-f="key" type="password" placeholder="${P[c.provider]?.nokey ? L("Không cần khóa", "No key needed") : L("Khóa API", "API key")}" value="${esc(c.key || "")}">
      <div style="display:flex;gap:6px"><input data-f="model" list="ml${n}" placeholder="Model" value="${esc(c.model || "")}" style="flex:1;min-width:0"><datalist id="ml${n}">${(P[c.provider]?.suggest || []).map(m => `<option value="${esc(m)}">`).join("")}</datalist>
        <button class="btn small" data-act="models" title="${L("Tải danh sách model", "Load the model list")}">⟳</button></div>
      <div style="display:flex;gap:4px"><button class="btn small" data-act="test">${L("Thử", "Test")}</button><button class="btn small" data-act="up">↑</button><button class="btn small danger" data-act="rm">✕</button></div>
      ${c.provider === "custom" ? `<input data-f="base" placeholder="${L("Địa chỉ API (base URL)", "API base URL")}" value="${esc(c.base || "")}" style="grid-column:2/-1">` : ""}
      <div class="muted tiny" style="grid-column:2/-1">${esc(tierText[P[c.provider]?.tier] || "")}${P[c.provider]?.key_url ? ` · <a href="${P[c.provider].key_url}" target="_blank" rel="noopener">${L("lấy khóa / tải", "get a key / download")}</a>` : ""}</div></div>`).join("");
  const d = modal(`<h3>${L("Cài đặt", "Settings")} — ${esc(S.profile.name)}</h3>
    <h3>${L("AI phân tích kịch bản", "AI for script analysis")}</h3>
    <div class="tip">${L("Thứ tự là thứ tự ưu tiên. Nếu nhà cung cấp số 1 lỗi hoặc hết lượt, SceneScout tự chuyển sang số 2, rồi số 3. Gợi ý: ChatGPT / Claude / Gemini đứng đầu nếu có tài khoản trả phí; DeepSeek giá rẻ; Groq, OpenRouter (model đuôi <code>:free</code>), Gemini gói miễn phí, hoặc Ollama trên máy làm dự phòng miễn phí. Khóa chỉ lưu trên máy này.", "The order is the priority. If provider 1 fails or hits a limit, SceneScout moves to 2, then 3. Tip: put ChatGPT / Claude / Gemini first if you pay for one; DeepSeek is low cost; Groq, OpenRouter (models ending in <code>:free</code>), Gemini's free tier or a local Ollama make free fallbacks. Keys stay on this computer.")}</div>
    <div class="chain" id="chain" style="margin-top:10px">${chainHtml()}</div>
    <div class="acts" style="margin-top:10px"><button class="btn small" id="addAI">${L("+ Thêm nhà cung cấp", "+ Add provider")}</button></div>
    <div class="grid2"><div class="field"><label>${L("Ngôn ngữ mô tả cảnh", "Shot description language")}</label><select id="sLang"><option ${s.desc_lang === "Vietnamese" ? "selected" : ""} value="Vietnamese">Tiếng Việt</option><option ${s.desc_lang === "English" ? "selected" : ""} value="English">English</option></select></div>
      <div class="field"><label>${L("Mặc định khi tạo dự án", "Default for new projects")}</label><select id="sMode"><option value="quick" ${s.analysis_default === "quick" ? "selected" : ""}>${L("Nhanh", "Quick")}</option><option value="ai" ${s.analysis_default === "ai" ? "selected" : ""}>AI</option></select></div></div>
    <div class="grid2"><div class="field"><label>${L("Chat AI: số dòng mỗi phần (mỗi lần dán)", "Chat AI: rows per part (per paste)")}</label><input id="sPart" type="number" min="10" step="10" value="${s.chat_part || 50}"></div>
      <div class="field"><label>${L("Ngôn ngữ giao diện", "Interface language")}</label><select id="sUi"><option value="vi" ${S.lang === "vi" ? "selected" : ""}>Tiếng Việt</option><option value="en" ${S.lang === "en" ? "selected" : ""}>English</option></select></div></div>
    <details style="margin-top:6px"><summary class="muted">${L("Quy tắc viết từ khóa (nâng cao)", "Keyword rules (advanced)")}</summary>
      <p class="muted tiny">${L("Dùng chung cho AI qua API và chat AI. Giữ nguyên <code>{lang}</code> (ngôn ngữ mô tả) và <code>{onscreen}</code> (chữ “Chữ trên màn hình:”). Để trống = quy tắc mặc định.", "Shared by AI over API and chat AI. Keep <code>{lang}</code> (description language) and <code>{onscreen}</code> (the “On-screen text:” label). Empty = default rules.")}</p>
      <textarea id="sRules" rows="10" style="width:100%">${esc(s.rules || "")}</textarea>
      <div class="acts" style="margin-top:6px"><button class="btn small" id="sRulesDef">${L("Nạp quy tắc mặc định để sửa", "Load the default rules to edit")}</button></div></details>
    <h3>${L("Nguồn ảnh stock (khóa miễn phí)", "Stock sources (free keys)")}</h3>
    <div class="grid2">${Object.entries(S.meta.keyed_sources).map(([k, url]) => `<div class="field"><label>${k[0].toUpperCase() + k.slice(1)} · <a href="${url}" target="_blank" rel="noopener">${L("lấy khóa", "get a key")}</a></label><input type="password" data-key="${k}" value="${esc(s.source_keys[k] || "")}"></div>`).join("")}</div>
    <p class="muted tiny">${L("Wikimedia, Library of Congress và Openverse không cần khóa. Envato Elements không có API tìm kiếm công khai, nên nút Envato mở trang web để bạn kéo ảnh về.", "Wikimedia, Library of Congress and Openverse need no key. Envato Elements has no public search API, so the Envato button opens the website and you drag your pick back in.")}</p>
    <h3>${L("Chia dòng và xuất", "Rows and export")}</h3>
    <div class="grid2"><div class="field"><label>${L("Độ dài mỗi dòng (giây, sau phút đầu)", "Row length (seconds, after the first minute)")}</label><div style="display:flex;gap:6px"><input id="sMin" type="number" step="0.5" value="${s.row_min}"><input id="sMax" type="number" step="0.5" value="${s.row_max}"></div></div>
      <div class="field"><label>${L("Thư mục xuất (để trống = Tài liệu/SceneScout/exports)", "Export folder (empty = Documents/SceneScout/exports)")}</label><input id="sOut" value="${esc(s.export_root || "")}"></div></div>
    <div class="grid2"><div class="field"><label>${L("Video xuất: khung hình/giây (khớp với dự án của editor)", "Exported video frame rate (match the editor's project)")}</label><select id="sFps">${[24, 25, 30, 60].map(v => `<option ${+s.video_fps === v ? "selected" : ""}>${v}</option>`).join("")}</select></div>
      <div class="field"><label>${L("Độ phân giải video", "Video resolution")}</label><select id="sRes">${["1920x1080", "3840x2160"].map(v => `<option ${s.video_res === v ? "selected" : ""}>${v}</option>`).join("")}</select></div></div>
    <label class="muted tiny" style="display:block"><input type="checkbox" id="sOpen" ${s.open_folder ? "checked" : ""}> ${L("Mở thư mục sau khi xuất", "Open the folder after export")}</label>
    <label class="muted tiny" style="display:block;margin-top:6px"><input type="checkbox" id="sBadge" ${s.show_used_badge ? "checked" : ""}> ${L("Gắn nhãn “đã dùng” cho ảnh từng dùng ở video khác", "Show a “used” badge on media used in other videos")}</label>
    <div class="end"><button class="btn" data-close>${L("Hủy", "Cancel")}</button><button class="btn primary" id="sSave">${L("Lưu", "Save")}</button></div>`, true);
  $("#sRulesDef", d).onclick = async () => { $("#sRules", d).value = (await api.get("/api/rules/default")).rules; };
  const readChain = () => $$("#chain .item", d).forEach(it => { const c = s.ai_chain[+it.dataset.n]; $$("[data-f]", it).forEach(inp => c[inp.dataset.f] = inp.value.trim()); });
  const redraw = () => { $("#chain", d).innerHTML = chainHtml(); };
  $("#addAI", d).onclick = () => { readChain(); s.ai_chain.push({ provider: "groq", key: "", model: "" }); redraw(); };
  $("#chain", d).addEventListener("change", e => { if (e.target.dataset.f === "provider") { readChain(); redraw(); } });
  $("#chain", d).addEventListener("click", async e => {
    const b = e.target.closest("[data-act]"); if (!b) return;
    readChain(); const n = +b.closest(".item").dataset.n, c = s.ai_chain[n];
    if (b.dataset.act === "rm") { s.ai_chain.splice(n, 1); return redraw(); }
    if (b.dataset.act === "up" && n > 0) { [s.ai_chain[n - 1], s.ai_chain[n]] = [s.ai_chain[n], s.ai_chain[n - 1]]; return redraw(); }
    if (b.dataset.act === "models") {
      try {
        const { models } = await api.post("/api/ai/models", { ...c, free_only: c.provider === "openrouter" });
        $(`#ml${n}`, d).innerHTML = models.map(m => `<option value="${esc(m)}">`).join("");
        toast(L(`${models.length} model. Bấm vào ô Model để chọn.`, `${models.length} models. Click the Model box to choose.`));
      } catch (err) { toast(L("Không tải được danh sách: ", "Could not load the list: ") + err.message, 6000); }
    }
    if (b.dataset.act === "test") {
      b.textContent = "…";
      try { await api.post("/api/ai/test", c); b.textContent = "✓"; toast(L("Kết nối được.", "Connected.")); }
      catch (err) { b.textContent = "✗"; toast(L("Lỗi: ", "Error: ") + err.message, 7000); }
    }
  });
  $("#sSave", d).onclick = async () => {
    readChain();
    // A key without a model is the most common setup mistake: pick one automatically.
    for (const c of s.ai_chain) {
      if (c.model || (!c.key && !P[c.provider]?.nokey)) continue;
      try { const r = await api.post("/api/ai/autopick", c); c.model = r.model; toast(L(`Đã tự chọn model ${r.model} cho ${P[c.provider].label}`, `Picked model ${r.model} for ${P[c.provider].label}`), 5000); }
      catch (err) { toast(L(`${P[c.provider].label}: không lấy được danh sách model (${err.message}). Kiểm tra khóa.`, `${P[c.provider].label}: could not load the model list (${err.message}). Check the key.`), 7000); }
    }
    const ui = $("#sUi", d).value;
    const body = { ai_chain: s.ai_chain.filter(c => c.provider), desc_lang: $("#sLang", d).value, analysis_default: $("#sMode", d).value,
      source_keys: Object.fromEntries($$("[data-key]", d).map(i => [i.dataset.key, i.value.trim()])),
      row_min: +$("#sMin", d).value || 4, row_max: +$("#sMax", d).value || 8, export_root: $("#sOut", d).value.trim(),
      open_folder: $("#sOpen", d).checked, show_used_badge: $("#sBadge", d).checked,
      chat_part: +$("#sPart", d).value || 50, rules: $("#sRules", d).value.trim(),
      video_fps: +$("#sFps", d).value || 30, video_res: $("#sRes", d).value, ui_lang: ui };
    S.settings = await api.put(`/api/profiles/${S.profile.id}/settings`, body);
    closeModal(); toast(L("Đã lưu cài đặt.", "Settings saved."));
    if (ui !== S.lang) return setLang(ui);
    if (S.screen === "editor") refreshAll();
  };
}

/* ---------------- help & keyboard ---------------- */
$("#btnHelp").onclick = () => modal(`<h3>${L("Phím tắt", "Keyboard shortcuts")}</h3><table class="kbd">
  <tr><td>1 – 5</td><td>${L("Chọn ảnh, sang dòng sau", "Pick an image and go to the next row")}</td></tr><tr><td>↓ / Enter</td><td>${L("Dòng sau (giữ ảnh mặc định viền vàng nét đứt)", "Next row (keeps the dashed-border default)")}</td></tr>
  <tr><td>↑</td><td>${L("Dòng trước", "Previous row")}</td></tr><tr><td>N</td><td>${L("5 ảnh tiếp theo", "Next five candidates")}</td></tr><tr><td>T</td><td>${L("Đổi tab: Lịch sử → Stock → Đã dùng → Thủ công", "Switch tab: Archives → Stock → Used → Manual")}</td></tr>
  <tr><td>Space</td><td>${L("Xem ảnh mặc định / đã chọn cỡ lớn (nháy đúp vào ảnh bất kỳ cũng được)", "Preview the default / picked image large (or double-click any image)")}</td></tr>
  <tr><td>G / V</td><td>${L("Mở Google Images / Envato với từ khóa của dòng", "Open Google Images / Envato with the row's keyword")}</td></tr><tr><td>Ctrl + V</td><td>${L("Dán ảnh hoặc link ảnh vào dòng đang chọn", "Paste an image or image link into the current row")}</td></tr>
  <tr><td>A / E</td><td>${L("Đánh dấu Cần ảnh AI / Dùng Envato", "Mark Needs AI image / Use Envato")}</td></tr><tr><td>R</td><td>${L("Sửa từ khóa (Enter tìm lại, Esc thoát)", "Edit keyword (Enter searches, Esc leaves)")}</td></tr>
  <tr><td>I</td><td>${L("Thống kê dự án", "Project insights")}</td></tr></table>
  <p class="muted tiny">SceneScout ${esc(S.meta?.version || "")} · ${L("Mã nguồn mở", "Open source")}</p><div class="end"><button class="btn" data-close>${L("Đóng", "Close")}</button></div>`);
document.addEventListener("keydown", e => {
  if (e.key === "Escape") return closeModal();
  if (S.screen !== "editor" || isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey || $("#modal").classList.contains("show")) return;
  const i = S.active, r = S.rows[i], key = e.key.toLowerCase();
  if (/^[1-5]$/.test(e.key)) { e.preventDefault(); pick(i, r.page * PER + (+e.key - 1), true); }
  else if (key === "arrowdown" || key === "enter") { e.preventDefault(); setActive(i + 1); }
  else if (key === "arrowup") { e.preventDefault(); setActive(i - 1); }
  else if (key === "n") { r.page = (r.page + 1) % Math.max(1, Math.ceil(visible(r).length / PER)); renderStrip(i); }
  else if (key === "t") { const order = TABS().map(t => t[0]); switchTab(i, order[(order.indexOf(r.tab) + 1) % order.length]); }
  else if (key === " ") { e.preventDefault(); const c = r.sel || r._def; const list = visible(r); const k = c ? list.findIndex(x => x.full === c.full) : 0; preview(i, Math.max(0, k)); }
  else if (key === "g") openGoogle(i);
  else if (key === "v") openEnvato(i);
  else if (key === "a") toggleFlag(i, "AI");
  else if (key === "e") toggleFlag(i, "ENVATO");
  else if (key === "r") { e.preventDefault(); $(`#r${i} input.kw`).focus(); }
  else if (key === "i") showStats();
});

/* ---------------- desktop app window ---------------- */
window.addEventListener("pywebviewready", () => {
  const b = $("#btnBrowser"); b.classList.remove("hidden");
  b.onclick = () => window.open(location.origin + "/", "_blank");  // opens in the normal browser
});

/* ---------------- boot ---------------- */
(async function boot() {
  applyChrome();
  S.meta = await api.get("/api/meta");
  const last = store("ss-profile");
  const list = await api.get("/api/profiles");
  const p = list.find(x => String(x.id) === last);
  if (p) chooseProfile(p); else showProfiles();
})();
