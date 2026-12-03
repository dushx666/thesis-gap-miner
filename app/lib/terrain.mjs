// 地形图层（D3-2 固定打分 / D3-4 三类标记 / D3-6 地形图统计）。
// 输入契约固定为 scan.json 的 items 元素：
//   { doc_id, title?, sha1?, ok, fields:{research_question, method_type, data_source,
//     sample, period, conclusion_dir, conclusion_quote, limitation_quote}, ... }
// 本文件不调用模型、不写盘，纯确定性计算：同一批输入两次运行结果必须逐字一致。

import { createHash } from "node:crypto";

// ---------------------------------------------------------------------------
// 固定打分（D3-2）
// ---------------------------------------------------------------------------

// 取值：limitation_quote 非空 +2；method_type 与 sample 均非空 +1；research_question 非空 +1。
// 上限 4 分。规则写死，不随模型输出漂移，保证「同批两次运行顺序一致」。
export function scoreOf(fields) {
  const f = fields || {};
  let s = 0;
  if (f.limitation_quote) s += 2;
  if (f.method_type && f.sample) s += 1;
  if (f.research_question) s += 1;
  return s;
}

// 同分排序键：取原文 sha1 前 4 位（无 sha1 时退化为 doc_id 的 sha1，仍稳定可复现）。
function tieKey(item) {
  const base = item && item.sha1 ? String(item.sha1) : `terrain-v1:${(item && item.doc_id) || ""}`;
  return createHash("sha1").update(base).digest("hex").slice(0, 4);
}

export function fieldsOf(item) {
  return (item && item.fields) || {};
}

// 排序：分数降序 → sha1 前 4 位升序 → doc_id 升序（最后一级只为彻底消歧）。
export function rankDocs(items) {
  return (Array.isArray(items) ? items.slice() : []).sort((a, b) => {
    const d = scoreOf(fieldsOf(b)) - scoreOf(fieldsOf(a));
    if (d) return d;
    const ka = tieKey(a);
    const kb = tieKey(b);
    if (ka !== kb) return ka < kb ? -1 : 1;
    return String(a.doc_id).localeCompare(String(b.doc_id));
  });
}

// ---------------------------------------------------------------------------
// 三类标记（D3-4）：每条 reason 都必须能由字段值机械推出，不允许评价性措辞。
// ---------------------------------------------------------------------------

// 固定对立轴。否定前缀那种（显著 / 不显著）单独标 negPrefix，避免「不显著」被算成「显著」。
const OPPOSITES = [
  { pos: "上升", neg: "下降" },
  { pos: "提高", neg: "降低" },
  { pos: "显著", neg: "不显著", negPrefix: true },
  { pos: "正向", neg: "负向" },
  { pos: "促进", neg: "抑制" },
  { pos: "增加", neg: "减少" },
  { pos: "扩大", neg: "缩小" },
  { pos: "增强", neg: "减弱" },
  { pos: "越高", neg: "越低" },
];

// 判一条结论落在哪些对立轴的哪一侧（同一轴只取先命中者）。
function sidesOf(text) {
  const s = String(text || "");
  const out = [];
  if (!s) return out;
  for (const ax of OPPOSITES) {
    const axis = `${ax.pos}/${ax.neg}`;
    if (ax.negPrefix) {
      if (s.includes(ax.neg)) out.push({ axis, side: -1, term: ax.neg });
      else if (s.includes(ax.pos)) out.push({ axis, side: 1, term: ax.pos });
      continue;
    }
    const i = s.indexOf(ax.pos);
    const j = s.indexOf(ax.neg);
    if (i >= 0 && (j < 0 || i < j)) out.push({ axis, side: 1, term: ax.pos });
    else if (j >= 0) out.push({ axis, side: -1, term: ax.neg });
  }
  return out;
}

// 样本粗类：只用于「◻空白」的维度统计，不改写 sample 原文。
const SAMPLE_KINDS = [
  [/硕士|博士|本科|大学生|研究生|学生|学员|MBA|MPA/, "学生"],
  [/农户|农民|农村|乡村|村民/, "农户/农村"],
  [/医院|医生|医师|护士|患者|病人|临床/, "医疗"],
  [/消费者|用户|顾客|客户|买家/, "消费者/用户"],
  [/员工|职工|雇员|人力资源|管理者|领导|公务员|教师/, "员工/管理者"],
  [/企业|公司|上市|厂商|中小企业|创业|工厂/, "企业"],
  [/城市|地区|省|市|县|区域|街道|社区/, "区域"],
];

export function sampleKind(sample) {
  const s = String(sample || "");
  if (!s) return null;
  for (const [re, name] of SAMPLE_KINDS) if (re.test(s)) return name;
  return "其他";
}

// 字 2-gram 集合（去空白与标点，汉字与字母数字保留）。
function bigrams(s) {
  const t = String(s || "").replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, "");
  const set = new Set();
  for (let i = 0; i + 1 < t.length; i += 1) set.add(t.slice(i, i + 2));
  return set;
}

// 2-gram Jaccard。
export function jaccard2(a, b) {
  const A = bigrams(a);
  const B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter += 1;
  return inter / (A.size + B.size - inter);
}

// 统计分布：按次数降序、同次数按名称升序（保证两次运行顺序一致）。
// DEF-004：空值不再被静默丢弃，统一进「(未标注)」桶，保证 Σ 桶计数 = 参与统计篇数。
// 不把空值塞进「其他」——「其他」是样本粗类的真实取值，混入空值会让两者都失真。
const MISSING = "(未标注)";

function distOf(items, pick) {
  const m = new Map();
  for (const it of items) {
    const raw = pick(it);
    const k = raw == null || raw === "" ? MISSING : String(raw);
    m.set(k, (m.get(k) || 0) + 1);
  }
  const rows = [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
  return { entries: rows, map: m };
}

/**
 * 三类标记。
 * @param {Array} docs scan.json 的 items
 * @param {Array} [clusters] 可选；给了就只在簇内判冲突，并给标记带上 cluster_id
 * @param {Array} [directions] 可选；给了就按「结论方向组」判冲突（PRD §5.4：同一方向组内出现相反结论）
 */
export function markersOf(docs, clusters, directions) {
  const items = (Array.isArray(docs) ? docs.slice() : []).sort((a, b) => String(a.doc_id).localeCompare(String(b.doc_id)));
  const clusterOf = new Map();
  for (const c of Array.isArray(clusters) ? clusters : []) {
    for (const id of c.doc_ids || []) clusterOf.set(String(id), c.cluster_id);
  }
  // DEF-001：方向归位后，冲突按方向组判；未归位（无 direction_label）的篇目不参与。
  const directionOf = new Map();
  for (const d of Array.isArray(directions) ? directions : []) {
    for (const id of d.doc_ids || []) directionOf.set(String(id), d.direction_id);
  }
  const groupOf = directionOf.size ? directionOf : clusterOf;
  const markers = [];

  // ---- ⚡ 冲突：同一对立轴上两侧各出一篇，且两侧都能拿出原句 ----
  const conflicts = [];
  for (let i = 0; i < items.length; i += 1) {
    const a = items[i];
    const fa = fieldsOf(a);
    if (!fa.conclusion_quote) continue;
    const sa = sidesOf(fa.conclusion_dir || fa.conclusion_quote);
    if (!sa.length) continue;
    for (let j = i + 1; j < items.length; j += 1) {
      const b = items[j];
      const fb = fieldsOf(b);
      if (!fb.conclusion_quote) continue;
      const ga = groupOf.get(String(a.doc_id));
      const gb = groupOf.get(String(b.doc_id));
      if (groupOf.size && (ga == null || ga !== gb)) continue;
      const sb = sidesOf(fb.conclusion_dir || fb.conclusion_quote);
      const hit = sa.find((x) => sb.some((y) => y.axis === x.axis && y.side === -x.side));
      if (!hit) continue;
      const other = sb.find((y) => y.axis === hit.axis && y.side === -hit.side);
      conflicts.push({
        marker_id: `m-c${conflicts.length + 1}`,
        type: "conflict",
        reason:
          `两篇结论在「${hit.axis}」上相反：` +
          `${a.doc_id} 写「${hit.term}」，${b.doc_id} 写「${other.term}」`,
        doc_ids: [String(a.doc_id), String(b.doc_id)],
        cluster_id: clusterOf.get(String(a.doc_id)) || null,
        direction_id: directionOf.get(String(a.doc_id)) || null,
        left: { doc_id: String(a.doc_id), quote: fa.conclusion_quote, term: hit.term },
        right: { doc_id: String(b.doc_id), quote: fb.conclusion_quote, term: other.term },
      });
      if (conflicts.length >= 12) break;
    }
    if (conflicts.length >= 12) break;
  }
  markers.push(...conflicts);

  // ---- ≡ 雷同：method_type 同值，且 sample 的 2-gram Jaccard ≥0.5 ----
  const similar = [];
  const byMethod = new Map();
  for (const it of items) {
    const mt = fieldsOf(it).method_type;
    if (!mt) continue;
    if (!byMethod.has(mt)) byMethod.set(mt, []);
    byMethod.get(mt).push(it);
  }
  for (const [mt, group] of [...byMethod.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
    if (group.length < 2) continue;
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const a = group[i];
        const b = group[j];
        const fa = fieldsOf(a);
        const fb = fieldsOf(b);
        if (!fa.sample || !fb.sample) continue;
        const jac = jaccard2(fa.sample, fb.sample);
        if (jac < 0.5) continue;
        similar.push({
          marker_id: `m-s${similar.length + 1}`,
          type: "similar",
          reason:
            `两篇方法同为「${mt}」，样本表述 2-gram 相似度 ${jac.toFixed(2)}（≥0.50）：` +
            `「${fa.sample}」≈「${fb.sample}」`,
          doc_ids: [String(a.doc_id), String(b.doc_id)],
          cluster_id: clusterOf.get(String(a.doc_id)) || null,
          value: { method_type: mt, jaccard: Number(jac.toFixed(2)) },
        });
        if (similar.length >= 8) break;
      }
      if (similar.length >= 8) break;
    }
    if (similar.length >= 8) break;
  }
  // 同一方法同值组（≥3 篇）即使样本不像，也给一条「同值统计」标记，避免漏掉方法单一。
  for (const [mt, group] of [...byMethod.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
    if (group.length < 3 || similar.length >= 10) continue;
    const ids = group.map((g) => String(g.doc_id));
    if (similar.some((m) => m.value && m.value.method_type === mt && m.doc_ids.every((id) => ids.includes(id)))) continue;
    similar.push({
      marker_id: `m-s${similar.length + 1}`,
      type: "similar",
      reason: `本批 ${group.length} 篇方法全为「${mt}」，同值 ${group.length}/${group.length}`,
      doc_ids: ids,
      cluster_id: clusterOf.get(ids[0]) || null,
      value: { method_type: mt, count: group.length },
    });
  }
  markers.push(...similar);

  // ---- ◻ 空白：逐簇判定（DEF-002）----
  // 旧版用全部篇目作分母，24 篇里方法 4 类并存 → entries.length≠1 → 永不触发。
  // 现改为：簇内篇数 ≥6、该维度 100% 同值才触发；空值不算同值（全空的簇不得产出「均采用空」）。
  const blanks = [];
  const dims = [
    {
      key: "method_type",
      label: "方法类型",
      pick: (it) => fieldsOf(it).method_type,
      reasonOf: (v, n, scope) => `${scope} ${n} 篇方法全为「${v}」，同值 ${n}/${n}（100%），未见其他方法类型`,
    },
    {
      key: "sample_kind",
      label: "样本对象",
      pick: (it) => sampleKind(fieldsOf(it).sample),
      reasonOf: (v, n, scope) => `${scope} ${n} 篇样本对象全为「${v}」类，同值 ${n}/${n}（100%），未见其他对象类型`,
    },
  ];
  const blankClusters = Array.isArray(clusters) && clusters.length
    ? clusters
    : [{ cluster_id: null, name: "全部文献", doc_ids: items.map((it) => String(it.doc_id)) }];
  const itemById = new Map(items.map((it) => [String(it.doc_id), it]));
  for (const c of blankClusters) {
    const members = (c.doc_ids || []).map((id) => itemById.get(String(id))).filter(Boolean);
    if (members.length < 6) continue;
    const scope = c.cluster_id ? `「${c.name}」簇` : "本批";
    for (const dim of dims) {
      const d = distOf(members, dim.pick);
      if (d.entries.length !== 1) continue;
      const [value, n] = d.entries[0];
      // 空值、样本粗类的「其他」都不构成「方法/对象单一」的事实。
      if (!value || value === MISSING || value === "其他") continue;
      if (n < 6 || n !== members.length) continue;
      blanks.push({
        marker_id: `m-b${blanks.length + 1}`,
        type: "blank",
        reason: dim.reasonOf(value, n, scope),
        doc_ids: members.filter((it) => dim.pick(it) === value).map((it) => String(it.doc_id)),
        cluster_id: c.cluster_id || null,
        value: { dimension: dim.key, value, count: n, denominator: members.length, cluster_id: c.cluster_id || null },
      });
    }
  }
  markers.push(...blanks);

  return markers;
}

// ---------------------------------------------------------------------------
// 地形图统计（summarize）
// ---------------------------------------------------------------------------

/**
 * @param {Array} docs scan.json 的 items
 * @param {Array} [clusters] [{cluster_id, name, doc_ids}]
 */
export function summarize(docs, clusters) {
  const items = Array.isArray(docs) ? docs : [];
  const okItems = items.filter((it) => it && it.ok !== false && fieldsOf(it));
  const failed = items.filter((it) => it && it.ok === false).map((it) => String(it.doc_id));

  const method = distOf(okItems, (it) => fieldsOf(it).method_type);
  const sample = distOf(okItems, (it) => sampleKind(fieldsOf(it).sample));
  const limitationCount = okItems.filter((it) => fieldsOf(it).limitation_quote).length;
  // DEF-006 验收口径 2：limitation_found + limitation_rejected = 扫描篇数。
  // rejected 是补集（模型留空 / 政策护栏拒 / 回跳失败），政策护栏拒另计一列便于核对（orphan 里也留了痕）。
  const limitationPolicy = okItems.filter((it) =>
    (Array.isArray(it.orphan_fields) ? it.orphan_fields : []).some((o) => String(o) === "limitation_quote:policy"),
  ).length;

  const ranked = rankDocs(okItems).map((it) => ({
    doc_id: String(it.doc_id),
    title: it.title || null,
    score: scoreOf(fieldsOf(it)),
    tie: tieKey(it),
  }));

  const cs = Array.isArray(clusters) && clusters.length ? clusters : [{ cluster_id: "c1", name: "全部文献", doc_ids: okItems.map((i) => String(i.doc_id)) }];
  const byId = new Map(okItems.map((it) => [String(it.doc_id), it]));
  const clusterRows = cs.map((c) => {
    const members = (c.doc_ids || []).map((id) => byId.get(String(id))).filter(Boolean);
    const m = distOf(members, (it) => fieldsOf(it).method_type);
    const s = distOf(members, (it) => sampleKind(fieldsOf(it).sample));
    const scores = members.map((it) => scoreOf(fieldsOf(it)));
    const avg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
    return {
      cluster_id: c.cluster_id,
      name: c.name,
      doc_count: members.length,
      method_dist: Object.fromEntries(m.entries),
      sample_dist: Object.fromEntries(s.entries),
      limitation_count: members.filter((it) => fieldsOf(it).limitation_quote).length,
      avg_score: Number(avg.toFixed(1)),
      doc_ids: members.map((it) => String(it.doc_id)),
    };
  });

  // 一句分布事实：只拼统计值，不评价（PRD §6.3「文献格局」允许的最大自由度）。
  // 取最大的「有值」桶——「(未标注)」是计数补集，不能拿来当方法格局说事。
  const top = method.entries.find((e) => e[0] !== MISSING) || method.entries[0];
  const oneLiner =
    top && okItems.length >= 2
      ? `本批 ${okItems.length} 篇中 ${top[1]} 篇使用「${top[0]}」`
      : `本批 ${okItems.length} 篇未形成可统计的方法分布`;

  return {
    docs_total: items.length,
    docs_scanned: okItems.length,
    docs_failed: failed,
    docs_with_limitation: limitationCount,
    limitation_found: limitationCount,
    limitation_rejected: items.length - limitationCount,
    limitation_policy_rejected: limitationPolicy,
    method_dist: Object.fromEntries(method.entries),
    sample_dist: Object.fromEntries(sample.entries),
    clusters: clusterRows,
    ranked,
    one_liner: oneLiner,
  };
}
