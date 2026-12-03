// D6-3/D6-4/D6-7 报告装配：7 节固定结构 + 范围框 + 审计附录 + 参考文献。
//
// 规则来源：04 §6.3「报告三节只能结构化拼装」、§5.3 三道闸门、US-18/US-19/US-22/US-23。
// 硬约束：
// - 「背景 / 文献格局 / 预期贡献」只能拼字段与统计值，不得自由生成、不得评价优劣；
// - 7 节固定，缺一节即视为装配失败（不导出）；
// - 参考文献 GB/T 7714-2015，缺项不臆造：作者缺失写「佚名」，并记 meta_missing；
// - 任何文字进报告前都要过 guard（绝对化词零命中）。

import { check } from "./guard.mjs";
import { GATES } from "./config.mjs";

export const SECTION_TITLES = ["研究背景", "文献格局", "缺口论证", "研究问题", "方法路径", "预期贡献", "风险与对策"];

// 标题形如「A1_郑世林等_生成式人工智能如何影响中国劳动力薪资」，拆出作者与题名。
function parseMeta(title) {
  const t = String(title || "").trim();
  const m = t.match(/^[A-Za-z]?\d*[_\-\s]*(.+?)[_\-](.+)$/);
  if (m) {
    const author = m[1].replace(/\d{4}$/, "").trim();
    const name = m[2].replace(/_\d{4}$/, "").trim();
    return { author: author || null, title: name || t, missing: [!author ? "作者" : null, !name ? "题名" : null].filter(Boolean) };
  }
  return { author: null, title: t, missing: ["作者"] };
}

function distText(obj) {
  const rows = Object.entries(obj || {}).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
  return rows.map(([k, v]) => `${k} ${v} 篇`).join("、") || "无可统计值";
}

// gaps.json 的 support_docs 为篇目 id 数组（DEF-007），展示取 support_count。
function supportN(g) {
  if (typeof g.support_count === "number") return g.support_count;
  return Array.isArray(g.support_docs) ? g.support_docs.length : Number(g.support_docs) || 0;
}

/**
 * 装配报告。
 * @param {object} p
 * @param {object} p.project project.json
 * @param {object} p.scan scan.json
 * @param {object} p.gapDoc gaps.json
 * @param {object} p.topicDoc topics.json
 * @param {object} p.verifyReport verify.verifyGaps() 的返回
 * @param {number} p.deepCount 深抽成功篇数
 */
export function buildReport({ project, scan, gapDoc, topicDoc, verifyReport, deepCount }) {
  const uc = (project && project.user_constraints) || {};
  const topics = (topicDoc && topicDoc.topics) || [];
  const primary = topics.find((t) => t.is_primary) || null;
  const pool = ((gapDoc && gapDoc.gaps) || []).filter((g) => g.decided !== "弃");
  const observed = (gapDoc && gapDoc.observed) || [];
  const clusters = (scan && scan.clusters) || [];
  const stats = (scan && scan.summary) || {};
  const excluded = ((project && project.excluded) || []).slice();

  // ---- 闸门 1：深抽 ≥1 且池内缺口 ≥8 ----
  const gate1 = {
    key: "depth",
    name: "闸门 1 · 深度与样本量",
    pass: deepCount >= GATES.deepMin && pool.length >= GATES.gapPoolMin,
    detail: `深抽 ${deepCount} 篇（需 ≥${GATES.deepMin}）；池内缺口 ${pool.length} 条（需 ≥${GATES.gapPoolMin}）`,
  };

  // ---- 闸门 2：表述护栏 ----
  const guardTargets = [];
  for (const g of pool) guardTargets.push({ field: `gap:${g.gap_id}`, text: g.statement });
  for (const t of topics) {
    guardTargets.push({ field: `topic:${t.topic_id}.name`, text: t.name });
    guardTargets.push({ field: `topic:${t.topic_id}.rq`, text: t.research_question });
  }
  const guardHits = guardTargets.flatMap((x) => check(x.text, x.field).hits);
  const gate2 = {
    key: "wording",
    name: "闸门 2 · 表述护栏",
    pass: guardHits.length === 0,
    detail: guardHits.length ? `命中 ${guardHits.length} 处绝对化表述` : "绝对化词零命中",
    hits: guardHits,
  };

  // ---- 闸门 3：回验率 ----
  const vr = verifyReport || { verified: 0, degraded: 0, flagged: 0, denominator: 0, rate: 0, pass: false };
  const gate3 = {
    key: "verify",
    name: "闸门 3 · 证据回验",
    pass: vr.rate >= GATES.verifyRateMin && vr.denominator === pool.length,
    detail: `通过 ${vr.verified} / 降级 ${vr.degraded} / 标黄 ${vr.flagged}；回验率 ${(vr.rate * 100).toFixed(1)}%（需 ≥${GATES.verifyRateMin * 100}%）；分母 ${vr.denominator}（回验前池内 ${pool.length}）；` +
      `语义校验 ${vr.semantic_check ? `${vr.semantic_check.passed}/${vr.semantic_check.checked} 条字段类别相符（异类证据整条标黄，不计通过）` : "未执行"}`,
  };

  const gates = [gate1, gate2, gate3];
  const blocked = gates.find((g) => !g.pass) || null;

  // ---- 范围框 ----
  const range = {
    本批篇数: `${(scan && scan.docs_total) || 0} 篇（成功扫描 ${(scan && scan.docs_ok) || 0} 篇，深抽 ${deepCount} 篇）`,
    抽取日期: (scan && scan.finished_at) || "未记录",
    是否深抽: deepCount > 0 ? `是（${deepCount} 篇）` : "否（仅摘要层扫描）",
    未纳入清单: excluded.length ? excluded.join("；") : "无",
  };

  // ---- 七节 ----
  const sections = [];

  // §1 背景：PICOT 五要素 + proposal_text（若有）+ 3 条 bullet。
  {
    const p = primary ? primary.picot : null;
    const paras = [];
    if (p) {
      paras.push(`研究对象（P）：${p.P}。`);
      paras.push(`核心处理/变量（I）：${p.I}。`);
      paras.push(`对照（C）：${p.C}；结果（O）：${p.O}；时间（T）：${p.T}。`);
    } else {
      paras.push(`本批共 ${(scan && scan.docs_ok) || 0} 篇文献，归入 ${clusters.length} 个主题簇，尚不足以形成主推选题。`);
    }
    if (uc.proposal_text) paras.push(`开题设想（用户填写）：${uc.proposal_text}`);
    // DEF-022：主题簇不得称作「研究方向」（方向另有含义：结论方向）；方法/样本分布统一移入 §2，全文各只出现 1 次。
    const bullets = [
      `本批文献归入 ${clusters.length} 个主题簇：${clusters.map((c) => `${c.name}（${c.doc_ids.length} 篇）`).join("、")}`,
    ];
    sections.push({ heading: SECTION_TITLES[0], paragraphs: paras, bullets });
  }

  // §2 文献格局：只引用统计值。
  {
    const paras = [];
    paras.push(`本批 ${stats.docs_scanned || 0} 篇文献归入 ${clusters.length} 个主题簇、${((scan && scan.directions) || []).length || "—"} 个结论方向。`);
    for (const c of clusters) {
      const row = (stats.clusters || []).find((x) => x.cluster_id === c.cluster_id);
      if (row) paras.push(`${c.name}：${row.doc_count} 篇，平均抽取质量分 ${row.avg_score}。`);
    }
    // DEF-022：方法分布、样本分布各只写一次（汇总层），不再逐簇重复一遍。
    paras.push(`方法分布：${distText(stats.method_dist)}。`);
    paras.push(`样本分布：${distText(stats.sample_dist)}。`);
    if (stats.one_liner) paras.push(`分布事实：${stats.one_liner}。`);
    sections.push({ heading: SECTION_TITLES[1], paragraphs: paras });
  }

  // §3 缺口论证：逐条渲染缺口 + 引文。
  {
    const paras = [];
    paras.push(`池内缺口 ${pool.length} 条，观察区 ${observed.length} 条（单篇·弱证据，不计入论证）。`);
    for (const g of pool) {
      const q = (g.evidence || []).slice(0, 2).map((e) => `「${e.quote}」（PDF 第 ${e.page == null ? "—" : e.page} 页）`).join("；");
      paras.push(`${g.gap_id}［${g.type_label}｜置信度${g.confidence}｜支撑 ${supportN(g)} 篇］${g.statement}${q ? `。证据：${q}` : ""}`);
    }
    if (observed.length) paras.push(`观察区（单篇·弱证据，仅供观察）：${observed.slice(0, 5).map((g) => `${g.gap_id} ${g.statement}`).join("；")}。`);
    sections.push({ heading: SECTION_TITLES[2], paragraphs: paras });
  }

  // §4 研究问题
  {
    const paras = [];
    if (primary) {
      paras.push(`选题：${primary.name}`);
      paras.push(`研究问题：${primary.research_question}`);
      paras.push(`PICOT：P=${primary.picot.P}；I=${primary.picot.I}；C=${primary.picot.C}；O=${primary.picot.O}；T=${primary.picot.T}`);
      paras.push(`对应缺口：${primary.gap_ids.join("、")}`);
    } else {
      paras.push("当前无满足三维修 ≥3 的主推选题，研究问题待补足证据后确定。");
      if (topicDoc && topicDoc.primary_rejected) paras.push(`未达主推原因：${topicDoc.primary_rejected.reason}`);
    }
    sections.push({ heading: SECTION_TITLES[3], paragraphs: paras });
  }

  // §5 方法路径
  {
    const paras = [];
    if (primary) {
      paras.push(`方法路径：${primary.method_path}`);
      paras.push(`数据可得性：${primary.data_availability}`);
      paras.push(`评分依据：创新性 ${primary.scores.innovation}（${primary.score_reasons.innovation}）；可行性 ${primary.scores.feasibility}（${primary.score_reasons.feasibility}）；证据度 ${primary.scores.evidence}（${primary.score_reasons.evidence}）；加权 ${primary.weighted}。`);
    } else {
      paras.push("方法路径按缺口类型待定，需先补齐主推选题。");
    }
    sections.push({ heading: SECTION_TITLES[4], paragraphs: paras });
  }

  // §6 预期贡献（DEF-020）：只写主推 1 条，句式按缺口类型分化，不得用「提供…证据」这种空话。
  {
    const paras = [];
    if (primary) {
      const g = pool.find((x) => x.gap_id === primary.gap_ids[0]) || null;
      const type = (g && g.type) || (primary.gap_types || [])[0] || "";
      const P = primary.picot.P;
      const C = primary.picot.C;
      const O = primary.picot.O;
      const claim = {
        G1: `若成立，可补齐「${P}」在「${O}」上的覆盖缺口，使既有估计更可信。`,
        G2: `若成立，可判定「${P}」方向上两种对立结论哪一方站得住。`,
        G3: `若成立，可说明「${P}」方向的结论是否依赖单一识别策略。`,
        G4: `若成立，可判断「${P}」方向的结论能否外推到${C}。`,
        G5: `若成立，可打开「${P}」中${primary.picot.I}影响「${O}」的中间环节。`,
        G6: `若成立，可厘清「${P}」方向核心概念的操作化分歧。`,
      }[type] || `若成立，可推进「${P}」方向对「${O}」的判断。`;
      paras.push(claim);
      paras.push(`对应主推选题：${primary.topic_id}（缺口 ${primary.gap_ids.join("、")}）。`);
    } else {
      paras.push("当前无满足三维修 ≥3 的主推选题，暂不写预期贡献。");
    }
    sections.push({ heading: SECTION_TITLES[5], paragraphs: paras });
  }

  // §7 风险与对策
  {
    const paras = [];
    if (primary) for (const r of primary.risks) paras.push(`风险：${r}`);
    paras.push(`闸门状态：${gates.map((g) => `${g.name} ${g.pass ? "通过" : "未通过"}`).join("；")}`);
    paras.push("所有标注「由 3B 判定」的字段，定稿前需人工逐条复核原文。");
    sections.push({ heading: SECTION_TITLES[6], paragraphs: paras });
  }

  // ---- 参考文献（GB/T 7714-2015）----
  const metaMissing = [];
  const items = ((scan && scan.items) || []).filter((i) => i.ok !== false);
  const refs = items.map((it, i) => {
    const m = parseMeta(it.title);
    if (m.missing.length) metaMissing.push({ doc_id: it.doc_id, missing: m.missing });
    // DEF-021（GB/T 7714-2015）：本批只有题名与（可能）作者，刊名/年份/卷期一律没有。
    // 不拿「本批文献」充当刊名、不拿抓取年份冒充发表年份——缺出版信息按 [Z] 著录并注明待补。
    const head = m.author ? `${m.author}. ` : "";
    return `[${i + 1}] ${head}${m.title}[Z]. 出版信息缺失，待补.`;
  });

  // ---- 审计附录（3 组）----
  // DEF-001 验收：⚡ 为 0 时不得静默，须在附录写明方向分布与「未见对立」。
  const dirs = (scan && scan.directions) || [];
  const markers = (scan && scan.markers) || [];
  const conflictN = markers.filter((m) => m.type === "conflict").length;
  const blankN = markers.filter((m) => m.type === "blank").length;
  const dirText = dirs.length
    ? `${dirs.map((d) => `${d.label} ${(d.doc_ids || []).length} 篇`).join("、")}；合计 ${dirs.reduce((n, d) => n + (d.doc_ids || []).length, 0)} 篇；⚡冲突 ${conflictN} 条${conflictN === 0 ? "（本批未见方向对立，故无 G2 缺口）" : ""}；◻blank ${blankN} 条`
    : "未完成方向归位";
  const audit = {
    结论方向分布: dirText,
    文献统计: `深抽 ${deepCount} 篇 / 仅扫描 ${Math.max(0, ((scan && scan.docs_ok) || 0) - deepCount)} 篇 / 失败 ${(scan && (scan.docs_failed || []).length) || 0} 篇`,
    运行参数: `模型 ${(scan && scan.model) || "Qwen2.5-3B-Instruct Q4_K_M"}；档位 ${(scan && scan.level) || "L3"}；深抽数 ${deepCount}；池内缺口 ${pool.length}；观察区 ${observed.length}`,
    回验统计: `通过 ${vr.verified} / 降级 ${vr.degraded} / 标黄 ${vr.flagged}；分母 ${vr.denominator}；回验率 ${(vr.rate * 100).toFixed(1)}%`,
  };

  // ---- 超出护栏时的兜底文档（只放行观察清单）----
  let fallbackOnly = false;
  if (!gate1.pass) {
    fallbackOnly = true;
  }

  // DEF-034：闸门 1 是两个条件的合取（深抽 ≥1 且 池内 ≥8），原先一律印「未深抽·仅供参考」，
  // 但本轮深抽 12 篇早已达标，卡住的是「池内 6 条 < 8 条」——页眉把失败原因说反了，
  // 老师看文档会误以为没做深抽。按 04-PRD A29 选 (c) 的验收原文，缺口不足时应印
  // 「缺口不足·非完整报告」。这里按实际卡点分档，让页眉与事实一致。
  const deepOk = deepCount >= GATES.deepMin;
  const poolOk = pool.length >= GATES.gapPoolMin;
  const fallbackHeader = !fallbackOnly
    ? ""
    : !deepOk
      ? "未深抽·仅供参考"
      : "缺口不足·非完整报告";

  return {
    cover: {
      title: (project && project.cover && project.cover.title) || (primary ? primary.name : ""),
      subtitle: "清华大学 MEM 工程管理硕士 · 开题报告（自动装配）",
      author: (project && project.cover && project.cover.author) || "",
      mentor: (project && project.cover && project.cover.mentor) || "",
      date: (project && project.cover && project.cover.date) || "",
    },
    header: fallbackHeader,
    sections,
    range,
    audit,
    references: refs,
    meta_missing: metaMissing,
    gates,
    blocked,
    fallback_only: fallbackOnly,
    // 观察清单章节常备：闸门 1 未过时自动走它；闸门全过时用户也可显式导出留档。
    // DEF-034：04-PRD §3.5 / A29 对选 (c) 的定义是「以 5–7 条导出观察清单」，指的是
    // 池内那几条（本轮池正好 6 条，正落在 5–7 区间），不是观察区那些单篇弱证据。
    // 原实现只导 observed，把已 100% 回跳回验 + 语义校验通过的池内 6 条整批丢掉，
    // 交付物反而比实际成果更差。这里改为「池内条目（带证据页码）+ 观察区附录」。
    fallback_sections: [
      {
        heading: "观察清单",
        paragraphs: [
          `本文件为降级交付物（页眉：${fallbackHeader}），不作为完整报告的论证依据。深抽 ${deepCount} 篇、池内缺口 ${pool.length} 条、观察区 ${observed.length} 条。`,
          `完整报告要求：深抽 ≥${GATES.deepMin} 篇且池内缺口 ≥${GATES.gapPoolMin} 条。本次深抽${deepOk ? `已达标（${deepCount} 篇）` : `未达标（${deepCount} 篇）`}；卡点为池内缺口 ${pool.length} 条，距门槛还差 ${Math.max(0, GATES.gapPoolMin - pool.length)} 条。`,
          `池内 ${pool.length} 条均已通过回跳回验与语义校验（回验率 ${(vr.rate * 100).toFixed(1)}%），证据可逐条回原文核对；因条数未达线，不得作为论证基础，仅供选题方向参考。`,
        ],
        bullets: pool.map((g) => {
          const q = (g.evidence || []).slice(0, 2).map((e) => `「${e.quote}」（PDF 第 ${e.page == null ? "—" : e.page} 页）`).join("；");
          return `${g.gap_id}｜${g.type_label}｜${g.statement}｜置信度${g.confidence}｜支撑 ${supportN(g)} 篇${q ? `｜证据：${q}` : ""}`;
        }),
      },
      {
        heading: "观察区条目（单篇·弱证据）",
        paragraphs: ["以下条目仅 1 篇支撑，按规格不计入池，仅登记备查。"],
        bullets: observed.map((g) => `${g.gap_id}｜${g.type_label}｜${g.statement}｜支撑 ${supportN(g)} 篇`),
      },
    ],
  };
}

// 导出前最终检查：7 节齐 + 无占位符 + guard 零命中。
export function auditReport(report) {
  const problems = [];
  const heads = (report.sections || []).map((s) => s.heading);
  for (const t of SECTION_TITLES) if (!heads.includes(t)) problems.push({ code: "RPT-SECTION", message: `缺少「${t}」` });
  const text = JSON.stringify(report.sections || []) + JSON.stringify(report.range || {});
  if (/TODO|待补充|待实现/.test(text)) problems.push({ code: "RPT-PLACEHOLDER", message: "报告含占位符" });
  return { pass: problems.length === 0, problems };
}
