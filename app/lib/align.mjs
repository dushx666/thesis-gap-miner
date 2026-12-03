// 标签归位器（DEF-001 / DEF-005 共用）：把一批「原句」收敛为 kMin–kMax 个标签。
//
// 两种能力，共用同一套校验/修复/命名规则：
//   ① alignToLabels —— 让 3B 归位（GBNF 约束为 {labels:[{label, ids}]}），再确定性校验与修复；
//   ② alignBySimilarity —— 纯确定性 2-gram 平均连接聚类，既是规则层，也是模型不合规时的兜底。
//
// 不变式（两条都必须成立，违反即判不合规）：
//   - labels.length ∈ [kMin, kMax]；
//   - 并集 = 全部输入 id，且每个 id 恰属一个标签（不重不漏）。
//
// 说明：D5 判缺在 04 §6.3 里约定为确定性计算，故 gaps.mjs 的 G1 主题归并只走 ②；
// ①（模型）仅用于 S2b 方向归位——那里本来就需要语义标签，且结果落盘可人工复核。

import * as llm from "./llm.mjs";

const STR = { type: "string" };

const SYSTEM =
  "你是严谨的学术文献归类器。规则：1) 只能使用给定的编号，不得新增、改写或遗漏编号；" +
  "2) 每个编号只能出现在一个标签下；3) 标签用 4–12 个汉字概括共同主题，不要用「其他」「 miscellaneous」这类兜底词；" +
  "4) 只输出 JSON，不要解释。";

// 标签归位的 JSON Schema：minItems/maxItems 交给 GBNF，模型想多给也给不出来。
export function alignSchema(kMin, kMax) {
  return {
    type: "object",
    properties: {
      labels: {
        type: "array",
        minItems: kMin,
        maxItems: kMax,
        items: {
          type: "object",
          properties: { label: STR, ids: { type: "array", items: STR } },
          required: ["label", "ids"],
          additionalProperties: false,
        },
      },
    },
    required: ["labels"],
    additionalProperties: false,
  };
}

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

// 归一：去标点空白，只留中英数字。
function plain(s) {
  return String(s || "").replace(/[^\u4e00-\u9fffa-zA-Z0-9]/g, "");
}

function bigrams(s) {
  const t = plain(s);
  const set = new Set();
  for (let i = 0; i + 2 <= t.length; i += 1) set.add(t.slice(i, i + 2));
  return set;
}

// 2-gram Jaccard（与 TERRAIN-FIX 的 jaccard2 同口径）。
export function sim2(a, b) {
  const A = bigrams(a);
  const B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter += 1;
  return inter / (A.size + B.size - inter);
}

function clipText(s, n) {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) : t;
}

// 标签清洗：去引号书名号、压空白、截 16 字。
function cleanLabel(s) {
  const t = String(s || "")
    .replace(/[「」『』“”"']/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return clipText(t, 16);
}

// ---------------------------------------------------------------------------
// 确定性聚类：2-gram 平均连接，目标簇数落在 [kMin, kMax]
// ---------------------------------------------------------------------------

// 输入 items: [{id, text}]；输出 labels: [{label, ids}]，并集必等于输入 id。
// target 可显式指定目标簇数（缺省按 n/3 估，再夹到 [kMin,kMax]）；G1 主题归并会传更粗的目标。
export function alignBySimilarity(items, kMin = 4, kMax = 6, target = null) {
  const list = (Array.isArray(items) ? items : [])
    .map((it) => ({ id: String(it && it.id != null ? it.id : ""), text: String((it && it.text) || "") }))
    .filter((it) => it.id);
  if (!list.length) return [];
  if (list.length === 1) return [{ label: cleanLabel(list[0].text) || "未命名", ids: [list[0].id] }];

  const n = list.length;
  const lo = Math.max(1, Math.min(kMin, n));
  const hi = Math.max(lo, Math.min(kMax, n));
  const want = Number.isFinite(target) && target > 0 ? Math.round(target) : Math.round(n / 3) || lo;
  const pick = Math.max(lo, Math.min(hi, want));

  let groups = list.map((it, i) => [i]);
  while (groups.length > pick) {
    let best = null;
    for (let i = 0; i < groups.length; i += 1) {
      for (let j = i + 1; j < groups.length; j += 1) {
        let sum = 0;
        let cnt = 0;
        for (const x of groups[i]) {
          for (const y of groups[j]) {
            sum += sim2(list[x].text, list[y].text);
            cnt += 1;
          }
        }
        const avg = cnt ? sum / cnt : 0;
        // 相似度相同则优先合并更小的一对，保证顺序稳定。
        const size = groups[i].length + groups[j].length;
        if (!best || avg > best.avg || (avg === best.avg && size < best.size)) best = { i, j, avg, size };
      }
    }
    if (!best) break;
    const merged = groups[best.i].concat(groups[best.j]);
    groups = groups.filter((_, k) => k !== best.i && k !== best.j);
    groups.push(merged);
  }

  // 命名：取簇内与其他成员平均相似度最高的那条原文（medoid），截 16 字。
  const labels = groups.map((g) => {
    let pick = g[0];
    let pickScore = -1;
    for (const x of g) {
      let s = 0;
      for (const y of g) if (x !== y) s += sim2(list[x].text, list[y].text);
      if (s > pickScore) { pickScore = s; pick = x; }
    }
    return {
      label: cleanLabel(list[pick].text) || "未命名",
      ids: g.map((k) => list[k].id),
    };
  });

  // 排序：簇大者在前；同大小按首条原文升序（两次运行顺序一致）。
  labels.sort((a, b) => b.ids.length - a.ids.length || String(a.label).localeCompare(String(b.label), "zh"));
  return labels;
}

// ---------------------------------------------------------------------------
// 模型归位 + 确定性修复
// ---------------------------------------------------------------------------

// 合并同文标签，保留并集。
function mergeSameLabels(labels) {
  const byKey = new Map();
  for (const l of labels) {
    const key = plain(l.label);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, { label: l.label, ids: [...l.ids] });
    else {
      const cur = byKey.get(key);
      cur.ids = [...new Set([...cur.ids, ...l.ids])];
    }
  }
  return [...byKey.values()];
}

// 标签数超上限：反复合并「标签名最相似」的一对（同 similarity 时合并小的），直到 kMax。
function shrinkLabels(labels, kMax) {
  let out = labels.slice();
  while (out.length > kMax) {
    let best = null;
    for (let i = 0; i < out.length; i += 1) {
      for (let j = i + 1; j < out.length; j += 1) {
        const s = sim2(out[i].label, out[j].label);
        const size = out[i].ids.length + out[j].ids.length;
        if (!best || s < best.s || (s === best.s && size < best.size)) best = { i, j, s, size };
      }
    }
    if (!best) break;
    const keep = out[best.i].ids.length >= out[best.j].ids.length ? out[best.i] : out[best.j];
    const drop = keep === out[best.i] ? out[best.j] : out[best.i];
    const idx = out.indexOf(keep);
    out[idx] = { label: keep.label, ids: [...new Set([...keep.ids, ...drop.ids])] };
    out = out.filter((x) => x !== drop);
  }
  return out;
}

// 漏项回填：把未归位的 id 塞进「与该句最相似」的标签（按成员原文平均相似度）。
function fillMissing(labels, list) {
  const assigned = new Set(labels.flatMap((l) => l.ids));
  const byId = new Map(list.map((it) => [it.id, it.text]));
  const out = labels.map((l) => ({ label: l.label, ids: l.ids.slice() }));
  for (const it of list) {
    if (assigned.has(it.id)) continue;
    let best = 0;
    let bestScore = -1;
    out.forEach((l, k) => {
      let s = 0;
      let cnt = 0;
      for (const id of l.ids) {
        s += sim2(it.text, byId.get(id) || l.label);
        cnt += 1;
      }
      const avg = cnt ? s / cnt : 0;
      if (avg > bestScore) { bestScore = avg; best = k; }
    });
    out[best].ids.push(it.id);
    assigned.add(it.id);
  }
  return out;
}

// 校验并修复模型输出。返回 null 表示无法在不伪造语义的前提下修复 → 交给确定性兜底。
function repair(rawLabels, list, kMin, kMax) {
  const known = new Set(list.map((it) => it.id));
  // 3B 常把提示里的行号（1、2、3…）当成编号吐回。行号是确定性的，可无歧义映射回真实 id，
  // 这一步不算伪造语义；仍不认识的编号照旧丢弃。
  const byOrdinal = new Map(list.map((it, i) => [String(i + 1), it.id]));
  const resolveId = (raw) => {
    const k = String(raw || "").trim().replace(/^[#＃第]?\s*/, "").replace(/\s*[号条]?$/, "");
    if (known.has(k)) return k;
    if (byOrdinal.has(k)) return byOrdinal.get(k);
    const m = k.match(/\d+/);
    if (m && byOrdinal.has(m[0])) return byOrdinal.get(m[0]);
    return null;
  };
  let labels = [];
  const seenIds = new Set();
  for (const l of Array.isArray(rawLabels) ? rawLabels : []) {
    const label = cleanLabel(l && l.label);
    if (!label) continue;
    const ids = [];
    for (const id of Array.isArray(l && l.ids) ? l.ids : []) {
      const k = resolveId(id);
      if (!k || seenIds.has(k)) continue;
      seenIds.add(k);
      ids.push(k);
    }
    if (ids.length) labels.push({ label, ids });
  }
  if (!labels.length) return null;

  labels = mergeSameLabels(labels);
  if (labels.length > kMax) labels = shrinkLabels(labels, kMax);
  // 低于下限说明模型把方向过度拆分后又删空了标签，语义已不可信：不硬凑，走兜底。
  if (labels.length < kMin) return null;

  labels = fillMissing(labels, list);
  if (labels.some((l) => !l.ids.length)) return null;

  const sum = labels.reduce((n, l) => n + l.ids.length, 0);
  if (sum !== list.length) return null;

  labels.sort((a, b) => b.ids.length - a.ids.length || String(a.label).localeCompare(String(b.label), "zh"));
  return labels;
}

/**
 * 把一批条目归位成 kMin–kMax 个标签。
 * @param {object} p
 * @param {Array<{id:string,text:string}>} [p.items] 待归位条目（id 必填）
 * @param {string[]} [p.texts] 只有文本时可用，id 自动取下标
 * @param {number} [p.kMin=4] @param {number} [p.kMax=6]
 * @param {object} [p.schema] 自定义 JSON Schema（默认 alignSchema(kMin,kMax)）
 * @param {Function|string} [p.prompt] 任务提示；函数入参为编号清单文本
 * @param {string} [p.system] 覆盖默认 system
 * @param {boolean} [p.useModel=true] false 时只走确定性聚类（D5 用）
 * @returns {Promise<{ok:boolean, labels:Array<{label:string,ids:string[]}>, fallback:boolean, ms:number, error:object|null}>}
 */
export async function alignToLabels({
  items = null,
  texts = null,
  kMin = 4,
  kMax = 6,
  schema = null,
  prompt = null,
  system = null,
  maxTokens = 900,
  useModel = true,
} = {}) {
  const t0 = Date.now();
  const list = Array.isArray(items) && items.length
    ? items.map((it) => ({ id: String(it && it.id != null ? it.id : ""), text: String((it && it.text) || "") })).filter((it) => it.id)
    : (Array.isArray(texts) ? texts : []).map((t, i) => ({ id: String(i + 1), text: String(t || "") }));

  if (!list.length) return { ok: true, labels: [], fallback: false, ms: 0, error: null };

  const rule = () => ({ ok: false, labels: alignBySimilarity(list, kMin, kMax), fallback: true });

  if (!useModel) return { ...rule(), ok: true, fallback: false, ms: Date.now() - t0, error: null };

  // 只给「[编号] 原文」，不给行号——行号与编号并存时 3B 容易把行号当编号（已由 repair 兜底）。
  const brief = list.map((it) => `[${it.id}] ${clipText(it.text, 60) || "（空）"}`).join("\n");
  const user = typeof prompt === "function"
    ? prompt(brief, list)
    : `${String(prompt || "请把下列条目归入少数几个标签。")}\n要求：标签数 ${kMin}–${kMax} 个；每个编号只能出现一次；不得新增或遗漏编号。\n\n${brief}`;

  const res = await llm.generate({
    schema: schema || alignSchema(kMin, kMax),
    system: system || SYSTEM,
    user,
    maxTokens,
    temperature: 0,
  });
  const ms = res.ms || Date.now() - t0;
  if (!res.ok) {
    return { ...rule(), ms, error: res.error || { code: "E-ALIGN", message: "模型归位失败，已走确定性兜底" } };
  }

  const fixed = repair(res.data && res.data.labels, list, kMin, kMax);
  if (!fixed) {
    return {
      labels: alignBySimilarity(list, kMin, kMax),
      ok: false,
      fallback: true,
      ms,
      error: { code: "E-ALIGN", message: "模型归位不合规（标签数或覆盖不满足），已走确定性兜底" },
    };
  }
  return { ok: true, labels: fixed, fallback: false, ms, error: null };
}
