// 抽取层：第一段轻量扫描（scanOne）、第二段七字段深抽（deepOne）、S2b 归位（clusterDocs）。
// 约束：一律走 llm.generate（唯一模型出口），必须传 JSON Schema 让 GBNF 约束解码；
// 任何无 span 支撑的字段值一律降级为 null（PRD §6.2 / 01 §5.2 硬规则），禁止补全。

import * as llm from "./llm.mjs";
import { locate } from "./span.mjs";

// 模型与档位标识，写进产物，便于审计（与 config.MODEL 一致）。
export const MODEL_LABEL = "Qwen2.5-3B-Instruct Q4_K_M";
export const LEVEL = "L3";

// 输入截断上限：扫描三段合计 ≈2100 字（≈1300 tokens，3B 上下文 4096 留足 prompt 余量）。
// DEF-006：旧版「摘要 1200 + 结论段首 1500」两头都不着边际——结论段首截不到局限句，
// 摘要又挤占预算。改为「摘要 600 + 结论前段 800 + 局限段 700」，局限段必须从尾部取。
const SCAN_ABS_CHARS = 600;
const SCAN_CONC_HEAD_CHARS = 800;
const SCAN_LIM_CHARS = 700;
// 深抽四区段合计 ≈2700 字，同样按上下文余量收敛。
const DEEP_ABS_CHARS = 700;
const DEEP_INTRO_CHARS = 450;
const DEEP_METHOD_CHARS = 850;
const DEEP_CONC_CHARS = 700;
// 局限段预算：≈450 tokens，五段合计约 3400 字（≈2300 tokens），4096 上下文仍留足输出余量。
const DEEP_LIM_CHARS = 700;
// 候选局限句条数与单句上限：5 句 × ≈90 字 ≈450 字，换取「选择而非生成」的可靠性。
const DEEP_CAND_MAX = 5;
const DEEP_CAND_CHARS = 160;

// 方法类型的受控词表：模型自由发挥时按关键词归一到这 9 类。
const METHOD_TYPES = ["问卷调查", "实验", "准实验", "计量回归", "案例研究", "仿真", "文本分析", "混合方法"];

// DEF-006(d) 语义护栏词表：3B 极易把「推动高质量就业」这类政策目标当成局限句，
// 而它确实能在原文里逐字命中、回跳成功——能回跳 ≠ 语义正确。
// 判定：命中政策/建议词 且 不含任何局限词 → 非局限，置 null 并记 orphan 留痕。
const POLICY_WORDS = /(政策|建议|应当|需要加强|健全|促进|推动|完善|构建|深化|优化|营造|培育|监测)/;
const LIMIT_WORDS = /(不足|局限|限制|难以|未能|无法|缺乏|尚未|尚需|有待|鲜少|较少)/;

// 深抽侧的局限判据（比扫描侧的词表更严，因为深抽结果会直接进报告与 G1）。
// 真局限句必须同时满足：①句中有「本研究自身」的指代；②句中有表示受限的谓语。
// 政策建议句缺①（主语是政府/行业），研究结论句缺②（谓语是「表明/发现/提高」），
// 文献评述句两者都缺——实测 11 条模型输出里只有 2 条同时满足，60% 以上是政策句。
const SELF_REF = /(本文|本研究|本项研究|笔者|此次研究|该研究)/;
const LIMIT_PRED =
  /(不足|局限|受限|受限于|限制|难以|未能|无法|不能|缺乏|尚未|尚需|有待|仅限于|只包含|只选取|只采用|只覆盖|主要覆盖|较少|不够|偏差|内生性|遗漏|外推|样本量小|样本较小)/;
// 反向表述：作者在说「本研究规避/突破了某个限制」，不是局限，须排除。
const LIMIT_RELAXED = /(放宽|突破|克服|摆脱|弥补|不受.{0,8}限制)/;
// 成绩型谓语：出现且句中没有「不足/局限」这类明示词时，判为研究结论或贡献陈述，不是局限。
// 例：「本文从微观层面揭示了机器人应用的工资溢价」——前半句说的是别人测度的局限，整句是自夸。
const ACHIEVE = /(揭示|证明|证实|发现|表明|显示|提出|构建|测算|测度|改进|创新|贡献|拓展了|丰富了)/;
const EXPLICIT_LIM = /(不足|局限|受限)/;

const SYSTEM =
  "你是严谨的学术文献信息抽取器。规则：1) 只允许摘录原文明确写出的信息；2) 原文没有明确写出时留空，绝不推测、补全或改写；" +
  "3) 所有引文 q 必须逐字照抄原文中的连续片段，不得改写、不得拼接、不得省略标点，长度 20–120 字；" +
  "4) 只输出 JSON，不要解释。";

// 截断到 n 字（不补省略号，避免污染引文匹配）。
function clip(s, n) {
  const t = String(s || "").trim();
  return t.length > n ? t.slice(0, n) : t;
}

// 取一段文本的后 n 字（引言末段用）。
function tail(s, n) {
  const t = String(s || "").trim();
  return t.length > n ? t.slice(t.length - n) : t;
}

// 指令回显/占位词（DEF-013）：模型会把 prompt 里的「没有就留空」当成值吐回来。
// 这些字面值不是文献信息，一律收敛为 null——扫描层所有字段共用，不只 G1。
const PLACEHOLDERS = new Set(["", "null", "none", "n/a", "na", "无", "暂无", "未提及", "未标注", "留空", "不适用", "无数据", "未说明"]);

// 规范化字段值：去首尾、合并空白；占位词与空串视为 null。
function val(x, max = 200) {
  if (x == null) return null;
  const t = String(x).replace(/\s+/g, " ").trim();
  if (PLACEHOLDERS.has(t.toLowerCase())) return null;
  return t.slice(0, max);
}

// 方法类型归一：先看受控词表原值，再按关键词匹配；都不中则保留原文（截 20 字）。
export function normMethod(x) {
  const t = val(x, 40);
  if (!t) return null;
  if (METHOD_TYPES.includes(t)) return t;
  const rules = [
    [/问卷|量表|调研问卷/, "问卷调查"],
    [/准实验|双重差分|DID|断点回归|倾向得分|工具变量/, "准实验"],
    [/实验(?!室)/, "实验"],
    [/案例|访谈|扎根|田野/, "案例研究"],
    [/仿真|模拟|蒙特卡洛/, "仿真"],
    [/文本|自然语言|词频|LDA|机器学习|简历数据/, "文本分析"],
    [/回归|计量|面板|固定效应|logit|probit/i, "计量回归"],
    [/混合|多种方法|相结合/, "混合方法"],
  ];
  for (const [re, name] of rules) if (re.test(t)) return name;
  return t;
}

// 取 quote 的定位结果；失败返回 null（上层据此置 null 并记 orphan）。
function tryLocate(docText, quote) {
  const r = locate(docText, quote);
  return r && r.ok ? r : null;
}

// ---------------------------------------------------------------------------
// 第一段：轻量扫描。只吃摘要 + 结论，输出 8 个字段（全部可为 null）。
// ---------------------------------------------------------------------------

// 注：GBNF 由 JSON Schema 生成时，任何 anyOf[string,null] 都会让 3B 模型稳定输出全 null（2026-12-03 实测），
// 因此 schema 里一律用纯 string，缺失用空串表示，再由 val() 统一收敛为 null。
const STR = { type: "string" };

const SCAN_SCHEMA = {
  type: "object",
  properties: {
    research_question: STR,
    method_type: STR,
    data_source: STR,
    sample: STR,
    period: STR,
    conclusion_dir: STR,
    conclusion_quote: STR,
    limitation_quote: STR,
    // DEF-018：method_type / sample 必须各带一句原文支撑，扫描层执行 PRD §6.2 硬规则。
    method_quote: STR,
    sample_quote: STR,
  },
  required: [
    "research_question",
    "method_type",
    "data_source",
    "sample",
    "period",
    "conclusion_dir",
    "conclusion_quote",
    "limitation_quote",
    "method_quote",
    "sample_quote",
  ],
  additionalProperties: false,
};

// 构造扫描输入：摘要 + 结论前段 + 局限段三段，各标注来源便于模型区分（DEF-006）。
// 局限段优先用 parse 层切出的 limitations；切不出时退回结论尾部 700 字——必须 tail 而非 clip，
// 局限句几乎总在结论末尾，从段首截会把它整段切掉。
export function scanInput(docText) {
  const sec = (docText && docText.sections) || {};
  const lim = clip(sec.limitations, SCAN_LIM_CHARS);
  const limPart = lim || tail(sec.conclusion, SCAN_LIM_CHARS);
  return [
    "【摘要】",
    clip(sec.abstract, SCAN_ABS_CHARS) || "（缺失）",
    "【结论与讨论（前段）】",
    clip(sec.conclusion, SCAN_CONC_HEAD_CHARS) || "（缺失）",
    "【局限与未来研究（结论末段）】",
    limPart || "（缺失）",
  ].join("\n");
}

const SCAN_TASK = [
  "从下面的文献片段中抽取以下 10 个字段，输出 JSON：",
  "research_question：该文明确陈述的研究问题，≤60 字；",
  "method_type：方法类型，只能从「问卷调查/实验/准实验/计量回归/案例研究/仿真/文本分析/混合方法」中选一个，判断不了就留空；",
  "method_quote：支撑 method_type 的原句（须出现该方法名称或明确的研究设计表述），逐字摘录 15–60 字；",
  "data_source：数据来源（数据库、平台、调查名称等），≤40 字；",
  "sample：样本量与对象，如「320 名硕士生」「A 股上市公司 2010—2019」；必须能在原文片段中找到对应表述，摘要未写明样本量与对象就留空，不要套用常见句式；",
  "sample_quote：支撑 sample 的原句（须包含样本对象、样本量或抽样范围），逐字摘录 15–60 字；",
  "period：样本时间跨度，如「2011—2019 年」；",
  "conclusion_dir：主要结论方向，≤40 字，只写方向不写评价；",
  "conclusion_quote：支撑 conclusion_dir 的原句，逐字摘录 20–120 字；",
  "limitation_quote：作者对「本研究自身」不足的陈述原句（样本、数据、方法、外推范围的限制），逐字摘录 20–120 字；政策建议、未来研究方向、方法步骤描述、描述性统计一律不算，没有就留空。",
  "注意：原文没写的字段一律留空（引文字段留空串），不要推测、不要写解释。",
].join("\n");

// 单篇扫描：返回 {ok, fields, orphan_fields, spans, basis, ms, error}。
export async function scanOne(docText) {
  const t0 = Date.now();
  const user = `${SCAN_TASK}\n\n${scanInput(docText)}`;
  const res = await llm.generate({
    schema: SCAN_SCHEMA,
    system: SYSTEM,
    user,
    maxTokens: 900,
    temperature: 0,
  });
  if (!res.ok) {
    return { ok: false, fields: null, orphan_fields: [], spans: {}, basis: null, ms: res.ms || Date.now() - t0, error: res.error };
  }
  const d = res.data || {};
  const fields = {
    research_question: val(d.research_question, 80),
    method_type: normMethod(d.method_type),
    data_source: val(d.data_source, 60),
    sample: val(d.sample, 60),
    period: val(d.period, 40),
    conclusion_dir: val(d.conclusion_dir, 60),
    conclusion_quote: val(d.conclusion_quote, 160),
    limitation_quote: val(d.limitation_quote, 160),
    method_quote: val(d.method_quote, 160),
    sample_quote: val(d.sample_quote, 160),
  };
  // DEF-006(d)：语义护栏先于回跳校验——先判「是不是局限」，再判「在不在原文」。
  const orphan = [];
  if (fields.limitation_quote && POLICY_WORDS.test(fields.limitation_quote) && !LIMIT_WORDS.test(fields.limitation_quote)) {
    orphan.push("limitation_quote:policy");
    fields.limitation_quote = null;
  }
  // 四条引文必须能回跳原文，定位失败即置 null（不保留无证据的字段值）。
  // DEF-018：method_quote / sample_quote 与结论/局限引文同级处理，回跳失败连带把被支撑字段置 null。
  const spans = {};
  const QUOTE_KEYS = ["conclusion_quote", "limitation_quote", "method_quote", "sample_quote"];
  const SUPPORTED = { method_quote: "method_type", sample_quote: "sample" };
  for (const k of QUOTE_KEYS) {
    if (!fields[k]) {
      spans[k] = null;
      continue;
    }
    const hit = tryLocate(docText, fields[k]);
    if (hit) {
      spans[k] = { page: hit.page, char_start_utf16: hit.char_start_utf16, char_start_codepoint: hit.char_start_codepoint, char_end: hit.char_end, method: hit.method };
    } else {
      orphan.push(k);
      fields[k] = null;
      spans[k] = null;
      const v = SUPPORTED[k];
      if (v && fields[v]) {
        orphan.push(`${v}:no-span`);
        fields[v] = null;
      }
    }
  }
  // conclusion_quote 是 conclusion_dir 的证据，证据没了方向也不可信（DEF-001 的归位范围随之收缩）。
  if (fields.conclusion_quote === null && fields.conclusion_dir) orphan.push("conclusion_dir");

  // DEF-012：sample 幻觉护栏。三条硬判据，命中即置 null 并留痕，不保留可疑值。
  if (fields.sample) {
    const raw = fields.sample;
    const rq = fields.research_question || "";
    // ① 学生样本必须与研究问题同域（制造业研究里抽到「320 名硕士生」是典型幻觉）。
    if (/(硕士生|大学生|本科生|研究生|博士生|学生)/.test(raw) && !/(学生|教育|学业|高校|大学生|毕业生|就读|校园)/.test(rq)) {
      orphan.push("sample:mismatch");
      fields.sample = null;
      fields.sample_quote = null;
      spans.sample_quote = null;
    } else if (/(样本量|数量).{0,4}(未明确|不明|未知|未说明)/.test(raw)) {
      // ② 「2017年样本量未明确」不是样本描述，是抽取失败的托词。
      orphan.push("sample:unknown");
      fields.sample = null;
      fields.sample_quote = null;
      spans.sample_quote = null;
    } else {
      // ③ 样本量数字必须出现在支撑原句里，否则值与证据脱节。
      const nums = raw.match(/\d{2,}/g) || [];
      if (nums.length && fields.sample_quote && !nums.some((n) => fields.sample_quote.includes(n))) {
        orphan.push("sample:quote-mismatch");
        fields.sample = null;
        fields.sample_quote = null;
        spans.sample_quote = null;
      }
    }
  }

  // DEF-018 验收硬线：字段有值必须有 span。method_type / sample 拿不到对应引文即降级为 null，
  // 不允许「字段有值但证据为空」（旧版 24 篇里 19 篇属于这种无证据上报）。
  if (fields.method_type && !spans.method_quote) {
    orphan.push("method_type:no-span");
    fields.method_type = null;
  }
  if (fields.sample && !spans.sample_quote) {
    orphan.push("sample:no-span");
    fields.sample = null;
  }

  // 证据来源标注（DEF-018 修法 3）：无 span 的字段必须自称「模型判定·无 span」，不得伪装成有证据。
  const basis = {
    method_type: fields.method_type ? (spans.method_quote ? "span" : "模型判定·无 span") : null,
    sample: fields.sample ? (spans.sample_quote ? "span" : "模型判定·无 span") : null,
    conclusion_dir: fields.conclusion_dir ? (spans.conclusion_quote ? "span" : "模型判定·无 span") : null,
    data_source: fields.data_source ? "模型判定·无 span" : null,
    period: fields.period ? "模型判定·无 span" : null,
  };
  return { ok: true, fields, orphan_fields: orphan, spans, basis, ms: res.ms || Date.now() - t0, error: null };
}

// ---------------------------------------------------------------------------
// 第二段：七字段深抽。每条值都带引文 q，q 定位失败即丢条。
// ---------------------------------------------------------------------------

const ITEM = {
  type: "object",
  properties: { v: { type: "string" }, q: { type: "string" } },
  required: ["v", "q"],
  additionalProperties: false,
};

const PAIR = {
  type: "object",
  properties: { v: STR, q: STR },
  required: ["v", "q"],
  additionalProperties: false,
};

const LIST = (max) => ({
  type: "object",
  properties: { items: { type: "array", maxItems: max, items: ITEM } },
  required: ["items"],
  additionalProperties: false,
});

const DEEP_SCHEMA = {
  type: "object",
  properties: {
    research_question: PAIR,
    theory_base: LIST(3),
    method: {
      type: "object",
      properties: { type: PAIR, data_source: PAIR, sample: PAIR, period: PAIR },
      required: ["type", "data_source", "sample", "period"],
      additionalProperties: false,
    },
    findings: LIST(5),
    limitations: LIST(3),
    future_work: LIST(3),
  },
  required: ["research_question", "theory_base", "method", "findings", "limitations", "future_work"],
  additionalProperties: false,
};

// 深抽输入：五区段（摘要 / 引言末段 / 方法 / 结论 / 局限），每段标来源。
// DEF-006 连带修复：旧版只有前四段，且 conclusion 用 clip() 取段首 850 字——局限几乎总在结论末尾，
// 深抽模型同样看不到（G1 因此只能抓未来研究/政策建议）。局限段与 scanInput 同源，空则从结论尾部取。
//
// 第二轮连带修复：只给段落仍然不够——3B 会在段落里挑政策句当局限。改为「先确定性筛句、再让模型选」：
// 用 SELF_REF × LIMIT_PRED 从全篇（局限段 > 结论 > 方法 > 引言末段）筛出候选局限句交给模型，
// 模型只做「选哪几句 + 起主题名」，不做「从散文里找局限」这种它做不好的事。
const LIM_SECTIONS = ["limitations", "conclusion", "method", "intro"];

export function limitationCandidates(docText) {
  const sec = (docText && docText.sections) || {};
  const out = [];
  const seen = [];
  for (const key of LIM_SECTIONS) {
    const raw = String(sec[key] || "");
    if (!raw) continue;
    // 全段扫描而非只取结论尾部：实测「由于数据限制，本文不能精确识别…」位于结论中段，
    // 按尾窗截取会整句漏掉。正则筛句不耗 token，宽取无害，真正的限流在 DEEP_CAND_MAX。
    const body = raw;
    const sents = body.split(/(?<=[。！？；])/);
    for (const s of sents) {
      const t = s.trim().replace(/^[（(]?[一二三四五六七八九十\d]+[）)、.]?\s*/, "");
      if (t.length < 15 || t.length > DEEP_CAND_CHARS) continue;
      if (!limitPredicateAfterSelf(t)) continue;
      if (LIMIT_RELAXED.test(t)) continue;
      if (ACHIEVE.test(t) && !EXPLICIT_LIM.test(t)) continue;
      if (seen.some((x) => x.includes(t) || t.includes(x))) continue;
      seen.push(t);
      out.push(t);
      if (out.length >= DEEP_CAND_MAX) return out;
    }
  }
  return out;
}

// 受限谓语必须出现在「本研究」指代之后：句首小标题常把「不足」「内生性」写在前面
// （「结论、建议与不足本文利用…」「为了排除上述内生性偏误，本文采用…」），按整句匹配会误收。
function limitPredicateAfterSelf(text) {
  const ref = SELF_REF.exec(text);
  if (!ref) return false;
  return LIMIT_PRED.test(text.slice(ref.index + ref[0].length));
}

// 单条局限是否成立：①有本研究指代 ②其后有受限谓语 ③不是「规避了限制」的反向表述 ④不是成绩型陈述。
export function isSelfLimitation(text) {
  const t = String(text || "");
  if (!t) return false;
  if (LIMIT_RELAXED.test(t)) return false;
  if (ACHIEVE.test(t) && !EXPLICIT_LIM.test(t)) return false;
  return limitPredicateAfterSelf(t);
}

// 兜底：模型面对已筛好的候选句仍可能整段漏选（实测 4c07 一句没取）。候选句本身是逐字原文、
// 且已通过 isSelfLimitation，直接采用不构成补全；主题名由关键词确定性给出，并打 limitations_fallback 标记。
function limitationTheme(s) {
  const t = String(s || "");
  if (/(时间跨度|时间范围|年度跨度)/.test(t)) return "样本时间跨度有限";
  if (/(只包含|只选取|只采用|主要覆盖|样本.{0,8}(覆盖|范围))/.test(t)) return "样本覆盖有限";
  if (/(数据限制|数据缺乏|缺乏.{0,10}数据|数据可得)/.test(t)) return "数据可得性受限";
  if (/(测度|指标|度量)/.test(t)) return "测度方法适用范围有限";
  return "研究局限";
}

export function deepInput(docText) {
  const sec = (docText && docText.sections) || {};
  const lim = clip(sec.limitations, DEEP_LIM_CHARS);
  const cands = limitationCandidates(docText);
  return [
    "【摘要】",
    clip(sec.abstract, DEEP_ABS_CHARS) || "（缺失）",
    "【引言末段】",
    tail(sec.intro, DEEP_INTRO_CHARS) || "（缺失）",
    "【研究方法】",
    clip(sec.method, DEEP_METHOD_CHARS) || "（缺失）",
    "【结论与讨论】",
    clip(sec.conclusion, DEEP_CONC_CHARS) || "（缺失）",
    "【局限与未来研究】",
    lim || tail(sec.conclusion, DEEP_LIM_CHARS) || "（缺失）",
    "【局限候选句（局限只能从这里取）】",
    cands.length ? cands.map((s, i) => `${i + 1}. ${s}`).join("\n") : "（无）",
  ].join("\n");
}

const DEEP_TASK = [
  "从下面的文献片段中抽取七个字段，输出 JSON：",
  "research_question：研究问题（v ≤60 字，q 为支撑原句）；",
  "theory_base：理论基础或概念框架，最多 3 条，每条 {v,q}；",
  "method：方法四子项 {type,data_source,sample,period}，每项 {v,q}；无法判断的子项 v 与 q 都留空；",
  "findings：主要结论，最多 5 条，每条 {v,q}；",
  "limitations：作者对「本研究自身」不足的陈述，最多 3 条；v 是把该句概括成 ≤20 字的主题（如「样本覆盖有限」），q 必须从【局限候选句】里整句逐字照抄，不得改写、不得拼接、不得跨句截取；候选句都不合适就留空；",
  "future_work：作者自陈的后续研究问题，最多 3 条；政策建议不算，没有就留空。",
  "q 必须是原文逐字连续片段（20–120 字）。没有把握的条目直接不写，不要凑数；数组可以为空。",
].join("\n");

// 单条 {v,q} → {value, evidence_span[], confidence}；q 定位失败返回 null。
function toField(docText, pair, dropped, field, lowConfidence) {
  if (!pair) return null;
  const v = val(pair.v, 120);
  const q = val(pair.q, 200);
  if (!v || !q) return null;
  const hit = tryLocate(docText, q);
  if (!hit) {
    dropped.push({ field, quote: q });
    return null;
  }
  const span = hit.spans.map((s) => ({
    page: s.page,
    char_start_utf16: s.char_start_utf16,
    char_start_codepoint: s.char_start_codepoint,
    char_end: s.char_end,
    quote: s.quote,
    part: s.part,
  }));
  if (hit.method === "fuzzy") {
    lowConfidence.push({ field, why: `引文为模糊匹配，相似度 ${hit.similarity ?? "≥0.90"}，请复核原文` });
  }
  return { value: v, evidence_span: span };
}

// 列表型字段：逐条转 field，定位失败的条丢掉；空数组保持 []。
function toList(docText, list, dropped, field, lowConfidence) {
  const items = (list && Array.isArray(list.items)) ? list.items : [];
  const out = [];
  for (const it of items) {
    const f = toField(docText, it, dropped, field, lowConfidence);
    if (f) out.push(f);
  }
  return out;
}

// 单篇深抽：返回与 deep/<doc_id>.json 对齐的 fields 结构 + dropped_for_span / low_confidence。
export async function deepOne(docText) {
  const t0 = Date.now();
  const user = `${DEEP_TASK}\n\n${deepInput(docText)}`;
  const res = await llm.generate({
    schema: DEEP_SCHEMA,
    system: SYSTEM,
    user,
    maxTokens: 1100,
    temperature: 0,
  });
  const dropped = [];
  const low = [];
  if (!res.ok) {
    return { ok: false, fields: null, dropped_for_span: [], low_confidence: [], ms: res.ms || Date.now() - t0, error: res.error };
  }
  const d = res.data || {};
  const m = d.method || {};
  // 局限单列一道语义门禁：回跳成功只证明「原文有这句」，不证明「这句是局限」。
  // 被拒条目写进 limitation_rejected 留痕，不静默丢弃。
  const limRaw = toList(docText, d.limitations, dropped, "limitations", low);
  const limitations = [];
  const limitationRejected = [];
  for (const it of limRaw) {
    const q = (it.evidence_span && it.evidence_span[0] && it.evidence_span[0].quote) || "";
    if (isSelfLimitation(q)) limitations.push(it);
    else limitationRejected.push({ value: it.value, quote: clip(q, 80), reason: "not_self_limitation" });
  }
  let limitationsFallback = false;
  if (!limitations.length) {
    for (const c of limitationCandidates(docText).slice(0, 2)) {
      const f = toField(docText, { v: limitationTheme(c), q: c }, dropped, "limitations", low);
      if (f) {
        limitations.push(f);
        limitationsFallback = true;
      }
    }
  }
  const fields = {
    research_question: toField(docText, d.research_question, dropped, "research_question", low),
    theory_base: toList(docText, d.theory_base, dropped, "theory_base", low),
    method: {
      type: toField(docText, m.type, dropped, "method.type", low),
      data_source: toField(docText, m.data_source, dropped, "method.data_source", low),
      sample: toField(docText, m.sample, dropped, "method.sample", low),
      period: toField(docText, m.period, dropped, "method.period", low),
    },
    findings: toList(docText, d.findings, dropped, "findings", low),
    limitations,
    future_work: toList(docText, d.future_work, dropped, "future_work", low),
  };
  return { ok: true, fields, limitation_rejected: limitationRejected, limitations_fallback: limitationsFallback, dropped_for_span: dropped, low_confidence: low, ms: res.ms || Date.now() - t0, error: null };
}

// ---------------------------------------------------------------------------
// S2b 归位：一次调用产出 4–6 个方向簇；不合规走确定性兜底。
// ---------------------------------------------------------------------------

const CLUSTER_SCHEMA = {
  type: "object",
  properties: {
    clusters: {
      type: "array",
      minItems: 4,
      maxItems: 6,
      items: {
        type: "object",
        properties: { name: { type: "string" }, doc_ids: { type: "array", items: { type: "string" } } },
        required: ["name", "doc_ids"],
        additionalProperties: false,
      },
    },
  },
  required: ["clusters"],
  additionalProperties: false,
};

// TERRAIN-FIX（2026-12-03）：原兜底按方法类型分组，24 篇规模下簇名退化为「方法：计量回归（1）」，
// 对选题没有区分度。改为按研究问题里的主题词做确定性层次聚类，簇名取最具区分度的 2–3 个主题词。

// 主题词停用表：只保留有区分度的实词（任务书指定词 + 常用虚词/泛化词）。
const STOP_WORDS = [
  "的", "了", "与", "和", "对", "在", "基于", "研究", "影响", "分析", "本文", "中国",
  "如何", "一个", "以及", "通过", "进行",
  "及其", "其中", "之间", "关系", "问题", "视角", "考察", "检验", "证据", "实证",
  "效应", "作用", "机制", "是否", "哪些", "什么", "可以", "能够", "我们", "他们",
  "这个", "那个", "具有", "存在", "作为", "成为", "提高", "提升", "变化", "差异",
  "背景下", "视域", "角度", "为例", "为例证", "刍议", "探析", "梳理", "回顾", "述评",
];

// 扩展主题词时不允许跨过的虚字（否则会一路扩成整句）。
const SINGLE_STOP = new Set("的了与和对在及等中之其以为是而并或则就都也很更最不无有你我他这那上下里外时后前从到至向把被将让使得于由");

// 判断 2-gram 是否属于停用成分（完全等于停用词、与停用词高度重叠，或含虚字）。
function isStopGram(g) {
  if (STOP_WORDS.includes(g)) return true;
  if ([...g].some((ch) => SINGLE_STOP.has(ch))) return true;
  return STOP_WORDS.some((w) => w.length >= 2 && w.includes(g));
}

// 归一研究问题：去掉标点与空白，只留中英文数字，便于逐字匹配主题词。
function plain(s) {
  return String(s || "").replace(/[^\u4e00-\u9fffa-zA-Z0-9]/g, "");
}

// 从研究问题里抽 2-gram 及文档频次（df：包含该 gram 的文档数）。
function gramsOf(items) {
  const texts = items.map((it) => ({ doc_id: it.doc_id, q: plain(it.research_question) }));
  const df = new Map();
  for (const t of texts) {
    const seen = new Set();
    for (let i = 0; i + 2 <= t.q.length; i += 1) {
      const g = t.q.slice(i, i + 2);
      if (!/[\u4e00-\u9fffa-zA-Z0-9]{2}/.test(g)) continue;
      if (isStopGram(g) || seen.has(g)) continue;
      seen.add(g);
      df.set(g, (df.get(g) || 0) + 1);
    }
  }
  return { texts, df };
}

// 以 2-gram 为种子向左右扩字，重建可读主题词（如「生成/成式/式人」→「生成式人工智能」）。
// 扩字条件：扩展后仍被 ≥ max(3, 0.6×原 df) 篇文档包含、长度 ≤8、且不跨虚字。
function growTerm(seed, texts, df) {
  const count = (term) => texts.reduce((n, t) => n + (t.q.includes(term) ? 1 : 0), 0);
  let term = seed;
  let base = df.get(seed) || count(seed);
  for (let guard = 0; guard < 8; guard += 1) {
    if (term.length >= 8) break;
    const need = Math.max(3, Math.ceil(base * 0.6));
    const left = new Map();
    const right = new Map();
    for (const t of texts) {
      let idx = t.q.indexOf(term);
      while (idx !== -1) {
        if (idx > 0) left.set(t.q[idx - 1], (left.get(t.q[idx - 1]) || 0) + 1);
        const r = idx + term.length;
        if (r < t.q.length) right.set(t.q[r], (right.get(t.q[r]) || 0) + 1);
        idx = t.q.indexOf(term, idx + 1);
      }
    }
    let best = null;
    for (const [ch, c] of right) {
      if (c < need || SINGLE_STOP.has(ch)) continue;
      if (!best || c > best.c) best = { side: "r", ch, c };
    }
    for (const [ch, c] of left) {
      if (c < need || SINGLE_STOP.has(ch)) continue;
      if (!best || c > best.c) best = { side: "l", ch, c };
    }
    if (!best) break;
    const next = best.side === "r" ? term + best.ch : best.ch + term;
    const n = count(next);
    if (n < 3) break;
    term = next;
    base = n;
  }
  return term;
}

// 把 2-gram 聚成候选主题词表：每个高频 gram 扩成完整词后去重，按 df 降序。
function themeTerms(texts, df) {
  const raw = [...df.entries()].filter(([, c]) => c >= 3).map(([g]) => g);
  const terms = new Map();
  for (const g of raw) {
    const t = growTerm(g, texts, df);
    if (t.length < 2) continue;
    const c = texts.reduce((n, x) => n + (x.q.includes(t) ? 1 : 0), 0);
    if (c < 3) continue;
    if (!terms.has(t) || terms.get(t) < c) terms.set(t, c);
  }
  let list = [...terms.entries()].map(([term, c]) => ({ term, df: c }));
  // 去掉被更长主题词包含的短词（「人工智能」保留，「智能」丢弃）。
  list = list.filter((a) => !list.some((b) => b !== a && b.term.length > a.term.length && b.term.includes(a.term) && b.df >= a.df * 0.8));
  list.sort((a, b) => b.df - a.df || b.term.length - a.term.length);
  return list;
}

// 文档之间的主题相似度：优先用主题词集合，词集为空时退回字符 2-gram。
function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  return inter / (a.size + b.size - inter);
}

// 把每篇研究问题映射成「命中了哪些主题词」的集合。
function wordSets(texts, words) {
  return texts.map((t) => new Set(words.filter((w) => t.q.includes(w.term)).map((w) => w.term)));
}

// 单簇命名：取组内占比高、全局占比低（lift 最大）的 2 个主题词，拼成「A · B」。
function clusterName(members, words, sets, total) {
  const cands = [];
  for (const w of words) {
    const hit = members.filter((i) => sets[i].has(w.term)).length;
    if (!members.length) continue;
    const ratio = hit / members.length;
    if (ratio < 0.4) continue;
    if (w.df / Math.max(total, 1) > 0.75) continue;
    cands.push({ term: w.term, lift: ratio - w.df / Math.max(total, 1) });
  }
  cands.sort((x, y) => y.lift - x.lift || y.term.length - x.term.length);
  const picked = [];
  for (const c of cands) {
    if (picked.length >= 2) break;
    if (picked.some((q) => q.includes(c.term) || c.term.includes(q))) continue;
    picked.push(c.term);
  }
  return (picked.join(" · ") || "未标注研究问题").slice(0, 20);
}

// 确定性兜底：主题词层次聚类 → 4–6 簇、单簇 ≤8、簇名为 2–3 个区分度最高的主题词。
// 步骤：① 研究问题抽 2-gram 并扩成完整主题词；② 按主题词集合做平均连接层次聚类；
// ③ 约束单簇 ≤8 篇、簇数落在 4–6；④ 每簇用 lift 最高的两个词命名。
export function fallbackClusters(items) {
  if (!items || !items.length) return [];
  const { texts, df } = gramsOf(items);
  const words = themeTerms(texts, df);
  const sets = wordSets(texts, words);
  const grams = texts.map((t) => new Set(t.q.match(/[\u4e00-\u9fff]{2}/g) || []));
  const sim = (i, j) => {
    if (sets[i].size && sets[j].size) return jaccard(sets[i], sets[j]);
    return jaccard(grams[i], grams[j]);
  };

  // 研究问题为空的篇目单独处理，不参与相似度计算。
  const valid = texts.map((t, i) => i).filter((i) => texts[i].q.length >= 4);
  const blank = texts.map((t, i) => i).filter((i) => texts[i].q.length < 4);

  const MAX = 8;
  let clusters = valid.map((i) => [i]);
  const target = Math.max(4, Math.min(6, Math.ceil(valid.length / 3.3) || 5));

  // 平均连接层次聚类：每次合并相似度最高且不超 8 篇的两簇。
  while (clusters.length > target) {
    let best = null;
    for (let i = 0; i < clusters.length; i += 1) {
      for (let j = i + 1; j < clusters.length; j += 1) {
        if (clusters[i].length + clusters[j].length > MAX) continue;
        let sum = 0;
        let cnt = 0;
        for (const x of clusters[i]) for (const y of clusters[j]) { sum += sim(x, y); cnt += 1; }
        const avg = cnt ? sum / cnt : 0;
        if (!best || avg > best.avg) best = { i, j, avg };
      }
    }
    if (!best) break;
    const merged = clusters[best.i].concat(clusters[best.j]);
    clusters = clusters.filter((_, k) => k !== best.i && k !== best.j);
    clusters.push(merged);
  }

  // 单篇簇并入最相近簇（G3/G4 都要求同簇 ≥2 篇）。
  let guard = 0;
  while (clusters.length > 1 && guard < 30) {
    guard += 1;
    const one = clusters.findIndex((c) => c.length === 1);
    if (one < 0) break;
    let best = -1;
    let bestScore = -1;
    clusters.forEach((c, k) => {
      if (k === one || c.length >= MAX) return;
      let s = 0;
      for (const y of c) s += sim(clusters[one][0], y);
      if (s > bestScore) { bestScore = s; best = k; }
    });
    if (best < 0) break;
    clusters[best] = clusters[best].concat(clusters[one]);
    clusters.splice(one, 1);
  }

  // 簇数 >6：把最小的簇并进最相近且合并后 ≤8 的簇。
  guard = 0;
  while (clusters.length > 6 && guard < 20) {
    guard += 1;
    clusters.sort((x, y) => x.length - y.length);
    const small = clusters.shift();
    let best = -1;
    let bestScore = -1;
    clusters.forEach((c, k) => {
      if (c.length + small.length > MAX) return;
      let s = 0;
      for (const x of small) for (const y of c) s += sim(x, y);
      if (s > bestScore) { bestScore = s; best = k; }
    });
    if (best < 0) { clusters.push(small); break; }
    clusters[best] = clusters[best].concat(small);
  }

  // 簇数 <4：把最大的簇按最有区分度的主题词对半切开。
  guard = 0;
  while (clusters.length < 4 && guard < 12) {
    guard += 1;
    clusters.sort((x, y) => y.length - x.length);
    const big = clusters[0];
    if (!big || big.length < 2) break;
    const name = clusterName(big, words, sets, texts.length);
    const key = name.split(" · ")[0];
    const a = big.filter((i) => sets[i].has(key));
    const b = big.filter((i) => !sets[i].has(key));
    if (!a.length || !b.length || a.length === big.length) {
      const mid = Math.ceil(big.length / 2);
      clusters.splice(0, 1, big.slice(0, mid), big.slice(mid));
    } else {
      clusters.splice(0, 1, a, b);
    }
  }

  // 空研究问题：≥2 篇单独成一簇，否则并入最小的簇。
  if (blank.length >= 2 && clusters.length < 6) {
    clusters.push(blank);
  } else if (blank.length) {
    clusters.sort((x, y) => x.length - y.length);
    clusters[0] = clusters[0].concat(blank);
  }

  // 排序：按簇大小降序，保证 c1 是最大方向。
  clusters.sort((x, y) => y.length - x.length);
  return clusters.slice(0, 6).map((members, i) => ({
    cluster_id: `c${i + 1}`,
    name: clusterName(members, words, sets, texts.length),
    doc_ids: members.map((k) => items[k].doc_id),
  }));
}

// 校验模型输出：簇数 4–6、单簇 ≤8、id 全部已知且不重复、覆盖全部文档。
function validClusters(data, known) {
  const cs = data && Array.isArray(data.clusters) ? data.clusters : null;
  if (!cs || cs.length < 4 || cs.length > 6) return null;
  const seen = new Set();
  const out = [];
  for (const c of cs) {
    const ids = Array.isArray(c.doc_ids) ? c.doc_ids.map(String) : [];
    if (!ids.length || ids.length > 8) return null;
    for (const id of ids) {
      if (!known.has(id) || seen.has(id)) return null;
      seen.add(id);
    }
    out.push({ name: String(c.name || "").trim().slice(0, 20) || "未命名方向", doc_ids: ids });
  }
  if (seen.size !== known.size) return null;
  return out.map((c, i) => ({ cluster_id: `c${i + 1}`, name: c.name, doc_ids: c.doc_ids }));
}

export async function clusterDocs(items) {
  const known = new Set(items.map((i) => i.doc_id));
  // TERRAIN-FIX：只给 doc_id + 研究问题两个字段，降低 3B 在 24 篇规模下输出不合规的概率。
  const brief = items.map((i) => `${i.doc_id}｜${clip(i.research_question, 50) || "未标注"}`).join("\n");
  const user = [
    "下面每行是一篇文献的「编号｜研究问题」。请按研究主题把它们归入 4–6 个方向簇。",
    "要求：",
    "① 每组给一个 6–12 字的方向名，要能体现该组共同的实质主题（如「生成式AI与薪资」「机器人应用与收入份额」），不要用「计量回归」这类方法名；",
    "② 单簇不超过 8 篇；③ 必须覆盖全部编号，每个编号只能出现一次，不得新增或改写编号；",
    "④ 只输出 JSON，形如 {\"clusters\":[{\"name\":\"方向名\",\"doc_ids\":[\"编号1\",\"编号2\"]}]}，不要输出其他内容。",
    "",
    brief,
  ].join("\n");
  const res = await llm.generate({ schema: CLUSTER_SCHEMA, system: SYSTEM, user, maxTokens: 900, temperature: 0 });
  if (res.ok) {
    const ok = validClusters(res.data, known);
    if (ok) return { clusters: ok, fallback: false, ms: res.ms, error: null };
  }
  return { clusters: fallbackClusters(items), fallback: true, ms: res.ms, error: res.ok ? { code: "E-CLUSTER", message: "模型聚类不合规，已走确定性兜底" } : res.error };
}
