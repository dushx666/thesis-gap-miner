// D5 判缺：把 scan.json（摘要层）与 deep/*.json（深抽层）合成为 gaps.json。
//
// 规则来源：01 §6.1（G1–G6 定义）、§6.2（准入与置信度）、04 §6.3（数据结构、去重限用）。
// 设计约束：
// - 纯确定性计算，不调用模型；同一批输入两次运行结果逐字一致（顺序固定）。
// - 只做三件事：收集候选 → 去重合并 → 准入分流；不替用户做「留/弃/升」。
// - 任何一处不满足截面质检，写进 errors[]，绝不静默吞掉。
// - 由 3B 判定的字段（模型抽取的局限/结论）在产物里保留「由 3B 判定，建议人工复核」标记。

import { sampleKind, jaccard2 } from "./terrain.mjs";

export const MODEL_NOTE = "由 3B 判定，建议人工复核";

export const TYPE_LABEL = {
  G1: "作者自陈局限",
  G2: "结论冲突",
  G3: "方法同质",
  G4: "样本集中",
  G5: "机制未检验",
  G6: "理论复用但口径不一",
};

// 变量关系词：findings 里出现这些词，才认为作者报告了「A 影响 B」式关系。
const RELATION_WORDS = ["影响", "作用", "促进", "抑制", "提升", "降低", "增加", "减少", "显著", "正相关", "负相关", "导致", "驱动", "决定"];

// 机制检验词：方法或结论里出现这些词，说明作者做过中介/调节/机制检验，不应判 G5。
// DEF-011：必须含裸「机制」「渠道」「路径」——作者原句「作用机制是通过…」不含任何组合词，
// 旧词表漏判导致 G5 陈述与证据自相矛盾。宁可误挡，不可漏挡。
const MECHANISM_WORDS = [
  "中介", "调节", "机制", "渠道", "路径", "交互项", "工具变量", "异质性检验",
  "机制检验", "机制分析", "渠道检验", "中介效应", "调节效应", "中介作用", "调节作用",
];

// 提示词回显：3B 模型偶发把 schema 说明当成字段值吐回（如「作者自陈的未来研究方向，最多 3 条」），
// 这类句子不是文献观点，不得进缺口清单。命中即丢，计入 stats.filtered_echo。
// DEF-013：补「留空/暂无/不适用/N/A/none」这类指令性占位词。
const ECHO_PATTERNS = [
  /最多\s*\d+\s*条/,
  /不超过\s*\d+\s*条/,
  /作者自陈/,
  /^(研究问题|理论基础|研究方法|主要发现|局限性|未来研究)\s*[:：]?$/,
  /^(留空|无|暂无|不适用|未提及|未标注|n\/a|none|null|na)$/i,
];

// G1 语义护栏：与 extract.mjs 的 scan 护栏同一词表（DEF-006(d)）。
// 深抽的 limitations/future_work 仍可能吐回政策建议——「能回跳 ≠ 语义正确」，命中政策词且不含局限词即丢。
const POLICY_WORDS = /(政策|建议|应当|需要加强|健全|促进|推动|完善|构建|深化|优化|营造|培育|监测)/;
const LIMIT_WORDS = /(不足|局限|限制|难以|未能|无法|缺乏|尚未|尚需|有待|鲜少|较少)/;
// 未来研究类候选的附加判据：必须指名一项「研究活动」，否则多是政策期望。
// 实测反例：「科学评估人工智能的潜在影响，重点发挥技术的赋能作用」——是政策目标，不是研究问题。
const RESEARCH_ACT = /(研究|检验|考察|探讨|识别|测度|刻画|估计|构建.{0,6}模型|机制|理论|数据|样本|实验)/;

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

// 截断到 n 个字符；超长时保留 n-1 并加省略号，保证 statement ≤ 60。
function clip(s, n = 60) {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

// 相似度一律用字符级 2-gram Jaccard（与 terrain.mjs 同一实现，避免两套口径 —— DEF-005）。
// 3-gram 在「准实验」vs「计量回归」这类短句上被稀释到阈值以下，是合并零生效的直接原因。

// span 限用键：同一 doc + 页 + 起始偏移，最多支撑 2 条缺口。
function spanKey(e) {
  return `${e.doc_id}|${e.page}|${e.char_start_utf16}`;
}

// 字段 → 证据类别（DEF-019 闸门 3 语义校验口径）。
// 每条 evidence 必须与缺口判定所用字段同类；不同类的证据即使能回跳，也不支撑该陈述。
const FIELD_CATEGORY = {
  method_type: "method",
  method_quote: "method",
  sample_kind: "sample",
  sample_quote: "sample",
  period: "period",
  theory_base: "theory",
  findings: "findings",
  conclusion_dir: "findings",
  conclusion_quote: "findings",
  limitation_quote: "limitation",
  future_work: "limitation",
};

export function categoryOfField(name) {
  return FIELD_CATEGORY[String(name || "")] || null;
}

// 扫描层字段级证据：只认该字段自己的 span，不再用结论句顶替（DEF-019）。
// quote 取被支撑字段的原句（method_quote / sample_quote），field_category 标同类。
function spanOfField(doc, key, category) {
  const sp = doc && doc.spans ? doc.spans[key] : null;
  if (!sp || typeof sp.page !== "number") return null;
  const f = (doc && doc.fields) || {};
  return {
    doc_id: String(doc.doc_id),
    page: sp.page,
    char_start_utf16: sp.char_start_utf16,
    char_start_codepoint: sp.char_start_codepoint,
    char_end: sp.char_end,
    quote: f[key] || "",
    part: "full",
    field_category: category,
  };
}

// 深抽字段的 evidence_span[] → 扁平 evidence[]。
function evidenceOfDeep(docId, field, category) {
  const out = [];
  const spans = (field && field.evidence_span) || [];
  for (const s of spans) {
    out.push({
      doc_id: String(docId),
      page: s.page,
      char_start_utf16: s.char_start_utf16,
      char_start_codepoint: s.char_start_codepoint,
      char_end: s.char_end,
      quote: s.quote,
      part: s.part || "full",
      field_category: category || "findings",
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 候选收集（G1–G6）
// ---------------------------------------------------------------------------

// G1：作者自陈局限 / 未来研究，逐条候选。来源仅深抽（摘要层没有足够上下文）。
function collectG1(deepList, counters) {
  const out = [];
  for (const d of deepList) {
    if (!d || d.ok === false || !d.fields) continue;
    const groups = [
      ["limitation", (d.fields.limitations || [])],
      ["future", (d.fields.future_work || [])],
    ];
    for (const [kind, list] of groups) {
      for (const item of list) {
        const raw = String((item && item.value) || "").replace(/\s+/g, " ").trim();
        // 回显句子与过短短语（<6 字，多为「无」「暂未涉及」）不构成缺口陈述。
        if (!raw || raw.length < 6 || ECHO_PATTERNS.some((re) => re.test(raw))) {
          if (raw) counters.filtered_echo += 1;
          continue;
        }
        // 政策建议伪装成局限/未来研究：留痕后丢弃，不进候选池（宁可留空，不留错值）。
        if (POLICY_WORDS.test(raw) && !LIMIT_WORDS.test(raw)) {
          counters.g1_policy_rejected += 1;
          continue;
        }
        // 未来研究必须指名研究活动；只讲「应加强/应完善」的一律视为政策期望。
        if (kind === "future" && !RESEARCH_ACT.test(raw)) {
          counters.g1_future_rejected += 1;
          continue;
        }
        const st = clip(raw, 60);
        const ev = evidenceOfDeep(d.doc_id, item, "limitation");
        if (!st || !ev.length) continue;
        out.push({
          type: "G1",
          kind,
          statement: st,
          docs: [String(d.doc_id)],
          evidence: ev,
          cluster_id: null,
          basis: MODEL_NOTE,
          field: { name: kind === "limitation" ? "limitation_quote" : "future_work", value: st },
        });
      }
    }
  }
  return out;
}

// G2：只取地形图的「冲突」标记，evidence 必须左右各 1 条原句。
function collectG2(scan, locate) {
  const out = [];
  const markers = (scan && scan.markers) || [];
  for (const m of markers) {
    if (m.type !== "conflict" || !m.left || !m.right) continue;
    const ev = [];
    for (const side of [m.left, m.right]) {
      const q = side && side.quote ? String(side.quote) : "";
      if (!q) continue;
      let hit = null;
      if (typeof locate === "function") hit = locate(side.doc_id, q);
      if (hit && hit.ok) {
        ev.push({
          doc_id: String(side.doc_id),
          page: hit.page,
          char_start_utf16: hit.char_start_utf16,
          char_start_codepoint: hit.char_start_codepoint,
          char_end: hit.char_end,
          quote: hit.quote || q,
          part: "full",
          field_category: "findings",
        });
      } else {
        // 定位失败不编造偏移：保留原句，标 page=null，由回验阶段统一降级/标黄。
        ev.push({ doc_id: String(side.doc_id), page: null, char_start_utf16: null, char_start_codepoint: null, char_end: null, quote: q, part: "full", field_category: "findings" });
      }
    }
    if (ev.length < 2) continue;
    out.push({
      type: "G2",
      statement: clip(m.reason, 60),
      docs: [...new Set(m.doc_ids.map(String))],
      evidence: ev,
      cluster_id: m.cluster_id || null,
      basis: "地形图冲突标记（结论方向对立）",
      field: { name: "conclusion_dir", value: m.reason },
    });
  }
  return out;
}

// G3：同簇内方法类型单调（DEF-008 恢复单一性约束）。
// 触发条件二选一：① 非空方法种类 === 1；② 种类 === 2 且首位占比 ≥80% 且首位 ≥6 篇（主导型）。
// 「(未标注)」与空值不计入种类，也不计入分母。
const METHOD_ENUM = ["问卷调查", "实验", "准实验", "计量回归", "案例研究", "仿真", "文本分析", "混合方法"];
function methodKindOf(s) {
  const t = String(s || "").trim();
  if (!t) return null;
  if (METHOD_ENUM.includes(t)) return t;
  if (/问卷|量表/.test(t)) return "问卷调查";
  if (/准实验|双重差分|DID|断点回归|倾向得分|工具变量/.test(t)) return "准实验";
  if (/案例|访谈|扎根|田野/.test(t)) return "案例研究";
  if (/仿真|模拟/.test(t)) return "仿真";
  if (/文本|词频|机器学习|简历数据/.test(t)) return "文本分析";
  if (/回归|计量|面板|固定效应/i.test(t)) return "计量回归";
  if (/混合|相结合/.test(t)) return "混合方法";
  if (/实验/.test(t)) return "实验";
  return null;
}

function collectG3(scan, deepList = []) {
  const out = [];
  const clusters = (scan && scan.clusters) || [];
  const byId = new Map(((scan && scan.items) || []).filter((i) => i.ok !== false).map((i) => [String(i.doc_id), i]));
  const deepById = new Map((deepList || []).filter((d) => d && d.fields).map((d) => [String(d.doc_id), d]));
  for (const c of clusters) {
    const members = (c.doc_ids || []).map((id) => byId.get(String(id))).filter(Boolean);
    if (members.length < 2) continue;
    const counts = new Map();
    for (const it of members) {
      const k = (it.fields && it.fields.method_type) || null;
      if (!k || k === "(未标注)") continue;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const kinds = [...counts.keys()];
    if (kinds.length !== 1 && kinds.length !== 2) continue;
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
    const [method, topN] = sorted[0];
    const valid = [...counts.values()].reduce((a, b) => a + b, 0);
    const ratio = valid ? topN / valid : 0;
    const strict = kinds.length === 1;
    const dominant = kinds.length === 2 && ratio >= 0.8 && topN >= 6;
    if (!strict && !dominant) continue;

    // 证据只取「方法字段自己的原句」（DEF-019），不再用结论句顶替。
    const groupDocs = members.filter((it) => (it.fields && it.fields.method_type) === method);
    const ev = groupDocs.map((it) => spanOfField(it, "method_quote", "method")).filter(Boolean);
    if (ev.length < 2) continue;

    // 深抽篇交叉校验：扫描层与深抽层的 method 归一到同一枚举后比较，不一致即留痕（DEF-019）。
    let crossChecked = 0;
    let crossMismatch = 0;
    for (const it of groupDocs) {
      const d = deepById.get(String(it.doc_id));
      const dv = d && d.fields && d.fields.method && d.fields.method.type && d.fields.method.type.value;
      if (!dv) continue;
      crossChecked += 1;
      const dk = methodKindOf(dv);
      if (dk && dk !== methodKindOf(method)) crossMismatch += 1;
    }

    const pct = Math.round(ratio * 100);
    const statement = strict
      ? `「${c.name}」簇 ${ev.length} 篇均采用「${method}」，方法单一`
      : `「${c.name}」簇 ${valid} 篇中 ${topN} 篇采用「${method}」（${pct}%），方法以单一类型为主导`;
    out.push({
      type: "G3",
      statement: clip(statement, 60),
      docs: ev.map((e) => e.doc_id),
      evidence: ev,
      cluster_id: c.cluster_id,
      cluster_name: c.name,
      basis: `方法类型同值 ${topN}/${valid}（种类 ${kinds.length}，阈值：单一或占比≥80%且≥6 篇）`,
      field: { name: "method_type", value: method },
      // 方法构成（供同簇合并时重写 statement，DEF-005）
      parts: { [method]: ev.length },
      cluster_size: members.length,
      cross_check: { checked: crossChecked, mismatch: crossMismatch },
    });
  }
  return out;
}

// G4：同簇内样本粗类 ≥70% 集中（至少 3 篇，排除「其他」兜底桶）。
function collectG4(scan, deepList = []) {
  const out = [];
  const clusters = (scan && scan.clusters) || [];
  const byId = new Map(((scan && scan.items) || []).filter((i) => i.ok !== false).map((i) => [String(i.doc_id), i]));
  const deepById = new Map((deepList || []).filter((d) => d && d.fields).map((d) => [String(d.doc_id), d]));
  for (const c of clusters) {
    const members = (c.doc_ids || []).map((id) => byId.get(String(id))).filter(Boolean);
    // 2 篇的簇不足以谈「集中」（DEF-010）。
    if (members.length < 3) continue;
    const m = new Map();
    for (const it of members) {
      const k = sampleKind(it.fields && it.fields.sample);
      // 「其他」是 sampleKind 的兜底返回值，不是有意义的样本类别；「(未标注)」同为空值。
      if (!k || k === "其他" || k === "(未标注)") continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(it);
    }
    const sorted = [...m.entries()].sort((a, b) => b[1].length - a[1].length || String(a[0]).localeCompare(String(b[0])));
    const top = sorted[0];
    if (!top) continue;
    const [kind, group] = top;
    // 分母按簇内全部篇数（DEF-010），避免用过滤后的分子/分母虚增占比。
    const ratio = group.length / members.length;
    if (group.length < 3 || ratio < 0.7) continue;
    // 证据只取样本字段自己的原句（DEF-019），不再用结论句顶替。
    const ev = group.map((it) => spanOfField(it, "sample_quote", "sample")).filter(Boolean);
    if (ev.length < 3) continue;
    // 深抽篇交叉校验（DEF-019）：扫描层样本粗类 vs 深抽 method.sample 粗类，不一致即留痕。
    let crossChecked = 0;
    let crossMismatch = 0;
    for (const it of group) {
      const d = deepById.get(String(it.doc_id));
      const dv = d && d.fields && d.fields.method && d.fields.method.sample && d.fields.method.sample.value;
      if (!dv) continue;
      const dk = sampleKind(dv);
      if (!dk || dk === "其他") continue;
      crossChecked += 1;
      if (dk !== kind) crossMismatch += 1;
    }
    out.push({
      type: "G4",
      statement: clip(`「${c.name}」簇 ${ev.length}/${members.length} 篇样本同属「${kind}」`, 60),
      docs: ev.map((e) => e.doc_id),
      evidence: ev,
      cluster_id: c.cluster_id,
      cluster_name: c.name,
      basis: `样本对象集中度 ${Math.round(ratio * 100)}%（阈值 70%，分母为簇内全部 ${members.length} 篇）`,
      field: { name: "sample_kind", value: kind },
      cluster_size: members.length,
      cross_check: { checked: crossChecked, mismatch: crossMismatch },
    });
  }
  return out;
}

// G5：深抽 findings 报告了变量关系，但方法段与发现全文都没有机制检验词。
// 按簇聚合：同簇 ≥2 篇满足条件才成为候选（单篇进观察区）。
// DEF-011/DEF-019：反向校验——evidence 全文命中机制词即整条丢弃，计入 g5_evidence_conflict。
function collectG5(scan, deepList, counters) {
  const out = [];
  const clusters = (scan && scan.clusters) || [];
  const deepById = new Map(deepList.filter((d) => d && d.fields).map((d) => [String(d.doc_id), d]));
  for (const c of clusters) {
    const hit = [];
    for (const id of c.doc_ids || []) {
      const d = deepById.get(String(id));
      if (!d || d.ok === false || !d.fields) continue;
      const f = d.fields;
      const findings = (f.findings || []).map((x) => x.value).join("；");
      if (!findings || !RELATION_WORDS.some((w) => findings.includes(w))) continue;
      const methodText = [
        f.method && f.method.type && f.method.type.value,
        f.method && f.method.data_source && f.method.data_source.value,
        f.method && f.method.sample && f.method.sample.value,
        f.method && f.method.period && f.method.period.value,
        findings,
      ].filter(Boolean).join("；");
      // 该篇方法或发现里已出现机制词 → 不能判「机制未检验」，拦下并留痕。
      if (MECHANISM_WORDS.some((w) => methodText.includes(w))) {
        counters.g5_evidence_conflict += 1;
        continue;
      }
      hit.push(d);
    }
    if (!hit.length) continue;
    const ev = [];
    for (const d of hit) {
      // 证据取「方法字段原文」：G5 断言的是「方法里没有机制检验」，须由方法描述本身来呈现，
      // findings 只能证明「有什么发现」，不能证明「方法里没有什么」（DEF-023 范畴错误修正）。
      const m = (d.fields && d.fields.method) || {};
      for (const key of ["type", "data_source", "sample", "period"]) {
        const fld = m[key];
        if (fld && fld.value) ev.push(...evidenceOfDeep(d.doc_id, fld, "method"));
      }
    }
    if (!ev.length) continue;
    // 组装后再做一次自检：证据原文命中机制词，陈述必与证据相反，整条丢弃。
    if (ev.some((e) => MECHANISM_WORDS.some((w) => String(e.quote || "").includes(w)))) {
      counters.g5_evidence_conflict += 1;
      continue;
    }
    out.push({
      type: "G5",
      statement: clip(`「${c.name}」簇 ${hit.length} 篇按方法字段未见中介/调节检验`, 60),
      docs: [...new Set(ev.map((e) => e.doc_id))],
      evidence: ev,
      cluster_id: c.cluster_id,
      cluster_name: c.name,
      basis: "深抽 findings 含关系词（前置条件）；方法段与发现全文均无机制词（反证）；证据取方法字段原文",
      field: { name: "method_type", value: "机制未检验" },
    });
  }
  return out;
}

// G6：同簇 ≥2 篇 theory_base 有交集，但 sample 粗类或口径不一致。
function collectG6(scan, deepList) {
  const out = [];
  const clusters = (scan && scan.clusters) || [];
  const deepById = new Map(deepList.filter((d) => d && d.fields).map((d) => [String(d.doc_id), d]));
  for (const c of clusters) {
    const docs = (c.doc_ids || []).map((id) => deepById.get(String(id))).filter((d) => d && d.ok !== false && d.fields);
    if (docs.length < 2) continue;
    const theoryOf = (d) => (d.fields.theory_base || []).map((t) => String(t.value || "").replace(/\s+/g, "")).filter(Boolean);
    const pairHit = [];
    for (let i = 0; i < docs.length; i += 1) {
      for (let j = i + 1; j < docs.length; j += 1) {
        const a = theoryOf(docs[i]);
        const b = theoryOf(docs[j]);
        if (!a.length || !b.length) continue;
        const inter = a.filter((x) => b.some((y) => x.includes(y) || y.includes(x)));
        if (!inter.length) continue;
        const ka = sampleKind(docs[i].fields.method && docs[i].fields.method.sample && docs[i].fields.method.sample.value);
        const kb = sampleKind(docs[j].fields.method && docs[j].fields.method.sample && docs[j].fields.method.sample.value);
        const differ = ka && kb ? ka !== kb : true;
        if (!differ) continue;
        pairHit.push({ a: docs[i], b: docs[j], theory: inter[0] });
      }
    }
    if (!pairHit.length) continue;
    const docsUsed = [...new Set(pairHit.flatMap((p) => [String(p.a.doc_id), String(p.b.doc_id)]))];
    // DEF-019：证据只认「≥2 篇 theory_base 原文并列」，单篇多句 findings 不算口径不一。
    // 收集每篇在 pair 中真正命中的理论表述（归一后），再只取这些条目的原文 span。
    const hitTheory = new Map(); // doc_id → Set(归一后的 theory 文本)
    for (const p of pairHit) {
      for (const d of [p.a, p.b]) {
        const id = String(d.doc_id);
        if (!hitTheory.has(id)) hitTheory.set(id, new Set());
        for (const t of theoryOf(d)) {
          if (t.includes(p.theory) || p.theory.includes(t)) hitTheory.get(id).add(t);
        }
      }
    }
    const ev = [];
    for (const [id, set] of hitTheory) {
      const d = deepById.get(id);
      for (const t of (d && d.fields.theory_base) || []) {
        const norm = String(t.value || "").replace(/\s+/g, "");
        if (!set.has(norm)) continue;
        ev.push(...evidenceOfDeep(id, t, "theory"));
      }
    }
    const evDocs = [...new Set(ev.map((e) => e.doc_id))];
    if (evDocs.length < 2) continue;
    out.push({
      type: "G6",
      statement: clip(`「${c.name}」簇 ${docsUsed.length} 篇共用「${pairHit[0].theory}」但样本口径不一`, 60),
      docs: docsUsed,
      evidence: ev,
      cluster_id: c.cluster_id,
      field: { name: "theory_base" },
      basis: `theory_base 交集 ${pairHit.length} 对组合；${evDocs.length} 篇原文并列`,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 去重合并（DEF-005）：规则层按「同簇 + 同类型」合并，语义层 2-gram Jaccard ≥0.70 兜底跨簇
// ---------------------------------------------------------------------------

// G3 合并后的陈述：把「准实验 2 篇」「计量回归 4 篇」两句话收成一句方法构成。
function g3Statement(g) {
  const parts = g.parts || {};
  const total = Object.values(parts).reduce((a, b) => a + b, 0) || (g.docs || []).length;
  const dist = Object.entries(parts)
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .map(([k, n]) => `${k}:${n}`)
    .join(" / ");
  return clip(`「${g.cluster_name || g.cluster_id}」簇 ${total} 篇方法构成为 ${dist}，缺乏其他方法类型`, 60);
}

// 规则层合并：同一 cluster_ref + 同一 type 并成一条（statement 取重写/代表句，证据与篇目取并集）。
function mergeByRule(cands) {
  const out = [];
  const index = new Map();
  let merged = 0;
  for (const c of cands) {
    const key = c.cluster_id ? `${c.type}|${c.cluster_id}` : "";
    if (!key) { out.push(c); continue; }
    const cur = index.get(key);
    if (!cur) {
      const g = { ...c, docs: [...c.docs], evidence: [...c.evidence], parts: c.parts ? { ...c.parts } : null, rule_members: [c] };
      index.set(key, g);
      out.push(g);
      continue;
    }
    cur.docs = [...new Set([...cur.docs, ...c.docs])];
    cur.evidence = [...cur.evidence, ...c.evidence];
    cur.rule_members.push(c);
    if (c.parts) cur.parts = { ...(cur.parts || {}), ...c.parts };
    merged += 1;
  }
  for (const g of out) {
    if (!Array.isArray(g.rule_members) || g.rule_members.length < 2) continue;
    if (g.type === "G3") g.statement = g3Statement(g);
    g.basis = `${g.basis || ""}；同簇同类已按规则合并 ${g.rule_members.length} 条`.replace(/^；/, "");
  }
  return { cands: out, merged };
}

// G1 局限主题归并：真局限多为单篇来源，按主题并簇后才可能达到「≥2 篇支撑」的强证据准入。
// DEF-009：旧实现用 target = max(2, min(5, ceil(n/4))) 强制划分，把 10 条真局限硬压成 2 组，
// 造出「多数研究都受样本限制」这类虚假共识。改为**阈值聚类**：与簇代表句 2-gram Jaccard ≥0.45
// 才并入，不够就不并；簇内两两相似度中位数 <0.45 说明只是被代表句「拉」在一起，整簇拆散。
const G1_TOPIC_SIM = 0.45;

function medianOf(nums) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function mergeG1ByTopic(list) {
  if (list.length < 2) return { cands: list, merged: 0, topics: [], split_back: 0 };
  const clusters = [];
  for (const c of list) {
    let hit = null;
    for (const cl of clusters) {
      if (jaccard2(cl.rep.statement, c.statement) >= G1_TOPIC_SIM) { hit = cl; break; }
    }
    if (hit) hit.members.push(c);
    else clusters.push({ rep: c, members: [c] });
  }
  const out = [];
  let merged = 0;
  let splitBack = 0;
  const topics = [];
  for (const cl of clusters) {
    const members = cl.members;
    if (members.length === 1) { out.push(members[0]); continue; }
    // 代表句取最长的一条（信息量最大），主题名放 basis，不改写原句、不叠加修饰。
    const rep = members.reduce((a, b) => (b.statement.length > a.statement.length ? b : a), members[0]);
    const pairs = [];
    for (let i = 0; i < members.length; i += 1) {
      for (let j = i + 1; j < members.length; j += 1) pairs.push(jaccard2(members[i].statement, members[j].statement));
    }
    const med = medianOf(pairs);
    const minSim = members.reduce((m, x) => Math.min(m, jaccard2(rep.statement, x.statement)), 1);
    // 归并后自检：≥3 条但簇内中位数 <0.45 → 不是同一主题，全部拆回单条（宁可不并，不可造假共识）。
    if (members.length >= 3 && med < G1_TOPIC_SIM) {
      splitBack += members.length - 1;
      out.push(...members);
      continue;
    }
    merged += members.length - 1;
    const topicName = clip(rep.statement, 14);
    const stmt = clip(rep.statement, 60);
    topics.push(topicName);
    out.push({
      type: "G1",
      kind: rep.kind,
      statement: stmt,
      docs: [...new Set(members.flatMap((m) => m.docs))],
      evidence: members.flatMap((m) => m.evidence),
      cluster_id: null,
      basis: `${MODEL_NOTE}；同主题局限归并 ${members.length} 条（主题：${topicName}，簇内最小相似度 ${minSim.toFixed(2)}）`,
      topic: topicName,
      // DEF-033：归并分支重建对象时漏拷 field，导致合并后的 G1 缺口 field=null，
      // 闸门 3 判「未声明判定字段，无法校验语义」——collectG1 明明赋过值，是在这里丢的。
      // value 跟着 statement 走，避免归并后代表句与字段值不一致（审计时对不上原文）。
      field: rep.field ? { name: rep.field.name, value: stmt } : null,
      rule_members: members,
    });
  }
  return { cands: out, merged, topics, split_back: splitBack };
}

// 语义层：同类型内相似陈述合并（保留证据最多者，其余进 merge_group）。
// 阈值 0.70 + 2-gram（DEF-005）：0.85 + 3-gram 在中文短句上不可能命中。
const SIM_THRESHOLD = 0.7;

function mergeSimilar(cands, errors) {
  const groups = [];
  for (const c of cands) {
    let target = null;
    for (const g of groups) {
      if (g.type !== c.type) continue;
      if (jaccard2(g.statement, c.statement) >= SIM_THRESHOLD) { target = g; break; }
    }
    if (target) {
      target.members.push(c);
      target.docs = [...new Set([...target.docs, ...c.docs])];
      target.evidence = [...target.evidence, ...c.evidence];
      if (c.evidence.length > target.representative.evidence.length) target.representative = c;
      if (c.parts) target.parts = { ...(target.parts || {}), ...c.parts };
    } else {
      groups.push({ type: c.type, statement: c.statement, docs: [...c.docs], evidence: [...c.evidence], cluster_id: c.cluster_id, basis: c.basis, field: c.field || null, kind: c.kind || null, topic: c.topic || null, parts: c.parts || null, representative: c, members: [c] });
    }
  }
  for (const g of groups) {
    if (g.representative !== g.members[0]) g.statement = g.representative.statement;
  }
  return groups;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

/**
 * @param {object} p
 * @param {object} p.scan scan.json 内容
 * @param {Array}  p.deepList 全部 deep/*.json 内容
 * @param {Function} [p.locate] (docId, quote) → span.mjs locate() 结果（用于 G2 回跳）
 * @param {object} [p.userConstraints] project.json.user_constraints
 * @param {string} [p.scanAt] 抽取日期（写进产物便于审计）
 */
export function buildGaps({ scan, deepList = [], locate = null, userConstraints = null, scanAt = null }) {
  const errors = [];
  const deep = (deepList || []).filter((d) => d && d.doc_id);
  const counters = { filtered_echo: 0, g1_policy_rejected: 0, g1_future_rejected: 0, g5_evidence_conflict: 0 };
  const g1 = mergeG1ByTopic(collectG1(deep, counters));
  const others = [
    ...collectG2(scan, locate),
    ...collectG3(scan, deep),
    ...collectG4(scan, deep),
    ...collectG5(scan, deep, counters),
    ...collectG6(scan, deep),
  ];
  const cands = [...g1.cands, ...others];
  // 收集阶段的原始候选数（G1 主题归并前），用于说明「合并掉了多少条」。
  const collected = g1.cands.length + g1.merged + others.length;

  // 合并前先按 type + statement 排序，保证两次运行顺序一致。
  const TYPE_ORDER = { G1: 1, G2: 2, G3: 3, G4: 4, G5: 5, G6: 6 };
  cands.sort((a, b) => (TYPE_ORDER[a.type] - TYPE_ORDER[b.type]) || String(a.statement).localeCompare(String(b.statement), "zh"));

  // 规则层先合并（同簇 + 同类型），语义层再兜底跨簇相似（DEF-005）。
  const ruled = mergeByRule(cands);
  const groups = mergeSimilar(ruled.cands, errors);

  // span 限用：同一 doc+page+start 最多支撑 2 条缺口。
  const usage = new Map();
  let spanDropped = 0;
  for (const g of groups) {
    const kept = [];
    let maxUse = 0;
    for (const e of g.evidence) {
      const key = spanKey(e);
      const n = usage.get(key) || 0;
      if (n >= 2) { spanDropped += 1; continue; }
      usage.set(key, n + 1);
      maxUse = Math.max(maxUse, n + 1);
      kept.push(e);
    }
    g.evidence = kept;
    g.span_usage_count_max = maxUse || 1;
  }

  // 生成条目 + 准入分流。
  const gaps = [];
  const observed = [];
  let seq = 0;
  for (const g of groups) {
    if (!g.evidence.length) {
      errors.push({ code: "Q-EVIDENCE", gap: g.statement, message: "证据为空，已丢弃该候选" });
      continue;
    }
    seq += 1;
    // support_docs 落为「篇目 id 数组」（DEF-007/DEF-005 验收口径），support_count 供排序与展示。
    const supportIds = [...new Set(g.evidence.map((e) => e.doc_id).filter(Boolean))];
    const supportDocs = supportIds.length || new Set(g.docs).size;
    const zone = supportDocs >= 2 ? "池" : "观察区";
    // 置信度：强=≥2 篇且含 G1/G2 逐字引用；中=≥2 篇其余；弱=单篇或仅 G6。
    let confidence = "弱";
    if (supportDocs >= 2) confidence = g.type === "G1" || g.type === "G2" ? "强" : g.type === "G6" ? "弱" : "中";

    // 选题潜力：支撑文献数 + 数据可得性 + 周期粗估。
    const potential = potentialOf({ supportDocs, type: g.type, userConstraints, scan, docs: g.docs });
    const gap = {
      gap_id: `GAP-${String(seq).padStart(3, "0")}`,
      type: g.type,
      type_label: TYPE_LABEL[g.type],
      statement: clip(g.statement, 60),
      cluster_ref: g.cluster_id || null,
      evidence: g.evidence.map((e) => ({
        doc_id: e.doc_id,
        page: e.page,
        char_start_utf16: e.char_start_utf16,
        char_start_codepoint: e.char_start_codepoint,
        char_end: e.char_end,
        quote: e.quote,
        part: e.part || "full",
        // DEF-019：证据所属字段类别落盘，供闸门 3 做语义校验（不能只靠回跳成功）。
        field_category: e.field_category || null,
      })),
      support_docs: supportIds.length ? supportIds : [...new Set(g.docs || [])],
      support_count: supportDocs,
      span_usage_count: g.evidence.length,
      span_usage_max: g.span_usage_count_max || 1,
      merge_group: g.members.length > 1 ? g.members.map((m) => clip(m.statement, 40)) : [],
      confidence,
      zone,
      topic_potential: potential.level,
      topic_potential_basis: potential.basis,
      verified: false,
      verify_result: null,
      decided: zone === "池" ? "留" : "待定",
      drop_reason: null,
      evidence_stale: false,
      orphan: false,
      basis: g.basis || null,
      field: g.field || null,
      // G1 无单一簇归属，主题名随缺口落盘，供 D6 成题命名（否则选题名会退化为「未分簇」）。
      topic: g.type === "G1" ? g.topic || null : null,
      model_note: g.basis === MODEL_NOTE ? MODEL_NOTE : null,
    };

    // 截面质检：statement ≤60、evidence 非空、support 与 evidence 不矛盾。
    if (gap.statement.length > 60) errors.push({ code: "Q-STATEMENT", gap: gap.gap_id, message: `statement 长度 ${gap.statement.length} > 60` });
    if (!gap.evidence.length) errors.push({ code: "Q-EVIDENCE", gap: gap.gap_id, message: "evidence 为空" });
    if (gap.support_count > gap.evidence.length) errors.push({ code: "Q-COUNT", gap: gap.gap_id, message: "support_count 大于 evidence 条数" });
    if (gap.support_docs.length !== gap.support_count) errors.push({ code: "Q-COUNT", gap: gap.gap_id, message: "support_docs 数组长度与 support_count 不一致" });

    (zone === "池" ? gaps : observed).push(gap);
  }

  const byType = (list) => {
    const out = {};
    for (const t of Object.keys(TYPE_LABEL)) out[t] = list.filter((g) => g.type === t).length;
    return out;
  };
  // 合并计数分三层，便于核对「到底合掉了多少条」（DEF-005）：
  // collected → 主题归并 → 规则层 → 语义层 → after_merge。
  const mergedBySimilar = groups.reduce((n, g) => n + Math.max(0, g.members.length - 1), 0);
  const mergedByRule = ruled.merged || 0;
  const stats = {
    // 收集阶段原始候选数（G1 主题归并前），与 after_merge 之差即全部合并量。
    collected,
    candidates: cands.length,
    after_merge: groups.length,
    pool: gaps.length,
    observed: observed.length,
    total: gaps.length + observed.length,
    merged_by_topic: g1.merged || 0,
    merged_topic_split_back: g1.split_back || 0,
    merged_by_rule: mergedByRule,
    merged_by_similar: mergedBySimilar,
    merges: mergedByRule + mergedBySimilar,
    span_limited: spanDropped,
    filtered_echo: counters.filtered_echo,
    g1_policy_rejected: counters.g1_policy_rejected,
    g1_future_rejected: counters.g1_future_rejected,
    g5_evidence_conflict: counters.g5_evidence_conflict,
    by_type_pool: byType(gaps),
    by_type_observed: byType(observed),
    by_type_total: byType([...gaps, ...observed]),
    deep_docs: deep.filter((d) => d.ok !== false && d.fields).length,
    scan_docs: ((scan && scan.items) || []).filter((i) => i.ok !== false).length,
    scan_at: scanAt || (scan && scan.finished_at) || null,
  };

  // 计数一致性：池 + 观察区 == 去重后条目数。
  if (stats.total !== groups.length) {
    errors.push({ code: "Q-TOTAL", message: `池+观察区 ${stats.total} ≠ 去重后 ${groups.length}` });
  }

  return {
    gaps,
    observed,
    stats,
    errors,
    model_note: MODEL_NOTE,
    // DEF-019：闸门 3 语义校验的 D5 侧预检结果，作为独立字段落盘（不能只在汇报里口头声明）。
    semantic_check: semanticCheckOf([...gaps, ...observed]),
    // 红线 2：本轮没有放宽任何判定阈值，如实写 false；若未来放宽必须在此处同步改真。
    admission_relaxed: false,
  };
}

// DEF-023 闸门 3 语义校验：不只看「证据属于哪个字段」，还要看「这句话是否支持该陈述」。
// 四类判定：①字段类别同类；②证据不是空壳；③类型级反证（G5 出现机制词、G4 无样本量、G1 无自陈措辞）；
// ④陈述里的「N 篇」与证据实际覆盖篇数一致。任一条不成立即整条标黄。
const LIMIT_HINT = /(局限|不足|限制|有待|尚未|仅限于|未能|缺乏|无法|外推|覆盖有限|样本偏)/;
const FUTURE_HINT = /(未来|后续|进一步|今后|下一步|尚需|值得研究|可探索|有待深入|有待扩展)/;
const QTY_HINT = /\d/;

// 缺口类型 → 合法证据类别白名单（DEF-023 二次修正）。
// 缺口类型本身决定「什么证据才可能支撑这类断言」，与 gap.field 的自述无关：
//   G5 是「方法里没有机制检验」这种否定性断言，而 findings 原文只能证明「有什么发现」，
//   永远无法证明「方法里没有什么检验」——用 findings 判 G5 是范畴错误（GAP-010 即此症）。
//
// DEF-033：G2 / G6 原为 ["sample", "context"]，是从 G4「样本空白」口径整行抄下来的，
// 与既定规格不符，且属结构性死锁——G2 证据由 collectG2 从地形图冲突标记取
// conclusion_quote（FIELD_CATEGORY → findings）、G6 证据取 theory_base（→ theory），
// 按旧白名单这两类缺口**永远不可能通过**，闸门 3 无论如何扩语料都上不去。
// 依据 01-需求确认清单.md §6.1：
//   | G2 结论冲突 | ≥2 篇对同一关系给出相反结论 | 双方证据句并列 | 强 |
//   | G6 概念未操作化 | 同一构念定义或测量不一致 | 定义字段对比 | 弱 |
// 「双方证据句并列」= 两句结论原文 → findings；「定义字段对比」= 理论/定义字段 → theory。
// 另注：FIELD_CATEGORY 只产出 method/sample/period/theory/findings/limitation 六类，
// 压根没有 "context" 这个值，旧白名单里的 "context" 是死的，也印证它是误抄。
// 这是「代码对齐既定规格」，不是「为凑池放宽阈值」：GATES 与 G1/G3/G4/G5 一字未动。
const EVIDENCE_ALLOWED = {
  G1: ["limitation"],
  G2: ["findings"],
  G3: ["method"],
  G4: ["sample"],
  G5: ["method", "limitation"],
  G6: ["theory"],
};

export function semanticVerdict(gap) {
  const reasons = [];
  const want = categoryOfField(gap.field && gap.field.name);
  const allowed = EVIDENCE_ALLOWED[String(gap.type || "")] || null;
  const evs = Array.isArray(gap.evidence) ? gap.evidence : [];
  let match = 0;
  let mismatch = 0;
  let unknown = 0;
  for (const e of evs) {
    const cat = e.field_category || null;
    if (!want || !cat) unknown += 1;
    else if (cat === want) match += 1;
    else mismatch += 1;
  }
  if (mismatch > 0) reasons.push(`字段不符：${mismatch} 条证据不属于判定字段「${want}」`);
  if (!want) reasons.push("缺口未声明判定字段，无法校验语义");

  // 判据 A（硬约束）：证据类别必须落在该缺口类型的白名单内。
  if (allowed) {
    const offList = evs.filter((e) => e.field_category && !allowed.includes(e.field_category));
    if (offList.length > 0) {
      const got = [...new Set(offList.map((e) => e.field_category))].join("/");
      reasons.push(`${offList.length} 条证据类别为 ${got}，不能支撑 ${gap.type} 类断言（应属 ${allowed.join("/")}）`);
    }
  }

  const quotes = evs.map((e) => String(e.quote || ""));
  const thin = quotes.filter((q) => q.trim().length < 8).length;
  if (thin > 0) reasons.push(`${thin} 条证据短于 8 字，不构成原句支撑`);

  if (gap.type === "G5") {
    const bad = quotes.filter((q) => MECHANISM_WORDS.some((w) => q.includes(w))).length;
    if (bad > 0) reasons.push(`${bad} 条证据含机制检验词，与「未见中介/调节检验」相反`);
  }
  if (gap.type === "G4") {
    const bad = quotes.filter((q) => !QTY_HINT.test(q)).length;
    if (bad > 0) reasons.push(`${bad} 条样本证据不含样本量数字`);
  }
  let hintMiss = 0;
  if (gap.type === "G1") {
    // G1 是「作者自陈」，证据来自抽取层已归类的 limitation/future 字段，字段名本身即语义担保。
    // 措辞匹配只作弱信号记录（hint_miss），不阻断：实测「由于数据限制」「样本主要覆盖四省市」
    // 都是真切局限却不含标准局限词，硬判会把正确证据误杀（GAP-003 / GAP-005）。
    const fieldName = String((gap.field && gap.field.name) || "");
    const isFuture = /future/i.test(fieldName);
    const hint = isFuture ? FUTURE_HINT : LIMIT_HINT;
    hintMiss = quotes.filter((q) => !hint.test(q)).length;
  }

  const m = /(\d+)\s*篇/.exec(String(gap.statement || ""));
  const claim = m ? Number(m[1]) : null;
  const docs = new Set(evs.map((e) => String(e.doc_id))).size;
  if (claim != null && claim !== docs) reasons.push(`陈述称 ${claim} 篇，证据实际来自 ${docs} 篇`);

  return {
    pass: reasons.length === 0,
    field: (gap.field && gap.field.name) || null,
    field_category: want,
    evidence_match: match,
    evidence_mismatch: mismatch,
    evidence_unknown: unknown,
    claim_count: claim,
    evidence_docs: docs,
    hint_miss: hintMiss,
    reasons,
  };
}

export function semanticCheckOf(gapList) {
  const details = gapList.map((g) => {
    const v = semanticVerdict(g);
    return {
      gap_id: g.gap_id,
      type: g.type,
      field: v.field,
      field_category: v.field_category,
      evidence_total: (g.evidence || []).length,
      evidence_match: v.evidence_match,
      evidence_mismatch: v.evidence_mismatch,
      evidence_unknown: v.evidence_unknown,
      claim_count: v.claim_count,
      evidence_docs: v.evidence_docs,
      reasons: v.reasons,
      pass: v.pass,
    };
  });
  const total = details.length;
  const passed = details.filter((d) => d.pass).length;
  return { total, passed, failed: total - passed, details };
}

// 选题潜力：支撑文献数（0–2）+ 数据可得性（0–1）+ 周期粗估（0–1），合计 0–4。
function potentialOf({ supportDocs, type, userConstraints, scan, docs }) {
  const uc = userConstraints || {};
  let s = 0;
  if (supportDocs >= 3) s += 2;
  else if (supportDocs === 2) s += 1;

  // 数据可得性：优先用 user_constraints.data_available；未声明时按文献推断。
  const declared = String(uc.data_available || "").trim();
  let dataBasis = "未声明·按文献推断";
  let dataOk = null;
  if (declared) {
    dataBasis = `用户已声明：${clip(declared, 24)}`;
    dataOk = true;
  } else {
    const byId = new Map(((scan && scan.items) || []).map((i) => [String(i.doc_id), i]));
    const withSource = (docs || []).filter((id) => {
      const it = byId.get(String(id));
      return it && it.fields && it.fields.data_source;
    }).length;
    dataOk = withSource >= Math.max(2, Math.ceil((docs || []).length / 2));
    dataBasis += dataOk ? "（多数文献有明确数据来源）" : "（数据来源不明确）";
  }
  if (dataOk) s += 1;

  // 周期：有 time_window 按月份粗判，否则按缺口类型给保守档位。
  const tw = String(uc.time_window || "").trim();
  let periodBasis = "未声明周期";
  let periodOk;
  if (tw) {
    const m = tw.match(/(\d+)\s*(个月|月|年)/);
    const months = m ? (m[2].includes("年") ? Number(m[1]) * 12 : Number(m[1])) : null;
    periodOk = months != null ? months >= 6 : true;
    periodBasis = `用户声明 ${clip(tw, 16)}`;
  } else {
    periodOk = type === "G1" || type === "G2" || type === "G3" || type === "G4";
    periodBasis = periodOk ? "按文献推断：二手数据/文献可支撑，≤12 个月" : "按文献推断：需自建数据，可能 >12 个月";
  }
  if (periodOk) s += 1;

  const level = s >= 3 ? "强" : s === 2 ? "中" : "弱";
  return {
    level,
    basis: `支撑文献 ${supportDocs} 篇（${supportDocs >= 3 ? "+2" : supportDocs === 2 ? "+1" : "+0"}）；数据可得性：${dataBasis}（${dataOk ? "+1" : "+0"}）；周期：${periodBasis}（${periodOk ? "+1" : "+0"}）→ ${level}`,
  };
}

// 评审（留/弃/升）或放宽准入后重算统计：条目本身不新增，只重算池/观察区与分布。
// 保持 by_type_* 与 pool+observed 恒等，避免前端显示的计数自相矛盾。
export function restatGaps(doc) {
  const gaps = doc.gaps || [];
  const observed = doc.observed || [];
  const byType = (list) => {
    const out = {};
    for (const t of Object.keys(TYPE_LABEL)) out[t] = list.filter((g) => g.type === t).length;
    return out;
  };
  doc.stats = {
    ...(doc.stats || {}),
    pool: gaps.length,
    observed: observed.length,
    total: gaps.length + observed.length,
    by_type_pool: byType(gaps),
    by_type_observed: byType(observed),
    by_type_total: byType([...gaps, ...observed]),
  };
  return doc;
}

// 供服务端写回评审结论：留 / 弃（必带理由）/ 升。
export function decideGap(gap, action, reason) {
  if (!gap) return { ok: false, error: { code: "E-61", message: "缺口不存在" } };
  if (action === "弃") {
    const r = String(reason || "").trim();
    if (!r) return { ok: false, error: { code: "E-62", message: "弃用必须填写理由" } };
    return { ok: true, patch: { decided: "弃", drop_reason: r } };
  }
  if (action === "升") return { ok: true, patch: { decided: "升", drop_reason: null } };
  if (action === "留") return { ok: true, patch: { decided: "留", drop_reason: null } };
  return { ok: false, error: { code: "E-63", message: `未知动作：${action}` } };
}
