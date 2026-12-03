// D6-1/D6-2 成题：把 gaps.json 池内缺口收敛为 5 个可执行选题。
//
// 规则来源：01 §6.3（三维评分 0.4/0.35/0.25、主推准入）、04 §6.3（topics.json 结构、score_reasons）。
// 约束：
// - 只读池内缺口（zone=池 且 decided≠弃），观察区不得进选题；
// - 每条 score_reasons 必须引用具体值（篇数/类型/数据来源），不写空话；
// - 不足 5 条就如实给几条，并在 shortfall 写明差几条，禁止占位文字；
// - 主推准入：三维修均 ≥3 且 evidence 最高；不满足写 primary_rejected。

import { TOPICS } from "./config.mjs";

export const WEIGHTS = { innovation: 0.4, feasibility: 0.35, evidence: 0.25 };

const TYPE_SUFFIX = {
  G1: "的局限突破研究",
  G2: "的分歧再检验",
  G3: "的方法交叉检验",
  G4: "的样本拓展研究",
  G5: "的机制检验",
  G6: "的理论口径统一研究",
};

// 方法路径模板：按缺口类型给出可执行设计，不写「待补充」。
const METHOD_PATH = {
  G1: "针对作者自陈局限，换用更完整的数据窗口/更细的度量重做基准回归，并做稳健性对照",
  G2: "先复现两篇对立结论的基准设定，再在同一数据上做统一口径的再检验（同一样本、同一变量定义）",
  G3: "在当前主流方法之外补充一种识别策略（如 DID/IV/断点），用同一数据做多方法交叉验证",
  G4: "把样本扩展到当前未覆盖的对象类型（如非企业主体/非上市公司/个体层面），检验结论外部效度",
  G5: "在基准关系上补做中介/调节检验（Baron-Kenny 或 Bootstrap 中介），识别作用渠道",
  G6: "统一核心概念的操作化定义与样本口径，做跨样本可比性检验",
};

function clip(s, n) {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

function round2(x) {
  return Math.round(x * 100) / 100;
}

// gaps.json 的 support_docs 是篇目 id 数组（DEF-007），排序/评分一律读 support_count。
function supportCountOf(g) {
  if (typeof g.support_count === "number") return g.support_count;
  return Array.isArray(g.support_docs) ? g.support_docs.length : Number(g.support_docs) || 0;
}

// 同一簇的缺口合成一个选题（避免 5 条选题讲同一件事）。
// G1 不归属单一簇，按「局限主题」聚合与命名，否则会退化成多个「未分簇」同题。
function groupKeyOf(g) {
  if (g.cluster_ref) return g.cluster_ref;
  if (g.type === "G1" && g.topic) return `topic:${g.topic}`;
  return `solo:${g.gap_id}`;
}

function groupByCluster(gaps) {
  const m = new Map();
  for (const g of gaps) {
    const key = groupKeyOf(g);
    if (!m.has(key)) m.set(key, { cluster_ref: g.cluster_ref || null, gaps: [] });
    m.get(key).gaps.push(g);
  }
  const groups = [...m.entries()].map(([key, v]) => ({ key, ...v }));
  const weight = { 强: 3, 中: 2, 弱: 1 };
  for (const g of groups) {
    g.gaps.sort((a, b) => (weight[b.confidence] - weight[a.confidence]) || (supportCountOf(b) - supportCountOf(a)) || String(a.gap_id).localeCompare(String(b.gap_id)));
    g.top = g.gaps[0];
    g.score = weight[g.top.confidence] * 10 + supportCountOf(g.top) + (g.top.topic_potential === "强" ? 3 : g.top.topic_potential === "中" ? 2 : 1);
  }
  groups.sort((a, b) => b.score - a.score || String(a.key).localeCompare(String(b.key)));
  return groups;
}

// 三维评分：innovation / feasibility / evidence，各 1–5。
function scoreOf(group, clusterName, userConstraints) {
  const top = group.top;
  const types = [...new Set(group.gaps.map((g) => g.type))];
  const support = Math.max(...group.gaps.map((g) => supportCountOf(g)));
  const uc = userConstraints || {};

  // 创新性（DEF-015）：按缺口类型给互异基数，不再让 G1 与 G3/G4 落在同一档。
  // 冲突（G2）> 机制（G5）/口径（G6）> 自陈局限（G1）> 方法（G3）/样本（G4）。
  const INNOVATION_BASE = { G2: 5, G5: 4, G6: 4, G1: 3, G3: 3, G4: 2 };
  let innovation = Math.max(...types.map((t) => INNOVATION_BASE[t] || 2));
  // 只有「≥4 篇」才加一档；旧版 ≥3 就加，导致 5 条选题全部顶到 4/5 分（DEF-015 实测 [4,4,5,4,4]）。
  if (support >= 4) innovation = Math.min(5, innovation + 1);
  const innovationReason = `缺口类型 ${types.join("/")}（${group.gaps.map((g) => g.type_label).join("、")}）；支撑文献 ${support} 篇；` +
    (types.includes("G2") ? "存在结论对立，重检验价值最高" : types.includes("G5") ? "只报告关系未验机制，补机制即新增知识" : types.includes("G6") ? "概念操作化不一致，统一口径本身构成理论贡献" : "属方法/样本层面的边际改进");

  // 可行性：数据来源是否已声明 + 文献是否已有数据基础 + 周期。
  let feasibility = 2;
  const declared = String(uc.data_available || "").trim();
  if (declared) feasibility += 2;
  else feasibility += top.topic_potential === "强" ? 1 : 0;
  if (support >= 3) feasibility += 1;
  const tw = String(uc.time_window || "").trim();
  if (tw) feasibility += 1;
  feasibility = Math.min(5, Math.max(1, feasibility));
  const feasibilityReason = `${declared ? `用户已声明数据：${clip(declared, 20)}` : "未声明数据来源，按文献推断"}；支撑文献 ${support} 篇` +
    `${tw ? `；周期约束 ${clip(tw, 12)}` : "；周期未声明"}`;

  // 证据度（DEF-016）：置信度基数 + 篇数分档 + 是否有字段级 span，三项合成。
  // 旧版只按置信度查表（强=5/中=4/弱=2），四条缺口并列 5 分，无法排序也无从解释。
  const CONF_BASE = { 强: 3, 中: 2, 弱: 1 };
  let evidence = CONF_BASE[top.confidence] || 1;
  const docTier = support >= 5 ? 1.2 : support >= 3 ? 0.8 : support >= 2 ? 0.4 : 0;
  evidence += docTier;
  const fieldCats = new Set((top.evidence || []).map((e) => e.field_category).filter(Boolean));
  const hasFieldSpan = fieldCats.size > 0;
  if (hasFieldSpan) evidence += 0.5;
  evidence = Math.min(5, Math.max(1, Math.round(evidence)));
  const evidenceReason = `置信度「${top.confidence}」（基数 ${CONF_BASE[top.confidence] || 1}）+ 支撑 ${support} 篇（+${docTier}）` +
    `+ ${hasFieldSpan ? `字段级定位 ${[...fieldCats].join("/")}（+0.5）` : "无字段级定位（+0）"}；证据 ${top.evidence.length} 条`;

  const weighted = round2(WEIGHTS.innovation * innovation + WEIGHTS.feasibility * feasibility + WEIGHTS.evidence * evidence);
  return {
    scores: { innovation, feasibility, evidence },
    score_reasons: { innovation: innovationReason, feasibility: feasibilityReason, evidence: evidenceReason },
    weighted,
    clusterName,
  };
}

/**
 * @param {object} p
 * @param {object} p.gapDoc gaps.json 内容
 * @param {object} [p.scan] scan.json（取簇名）
 * @param {object} [p.userConstraints] project.json.user_constraints
 * @param {Array}  [p.deepList] deep/*.json（取实质处理变量，DEF-014）
 */

// 方法/样本类词不能当「干预变量」用（DEF-014 反例：I 被填成「计量回归」「其他」「劳动力 · 人工智能」）。
const METHOD_WORD_ONLY = /^(计量回归|准实验|双重差分|did|工具变量|iv|断点回归|rdd|面板|probit|logit|ols|其他|未分类|未标注|未识别|劳动力)$/i;

// DEF-014：I 只能来自深抽 findings / research_question 里的实质自变量（「X 对 Y 的影响」中的 X）。
// 取不到就如实写「（未识别，需人工确认）」，不得拿方法类型或簇名顶替。
function interventionOf(group, deepById) {
  const ids = [...new Set(group.gaps.flatMap((g) => (Array.isArray(g.support_docs) ? g.support_docs : []).map(String)))];
  const texts = [];
  for (const id of ids) {
    const d = deepById.get(id);
    const f = d && d.fields;
    if (!f) continue;
    if (f.research_question && f.research_question.value) texts.push(String(f.research_question.value));
    for (const x of f.findings || []) if (x && x.value) texts.push(String(x.value));
  }
  const PATS = [
    /([\u4e00-\u9fa5A-Za-z0-9·\-]{2,18})(?:对|与)([\u4e00-\u9fa5A-Za-z0-9·\-]{2,18})(?:的)?(?:影响|作用|效应|冲击|促进|抑制|提升|降低|驱动|改变)/,
    /([\u4e00-\u9fa5A-Za-z0-9·\-]{2,18})(?:如何|是否)(?:影响|作用于|改变|提升|抑制)/,
  ];
  for (const t of texts) {
    for (const re of PATS) {
      const m = t.match(re);
      if (!m) continue;
      const cand = String(m[1]).replace(/[，。；、：（）()「」“”"']/g, "").trim();
      if (cand.length < 2 || cand.length > 18) continue;
      if (METHOD_WORD_ONLY.test(cand)) continue;
      return cand;
    }
  }
  return "（未识别，需人工确认）";
}

// DEF-015：RQ 按缺口类型分化，避免 5 条用同一句式（旧版全部「…是否成立且稳健？…需要以…为对照重新检验。」）。
// 用 name0 起句而非整段 P，避免「…方向的既有研究对象（N 篇覆盖）方向…」这类叠字病句。
function researchQuestionOf({ type, name0, picot, support }) {
  const { I, C } = picot;
  switch (type) {
    case "G1":
      return `既有 ${support} 篇文献在「${name0}」方向自陈覆盖不足；补齐样本与时间窗后，关于${I}的估计是否发生实质变化？`;
    case "G2":
      return `「${name0}」方向两派结论相互对立；在同一数据与变量定义下复现，关于${I}的结论方向是否仍然相反？`;
    case "G3":
      // DEF-017：C 只写「不同识别方法」这类名词短语，句式改「作为参照」，不再出现「以…为对照为对照」。
      return `「${name0}」方向已有 ${support} 篇依赖同一类识别策略；需要以${C}作为参照重新检验，关于${I}的结论能否复现？`;
    case "G4":
      return `「${name0}」方向的证据集中在既有样本；把研究对象换成${C}后，关于${I}的结论是否仍具外部效度？`;
    case "G5":
      return `「${name0}」方向只报告了${I}的影响，未打开作用渠道；借助${C}做中介检验，能否识别出可解释的中间环节？`;
    case "G6":
      return `「${name0}」方向对核心概念的操作化不一致；统一${C}后，关于${I}的效应在跨样本间是否可比？`;
    default:
      return `「${name0}」方向的既有结论尚需在${C}下复核：关于${I}的判断是否稳健？`;
  }
}

export function buildTopics({ gapDoc, scan = null, userConstraints = null, deepList = [] }) {
  const all = [...((gapDoc && gapDoc.gaps) || [])];
  const pool = all.filter((g) => g.zone === "池" && g.decided !== "弃");

  const clusterNameOf = (id) => {
    const c = ((scan && scan.clusters) || []).find((x) => x.cluster_id === id);
    return c ? c.name : "未分簇";
  };
  // G1 用局限主题作方向名；其余用簇名。
  const dirNameOf = (group) => {
    const top = group.top || {};
    if (!group.cluster_ref && top.type === "G1" && top.topic) return top.topic;
    return clusterNameOf(group.cluster_ref);
  };

  const groups = groupByCluster(pool);
  const deepById = new Map((deepList || []).filter((d) => d && d.fields).map((d) => [String(d.doc_id), d]));
  const topics = [];
  for (const g of groups.slice(0, TOPICS.count)) {
    const name0 = dirNameOf(g);
    const types = [...new Set(g.gaps.map((x) => x.type))];
    const suffix = TYPE_SUFFIX[types[0]] || "的拓展研究";
    const name = clip(`「${name0}」${suffix}`, 30);
    const s = scoreOf(g, name0, userConstraints);
    const top = g.top;
    const support = Math.max(...g.gaps.map((x) => supportCountOf(x)));

    const picot = {
      P: `${name0}方向的既有研究对象（${support} 篇覆盖）`,
      // DEF-014：I 取深抽的实质处理变量，取不到如实标注，不用方法类型/簇名顶替。
      I: interventionOf(g, deepById),
      // DEF-017：C 一律为名词短语，不含「对照」二字（旧值「不同识别方法之间的对照」+ 模板「以…为对照」叠成病句）。
      C: types.includes("G3") ? "不同识别方法" : types.includes("G4") ? "未被覆盖的样本对象" : types.includes("G5") ? "中介与调节渠道" : types.includes("G6") ? "核心概念的操作化定义" : "既有研究未覆盖的样本与时期",
      O: types.includes("G5") ? "作用机制与渠道" : types.includes("G4") ? "结论的外部效度" : "结论的稳健性",
      T: "沿用既有文献的样本期，必要时向前后各延 2 年",
    };

    // DEF-015：RQ 按类型分化，以组内排序最靠前（置信度最高）的缺口类型决定问法。
    const researchQuestion = researchQuestionOf({ type: top.type, name0, picot, support });

    const risks = [
      `${types[0]} 类缺口的证据强度为「${top.confidence}」，需先人工复核原句`,
      String(userConstraints && userConstraints.data_available ? "数据已声明，但仍需确认年份覆盖与变量口径" : "数据来源未声明，存在拿不到数据的风险"),
      "3B 抽取的字段可能有误，方法路径需与导师确认后再定稿",
    ];

    topics.push({
      topic_id: `TOP-${String(topics.length + 1).padStart(3, "0")}`,
      name,
      gap_ids: g.gaps.map((x) => x.gap_id),
      gap_types: types,
      research_question: researchQuestion,
      picot,
      method_path: METHOD_PATH[types[0]] || METHOD_PATH.G1,
      data_availability: userConstraints && userConstraints.data_available
        ? `用户已声明：${clip(userConstraints.data_available, 40)}`
        : `未声明；按文献推断：${support} 篇同类研究使用二手微观数据，获取路径可复用`,
      scores: s.scores,
      score_reasons: s.score_reasons,
      weighted: s.weighted,
      risks,
      constraint_basis: userConstraints && (userConstraints.data_available || userConstraints.time_window) ? "声明" : "推断",
      is_primary: false,
      support_docs: support,
      cluster_ref: g.cluster_ref,
    });
  }

  // 主推准入：三维修均 ≥3 且 evidence 最高（同分看 weighted，再同看 innovation）。
  const MIN = TOPICS.primaryMinScore;
  const qualified = topics.filter((t) => t.scores.innovation >= MIN && t.scores.feasibility >= MIN && t.scores.evidence >= MIN);
  let primary = null;
  let primaryTiebreak = null;
  if (qualified.length) {
    qualified.sort((a, b) => (b.scores.evidence - a.scores.evidence) || (b.weighted - a.weighted) || (b.scores.innovation - a.scores.innovation) || String(a.topic_id).localeCompare(String(b.topic_id)));
    primary = qualified[0];
    primary.is_primary = true;
    // DEF-016：证据度并列时必须留痕，说明凭什么选出这一条，不能四个 5 分并列却只报一个。
    const tied = qualified.filter((t) => t.scores.evidence === primary.scores.evidence);
    if (tied.length > 1) {
      primaryTiebreak = {
        evidence_tied: tied.map((t) => t.topic_id),
        rule: "证据度并列 → 比较加权总分 → 比较创新性 → 取 topic_id 较小者",
        chosen: primary.topic_id,
        detail: tied.map((t) => ({ topic_id: t.topic_id, evidence: t.scores.evidence, weighted: t.weighted, innovation: t.scores.innovation })),
      };
    }
  }

  // 主推不达标时，写清楚差在哪一维、差几分。
  let primaryRejected = null;
  if (!primary) {
    const dimName = { innovation: "创新性", feasibility: "可行性", evidence: "证据度" };
    const ranked = topics.slice().sort((a, b) =>
      (b.scores.innovation + b.scores.feasibility + b.scores.evidence) - (a.scores.innovation + a.scores.feasibility + a.scores.evidence) ||
      b.weighted - a.weighted || String(a.topic_id).localeCompare(String(b.topic_id)));
    const t = ranked[0] || null;
    primaryRejected = {
      reason: topics.length
        ? `没有选题同时满足三维修 ≥3：${topics.map((x) => `${x.topic_id} 创新${x.scores.innovation}/可行${x.scores.feasibility}/证据${x.scores.evidence}`).join("；")}`
        : "池内无可用缺口，无法生成选题",
      shortfall: t
        ? Object.fromEntries(
          Object.entries({
            innovation: Math.max(0, TOPICS.primaryMinScore - t.scores.innovation),
            feasibility: Math.max(0, TOPICS.primaryMinScore - t.scores.feasibility),
            evidence: Math.max(0, TOPICS.primaryMinScore - t.scores.evidence),
          })
            .filter(([, v]) => v > 0)
            .map(([k, v]) => [dimName[k], v]),
        )
        : {},
      closest_topic: t ? t.topic_id : null,
    };
  }

  const shortfall = {
    need: TOPICS.count,
    got: topics.length,
    missing: Math.max(0, TOPICS.count - topics.length),
    reason: topics.length < 5
      ? `池内可用缺口仅覆盖 ${groups.length} 个方向，不足 ${TOPICS.count} 个选题；差 ${TOPICS.count - topics.length} 条。可追加文献或放宽准入后重算。`
      : null,
  };

  return {
    topics,
    primary_rejected: primaryRejected,
    primary_tiebreak: primaryTiebreak,
    shortfall,
    stats: {
      pool_gaps: pool.length,
      groups: groups.length,
      topics: topics.length,
      weighted_formula: "0.4×创新性 + 0.35×可行性 + 0.25×证据度",
      primary: primary ? primary.topic_id : null,
      primary_tiebreak: primaryTiebreak,
      innovation_values: [...new Set(topics.map((t) => t.scores.innovation))],
      evidence_values: [...new Set(topics.map((t) => t.scores.evidence))],
    },
  };
}
