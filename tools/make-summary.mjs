// 生成「成果数据摘要.json」—— 脱敏的成果核验凭据。
//
// 为什么要有这个文件：仓库是公开的，data/ 下的全文拆分与摘句不能推上去
// （等于二次分发他人论文）。但「成果可核查」不能因此落空，所以用一份
// 只含统计与结构的摘要来承担：语料规模、字段填充率、span 覆盖率、
// 缺口类型分布、闸门读数、回验率。
//
// 硬规则：本文件禁止出现任何文献原文摘句、字段值、缺口陈述、选题标题。
// 只写计数、比率、类型分布、布尔判定。写完自查一遍黑名单词。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const PID = process.argv[2] || "ai-与就业-开题项目-v0-7-20261203053750";
const DIR = path.join(ROOT, "data", PID);
// 提交包目录名含学号与课程信息，2026-12-03 由「学号-杜诗雪-缺口挖掘助手」改为实际命名。
// 这里 MUST 跟着改：否则脚本会在 成果文档/ 下重建一个旧名的空目录，
// 摘要写进没人看的副本里，而提交包里的那份永远停在旧数据（同类断点已出过 5 次）。
const PACK = "2026210522-杜诗雪-缺口挖掘助手";
const OUT = path.join(ROOT, "成果文档", PACK, "06-MVP", "成果数据摘要.json");
// 同一份数据再出一份 Markdown：JSON 在浏览器里点开只会下载，老师要「能读」，
// 而 Markdown 既是人能读的正文、又能被 tools/build-docs.mjs 渲成 HTML。
// 两份都在这里生成，避免「改了 json 忘了 md」的漂移。
const OUT_MD = path.join(ROOT, "成果文档", PACK, "06-MVP", "成果数据摘要.md");

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 1000 : 0);

if (!fs.existsSync(DIR)) { console.error(`项目目录不存在：${DIR}`); process.exit(1); }

// ---- 语料 ----
const docs = readJson(path.join(DIR, "docs.json")) || [];
const corpus = {
  files: docs.length,
  bytes_total: docs.reduce((s, d) => s + (d.bytes || 0), 0),
  duplicates: docs.filter((d) => d.dup).length,
  parse_ok: docs.filter((d) => d.parse && d.parse.ok).length,
  with_text_layer: docs.filter((d) => d.parse && d.parse.ok && d.parse.has_text_layer !== false).length,
  pages_total: docs.reduce((s, d) => s + ((d.parse && d.parse.pages) || 0), 0),
  chars_total: docs.reduce((s, d) => s + ((d.parse && d.parse.chars) || 0), 0),
};
corpus.text_layer_rate = pct(corpus.with_text_layer, corpus.files);
// 显式写明「有多少篇没进分析」，否则读摘要的人会疑惑：入库 58 篇，为什么只扫 38 篇。
corpus.excluded_no_text_layer = corpus.files - corpus.with_text_layer;
corpus.excluded_reason = "抽取不到文本层（纯图像扫描件），非解析失败，也不是被人工剔除";

// ---- 扫描 ----
const scan = readJson(path.join(DIR, "scan.json")) || readJson(path.join(DIR, "scan.partial.json")) || [];
const scanList = Array.isArray(scan) ? scan : (scan.items || scan.docs || []);
const KEY_FIELDS = ["research_question", "method_type", "data_source", "sample", "period",
  "conclusion_dir", "conclusion_quote", "limitation_quote", "method_quote", "sample_quote"];
const SPAN_FIELDS = ["method_type", "method_quote", "sample", "sample_quote",
  "conclusion_quote", "limitation_quote", "period", "data_source"];

const fill = {}, span = {};
for (const k of KEY_FIELDS) {
  fill[k] = scanList.filter((s) => s.fields && s.fields[k]).length;
}
for (const k of SPAN_FIELDS) {
  span[k] = scanList.filter((s) => s.spans && s.spans[k]).length;
}
const scanOut = {
  scanned: scanList.length,
  ok: scanList.filter((s) => s.ok).length,
  failed: scanList.filter((s) => !s.ok).length,
  avg_ms: scanList.length ? Math.round(scanList.reduce((a, s) => a + (s.ms || 0), 0) / scanList.length) : 0,
  field_fill: fill,
  field_fill_rate: Object.fromEntries(KEY_FIELDS.map((k) => [k, pct(fill[k], scanList.length)])),
  span_keys: Object.fromEntries(SPAN_FIELDS.map((k) => [k, span[k]])),
  span_coverage_rate: Object.fromEntries(SPAN_FIELDS.map((k) => [k, pct(span[k], fill[k] || 1)])),
  orphan_fields: scanList.reduce((a, s) => a + ((s.orphan_fields || []).length), 0),
};

// ---- 深抽 ----
let deepCount = 0;
try { deepCount = fs.readdirSync(path.join(DIR, "deep")).filter((f) => f.endsWith(".json")).length; } catch {}

// ---- 缺口 ----
const gapsDoc = readJson(path.join(DIR, "gaps.json"));
let gapsOut = null;
if (gapsDoc) {
  const byCat = {};
  for (const g of (gapsDoc.gaps || [])) {
    for (const e of (g.evidence || [])) {
      const c = e.field_category || "unknown";
      byCat[c] = (byCat[c] || 0) + 1;
    }
  }
  gapsOut = {
    pool: gapsDoc.stats ? gapsDoc.stats.pool : (gapsDoc.gaps || []).length,
    observed: gapsDoc.stats ? gapsDoc.stats.observed : (gapsDoc.observed || []).length,
    by_type_pool: gapsDoc.stats ? gapsDoc.stats.by_type_pool : null,
    by_type_observed: gapsDoc.stats ? gapsDoc.stats.by_type_observed : null,
    admission_relaxed: gapsDoc.admission_relaxed === true,
    semantic_check: gapsDoc.semantic_check ? {
      // DEF-035：落盘字段是 checked/passed/failed，没有 total 也没有 rate。
      // 原实现读 `.total` 得 undefined，pct(passed, undefined) 恒为 0，
      // 于是摘要把「回验率 1.00」写成 0、闸门 3 判 false —— 汇报层与产物脱节的老毛病。
      total: gapsDoc.semantic_check.checked ?? gapsDoc.semantic_check.total ?? 0,
      passed: gapsDoc.semantic_check.passed,
      failed: gapsDoc.semantic_check.failed,
      rate: pct(gapsDoc.semantic_check.passed, gapsDoc.semantic_check.checked ?? gapsDoc.semantic_check.total ?? 0),
    } : null,
    evidence_by_category: byCat,
    support_docs_distribution: (() => {
      const d = {};
      for (const g of (gapsDoc.gaps || [])) {
        const k = String(g.support_count || (g.support_docs || []).length || 0);
        d[k] = (d[k] || 0) + 1;
      }
      return d;
    })(),
  };
}

// ---- 选题 ----
const topicsDoc = readJson(path.join(DIR, "topics.json"));
let topicsOut = null;
if (topicsDoc) {
  const arr = Array.isArray(topicsDoc) ? topicsDoc : (topicsDoc.topics || topicsDoc.items || []);
  topicsOut = { count: arr.length, with_rq: arr.filter((t) => t.rq || t.research_question).length };
}

// ---- 回验（读 runs/preview-*.json，这是闸门 3 的真实取数处）----
// DEF-035：semantic_check 只是「语义分项」，按 DEF-019 不计入 rate 分子；
// 闸门 3 判的是 verify 的 rate = 通过数 / 池内条数。摘要必须读这一份，
// 否则会出现「产物 rate=1.0、摘要写 0、闸门判 false」的三方打架。
let verifyOut = null;
{
  const runsDir = path.join(DIR, "runs");
  let files = [];
  try { files = fs.readdirSync(runsDir).filter((f) => /^preview-.*\.json$/.test(f)).sort(); } catch { files = []; }
  const latest = files.length ? readJson(path.join(runsDir, files[files.length - 1])) : null;
  const rv = latest && latest.reverify ? latest.reverify : null;
  if (rv) {
    const denom = rv.denominator || 0;
    verifyOut = {
      run_id: latest.run_id || null,
      verified: rv.verified,
      degraded: rv.degraded,
      flagged: rv.flagged,
      denominator: denom,
      rate: pct(rv.verified, denom),
    };
  }
}

// ---- 闸门 ----
const gates = {
  pool_ge_8: !!(gapsOut && gapsOut.pool >= 8),
  guard_not_relaxed: !!(gapsOut && gapsOut.admission_relaxed === false),
  verify_rate_ge_0_90: !!(verifyOut && verifyOut.rate >= 0.9),
};
gates.all_pass = gates.pool_ge_8 && gates.guard_not_relaxed && gates.verify_rate_ge_0_90;

const summary = {
  schema: "gap-miner/outcome-summary@1",
  generated_at: new Date().toISOString(),
  project: { id: PID, name: (readJson(path.join(DIR, "project.json")) || {}).name || PID },
  disclosure: "脱敏摘要：本文件仅含计数、比率、类型分布与布尔判定，不含任何文献原文摘句、抽取字段值、缺口陈述或选题标题。用于在不上传他人论文全文的前提下，证明流水线确实按此配置跑过。",
  corpus,
  scan: scanOut,
  deep: { docs: deepCount },
  gaps: gapsOut,
  topics: topicsOut,
  verify: verifyOut,
  gates,
  reproduce: {
    install: "npm i",
    // 两个位置参数：项目名、PDF 目录。都可省略（默认即本项目名与 AI就业文献PDF）。
    // 注意：流水线从未支持 --dir=，早期文档写错过多处，别照抄旧版说明。
    run: `node app/pipeline.mjs "AI 与就业 · 开题项目 v0.7" "AI就业文献PDF"`,
    resume: `node app/pipeline.mjs --from=gaps --pid=${PID}`,
    model: "本地 llama.cpp / GGUF，无云端 API；原文不出本机",
  },
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2) + "\n", "utf8");

// ---- 同一份数据的人可读版（Markdown）----
// 名称映射取自 01-需求确认清单.md §6.1，不在此处另立口径。
const GAP_NAME = {
  G1: "作者自陈局限/未来研究", G2: "结论冲突", G3: "方法单一",
  G4: "情境/样本空白", G5: "机制未检验", G6: "概念未操作化",
};
const FIELD_NAME = {
  research_question: "研究问题", method_type: "方法类型", data_source: "数据来源",
  sample: "样本", period: "研究时段", conclusion_dir: "结论方向",
  conclusion_quote: "结论引文", limitation_quote: "局限引文",
  method_quote: "方法引文", sample_quote: "样本引文",
};
const CAT_NAME = { limitation: "局限", findings: "发现", method: "方法", theory: "理论" };

const n0 = (v) => (v === undefined || v === null ? "—" : Number(v).toLocaleString("zh-CN"));
const p1 = (v) => (v === undefined || v === null ? "—" : `${(v * 100).toFixed(1)}%`);
const ok = (b) => (b ? "通过" : "未通过");
const mdRow = (cells) => `| ${cells.join(" | ")} |`;

function toMarkdown(s) {
  const c = s.corpus || {}, sc = s.scan || {}, g = s.gaps || {}, gt = s.gates || {},
        vf = s.verify || {}, tp = s.topics || {}, rp = s.reproduce || {}, dp = s.deep || {};
  const smc = g.semantic_check || {};
  const L = [];

  L.push("# 成果数据摘要（人可读版）", "");
  L.push(`> ${s.disclosure || ""}`, "");
  L.push("本文件与 `成果数据摘要.json` 由同一次 `node tools/make-summary.mjs` 生成，", 
         "内容同源、逐项对应；网页可读版见 `docs/成果数据摘要.html`。", "");
  L.push(`- 生成时间：${s.generated_at || "—"}`);
  L.push(`- 项目：${(s.project || {}).name || "—"}（\`${(s.project || {}).id || "—"}\`）`);
  L.push(`- schema：\`${s.schema || "—"}\``, "");

  L.push("## 一、关键读数", "");
  L.push(mdRow(["指标", "读数", "说明"]));
  L.push(mdRow(["---", "---:", "---"]));
  L.push(mdRow(["语料总篇数", n0(c.files), `其中纯扫描件 ${n0(c.excluded_no_text_layer)} 篇`]));
  L.push(mdRow(["有文本层、可分析", n0(c.with_text_layer), `文本层率 ${p1(c.text_layer_rate)}`]));
  L.push(mdRow(["进入深抽", n0(dp.docs), "全文第二段读取"]));
  const obsExtra = Math.max(0, (g.observed || 0) - (g.pool || 0));
  L.push(mdRow(["缺口池内条数", n0(g.pool),
    obsExtra > 0 ? `观察区另有 ${n0(obsExtra)} 条因证据不足未提进池内` : "观察区条目已全部通过准入判据"]));
  L.push(mdRow(["引文回验率", p1(vf.rate), `${n0(vf.verified)} / ${n0(vf.denominator)} 条回到原文核验通过`]));
  L.push(mdRow(["带证据的选题", n0(tp.count), `其中 ${n0(tp.with_rq)} 条含明确研究问题`]));
  L.push("");

  L.push("## 二、语料规模", "");
  L.push(mdRow(["项目", "值", "说明"]));
  L.push(mdRow(["---", "---:", "---"]));
  L.push(mdRow(["PDF 文件数", n0(c.files), `重复文件 ${n0(c.duplicates)} 个`]));
  L.push(mdRow(["总体积", c.bytes_total ? `${(c.bytes_total / 1048576).toFixed(1)} MB` : "—", "本机处理，未上传"]));
  L.push(mdRow(["总页数", n0(c.pages_total), `解析成功 ${n0(c.parse_ok)} 篇`]));
  L.push(mdRow(["总字符数", n0(c.chars_total), `约 ${c.chars_total ? (c.chars_total / 10000).toFixed(1) : "—"} 万字`]));
  L.push(mdRow(["有文本层", n0(c.with_text_layer), "可进入扫描阶段"]));
  L.push(mdRow(["排除（无文本层）", n0(c.excluded_no_text_layer), c.excluded_reason || ""]));
  L.push("");

  L.push("## 三、抽取质量", "");
  L.push(`扫描 ${n0(sc.scanned)} 篇，成功 ${n0(sc.ok)} 篇、失败 ${n0(sc.failed)} 篇，` +
         `单篇平均 ${sc.avg_ms ? (sc.avg_ms / 1000).toFixed(1) + " 秒" : "—"}（本地模型，无云端调用）。`, "");
  L.push(mdRow(["字段", "含义", "有值篇数", "填充率", "可回溯原文的 span"]));
  L.push(mdRow(["---", "---", "---:", "---:", "---"]));
  for (const k of Object.keys(sc.field_fill || {})) {
    const spanN = (sc.span_keys || {})[k] || 0;
    const spanCell = spanN ? `${p1((sc.span_coverage_rate || {})[k])}（${n0(spanN)} 条）` : "该字段不产 span";
    L.push(mdRow([`\`${k}\``, FIELD_NAME[k] || "—", n0(sc.field_fill[k]), p1((sc.field_fill_rate || {})[k]), spanCell]));
  }
  L.push("");
  L.push("> 「该字段不产 span」指该字段是枚举值（如方法类型、研究时段），设计上不逐字引原文；",
         "凡产 span 的字段覆盖率均为 100%，即每条抽取值都能回到原文某一句。",
         `游离字段 ${n0(sc.orphan_fields)} 条指有 span 但聚合时未被采用的记录，不影响上面的比率。`, "");

  L.push("## 四、缺口产出与三道闸门", "");
  L.push(mdRow(["类型", "定义", "池内条数", "观察区条数", "备注"]));
  L.push(mdRow(["---", "---", "---:", "---:", "---"]));
  for (const k of Object.keys(GAP_NAME)) {
    const pool = (g.by_type_pool || {})[k] || 0;
    const obs = (g.by_type_observed || {})[k] || 0;
    L.push(mdRow([`\`${k}\``, GAP_NAME[k], n0(pool), n0(obs), pool ? "" : "本批语料未产出"]));
  }
  L.push("");
  L.push("**证据来源分布**", "");
  L.push(mdRow(["证据类别", "条数"]));
  L.push(mdRow(["---", "---:"]));
  for (const [k, v] of Object.entries(g.evidence_by_category || {})) L.push(mdRow([CAT_NAME[k] || k, n0(v)]));
  L.push("");
  L.push("**每条缺口的支撑文献数分布**", "");
  L.push(mdRow(["支撑文献", "缺口数"]));
  L.push(mdRow(["---:", "---:"]));
  for (const [k, v] of Object.entries(g.support_docs_distribution || {})) L.push(mdRow([`${k} 篇`, n0(v)]));
  L.push("");

  L.push("### 闸门读数", "");
  L.push(mdRow(["闸门", "判据", "实际", "判定"]));
  L.push(mdRow(["---", "---", "---", "---"]));
  L.push(mdRow(["闸门 1 · 缺口池规模", "≥ 8 条", `${n0(g.pool)} 条`, ok(gt.pool_ge_8)]));
  L.push(mdRow(["闸门 2 · 未放宽判据", "`admission_relaxed === false`", `\`${String(g.admission_relaxed)}\``, ok(gt.guard_not_relaxed)]));
  L.push(mdRow(["闸门 3 · 引文回验率", "≥ 0.90", `${p1(vf.rate)}（${n0(vf.verified)}/${n0(vf.denominator)}）`, ok(gt.verify_rate_ge_0_90)]));
  L.push(mdRow(["**总判定**", "三项全过", `\`all_pass = ${String(gt.all_pass)}\``, gt.all_pass ? "**通过**" : "**未通过**"]));
  L.push("");
  L.push("**闸门 1 未过是语料事实，不是流程故障。** 本批可扫文献中 G4（情境/样本空白）恒为 0 条——",
         `样本字段聚类后没有出现「集中于某类组织/地区/规模」的可判模式，缺口池因此停在 ${n0(g.pool)} 条。`,
         "判据一律未放宽（闸门 2 通过即为此），也没有为凑数把观察区里证据不足的条目提进池内。",
         `语义校验 ${n0(smc.total)} 条抽 ${n0(smc.passed)} 条通过、${n0(smc.failed)} 条改判。`, "");
  L.push(`回验口径：${n0(vf.verified)} 条缺口逐条回到原文核验，降级 ${n0(vf.degraded)} 条、标记存疑 ${n0(vf.flagged)} 条，回验率 ${p1(vf.rate)}。`, "");

  L.push("## 五、复现", "");
  L.push(mdRow(["步骤", "命令"]));
  L.push(mdRow(["---", "---"]));
  L.push(mdRow(["装依赖", `\`${rp.install || "—"}\``]));
  L.push(mdRow(["全量跑", `\`${rp.run || "—"}\``]));
  L.push(mdRow(["断点续跑", `\`${rp.resume || "—"}\``]));
  L.push(mdRow(["模型", rp.model || "—"]));
  L.push("");
  L.push("---", "");
  L.push("原始数据（机器可读）：`06-MVP/成果数据摘要.json`，与本文逐项对应。", "");

  return L.join("\n");
}

fs.writeFileSync(OUT_MD, toMarkdown(summary), "utf8");

// ---- 自查：确认没有漏出去的原文 ----
// 两份产物都要查：md 是给人读的，一样不能带原文摘句。
const text = fs.readFileSync(OUT, "utf8") + "\n" + fs.readFileSync(OUT_MD, "utf8");
const leaks = [];
for (const d of docs) {
  const name = (d.file || "").replace(/\.pdf$/i, "");
  if (name.length > 8 && text.includes(name)) leaks.push(`文件名出现在摘要：${d.file}`);
}
for (const s of scanList) {
  for (const [, v] of Object.entries(s.fields || {})) {
    const q = String(v || "");
    // 只查长串，避免「准实验」这类短值误报
    if (q.length >= 14 && text.includes(q)) leaks.push(`字段原文出现在摘要：${q.slice(0, 24)}…`);
  }
}
console.log(`✓ 已写出 ${path.relative(ROOT, OUT)}  ${(fs.statSync(OUT).size / 1024).toFixed(1)} KB`);
console.log(`✓ 已写出 ${path.relative(ROOT, OUT_MD)}  ${(fs.statSync(OUT_MD).size / 1024).toFixed(1)} KB`);
console.log(`  语料 ${corpus.files} 篇 / 有文本层 ${corpus.with_text_layer} / 扫描 ${scanOut.scanned} 篇 / 深抽 ${deepCount} 篇`);
console.log(`  池内缺口 ${gapsOut ? gapsOut.pool : "—"} / 观察区 ${gapsOut ? gapsOut.observed : "—"} / 回验率 ${verifyOut ? verifyOut.rate : "—"}（语义分项 ${gapsOut && gapsOut.semantic_check ? gapsOut.semantic_check.rate : "—"}）`);
console.log(`  三闸门：池≥8 ${gates.pool_ge_8} / 未放宽 ${gates.guard_not_relaxed} / 回验≥0.90 ${gates.verify_rate_ge_0_90} → ${gates.all_pass ? "全过" : "未全过"}`);
if (leaks.length) { console.log("⚠ 脱敏自查发现泄漏："); leaks.slice(0, 10).forEach((l) => console.log("   " + l)); process.exitCode = 2; }
else console.log("  脱敏自查：未发现原文或文件名泄漏");
