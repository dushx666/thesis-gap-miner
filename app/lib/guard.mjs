// D6-5 表述护栏：禁止把「本批范围内未见」写成「学术空白」。
//
// 词表来源：01 §6.2 / 04 §3.7 US-21、§7.2 A18（绝对化表述零容忍）。
// 规则：命中任一绝对化词即阻断导出，并把命中位置回传给前端，定位到具体缺口卡；不提供「忽略」按钮。

// 绝对化词（5 个）：出现即阻断。
const ABSOLUTE = ["空白", "首次", "尚无人", "唯一", "从未"];

// 绝对化变体（10 条）：整句级表述，同样阻断。
const VARIANTS = [
  "国内尚无人研究",
  "尚未见报道",
  "首次系统研究",
  "鲜有研究",
  "尚属空白",
  "仍为空白",
  "无人涉足",
  "未见文献涉及",
  "学界尚无定论",
  "亟待填补空白",
];

export const GUARD_WORDS = { absolute: ABSOLUTE, variants: VARIANTS };

// 定位一条命中的上下文，便于前端高亮。
function snippetOf(text, index, len) {
  const a = Math.max(0, index - 12);
  const b = Math.min(text.length, index + len + 12);
  return `${a > 0 ? "…" : ""}${text.slice(a, b)}${b < text.length ? "…" : ""}`;
}

/**
 * 检查一段文本。
 * @param {string} text
 * @param {string} [field] 调用方标记来源字段（如 gap:GAP-003）
 * @returns {{hits:Array<{word,index,field,snippet}>,pass:boolean}}
 */
export function check(text, field = "") {
  const s = String(text || "");
  const hits = [];
  for (const w of ABSOLUTE) {
    let i = s.indexOf(w);
    while (i !== -1) {
      hits.push({ word: w, index: i, field, snippet: snippetOf(s, i, w.length) });
      i = s.indexOf(w, i + w.length);
    }
  }
  for (const w of VARIANTS) {
    let i = s.indexOf(w);
    while (i !== -1) {
      hits.push({ word: w, index: i, field, snippet: snippetOf(s, i, w.length) });
      i = s.indexOf(w, i + w.length);
    }
  }
  hits.sort((a, b) => a.index - b.index);
  return { hits, pass: hits.length === 0 };
}

/**
 * 给出合规替代表述。
 * @param {string} word 命中词
 * @param {number} n 本批文献数
 */
export function suggest(word, n) {
  const N = Number.isFinite(n) && n > 0 ? n : 0;
  const scope = N ? `在本批 ${N} 篇范围内` : "在本批范围内";
  const map = {
    空白: `${scope}未发现相关研究`,
    首次: `${scope}未见先例（不作首创主张）`,
    尚无人: `${scope}未见涉及`,
    唯一: `${scope}仅见 1 篇`,
    从未: `${scope}未见`,
  };
  if (map[word]) return map[word];
  if (VARIANTS.includes(word)) return `${scope}未见同类表述`;
  return `${scope}未见`;
}

// 批量检查：把 {field, text} 列表一次过一遍，返回聚合结果。
export function checkAll(entries) {
  const hits = [];
  for (const e of entries || []) {
    const r = check(e.text, e.field);
    hits.push(...r.hits);
  }
  return { hits, pass: hits.length === 0 };
}
