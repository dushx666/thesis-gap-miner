// HTTP 服务：只监听本机回环，提供静态页面与 JSON/SSE 接口，无第三方框架。

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { HOST, PORT_BASE, PORT_TRIES, MAX_BODY_BYTES, SCAN, DEEP, GATES, TOPICS, MODEL, LLM } from "./lib/config.mjs";
import { projectRoot, dataDir, ensureProject, readJson, writeJson, appendLog, listProjects, shortHash } from "./lib/store.mjs";
import { runSelfCheck } from "./lib/selfcheck.mjs";
import { scanDir } from "./lib/ingest.mjs";
import { parseBatch } from "./lib/parse.mjs";
import { scanOne, deepOne, clusterDocs, MODEL_LABEL, LEVEL } from "./lib/extract.mjs";
import { markersOf, summarize, scoreOf } from "./lib/terrain.mjs";
import { alignToLabels, alignBySimilarity } from "./lib/align.mjs";
import { locate } from "./lib/span.mjs";
import { buildGaps, decideGap, restatGaps, MODEL_NOTE } from "./lib/gaps.mjs";
import { buildTopics } from "./lib/topics.mjs";
import { check as guardCheck } from "./lib/guard.mjs";
import { verifyGaps } from "./lib/verify.mjs";
import { buildReport, auditReport } from "./lib/report.mjs";
import { buildDocx, auditSections } from "./lib/docx.mjs";

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");

// 静态资源白名单：只放行三个前端文件，避免目录穿越。
const STATIC = {
  "/": "index.html",
  "/index.html": "index.html",
  "/app.js": "app.js",
  "/styles.css": "styles.css",
};

// gaps.json 的 support_docs 为篇目 id 数组（DEF-007），排序一律读 support_count。
function supportCount(g) {
  if (typeof (g || {}).support_count === "number") return g.support_count;
  return Array.isArray(g && g.support_docs) ? g.support_docs.length : Number(g && g.support_docs) || 0;
}

// 统一 JSON 响应。
function sendJson(res, status, obj) {  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

// 统一错误响应：前端只看到错误码与安全文案，栈写进 app.log。
function sendError(res, status, code, message, pid) {
  if (pid) appendLog(pid, "ERROR", `${code} ${message}`);
  sendJson(res, status, { error: { code, message } });
}

// 读取请求体：累计到 8 MB 上限，超限直接拒绝。
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("请求体超过 8 MB 上限"), { code: "E-41", status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error("请求体不是合法 JSON"), { code: "E-42", status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

// 读取项目文档清单：未初始化时返回空数组。
function readDocs(pid) {
  const docs = readJson(path.join(dataDir(pid), "docs.json"), []);
  return Array.isArray(docs) ? docs : [];
}

// GET /api/selfcheck
function handleSelfcheck(res) {
  sendJson(res, 200, runSelfCheck());
}

// GET /api/projects
function handleListProjects(res) {
  sendJson(res, 200, { projects: listProjects() });
}

// POST /api/projects {name}
async function handleCreateProject(req, res) {
  const body = await readBody(req);
  const name = String(body.name || "").trim();
  if (!name) return sendError(res, 400, "E-40", "项目名称不能为空");
  const project = ensureProject(name);
  appendLog(project.id, "INFO", `create project ${project.name}`);
  sendJson(res, 201, { id: project.id, name: project.name, createdAt: project.createdAt });
}

// GET /api/project/:id
function handleGetProject(res, pid) {
  const project = readJson(path.join(dataDir(pid), "project.json"), null);
  if (!project) return sendError(res, 404, "E-44", `项目不存在：${pid}`);
  const docs = readDocs(pid);
  sendJson(res, 200, { project: { ...project, doc_count: docs.length }, docs });
}

// POST /api/ingest {projectId, dir}
async function handleIngest(req, res) {
  const body = await readBody(req);
  const pid = String(body.projectId || "").trim();
  const dir = String(body.dir || "").trim();
  if (!pid) return sendError(res, 400, "E-45", "缺少 projectId");
  const project = readJson(path.join(dataDir(pid), "project.json"), null);
  if (!project) return sendError(res, 404, "E-44", `项目不存在：${pid}`);
  if (!dir) return sendError(res, 400, "E-46", "缺少目录路径");

  const result = await scanDir(dir);
  // 清点结果直接覆盖 docs.json：本轮即以清单为准，解析字段随后由 /api/parse 补写。
  writeJson(path.join(dataDir(pid), "docs.json"), result.items);
  writeJson(path.join(dataDir(pid), "project.json"), { ...project, doc_count: result.items.length });
  appendLog(pid, "INFO", `ingest dir=${dir} docs=${result.items.length} skipped=${result.skipped.length}`);
  sendJson(res, 200, result);
}

// POST /api/parse {projectId, docIds} → SSE 逐篇进度
async function handleParse(req, res) {
  const body = await readBody(req);
  const pid = String(body.projectId || "").trim();
  const docIds = Array.isArray(body.docIds) ? body.docIds.map(String) : [];
  if (!pid) return sendError(res, 400, "E-45", "缺少 projectId");
  if (!readJson(path.join(dataDir(pid), "project.json"), null)) {
    return sendError(res, 404, "E-44", `项目不存在：${pid}`);
  }
  const docs = readDocs(pid);
  const targets = docIds.length ? docs.filter((d) => docIds.includes(d.doc_id)) : docs;
  if (!targets.length) return sendError(res, 400, "E-47", "没有可解析的文献，请先导入目录");

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  send("start", { total: targets.length });

  const summary = await parseBatch(pid, targets, (p) => {
    // 每篇状态实时推到前端；结束时把 parse 结果写回 docs.json。
    // pages / chars 是两个整数，随进度下发，前端行内才能显示真实页数与字数。
    send("progress", {
      index: p.index,
      total: p.total,
      doc_id: p.doc_id,
      file: p.file,
      status: p.status,
      ms: p.ms,
      error: p.error || null,
      pages: p.numPages || 0,
      chars: p.chars || 0,
    });
    if (p.status === "ok" || p.status === "fail") {
      const latest = readDocs(pid);
      const hit = latest.find((d) => d.doc_id === p.doc_id);
      if (hit) {
        // 落盘即写真值：万一进程中途被打断，磁盘上也不会留下「扫描件标成有文本层」的假数据。
        hit.parse = p.status === "ok"
          ? { ok: true, pages: p.numPages, chars: p.chars, has_text_layer: p.has_text_layer === true, garble_ratio: p.garble_ratio ?? null }
          : { ok: false, pages: 0, chars: 0, has_text_layer: false, garble_ratio: null, error: p.error };
        writeJson(path.join(dataDir(pid), "docs.json"), latest);
      }
    }
  });

  // 整批结束后再回填一遍作为兜底（真实 has_text_layer / garble_ratio 已在逐篇落盘时写入）。
  const latest = readDocs(pid);
  for (const r of summary.results) {
    const hit = latest.find((d) => d.doc_id === r.doc_id);
    if (!hit) continue;
    hit.parse = r.ok
      ? {
          ok: true,
          pages: r.numPages,
          chars: r.chars,
          has_text_layer: r.has_text_layer,
          garble_ratio: r.garble_ratio,
        }
      : {
          ok: false,
          pages: 0,
          chars: 0,
          has_text_layer: false,
          garble_ratio: null,
          error: r.error,
        };
  }
  writeJson(path.join(dataDir(pid), "docs.json"), latest);

  appendLog(pid, "INFO", `parse done ok=${summary.ok} failed=${summary.failed} ${summary.elapsedMs}ms`);
  send("done", { ok: summary.ok, failed: summary.failed, elapsedMs: summary.elapsedMs });
  res.end();
}

// ---------------------------------------------------------------------------
// 扫描 / 深抽（D3、D4）：SSE 逐篇推进度，产物原子落盘。
// ---------------------------------------------------------------------------

// 单篇硬超时（D4-3）：9 分钟仍未返回即判该篇失败，整批不被单篇拖死。
const DOC_TIMEOUT_MS = 9 * 60 * 1000;
// 深抽硬上限（PRD A25「第 13 篇置灰」）；下限不硬卡，便于小样跑通与自证。
const DEEP_HARD_MAX = 12;

// 超时护栏：只负责掐表，底层调用本身不取消（模型队列仍在跑，结果直接丢弃）。
function withTimeout(promise, ms, label) {
  let timer = null;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(new Error(`${label} 超过 ${Math.round(ms / 60000)} 分钟硬超时`), { code: "E-51" }));
    }, ms);
    if (timer.unref) timer.unref();
  });
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
}

// 读单篇解析产物 text/<doc_id>.json；未解析返回 null。
function readTextDoc(pid, docId) {
  return readJson(path.join(dataDir(pid), "text", `${docId}.json`), null);
}

// 打开 SSE 通道，返回 send(event, data)。
function openSse(res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  return (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function errOf(err, fallbackCode) {
  return { code: (err && err.code) || fallbackCode, message: String((err && err.message) || err).slice(0, 200) };
}

// 文件名当标题（清单里没有单独 title 字段）。
function titleOf(item) {
  return String(item.file || "").replace(/\.pdf$/i, "").slice(0, 120);
}

// POST /api/scan {projectId, docIds?} → SSE：start / progress / markers / done
async function handleScan(req, res) {
  const body = await readBody(req);
  const pid = String(body.projectId || "").trim();
  if (!pid) return sendError(res, 400, "E-45", "缺少 projectId");
  const project = readJson(path.join(dataDir(pid), "project.json"), null);
  if (!project) return sendError(res, 404, "E-44", `项目不存在：${pid}`);

  const docs = readDocs(pid);
  const want = Array.isArray(body.docIds) ? body.docIds.map(String) : [];
  const picked = want.length ? docs.filter((d) => want.includes(d.doc_id)) : docs;
  // 只扫已解析且文本层可用的篇目；排序按清单原序，保证同批两次运行顺序一致。
  const ready = picked.filter((d) => d.parse && d.parse.ok === true && d.parse.has_text_layer !== false);
  if (!ready.length) return sendError(res, 400, "E-54", "没有已解析的文献，请先在 V1 完成解析");

  const targets = ready.slice(0, SCAN.maxDocs);
  const skipped = picked.length - targets.length;

  const send = openSse(res);
  send("start", { total: targets.length, skipped, model: MODEL_LABEL, level: LEVEL });

  const t0 = Date.now();
  const items = [];
  for (let i = 0; i < targets.length; i += 1) {
    const d = targets[i];
    const docText = readTextDoc(pid, d.doc_id);
    let r;
    if (!docText) {
      r = { ok: false, fields: null, orphan_fields: [], spans: {}, ms: 0, error: { code: "E-55", message: "缺少解析文本，请重新解析该篇" } };
    } else {
      try {
        r = await withTimeout(scanOne(docText), DOC_TIMEOUT_MS, `扫描 ${d.doc_id}`);
      } catch (err) {
        r = { ok: false, fields: null, orphan_fields: [], spans: {}, ms: DOC_TIMEOUT_MS, error: errOf(err, "E-51") };
      }
    }
    const item = {
      doc_id: d.doc_id,
      title: titleOf(d),
      sha1: d.sha1 || "",
      ok: r.ok === true,
      fields: r.fields,
      spans: r.spans || {},
      basis: r.basis || null,
      orphan_fields: r.orphan_fields || [],
      score: r.ok && r.fields ? scoreOf(r.fields) : 0,
      ms: r.ms || 0,
      error: r.error || null,
    };
    items.push(item);
    // 逐篇落盘：中途刷新/断线，已扫完的篇目不会白跑。
    writeJson(path.join(dataDir(pid), "scan.partial.json"), items);
    send("progress", {
      index: i,
      total: targets.length,
      doc_id: item.doc_id,
      title: item.title,
      status: item.ok ? "ok" : "fail",
      ms: item.ms,
      score: item.score,
      orphan: item.orphan_fields,
      // 前端要「每篇完成即显示方法/样本/结论方向」，故把八字段一并推过去（单篇 ≤1 KB）。
      fields: item.fields,
      error: item.error,
    });
  }

  const okItems = items.filter((it) => it.ok && it.fields);
  // DEF-012：同一 sample 字面值出现在 ≥2 篇不同文献里 → 标记可疑（不置空，留人工复核）。
  const sampleIndex = new Map();
  for (const it of okItems) {
    const s = it.fields && it.fields.sample;
    if (!s) continue;
    if (!sampleIndex.has(s)) sampleIndex.set(s, []);
    sampleIndex.get(s).push(String(it.doc_id));
  }
  for (const it of okItems) {
    const s = it.fields && it.fields.sample;
    const ids = s ? sampleIndex.get(s) || [] : [];
    it.sample_suspect = ids.length >= 2;
    if (it.sample_suspect) it.sample_suspect_docs = ids;
  }
  const brief = okItems.map((it) => ({
    doc_id: it.doc_id,
    research_question: it.fields.research_question,
    method_type: it.fields.method_type,
    sample: it.fields.sample,
  }));
  let clusterRes = { clusters: [], fallback: true, ms: 0, error: null };
  if (brief.length) {
    try {
      clusterRes = await withTimeout(clusterDocs(brief), DOC_TIMEOUT_MS, "方向归位");
    } catch (err) {
      clusterRes = { clusters: [], fallback: true, ms: 0, error: errOf(err, "E-51") };
    }
  }
  const clusters = Array.isArray(clusterRes.clusters) ? clusterRes.clusters : [];

  // S2b 结论方向归位（DEF-001）：把 23 个自由描述收敛为 4–6 个方向标签。
  // 只对有 conclusion_dir 的篇目归位，保证「Σ directions[].doc_ids = conclusion_dir 非空篇目数」。
  const dirItems = okItems
    .filter((it) => it.fields && it.fields.conclusion_dir)
    .map((it) => ({ id: String(it.doc_id), text: String(it.fields.conclusion_dir) }));
  let dirRes = { labels: [], fallback: false, ms: 0, error: null };
  if (dirItems.length) {
    try {
      dirRes = await withTimeout(
        alignToLabels({
          items: dirItems,
          kMin: 4,
          kMax: 6,
          prompt: (brief) =>
            [
              "下面每行是一篇文献的「序号. [编号] 结论方向」。请把这些结论方向归并为 4–6 个方向标签。",
              "要求：① 标签 4–12 字，是该组共同的实质性结论方向（如「AI 降低就业」「AI 提高生产率」），不要用「其他」；",
              "② 每个编号只能出现一次，不得新增或遗漏编号；③ 只输出 JSON。",
              "",
              brief,
            ].join("\n"),
        }),
        DOC_TIMEOUT_MS,
        "结论方向归位",
      );
    } catch (err) {
      dirRes = { labels: alignBySimilarity(dirItems, 4, 6), fallback: true, ms: 0, error: errOf(err, "E-51") };
    }
  }
  const directions = (dirRes.labels || []).map((l, i) => ({ direction_id: `d${i + 1}`, label: l.label, doc_ids: l.ids.map(String) }));
  const dirLabelOf = new Map();
  for (const d of directions) for (const id of d.doc_ids) dirLabelOf.set(id, d);

  const markers = markersOf(okItems, clusters, directions);
  const summary = summarize(items, clusters);

  // 回填 items[].direction_label；null 表示该篇没有 conclusion_dir、未参与归位（不猜、不补）。
  for (const it of items) {
    if (!it.fields) continue;
    const d = dirLabelOf.get(String(it.doc_id));
    it.fields.direction_label = d ? d.label : null;
  }

  const payload = {
    model: MODEL_LABEL,
    level: LEVEL,
    started_at: new Date(t0).toISOString(),
    finished_at: new Date().toISOString(),
    elapsed_ms: Date.now() - t0,
    docs_total: items.length,
    docs_ok: okItems.length,
    docs_failed: items.filter((it) => !it.ok).map((it) => it.doc_id),
    items,
    clusters,
    clusters_fallback: clusterRes.fallback === true,
    cluster_error: clusterRes.error || null,
    directions,
    directions_fallback: dirRes.fallback === true,
    directions_error: dirRes.error || null,
    directions_ms: dirRes.ms || 0,
    markers,
    summary,
    // DEF-018 验收：span 覆盖情况落成独立字段，不靠汇报口头声明。
    span_coverage: {
      span_keys: [...new Set(items.flatMap((it) => Object.keys(it.spans || {})))].sort(),
      method_type_with_span: items.filter((it) => it.fields && it.fields.method_type && it.spans && it.spans.method_quote).length,
      method_type_without_span: items.filter((it) => it.fields && it.fields.method_type && !(it.spans && it.spans.method_quote)).length,
      sample_with_span: items.filter((it) => it.fields && it.fields.sample && it.spans && it.spans.sample_quote).length,
      sample_without_span: items.filter((it) => it.fields && it.fields.sample && !(it.spans && it.spans.sample_quote)).length,
    },
    sample_suspect_count: okItems.filter((it) => it.sample_suspect === true).length,
  };
  writeJson(path.join(dataDir(pid), "scan.json"), payload);
  writeJson(path.join(dataDir(pid), "project.json"), {
    ...project,
    progress: { ...(project.progress || {}), scan_done: true, scan_at: payload.finished_at, scan_ok: okItems.length },
  });
  appendLog(pid, "INFO", `scan done ok=${okItems.length} failed=${items.length - okItems.length} markers=${markers.length} ${payload.elapsed_ms}ms`);

  // P1-1 运行审计：扫描也落一条 runs 记录（批次可复现的唯一证据）。
  runRecord(pid, "scan", {
    started_at: payload.started_at,
    batch_size: items.length,
    elapsed_ms: payload.elapsed_ms,
    docs_failed: items.filter((it) => !it.ok).map((it) => it.doc_id),
    notes: `clusters=${clusters.length}${payload.clusters_fallback ? "(fallback)" : ""} markers=${markers.length}`,
  });

  send("markers", { markers, clusters, summary, fallback: payload.clusters_fallback });
  send("done", {
    ok: okItems.length,
    failed: items.length - okItems.length,
    skipped,
    markers: markers.length,
    elapsedMs: payload.elapsed_ms,
  });
  res.end();
}

// GET /api/scan?projectId= → 已落盘的地形图（刷新恢复到 V2/V3 用）
function handleGetScan(res, pid) {
  if (!pid) return sendError(res, 400, "E-45", "缺少 projectId");
  if (!readJson(path.join(dataDir(pid), "project.json"), null)) return sendError(res, 404, "E-44", `项目不存在：${pid}`);
  const scan = readJson(path.join(dataDir(pid), "scan.json"), null);
  sendJson(res, 200, { scan: scan || null });
}

// 深抽目标：显式 docIds 优先；否则取 scan.json 排序前 DEEP.maxDocs 篇。
// DEF-032：此处原为字面量 slice(0, 8)，架空了 config.mjs 的 DEEP.maxDocs = 12，
// 深抽永远只做 8 篇、白扔 4 篇余量。池内缺口条数直接受深抽篇目数影响，
// 要让池从 3 条长到 ≥8 条，正确的做法是扩证据基数（多深抽几篇），
// 而不是下调判据阈值（GATES 一个字都不许动）。
function deepTargets(pid, want) {
  const docs = readDocs(pid);
  const byId = new Map(docs.map((d) => [d.doc_id, d]));
  if (want.length) return want.map((id) => byId.get(id)).filter(Boolean);
  const scan = readJson(path.join(dataDir(pid), "scan.json"), null);
  const ranked = scan && scan.summary && Array.isArray(scan.summary.ranked) ? scan.summary.ranked : [];
  const limit = Math.min(DEEP.maxDocs, DEEP_HARD_MAX);
  return ranked.slice(0, limit).map((r) => byId.get(String(r.doc_id))).filter(Boolean);
}

// POST /api/deep {projectId, docIds} → SSE：start / progress / done
async function handleDeep(req, res) {
  const body = await readBody(req);
  const pid = String(body.projectId || "").trim();
  if (!pid) return sendError(res, 400, "E-45", "缺少 projectId");
  const project = readJson(path.join(dataDir(pid), "project.json"), null);
  if (!project) return sendError(res, 404, "E-44", `项目不存在：${pid}`);

  const want = Array.isArray(body.docIds) ? body.docIds.map(String) : [];
  const targets = deepTargets(pid, want);
  if (!targets.length) return sendError(res, 400, "E-56", "没有可深抽的文献，请先完成扫描或在 V3 圈选篇目");
  if (targets.length > DEEP_HARD_MAX) {
    return sendError(res, 400, "E-53", `深抽最多 ${DEEP_HARD_MAX} 篇，当前 ${targets.length} 篇`);
  }

  const send = openSse(res);
  send("start", { total: targets.length, model: MODEL_LABEL, level: LEVEL, belowRecommended: targets.length < 8 });

  const t0 = Date.now();
  const results = [];
  for (let i = 0; i < targets.length; i += 1) {
    const d = targets[i];
    const docText = readTextDoc(pid, d.doc_id);
    const startedAt = new Date().toISOString();
    let r;
    if (!docText) {
      r = { ok: false, fields: null, dropped_for_span: [], low_confidence: [], ms: 0, error: { code: "E-55", message: "缺少解析文本，请重新解析该篇" } };
    } else {
      try {
        r = await withTimeout(deepOne(docText), DOC_TIMEOUT_MS, `深抽 ${d.doc_id}`);
      } catch (err) {
        r = { ok: false, fields: null, dropped_for_span: [], low_confidence: [], ms: DOC_TIMEOUT_MS, error: errOf(err, "E-51") };
      }
    }
    // 重跑时保留人工校对痕迹（user_edited），不因重抽而丢。
    const old = readJson(path.join(dataDir(pid), "deep", `${d.doc_id}.json`), null);
    const payload = {
      doc_id: d.doc_id,
      title: titleOf(d),
      sha1: d.sha1 || "",
      model: MODEL_LABEL,
      level: LEVEL,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      ok: r.ok === true,
      ms: r.ms || 0,
      fields: r.fields,
      limitation_rejected: r.limitation_rejected || [],
      limitations_fallback: r.limitations_fallback === true,
      dropped_for_span: r.dropped_for_span || [],
      low_confidence: r.low_confidence || [],
      error: r.error || null,
      user_edited: (old && old.user_edited) || {},
    };
    writeJson(path.join(dataDir(pid), "deep", `${d.doc_id}.json`), payload);
    results.push(payload);
    send("progress", {
      index: i,
      total: targets.length,
      doc_id: payload.doc_id,
      title: payload.title,
      status: payload.ok ? "ok" : "fail",
      ms: payload.ms,
      dropped: payload.dropped_for_span.length,
      lim_rejected: payload.limitation_rejected.length,
      low: payload.low_confidence.length,
      error: payload.error,
    });
  }

  const ok = results.filter((r) => r.ok).length;
  writeJson(path.join(dataDir(pid), "project.json"), {
    ...project,
    progress: { ...(project.progress || {}), deep_done: ok > 0, deep_count: ok, deep_at: new Date().toISOString() },
  });
  appendLog(pid, "INFO", `deep done ok=${ok} failed=${results.length - ok} ${Date.now() - t0}ms`);
  runRecord(pid, "deep", {
    started_at: results.length ? results[0].started_at : null,
    batch_size: results.length,
    elapsed_ms: Date.now() - t0,
    docs_failed: results.filter((r) => !r.ok).map((r) => r.doc_id),
    notes: `deep_ok=${ok}`,
  });
  send("done", { ok, failed: results.length - ok, elapsedMs: Date.now() - t0 });
  res.end();
}

// GET /api/deep?projectId=[&docId=] → 单篇明细或已深抽清单
function handleGetDeep(res, pid, docId) {
  if (!pid) return sendError(res, 400, "E-45", "缺少 projectId");
  if (!readJson(path.join(dataDir(pid), "project.json"), null)) return sendError(res, 404, "E-44", `项目不存在：${pid}`);
  const dir = path.join(dataDir(pid), "deep");
  if (docId) {
    const one = readJson(path.join(dir, `${docId}.json`), null);
    if (!one) return sendError(res, 404, "E-57", `该篇尚未深抽：${docId}`);
    return sendJson(res, 200, { doc: one });
  }
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".json") && !f.endsWith(".bak"));
  } catch {
    files = [];
  }
  const docs = files
    .map((f) => readJson(path.join(dir, f), null))
    .filter(Boolean)
    .map((d) => ({
      doc_id: d.doc_id,
      title: d.title,
      ok: d.ok === true,
      ms: d.ms || 0,
      low: Array.isArray(d.low_confidence) ? d.low_confidence.length : 0,
      dropped: Array.isArray(d.dropped_for_span) ? d.dropped_for_span.length : 0,
      edited: Object.keys(d.user_edited || {}).length,
      finished_at: d.finished_at || null,
    }))
    .sort((a, b) => String(a.doc_id).localeCompare(String(b.doc_id)));
  sendJson(res, 200, { docs, count: docs.length });
}

// POST /api/deep/edit {projectId, docId, field, action, value} → 写 user_edited（重抽不覆盖）
async function handleDeepEdit(req, res) {
  const body = await readBody(req);
  const pid = String(body.projectId || "").trim();
  const docId = String(body.docId || "").trim();
  const field = String(body.field || "").trim();
  const action = String(body.action || "").trim();
  if (!pid) return sendError(res, 400, "E-45", "缺少 projectId");
  if (!readJson(path.join(dataDir(pid), "project.json"), null)) return sendError(res, 404, "E-44", `项目不存在：${pid}`);
  if (!docId) return sendError(res, 400, "E-58", "缺少 docId");
  if (!field) return sendError(res, 400, "E-58", "缺少 field");
  if (!["keep", "drop", "edit"].includes(action)) return sendError(res, 400, "E-59", `未知校对动作：${action}`);

  const file = path.join(dataDir(pid), "deep", `${docId}.json`);
  const doc = readJson(file, null);
  if (!doc) return sendError(res, 404, "E-57", `该篇尚未深抽：${docId}`);
  // user_edited 是人工校对痕迹，重抽时服务端会原样保留。
  const edited = { ...(doc.user_edited || {}) };
  edited[field] = {
    action,
    value: action === "edit" ? String(body.value || "").slice(0, 200) : null,
    at: new Date().toISOString(),
  };
  writeJson(file, { ...doc, user_edited: edited });
  appendLog(pid, "INFO", `deep edit ${docId} ${field} ${action}`);
  sendJson(res, 200, { ok: true, user_edited: edited });
}

// ---------------------------------------------------------------------------
// D5 判缺 / D6 成题与导出（本轮新增）
// ---------------------------------------------------------------------------

// 单篇产物的读取：深抽目录所有 *.json（.bak 已在命名上排除）。
function readDeepList(pid) {
  const dir = path.join(dataDir(pid), "deep");
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
    files = [];
  }
  return files
    .map((f) => readJson(path.join(dir, f), null))
    .filter(Boolean)
    .sort((a, b) => String(a.doc_id).localeCompare(String(b.doc_id)));
}

// locate 闭包：docId → text/<docId>.json → span.locate()。整篇文本按需缓存，避免重复读盘。
function makeLocate(pid) {
  const cache = new Map();
  return (docId, quote) => {
    let doc = cache.get(docId);
    if (doc === undefined) {
      doc = readTextDoc(pid, docId);
      cache.set(docId, doc);
    }
    if (!doc) return { ok: false, degraded: true, page: null, quote: String(quote || "") };
    return locate(doc, quote);
  };
}

// 一次性读齐一套产物，供判缺/成题/报告共用（只读，不写）。
function loadBundle(pid) {
  return {
    project: readJson(path.join(dataDir(pid), "project.json"), null),
    scan: readJson(path.join(dataDir(pid), "scan.json"), null),
    gapDoc: readJson(path.join(dataDir(pid), "gaps.json"), null),
    topicDoc: readJson(path.join(dataDir(pid), "topics.json"), null),
    deepList: readDeepList(pid),
  };
}

// P1-1 运行审计：每次运行落一条 runs/<run_id>.json（04 §6.4 字段全覆盖）。
function runRecord(pid, kind, patch = {}) {
  const b = loadBundle(pid);
  const project = b.project || {};
  const scan = b.scan || null;
  const docs = readDocs(pid);
  const deepOk = b.deepList.filter((d) => d.ok === true && d.fields);
  const gapDoc = b.gapDoc || {};
  const uc = project.user_constraints || {};
  const now = new Date();
  const stamp = now.toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  const runId = `${kind}-${stamp}-${shortHash(`${pid}|${kind}|${now.getTime()}|${Math.random()}`)}`;
  const record = {
    run_id: runId,
    kind,
    started_at: patch.started_at || now.toISOString(),
    finished_at: now.toISOString(),
    model_id: MODEL_LABEL,
    model_hash: MODEL.sha256,
    temperature: LLM.temperature,
    seed: null,
    batch_size: Number(patch.batch_size || 0),
    docs_total: docs.length || (scan && scan.docs_total) || 0,
    docs_parsed: docs.filter((d) => d.parse && d.parse.ok === true).length,
    docs_failed: Array.isArray(patch.docs_failed) ? patch.docs_failed : [],
    deep_count: deepOk.length,
    gaps_pool: (gapDoc.gaps || []).length,
    gaps_observed: (gapDoc.observed || []).length,
    gap_count_at_verify: Number(patch.gap_count_at_verify || 0),
    reverify: patch.reverify || { verified: 0, degraded: 0, flagged: 0, denominator: 0 },
    scope: {
      paper_count: (scan && scan.docs_total) || docs.length || 0,
      extract_date: (scan && scan.finished_at) || null,
      deepdived: deepOk.length > 0,
      excluded: Array.isArray(project.excluded) ? project.excluded : [],
    },
    constraint_present: Boolean(uc && (uc.mentor_direction || uc.proposal_text || uc.data_available || uc.time_window)),
    warnings: Array.isArray(patch.warnings) ? patch.warnings : [],
    elapsed_ms: Number(patch.elapsed_ms || 0),
    notes: patch.notes || null,
  };
  writeJson(path.join(dataDir(pid), "runs", `${runId}.json`), record);
  return record;
}

// 项目存在性检查：所有新接口前置。
function requireProject(res, pid) {
  if (!pid) {
    sendError(res, 400, "E-45", "缺少 projectId");
    return null;
  }
  const project = readJson(path.join(dataDir(pid), "project.json"), null);
  if (!project) {
    sendError(res, 404, "E-44", `项目不存在：${pid}`);
    return null;
  }
  return project;
}

// POST /api/gaps {projectId} → 判缺，产出 gaps.json（池 + 观察区 + 统计 + 质检错误）
async function handleGaps(req, res) {
  const body = await readBody(req);
  const pid = String(body.projectId || "").trim();
  const project = requireProject(res, pid);
  if (!project) return;
  const scan = readJson(path.join(dataDir(pid), "scan.json"), null);
  if (!scan) return sendError(res, 400, "E-65", "尚未完成扫描（scan.json 不存在），无法判缺", pid);

  const deepList = readDeepList(pid);
  const t0 = Date.now();
  const out = buildGaps({
    scan,
    deepList,
    locate: makeLocate(pid),
    userConstraints: project.user_constraints || null,
    scanAt: scan.finished_at || null,
  });
  const doc = {
    generated_at: new Date().toISOString(),
    project_id: pid,
    model_note: out.model_note,
    // 如实反映：buildGaps 不放宽任何阈值，这里就写 false；只有 /api/gaps/relax 才会改真。
    admission_relaxed: out.admission_relaxed === true,
    stats: out.stats,
    semantic_check: out.semantic_check || { total: 0, passed: 0, failed: 0, details: [] },
    errors: out.errors,
    gaps: out.gaps,
    observed: out.observed,
  };
  writeJson(path.join(dataDir(pid), "gaps.json"), doc);
  writeJson(path.join(dataDir(pid), "project.json"), {
    ...project,
    progress: {
      ...(project.progress || {}),
      gaps_done: true,
      gaps_at: doc.generated_at,
      gaps_pool: out.gaps.length,
      gaps_observed: out.observed.length,
    },
  });
  const elapsed = Date.now() - t0;
  appendLog(pid, "INFO", `gaps done pool=${out.gaps.length} observed=${out.observed.length} merges=${out.stats.merges} ${elapsed}ms`);
  runRecord(pid, "gaps", { batch_size: deepList.length, elapsed_ms: elapsed, warnings: out.errors.map((e) => `${e.code}:${e.message}`) });
  sendJson(res, 200, { ok: true, gapDoc: doc });
}

// GET /api/gaps?projectId=
function handleGetGaps(res, pid) {
  if (!requireProject(res, pid)) return;
  sendJson(res, 200, { gapDoc: readJson(path.join(dataDir(pid), "gaps.json"), null) });
}

// POST /api/gaps/decide {projectId, gapId, action(留|弃|升), reason}
async function handleGapsDecide(req, res) {
  const body = await readBody(req);
  const pid = String(body.projectId || "").trim();
  if (!requireProject(res, pid)) return;
  const gapId = String(body.gapId || "").trim();
  const action = String(body.action || "").trim();
  const file = path.join(dataDir(pid), "gaps.json");
  const doc = readJson(file, null);
  if (!doc) return sendError(res, 400, "E-66", "尚未判缺（gaps.json 不存在），请先执行判缺", pid);
  const gap = [...(doc.gaps || []), ...(doc.observed || [])].find((g) => g.gap_id === gapId);
  const r = decideGap(gap, action, body.reason);
  if (!r.ok) return sendError(res, 400, r.error.code, r.error.message, pid);
  Object.assign(gap, r.patch);
  // 弃用只是移出论证池，条目与证据原样保留（可撤销），绝不物理删除。
  doc.reviewed_at = new Date().toISOString();
  writeJson(file, doc);
  appendLog(pid, "INFO", `gap decide ${gapId} ${action}${r.patch.drop_reason ? ` reason=${r.patch.drop_reason}` : ""}`);
  sendJson(res, 200, { ok: true, gap });
}

// POST /api/gaps/relax {projectId} → S5c「放宽准入」
// 原口径 support_docs≥2；放宽后允许「1 强 + 1 中」：单篇但置信度为强或中的缺口可入池。
// 只补到闸门 1 的 8 条为止，并在顶层记 admission_relaxed=true，供报告与审计引用。
async function handleGapsRelax(req, res) {
  const body = await readBody(req);
  const pid = String(body.projectId || "").trim();
  const project = requireProject(res, pid);
  if (!project) return;
  const file = path.join(dataDir(pid), "gaps.json");
  const doc = readJson(file, null);
  if (!doc) return sendError(res, 400, "E-66", "尚未判缺（gaps.json 不存在），请先执行判缺", pid);

  const pool = doc.gaps || [];
  if (pool.length >= GATES.gapPoolMin) {
    return sendJson(res, 200, { ok: true, gapDoc: doc, promoted: [], note: `池内已有 ${pool.length} 条，未触发放宽` });
  }
  const rank = { 强: 3, 中: 2, 弱: 1 };
  const cands = (doc.observed || [])
    .filter((g) => g.confidence === "强" || g.confidence === "中")
    .slice()
    .sort((a, b) => (rank[b.confidence] - rank[a.confidence]) || (supportCount(b) - supportCount(a)) || String(a.gap_id).localeCompare(String(b.gap_id)));

  const promoted = [];
  while (pool.length < GATES.gapPoolMin && cands.length) {
    const g = cands.shift();
    g.zone = "池";
    g.decided = "留";
    g.admission_relaxed = true;
    g.weak_evidence = true;
    g.relax_note = "放宽准入入池：仅单篇证据（强/中），须人工复核原句后再引用";
    pool.push(g);
    promoted.push(g.gap_id);
  }
  doc.gaps = pool;
  doc.observed = (doc.observed || []).filter((g) => !promoted.includes(g.gap_id));
  doc.admission_relaxed = promoted.length > 0;
  doc.relax_rule = "放宽为「1 强 + 1 中」：单篇强证据或单篇中证据可入池（原口径 support_docs≥2）";
  doc.relaxed_at = new Date().toISOString();
  restatGaps(doc);
  writeJson(file, doc);
  appendLog(pid, "INFO", `gaps relax promoted=${promoted.length} pool=${pool.length}`);
  runRecord(pid, "gaps_relax", { notes: `promoted ${promoted.join(",") || "none"}` });
  sendJson(res, 200, { ok: true, gapDoc: doc, promoted, note: promoted.length ? `已放宽入池 ${promoted.length} 条` : "观察区没有可放宽的「强/中」条目" });
}

// POST /api/topics {projectId} → 成题，产出 topics.json（固定 5 条上限，不足如实给 shortfall）
async function handleTopics(req, res) {
  const body = await readBody(req);
  const pid = String(body.projectId || "").trim();
  const project = requireProject(res, pid);
  if (!project) return;
  const gapDoc = readJson(path.join(dataDir(pid), "gaps.json"), null);
  if (!gapDoc) return sendError(res, 400, "E-66", "尚未判缺（gaps.json 不存在），请先执行判缺", pid);
  const scan = readJson(path.join(dataDir(pid), "scan.json"), null);

  const t0 = Date.now();
  const out = buildTopics({ gapDoc, scan, userConstraints: project.user_constraints || null, deepList: readDeepList(pid) });
  const doc = {
    generated_at: new Date().toISOString(),
    project_id: pid,
    admission_relaxed: gapDoc.admission_relaxed === true,
    ...out,
  };
  writeJson(path.join(dataDir(pid), "topics.json"), doc);
  writeJson(path.join(dataDir(pid), "project.json"), {
    ...project,
    progress: { ...(project.progress || {}), topics_done: true, topics_at: doc.generated_at, topics_count: out.topics.length },
  });
  const elapsed = Date.now() - t0;
  appendLog(pid, "INFO", `topics done count=${out.topics.length} primary=${out.stats.primary || "none"} ${elapsed}ms`);
  runRecord(pid, "topics", { batch_size: 0, elapsed_ms: elapsed, notes: `primary=${out.stats.primary || "none"}` });
  sendJson(res, 200, { ok: true, topicDoc: doc });
}

// GET /api/topics?projectId=
function handleGetTopics(res, pid) {
  if (!requireProject(res, pid)) return;
  sendJson(res, 200, { topicDoc: readJson(path.join(dataDir(pid), "topics.json"), null) });
}

// POST /api/topics/primary {projectId, topicId} → 指定主推；不达标直接拒绝并写清差几分
async function handleTopicsPrimary(req, res) {
  const body = await readBody(req);
  const pid = String(body.projectId || "").trim();
  if (!requireProject(res, pid)) return;
  const topicId = String(body.topicId || "").trim();
  const file = path.join(dataDir(pid), "topics.json");
  const doc = readJson(file, null);
  if (!doc) return sendError(res, 400, "E-67", "尚未成题（topics.json 不存在），请先生成选题", pid);
  const t = (doc.topics || []).find((x) => x.topic_id === topicId);
  if (!t) return sendError(res, 404, "E-68", `选题不存在：${topicId}`, pid);

  const dims = [["innovation", "创新性"], ["feasibility", "可行性"], ["evidence", "证据度"]];
  const shortfall = {};
  for (const [k, label] of dims) {
    const v = Number((t.scores || {})[k] || 0);
    if (v < TOPICS.primaryMinScore) shortfall[label] = TOPICS.primaryMinScore - v;
  }
  if (Object.keys(shortfall).length) {
    const msg = `主推准入不达标：三维修需均 ≥${TOPICS.primaryMinScore}，${Object.entries(shortfall).map(([k, v]) => `${k}差 ${v} 分`).join("；")}`;
    appendLog(pid, "WARN", `topics primary rejected ${topicId} ${JSON.stringify(shortfall)}`);
    return sendJson(res, 409, { blocked: true, error: { code: "E-69", message: msg }, shortfall, topic: t });
  }
  for (const x of doc.topics) x.is_primary = x.topic_id === topicId;
  doc.primary_rejected = null;
  doc.stats = { ...(doc.stats || {}), primary: topicId };
  doc.primary_set_at = new Date().toISOString();
  writeJson(file, doc);
  appendLog(pid, "INFO", `topics primary ${topicId}`);
  sendJson(res, 200, { ok: true, topicDoc: doc });
}

// 回验 + 装配：预览与导出共用同一条路径，保证「预览所见 = 导出所得」。
function assembleReport(pid) {
  const b = loadBundle(pid);
  const deepOk = b.deepList.filter((d) => d.ok === true && d.fields);
  const allGaps = b.gapDoc.gaps || [];
  // 回验前快照：池内（未弃）缺口数，写回 gaps.json 供审计对账。
  const poolGaps = allGaps.filter((g) => g.decided !== "弃");
  const gap_count_at_verify = poolGaps.length;
  const vr = verifyGaps({ gapDoc: { ...b.gapDoc, gaps: poolGaps }, locate: makeLocate(pid) });
  const gapDoc = {
    ...b.gapDoc,
    gaps: allGaps, // 含已弃条目，只更新偏移与 verify_result，不删除
    gap_count_at_verify,
    verified_at: new Date().toISOString(),
    // DEF-019：闸门 3 的语义校验结果独立落盘，供审计核对（不能只写进汇报）。
    semantic_check: vr.semantic_check || { checked: 0, passed: 0, failed: 0, details: [] },
    reverify: {
      verified: vr.verified,
      degraded: vr.degraded,
      flagged: vr.flagged,
      semantic_flagged: vr.semantic_flagged || 0,
      denominator: vr.denominator,
      rate: vr.rate,
    },
  };
  writeJson(path.join(dataDir(pid), "gaps.json"), gapDoc);
  const report = buildReport({ project: b.project, scan: b.scan, gapDoc, topicDoc: b.topicDoc, verifyReport: vr, deepCount: deepOk.length });
  return { b, gapDoc, vr, report, deepCount: deepOk.length, gap_count_at_verify };
}

// 报告目录下的既有文件（供前端显示「已导出」列表）。
function listReports(pid) {
  const dir = path.join(dataDir(pid), "report");
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => /\.(docx|md)$/i.test(n));
  } catch {
    return [];
  }
  return names.map((n) => {
    let size = 0;
    let mtime = "";
    try {
      const st = fs.statSync(path.join(dir, n));
      size = st.size;
      mtime = st.mtime.toISOString();
    } catch {
      // 读不到大小不影响列表展示。
    }
    return { name: n, size, mtime };
  }).sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
}

// 把报告压成纯文本（md 兜底用）。
function reportToMarkdown(report) {
  const lines = [`# ${report.cover.title || "开题报告"}`, ""];
  if (report.header) lines.push(`> ${report.header}`, "");
  for (const s of report.sections || []) {
    lines.push(`## ${s.heading}`, "");
    for (const p of s.paragraphs || []) lines.push(p, "");
    for (const bl of s.bullets || []) lines.push(`- ${bl}`);
    lines.push("");
  }
  lines.push("## 研究范围", "");
  for (const [k, v] of Object.entries(report.range || {})) lines.push(`- ${k}：${v}`);
  lines.push("", "## 审计附录", "");
  for (const [k, v] of Object.entries(report.audit || {})) lines.push(`- ${k}：${v}`);
  lines.push("", "## 参考文献", "");
  for (const r of report.references || []) lines.push(r);
  return lines.join("\n");
}

// docx 写入失败的分类（04 §5.4 E-22 / 目录只读 / 磁盘不足）。
function classifyWrite(err) {
  const c = (err && err.code) || "";
  if (c === "ENOSPC") return { code: "E-72", message: "磁盘空间不足，请清理后重试" };
  if (c === "EROFS" || c === "EACCES" || c === "EPERM") return { code: "E-71", message: "报告目录不可写（只读或无权限）" };
  if (c === "EBUSY") return { code: "E-22", message: "目标文件被 Word 占用，请关闭后重试" };
  return { code: "E-22", message: `docx 生成失败：${String((err && err.message) || err).slice(0, 100)}` };
}

// 导出用文件名：取封面标题，去掉文件系统非法字符。
function safeName(s) {
  return String(s || "开题报告")
    .replace(/[\\/:*?"<>|\s]+/g, "_")
    .replace(/^[_ .]+|[_ .]+$/g, "")
    .slice(0, 40) || "开题报告";
}

// POST /api/report/preview {projectId} → 7 节结构 + 三道闸门状态（不落 docx）
async function handleReportPreview(req, res) {
  const body = await readBody(req);
  const pid = String(body.projectId || "").trim();
  const project = requireProject(res, pid);
  if (!project) return;
  const b = loadBundle(pid);
  if (!b.scan) return sendError(res, 400, "E-65", "尚未完成扫描，无法预览报告", pid);
  if (!b.gapDoc) return sendError(res, 400, "E-66", "尚未判缺，无法预览报告", pid);
  if (!b.topicDoc) return sendError(res, 400, "E-67", "尚未成题，无法预览报告", pid);

  const t0 = Date.now();
  const { vr, report, gap_count_at_verify } = assembleReport(pid);
  const audit = auditReport(report);
  const elapsed = Date.now() - t0;
  runRecord(pid, "preview", {
    gap_count_at_verify,
    reverify: { verified: vr.verified, degraded: vr.degraded, flagged: vr.flagged, denominator: vr.denominator },
    elapsed_ms: elapsed,
  });
  appendLog(pid, "INFO", `report preview gates=${report.gates.map((g) => `${g.key}:${g.pass ? 1 : 0}`).join(",")} rate=${vr.rate}`);
  sendJson(res, 200, {
    report,
    audit,
    gates: report.gates,
    blocked: report.blocked ? report.blocked.key : null,
    verify: { verified: vr.verified, degraded: vr.degraded, flagged: vr.flagged, denominator: vr.denominator, rate: vr.rate, pass: vr.pass },
    gap_count_at_verify,
    exports: listReports(pid),
  });
}

// POST /api/report/export {projectId, cover?} → 闸门三连 → docx（或观察清单兜底）
async function handleReportExport(req, res) {
  const body = await readBody(req);
  const pid = String(body.projectId || "").trim();
  const project = requireProject(res, pid);
  if (!project) return;
  const b = loadBundle(pid);
  if (!b.scan) return sendError(res, 400, "E-65", "尚未完成扫描，无法导出", pid);
  if (!b.gapDoc) return sendError(res, 400, "E-66", "尚未判缺，无法导出", pid);
  if (!b.topicDoc) return sendError(res, 400, "E-67", "尚未成题，无法导出", pid);

  // 封面 4 字段：只落非空值；空着就空着，不生成占位符。
  const coverIn = body.cover || {};
  const cover = {};
  for (const k of ["title", "author", "mentor", "date"]) {
    const v = String(coverIn[k] || "").trim();
    if (v) cover[k] = v;
  }
  if (Object.keys(cover).length) {
    const cur = readJson(path.join(dataDir(pid), "project.json"), project) || project;
    writeJson(path.join(dataDir(pid), "project.json"), { ...cur, cover: { ...(cur.cover || {}), ...cover } });
  }

  const t0 = Date.now();
  const { vr, report, gap_count_at_verify } = assembleReport(pid);
  const audit = auditReport(report);
  const gates = report.gates;
  const byKey = Object.fromEntries(gates.map((g) => [g.key, g]));
  const order = ["depth", "wording", "verify"];

  // 闸门 1 未过：只放行观察清单，整篇页眉印「未深抽·仅供参考」（US-23 / A27）。
  // 用户显式点「导出观察清单」（observe=true）时同样走这条路径，即使闸门 1 已过。
  const fallback = !byKey.depth.pass || body.observe === true;
  // 闸门 2/3 未过：硬阻断，逐条回传，不给绕过按钮。
  const hardBlocked = order.filter((k) => k !== "depth").map((k) => byKey[k]).filter((g) => g && !g.pass);

  let sections;
  if (hardBlocked.length) {
    // 闸门 2/3 是硬阻断：即使闸门 1 未过（本可出观察清单），也一律 422，不给绕过按钮。
    const first = hardBlocked[0];
    return sendJson(res, 422, {
      gate: first.key,
      blocked: true,
      detail: hardBlocked.map((g) => `${g.name}：${g.detail}`).join("；"),
      gates,
      hits: byKey.wording.hits || [],
    });
  } else if (fallback) {
    sections = [...(report.fallback_sections || [])];
  } else {
    sections = [
      ...report.sections,
      { heading: "研究范围", paragraphs: Object.entries(report.range).map(([k, v]) => `${k}：${v}`) },
      { heading: "审计附录", paragraphs: Object.entries(report.audit).map(([k, v]) => `${k}：${v}`) },
      { heading: "参考文献", paragraphs: report.references },
    ];
    if (report.meta_missing.length) {
      sections.push({ heading: "参考文献元数据缺失", paragraphs: report.meta_missing.map((m) => `${m.doc_id} 缺：${m.missing.join("、")}（未臆造，按「佚名」处理）`) });
    }
  }

  const dir = path.join(dataDir(pid), "report");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 12);
  const base = safeName(report.cover.title || "开题报告");
  const fileName = `${base}_${stamp}${fallback ? "_观察清单" : ""}.docx`;
  const abs = path.join(dir, fileName);

  let buf;
  // DEF-034：页眉话术只在 report.mjs 一处判定（它知道卡的是深抽还是池内条数），
  // 这里不再各写一份字面量——上一版在 1112 / 1165 两处硬编码，等于同一件事改三遍，
  // 结果正文写「缺口不足·非完整报告」、页眉还印「未深抽」，自相矛盾。
  // report.header 为空但仍需降级时（用户显式点「导出观察清单」且闸门 1 已过），兜一句中性话术。
  const exportHeader = fallback ? (report.header || "观察清单·仅供参考") : "";
  try {
    buf = buildDocx({
      cover: { ...report.cover, title: report.cover.title || base },
      sections,
      title: report.cover.title || base,
      // 闸门 1 未过：页眉按实际卡点印「缺口不足·非完整报告」或「未深抽·仅供参考」；
      // 闸门已过但用户点名要观察清单：页眉改口径为「观察清单·仅供参考」。
      header: exportHeader,
    });
    const chk = auditSections(sections, { requireAllSections: !fallback });
    if (!chk.pass) throw Object.assign(new Error(chk.problems.map((x) => x.message).join("；")), { code: "E-DOC" });
    fs.writeFileSync(abs, buf);
  } catch (err) {
    // 失败不丢内容：落 .md 中间稿，并给出三类原因对应的指引。
    const why = classifyWrite(err);
    const mdName = `${base}_${stamp}${fallback ? "_观察清单" : ""}.md`;
    const mdAbs = path.join(dir, mdName);
    try {
      fs.writeFileSync(mdAbs, reportToMarkdown({ ...report, sections: fallback ? report.fallback_sections : report.sections }), "utf8");
    } catch {
      return sendError(res, 500, why.code, `${why.message}；md 中间稿也写入失败，请检查磁盘与权限`, pid);
    }
    appendLog(pid, "ERROR", `report export fallback md ${why.code} ${why.message}`);
    runRecord(pid, "export", {
      gap_count_at_verify,
      reverify: { verified: vr.verified, degraded: vr.degraded, flagged: vr.flagged, denominator: vr.denominator },
      elapsed_ms: Date.now() - t0,
      warnings: [`${why.code}:${why.message}`, "已落 md 中间稿"],
    });
    return sendJson(res, 200, {
      ok: true,
      path: path.relative(projectRoot(), mdAbs),
      absPath: mdAbs,
      name: mdName,
      format: "md",
      docx_failed: true,
      warning: why,
      gates,
      fallback_only: fallback,
      audit,
    });
  }

  const elapsed = Date.now() - t0;
  appendLog(pid, "INFO", `report export ${fileName} bytes=${buf.length} fallback=${fallback} ${elapsed}ms`);
  runRecord(pid, "export", {
    gap_count_at_verify,
    reverify: { verified: vr.verified, degraded: vr.degraded, flagged: vr.flagged, denominator: vr.denominator },
    elapsed_ms: elapsed,
    warnings: fallback ? ["闸门 1 未过：仅导出观察清单（页眉标注未深抽）"] : [],
  });
  sendJson(res, 200, {
    ok: true,
    path: path.relative(projectRoot(), abs),
    absPath: abs,
    name: fileName,
    format: "docx",
    bytes: buf.length,
    gates,
    fallback_only: fallback,
    header: exportHeader,
    audit,
    exports: listReports(pid),
  });
}

// GET /api/report/download?projectId=&file= → 二进制下载（只允许 report/ 下的 docx|md）
function handleReportDownload(res, pid, file) {
  if (!requireProject(res, pid)) return;
  const dir = path.join(dataDir(pid), "report");
  const safe = path.basename(String(file || "").trim());
  if (!safe || !/\.(docx|md)$/i.test(safe)) return sendError(res, 400, "E-73", "文件名不合法，只允许下载 .docx / .md");
  const abs = path.join(dir, safe);
  if (path.dirname(abs) !== dir) return sendError(res, 400, "E-73", "文件名不合法（路径越界）");
  let st = null;
  try {
    st = fs.statSync(abs);
  } catch {
    return sendError(res, 404, "E-74", `报告文件不存在：${safe}`, pid);
  }
  const type = safe.endsWith(".docx")
    ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    : "text/markdown; charset=utf-8";
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": st.size,
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(safe)}`,
    "Cache-Control": "no-store",
  });
  fs.createReadStream(abs).pipe(res);
}

// GET /api/pdf?projectId=&docId= → 原始 PDF 字节流（支持 Range），供「点回原文」内嵌查看（DEF-024）。
// 只回本机已入库的篇目；路径解析后必须仍在项目根内，杜绝穿越。
function handlePdf(req, res, pid, docId) {
  if (!requireProject(res, pid)) return;
  const d = readDocs(pid).find((x) => String(x.doc_id) === String(docId));
  if (!d || !d.relPath) return sendError(res, 404, "E-75", `文献不存在：${docId}`, pid);
  const root = projectRoot();
  const abs = path.resolve(root, d.relPath);
  if (!abs.startsWith(root)) return sendError(res, 400, "E-73", "路径不合法（越界）", pid);
  let st = null;
  try {
    st = fs.statSync(abs);
  } catch {
    return sendError(res, 404, "E-75", `PDF 原文件不在本机：${d.relPath}`, pid);
  }
  const total = st.size;
  const base = {
    "Content-Type": "application/pdf",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(path.basename(abs))}`,
  };
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    if (m) {
      const start = m[1] ? Number(m[1]) : 0;
      let end = m[2] ? Number(m[2]) : total - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
        res.writeHead(416, { ...base, "Content-Range": `bytes */${total}` });
        return res.end();
      }
      end = Math.min(end, total - 1);
      res.writeHead(206, { ...base, "Content-Range": `bytes ${start}-${end}/${total}`, "Content-Length": end - start + 1 });
      return fs.createReadStream(abs, { start, end }).pipe(res);
    }
  }
  res.writeHead(200, { ...base, "Content-Length": total });
  return fs.createReadStream(abs).pipe(res);
}

// 路由分发。
async function route(req, res) {
  const url = new URL(req.url, `http://${HOST}`);
  const p = url.pathname;

  if (req.method === "GET" && Object.prototype.hasOwnProperty.call(STATIC, p)) {
    const file = path.join(PUBLIC_DIR, STATIC[p]);
    try {
      const buf = fs.readFileSync(file);
      const type = p.endsWith(".css")
        ? "text/css; charset=utf-8"
        : p.endsWith(".js")
          ? "text/javascript; charset=utf-8"
          : "text/html; charset=utf-8";
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
      return res.end(buf);
    } catch {
      return sendError(res, 404, "E-48", "静态文件缺失");
    }
  }

  if (req.method === "GET" && p === "/api/selfcheck") return handleSelfcheck(res);
  if (req.method === "GET" && p === "/api/projects") return handleListProjects(res);
  if (req.method === "POST" && p === "/api/projects") return handleCreateProject(req, res);
  if (req.method === "POST" && p === "/api/ingest") return handleIngest(req, res);
  if (req.method === "POST" && p === "/api/parse") return handleParse(req, res);
  if (req.method === "POST" && p === "/api/scan") return handleScan(req, res);
  if (req.method === "POST" && p === "/api/deep") return handleDeep(req, res);
  if (req.method === "POST" && p === "/api/deep/edit") return handleDeepEdit(req, res);
  if (req.method === "GET" && p === "/api/scan") return handleGetScan(res, String(url.searchParams.get("projectId") || "").trim());
  if (req.method === "GET" && p === "/api/deep") {
    return handleGetDeep(res, String(url.searchParams.get("projectId") || "").trim(), String(url.searchParams.get("docId") || "").trim());
  }

  // D5 判缺
  if (req.method === "POST" && p === "/api/gaps") return handleGaps(req, res);
  if (req.method === "GET" && p === "/api/gaps") return handleGetGaps(res, String(url.searchParams.get("projectId") || "").trim());
  if (req.method === "POST" && p === "/api/gaps/decide") return handleGapsDecide(req, res);
  if (req.method === "POST" && p === "/api/gaps/relax") return handleGapsRelax(req, res);

  // D6 成题与报告
  if (req.method === "POST" && p === "/api/topics") return handleTopics(req, res);
  if (req.method === "GET" && p === "/api/topics") return handleGetTopics(res, String(url.searchParams.get("projectId") || "").trim());
  if (req.method === "POST" && p === "/api/topics/primary") return handleTopicsPrimary(req, res);
  if (req.method === "POST" && p === "/api/report/preview") return handleReportPreview(req, res);
  if (req.method === "POST" && p === "/api/report/export") return handleReportExport(req, res);
  if (req.method === "GET" && p === "/api/report/download") {
    return handleReportDownload(res, String(url.searchParams.get("projectId") || "").trim(), String(url.searchParams.get("file") || "").trim());
  }
  if (req.method === "GET" && p === "/api/pdf") {
    return handlePdf(req, res, String(url.searchParams.get("projectId") || "").trim(), String(url.searchParams.get("docId") || "").trim());
  }

  const m = p.match(/^\/api\/project\/([^/]+)$/);
  if (req.method === "GET" && m) return handleGetProject(res, decodeURIComponent(m[1]));

  if (p.startsWith("/api/")) return sendError(res, 404, "E-49", `接口不存在：${req.method} ${p}`);
  return sendError(res, 404, "E-48", `资源不存在：${p}`);
}

// 创建 HTTP 服务实例（不监听）。
export function createServer() {
  return http.createServer((req, res) => {
    route(req, res).catch((err) => {
      const status = err && err.status ? err.status : 500;
      const code = err && err.code ? err.code : "E-50";
      const message = status === 500 ? "服务内部错误，详见 data/<project>/app.log" : String(err.message || err);
      try {
        sendError(res, status, code, message);
      } catch {
        // 响应已开始时只能中断连接。
        res.destroy();
      }
    });
  });
}

// 端口探测：从 PORT_BASE 起最多试 PORT_TRIES 个，返回第一个可用端口。
export function pickPort() {
  return new Promise((resolve, reject) => {
    let port = PORT_BASE;
    let tries = 0;
    const attempt = () => {
      const probe = net.createServer();
      probe.once("error", () => {
        try {
          probe.close();
        } catch {
          // 已关闭。
        }
        tries += 1;
        port += 1;
        if (tries >= PORT_TRIES) reject(new Error(`端口 ${PORT_BASE}–${PORT_BASE + PORT_TRIES - 1} 均被占用`));
        else attempt();
      });
      probe.once("listening", () => {
        probe.close(() => resolve(port));
      });
      probe.listen(port, HOST);
    };
    attempt();
  });
}

// 启动服务：监听指定端口，返回实际地址。
export function startServer(port) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(port, HOST, () => {
      resolve({ server, url: `http://${HOST}:${port}` });
    });
  });
}

// 直接执行本文件时（node app/server.mjs）：探测端口并常驻。
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  pickPort()
    .then((port) => startServer(port))
    .then(({ url }) => {
      process.stdout.write(`已就绪 ${url}\n`);
    })
    .catch((err) => {
      process.stderr.write(`启动失败：${err.message}\n`);
      process.exitCode = 1;
    });
}
