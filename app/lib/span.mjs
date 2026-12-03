// 证据定位：把模型给出的 quote 反查成「页 + 原始字符区间 + 双偏移」，不信任模型自报的页码与偏移。
//
// 坐标系约定（PRD §6.2）：
// - 页码为 PDF 物理页 1-based；
// - char_start_utf16 / char_end 为 JS 字符串下标（UTF-16 码元，str.length 语义）；
// - char_start_codepoint 为 Array.from 后的码点序号（Python 侧对齐用）；
// - 落盘的 pages[].text 是原始文本，绝不在定位过程中改写；
// - 归一规则固定为「NFKC + 空白折叠成单空格 + 去首尾」，与 parse.mjs 落盘 sections 的口径一致。

// 单条 quote 的最短长度：太短的串（如「结论」）不具备定位价值。
const MIN_QUOTE_LEN = 6;

// 归一函数：NFKC + 空白折叠成单空格 + 汉字之间的半角标点回填中文标点 + 去首尾。
// 这套口径是为了对齐 parse.mjs 落盘区段（区段由 normalize() 产生，且 cut() 又把 \s+ 压成单空格），
// 模型看到的引文与这里的归一结果才能逐字对上；不做全角/半角以外的改写，不去标点。
const CN_PUNCT = { ",": "，", ";": "；", ":": "：", "?": "？", "!": "！", ".": "。" };

// 逐字符 NFKC，并记录每个归一字对应的原始 utf16 下标（软连字符直接丢弃）。
function nfkcPairs(raw) {
  const arr = [];
  for (let p = 0; p < raw.length; p += 1) {
    const c = raw[p];
    if (c === "\u00ad") continue;
    const n = c.normalize("NFKC");
    if (!n) continue;
    for (const ch of n) arr.push({ ch, ri: p });
  }
  return arr;
}

// 空白折叠：任意空白run → 单个空格，去掉首尾。
function collapseWs(arr) {
  const out = [];
  let pending = false;
  for (const it of arr) {
    if (/\s/.test(it.ch)) {
      pending = true;
      continue;
    }
    if (pending && out.length) out.push({ ch: " ", ri: it.ri });
    pending = false;
    out.push(it);
  }
  return out;
}

// 汉字之间的半角标点回填成中文标点，并吞掉标点两侧的空格（与 parse.mjs 的 CN_PUNCT 规则一致）。
function unifyPunct(arr) {
  const res = arr.map((x) => ({ ...x }));
  const drop = new Set();
  for (let i = 0; i < res.length; i += 1) {
    const to = CN_PUNCT[res[i].ch];
    if (!to) continue;
    let p = i - 1;
    while (p >= 0 && res[p].ch === " ") p -= 1;
    let n = i + 1;
    while (n < res.length && res[n].ch === " ") n += 1;
    if (p >= 0 && n < res.length && /[\u4e00-\u9fff]/.test(res[p].ch) && /[\u4e00-\u9fff]/.test(res[n].ch)) {
      res[i].ch = to;
      for (let k = p + 1; k < i; k += 1) drop.add(k);
      for (let k = i + 1; k < n; k += 1) drop.add(k);
    }
  }
  return res.filter((_, i) => !drop.has(i));
}

// 归一串 + 「归一下标 → 原始下标」映射，一次产出。
function normalizeWithMap(raw) {
  return unifyPunct(collapseWs(nfkcPairs(String(raw || ""))));
}

export function normOf(s) {
  return normalizeWithMap(s).map((x) => x.ch).join("");
}

// UTF-16 下标换算成码点下标：把前缀按码点展开后数长度。
export function toCodepointIndex(s, i) {
  const str = String(s == null ? "" : s);
  const cut = Math.max(0, Math.min(str.length, i));
  return Array.from(str.slice(0, cut)).length;
}

// 单页索引：用 normalizeWithMap 一次产出归一串与映射表。
function indexPage(page) {
  const raw = String(page.text || "");
  const pairs = normalizeWithMap(raw);
  const norm = pairs.map((x) => x.ch).join("");
  const map = pairs.map((x) => x.ri);
  return { page: page.page, raw, norm, map };
}

// 整篇索引：所有页拼成一条可搜索的长串，分隔符为单个空格（跨页匹配用），
// 同时记录「长串下标 → {页序号, 该页原始下标}」。
const cache = new WeakMap();
function indexDoc(docText) {
  if (!docText || !Array.isArray(docText.pages)) return null;
  if (cache.has(docText)) return cache.get(docText);
  const pages = docText.pages.map(indexPage);
  let all = "";
  const at = []; // 与 all 等长，每字符一条 {pi, ri}
  pages.forEach((pg, pi) => {
    if (pi > 0) {
      all += " ";
      at.push({ pi: pi - 1, ri: pg.map.length ? pg.map[pg.map.length - 1] : 0, sep: true });
    }
    pg.gStart = all.length; // 本页首个归一字符在整篇串中的下标
    for (let i = 0; i < pg.norm.length; i += 1) {
      all += pg.norm[i];
      at.push({ pi, ri: pg.map[i] });
    }
    pg.gEnd = all.length; // 独占
  });
  const built = { pages, all, at };
  cache.set(docText, built);
  return built;
}

// 在原始页文本上按归一下标取回原始区间：start 为归一下标，返回原始 utf16 下标。
function rawEndOfPage(pg, normEndIndex) {
  // normEndIndex 为独占下标；取它前一个归一字符对应的原始下标 +1。
  if (normEndIndex <= 0) return 0;
  const i = Math.min(normEndIndex - 1, pg.map.length - 1);
  return i >= 0 ? pg.map[i] + 1 : 0;
}

// 单条 span 的组装：所有字段一次算齐，避免上层再换算。
function makeSpan(pg, rawStart, rawEnd, quote, part, method) {
  const start = Math.max(0, Math.min(pg.raw.length, rawStart));
  const end = Math.max(start, Math.min(pg.raw.length, rawEnd));
  return {
    page: pg.page,
    char_start_utf16: start,
    char_start_codepoint: toCodepointIndex(pg.raw, start),
    char_end: end,
    quote,
    part,
    method,
  };
}

// 最长公共子串长度：只用于模糊兜底，输入已被截到可信长度。
function lcsLen(a, b) {
  const n = a.length;
  const m = b.length;
  if (!n || !m) return 0;
  let prev = new Int32Array(m + 1);
  let cur = new Int32Array(m + 1);
  let best = 0;
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : 0;
      if (cur[j] > best) best = cur[j];
    }
    const t = prev;
    prev = cur;
    cur = t;
    cur.fill(0);
  }
  return best;
}

// 模糊兜底：在该页找与 quote 相似度 ≥0.90 的窗口。锚点用 quote 前 10 字，找不到再退到中段 8 字。
function fuzzyOnPage(pg, qNorm) {
  const anchors = [];
  if (qNorm.length >= 10) anchors.push(qNorm.slice(0, 10));
  if (qNorm.length >= 18) anchors.push(qNorm.slice(Math.floor(qNorm.length / 2), Math.floor(qNorm.length / 2) + 8));
  const winLen = qNorm.length + 24;
  let best = null;
  for (const anchor of anchors) {
    let pos = pg.norm.indexOf(anchor);
    let guard = 0;
    while (pos >= 0 && guard < 40) {
      guard += 1;
      const win = pg.norm.slice(pos, pos + winLen);
      const l = lcsLen(qNorm, win);
      const ratio = l / qNorm.length;
      if (ratio >= 0.9 && (!best || ratio > best.ratio)) best = { pos, len: l, ratio };
      pos = pg.norm.indexOf(anchor, pos + 1);
    }
    if (best && best.ratio >= 0.98) break;
  }
  if (!best) return null;
  const rawStart = pg.map[best.pos];
  // 结束位置按「命中的归一下标 + 公共子串长度」近似，误差已被 fuzzy 标记吸收。
  const endIdx = Math.min(pg.map.length - 1, best.pos + best.len - 1);
  return { rawStart, rawEnd: pg.map[endIdx] + 1, ratio: Number(best.ratio.toFixed(3)) };
}

// 主入口：quote → 一条或两条 span（跨页必须拆，禁止合并）。
// 返回 {ok:true, spans:[...], ...首条字段} 或 {ok:false, degraded:true, page, quote}。
export function locate(docText, quote) {
  const qNorm = normOf(quote);
  if (!docText || qNorm.length < MIN_QUOTE_LEN) {
    return { ok: false, degraded: true, page: null, quote: String(quote || "") };
  }
  const idx = indexDoc(docText);
  if (!idx) return { ok: false, degraded: true, page: null, quote: String(quote || "") };

  // 1) 精确匹配（在整篇归一串上找，天然支持跨页）。
  const hit = idx.all.indexOf(qNorm);
  if (hit >= 0) {
    const atStart = idx.at[hit];
    const atEnd = idx.at[hit + qNorm.length - 1];
    const pgStart = idx.pages[atStart.pi];
    const pgEnd = idx.pages[atEnd.pi];
    if (atStart.pi === atEnd.pi) {
      const span = makeSpan(pgStart, atStart.ri, atEnd.ri + 1, qNorm, "full", "exact");
      return { ok: true, ...span, spans: [span], method: "exact" };
    }
    // 跨页：head 到本页末尾，tail 从下一页开头起，两页各一条，禁止合并。
    const headLen = Math.max(1, pgStart.gEnd - hit);
    const headQuote = qNorm.slice(0, headLen).trim() || qNorm;
    const tailQuote = qNorm.slice(headLen).trim() || qNorm;
    const head = makeSpan(pgStart, atStart.ri, pgStart.raw.length, headQuote, "head", "exact");
    const tailStartRaw = pgEnd.map.length ? pgEnd.map[0] : atEnd.ri;
    const tail = makeSpan(pgEnd, tailStartRaw, atEnd.ri + 1, tailQuote, "tail", "exact");
    return { ok: true, ...head, spans: [head, tail], method: "exact" };
  }

  // 2) 模糊兜底：逐页找相似度 ≥0.90 的窗口；仍失败则降级为页级、由上层置 null。
  let best = null;
  for (const pg of idx.pages) {
    const r = fuzzyOnPage(pg, qNorm);
    if (r && (!best || r.ratio > best.ratio)) best = { ...r, pg };
  }
  if (best) {
    const span = makeSpan(best.pg, best.rawStart, best.rawEnd, qNorm, "full", "fuzzy");
    return { ok: true, ...span, spans: [span], method: "fuzzy", similarity: best.ratio };
  }

  // 完全定位不到：给出页码线索（若 quote 首 8 字能在某页出现），但 ok 为 false。
  let page = null;
  const probe = qNorm.slice(0, Math.min(8, qNorm.length));
  for (const pg of idx.pages) {
    if (pg.norm.includes(probe)) {
      page = pg.page;
      break;
    }
  }
  return { ok: false, degraded: true, page, quote: String(quote || "") };
}
