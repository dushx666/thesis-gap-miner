// 无头流水线：起一个本地服务，按 创建→清点→解析→扫描→深抽→判缺→成题→预览→导出 顺序调用同一套 HTTP 接口。
// 存在的理由：整条链在本机跑完需 1 小时以上，靠点界面无法复现，也不便在 CI/答辩现场重跑。
// 它不复制任何业务逻辑，只是顺序调用 server.mjs 已暴露的接口，因此产物与手工点击完全一致。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pickPort, startServer } from "./server.mjs";
import { dispose } from "./lib/llm.mjs";

// 中文路径必须走 fileURLToPath，直接用 URL.pathname 会拿到 %E6… 这样的百分号编码。
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOG = path.join(ROOT, "pipeline.log");
const STATE = path.join(ROOT, "pipeline.state.json");

// 追加写日志：长跑任务中途被关掉时，已发生的进度不丢。
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  fs.appendFileSync(LOG, line + "\n", "utf8");
  process.stdout.write(line + "\n");
}

function saveState(obj) {
  fs.writeFileSync(STATE, JSON.stringify(obj, null, 1), "utf8");
}

// 读 SSE 流：逐条解析 event/data，直到 done 或 end。
async function readSse(url, body, onEvent) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status} ${text.slice(0, 300)}`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx = buf.indexOf("\n\n");
    while (idx >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const ev = /^event: (.+)$/m.exec(chunk);
      const da = /^data: (.+)$/m.exec(chunk);
      if (ev && da) {
        let data = null;
        try { data = JSON.parse(da[1]); } catch { data = null; }
        onEvent(ev[1], data);
      }
      idx = buf.indexOf("\n\n");
    }
  }
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 非 JSON 直接抛原文 */ }
  if (!res.ok) throw new Error(`HTTP ${res.status} ${text.slice(0, 400)}`);
  return json;
}

// 阶段表：--from= 指定从哪一步开始，之前各步视为已完成（改了下游逻辑但上游产物仍有效时续跑用）。
const STAGES = ["create", "ingest", "parse", "scan", "deep", "gaps", "topics", "preview", "export"];

async function main() {
  const argv = process.argv.slice(2);
  const opt = (k) => {
    const hit = argv.find((a) => a.startsWith(`--${k}=`));
    return hit ? hit.slice(k.length + 3) : null;
  };
  const pos = argv.filter((a) => !a.startsWith("--"));
  const from = opt("from") || "create";
  if (!STAGES.includes(from)) throw new Error(`未知阶段 ${from}，可选：${STAGES.join(" / ")}`);
  const startedAt = STAGES.indexOf(from);
  const on = (stage) => STAGES.indexOf(stage) >= startedAt;

  const name = pos[0] || "AI 与就业 · 开题项目 v0.7";
  const dir = pos[1] || "AI就业文献PDF";

  const port = await pickPort();
  const { url: base } = await startServer(port);
  log(`服务已起 ${base}（起始阶段：${from}）`);

  // 0) 项目：续跑时沿用 --pid 或上次状态文件里的 pid，避免重复清点与解析。
  let pid = opt("pid");
  if (!pid && !on("create")) {
    try {
      pid = JSON.parse(fs.readFileSync(STATE, "utf8")).pid;
    } catch {
      // 交给下面统一报错。
    }
  }
  if (on("create")) {
    const proj = await postJson(`${base}/api/projects`, { name });
    pid = proj.id;
    saveState({ pid, name, base, step: "created", at: new Date().toISOString() });
    log(`项目 ${pid} 已创建`);
  }
  if (!pid) throw new Error("缺少 projectId：续跑请加 --pid=，或确认 pipeline.state.json 存在");
  if (!on("create")) log(`续跑项目 ${pid}`);

  // 1) 清点
  if (on("ingest")) {
    const ing = await postJson(`${base}/api/ingest`, { projectId: pid, dir });
    log(`清点 docs=${ing.items.length} skipped=${ing.skipped.length} truncated=${ing.truncated}`);
    if (ing.skipped && ing.skipped.length) {
      fs.writeFileSync(path.join(ROOT, `ingest-skipped-${pid}.json`), JSON.stringify(ing.skipped, null, 1), "utf8");
    }
  }

  // 2) 解析
  if (on("parse")) {
    // 每篇会推多条 progress（起始与收尾各一条），按 doc_id 去重计数，否则篇数会翻倍。
    const seen = new Set();
    let parsed = 0;
    await readSse(`${base}/api/parse`, { projectId: pid }, (ev, d) => {
      if (ev === "progress" && d) {
        if (d.doc_id) seen.add(String(d.doc_id));
        parsed = d.doc_id ? seen.size : parsed + 1;
        if (parsed % 10 === 0) log(`解析 ${parsed}/${d.total}`);
      }
    });
    log(`解析完成 ${parsed} 篇`);
  }

  // 3) 扫描（最慢的一步，约 35–55 分钟）
  if (on("scan")) {
    const t0 = Date.now();
    let scanned = 0;
    let lastOk = 0;
    let lastFail = 0;
    await readSse(`${base}/api/scan`, { projectId: pid }, (ev, d) => {
      if (ev === "progress" && d) {
        scanned += 1;
        if (d.status === "ok") lastOk += 1; else lastFail += 1;
        log(`扫描 ${scanned}/${d.total} ${d.status} ${d.doc_id} ${d.ms}ms 累计 ok=${lastOk} fail=${lastFail}`);
      }
      if (ev === "done" && d) log(`扫描结束 ok=${d.ok} failed=${d.failed} markers=${d.markers} ${d.elapsedMs}ms`);
    });
    log(`扫描总耗时 ${((Date.now() - t0) / 60000).toFixed(1)} 分钟`);
  }

  // 4) 深抽
  if (on("deep")) {
    await readSse(`${base}/api/deep`, { projectId: pid }, (ev, d) => {
      if (ev === "progress" && d) log(`深抽 ${d.index + 1}/${d.total} ${d.status} ${d.doc_id} ${d.ms}ms`);
      if (ev === "done" && d) log(`深抽结束 ${JSON.stringify(d).slice(0, 200)}`);
    });
  }

  // 5) 判缺
  if (on("gaps")) {
    const gaps = await postJson(`${base}/api/gaps`, { projectId: pid });
    log(`判缺 stats=${JSON.stringify(gaps.stats || {})}`);
  }

  // 6) 成题
  if (on("topics")) {
    const topics = await postJson(`${base}/api/topics`, { projectId: pid });
    log(`成题 count=${topics.topicDoc ? topics.topicDoc.topics.length : "?"}`);
  }

  // 7) 预览
  if (on("preview")) {
    const prev = await postJson(`${base}/api/report/preview`, { projectId: pid });
    log(`预览 gates=${(prev.gates || []).map((g) => `${g.key}:${g.pass ? 1 : 0}`).join(",")} blocked=${prev.blocked || "none"}`);
    log(`回验 rate=${prev.verify ? prev.verify.rate : "?"}`);
  }

  // 8) 导出（封面四字段取自项目创建时的固定值，留痕在 project.json）
  let exp = null;
  if (on("export")) {
    exp = await postJson(`${base}/api/report/export`, {
      projectId: pid,
      cover: { title: "生成式人工智能对劳动力薪资的影响机制研究", author: "杜诗雪", mentor: "杨老师", date: "2026-12-03" },
    });
    log(`导出 ${JSON.stringify(exp).slice(0, 300)}`);
  }

  saveState({ pid, name, base, step: on("export") ? "done" : `stopped-at-${from}`, at: new Date().toISOString(), export: exp });
  log(on("export") ? "流水线全部完成" : `流水线停于阶段 ${from}`);
  await dispose();
  process.exit(0);
}

main().catch(async (err) => {
  log(`流水线失败：${err && err.stack ? err.stack : err}`);
  try { await dispose(); } catch { /* 释放失败照常退出 */ }
  process.exit(1);
});
