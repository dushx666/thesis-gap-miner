// PDF 解析：逐页取文本、双份文本（原文 + 归一）、乱码检测、四区段启发式切分。

import fs from "node:fs";
import path from "node:path";
import { SCAN } from "./config.mjs";
import { projectRoot, dataDir, writeJson, appendLog } from "./store.mjs";

// 允许出现在正文中的字符集合，用于计算乱码占比。
const ALLOWED =
  /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef0-9A-Za-z\s，。、；：？！“”‘’（）《》—…·%．,.;:?!()\[\]<>/+\-=_*&^~|\\'"]/;

// 半角标点回填成中文标点，避免归一后中文句子被英文逗号切断。
const CN_PUNCT = { ",": "，", ";": "；", ":": "：", "?": "？", "!": "！", ".": "。" };

// 归一文本：NFKC + 去软连字符 + 合并空白 + 去行尾断词连字符 + 半角标点回填。
export function normalize(raw) {
  let s = String(raw || "");
  s = s.replace(/\u00ad/g, "");
  s = s.normalize("NFKC");
  // 行尾连字符断词：exam-\nple → example
  s = s.replace(/([A-Za-z])-\s*\n\s*([a-z])/g, "$1$2");
  // 中文行尾的连字符/破折号残留，直接吞掉换行
  s = s.replace(/([\u4e00-\u9fff])[-\u2010\u2011]\s*\n\s*/g, "$1");
  s = s.replace(/[ \t\u3000]+/g, " ");
  s = s.replace(/\s*\n\s*/g, "\n");
  s = s.replace(/\n{2,}/g, "\n");
  // 两个汉字之间的半角标点还原为中文标点
  s = s.replace(/([\u4e00-\u9fff])\s*([,;:?!.])\s*(?=[\u4e00-\u9fff])/g, (m, a, p) => a + (CN_PUNCT[p] || p));
  return s.trim();
}

// 乱码占比：不属于允许字符集的字符数 / 总字符数。
export function garbleRatio(text) {
  const s = String(text || "");
  if (!s.length) return 0;
  let bad = 0;
  for (const ch of s) {
    if (!ALLOWED.test(ch)) bad += 1;
  }
  return Number((bad / s.length).toFixed(4));
}

// 统计汉字数，用于判断是否存在文本层。
function cjkCount(text) {
  const m = String(text || "").match(/[\u4e00-\u9fff]/g);
  return m ? m.length : 0;
}

// 章节号标题：中文数字 + 分隔符（、．. 或空格），「三是……」这类句内枚举用负向前查排除。
const NUM = "一二三四五六七八九十";
const numHeading = (ch, extra = "") =>
  new RegExp(`[${ch}]\\s*(?:、|\\.|．|\\s)\\s*${extra}(?!是)`);

// 从 from 起在若干候选正则中取最早命中；groups 为分组，前一组有命中就不再退到后一组。
function findFrom(text, from, groups) {
  const base = Math.max(0, from);
  const tail = text.slice(base);
  for (const res of groups) {
    let best = -1;
    let bestLen = 0;
    for (const re of res) {
      const m = tail.match(re);
      if (!m) continue;
      if (best < 0 || m.index < best) {
        best = m.index;
        bestLen = m[0].length;
      }
    }
    if (best >= 0) return { index: base + best, length: bestLen };
  }
  return null;
}

// 截取 [start, end) 之间的一段并压空白、截到 max 字符（max<=0 表示不截断）。
// DEF-006：原先所有区段一律截 1800，结论段末尾的「研究不足」小节因此被整段切掉。
function cut(text, start, end, max = SCAN.maxCharsPerSection) {
  if (start < 0) return "";
  const stop = end > start ? end : text.length;
  const s = text.slice(start, stop).replace(/\s+/g, " ").trim();
  return max > 0 && s.length > max ? s.slice(0, max) : s;
}

// 局限小节的识别：中文期刊论文很少给「研究不足」单独立标题，多见「本研究也存在一定的局限性，…」
// 这类夹在段落中间的句子。因此不按标题定位，而按「句子」定位：
// ① 局限提示词（研究不足/局限性/未来研究/进一步研究…）② 局限标记词（不足/局限/尚未/有待/难以…）
// 同时出现在同一句，才算局限句；从该句首切到结论段末。
const LIM_CUE = /(研究不足|不足之处|本文的不足|研究的不足|研究局限|局限与展望|研究展望|未来研究|进一步研究)/;
const LIM_STRONG = /(研究不足|不足之处|本文的不足|研究的不足|研究局限|局限性)/;
const LIM_MARK = /(不足|局限|限制|难以|未能|无法|缺乏|尚未|尚需|有待|鲜少|较少)/;

// 取 conclusion 内的局限段：先看后 60%（小节多在结论末），再全文兜底找「强提示词」句。
function limitationPart(concl) {
  const s = String(concl || "");
  if (!s) return "";
  const sentences = [];
  const re = /[^。！？；\n]+[。！？；]?/g;
  let m;
  while ((m = re.exec(s))) sentences.push({ index: m.index, text: m[0] });
  const base = Math.floor(s.length * 0.4);
  const tailHit = sentences.find((x) => x.index >= base && LIM_CUE.test(x.text) && LIM_MARK.test(x.text));
  const anyHit = sentences.find((x) => LIM_STRONG.test(x.text) && LIM_MARK.test(x.text));
  const hit = tailHit || anyHit;
  if (!hit) return "";
  return s.slice(hit.index).trim().slice(0, SCAN.maxCharsLimitations);
}

// 五区段切分：摘要 / 引言 / 研究方法 / 结论 / 局限，均为启发式，取不到记空串。
// 结论段保持完整（不截断到 1800），局限段从结论内切出独立载体。
export function splitSections(whole) {
  const text = String(whole || "");
  const len = text.length;

  const absHit = findFrom(text, 0, [[/(摘\s*要|内容提要|Abstract)/i]]);
  const absStart = absHit ? absHit.index + absHit.length : -1;
  // 摘要只看起始后 3000 字，避免命中文末英文关键词。
  const absEnd = findFrom(text.slice(0, Math.min(len, Math.max(absStart, 0) + 3000)), Math.max(absStart, 0) + 2, [
    [/(关键词|关键字|Keywords)/i],
    [numHeading("一", "引\\s*言"), /引\s*言|前\s*言/],
  ]);

  const introHit = findFrom(text, absEnd ? absEnd.index : 0, [
    [numHeading("一", "引\\s*言"), numHeading("一")],
    [/引\s*言/, /前\s*言/],
  ]);
  const introStart = introHit ? introHit.index + introHit.length : -1;
  const introEnd = findFrom(text, Math.max(introStart, 0) + 10, [
    [numHeading("二")],
    [/(研究设计|研究方法|数据来源|数据与方法)/],
  ]);

  const methodHit = findFrom(text, Math.max(introStart, 0) + 10, [
    [numHeading("三"), numHeading("三", "(?:研究设计|研究方法|数据来源|模型设定)")],
    [/(研究设计|研究方法|数据来源|模型设定)/],
  ]);
  const methodStart = methodHit ? methodHit.index + methodHit.length : -1;
  const methodEnd = findFrom(text, Math.max(methodStart, 0) + 10, [
    [numHeading("四")],
    [/(实证结果|实证分析|回归结果)/],
  ]);

  // 结论从全文后半段找：优先「七 结论」这类章节号，其次是有边界的关键词。
  const conclHit = findFrom(text, Math.floor(len * 0.5), [
    [numHeading("七"), numHeading("八")],
    [/(?<=[\n。，；：、\s])(结\s*论|结\s*语|研究结论|讨\s*论)/],
  ]);
  const conclStart = conclHit ? conclHit.index + conclHit.length : -1;
  const conclEnd = findFrom(text, Math.max(conclStart, 0) + 4, [[/(参考文献|References)/i]]);
  const conclStop = conclEnd ? conclEnd.index : text.length;
  const conclusion = cut(text, conclStart, conclStop, SCAN.maxCharsConclusion);

  return {
    abstract: cut(text, absStart, absEnd ? absEnd.index : -1),
    intro: cut(text, introStart, introEnd ? introEnd.index : -1),
    method: cut(text, methodStart, methodEnd ? methodEnd.index : -1),
    // 结论不按 1800 截断：正文 + 局限小节同属一段，裁剪留给 scanInput / deepInput。
    conclusion,
    // 局限段恒存在（可为空串），供 scanInput 单独给预算、供审计检查「至少 1 篇非空」。
    limitations: limitationPart(conclusion),
  };
}

// 把相对路径还原成本机绝对路径。
function absOf(relPath) {
  return path.isAbsolute(relPath) ? relPath : path.join(projectRoot(), relPath);
}

// 解析单篇 PDF：逐页取文本、切四区段、落盘 text/<doc_id>.json。
export async function parseDoc(pid, item) {
  const t0 = Date.now();
  const abs = absOf(item.relPath || item.file);
  let doc = null;
  try {
    // 每次调用动态引入，避免服务启动即加载 pdfjs 拖慢自检。
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    doc = await pdfjs.getDocument({
      data: new Uint8Array(fs.readFileSync(abs)),
      useSystemFonts: true,
      verbosity: 0,
      isEvalSupported: false,
    }).promise;

    const pages = [];
    let rawAll = "";
    let normAll = "";
    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const text = content.items.map((it) => it.str || "").join("");
      const norm = normalize(text);
      pages.push({ page: p, text, norm, garble_ratio: garbleRatio(text) });
      rawAll += `${text}\n`;
      normAll += `${norm}\n`;
      page.cleanup();
    }

    const cjk = cjkCount(normAll);
    const hasTextLayer = cjk >= 50;
    const ratio = garbleRatio(rawAll);
    const sections = splitSections(normAll);
    const chars = normAll.replace(/\s/g, "").length;

    const payload = {
      doc_id: item.doc_id,
      file: item.file,
      sha1: item.sha1 || "",
      numPages: doc.numPages,
      pages,
      sections,
      stats: {
        chars,
        tokens_est: Math.ceil(chars * 0.9),
        has_text_layer: hasTextLayer,
        garble_ratio: ratio,
      },
    };
    writeJson(path.join(dataDir(pid), "text", `${item.doc_id}.json`), payload);
    appendLog(pid, "INFO", `parse ok ${item.doc_id} ${path.basename(abs)} pages=${doc.numPages} chars=${chars} ${Date.now() - t0}ms`);

    return {
      doc_id: item.doc_id,
      ok: true,
      file: item.file,
      numPages: doc.numPages,
      chars,
      has_text_layer: hasTextLayer,
      garble_ratio: ratio,
      sections: Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, v.length])),
      ms: Date.now() - t0,
    };
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    const encrypted = /password|encrypt|PasswordException/i.test(msg) || /encrypted/i.test(msg);
    const code = encrypted ? "E-03" : "E-04";
    appendLog(pid, "ERROR", `parse fail ${item.doc_id} ${path.basename(abs)} ${code} ${msg}`);
    return {
      doc_id: item.doc_id,
      ok: false,
      file: item.file,
      error: { code, message: encrypted ? "PDF 已加密，需先解除密码保护" : `PDF 无法解析：${msg.slice(0, 160)}` },
      ms: Date.now() - t0,
    };
  } finally {
    if (doc) {
      try {
        await doc.destroy();
      } catch {
        // 销毁失败不影响已产出的结果。
      }
    }
  }
}

// 批量解析：串行逐篇，每篇结束回调一次进度，单篇失败不中断整批。
export async function parseBatch(pid, items, onProgress) {
  const total = items.length;
  const results = [];
  const t0 = Date.now();
  for (let i = 0; i < total; i += 1) {
    const item = items[i];
    if (typeof onProgress === "function") {
      onProgress({ index: i, total, doc_id: item.doc_id, file: item.file, status: "parsing", ms: 0 });
    }
    const r = await parseDoc(pid, item);
    results.push(r);
    if (typeof onProgress === "function") {
      onProgress({
        index: i,
        total,
        doc_id: item.doc_id,
        file: item.file,
        status: r.ok ? "ok" : "fail",
        ms: r.ms,
        error: r.ok ? null : r.error,
        numPages: r.numPages,
        chars: r.chars,
        // 逐篇即时落盘要用真实值，不能等整批结束再回填。
        has_text_layer: r.ok ? r.has_text_layer : false,
        garble_ratio: r.ok ? r.garble_ratio : null,
      });
    }
  }
  const ok = results.filter((r) => r.ok).length;
  return { ok, failed: total - ok, elapsedMs: Date.now() - t0, results };
}
