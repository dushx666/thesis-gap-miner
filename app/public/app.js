// 前端交互：V0 自检 / V1 导入解析 / V2 扫描 / V3 地形图圈选 / V4 证据校对 /
// V5 缺口评审 / V6 选题 / V7 报告。原生 ESM，无构建步骤。

const STEPS = [
  { id: "v0", name: "启动自检", note: "模型 / 显存 / 内存 / 磁盘", locked: false },
  { id: "v1", name: "导入文献", note: "清点目录 · 去重 · 解析", locked: false },
  { id: "v2", name: "扫描抽取", note: "摘要+结论 · 八字段", locked: false },
  { id: "v3", name: "地形图", note: "方向簇 · 三类标记 · 圈选", locked: false },
  { id: "v4", name: "证据校对", note: "七字段 · 页码 · 原句", locked: false },
  { id: "v5", name: "缺口卡", note: "六类缺口 · 三态评审", locked: false },
  { id: "v6", name: "选题", note: "PICOT · 三维评分", locked: false },
  { id: "v7", name: "报告", note: "7 节 · 三闸门 · docx", locked: false },
];

const state = {
  projectId: null,
  projectName: "",
  docs: [],
  selected: new Set(),
  running: false,
  level: null,
  scan: null,          // scan.json 全量产物
  scanReady: [],       // 已解析可用、待扫的篇目
  scanning: false,
  picked: new Set(),   // V3 圈选进深抽池的 doc_id
  deepList: [],        // GET /api/deep 的清单
  deepById: new Map(), // doc_id → 单篇深抽明细
  deepRunning: false,
  gapDoc: null,        // gaps.json 全量（池 + 观察区 + 统计）
  gapRunning: false,
  topicDoc: null,      // topics.json
  topicRunning: false,
  preview: null,       // /api/report/preview 返回（8 节 + 三闸门 + 审计）
  exportRunning: false,
};

const $ = (id) => document.getElementById(id);

// 全部可切换视图（showView 与深链共用）。
const VIEWS = ["v0", "v1", "v2", "v3", "v4", "v5", "v6", "v7"];

// 转义 HTML，文件名等外部文本一律走这里。
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// 统一 API 调用：非 2xx 抛带错误码的 Error，界面直接展示。
async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`接口返回非 JSON（HTTP ${res.status}）`);
  }
  if (!res.ok) {
    const e = data && data.error ? data.error : { code: `HTTP-${res.status}`, message: "请求失败" };
    throw new Error(`${e.code}：${e.message}`);
  }
  return data;
}

// 轻提示。
function toast(message, kind = "") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = message;
  $("toastWrap").appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

// 渲染左侧 8 步轨道，仅 V0/V1 可点。
function renderRail(active) {
  const rail = $("rail");
  rail.innerHTML = `<div class="rail-head">流程</div>` +
    STEPS.map((s, i) => {
      const cls = ["step"];
      if (s.locked) cls.push("locked");
      if (s.id === active) cls.push("active");
      return `<div class="${cls.join(" ")}" data-step="${s.id}" ${s.locked ? 'aria-disabled="true"' : ""}>
        <div class="idx">${i}</div>
        <div><div class="step-name">${esc(s.name)}</div><div class="step-note">${esc(s.note)}</div></div>
      </div>`;
    }).join("");
  rail.querySelectorAll(".step").forEach((el) => {
    el.addEventListener("click", () => {
      const s = STEPS.find((x) => x.id === el.dataset.step);
      if (!s || s.locked) return toast("该步骤尚未解锁");
      showView(s.id, true);
    });
  });
}

// 切换主视图。进入 V2–V7 时各自拉一次真实数据（刷新可回到当前步）。
function showView(id, syncRail = false) {
  const target = VIEWS.includes(id) ? id : "v0";
  for (const k of VIEWS) $(`view-${k}`).classList.toggle("hidden", target !== k);
  if (target === "v2") enterScan();
  if (target === "v3") enterTerrain();
  if (target === "v4") enterReview();
  if (target === "v5") enterGaps();
  if (target === "v6") enterTopics();
  if (target === "v7") enterReport();
  if (syncRail) renderRail(target);
}

// 渲染自检结果：四项卡片 + 三分支告警条。
function renderSelfCheck(report) {
  state.level = report.level;
  const cardCls = (it) => (it.pass ? "pass" : it.level === "L3" ? "degrade" : "fail");
  const mark = (it) => (it.pass ? "✓" : it.level === "L3" ? "!" : "×");
  $("checkList").innerHTML = report.items.map((it) => `
    <div class="check ${cardCls(it)}">
      <div class="mark">${mark(it)}</div>
      <div>
        <div class="check-name">${esc(it.label)}</div>
        <div class="check-note">${esc(it.impact)}</div>
      </div>
      <div class="check-val">要求 ${esc(it.required)}<br>实测 ${esc(it.actual)}</div>
      <div style="text-align:right"><span class="tag ${it.pass ? "ok" : it.level === "L3" ? "warn" : "danger"}">${it.pass ? "通过" : it.level === "L3" ? "降级" : "不通过"}</span></div>
    </div>`).join("");

  const banner = $("v0Banner");
  const kind = report.level === "normal" ? "ok" : report.level === "L3" ? "warn" : "danger";
  const title = report.level === "normal" ? "环境正常，可以开始" : report.level === "L3" ? "降级运行（L3）" : "只读模式，主流程被阻断";
  banner.innerHTML = `<div class="banner ${kind}">
    <div class="grow">
      <div class="b-title">${esc(title)}</div>
      <div>${esc(report.banner)}</div>
    </div>
    <span class="tag ${kind === "ok" ? "ok" : kind === "warn" ? "warn" : "danger"}">${esc(report.levelLabel)}</span>
  </div>`;

  const model = report.items.find((i) => i.key === "model");
  $("bootMeter").innerHTML = `
    <span>模型 ${esc(model ? model.actual : "未找到")}</span>
    <span>推理 Qwen2.5-3B-Instruct Q4_K_M / CPU 4 线程</span>
    <span>扫描 25 篇 · 深抽 8 篇</span>
    <span>档位 ${esc(report.levelLabel)}</span>`;

  const readonly = report.level === "readonly";
  const btn = $("btnCreate");
  btn.disabled = readonly;
  btn.textContent = readonly ? "新建项目（已阻断）" : report.level === "L3" ? "新建项目（降级运行）" : "新建项目";
  $("btnExplain").classList.toggle("hidden", !readonly);
  const note = $("readonlyNote");
  note.classList.toggle("hidden", !readonly);
  if (readonly) {
    note.innerHTML = `<div class="b-title">为什么不能用</div><div>${esc(report.banner)}</div>`;
  }
}

// 读取并渲染自检。
async function loadSelfCheck() {
  $("checkList").innerHTML = `<div class="empty">正在读取 /api/selfcheck…</div>`;
  try {
    const report = await api("/selfcheck");
    renderSelfCheck(report);
  } catch (err) {
    $("v0Banner").innerHTML = `<div class="banner danger"><div class="grow">
      <div class="b-title">自检接口调用失败</div>
      <div>${esc(err.message)}</div>
      <div class="tiny">请确认服务已启动（node app/start.mjs），并查看 data/&lt;project&gt;/app.log。</div>
    </div></div>`;
    $("checkList").innerHTML = `<div class="empty">自检数据不可用：${esc(err.message)}</div>`;
    $("btnCreate").disabled = true;
    $("bootMeter").innerHTML = "";
  }
}

// 新建项目并进入 V1。
async function createProject() {
  const name = $("projectNameInput").value.trim();
  if (!name) return toast("请填写项目名称", "err");
  try {
    const p = await api("/projects", { method: "POST", body: JSON.stringify({ name }) });
    setProject(p.id, p.name);
    toast(`项目已创建：${p.name}`, "ok");
    showView("v1", true);
  } catch (err) {
    toast(err.message, "err");
  }
}

// 人类可读的文件大小。
function fmtBytes(n) {
  if (!Number.isFinite(n)) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

// 状态文案与颜色。
function statusCell(doc) {
  if (state.running && doc._status === "parsing") return `<span class="tag info">解析中…</span>`;
  if (doc._status === "parsing") return `<span class="tag info">解析中…</span>`;
  if (doc._status === "ok") return `<span class="tag ok">成功 · ${doc._pages} 页 · ${doc._chars} 字</span>`;
  if (doc._status === "fail") return `<span class="tag danger">失败 · ${esc(doc._error || "E-04")}</span>`;
  return `<span class="tag">等待</span>`;
}

// 渲染文献清单表格。
function renderDocs() {
  const tbody = $("docRows");
  if (!state.docs.length) {
    tbody.innerHTML = `<tr><td colspan="5"><div class="empty">尚未清点目录</div></td></tr>`;
    return;
  }
  tbody.innerHTML = state.docs.map((d) => `
    <tr>
      <td><input type="checkbox" data-doc="${esc(d.doc_id)}" ${state.selected.has(d.doc_id) ? "checked" : ""} ${state.running ? "disabled" : ""}></td>
      <td>${esc(d.file)}${d.dup ? ' <span class="tag warn">重复</span>' : ""}</td>
      <td class="num">${fmtBytes(d.bytes)}</td>
      <td class="num mono">${esc(String(d.sha1 || "").slice(0, 8))}</td>
      <td>${statusCell(d)}</td>
    </tr>`).join("");
  tbody.querySelectorAll('input[type="checkbox"]').forEach((box) => {
    box.addEventListener("change", () => {
      if (box.checked) state.selected.add(box.dataset.doc);
      else state.selected.delete(box.dataset.doc);
      updateSelInfo();
    });
  });
  updateSelInfo();
}

// 更新「已选 N 篇」与按钮可用性。
function updateSelInfo() {
  const n = state.selected.size;
  $("selInfo").textContent = `已选 ${n} 篇`;
  $("btnParse").disabled = state.running || n === 0;
  $("btnParse").textContent = state.running ? "解析中…" : "开始解析";
  $("btnAll").disabled = state.running || !state.docs.length;
  $("btnNone").disabled = state.running || !state.docs.length;
}

// 清点目录：调 /api/ingest 并重建清单。
async function scanDir() {
  if (!state.projectId) {
    toast("请先在 V0 新建项目", "err");
    return showView("v0", true);
  }
  const dir = $("dirInput").value.trim();
  if (!dir) return toast("请填写文献目录", "err");
  $("btnScan").disabled = true;
  $("scanTag").textContent = "清点中…";
  try {
    const r = await api("/ingest", { method: "POST", body: JSON.stringify({ projectId: state.projectId, dir }) });
    state.docs = r.items.map((d) => ({ ...d, _status: "wait" }));
    state.selected = new Set(state.docs.map((d) => d.doc_id));
    $("scanTag").textContent = `共 ${r.items.length} 篇${r.truncated ? ` · 已截断（原 ${r.total} 篇）` : ""}`;
    $("statTotal").textContent = String(r.items.length);
    $("statOk").textContent = "0";
    $("statFail").textContent = "0";
    $("statMs").textContent = "—";
    $("parseBar").style.width = "0%";
    $("parseSummary").innerHTML = "";
    const skipped = r.skipped || [];
    // 跳过项可能几十条，折进 details，避免挤成一整段读不了。
    const skipHead = skipped.length
      ? (r.truncated
        ? `已跳过 ${skipped.length} 项：本次只清点了前 ${r.items.length} 篇（单批上限 25 篇，点击展开完整清单）`
        : `已跳过 ${skipped.length} 项（点击展开完整清单）`)
      : "";
    $("skippedBox").innerHTML = skipped.length
      ? `<details><summary>${esc(skipHead)}</summary><ul class="skip-list">` +
        skipped.map((s) => `<li>${esc(String(s.file || "").split(/[\\/]/).pop())}</li>`).join("") +
        `</ul></details>`
      : "";
    renderDocs();
    toast(`清点完成：${r.items.length} 篇`, "ok");
  } catch (err) {
    $("scanTag").textContent = "清点失败";
    toast(err.message, "err");
  } finally {
    $("btnScan").disabled = false;
  }
}

// 逐行解析 SSE 流：按空行切块，块内拆 event / data。
async function readSse(res, onEvent) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx = buf.indexOf("\n\n");
    while (idx >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      let event = "message";
      let data = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (data) {
        try {
          onEvent(event, JSON.parse(data));
        } catch {
          // 单块解析失败不影响后续事件。
        }
      }
      idx = buf.indexOf("\n\n");
    }
  }
}

// 开始解析：POST /api/parse 并消费 SSE 进度。
async function startParse() {
  if (state.running) return;
  const ids = [...state.selected];
  if (!ids.length) return toast("请先选择文献", "err");
  state.running = true;
  updateSelInfo();
  $("btnScan").disabled = true;
  $("parseSummary").innerHTML = "";
  $("statOk").textContent = "0";
  $("statFail").textContent = "0";
  $("statMs").textContent = "—";
  $("parseBar").style.width = "0%";
  for (const d of state.docs) {
    if (ids.includes(d.doc_id)) {
      d._status = "wait";
      d._pages = 0;
      d._chars = 0;
      d._error = "";
    }
  }
  renderDocs();

  let ok = 0;
  let fail = 0;
  let ms = 0;
  try {
    const res = await fetch("/api/parse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: state.projectId, docIds: ids }),
    });
    if (!res.ok) {
      const t = await res.text();
      throw new Error(t ? JSON.parse(t).error.message : `HTTP ${res.status}`);
    }
    const total = ids.length;
    await readSse(res, (event, data) => {
      if (event === "progress") {
        const doc = state.docs.find((d) => d.doc_id === data.doc_id);
        if (doc) {
          doc._status = data.status === "parsing" ? "parsing" : data.status;
          if (data.status === "ok") {
            doc._pages = data.pages ?? 0;
            doc._chars = data.chars ?? 0;
            ok += 1;
          }
          if (data.status === "fail") {
            doc._error = data.error ? data.error.code : "E-04";
            fail += 1;
          }
          if (data.ms) ms += data.ms;
        }
        const doneCount = data.status === "parsing" ? data.index : data.index + 1;
        $("parseBar").style.width = `${Math.round((doneCount / total) * 100)}%`;
        $("statOk").textContent = String(ok);
        $("statFail").textContent = String(fail);
        // statTotal 的语义是「待解析」，随成功与失败实时递减，全部完成后为 0。
        $("statTotal").textContent = String(Math.max(0, total - ok - fail));
        $("statMs").textContent = `${(ms / 1000).toFixed(1)} s`;
        renderDocs();
      } else if (event === "done") {
        $("parseBar").style.width = "100%";
        $("statTotal").textContent = "0";
        const kind = data.failed ? "warn" : "ok";
        $("parseSummary").innerHTML = `<div class="banner ${kind}"><div class="grow">
          <div class="b-title">解析完成：成功 ${data.ok} 篇 / 失败 ${data.failed} 篇</div>
          <div>总耗时 ${(data.elapsedMs / 1000).toFixed(1)} 秒；纯文本已落盘 data/&lt;project&gt;/text/*.json。</div>
        </div></div>`;
      }
    });
    toast(`解析结束：成功 ${ok} 篇 / 失败 ${fail} 篇`, fail ? "err" : "ok");
  } catch (err) {
    $("parseSummary").innerHTML = `<div class="banner danger"><div class="grow">
      <div class="b-title">解析中断</div><div>${esc(err.message)}</div>
    </div></div>`;
    toast(err.message, "err");
  } finally {
    state.running = false;
    $("btnScan").disabled = false;
    updateSelInfo();
    renderDocs();
  }
}

// ---------------------------------------------------------------------------
// 项目恢复：刷新后靠 localStorage 里的 projectId 回到当前步。
// ---------------------------------------------------------------------------
const LS_PID = "gap.projectId.v1";

function setProject(id, name) {
  state.projectId = id || null;
  state.projectName = name || "";
  $("projectName").textContent = id ? `项目：${name || id}` : "未建项目";
  try {
    if (id) localStorage.setItem(LS_PID, id);
    else localStorage.removeItem(LS_PID);
  } catch {
    // 隐私模式禁用 localStorage 时忽略，只是刷新后需重建项目。
  }
}

// 从 localStorage 恢复项目，并回填已解析篇目状态。
async function restoreProject() {
  let pid = null;
  try { pid = localStorage.getItem(LS_PID); } catch { pid = null; }
  if (!pid) return false;
  try {
    const r = await api(`/project/${encodeURIComponent(pid)}`);
    setProject(r.project.id, r.project.name);
    state.docs = (r.docs || []).map((d) => ({
      ...d,
      _status: d.parse && d.parse.ok ? "ok" : "wait",
      _pages: (d.parse && d.parse.pages) || 0,
      _chars: (d.parse && d.parse.chars) || 0,
      _error: d.parse && d.parse.error ? d.parse.error.code : "",
    }));
    return true;
  } catch {
    try { localStorage.removeItem(LS_PID); } catch { /* 忽略 */ }
    return false;
  }
}

// 通用横幅（比手写 innerHTML 少几处转义漏项）。
function banner(kind, title, text) {
  return `<div class="banner ${kind}"><div class="grow"><div class="b-title">${esc(title)}</div><div>${esc(text)}</div></div></div>`;
}

function fmtSec(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(0)} s`;
  return `${Math.floor(s / 60)} 分 ${Math.round(s % 60)} 秒`;
}

// ---------------------------------------------------------------------------
// V2 扫描抽取
// ---------------------------------------------------------------------------
// 单批上限与服务端 config.SCAN.maxDocs 对齐（25 篇）。
const SCAN_BATCH_MAX = 25;

function readyOf(docs) {
  return (docs || []).filter((d) => d.parse && d.parse.ok === true && d.parse.has_text_layer !== false);
}

function renderScanRows(items) {
  const tbody = $("scanRows");
  if (!items || !items.length) {
    tbody.innerHTML = `<tr><td colspan="7"><div class="empty">尚无扫描结果</div></td></tr>`;
    return;
  }
  tbody.innerHTML = items.map((it) => {
    const f = it.fields || {};
    const st = it.ok ? `<span class="tag ok">成功</span>` : `<span class="tag danger">失败</span>`;
    const orph = (it.orphan_fields || []).length
      ? `<div class="tiny muted">丢 ${it.orphan_fields.length} 项引文</div>` : "";
    const err = it.error ? `<div class="tiny muted mono">${esc(it.error.code || "E-04")}</div>` : "";
    return `<tr>
      <td><div class="cell-title">${esc(it.title || it.doc_id)}</div><div class="tiny muted mono">${esc(String(it.doc_id))}</div></td>
      <td>${st}${orph}${err}</td>
      <td>${esc(f.method_type || "—")}</td>
      <td class="tiny">${esc(f.sample || "—")}</td>
      <td class="tiny">${esc(f.conclusion_dir || "—")}</td>
      <td class="num">${Number(it.score) || 0}</td>
      <td class="num mono">${it.ms ? `${(it.ms / 1000).toFixed(0)}s` : "—"}</td>
    </tr>`;
  }).join("");
}

// 进入 V2：刷新可用篇目数 + 读上次扫描产物。
async function enterScan() {
  if (!state.projectId) {
    $("scanBanner").innerHTML = banner("warn", "尚未绑定项目", "请先回 V0 新建项目；扫描产物按项目隔离存放。");
    $("scanReadyInfo").textContent = "未绑定项目";
    $("btnRunScan").disabled = true;
    $("btnToV3").disabled = true;
    return;
  }
  const ready = readyOf(state.docs);
  state.scanReady = ready;
  const capped = Math.min(ready.length, SCAN_BATCH_MAX);
  $("scanReadyInfo").textContent = ready.length
    ? `已解析可扫 ${ready.length} 篇，本批按清单顺序取前 ${capped} 篇${ready.length > SCAN_BATCH_MAX ? `（其余 ${ready.length - SCAN_BATCH_MAX} 篇留待下批）` : ""}`
    : "没有已解析的文献，请先在 V1 完成解析";
  $("btnRunScan").disabled = !ready.length || state.scanning;
  await loadScanResult(true);
}

// 读 GET /api/scan 恢复已落盘结果（刷新恢复用）。
async function loadScanResult(silent) {
  if (!state.projectId) return null;
  try {
    const r = await api(`/scan?projectId=${encodeURIComponent(state.projectId)}`);
    if (!r.scan) {
      if (!silent) toast("尚无已落盘的扫描结果", "err");
      state.scan = null;
      $("scanTag").textContent = "未开始";
      $("btnToV3").disabled = true;
      renderScanRows([]);
      return null;
    }
    const scan = r.scan;
    state.scan = scan;
    $("scanTag").textContent = `${scan.docs_ok}/${scan.docs_total} 篇`;
    renderScanRows(scan.items);
    $("scanTotal").textContent = "0";
    $("scanOk").textContent = String(scan.docs_ok);
    $("scanFail").textContent = String((scan.docs_failed || []).length);
    $("scanMs").textContent = fmtSec(scan.elapsed_ms);
    $("scanBar").style.width = "100%";
    $("scanEta").textContent =
      `上次扫描 ${String(scan.finished_at || "").replace("T", " ").slice(0, 19)} · ${scan.model} · ${scan.level}` +
      `${scan.clusters_fallback ? " · 方向归位走了确定性兜底" : ""}`;
    $("btnToV3").disabled = false;
    const one = scan.summary ? scan.summary.one_liner : "";
    $("scanBanner").innerHTML = banner(
      (scan.docs_failed || []).length ? "warn" : "ok",
      `已载入上次扫描：成功 ${scan.docs_ok} 篇 / 失败 ${(scan.docs_failed || []).length} 篇`,
      `${one}；共 ${(scan.markers || []).length} 条标记。可直接点「查看地形图」。`);
    return scan;
  } catch (err) {
    $("scanBanner").innerHTML = banner("danger", "读取扫描结果失败", err.message);
    return null;
  }
}

// 跑扫描：SSE 逐篇推进度，每篇完成即填行。
async function runScan() {
  if (!state.projectId) return toast("请先在 V0 新建项目", "err");
  if (state.scanning) return;
  if (!state.scanReady.length) return toast("没有已解析的文献", "err");

  state.scanning = true;
  $("btnRunScan").disabled = true;
  $("btnToV3").disabled = true;
  $("scanBanner").innerHTML = "";
  const items = [];
  let ok = 0;
  let fail = 0;
  const t0 = Date.now();
  $("scanTotal").textContent = String(Math.min(state.scanReady.length, SCAN_BATCH_MAX));
  $("scanOk").textContent = "0";
  $("scanFail").textContent = "0";
  $("scanMs").textContent = "—";
  $("scanBar").style.width = "0%";
  $("scanTag").textContent = "扫描中";
  $("scanEta").textContent = "纯 CPU 4 线程、单篇约 30–45 秒；每篇完成即落盘，中途刷新不丢结果。";
  renderScanRows([]);

  try {
    const res = await fetch("/api/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: state.projectId }),
    });
    if (!res.ok) {
      const t = await res.text();
      let msg = `HTTP ${res.status}`;
      try { msg = JSON.parse(t).error.message; } catch { /* 非 JSON 时保留状态码 */ }
      throw new Error(msg);
    }
    await readSse(res, (event, data) => {
      if (event === "start") {
        $("scanTotal").textContent = String(data.total);
        if (data.skipped) $("scanEta").textContent = `已跳过 ${data.skipped} 篇（超出单批上限 ${SCAN_BATCH_MAX} 篇）`;
      } else if (event === "progress") {
        items.push({
          doc_id: data.doc_id,
          title: data.title,
          ok: data.status === "ok",
          fields: data.fields || null,
          orphan_fields: data.orphan || [],
          score: data.score || 0,
          ms: data.ms || 0,
          error: data.error || null,
        });
        if (data.status === "ok") ok += 1;
        else fail += 1;
        const doneCount = data.index + 1;
        $("scanBar").style.width = `${Math.round((doneCount / data.total) * 100)}%`;
        $("scanOk").textContent = String(ok);
        $("scanFail").textContent = String(fail);
        $("scanTotal").textContent = String(Math.max(0, data.total - doneCount));
        $("scanMs").textContent = fmtSec(Date.now() - t0);
        const perDoc = (Date.now() - t0) / doneCount;
        $("scanEta").textContent =
          `第 ${doneCount}/${data.total} 篇完成 · 单篇均值 ${(perDoc / 1000).toFixed(0)} 秒 · 剩余约 ${Math.max(0, Math.round(((data.total - doneCount) * perDoc) / 1000))} 秒`;
        renderScanRows(items);
      } else if (event === "done") {
        $("scanBar").style.width = "100%";
        $("scanTotal").textContent = "0";
        $("scanMs").textContent = fmtSec(data.elapsedMs);
        $("scanTag").textContent = `${data.ok}/${data.ok + data.failed} 篇`;
        $("scanBanner").innerHTML = banner(
          data.failed ? "warn" : "ok",
          `扫描完成：成功 ${data.ok} 篇 / 失败 ${data.failed} 篇`,
          `共 ${data.markers} 条标记，总耗时 ${fmtSec(data.elapsedMs)}；产物已写入 data/&lt;project&gt;/scan.json。`);
      }
    });
    // 以服务端落盘的全量 payload 为准（含 summary / clusters / markers）。
    await loadScanResult(true);
    toast("扫描完成，可进入 V3 看地形图", "ok");
  } catch (err) {
    $("scanBanner").innerHTML = banner("danger", "扫描中断", err.message);
    toast(err.message, "err");
  } finally {
    state.scanning = false;
    $("btnRunScan").disabled = !state.scanReady.length;
    $("btnToV3").disabled = !state.scan;
  }
}

// ---------------------------------------------------------------------------
// V3 地形图与圈选
// ---------------------------------------------------------------------------
const PICK_HARD_MAX = 12;
const PICK_CLUSTER_MAX = 3;
const DEEP_EST_SEC = 40;

async function enterTerrain() {
  if (!state.projectId) {
    $("terrainBanner").innerHTML = banner("warn", "尚未绑定项目", "请先回 V0 新建项目，或在 V2 完成一次扫描。");
    $("clusterGrid").innerHTML = `<div class="empty">尚未扫描，请先回 V2</div>`;
    $("markerList").innerHTML = `<div class="empty">尚无标记</div>`;
    return;
  }
  if (!state.scan) await loadScanResult(true);
  const scan = state.scan;
  if (!scan || !scan.summary) {
    $("terrainBanner").innerHTML = banner("warn", "还没有可用的扫描产物", "请先回 V2 完成扫描；刷新后会自动读取已落盘的 scan.json。");
    $("clusterGrid").innerHTML = `<div class="empty">尚未扫描，请先回 V2</div>`;
    $("markerList").innerHTML = `<div class="empty">尚无标记</div>`;
    return;
  }
  $("terrainBanner").innerHTML = banner(
    (scan.docs_failed || []).length ? "warn" : "ok",
    `本批 ${scan.summary.docs_scanned} 篇已扫 · ${scan.summary.clusters.length} 个方向簇`,
    scan.summary.one_liner);

  // 只保留仍然存在的篇目（防止换项目后残留圈选）。
  const alive = new Set(scan.items.filter((it) => it.ok).map((it) => it.doc_id));
  state.picked = new Set([...state.picked].filter((id) => alive.has(id)));

  $("tDocs").textContent = String(scan.summary.docs_scanned);
  $("tClusters").textContent = String(scan.summary.clusters.length);
  const md = Object.entries(scan.summary.method_dist || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  $("tTopMethod").textContent = md.length ? `${md[0][0]} ${md[0][1]} 篇` : "—";
  $("tLimitation").textContent = String(scan.summary.docs_with_limitation);
  $("tOneLiner").textContent = scan.summary.one_liner;

  renderClusters(scan);
  renderMarkers(scan.markers);
  updatePicks();
}

function distText(dist, limit = 3) {
  const ents = Object.entries(dist || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (!ents.length) return "—";
  return ents.slice(0, limit).map(([k, v]) => `${k} ${v}`).join(" · ");
}

function titleById(scan, docId) {
  const hit = (scan.items || []).find((it) => it.doc_id === docId);
  return (hit && hit.title) || docId;
}

function renderClusters(scan) {
  const rows = (scan.summary && scan.summary.clusters) || [];
  if (!rows.length) {
    $("clusterGrid").innerHTML = `<div class="empty">尚未扫描，请先回 V2</div>`;
    return;
  }
  $("clusterGrid").innerHTML = rows.map((c, i) => {
    const ids = c.doc_ids || [];
    const all = ids.length && ids.every((id) => state.picked.has(id));
    const some = ids.some((id) => state.picked.has(id));
    const chips = ids.map((id) => {
      const on = state.picked.has(id);
      return `<button class="chip ${on ? "on" : ""}" data-doc="${esc(id)}" title="${esc(titleById(scan, id))}">${esc(String(titleById(scan, id)).slice(0, 18))}</button>`;
    }).join("");
    return `<div class="cluster-card" data-cluster="${esc(c.cluster_id)}">
      <div class="cc-head">
        <label class="cc-pick"><input type="checkbox" data-cluster="${esc(c.cluster_id)}" ${all ? "checked" : ""} ${!all && some ? "data-mixed" : ""}> 整簇入池</label>
        <span class="tag">${c.doc_count} 篇</span>
        <span class="tag purple">均分 ${c.avg_score}</span>
      </div>
      <div class="cc-name">${esc(c.name || `方向簇 ${i + 1}`)}</div>
      <div class="cc-dist"><b>方法</b> ${esc(distText(c.method_dist))}</div>
      <div class="cc-dist"><b>样本</b> ${esc(distText(c.sample_dist))}</div>
      <div class="cc-meta tiny muted">局限自陈 ${c.limitation_count} 篇 · ${esc(c.cluster_id)}</div>
      <div class="cc-docs">${chips}</div>
    </div>`;
  }).join("");

  $("clusterGrid").querySelectorAll("input[data-cluster]").forEach((box) => {
    box.addEventListener("change", () => {
      const cid = box.dataset.cluster;
      const row = rows.find((c) => c.cluster_id === cid);
      if (!row) return;
      if (box.checked) {
        const merged = new Set(state.picked);
        for (const id of row.doc_ids || []) merged.add(id);
        if (merged.size > PICK_HARD_MAX) {
          box.checked = false;
          toast(`深抽池最多 ${PICK_HARD_MAX} 篇，加入整簇会达到 ${merged.size} 篇`, "err");
          return;
        }
        if (clustersOfPicked(scan, merged).size > PICK_CLUSTER_MAX) {
          box.checked = false;
          toast(`最多圈 ${PICK_CLUSTER_MAX} 个簇`, "err");
          return;
        }
        state.picked = merged;
      } else {
        for (const id of row.doc_ids || []) state.picked.delete(id);
      }
      renderClusters(scan);
      updatePicks();
    });
  });

  $("clusterGrid").querySelectorAll("button.chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.doc;
      if (state.picked.has(id)) {
        state.picked.delete(id);
      } else {
        if (state.picked.size >= PICK_HARD_MAX) return toast(`深抽池最多 ${PICK_HARD_MAX} 篇`, "err");
        state.picked.add(id);
      }
      renderClusters(scan);
      updatePicks();
    });
  });
}

// 已选篇目覆盖到几个簇。
function clustersOfPicked(scan, picked = state.picked) {
  const set = new Set();
  for (const c of (scan.summary && scan.summary.clusters) || []) {
    if ((c.doc_ids || []).some((id) => picked.has(id))) set.add(c.cluster_id);
  }
  return set;
}

const MARK_LABEL = { conflict: "⚡ 冲突", similar: "≡ 雷同", blank: "◻ 空白" };
const MARK_ORDER = { conflict: 0, similar: 1, blank: 2 };

function renderMarkers(markers) {
  const list = Array.isArray(markers) ? markers.slice() : [];
  if (!list.length) {
    $("markerList").innerHTML = `<div class="empty">本批未触发三类标记</div>`;
    return;
  }
  list.sort((a, b) => (MARK_ORDER[a.type] ?? 9) - (MARK_ORDER[b.type] ?? 9) || String(a.marker_id).localeCompare(String(b.marker_id)));
  $("markerList").innerHTML = list.map((m) => {
    const head = `<div class="mk-head">
      <span class="mk-type ${esc(m.type)}">${esc(MARK_LABEL[m.type] || m.type)}</span>
      <span class="tiny muted mono">${esc(m.marker_id)}</span>
      ${m.cluster_id ? `<span class="tag sm">${esc(m.cluster_id)}</span>` : ""}
    </div>`;
    const why = `<div class="mk-reason">${esc(m.reason)}</div>`;
    if (m.type === "conflict" && m.left && m.right) {
      return `<div class="mk conflict">${head}${why}
        <div class="conflict-cols">
          <div class="conf-side">
            <div class="tiny muted mono">${esc(m.left.doc_id)} · ${esc(m.left.term)}</div>
            <div class="quote">${esc(m.left.quote)}</div>
          </div>
          <div class="conf-side">
            <div class="tiny muted mono">${esc(m.right.doc_id)} · ${esc(m.right.term)}</div>
            <div class="quote">${esc(m.right.quote)}</div>
          </div>
        </div></div>`;
    }
    const ids = (m.doc_ids || []).map((id) => `<span class="chip sm mono">${esc(id)}</span>`).join("");
    return `<div class="mk ${esc(m.type)}">${head}${why}<div class="mk-docs">${ids}</div></div>`;
  }).join("");
}

// 圈选双闸门展示：篇数 1–12、簇数 ≤3。
function updatePicks() {
  const n = state.picked.size;
  const cs = state.scan ? clustersOfPicked(state.scan) : new Set();
  $("pickTag").textContent = `已选 ${n} 篇`;
  $("pickClusters").textContent = `来自 ${cs.size} 簇`;
  $("pickEta").textContent = n ? `预估 ${Math.ceil((n * DEEP_EST_SEC) / 60)} 分钟` : (state.scan ? "未圈选 → 默认取排序前 8 篇" : "预估 —");
  const over = n > PICK_HARD_MAX;
  $("gateNote").innerHTML = over
    ? `<span style="color:var(--danger)">超出硬上限：深抽最多 ${PICK_HARD_MAX} 篇，当前 ${n} 篇</span>`
    : `闸门：≤${PICK_CLUSTER_MAX} 个簇、1–${PICK_HARD_MAX} 篇可启动（建议 8–12 篇）。未圈选时服务端取排序前 8 篇。`;
  $("btnRunDeep").disabled = state.deepRunning || over || cs.size > PICK_CLUSTER_MAX || (!n && !state.scan);
  $("btnRunDeep").textContent = state.deepRunning ? "深抽中…" : "开始深抽";
}

// 跑深抽：SSE 逐篇推进度，完成后引导去 V4。
async function runDeep() {
  if (!state.projectId) return toast("请先在 V0 新建项目", "err");
  if (state.deepRunning) return;
  const ids = [...state.picked];
  if (ids.length > PICK_HARD_MAX) return toast(`深抽最多 ${PICK_HARD_MAX} 篇`, "err");

  state.deepRunning = true;
  $("deepDone").innerHTML = "";
  $("deepBar").style.width = "0%";
  updatePicks();
  const t0 = Date.now();
  const log = [];
  const paintLog = () => {
    $("deepDone").innerHTML = `<div class="deep-log">${log.map((l) => `<div class="dl-row ${esc(l.kind)}">${esc(l.text)}</div>`).join("")}</div>`;
  };

  try {
    const res = await fetch("/api/deep", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: state.projectId, docIds: ids }),
    });
    if (!res.ok) {
      const t = await res.text();
      let msg = `HTTP ${res.status}`;
      try { msg = JSON.parse(t).error.message; } catch { /* 非 JSON 保留状态码 */ }
      throw new Error(msg);
    }
    await readSse(res, (event, data) => {
      if (event === "start") {
        log.push({ kind: "", text: `开始深抽 ${data.total} 篇${data.belowRecommended ? "（少于建议的 8 篇，结果覆盖度有限）" : ""}` });
        paintLog();
      } else if (event === "progress") {
        const doneCount = data.index + 1;
        $("deepBar").style.width = `${Math.round((doneCount / data.total) * 100)}%`;
        log.push({
          kind: data.status === "ok" ? "ok" : "err",
          text: `[${doneCount}/${data.total}] ${data.title || data.doc_id} · ${data.status === "ok" ? "成功" : "失败"} · ${(data.ms / 1000).toFixed(0)} 秒` +
            `${data.dropped ? ` · 丢 ${data.dropped} 条无证据` : ""}${data.low ? ` · 低置信 ${data.low} 项` : ""}` +
            `${data.error ? ` · ${data.error.code || ""}` : ""}`,
        });
        paintLog();
      } else if (event === "done") {
        $("deepBar").style.width = "100%";
        $("deepDone").innerHTML += `<div class="banner ${data.failed ? "warn" : "ok"}" style="margin-top:10px"><div class="grow">
          <div class="b-title">深抽完成：成功 ${data.ok} 篇 / 失败 ${data.failed} 篇</div>
          <div>总耗时 ${fmtSec(data.elapsedMs)}；结果已写入 data/&lt;project&gt;/deep/&lt;doc_id&gt;.json。</div>
        </div><button class="btn primary" id="btnToV4">去证据校对 →</button></div>`;
        const b = $("btnToV4");
        if (b) b.addEventListener("click", () => showView("v4", true));
      }
    });
    toast("深抽完成", "ok");
  } catch (err) {
    $("deepDone").innerHTML = banner("danger", "深抽中断", err.message);
    toast(err.message, "err");
  } finally {
    state.deepRunning = false;
    updatePicks();
  }
}

// ---------------------------------------------------------------------------
// V4 证据校对
// ---------------------------------------------------------------------------
async function enterReview() {
  if (!state.projectId) {
    $("deepBanner").innerHTML = banner("warn", "尚未绑定项目", "请先回 V0 新建项目，并在 V3 完成深抽。");
    $("reviewList").innerHTML = `<div class="empty">暂无待校对项</div>`;
    $("deepList").innerHTML = `<div class="empty">尚无深抽结果</div>`;
    return;
  }
  await loadDeepAll();
}

// 先取清单，再逐篇取明细（≤12 篇，串行开销可忽略）。
async function loadDeepAll() {
  $("deepBanner").innerHTML = "";
  try {
    const r = await api(`/deep?projectId=${encodeURIComponent(state.projectId)}`);
    state.deepList = r.docs || [];
  } catch (err) {
    $("deepBanner").innerHTML = banner("danger", "读取深抽清单失败", err.message);
    return;
  }
  state.deepById.clear();
  for (const d of state.deepList) {
    try {
      const one = await api(`/deep?projectId=${encodeURIComponent(state.projectId)}&docId=${encodeURIComponent(d.doc_id)}`);
      if (one.doc) state.deepById.set(d.doc_id, one.doc);
    } catch {
      // 单篇读失败不阻断其余篇目展示。
    }
  }
  if (!state.deepList.length) {
    $("deepBanner").innerHTML = banner("warn", "尚无深抽结果", "请先在 V3 圈选篇目并运行深抽。");
  } else {
    const ok = state.deepList.filter((d) => d.ok).length;
    $("deepBanner").innerHTML = banner(
      ok ? "ok" : "warn",
      `深抽清单：${state.deepList.length} 篇（成功 ${ok} 篇）`,
      "每条字段都带页码与原句；引文回跳不到原文的条目已被丢弃，不保留无证据字段。");
  }
  renderReview();
  renderDeepList();
}

// 低置信校对卡：三选一，写 user_edited。
function renderReview() {
  const cards = [];
  for (const d of state.deepList) {
    const doc = state.deepById.get(d.doc_id);
    if (!doc) continue;
    const low = Array.isArray(doc.low_confidence) ? doc.low_confidence : [];
    const edited = doc.user_edited || {};
    for (const item of low) {
      const done = edited[item.field];
      cards.push(`<div class="review ${done ? "done" : ""}" data-doc="${esc(d.doc_id)}" data-field="${esc(item.field)}">
        <div class="rv-head">
          <b>${esc(doc.title || doc.doc_id)}</b>
          <span class="tag warn">${esc(item.field)}</span>
          ${done ? `<span class="tag ok">已处理：${esc(done.action)}</span>` : ""}
        </div>
        <div class="rv-why">${esc(item.why || "引文为模糊匹配，请复核原文")}</div>
        <div class="rv-choices">
          <button class="btn sm" data-act="keep">确认无误</button>
          <button class="btn sm" data-act="drop">不采用此字段</button>
          <button class="btn sm" data-act="edit">手工改值</button>
        </div>
        <div class="rv-edit hidden">
          <input class="input" placeholder="填入你核对后的值，回车保存">
          <button class="btn sm primary" data-act="save">保存</button>
        </div>
      </div>`);
    }
  }
  $("lowTag").textContent = `${cards.length} 项`;
  $("reviewList").innerHTML = cards.length ? cards.join("") : `<div class="empty">暂无待校对项（引文全部精确命中）</div>`;

  $("reviewList").querySelectorAll(".review").forEach((el) => {
    const docId = el.dataset.doc;
    const field = el.dataset.field;
    const editBox = el.querySelector(".rv-edit");
    const input = el.querySelector(".rv-edit input");
    el.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener("click", async () => {
        const act = btn.dataset.act;
        if (act === "edit") {
          editBox.classList.remove("hidden");
          input.focus();
          return;
        }
        if (act === "save") {
          const v = input.value.trim();
          if (!v) return toast("请填写改后的值", "err");
          return saveEdit(el, docId, field, "edit", v);
        }
        return saveEdit(el, docId, field, act, null);
      });
    });
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        const v = input.value.trim();
        if (v) saveEdit(el, docId, field, "edit", v);
      }
    });
  });
}

async function saveEdit(el, docId, field, action, value) {
  try {
    const r = await api("/deep/edit", {
      method: "POST",
      body: JSON.stringify({ projectId: state.projectId, docId, field, action, value }),
    });
    const doc = state.deepById.get(docId);
    if (doc && r.user_edited) doc.user_edited = r.user_edited;
    el.classList.add("done");
    el.querySelector(".rv-choices").classList.add("hidden");
    el.querySelector(".rv-edit").classList.add("hidden");
    const head = el.querySelector(".rv-head");
    head.querySelectorAll(".tag.ok").forEach((t) => t.remove());
    head.insertAdjacentHTML("beforeend", `<span class="tag ok">已处理：${esc(action)}</span>`);
    toast("已写入 user_edited，重抽不覆盖", "ok");
  } catch (err) {
    toast(err.message, "err");
  }
}

// 单字段证据渲染：值 + 页码 + 原句。
function evidenceHtml(f) {
  if (!f || !f.value) return `<span class="tiny muted">未抽到（引文未命中原文，已丢弃）</span>`;
  const spans = Array.isArray(f.evidence_span) ? f.evidence_span : [];
  const sp = spans[0];
  const pages = [...new Set(spans.map((s) => `p.${s.page}${s.part && s.part !== "full" ? `（${s.part === "head" ? "前页" : "后页"}）` : ""}`))].join(" ");
  return `<div class="ev-val">${esc(f.value)}</div>
    <div class="ev-src">
      ${pages ? `<span class="tag sm">${esc(pages)}</span>` : ""}
      ${sp ? `<span class="quote">${esc(sp.quote)}</span>` : ""}
      ${sp && sp.char_start_codepoint != null ? `<span class="tiny muted mono">#${sp.char_start_codepoint}</span>` : ""}
    </div>`;
}

function listHtml(arr, emptyText) {
  if (!Array.isArray(arr) || !arr.length) return `<div class="tiny muted">${esc(emptyText)}</div>`;
  // evidenceHtml 返回「值 + 证据」两块，必须包一层，否则第二块会被网格塞进 16px 的序号列。
  return arr.map((f, i) => `<div class="ev-item"><span class="tiny muted mono">${i + 1}</span><div>${evidenceHtml(f)}</div></div>`).join("");
}

function renderDeepList() {
  if (!state.deepList.length) {
    $("deepList").innerHTML = `<div class="empty">尚无深抽结果，请先在 V3 圈选并运行</div>`;
    return;
  }
  const cards = state.deepList.map((meta) => {
    const doc = state.deepById.get(meta.doc_id);
    if (!doc) {
      return `<div class="deep-card"><div class="dc-head"><b>${esc(meta.title || meta.doc_id)}</b><span class="tag danger">明细读取失败</span></div></div>`;
    }
    const f = doc.fields;
    if (!doc.ok || !f) {
      return `<div class="deep-card"><div class="dc-head"><b>${esc(doc.title || doc.doc_id)}</b>
        <span class="tag danger">深抽失败 ${esc(doc.error ? doc.error.code : "")}</span>
        <span class="tiny muted">${fmtSec(doc.ms)}</span></div>
        <div class="tiny muted">${esc(doc.error ? doc.error.message : "无结果")}</div></div>`;
    }
    const m = f.method || {};
    const dropped = (doc.dropped_for_span || []).length;
    const edited = Object.keys(doc.user_edited || {}).length;
    return `<div class="deep-card">
      <div class="dc-head">
        <b>${esc(doc.title || doc.doc_id)}</b>
        <span class="tiny muted mono">${esc(doc.doc_id)}</span>
        <span class="tag">${fmtSec(doc.ms)}</span>
        ${dropped ? `<span class="tag warn">丢弃 ${dropped} 条</span>` : `<span class="tag ok">全部命中原文</span>`}
        ${edited ? `<span class="tag purple">人工校对 ${edited} 处</span>` : ""}
      </div>
      <div class="dc-body">
        <div class="dc-row"><div class="dc-k">研究问题</div><div class="dc-v">${evidenceHtml(f.research_question)}</div></div>
        <div class="dc-row"><div class="dc-k">理论基础</div><div class="dc-v">${listHtml(f.theory_base, "未抽到")}</div></div>
        <div class="dc-row"><div class="dc-k">方法·类型</div><div class="dc-v">${evidenceHtml(m.type)}</div></div>
        <div class="dc-row"><div class="dc-k">方法·数据</div><div class="dc-v">${evidenceHtml(m.data_source)}</div></div>
        <div class="dc-row"><div class="dc-k">方法·样本</div><div class="dc-v">${evidenceHtml(m.sample)}</div></div>
        <div class="dc-row"><div class="dc-k">方法·时段</div><div class="dc-v">${evidenceHtml(m.period)}</div></div>
        <div class="dc-row"><div class="dc-k">主要结论</div><div class="dc-v">${listHtml(f.findings, "未抽到")}</div></div>
        <div class="dc-row"><div class="dc-k">局限自陈</div><div class="dc-v">${listHtml(f.limitations, "未抽到作者自陈局限")}</div></div>
        <div class="dc-row"><div class="dc-k">未来方向</div><div class="dc-v">${listHtml(f.future_work, "未抽到作者自陈方向")}</div></div>
      </div>
    </div>`;
  });
  $("deepList").innerHTML = cards.join("");
}

// ---------------------------------------------------------------------------
// V5 缺口评审台
// ---------------------------------------------------------------------------
// 与 config.GATES.gapPoolMin 对齐：池内不足 8 条时弹 S5c 三选一。
const GAP_POOL_MIN = 8;

const GAP_TYPE_LABEL = {
  G1: "作者自陈局限", G2: "结论冲突", G3: "方法同质",
  G4: "样本集中", G5: "机制未检验", G6: "理论口径不一",
};
const CONF_CLS = { 强: "ok", 中: "warn", 弱: "" };

async function enterGaps() {
  if (!state.projectId) {
    $("gapsBanner").innerHTML = banner("warn", "尚未绑定项目", "请先回 V0 新建项目，并在 V1–V3 完成解析、扫描与深抽。");
    $("gapPool").innerHTML = `<div class="empty">未绑定项目</div>`;
    $("gapObserved").innerHTML = `<div class="empty">未绑定项目</div>`;
    $("s5cSection").classList.add("hidden");
    return;
  }
  await loadGapDoc(true);
}

async function loadGapDoc(silent) {
  try {
    const r = await api(`/gaps?projectId=${encodeURIComponent(state.projectId)}`);
    state.gapDoc = r.gapDoc || null;
  } catch (err) {
    state.gapDoc = null;
    $("gapsBanner").innerHTML = banner("danger", "读取缺口失败", err.message);
  }
  renderGaps();
  if (!silent) toast(state.gapDoc ? "已读取已判缺口" : "尚未判缺", state.gapDoc ? "ok" : "err");
}

// gaps.json 的 support_docs 为篇目 id 数组（DEF-007），展示读 support_count。
function suppN(g) {
  if (typeof (g || {}).support_count === "number") return g.support_count;
  return Array.isArray(g && g.support_docs) ? g.support_docs.length : Number(g && g.support_docs) || 0;
}

// 单条缺口卡：类型/置信度/支撑数/选题潜力 + 可展开证据 + 三态评审。
function renderGapCard(g, inPool) {
  const evs = Array.isArray(g.evidence) ? g.evidence : [];
  const dec = g.decided || "待定";
  const stateTag = dec === "弃"
    ? `<span class="tag danger">已弃</span>`
    : dec === "升" ? `<span class="tag purple">已升</span>`
      : dec === "留" ? `<span class="tag ok">已留</span>` : `<span class="tag">待定</span>`;
  const vtag = g.verify_result
    ? `<span class="tag ${g.verify_result === "通过" ? "ok" : g.verify_result === "降级" ? "warn" : "danger"}">回验 ${esc(g.verify_result)}</span>`
    : "";
  const evHtml = evs.length
    ? evs.map((e, i) => {
      // DEF-024：页码不是纯文本，而是可点的「回原文」入口，点开即在抽屉里定位到该页。
      const pageBit = e.page != null
        ? `<a class="ev-jump" href="#" data-doc="${esc(e.doc_id)}" data-page="${esc(e.page)}">PDF 第 ${esc(e.page)} 页 ↗</a>`
        : `<span class="muted">页码缺失</span>`;
      return `<div class="gc-ev-row">
        <div class="tiny muted mono">${i + 1} · ${esc(e.doc_id)} · ${pageBit}${e.part && e.part !== "full" ? `（${e.part === "head" ? "跨页前段" : "跨页后段"}）` : ""}</div>
        <div class="quote">${esc(e.quote)}</div>
      </div>`;
    }).join("")
    : `<div class="tiny muted">该条无证据条目（已被回验摘除）</div>`;
  return `<div class="gap-card${dec === "弃" ? " dropped" : ""}${inPool ? "" : " observed"}" data-gap="${esc(g.gap_id)}">
    <div class="gc-head">
      <span class="tag purple">${esc(g.type)} ${esc(GAP_TYPE_LABEL[g.type] || g.type_label || "")}</span>
      <span class="tag ${CONF_CLS[g.confidence] || ""}">置信 ${esc(g.confidence || "—")}</span>
      <span class="tag">支撑 ${suppN(g)} 篇</span>
      <span class="tag info">选题潜力 ${esc(g.topic_potential || "—")}</span>
      ${g.cluster_ref ? `<span class="tag sm">${esc(g.cluster_ref)}</span>` : ""}
      ${vtag}${stateTag}
      <span class="tiny muted mono">${esc(g.gap_id)}</span>
    </div>
    <div class="gc-body">
      <div class="gc-statement">${esc(g.statement)}</div>
      <div class="tiny muted">选题潜力依据：${esc(g.topic_potential_basis || "—")}</div>
      ${g.weak_evidence ? `<div class="tiny" style="color:var(--warn)">${esc(g.relax_note || "放宽准入：单篇证据，须人工复核原句")}</div>` : ""}
      ${dec === "弃" && g.drop_reason ? `<div class="tiny" style="color:var(--danger)">弃用理由：${esc(g.drop_reason)}</div>` : ""}
      <details class="gc-ev"><summary>证据 ${evs.length} 条 · 原句与页码</summary>${evHtml}</details>
      <div class="gc-acts">
        <button class="btn sm" data-act="留">留</button>
        <button class="btn sm" data-act="升">升</button>
        <button class="btn sm" data-act="弃">弃（写理由）</button>
      </div>
      <div class="gc-drop hidden">
        <input class="input" placeholder="弃用理由（必填，写入审计）">
        <button class="btn sm danger" data-act="弃确认">确认弃用</button>
      </div>
    </div>
  </div>`;
}

function bindGapCards(root) {
  root.querySelectorAll(".gap-card").forEach((card) => {
    const gapId = card.dataset.gap;
    const dropBox = card.querySelector(".gc-drop");
    const input = card.querySelector(".gc-drop input");
    card.querySelectorAll("button[data-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const act = btn.dataset.act;
        if (act === "弃") {
          dropBox.classList.remove("hidden");
          input.focus();
          return;
        }
        if (act === "弃确认") {
          const reason = input.value.trim();
          if (!reason) return toast("弃用必须填写理由", "err");
          return submitDecide(gapId, "弃", reason);
        }
        return submitDecide(gapId, act, null);
      });
    });
    // 回车即提交弃用，省一次点击。
    input.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter") return;
      const reason = input.value.trim();
      if (reason) submitDecide(gapId, "弃", reason);
    });
  });
}

async function submitDecide(gapId, action, reason) {
  try {
    const r = await api("/gaps/decide", {
      method: "POST",
      body: JSON.stringify({ projectId: state.projectId, gapId, action, reason }),
    });
    // 服务端回写后整份重渲染，保证三态标签与统计一致。
    if (state.gapDoc) {
      const list = [...(state.gapDoc.gaps || []), ...(state.gapDoc.observed || [])];
      const hit = list.find((g) => g.gap_id === gapId);
      if (hit) Object.assign(hit, r.gap || {});
    }
    renderGaps();
    toast(`${gapId} 已记为「${action}」`, "ok");
  } catch (err) {
    toast(err.message, "err");
  }
}

function renderGaps() {
  const doc = state.gapDoc;
  const st = (doc && doc.stats) || {};
  const pool = (doc && doc.gaps) || [];
  const observed = (doc && doc.observed) || [];
  $("gPool").textContent = String(st.pool != null ? st.pool : pool.length);
  $("gObserved").textContent = String(st.observed != null ? st.observed : observed.length);
  $("gMerges").textContent = String(st.merges || 0);
  $("gSpan").textContent = String(st.span_limited || 0);
  $("gErrors").textContent = String(((doc && doc.errors) || []).length);

  if (!doc) {
    $("gapsBanner").innerHTML = banner("warn", "尚未判缺", "点右上「运行判缺」：会把扫描标记与深抽字段按 G1–G6 归类，池内需 ≥2 篇支撑，单篇进观察区。");
    $("gapsMeta").textContent = "";
    $("poolTag").textContent = "0 条";
    $("gapPool").innerHTML = `<div class="empty">尚未判缺，点右上「运行判缺」</div>`;
    $("gapObserved").innerHTML = `<div class="empty">暂无观察区条目</div>`;
    $("s5cSection").classList.add("hidden");
    return;
  }

  const short = Math.max(0, GAP_POOL_MIN - pool.length);
  $("gapsBanner").innerHTML = short
    ? banner("warn", `池内 ${pool.length} 条，未达闸门要求的 ${GAP_POOL_MIN} 条`,
      `观察区另 ${observed.length} 条（单篇·弱证据，不计入论证）。可选追加文献、放宽准入或导出观察清单。`)
    : banner("ok", `池内 ${pool.length} 条，已过闸门 1`,
      `观察区 ${observed.length} 条仍不计入论证；${doc.admission_relaxed ? "本批已放宽过准入，报告会标注弱证据。" : "准入口径：支撑文献 ≥2 篇。"}`);
  $("gapsMeta").textContent =
    `判缺于 ${String(doc.generated_at || "").replace("T", " ").slice(0, 19)} · 深抽 ${st.deep_docs || 0} 篇 / 扫描 ${st.scan_docs || 0} 篇 · ` +
    `候选 ${st.candidates || 0} 条 → 去重后 ${st.after_merge || 0} 条 · ${doc.model_note || "由 3B 判定，建议人工复核"}`;

  $("poolTag").textContent = `${pool.length} 条`;
  $("gapPool").innerHTML = pool.length
    ? pool.map((g) => renderGapCard(g, true)).join("")
    : `<div class="empty">池内暂无缺口：支撑文献 ≥2 篇的条目为零，请追加文献或放宽准入</div>`;
  $("gapObserved").innerHTML = observed.length
    ? observed.map((g) => renderGapCard(g, false)).join("")
    : `<div class="empty">暂无观察区条目</div>`;
  bindGapCards($("gapPool"));
  bindGapCards($("gapObserved"));

  renderS5c(pool.length, doc);
}

// S5c：池内 <8 时只给三条路，没有第四条绕过出口。
function renderS5c(poolCount, doc) {
  const sec = $("s5cSection");
  if (poolCount >= GAP_POOL_MIN) {
    sec.classList.add("hidden");
    $("s5cCard").innerHTML = "";
    return;
  }
  sec.classList.remove("hidden");
  const canRelax = ((doc && doc.observed) || []).some((g) => g.confidence === "强" || g.confidence === "中");
  $("s5cCard").innerHTML = `
    <div class="tiny muted" style="margin-bottom:9px">池内 ${poolCount} 条 < ${GAP_POOL_MIN} 条。三条路任选其一：追加文献 / 放宽准入 / 导出观察清单。</div>
    <div class="s5c-opts">
      <button class="s5c-opt" data-opt="add">
        <b>① 追加文献</b>
        <span>回 V1 导入更多 PDF，重跑扫描与深抽，用新证据把池补到 ${GAP_POOL_MIN} 条以上。</span>
      </button>
      <button class="s5c-opt" data-opt="relax" ${canRelax ? "" : "disabled"}>
        <b>② 放宽准入</b>
        <span>${canRelax ? "允许「单篇但置信强/中」的观察区条目入池，逐条标弱证据，报告会注明。" : "观察区没有置信度强/中的单篇条目，此项不可用。"}</span>
      </button>
      <button class="s5c-opt" data-opt="observe">
        <b>③ 导出观察清单</b>
        <span>承认证据不足，只导出观察清单，整篇页眉标注「未深抽·仅供参考」。</span>
      </button>
    </div>
    <div id="s5cMsg" style="margin-top:9px"></div>`;
  $("s5cCard").querySelectorAll(".s5c-opt").forEach((btn) => {
    btn.addEventListener("click", () => {
      const opt = btn.dataset.opt;
      if (opt === "add") return showView("v1", true);
      if (opt === "relax") return relaxAdmission();
      return exportObserveOnly();
    });
  });
}

async function relaxAdmission() {
  try {
    const r = await api("/gaps/relax", { method: "POST", body: JSON.stringify({ projectId: state.projectId }) });
    state.gapDoc = r.gapDoc || state.gapDoc;
    renderGaps();
    const msg = $("s5cMsg");
    if (msg) msg.innerHTML = banner(r.promoted && r.promoted.length ? "ok" : "warn", r.note || "已处理", (r.promoted || []).join("、") || "无");
    toast(r.note || "已放宽准入", "ok");
  } catch (err) {
    toast(err.message, "err");
  }
}

// 「导出观察清单」与 V7 的按钮同一条接口：observe=true 强制走 fallback 章节。
async function exportObserveOnly() {
  try {
    const r = await api("/report/export", {
      method: "POST",
      body: JSON.stringify({ projectId: state.projectId, observe: true }),
    });
    const msg = $("s5cMsg");
    const link = `/api/report/download?projectId=${encodeURIComponent(state.projectId)}&file=${encodeURIComponent(r.name)}`;
    if (msg) {
      msg.innerHTML = banner(r.format === "md" ? "warn" : "ok",
        `已导出观察清单：${r.name}`,
        `${r.format === "md" ? "docx 写盘失败，已落 md 中间稿：" : "文件大小 "}${r.bytes ? `${Math.round(r.bytes / 1024)} KB` : ""} ${r.warning ? r.warning.message : ""}`);
      msg.insertAdjacentHTML("beforeend", `<div style="margin-top:8px"><a class="btn sm primary" href="${link}">下载 ${esc(r.name)}</a></div>`);
    }
  } catch (err) {
    const msg = $("s5cMsg");
    if (msg) msg.innerHTML = banner("danger", "导出观察清单失败", err.message);
  }
}

// 运行判缺：POST /api/gaps（非 SSE，一次返回全量）。
async function runGaps() {
  if (!state.projectId) return toast("请先在 V0 新建项目", "err");
  if (state.gapRunning) return;
  state.gapRunning = true;
  $("btnRunGaps").disabled = true;
  $("btnRunGaps").textContent = "判缺中…";
  $("gapsBanner").innerHTML = banner("warn", "正在判缺", "按 G1–G6 归类标记与深抽字段，做 3-gram 去重与证据限用，再分流池/观察区。");
  const t0 = Date.now();
  try {
    const r = await api("/gaps", { method: "POST", body: JSON.stringify({ projectId: state.projectId }) });
    state.gapDoc = r.gapDoc || null;
    renderGaps();
    const st = (r.gapDoc && r.gapDoc.stats) || {};
    toast(`判缺完成：池内 ${st.pool || 0} 条 / 观察 ${st.observed || 0} 条 · ${fmtSec(Date.now() - t0)}`, "ok");
  } catch (err) {
    $("gapsBanner").innerHTML = banner("danger", "判缺失败", err.message);
    toast(err.message, "err");
  } finally {
    state.gapRunning = false;
    $("btnRunGaps").disabled = false;
    $("btnRunGaps").textContent = "运行判缺";
  }
}

// ---------------------------------------------------------------------------
// V6 选题
// ---------------------------------------------------------------------------
async function enterTopics() {
  if (!state.projectId) {
    $("topicsBanner").innerHTML = banner("warn", "尚未绑定项目", "请先回 V0 新建项目，并在 V5 完成判缺。");
    $("topicList").innerHTML = `<div class="empty">未绑定项目</div>`;
    return;
  }
  await loadTopicDoc(true);
}

async function loadTopicDoc(silent) {
  try {
    const r = await api(`/topics?projectId=${encodeURIComponent(state.projectId)}`);
    state.topicDoc = r.topicDoc || null;
  } catch (err) {
    state.topicDoc = null;
    $("topicsBanner").innerHTML = banner("danger", "读取选题失败", err.message);
  }
  renderTopics();
  if (!silent) toast(state.topicDoc ? "已读取已生成选题" : "尚未成题", state.topicDoc ? "ok" : "err");
}

function renderTopics() {
  const doc = state.topicDoc;
  if (!doc) {
    $("topicsBanner").innerHTML = banner("warn", "尚未成题", "点右上「生成选题」：按方向簇把池内缺口收敛成选题，固定上限 5 条，不足如实给差额。");
    $("primaryRejected").innerHTML = "";
    $("topicsTag").textContent = "0 条";
    $("topicList").innerHTML = `<div class="empty">尚未成题，点右上「生成选题」</div>`;
    return;
  }
  const topics = doc.topics || [];
  const sf = doc.shortfall;
  $("topicsBanner").innerHTML = sf && sf.missing > 0
    ? banner("warn", `已生成 ${topics.length} 条选题（不足 ${sf.need} 条）`, sf.reason)
    : banner("ok", `已生成 ${topics.length} 条选题`, `加权口径：${(doc.stats && doc.stats.weighted_formula) || "0.4×创新性 + 0.35×可行性 + 0.25×证据度"}；主推 ${(doc.stats && doc.stats.primary) || "未定"}。`);

  const rej = doc.primary_rejected;
  $("primaryRejected").innerHTML = rej
    ? banner("danger", "上次指定主推被拒绝",
      `${rej.reason || ""}${rej.shortfall ? `（差：${Object.entries(rej.shortfall).map(([k, v]) => `${k} ${v} 分`).join("；")}）` : ""}`)
    : "";
  $("topicsTag").textContent = `${topics.length} 条`;

  if (!topics.length) {
    $("topicList").innerHTML = `<div class="empty">池内缺口不足以成题：请回 V5 追加文献或放宽准入</div>`;
    return;
  }
  $("topicList").innerHTML = topics.map((t) => {
    const p = t.picot || {};
    const sc = t.scores || {};
    const rs = t.score_reasons || {};
    const picot = ["P", "I", "C", "O", "T"].map((k) => `<div class="tc-picot-row"><span class="tc-picot-k">${k}</span><span>${esc(p[k] || "—")}</span></div>`).join("");
    const dims = [["innovation", "创新性", 0.4], ["feasibility", "可行性", 0.35], ["evidence", "证据度", 0.25]].map(([k, label, w]) => `
      <div class="tc-score">
        <div class="tc-score-head"><b>${label}</b><span class="mono">${Number(sc[k]) || 0}/5</span><span class="tiny muted">权重 ${w}</span></div>
        <div class="tc-bar"><i style="width:${((Number(sc[k]) || 0) / 5) * 100}%"></i></div>
        <div class="tiny muted">${esc(rs[k] || "")}</div>
      </div>`).join("");
    const risks = (t.risks || []).map((r) => `<li>${esc(r)}</li>`).join("");
    return `<div class="topic-card${t.is_primary ? " primary" : ""}" data-topic="${esc(t.topic_id)}">
      <div class="tc-head">
        <span class="tag purple">${esc(t.topic_id)}</span>
        <b class="tc-name">${esc(t.name)}</b>
        ${t.is_primary ? `<span class="tag ok">主推</span>` : ""}
        <span class="gc-weighted mono">加权 ${Number(t.weighted).toFixed(2)}</span>
      </div>
      <div class="tc-body">
        <div class="tc-row"><span class="tc-k">研究问题</span><div>${esc(t.research_question || "—")}</div></div>
        <div class="tc-row"><span class="tc-k">PICOT</span><div class="tc-picot">${picot}</div></div>
        <div class="tc-row"><span class="tc-k">对应缺口</span><div>${(t.gap_ids || []).map((id) => `<span class="chip sm mono">${esc(id)}</span>`).join(" ")}
          ${(t.gap_types || []).map((g) => `<span class="tag sm">${esc(g)}</span>`).join(" ")}</div></div>
        <div class="tc-row"><span class="tc-k">方法路径</span><div>${esc(t.method_path || "—")}</div></div>
        <div class="tc-row"><span class="tc-k">数据可得性</span><div>${esc(t.data_availability || "—")}</div></div>
        <div class="tc-row"><span class="tc-k">三维评分</span><div class="tc-scores">${dims}</div></div>
        <div class="tc-row"><span class="tc-k">风险</span><div><ul class="tc-risks">${risks || "<li>—</li>"}</ul></div></div>
        <div class="btn-row" style="margin-top:8px">
          <button class="btn sm" data-primary="${esc(t.topic_id)}" ${t.is_primary ? "disabled" : ""}>${t.is_primary ? "当前主推" : "设为主推"}</button>
          <span class="tiny muted">主推准入：三维修均 ≥3，且证据度最高</span>
        </div>
      </div>
    </div>`;
  }).join("");

  $("topicList").querySelectorAll("button[data-primary]").forEach((btn) => {
    btn.addEventListener("click", () => setPrimary(btn.dataset.primary));
  });
}

// 指定主推：409 时不吞掉 shortfall，逐维写清差几分。
async function setPrimary(topicId) {
  try {
    const res = await fetch("/api/topics/primary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: state.projectId, topicId }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const e = (data && data.error) || { code: `HTTP-${res.status}`, message: "请求失败" };
      const sf = data && data.shortfall;
      const detail = sf ? Object.entries(sf).map(([k, v]) => `${k} 差 ${v} 分`).join("；") : "";
      $("primaryRejected").innerHTML = banner("danger", `主推被拒绝（${e.code}）`, `${e.message}${detail ? ` · ${detail}` : ""}`);
      toast(e.message, "err");
      return;
    }
    state.topicDoc = data.topicDoc || state.topicDoc;
    renderTopics();
    toast(`${topicId} 已设为主推`, "ok");
  } catch (err) {
    toast(err.message, "err");
  }
}

async function runTopics() {
  if (!state.projectId) return toast("请先在 V0 新建项目", "err");
  if (state.topicRunning) return;
  state.topicRunning = true;
  $("btnRunTopics").disabled = true;
  $("btnRunTopics").textContent = "成题中…";
  try {
    const r = await api("/topics", { method: "POST", body: JSON.stringify({ projectId: state.projectId }) });
    state.topicDoc = r.topicDoc || null;
    renderTopics();
    const n = ((r.topicDoc && r.topicDoc.topics) || []).length;
    toast(`已生成 ${n} 条选题`, "ok");
  } catch (err) {
    $("topicsBanner").innerHTML = banner("danger", "成题失败", err.message);
    toast(err.message, "err");
  } finally {
    state.topicRunning = false;
    $("btnRunTopics").disabled = false;
    $("btnRunTopics").textContent = "生成选题";
  }
}

// ---------------------------------------------------------------------------
// V7 报告
// ---------------------------------------------------------------------------
async function enterReport() {
  if (!state.projectId) {
    $("reportBanner").innerHTML = banner("warn", "尚未绑定项目", "请先回 V0 新建项目，并在 V5、V6 完成判缺与成题。");
    $("gateLights").innerHTML = `<div class="empty">未绑定项目</div>`;
    $("reportSections").innerHTML = `<div class="empty">未绑定项目</div>`;
    return;
  }
  await loadCover();
  await previewReport(true);
}

// 封面 4 字段：读 project.json 已存的值自动带出（下次导出不用重填）。
async function loadCover() {
  try {
    const r = await api(`/project/${encodeURIComponent(state.projectId)}`);
    const cv = (r.project && r.project.cover) || {};
    const map = { cvTitle: cv.title, cvAuthor: cv.author, cvMentor: cv.mentor, cvDate: cv.date };
    for (const [id, v] of Object.entries(map)) {
      const el = $(id);
      if (el && !el.value && v) el.value = v;
    }
  } catch {
    // 读不到封面不影响预览，留空即可。
  }
}

function collectCover() {
  const out = {};
  const pairs = [["title", "cvTitle"], ["author", "cvAuthor"], ["mentor", "cvMentor"], ["date", "cvDate"]];
  for (const [k, id] of pairs) {
    const v = ($(id).value || "").trim();
    if (v) out[k] = v;
  }
  return out;
}

async function previewReport(silent) {
  $("btnPreview").disabled = true;
  try {
    const r = await api("/report/preview", { method: "POST", body: JSON.stringify({ projectId: state.projectId }) });
    state.preview = r;
    renderGates(r.gates, r.report, r.verify);
    renderRange(r.report.range);
    renderSections(r.report.sections);
    renderAudit(r.audit, r.report);
    renderExports(r.exports);
    const failed = (r.gates || []).filter((g) => !g.pass);
    $("reportBanner").innerHTML = failed.length
      ? banner("warn", `预览已生成，但有 ${failed.length} 道闸门未过`, `${failed.map((g) => `${g.name}：${g.detail}`).join("；")}。未过闸门 1 只能导出观察清单；未过 2/3 直接阻断。`)
      : banner("ok", "预览已生成，三道闸门全过", `回验率 ${(r.verify ? (r.verify.rate * 100).toFixed(1) : "—")}%；回验前池内 ${r.gap_count_at_verify} 条。可导出 .docx。`);
    if (!silent) toast("预览已刷新", "ok");
  } catch (err) {
    $("reportBanner").innerHTML = banner("danger", "预览失败", err.message);
    toast(err.message, "err");
  } finally {
    $("btnPreview").disabled = false;
  }
}

function renderGates(gates, report, verify) {
  const rows = (gates || []).map((g) => `
    <div class="gate-row ${g.pass ? "pass" : "fail"}">
      <span class="gate-light ${g.pass ? "pass" : "fail"}"></span>
      <div class="gate-main">
        <div class="gate-name">${esc(g.name)} <span class="tag ${g.pass ? "ok" : "danger"}">${g.pass ? "通过" : "阻断"}</span></div>
        <div class="tiny muted">${esc(g.detail)}</div>
        ${(g.hits || []).length ? `<div class="gate-hits">${g.hits.map((h) => `<div class="tiny"><code>${esc(h.word)}</code> 命中 ${esc(h.where || "正文")}</div>`).join("")}</div>` : ""}
      </div>
    </div>`).join("");
  $("gateLights").innerHTML = rows || `<div class="empty">尚未预览</div>`;
  if (report && report.fallback_only) {
    $("exportHint").textContent = "闸门 1 未过：.docx 只能导出观察清单（页眉「未深抽·仅供参考」）。";
  } else {
    $("exportHint").textContent = "三道闸门全过，可导出正式 .docx；也可单独导出观察清单留档。";
  }
}

function renderRange(range) {
  const rows = Object.entries(range || {});
  $("rangeRows").innerHTML = rows.length
    ? rows.map(([k, v]) => `<tr><th style="width:120px">${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")
    : `<tr><td><div class="empty">尚未预览</div></td></tr>`;
}

function renderSections(sections) {
  const list = sections || [];
  if (!list.length) {
    $("reportSections").innerHTML = `<div class="empty">尚未预览</div>`;
    return;
  }
  $("reportSections").innerHTML = list.map((s, i) => `
    <details class="rep-sec" ${i === 0 ? "open" : ""}>
      <summary><span class="rep-idx">${i + 1}</span>${esc(s.heading)}</summary>
      <div class="rep-body">
        ${(s.paragraphs || []).map((p) => `<p>${esc(p)}</p>`).join("")}
        ${(s.bullets || []).length ? `<ul>${s.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}
        ${!(s.paragraphs || []).length && !(s.bullets || []).length ? `<div class="tiny muted">本节无内容</div>` : ""}
      </div>
    </details>`).join("");
}

function renderAudit(audit, report) {
  const ok = audit && audit.pass;
  const refs = (report && report.references) || [];
  const miss = (report && report.meta_missing) || [];
  $("auditBox").innerHTML = `
    <div class="card">
      <div class="spread" style="margin-bottom:8px">
        <div class="card-title">结构自检 <span class="tag ${ok ? "ok" : "danger"}">${ok ? "通过" : "不通过"}</span></div>
        <div class="tiny muted">参考文献 ${refs.length} 条 · 元数据缺失 ${miss.length} 条</div>
      </div>
      ${ok ? "" : `<div class="tiny" style="color:var(--danger)">${(audit.problems || []).map((p) => esc(p.message || p)).join("；")}</div>`}
      <details class="gc-ev"><summary>参考文献（GB/T 7714-2015，缺项不臆造）</summary>
        <ol class="ref-list">${refs.map((r) => `<li>${esc(String(r).replace(/^\[\d+\]\s*/, ""))}</li>`).join("") || "<li>—</li>"}</ol>
      </details>
      ${miss.length ? `<div class="tiny" style="margin-top:6px;color:var(--warn)">元数据缺失：${miss.map((m) => `${esc(m.doc_id)} 缺 ${esc((m.missing || []).join("、"))}`).join("；")}</div>` : ""}
    </div>`;
}

function renderExports(exports) {
  const list = exports || [];
  if (!list.length) {
    $("exportFiles").innerHTML = `<div class="tiny muted">本项目的 report/ 目录下还没有导出文件。</div>`;
    return;
  }
  $("exportFiles").innerHTML = `<div class="tiny muted" style="margin-bottom:5px">已导出 ${list.length} 个文件（report/ 目录）</div>` + list.map((f) => {
    const link = `/api/report/download?projectId=${encodeURIComponent(state.projectId)}&file=${encodeURIComponent(f.name)}`;
    return `<div class="file-row">
      <a href="${link}" class="mono">${esc(f.name)}</a>
      <span class="tiny muted">${fmtBytes(f.size)} · ${String(f.mtime || "").replace("T", " ").slice(0, 19)}</span>
    </div>`;
  }).join("");
}

// 导出：422 时把 gate / detail / hits 原样展示，界面不提供绕过按钮。
async function exportReport(observe) {
  if (!state.projectId) return toast("请先在 V0 新建项目", "err");
  if (state.exportRunning) return;
  state.exportRunning = true;
  const btn = observe ? $("btnExportObs") : $("btnExport");
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = "导出中…";
  try {
    const res = await fetch("/api/report/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: state.projectId, cover: collectCover(), observe: observe === true }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const e = (data && data.error) || { code: `HTTP-${res.status}`, message: "导出失败" };
      const hits = (data && data.hits) || [];
      $("exportResult").innerHTML = banner("danger", `导出被阻断（闸门：${e.gate || (data && data.gate) || "—"}）`,
        `${data && data.detail ? data.detail : e.message}${hits.length ? `；命中：${hits.map((h) => `${h.word}@${h.where}`).join("、")}` : ""}`);
      toast("导出被阻断，请按提示修订后再试", "err");
      return;
    }
    const link = `/api/report/download?projectId=${encodeURIComponent(state.projectId)}&file=${encodeURIComponent(data.name)}`;
    const mdFallback = data.format === "md";
    $("exportResult").innerHTML = `<div class="banner ${mdFallback ? "warn" : "ok"}"><div class="grow">
      <div class="b-title">${mdFallback ? "docx 写入失败，已落 md 中间稿" : `已导出 ${data.name}`}</div>
      <div>${mdFallback
        ? `${esc(data.warning ? data.warning.code + " " + data.warning.message : "")}；正文未丢失，可复制到 Word 重排。`
        : `文件大小 ${fmtBytes(data.bytes)}；来源 ${esc(data.path)}${data.fallback_only ? "；本文件为观察清单（页眉：未深抽·仅供参考）" : ""}。`}</div>
    </div><a class="btn primary sm" href="${link}">下载</a></div>`;
    if (data.exports) renderExports(data.exports);
    toast(mdFallback ? "已落 md 中间稿" : "已导出 .docx", mdFallback ? "err" : "ok");
  } catch (err) {
    $("exportResult").innerHTML = banner("danger", "导出失败", err.message);
    toast(err.message, "err");
  } finally {
    state.exportRunning = false;
    btn.disabled = false;
    btn.textContent = old;
  }
}

// 绑定事件并进入首屏。
function boot() {
  renderRail("v0");
  showView("v0");
  loadSelfCheck();
  $("btnCreate").addEventListener("click", createProject);
  $("btnReload").addEventListener("click", loadSelfCheck);
  $("btnExplain").addEventListener("click", () => $("readonlyNote").classList.toggle("hidden"));
  $("btnScan").addEventListener("click", scanDir);
  $("btnAll").addEventListener("click", () => {
    state.selected = new Set(state.docs.map((d) => d.doc_id));
    renderDocs();
  });
  $("btnNone").addEventListener("click", () => {
    const all = state.docs.map((d) => d.doc_id);
    state.selected = new Set(all.filter((id) => !state.selected.has(id)));
    renderDocs();
  });
  $("btnParse").addEventListener("click", startParse);

  // V2
  $("btnRunScan").addEventListener("click", runScan);
  $("btnScanReload").addEventListener("click", async () => {
    const s = await loadScanResult(false);
    if (s) toast(`已载入 ${s.docs_ok} 篇扫描结果`, "ok");
  });
  $("btnToV3").addEventListener("click", () => showView("v3", true));
  // V3
  $("btnRescan").addEventListener("click", () => showView("v2", true));
  $("btnPickClear").addEventListener("click", () => {
    state.picked.clear();
    if (state.scan) renderClusters(state.scan);
    updatePicks();
  });
  $("btnRunDeep").addEventListener("click", runDeep);
  // V4
  $("btnReloadDeep").addEventListener("click", async () => {
    await loadDeepAll();
    toast("已刷新深抽结果", "ok");
  });
  // V5
  $("btnGapsReload").addEventListener("click", () => loadGapDoc(false));
  $("btnRunGaps").addEventListener("click", runGaps);
  // V6
  $("btnTopicsReload").addEventListener("click", () => loadTopicDoc(false));
  $("btnRunTopics").addEventListener("click", runTopics);
  // V7
  $("btnPreview").addEventListener("click", () => previewReport(false));
  $("btnExport").addEventListener("click", () => exportReport(false));
  $("btnExportObs").addEventListener("click", () => exportReport(true));

  // 深链：?project=<projectId>&view=v5 直接打开指定项目的指定步骤（便于回归与截图）。
  const qs = new URLSearchParams(location.search);
  const qProject = qs.get("project");
  const qView = qs.get("view");
  if (qProject) {
    try { localStorage.setItem(LS_PID, qProject); } catch { /* 隐私模式下忽略 */ }
  }

  // 刷新恢复：有项目则回指定步骤，否则按已落盘产物判断。
  restoreProject().then((ok) => {
    if (!ok) return;
    updateSelInfo();
    renderDocs();
    if (qView && VIEWS.includes(qView)) {
      showView(qView, true);
      return;
    }
    api(`/scan?projectId=${encodeURIComponent(state.projectId)}`)
      .then((r) => {
        if (r.scan) showView("v3", true);
      })
      .catch(() => { /* 无扫描产物就停在 V0 */ });
  });
}

// ---- DEF-024 「点回原文」抽屉：证据页号 → 内嵌 PDF 并定位到该页 ----
// 页码来自落盘 span，不在前端推断；拿不到页号就不给入口，避免「点了却翻不到」。
let pdfDrawerEl = null;

function ensurePdfDrawer() {
  if (pdfDrawerEl) return pdfDrawerEl;
  const wrap = document.createElement("div");
  wrap.className = "pdf-drawer hidden";
  wrap.innerHTML = `
    <div class="pdf-mask" data-close="1"></div>
    <div class="pdf-panel">
      <div class="pdf-head">
        <div class="pdf-title mono" id="pdfTitle">原文</div>
        <button class="btn sm" id="pdfClose">关闭</button>
      </div>
      <iframe class="pdf-frame" id="pdfFrame" title="原文"></iframe>
    </div>`;
  document.body.appendChild(wrap);
  wrap.querySelector("#pdfClose").addEventListener("click", closePdfDrawer);
  wrap.querySelector("[data-close]").addEventListener("click", closePdfDrawer);
  pdfDrawerEl = wrap;
  return wrap;
}

function closePdfDrawer() {
  if (!pdfDrawerEl) return;
  pdfDrawerEl.classList.add("hidden");
  const f = pdfDrawerEl.querySelector("#pdfFrame");
  if (f) f.src = "about:blank";
}

// 打开原文：page 为 PDF 物理页 1-based，直接拼 #page= 让浏览器内置阅读器翻到该页。
function openPdfDrawer(docId, page, quote) {
  if (!state.projectId) return toast("请先打开项目", "err");
  if (!docId) return toast("该条证据没有文档编号", "err");
  const wrap = ensurePdfDrawer();
  const q = new URLSearchParams({ projectId: state.projectId, docId });
  const frag = page ? `#page=${encodeURIComponent(page)}&zoom=page-width` : "";
  wrap.querySelector("#pdfFrame").src = `/api/pdf?${q.toString()}${frag}`;
  wrap.querySelector("#pdfTitle").textContent = `${docId} · 第 ${page || "?"} 页${quote ? ` · ${String(quote).slice(0, 24)}…` : ""}`;
  wrap.classList.remove("hidden");
}

document.addEventListener("click", (ev) => {
  const a = ev.target && ev.target.closest ? ev.target.closest(".ev-jump") : null;
  if (!a) return;
  ev.preventDefault();
  const row = a.closest(".gc-ev-row");
  const quote = row ? (row.querySelector(".quote") || {}).textContent : "";
  openPdfDrawer(a.dataset.doc, Number(a.dataset.page), quote || "");
});

document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") closePdfDrawer();
});

boot();
